import { pg } from '@/lib/postgres';
import {
  motivoBloqueioEnvio, DESCRICAO_MOTIVO_BLOQUEIO, ehPrimeiroContato, removerRodapeOptOut,
  reservarPrimeiroContato, liberarPrimeiroContato, type ContatoElegibilidade,
} from '@/lib/crm-consentimento';
import { registrarInteracao } from '@/lib/crm-interacoes';
import { resolverJidWhatsApp, avaliarRespostaEvolution } from '@/lib/whatsapp-jid';
import { NAO_ENVIADA_PREFIX, ENVIO_INCERTO } from '@/lib/remarketing-fila-estado';
import {
  REMARKETING_FILA_TABLE, REMARKETING_CONTATOS_TABLE,
  REMARKETING_CADENCIA_ENVIOS_TABLE, REMARKETING_HISTORICO_TABLE,
} from '@/lib/tables';

interface Item {
  id: number;
  contato_id: number;
  mensagem_id: number | null;
  conteudo_final: string;
  tipo_midia: string;
  midia_url: string | null;
  tentativas: number;
  max_tentativas: number;
}
interface Contato extends ContatoElegibilidade {
  remote_jid: string | null;
  telefone: string | null;
  origem: string | null;
}
interface Opcoes {
  manual: boolean;
  instancia: string;
  baseUrl: string;
  apiKey: string;
}
type EstadoFinal = 'enviado' | 'erro' | 'cancelado' | 'pendente' | 'enviando';
export type ResultadoFila = { status: 'enviado' | 'erro' | 'pulado' | 'incerto'; error?: string };

/** Claim atomicamente a fila; cron e ação manual disputam a mesma linha.
 * Uma linha legada com erro/tentativa anterior sem prova de não-envio nunca é reclamável.
 */
export async function reivindicarFila(id: number, manual: boolean): Promise<Item | undefined> {
  const [item] = await pg.raw<Item>(
    `UPDATE "${REMARKETING_FILA_TABLE}"
       SET status = 'enviando', tentativas = COALESCE(tentativas, 0) + 1, erro = NULL
       WHERE id = $1 AND enviado_em IS NULL
         AND (status = 'pendente' OR ($2::boolean AND status = 'erro'))
         AND ($2::boolean OR agendado_para <= NOW())
         AND ($2::boolean OR COALESCE(tentativas, 0) < max_tentativas)
         AND ((status = 'pendente' AND COALESCE(tentativas, 0) = 0)
              OR erro LIKE $3)
       RETURNING id, contato_id, mensagem_id, conteudo_final, tipo_midia, midia_url,
                 tentativas, max_tentativas`,
    [id, manual, NAO_ENVIADA_PREFIX + '%']
  );
  return item;
}

async function atualizarClaim(id: number, status: EstadoFinal, erro: string | null): Promise<boolean> {
  const rows = await pg.raw<{ id: number }>(
    `UPDATE "${REMARKETING_FILA_TABLE}"
       SET status = $2, erro = $3,
           enviado_em = CASE WHEN $2 = 'enviado' THEN NOW() ELSE enviado_em END
       WHERE id = $1 AND status = 'enviando' AND enviado_em IS NULL
       RETURNING id`,
    [id, status, erro]
  );
  return rows.length > 0;
}

async function registrarDesfechoCadencia(id: number, status: 'enviado' | 'erro' | 'pulado') {
  await pg.raw(
    `UPDATE "${REMARKETING_CADENCIA_ENVIOS_TABLE}" SET status = $2
       WHERE fila_id = $1 AND status = 'agendado'`,
    [id, status]
  );
}

/** Metadados não podem reabrir um item já aceito pelo provedor. */
async function melhorEsforco(nome: string, id: number, fn: () => Promise<unknown>) {
  try { await fn(); }
  catch (error) { console.error('[Remarketing] Falha em ' + nome + ', fila ' + id, error); }
}

async function marcarIncerto(item: Item, motivo = ENVIO_INCERTO): Promise<ResultadoFila> {
  // O estado 'enviando' funciona como bloqueio durável. Se até este UPDATE
  // falhar, o claim anterior permanece e nenhum worker o reivindica.
  await melhorEsforco('registro do envio incerto', item.id, () =>
    atualizarClaim(item.id, 'enviando', motivo)
  );
  return { status: 'incerto', error: motivo };
}

