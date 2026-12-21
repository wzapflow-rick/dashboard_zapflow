import { CARD_CREATION_PENDING, CARD_NOT_SUBMITTED } from '@/lib/abandoned-checkout-state';

export const CARD_AWAITING_PROVIDER_MESSAGE = 'Aguardando confirmação do cartão pelo Mercado Pago.';

type CardOrder = {
  origem?: string | null;
  forma_pagamento?: string | null;
  tipo_pagamento?: string | null;
  status?: string | null;
  status_pagamento?: string | null;
  payment_id?: string | number | null;
};

// The decision is captured on the order, not inferred from the store's current settings.
export function isIntegratedCard(order: CardOrder): boolean {
  return order.origem === 'cardapio_publico'
    && (order.forma_pagamento?.trim() || order.tipo_pagamento?.trim())?.toLowerCase() === 'cartao'
    && (order.status === 'pagamento_pendente' || order.status === 'aguardando_pagamento'
      || order.status_pagamento === CARD_NOT_SUBMITTED || order.status_pagamento === CARD_CREATION_PENDING
      || Boolean(order.payment_id));
}

export function isWaitingForCardConfirmation(order: CardOrder): boolean {
  return isIntegratedCard(order) && order.status !== 'cancelado' && order.status_pagamento !== 'aprovado';
}

export function isIntegratedCardApproved(order: CardOrder): boolean {
  return isIntegratedCard(order) && order.status !== 'cancelado' && order.status_pagamento === 'aprovado';
}

export function assertCanMoveOrderWithCard(order: CardOrder, next: string): void {
  if (!['pagamento_pendente', 'aguardando_pagamento', 'agendado', 'cancelado'].includes(next) &&
      isWaitingForCardConfirmation(order)) {
    throw new Error(CARD_AWAITING_PROVIDER_MESSAGE);
  }
}
