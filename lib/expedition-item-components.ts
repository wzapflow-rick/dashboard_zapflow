import type { PedidoItem, PedidoRow } from '@/lib/types/domain';

export const MANUAL_ORDER_CHANNEL = 'Painel';

export function shouldShowCompositeTicketNames(order: Pick<PedidoRow, 'tipo_entrega' | 'canal'>): boolean {
  // Mesa e lançamentos do painel salvam as escolhas separadas do nome do item.
  // No cardápio, o nome já vem formatado e complements pode conter a receita interna.
  return order.tipo_entrega === 'mesa' || order.canal === MANUAL_ORDER_CHANNEL;
}

/** Nomes das escolhas do pedido, sem receita interna nem dados de preço/estoque. */
export function getCompositeTicketNames(item: PedidoItem): string[] {
  if (item.isComposite !== true || !Array.isArray(item.complements)) return [];
  return item.complements.flatMap(component => {
    if (component?.receita_tipo === 'item_base' || typeof component?.nome !== 'string') return [];
    const name = component.nome.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim();
    return name ? [name] : [];
  });
}
