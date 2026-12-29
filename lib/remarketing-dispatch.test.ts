/** @jest-environment node */
import { pg } from '@/lib/postgres';
import { despacharFila } from '@/lib/remarketing-dispatch';
import { resolverJidWhatsApp } from '@/lib/whatsapp-jid';
import { registrarInteracao } from '@/lib/crm-interacoes';
import { podeTentarEnvio, NAO_ENVIADA_PREFIX } from '@/lib/remarketing-fila-estado';

jest.mock('@/lib/postgres', () => ({
  pg: { raw: jest.fn(), findById: jest.fn(), create: jest.fn() },
}));
jest.mock('@/lib/whatsapp-jid', () => ({
  ...jest.requireActual('@/lib/whatsapp-jid'),
  resolverJidWhatsApp: jest.fn(),
}));
jest.mock('@/lib/crm-interacoes', () => ({ registrarInteracao: jest.fn() }));

const opcoes = { manual: true, instancia: 'somente-teste', baseUrl: 'https://invalid.example', apiKey: 'mock' };
const filaBase = {
  id: 1, contato_id: 2, mensagem_id: null, tipo_midia: 'texto', midia_url: null as string|null,
  conteudo_final: 'Simulação, não enviar', max_tentativas: 3,
  status: 'pendente', tentativas: 0, erro: null as string | null, enviado_em: null as string | null,
};
const contatoBase = {
  telefone: '5511000000000', remote_jid: '5511000000000@s.whatsapp.net',
  origem: 'evolution', ativo: true, bloqueado: false, consentimento_status: 'concedido',
};
let fila: typeof filaBase;
let contato: typeof contatoBase;
let falharConsolidacao: boolean;
let falharHistorico: boolean;
let reserva: boolean;

