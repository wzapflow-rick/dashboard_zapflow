import type { InboxRow } from './crm-inbox-types';

export type AtendimentoResponsavel = { key: string; nome: string };
export type AtendimentoRetorno = { em: string; nota: string };
export type AtendimentoMeta = { responsavel: AtendimentoResponsavel | null; retorno: AtendimentoRetorno | null };
export type AtendimentoFilter = 'all' | 'leads' | 'pending' | 'unread' | 'reply' | 'waiting' | 'return' | 'due' | 'mine' | 'unassigned';
export const EMPTY_ATENDIMENTO: AtendimentoMeta = { responsavel: null, retorno: null };
export const ASSIGN_EVENT = 'crm_responsavel';
export const RETURN_EVENT = 'crm_retorno';
export const QUICK_REPLIES = [
  { id: 'boas-vindas', titulo: 'Boas-vindas', texto: 'Oi! Tudo bem? Me conta um pouquinho sobre o seu delivery. Como vocês recebem os pedidos hoje?' },
  { id: 'funcionamento', titulo: 'Como funciona', texto: 'O ZapFlash reúne o cardápio digital, o recebimento dos pedidos e a organização do delivery em um só lugar. Você pode compartilhar o link com seus clientes e vender diretamente, sem comissão por pedido.' },
  { id: 'teste', titulo: 'Teste na prática', texto: 'Se quiser conhecer na prática, temos uma demonstração interativa que não exige cadastro: https://www.wzapflow.com.br/#demo. Posso te explicar como funciona o teste do sistema também.' },
  { id: 'planos', titulo: 'Planos e valores', texto: 'Temos opções de plano de acordo com o volume de pedidos. Quantos pedidos vocês costumam receber por mês? Assim consigo indicar a melhor opção para o seu negócio.' },
  { id: 'retorno', titulo: 'Retomar conversa', texto: 'Oi! Tudo bem? Passando para saber se ficou alguma dúvida sobre o ZapFlash. Se precisar, posso te mostrar como funciona.' },
  { id: 'suporte', titulo: 'Precisa de ajuda?', texto: 'Claro, posso te ajudar! Me conta o que está acontecendo e, se possível, me envie um print para eu entender melhor.' },
] as const;

export function matchesAtendimento(row: InboxRow, filter: AtendimentoFilter, mine: string, now = Date.now()) {
  const meta = row.atendimento ?? EMPTY_ATENDIMENTO;
  switch (filter) {
    case 'all': return true;
    case 'leads': return !!row.lead;
    case 'pending': return !!row.lead?.atendimento_pendente_em;
    case 'unread': return row.unread > 0;
    case 'reply': return !!row.preview && !row.fromMe;
    case 'waiting': return !!row.preview && row.fromMe;
    case 'return': return !!meta.retorno;
    case 'due': return !!meta.retorno && Date.parse(meta.retorno.em) <= now;
    case 'mine': return meta.responsavel?.key === mine;
    case 'unassigned': return !meta.responsavel;
    default: return false;
  }
}
export function parseAtendimentoEvent(tipo: string, data: unknown): Partial<AtendimentoMeta> {
  const d = data && typeof data === 'object' ? data as Record<string, unknown> : {};
  if (tipo === ASSIGN_EVENT) {
    const r = d.responsavel as AtendimentoResponsavel | null | undefined;
    return { responsavel: r && typeof r.key === 'string' && typeof r.nome === 'string' ? {key:r.key,nome:r.nome} : null };
  }
  if (tipo === RETURN_EVENT) {
    const r = d.retorno as AtendimentoRetorno | null | undefined;
    return { retorno: r && typeof r.em === 'string' && Number.isFinite(Date.parse(r.em)) && typeof r.nota === 'string' ? {em:r.em,nota:r.nota} : null };
  }
  return {};
}
