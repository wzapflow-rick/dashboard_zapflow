import { CHECKOUT_EXPIRED } from '@/lib/abandoned-checkout-state';
import { PIX_CREATION_PENDING, PIX_NOT_SUBMITTED, PIX_RESERVATION_RELEASED, PIX_RESERVATION_RENEWING } from '@/lib/pix-reservation-state';

export const PIX_AWAITING_PROVIDER = 'aguardando_pix';
export const PIX_AWAITING_PROVIDER_MESSAGE = 'Aguardando confirmação do Pix pelo Mercado Pago.';

interface OrderPaymentSnapshot {
  origem?: string | null;
  forma_pagamento?: string | null;
  tipo_pagamento?: string | null;
  status?: string | null;
  status_pagamento?: string | null;
  payment_id?: string | null;
}

export function isIntegratedPix(order: OrderPaymentSnapshot): boolean {
  // A marca no pedido preserva a modalidade original mesmo se a loja mudar a configuração depois.
  if (order.status_pagamento === PIX_AWAITING_PROVIDER || order.status_pagamento === PIX_NOT_SUBMITTED
      || order.status_pagamento === PIX_CREATION_PENDING || order.status_pagamento === PIX_RESERVATION_RELEASED
      || order.status_pagamento === PIX_RESERVATION_RENEWING) return true;

  // Compatibilidade com pedidos integrados gravados antes da marca explícita.
  return order.origem === 'cardapio_publico'
    && (order.forma_pagamento || order.tipo_pagamento) === 'pix'
    && (order.status === 'pagamento_pendente' || order.status === 'aguardando_pagamento' || order.status_pagamento === CHECKOUT_EXPIRED || Boolean(order.payment_id));
}

export function isWaitingForPixConfirmation(order: OrderPaymentSnapshot): boolean {
  return isIntegratedPix(order) && !isPixPaymentApproved(order);
}

export function isPixPaymentApproved(order: OrderPaymentSnapshot): boolean {
  return order.status_pagamento === 'aprovado';
}

export type ExpeditionPixStatus = 'nao_iniciado' | 'aguardando' | 'verificando' | 'encerrado' | 'confirmado';

export function getExpeditionPixStatus(order: OrderPaymentSnapshot): ExpeditionPixStatus | null {
  if (!isIntegratedPix(order) || order.status === 'cancelado') return null;
  if (isPixPaymentApproved(order)) return 'confirmado';
  if (order.status_pagamento === PIX_CREATION_PENDING || order.status_pagamento === PIX_RESERVATION_RENEWING) {
    return 'verificando';
  }
  if (order.payment_id && order.status_pagamento === PIX_RESERVATION_RELEASED) return 'encerrado';
  if (order.payment_id == null && order.status_pagamento === PIX_NOT_SUBMITTED) return 'nao_iniciado';
  // Em pedidos antigos, a falta do ID não prova que nenhum QR foi emitido.
  return order.payment_id ? 'aguardando' : 'verificando';
}

export const PIX_CANCEL_ACTIVE_MESSAGE = 'Não foi possível cancelar: aguarde o Mercado Pago confirmar o encerramento da cobrança Pix.';
export const PIX_CANCEL_VERIFYING_MESSAGE = 'Não foi possível cancelar: primeiro é preciso confirmar se existe uma cobrança Pix em aberto.';
export const PIX_CANCEL_PAID_MESSAGE = 'Não foi possível cancelar: o Pix já foi pago. O caso precisa de tratamento de estorno.';

export function pixCancellationError(status: ExpeditionPixStatus | null | undefined): string | null {
  if (status === 'aguardando') return PIX_CANCEL_ACTIVE_MESSAGE;
  if (status === 'verificando') return PIX_CANCEL_VERIFYING_MESSAGE;
  if (status === 'confirmado') return PIX_CANCEL_PAID_MESSAGE;
  return null;
}

export class PixCancellationBlocked extends Error {}

export function assertCanCancelOrderWithPix(order: OrderPaymentSnapshot): void {
  const error = pixCancellationError(getExpeditionPixStatus(order));
  if (error) throw new PixCancellationBlocked(error);
}

export function assertCanMoveOrderWithPix(order: OrderPaymentSnapshot, nextStatus: string): void {
  if (!['pagamento_pendente', 'agendado', 'cancelado'].includes(nextStatus) &&
      isWaitingForPixConfirmation(order)) {
    throw new Error(PIX_AWAITING_PROVIDER_MESSAGE);
  }
}
