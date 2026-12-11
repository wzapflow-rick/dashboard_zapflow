import { MANUAL_ORDER_CHANNEL } from '@/lib/expedition-item-components';
import type { PedidoRow } from '@/lib/types/domain';

const labels = {
  cardapio_publico: 'Cardápio Online',
  mesa: 'Mesa / Comanda',
  painel: 'Painel Admin',
  ifood: 'iFood',
  rappi: 'Rappi',
  '99food': '99Food',
  aiqfome: 'aiqfome',
  ubereats: 'Uber Eats',
  manual: 'Integração manual',
  outros: 'Outra integração',
  teste: 'Módulo de Testes',
} as const;

export type ExpeditionOrderOrigin = keyof typeof labels;

function isKnownOrigin(value: unknown): value is ExpeditionOrderOrigin {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(labels, value);
}

export function getExpeditionOrderOrigin(order: Pick<PedidoRow, 'origem' | 'canal'>): ExpeditionOrderOrigin | null {
  const origem = order.origem?.trim();
  if (origem) {
    if (origem === 'Módulo de Testes') return 'teste';
    return isKnownOrigin(origem) ? origem : null;
  }
  // Identificar pelo canal de criação, não pelo tipo atual de atendimento.
  if (order.canal === 'Mesa') return 'mesa';
  if (order.canal === MANUAL_ORDER_CHANNEL) return 'painel';
  return null;
}

export function expeditionOrderOriginLabel(origin: unknown): string {
  return isKnownOrigin(origin) ? labels[origin] : 'Não registrada';
}
