import { fireEvent, render, screen, waitFor, act, cleanup } from '@testing-library/react';
import ContatosPage from './contatos/page';
import MensagensPage from './mensagens/page';
import EtiquetasPage from './etiquetas/page';
import FilaPage from './fila/page';
import HistoricoPage from './historico/page';
import ConfigPage from './config/page';
import {
  getConfig, saveConfig, getContatos, getEtiquetas, getCategorias, getMensagens, getTiposDor,
  getCombinacoes, getFila, getHistorico, processarFilaItem,
} from '@/app/actions/remarketing';

jest.mock('@/app/actions/crm', () => ({ getRegrasEtiqueta: jest.fn(async () => ({ success: true, regras: [] })), salvarEtiquetaCRM: jest.fn() }));
jest.mock('@/components/admin/funil/aprovacao-box', () => ({ AprovacaoBox: () => null }));
jest.mock('@/components/ui/morphing-infinity', () => ({ MorphingInfinity: () => <span>Carregando teste</span> }));
jest.mock('@/app/actions/remarketing', () => ({
  getConfig: jest.fn(),
  saveConfig: jest.fn(),
  getContatos: jest.fn(),
  getEtiquetas: jest.fn(),
  getCategorias: jest.fn(),
  getMensagens: jest.fn(),
  getTiposDor: jest.fn(),
  getCombinacoes: jest.fn(),
  getFila: jest.fn(),
  processarFilaItem: jest.fn(),
  getHistorico: jest.fn(),
}));

const pagination = { page: 1, limit: 50, total: 0, totalPages: 0 };
const mocks = {
  contatos: getContatos as jest.Mock,
  etiquetas: getEtiquetas as jest.Mock,
  categorias: getCategorias as jest.Mock,
  mensagens: getMensagens as jest.Mock,
  tipos: getTiposDor as jest.Mock,
  combinacoes: getCombinacoes as jest.Mock,
  fila: getFila as jest.Mock,
  historico: getHistorico as jest.Mock,
  config: getConfig as jest.Mock,
};

beforeEach(() => {
  jest.resetAllMocks();
  (require('@/app/actions/crm').getRegrasEtiqueta as jest.Mock).mockResolvedValue({success:true,regras:[]});
  mocks.contatos.mockResolvedValue({ success: true, contatos: [], pagination });
  mocks.etiquetas.mockResolvedValue({ success: true, etiquetas: [] });
  mocks.categorias.mockResolvedValue({ success: true, categorias: [] });
  mocks.mensagens.mockResolvedValue({ success: true, mensagens: [] });
  mocks.tipos.mockResolvedValue({ success: true, tipos: [] });
  mocks.combinacoes.mockResolvedValue({ success: true, combinacoes: [] });
  mocks.fila.mockResolvedValue({ success: true, fila: [], contagens: {}, pagination });
  mocks.historico.mockResolvedValue({ success: true, historico: [], pagination });
  mocks.config.mockResolvedValue({ success: true });
});
afterEach(cleanup);

