import type { PoolClient } from 'pg';
import { COMANDA_STATUS, ORDER_STATUS } from '@/lib/constants';
import { pg } from '@/lib/postgres';
import type { Id, PedidoRow } from '@/lib/types/domain';

export async function withTableOrderTransaction<T>(run: (client: PoolClient) => Promise<T>): Promise<T> {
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

// Lock order: mesa (when needed), comanda, pedido. Hold until commit so
// changes to items and their aggregate are not observed separately.
export async function lockOpenComanda(client: PoolClient, comandaId: Id, empresaId: Id) {
  const { rows: [comanda] } = await client.query(
    'SELECT * FROM comandas WHERE id = $1 AND store_id = $2 FOR UPDATE',
    [comandaId, empresaId],
  );
  if (!comanda) throw new Error('Comanda não encontrada');
  if (comanda.status !== COMANDA_STATUS.ABERTA) throw new Error('Esta comanda já foi fechada');
  return comanda;
}

export async function lockOrderForEdit(client: PoolClient, orderId: number, empresaId: Id) {
  const { rows: [link] } = await client.query<PedidoRow>(
    'SELECT tipo_entrega, comanda_id FROM pedidos WHERE id = $1 AND empresa_id = $2',
    [orderId, empresaId],
  );
  if (!link) throw new Error('Pedido não encontrado');
  if (link.tipo_entrega === 'mesa' && link.comanda_id != null) {
    await lockOpenComanda(client, link.comanda_id, empresaId);
  }
  const { rows: [order] } = await client.query<PedidoRow>(
    'SELECT * FROM pedidos WHERE id = $1 AND empresa_id = $2 FOR UPDATE',
    [orderId, empresaId],
  );
  if (!order) throw new Error('Pedido não encontrado');
  return order;
}

// The same set of orders appears in the table preview. Recompute rather
// than adjusting the old cached number (which can already be out of date).
export async function syncComandaTotal(client: PoolClient, comandaId: Id, empresaId: Id) {
  const { rows: [comanda] } = await client.query(
    `UPDATE comandas SET total = (
       SELECT COALESCE(SUM(p.valor_total), 0)
       FROM pedidos p
       WHERE p.comanda_id = $5 AND p.empresa_id = $3
         AND p.tipo_entrega = 'mesa' AND p.status <> $4
     )
     WHERE id = $1 AND store_id = $2
     RETURNING *`,
    [comandaId, empresaId, empresaId, ORDER_STATUS.CANCELADO, comandaId],
  );
  if (!comanda) throw new Error('Comanda não encontrada');
  return comanda;
}

export async function syncOrderComanda(client: PoolClient, order: PedidoRow) {
  if (order.tipo_entrega === 'mesa' && order.comanda_id != null) {
    await syncComandaTotal(client, order.comanda_id, order.empresa_id);
  }
}
