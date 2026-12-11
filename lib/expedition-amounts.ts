import type { PedidoItem } from '@/lib/types/domain';

export function readExpeditionAmount(value: unknown): number | undefined {
  if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return undefined;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

export function readExpeditionItemAmounts(item: PedidoItem) {
  return {
    qtd: readExpeditionAmount(item.quantidade ?? item.qtd) || 1,
    preco: readExpeditionAmount(item.preco ?? item.preco_unitario ?? item.valor_unitario ?? item.valor),
    subtotal: readExpeditionAmount(item.subtotal),
  };
}