async function naoEnviada(item: Item, motivo: string, podeRepetir: boolean, reservado: boolean): Promise<ResultadoFila> {
  const erro = NAO_ENVIADA_PREFIX + motivo;
  // Só desfazer reserva do primeiro contato quando sabemos que não houve envio.
  if (reservado) {
    try { await liberarPrimeiroContato(item.contato_id); }
    catch (error) {
      console.error('[Remarketing] Falha ao liberar primeiro contato', item.id, error);
      return marcarIncerto(item, 'Não houve envio, mas não foi possível liberar a reserva. Revise antes de repetir.');
    }
  }
  const status = podeRepetir && item.tentativas < item.max_tentativas ? 'pendente' : 'erro';
  try {
    if (!await atualizarClaim(item.id, status, erro)) return marcarIncerto(item);
  } catch (error) {
    console.error('[Remarketing] Falha ao registrar não-envio', item.id, error);
    return marcarIncerto(item);
  }
  if (status === 'erro') {
    await melhorEsforco('desfecho da cadência', item.id, () => registrarDesfechoCadencia(item.id, 'erro'));
  }
  return { status: 'erro', error: erro };
}

async function cancelarClaim(item: Item, motivo: string): Promise<ResultadoFila> {
  try {
    if (!await atualizarClaim(item.id, 'cancelado', motivo)) return marcarIncerto(item);
  } catch (error) {
    console.error('[Remarketing] Falha ao cancelar fila', item.id, error);
    return marcarIncerto(item);
  }
  await melhorEsforco('desfecho da cadência', item.id, () => registrarDesfechoCadencia(item.id, 'pulado'));
  return { status: 'pulado', error: motivo };
}

function precisaValidarTelefone(contato: Contato): boolean {
  return contato.origem === 'captacao' || !contato.remote_jid ||
    contato.remote_jid.startsWith('telefone:');
}

function payloadDeEnvio(item: Item, jid: string): { endpoint: string; body: Record<string, unknown> } {
  if (item.midia_url && item.tipo_midia === 'audio') {
    return { endpoint: 'sendWhatsAppAudio', body: { number: jid, audio: item.midia_url } };
  }
  const tipos: Record<string, string> = { imagem: 'image', video: 'video', documento: 'document' };
  if (item.midia_url && tipos[item.tipo_midia]) {
    return { endpoint: 'sendMedia', body: {
      number: jid, media: item.midia_url, mediatype: tipos[item.tipo_midia], caption: item.conteudo_final,
    } };
  }
  return { endpoint: 'sendText', body: { number: jid, text: item.conteudo_final } };
}

/** Um único fluxo para os envios agendados e "Enviar agora".
 * At-most-once: não existe confirmação atômica entre PostgreSQL e Evolution.
 * Portanto, qualquer resultado ambíguo permanece bloqueado para revisão humana.
 */
