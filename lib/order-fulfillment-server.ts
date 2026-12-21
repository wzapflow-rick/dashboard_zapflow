import { assertCanMoveOrderWithCard } from '@/lib/integrated-card';
import { applyOrderCompletion } from '@/lib/order-completion-effects';
import { sendOrderStatusMessage } from '@/lib/whatsapp';
import type { PoolClient, QueryResultRow } from 'pg';
import { lockDriverOrder, lockWorkDrivers, refreshDriverWorkload, withDriverWorkTransaction } from '@/lib/driver-workload';
import { pg } from '@/lib/postgres';
import type { PedidoRow } from '@/lib/types/domain';
import { assertCanMoveOrderWithPix } from '@/lib/integrated-pix';
import { isUnpaidScheduledCard, SCHEDULE_ALLOWS_OPERATION } from '@/lib/scheduled-order-status';
import { EARLY_SCHEDULE_MESSAGE, SCHEDULED_PAYMENT_PENDING_MESSAGE } from '@/lib/scheduled-order-messages';
import {
  DRIVER_INVALID_MESSAGE, ORDER_COMPLETION_MESSAGE, ORDER_CHANGED_MESSAGE, ORDER_NOT_READY_MESSAGE, TABLE_CLOSE_MESSAGE,
  getOrderFulfillment, isOrderOnRoute,
} from '@/lib/order-fulfillment';

type FulfillmentStatus = 'pronto' | 'entrega' | 'finalizado';

export async function moveOrderFulfillment(order: PedidoRow, next: FulfillmentStatus, driverId?: number) {
  if (next !== 'finalizado') return persistOrderFulfillment(order, next, driverId);

  const completed = await withDriverWorkTransaction(async client => {
    const current = await lockDriverOrder(client, order.id, order.empresa_id);
    const drivers = await lockWorkDrivers(client, current.empresa_id, [current.entregador_id]);
    const saved = await persistOrderFulfillment(current, next, driverId, client);
    try {
      await applyOrderCompletion(client, saved, drivers[0]?.id);
    } catch (error) {
      console.error('Falha ao registrar efeitos de conclusão', error);
      throw new Error(ORDER_COMPLETION_MESSAGE);
    }
    await refreshDriverWorkload(client, current.empresa_id, drivers.map(d => d.id));
    return saved;
  });
  if (completed.telefone_cliente) {
    sendOrderStatusMessage(completed.telefone_cliente, completed.id, 'finalizado',
      Number(completed.empresa_id), getOrderFulfillment(completed))
        .catch(err => console.error('Falha ao enviar aviso de conclusão:', err));
  }
  return completed;
}

async function persistOrderFulfillment(order: PedidoRow, next: FulfillmentStatus, driverId?: number, client?: PoolClient) {
  const query = <T extends QueryResultRow>(sql: string, values: unknown[]) =>
    client ? client.query<T>(sql, values) : pg.query<T>(sql, values);
  assertCanMoveOrderWithPix(order, next);
  if (isUnpaidScheduledCard(order)) throw new Error(SCHEDULED_PAYMENT_PENDING_MESSAGE);
  assertCanMoveOrderWithCard(order, next);

  if (order.data_agendamento != null || order.status === 'agendado') {
    const { rows: [clock] } = await query<{ allowed: boolean }>(
      `SELECT ${SCHEDULE_ALLOWS_OPERATION} AS allowed FROM pedidos WHERE id = $1 AND empresa_id = $2`,
      [order.id, order.empresa_id],
    );
    if (clock && !clock.allowed) throw new Error(EARLY_SCHEDULE_MESSAGE);
  }

  const fulfillment = getOrderFulfillment(order);
  if (next === 'pronto' && order.status !== 'preparando') throw new Error(ORDER_CHANGED_MESSAGE);
  if (next === 'entrega') {
    if (fulfillment !== 'delivery' || order.status !== 'pronto') throw new Error(ORDER_NOT_READY_MESSAGE);
  }
  if (next === 'finalizado') {
    if (fulfillment === 'mesa') throw new Error(TABLE_CLOSE_MESSAGE);
    if (!isOrderOnRoute(order.status) &&
        !(fulfillment === 'retirada' && order.status === 'pronto')) {
      throw new Error(ORDER_CHANGED_MESSAGE);
    }
  }

  // Consome a transição uma única vez, mesmo com duas pessoas atualizando o pedido.
  const { rows: [saved] } = await query<PedidoRow>(
    `UPDATE pedidos SET status = $3
      WHERE id = $1 AND empresa_id = $2 AND status = $4
        AND ${SCHEDULE_ALLOWS_OPERATION}
        AND status_pagamento IS NOT DISTINCT FROM $5
        AND tipo_entrega IS NOT DISTINCT FROM $6
        AND ($7::int IS NULL OR entregador_id = $7)
        AND ($3 <> 'entrega' OR entregador_id IS NOT DISTINCT FROM $8::int)
        AND (($7 IS NULL AND ($3 <> 'entrega' OR entregador_id IS NULL)) OR EXISTS (
          SELECT 1 FROM entregadores d
          WHERE d.id = pedidos.entregador_id AND d.empresa_id = pedidos.empresa_id
            AND ($3 <> 'entrega' OR d.ativo IS TRUE)
        ))
      RETURNING *`,
    [order.id, order.empresa_id, next, order.status, order.status_pagamento ?? null, order.tipo_entrega ?? null, driverId ?? null, order.entregador_id ?? null],
  );

  if (!saved) {
    if (next === 'entrega') {
      const { rows: [invalidAssignment] } = await query(
        `SELECT 1 FROM pedidos p
          WHERE p.id = $1 AND p.empresa_id = $2 AND p.status = 'pronto'
            AND p.entregador_id = $3::int AND NOT EXISTS (
              SELECT 1 FROM entregadores d
               WHERE d.id = p.entregador_id AND d.empresa_id = p.empresa_id AND d.ativo IS TRUE
            )`,
        [order.id, order.empresa_id, order.entregador_id ?? null],
      );
      if (invalidAssignment) throw new Error(DRIVER_INVALID_MESSAGE);
    }
    throw new Error(ORDER_CHANGED_MESSAGE);
  }
  return saved;
}