test.each([
  ['Contatos', ContatosPage, 'contatos', 'Nenhum contato encontrado'],
  ['Mensagens', MensagensPage, 'tipos', 'Nenhuma mensagem cadastrada'],
  ['Etiquetas', EtiquetasPage, 'etiquetas', 'Nenhuma etiqueta cadastrada'],
  ['Fila', FilaPage, 'fila', 'Nenhum item na fila'],
  ['Historico', HistoricoPage, 'historico', 'Nenhum registro encontrado'],
] as const)('%s distinguishes a failed read from an empty successful one', async (_, Page, key, empty) => {
  mocks[key].mockResolvedValueOnce({ success: false });
  render(<Page />);
  expect(await screen.findByRole('alert')).toHaveTextContent('Não foi possível carregar');
  expect(screen.queryByText(empty)).not.toBeInTheDocument();
  expect(screen.queryByText('Carregando teste')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Tentar novamente' }));
  expect(await screen.findByText(empty)).toBeInTheDocument();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

test('failure of ancillary lead data does not expose editable controls', async () => {
  mocks.config.mockRejectedValueOnce(new Error('session expired'));
  render(<ContatosPage />);
  expect(await screen.findByRole('alert')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Adicionar' })).not.toBeInTheDocument();
  expect(screen.queryByText('0 contatos no total')).not.toBeInTheDocument();
});

test('configuration can only be edited after a successful read (empty row allowed)', async () => {
  mocks.config.mockRejectedValueOnce(new Error('session expired'));
  render(<ConfigPage />);
  expect(await screen.findByRole('alert')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Salvar Configuracoes' })).not.toBeInTheDocument();
  expect(saveConfig).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Tentar novamente' }));
  expect(await screen.findByRole('button', { name: 'Salvar Configuracoes' })).toBeEnabled();
});

test('history switches server filter, resets pagination, and avoids stale late response', async () => {
  let resolveOld: (value: unknown) => void = () => {};
  mocks.historico.mockImplementationOnce(() => new Promise(resolve => { resolveOld = resolve; }));
  mocks.historico.mockResolvedValueOnce({
    success: true, historico: [{ id: 77, tipo: 'msg_erro', descricao: 'Encontrado em toda a base', created_at: '2026-12-20T12:00:00Z' }],
    pagination: { ...pagination, total: 51, totalPages: 2 },
  });
  render(<HistoricoPage />);
  await waitFor(() => expect(getHistorico).toHaveBeenCalledWith(1, 50, undefined, undefined));
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'msg_erro' } });
  expect(await screen.findByText('Encontrado em toda a base')).toBeInTheDocument();
  expect(screen.getByText('1 / 2')).toBeInTheDocument();
  expect(getHistorico).toHaveBeenLastCalledWith(1, 50, undefined, 'msg_erro');
  await act(async () => {
    resolveOld({ success: true, historico: [{ id: 1, tipo: 'msg_enviada', descricao: 'Resultado antigo', created_at: '2026-12-20' }], pagination });
  });
  expect(screen.queryByText('Resultado antigo')).not.toBeInTheDocument();
  expect(screen.getByText('Encontrado em toda a base')).toBeInTheDocument();
});

test('queue refresh failure hides old count and exits spinner', async () => {
  mocks.fila.mockResolvedValueOnce({ success: true, fila: [], pagination, contagens: { pendente: 123 } });
  mocks.fila.mockRejectedValueOnce(new Error('session expired'));
  render(<FilaPage />);
  expect(await screen.findByText('123')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Atualizar' }));
  expect(await screen.findByRole('alert')).toBeInTheDocument();
  expect(screen.queryByText('123')).not.toBeInTheDocument();
  expect(screen.queryByText('Carregando teste')).not.toBeInTheDocument();
});


test('queue batch counts and sends only eligible items on the visible page, never ambiguous dispatches', async () => {
  const base = {
    contato_id: 1, prioridade: 1, conteudo_final: 'Teste isolado',
    agendado_para: '2026-12-28T12:00:00Z', max_tentativas: 3,
    status: 'pendente', tentativas: 0, erro: null, enviado_em: null,
  };
  mocks.fila.mockResolvedValue({
    success: true,
    fila: [
      { ...base, id: 1, contato_nome: 'Primeiro envio' },
      { ...base, id: 2, contato_nome: 'Pendente legado', tentativas: 1, erro: 'Erro de conexão' },
      { ...base, id: 3, contato_nome: 'Envio incerto', status: 'enviando', tentativas: 1 },
      { ...base, id: 4, contato_nome: 'Não enviado', tentativas: 1, erro: 'Não enviada: verificação' },
      { ...base, id: 5, contato_nome: 'Erro legado', status: 'erro', tentativas: 2, erro: 'Erro no histórico' },
    ],
    pagination: { ...pagination, total: 51, totalPages: 2 },
    contagens: { pendente: 48, erro: 2, enviando: 1 },
  });
  (processarFilaItem as jest.Mock).mockResolvedValue({ success: true });
  const confirm = jest.spyOn(window, 'confirm').mockReturnValue(true);
  try {
    render(<FilaPage />);
    const batch = await screen.findByRole('button', { name: 'Enviar 2 Agora' });
    expect(screen.getAllByText('Resultado não confirmado. Consulte o WhatsApp antes de criar outro disparo.')).toHaveLength(3);
    expect(screen.getAllByTitle('Enviar agora')).toHaveLength(2);
    expect(screen.queryByTitle('Tentar novamente')).not.toBeInTheDocument();
    fireEvent.click(batch);
    await waitFor(() => expect((processarFilaItem as jest.Mock).mock.calls).toEqual([[1], [4]]));
    expect(confirm).toHaveBeenCalledWith('Enviar 2 mensagens agora (ignorando tempo de espera)?');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Enviar 2 Agora' })).toBeEnabled());
  } finally {
    confirm.mockRestore();
  }
});
