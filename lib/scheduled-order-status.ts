import { pg } from '@/lib/postgres';
import type { PedidoRow } from '@/lib/types/domain';
import { EARLY_SCHEDULE_MESSAGE, SCHEDULED_PAYMENT_PENDING_MESSAGE } from '@/lib/scheduled-order-messages';

// pedidos.data_agendamento is a TIMESTAMP WITHOUT TIME ZONE in Brasília wall time.
export const SCHEDULE_IS_DUE = "(data_agendamento <= (CURRENT_TIMESTAMP AT TIME ZONE 'America/Sao_Paulo'))";
export const SCHEDULE_ALLOWS_OPERATION = `(CASE WHEN data_agendamento IS NULL
  THEN status IS DISTINCT FROM 'agendado' ELSE ${SCHEDULE_IS_DUE} END)`;

function requiresScheduleRelease(status: string) {
  return !['agendado', 'pagamento_pendente', 'cancelado'].includes(status);
}

export function isUnpaidScheduledCard(order: PedidoRow) {
  return order.data_agendamento != null
    && order.origem === 'cardapio_publico'
    && (order.forma_pagamento || order.tipo_pagamento) === 'cartao'
    && order.status === 'pagamento_pendente'
    && order.status_pagamento !== 'aprovado';
}

export function needsScheduleGuard(order: PedidoRow, next: string) {
  return (order.data_agendamento != null || order.status === 'agendado') && requiresScheduleRelease(next);
}

export async function moveReleasedScheduledOrder(order: PedidoRow, next: string) {
  if (isUnpaidScheduledCard(order)) throw new Error(SCHEDULED_PAYMENT_PENDING_MESSAGE);
  const { rows: [saved] } = await pg.query<PedidoRow>(
    `UPDATE pedidos SET status = $3
      WHERE id = $1 AND empresa_id = $2 AND status = $4 AND status NOT IN ('cancelado', 'finalizado')
        AND ${SCHEDULE_ALLOWS_OPERATION}
      RETURNING *`,
    [order.id, order.empresa_id, next, order.status],
  );
  if (!saved) throw new Error(EARLY_SCHEDULE_MESSAGE);
  return saved;
}