export async function despacharFila(id: number, opcoes: Opcoes): Promise<ResultadoFila> {
  const item = await reivindicarFila(id, opcoes.manual);
  if (!item) return { status: 'pulado', error: 'Item já processado, cancelado ou precisa de revisão no WhatsApp.' };

  // Old queue rows may already contain the automatically appended footer.
  item.conteudo_final = removerRodapeOptOut(item.conteudo_final || '');
  if (!item.conteudo_final.trim() && !item.midia_url) return cancelarClaim(item, 'Mensagem vazia após remover rodapé antigo.');

  let reservado = false;
  let contato: Contato | null;
  let jid: string;
  // Tudo nesta etapa acontece ANTES do POST de envio.
  try {
    contato = await pg.findById<Contato>(REMARKETING_CONTATOS_TABLE, item.contato_id);
    const motivo = motivoBloqueioEnvio(contato);
    if (motivo || !contato) return cancelarClaim(item, DESCRICAO_MOTIVO_BLOQUEIO[motivo || 'contato_inexistente']);

    if (precisaValidarTelefone(contato)) {
      if (!contato.telefone) return naoEnviada(item, 'Telefone ausente.', false, false);
      const verificado = await resolverJidWhatsApp(contato.telefone, opcoes.instancia, opcoes);
      if (verificado.exists === false) {
        return naoEnviada(item, 'O telefone não possui WhatsApp confirmado.', false, false);
      }
      if (!verificado.jid || !/@(?:s\.whatsapp\.net|lid)$/.test(verificado.jid)) {
        return naoEnviada(item, 'Não foi possível verificar o WhatsApp do telefone. Tente novamente após verificar a conexão.', true, false);
      }
      jid = verificado.jid;
    } else {
      jid = contato.remote_jid!;
    }

    // Revalida elegibilidade depois de uma consulta de WhatsApp que pode demorar.
    const atual = await pg.findById<Contato>(REMARKETING_CONTATOS_TABLE, item.contato_id);
    const bloqueio = motivoBloqueioEnvio(atual);
    if (bloqueio || !atual) return cancelarClaim(item, DESCRICAO_MOTIVO_BLOQUEIO[bloqueio || 'contato_inexistente']);
    // Não enviar para um telefone alterado durante a verificação.
    if (atual.telefone !== contato.telefone || atual.remote_jid !== contato.remote_jid || atual.origem !== contato.origem) {
      return naoEnviada(item, 'Contato alterado durante a verificação.', true, false);
    }
    if (ehPrimeiroContato(atual)) {
      reservado = await reservarPrimeiroContato(item.contato_id);
      if (!reservado) return cancelarClaim(item, DESCRICAO_MOTIVO_BLOQUEIO.aguardando_resposta);
    }
  } catch (error) {
    console.error('[Remarketing] Falha anterior ao envio', item.id, error);
    // Uma falha na reserva pode ser ambígua para o banco; não reabre o item.
    return marcarIncerto(item, 'Falha antes do envio; revise o estado da fila e do contato.');
  }

  const payload = payloadDeEnvio(item, jid);
  let resposta: Response;
  let resultado: any;
  try {
    resposta = await fetch(`${opcoes.baseUrl}/message/${payload.endpoint}/${opcoes.instancia}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: opcoes.apiKey },
      body: JSON.stringify(payload.body),
      signal: AbortSignal.timeout(20_000),
    });
    const texto = await resposta.text();
    try { resultado = JSON.parse(texto); } catch { resultado = texto; }
  } catch (error) {
    console.error('[Remarketing] POST de envio sem confirmação', item.id, error);
    return marcarIncerto(item);
  }

  // Só uma rejeição explícita de inexistência do destinatário comprova que o
  // provedor não aceitou o envio. Timeout, HTTP 5xx/2xx sem key.id etc. são
  // ambíguos. Preserva a reserva do primeiro contato para não voltar a disparar.
  const avaliacao = avaliarRespostaEvolution(resposta.ok, resposta.status, resultado);
  if (!avaliacao.success) {
    const rejeicoes = resultado?.response?.message;
    if (!resposta.ok && Array.isArray(rejeicoes) && rejeicoes.some((m: any) => m?.exists === false)) {
      return naoEnviada(item, 'O número não possui WhatsApp.', false, reservado);
    }
    return marcarIncerto(item);
  }

  // A Evolution confirmou a aceitação (key.id). Primeiro consolidar a fila.
  // Se o banco falhar, o claim continua bloqueando qualquer repetição.
  try {
    if (!await atualizarClaim(item.id, 'enviado', null)) {
      return marcarIncerto(item, 'A Evolution aceitou o envio, mas a fila não foi confirmada. Não reenvie.');
    }
  } catch (error) {
    console.error('[Remarketing] Evolution aceitou mas o banco falhou', item.id, error);
    return marcarIncerto(item, 'A Evolution aceitou o envio, mas a fila não foi confirmada. Não reenvie.');
  }

  // Não colocar nenhuma dessas gravações no catch do POST: a fila já é terminal.
  await melhorEsforco('desfecho da cadência', item.id, () => registrarDesfechoCadencia(item.id, 'enviado'));
  await melhorEsforco('contador do contato', item.id, () => pg.raw(
    `UPDATE "${REMARKETING_CONTATOS_TABLE}"
       SET ultima_msg_remarketing = NOW(), ultima_interacao = NOW(),
           total_msgs_enviadas = COALESCE(total_msgs_enviadas, 0) + 1
       WHERE id = $1`, [item.contato_id]));
  await melhorEsforco('histórico', item.id, () => pg.create(REMARKETING_HISTORICO_TABLE, {
    contato_id: item.contato_id, tipo: opcoes.manual ? 'enviado' : 'msg_enviada',
    descricao: `Mensagem enviada: ${item.conteudo_final.slice(0, 100)}...`,
    dados: JSON.stringify({ fila_id: item.id, mensagem_id: item.mensagem_id, tipo_midia: item.tipo_midia }),
    created_at: new Date().toISOString(),
  }));
  await melhorEsforco('interação', item.id, () => registrarInteracao({
    contatoId: item.contato_id, tipo: 'mensagem_enviada', direcao: 'saida',
    instancia: opcoes.instancia, messageId: resultado.key.id, conteudo: item.conteudo_final,
    dados: { fila_id: item.id, tipo_midia: item.tipo_midia }, autor: opcoes.manual ? 'admin' : 'automacao',
  }));
  return { status: 'enviado' };
}
