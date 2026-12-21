import { assertCanMoveOrderWithCard } from '@/lib/integrated-card';
import type { PoolClient } from 'pg';
import { assertCanCancelOrderWithPix } from '@/lib/integrated-pix';
import { pg } from '@/lib/postgres';
import type { Id, PedidoRow } from '@/lib/types/domain';

export const DRIVER_WORK_STATUSES = "('pendente', 'preparando', 'pronto', 'entrega', 'saiu_entrega')";

export async function withDriverWorkTransaction<T>(run: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pg.getClient();
  try {
    await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
    const result = await run(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function lockDriverOrder(client: PoolClient, orderId: number, empresaId: Id) {
  const { rows: [order] } = await client.query<PedidoRow>(
    'SELECT * FROM pedidos WHERE id = $1 AND empresa_id = $2 FOR UPDATE',
    [orderId, empresaId],
  );
  if (!order) throw new Error('Pedido não encontrado');
  return order;
}

// Lock order first, then drivers in ascending ID order. Recount in a separate
// statement after acquiring the locks, so concurrent transactions are visible.
export async function lockWorkDrivers(client: PoolClient, empresaId: Id, ids: (Id | null | undefined)[]) {
  const driverIds = [...new Set(ids.filter(id => id != null).map(Number))];
  if (!driverIds.length) return [];
  const { rows } = await client.query<{ id: number; ativo: boolean; status: string | null }>(
    `SELECT id, ativo, status FROM entregadores WHERE empresa_id = $1 AND id = ANY($2::int[])
     ORDER BY id FOR UPDATE`,
    [empresaId, driverIds],
  );
  return rows;
}

export async function refreshDriverWorkload(client: PoolClient, empresaId: Id, ids: number[], goOnline = false) {
  if (!ids.length) return;
  await client.query(
    `UPDATE entregadores d SET status = CASE WHEN EXISTS (
       SELECT 1 FROM pedidos p WHERE p.empresa_id = d.empresa_id AND p.entregador_id = d.id
         AND p.status IN ${DRIVER_WORK_STATUSES}
     ) THEN 'ocupado' ELSE 'disponivel' END
     WHERE d.empresa_id = $1 AND d.id = ANY($2::int[]) AND d.ativo IS TRUE
       AND ($3::boolean OR lower(d.status) IS DISTINCT FROM 'offline')`,
    [empresaId, ids, goOnline],
  );
}

export async function cancelDriverOrder(orderId: number, empresaId: Id, motivo?: string) {
  return withDriverWorkTransaction(async client => {
    const order = await lockDriverOrder(client, orderId, empresaId);
    if (order.status === 'cancelado') return order;
    if (order.status === 'finalizado') throw new Error('Pedido finalizado não pode ser cancelado.');
    // A abertura/renovação do Pix também altera esta linha antes de enviar a
    // cobrança. Decidir sob o lock impede cancelar com uma leitura antiga.
    assertCanCancelOrderWithPix(order);
    const drivers = await lockWorkDrivers(client, empresaId, [order.entregador_id]);
    const observacoes = motivo
      ? [order.observacoes, `❌ CANCELADO (${new Date().toLocaleString('pt-BR')}): ${motivo}`].filter(Boolean).join('\n')
      : order.observacoes;
    const { rows: [saved] } = await client.query<PedidoRow>(
      "UPDATE pedidos SET status = 'cancelado', observacoes = $3 WHERE id = $1 AND empresa_id = $2 RETURNING *",
      [orderId, empresaId, observacoes ?? null],
    );
    await refreshDriverWorkload(client, empresaId, drivers.map(d => d.id));
    return saved;
  });
}

// Uma aba antiga não pode reabrir um pedido terminal e repetir a conclusão.
export async function updateOpenOrderStatus(order: PedidoRow, next: string) {
  assertCanMoveOrderWithCard(order, next);
  const { rows: [updated] } = await pg.query<PedidoRow>(
    `UPDATE pedidos SET status = $3 WHERE id = $1 AND empresa_id = $2
       AND status = $4 AND status NOT IN ('finalizado', 'cancelado')
       AND status_pagamento IS NOT DISTINCT FROM $5
     RETURNING *`, [order.id, order.empresa_id, next, order.status, order.status_pagamento ?? null],
  );
  if (!updated) throw new Error('O pedido mudou. Confira o status e tente novamente.');
  return updated;
}
