import { CARD_AWAITING_PROVIDER_MESSAGE } from '@/lib/integrated-card';
import { formatExpeditionScheduledAt } from '@/lib/expedition-order-time';
import { PIX_AWAITING_PROVIDER_MESSAGE } from '@/lib/integrated-pix';

export const EARLY_SCHEDULE_MESSAGE = 'Aguarde o horário agendado antes de liberar o pedido.';
export const SCHEDULED_PAYMENT_PENDING_MESSAGE = 'Aguarde a confirmação do pagamento online.';

type ScheduledOrderSnapshot = {
  status: string;
  data_agendamento?: string | null;
  agendamento_liberado?: boolean;
  aguarda_confirmacao_pix?: boolean;
  aguarda_cartao_agendado?: boolean;
  aguarda_cartao_online?: boolean;
};

export function scheduledOrderMoveError(order: ScheduledOrderSnapshot): string | null {
  if ((order.status === 'agendado' || order.data_agendamento) && order.agendamento_liberado !== true) {
    return EARLY_SCHEDULE_MESSAGE;
  }
  if (order.aguarda_confirmacao_pix) return PIX_AWAITING_PROVIDER_MESSAGE;
  if (order.aguarda_cartao_agendado) return SCHEDULED_PAYMENT_PENDING_MESSAGE;
  if (order.aguarda_cartao_online) return CARD_AWAITING_PROVIDER_MESSAGE;
  return null;
}


/** Indicação na ficha, sem decidir por conta própria se a operação pode avançar. */
export function describeScheduledPrep(order: ScheduledOrderSnapshot, historical: boolean): string | null {
  if (order.status !== 'agendado' && order.data_agendamento == null) return null;
  if (!['agendado', 'pendente', 'pagamento_pendente'].includes(order.status)) return null;

  if (historical) return 'Não foi possível verificar a liberação para preparo.';
  if (!formatExpeditionScheduledAt(order.data_agendamento)) {
    return 'Confira o horário no quadro antes de preparar.';
  }

  const blocked = scheduledOrderMoveError(order);
  if (blocked) return blocked;
  if (order.status === 'pagamento_pendente') return 'Resolva a etapa de pagamento no quadro antes de preparar.';
  if (order.status === 'agendado') return 'Horário atingido. Libere o pedido no quadro antes de preparar.';
  return null;
}
