import { PIX_AWAITING_PROVIDER_MESSAGE } from '@/lib/integrated-pix';

export const EARLY_SCHEDULE_MESSAGE = 'Aguarde o horário agendado antes de liberar o pedido.';
export const SCHEDULED_PAYMENT_PENDING_MESSAGE = 'Aguarde a confirmação do pagamento online.';

export function scheduledOrderMoveError(order: {
  status: string;
  data_agendamento?: string | null;
  agendamento_liberado?: boolean;
  aguarda_confirmacao_pix?: boolean;
  aguarda_cartao_agendado?: boolean;
}): string | null {
  if ((order.status === 'agendado' || order.data_agendamento) && order.agendamento_liberado !== true) {
    return EARLY_SCHEDULE_MESSAGE;
  }
  if (order.aguarda_confirmacao_pix) return PIX_AWAITING_PROVIDER_MESSAGE;
  if (order.aguarda_cartao_agendado) return SCHEDULED_PAYMENT_PENDING_MESSAGE;
  return null;
}
