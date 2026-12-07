import { parsePedidoItens, type PedidoItem, type PedidoRow } from '@/lib/types/domain';

export type OrderEditPriceSnapshot = Pick<PedidoRow, 'itens' | 'valor_total' | 'tipo_entrega' | 'taxa_entrega' | 'desconto'>;

function cents(value: unknown): number | null {
  if ((typeof value !== 'number' && typeof value !== 'string') || value === '') return null;
  const result = Math.round(Number(value) * 100);
  return Number.isSafeInteger(result) ? result : null;
}

function lineCents(item: PedidoItem): number | null {
  const subtotal = cents(item.subtotal);
  const price = Number(item.preco ?? item.preco_unitario ?? item.valor_unitario ?? item.valor);
  const quantity = Number(item.quantidade ?? item.qtd ?? 1);
  if (!Number.isSafeInteger(quantity) || quantity < 1) return null;
  return subtotal ?? cents(price * quantity);
}

function itemSubtotal(items: PedidoItem[], allowLegacy = false): number | null {
  let sum = 0;
  for (const item of items) {
    const value = item && typeof item === 'object' ? lineCents(item) : null;
    if (value == null || value < 0) {
      if (!allowLegacy) return null;
      continue;
    }
    sum += value;
    if (!Number.isSafeInteger(sum)) return null;
  }
  return sum;
}

/** Keep the already agreed fee/discount and any legacy balance adjustment.
 * Public checkout stores coupon and points together in `desconto`; don't deduct twice.
 * Compute the preview and the final amount from the same rule, in cents.
 */
export function priceEditedOrder(order: OrderEditPriceSnapshot, items: PedidoItem[]) {
  const subtotal = itemSubtotal(items);
  if (subtotal == null) return null;
  const previousItems = itemSubtotal(parsePedidoItens(order.itens), true);
  if (previousItems == null) return null;

  const isTable = order.tipo_entrega === 'mesa';
  const shipping = isTable ? 0 : cents(order.taxa_entrega) ?? 0;
  const discount = isTable ? 0 : cents(order.desconto) ?? 0;
  const previousTotal = cents(order.valor_total);
  const previousDocumentedTotal = Math.max(0, previousItems + shipping - discount);
  // Some sources saved only a total, or included a surcharge not represented in
  // the current columns. Important: a note-only change must never reprice them.
  const adjustment = !isTable && previousTotal != null ? previousTotal - previousDocumentedTotal : 0;
  const total = !isTable && subtotal === previousItems && previousTotal != null
    ? previousTotal
    : Math.max(0, subtotal + shipping - discount + adjustment);
  if (!Number.isSafeInteger(total)) return null;
  return {
    subtotal: subtotal / 100,
    shipping: shipping / 100,
    discount: discount / 100,
    adjustment: adjustment / 100,
    total: total / 100,
    subtotalChanged: subtotal !== previousItems,
    discountExceedsItems: subtotal !== previousItems && subtotal < discount,
  };
}