const raw = pg.raw as jest.Mock;
const fetchMock = global.fetch as jest.Mock;
const resolve = resolverJidWhatsApp as jest.Mock;
const sendOk = () => ({ ok: true, status: 201, text: async () => JSON.stringify({ key: { id: 'teste' } }) });
function simularBanco(sql: string, params?: any[]) {
  if (sql.includes("SET status = 'enviando', tentativas")) {
    // Verificações dos predicados que o PostgreSQL executa atomicamente.
    expect(sql).toContain("WHERE id = $1 AND enviado_em IS NULL");
    expect(sql).toContain("status = 'pendente' OR ($2::boolean AND status = 'erro')");
    expect(sql).toContain("OR erro LIKE $3");
    if (!podeTentarEnvio(fila) || (!params?.[1] && fila.status !== 'pendente')) return [];
    fila.status = 'enviando'; fila.tentativas++; fila.erro = null;
    return [{ ...fila }];
  }
  if (sql.includes('SET status = $2, erro = $3')) {
    if (fila.status !== 'enviando' || fila.enviado_em) return [];
    if (falharConsolidacao && params?.[1] === 'enviado') throw new Error('DB indisponível');
    fila.status = params?.[1]; fila.erro = params?.[2];
    if (fila.status === 'enviado') fila.enviado_em = 'agora';
    return [{ id: fila.id }];
  }
  if (sql.includes('crm:reservar_primeiro_contato')) {
    if (reserva) return [];
    reserva = true; return [{ id: contatoBase.telefone }];
  }
  if (sql.includes('crm:liberar_primeiro_contato')) { reserva = false; return []; }
  return [];
}
beforeEach(() => {
  jest.clearAllMocks();
  fila = { ...filaBase };
  contato = { ...contatoBase };
  reserva = falharConsolidacao = falharHistorico = false;
  raw.mockImplementation(async (sql, params) => simularBanco(sql, params));
  (pg.findById as jest.Mock).mockImplementation(async () => ({ ...contato }));
  (pg.create as jest.Mock).mockImplementation(async () => {
    if (falharHistorico) throw new Error('Histórico indisponível');
    return { id: 1 };
  });
  fetchMock.mockResolvedValue(sendOk());
  resolve.mockResolvedValue({ jid: '551100000000@s.whatsapp.net' });
});
it('cron e admin simultâneos disputam o mesmo item e enviam uma vez', async () => {
  const resultados = await Promise.all([
    despacharFila(1, opcoes), despacharFila(1, { ...opcoes, manual: false }),
  ]);
  expect(resultados.map(r => r.status).sort()).toEqual(['enviado', 'pulado']);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(fila.status).toBe('enviado');
  expect(fila.tentativas).toBe(1);
});
it('erro no histórico após confirmação não muda a fila nem gera reenvio', async () => {
  falharHistorico = true;
  expect(await despacharFila(1, opcoes)).toEqual({ status: 'enviado' });
  expect(fila.status).toBe('enviado');
  expect((await despacharFila(1, opcoes)).status).toBe('pulado');
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(registrarInteracao).toHaveBeenCalledTimes(1);
});
it('falha de banco depois da aceitação mantém a fila bloqueada', async () => {
  falharConsolidacao = true;
  expect((await despacharFila(1, opcoes)).status).toBe('incerto');
  expect(fila.status).toBe('enviando');
  expect(fila.erro).toMatch(/aceitou/);
  expect((await despacharFila(1, opcoes)).status).toBe('pulado');
  expect(fetchMock).toHaveBeenCalledTimes(1);
});
it.each([
  ['timeout', () => Promise.reject(new Error('timeout'))],
  ['HTTP 503', async () => ({ ok: false, status: 503, text: async () => '{}' })],
  ['2xx sem chave', async () => ({ ok: true, status: 201, text: async () => '{}' })],
])('resultado ambíguo (%s) nunca permite retry e preserva primeiro contato', async (_nome, responder) => {
  contato = { ...contato, consentimento_status: 'pendente', estagio: 'lead_frio' } as typeof contato;
  fetchMock.mockImplementationOnce(responder);
  expect((await despacharFila(1, opcoes)).status).toBe('incerto');
  expect(reserva).toBe(true);
  expect((await despacharFila(1, opcoes)).status).toBe('pulado');
  expect(fetchMock).toHaveBeenCalledTimes(1);
});
it('captação legada (JID sintético) usa a identificação confirmada pelo WhatsApp', async () => {
  contato.origem = 'captacao';
  expect((await despacharFila(1, opcoes)).status).toBe('enviado');
  expect(resolve).toHaveBeenCalledTimes(1);
  expect(JSON.parse(fetchMock.mock.calls[0][1].body).number).toBe('551100000000@s.whatsapp.net');
});
it.each([
  [{ jid: null, exists: false }, 'erro'],
  [{ jid: null }, 'pendente'],
])('número captado sem confirmação não é enviado (%j)', async (result, status) => {
  contato.origem = 'captacao';
  contato.remote_jid = 'telefone:5511000000000';
  resolve.mockResolvedValueOnce(result);
  expect((await despacharFila(1, opcoes)).status).toBe('erro');
  expect(fila.status).toBe(status);
  expect(fila.erro).toMatch(new RegExp('^' + NAO_ENVIADA_PREFIX));
  expect(fetchMock).not.toHaveBeenCalled();
});
it('rejeição explícita permite liberar primeiro-contato sem reenviar automaticamente', async () => {
  contato = { ...contato, consentimento_status: 'pendente', estagio: 'lead_frio' } as typeof contato;
  fetchMock.mockResolvedValueOnce({ ok: false, status: 400, text: async () => JSON.stringify({
    response: { message: [{ exists: false }] },
  }) });
  expect((await despacharFila(1, opcoes)).status).toBe('erro');
  expect(reserva).toBe(false);
  expect(fila.status).toBe('erro');
  expect(podeTentarEnvio(fila)).toBe(true);
});
it.each([
  { status: 'erro', tentativas: 1, erro: 'Erro de conexão', enviado_em: null },
  { status: 'pendente', tentativas: 1, erro: 'Erro de conexão', enviado_em: null },
  { status: 'erro', tentativas: 1, erro: NAO_ENVIADA_PREFIX + 'teste', enviado_em: 'agora' },
])('não repete erro legado ou com confirmação anterior (%j)', async (legado) => {
  fila = { ...fila, ...legado };
  expect((await despacharFila(1, opcoes)).status).toBe('pulado');
  expect(fetchMock).not.toHaveBeenCalled();
});

it.each(['texto','imagem','video'])('removes footer from previously queued %s, including captions',async(tipo)=>{
 fila.conteudo_final='Mensagem de teste\n\nResponda SAIR para não receber mais mensagens.';
 fila.tipo_midia=tipo;
 if(tipo!=='texto')fila.midia_url='https://invalid.example/fixture';
 expect(await despacharFila(1,opcoes)).toEqual({status:'enviado'});
 const payload=JSON.parse(fetchMock.mock.calls[0][1].body);
 expect(payload.text??payload.caption).toBe('Mensagem de teste');
 expect(registrarInteracao).toHaveBeenCalledWith(expect.objectContaining({conteudo:'Mensagem de teste'}));
});
it('cancels footer-only queue rows without sending an empty message',async()=>{
 fila.conteudo_final='Responda SAIR para não receber mais mensagens.';
 expect(await despacharFila(1,opcoes)).toMatchObject({status:'pulado'});
 expect(fetchMock).not.toHaveBeenCalled();
});
