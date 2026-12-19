import type { PoolClient } from 'pg';
import type { PedidoRow } from '@/lib/types/domain';
import { collectOrderStock } from '@/lib/order-completion-effects';
import { readReservedUsage, roundReservation, stockFreeForOrder, type StockOrder } from '@/lib/order-stock-reservation';

export const CHECKOUT_STOCK_MESSAGE = 'A loja está sem estoque para parte deste pedido.';
export const CHECKOUT_STOCK_UNAVAILABLE_MESSAGE = 'Não foi possível conferir o estoque da loja. Tente novamente.';

export class CheckoutStockError extends Error {
  constructor(public readonly reason: 'stock_insufficient' | 'stock_unavailable') {
    super(reason === 'stock_insufficient' ? CHECKOUT_STOCK_MESSAGE : CHECKOUT_STOCK_UNAVAILABLE_MESSAGE);
  }
}

async function checkAvailability(order: StockOrder, demand: Map<number, number>, client?: PoolClient) {
  const balance = await stockFreeForOrder(order, [...demand.keys()], client);
  for (const [id, amount] of demand) {
    const stock = balance.get(id);
    const available = stock && stock.physical - stock.reservedByOthers;
    if (available == null || !Number.isFinite(available) || amount - available > 1e-8) {
      throw new CheckoutStockError('stock_insufficient');
    }
  }
}

export async function requirePublicCheckoutStock(order: StockOrder, client?: PoolClient) {
  try {
    const demand = readReservedUsage(order.estoque_reservado) ?? roundReservation(await collectOrderStock(order, client));
    await checkAvailability(order, demand, client);
  } catch (error) {
    if (error instanceof CheckoutStockError) throw error;
    console.error('Falha ao consultar estoque do checkout:', error);
    throw new CheckoutStockError('stock_unavailable');
  }
}

export async function reservePublicOrderStock(order: StockOrder & { id: number }, client: PoolClient) {
  try {
    const demand = roundReservation(await collectOrderStock(order, client, order.estoque_reservado != null));
    return await storeOrderReservation(order, demand, client);
  } catch (error) {
    if (error instanceof CheckoutStockError) throw error;
    console.error('Falha ao reservar estoque do checkout:', error);
    throw new CheckoutStockError('stock_unavailable');
  }
}

async function storeOrderReservation(
  order: StockOrder & { id: number }, demand: Map<number, number>, client: PoolClient,
) {
  await checkAvailability(order, demand, client);
  // Mesmo {} indica que o pedido está sob controle de estoque.
  const snapshot = Object.fromEntries(demand);
  await client.query(
    'UPDATE pedidos SET estoque_reservado = $3::jsonb WHERE id = $1 AND empresa_id = $2',
    [order.id, order.empresa_id, JSON.stringify(snapshot)],
  );
  return snapshot;
}

/** Somente para acrescentar itens a um pedido com reserva já aceita e travada. */
export async function extendOrderStockReservation(
  order: StockOrder & { id: number }, newItems: PedidoRow['itens'], client: PoolClient,
) {
  const demand = readReservedUsage(order.estoque_reservado);
  if (demand == null) throw new CheckoutStockError('stock_unavailable');

  try {
    const append = roundReservation(await collectOrderStock({ ...order, itens: newItems }, client, true));
    for (const [id, amount] of append) demand.set(id, (demand.get(id) ?? 0) + amount);
    return await storeOrderReservation(order, roundReservation(demand), client);
  } catch (error) {
    if (error instanceof CheckoutStockError) throw error;
    console.error('Falha ao acrescentar itens à reserva de estoque:', error);
    throw new CheckoutStockError('stock_unavailable');
  }
}
