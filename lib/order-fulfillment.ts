export const ORDER_COMPLETION_MESSAGE = 'Não foi possível registrar a conclusão. O pedido não foi finalizado.';
export const DRIVER_INVALID_MESSAGE = 'O entregador vinculado não está disponível. Remova ou troque o vínculo e tente novamente.';
export const ORDER_NOT_READY_MESSAGE = 'Finalize o preparo antes de despachar o pedido.';
export const ORDER_CHANGED_MESSAGE = 'O pedido mudou. Confira o status e tente novamente.';
export const TABLE_CLOSE_MESSAGE = 'Finalize o pedido de mesa pelo fechamento da comanda.';

export function isOrderOnRoute(status: string) {
  return status === 'entrega' || status === 'saiu_entrega';
}

export function getOrderFulfillment(order: {
  tipo_entrega?: string | null;
  endereco_entrega?: string | null;
  bairro_entrega?: string | null;
  itens?: unknown;
}): 'delivery' | 'retirada' | 'mesa' {
  if (order.tipo_entrega === 'mesa' || order.tipo_entrega === 'retirada' || order.tipo_entrega === 'delivery') {
    return order.tipo_entrega;
  }
  const address = order.endereco_entrega?.trim();
  // Compatibilidade com pedidos antigos sem tipo explícito.
  if ((address && address !== 'Retirada no balcão' && address.length > 3) ||
      order.bairro_entrega?.trim() ||
      (Array.isArray(order.itens) && order.itens.some(item =>
        /taxa de entrega|delivery/i.test(String(item?.produto || item?.nome || ''))))) {
    return 'delivery';
  }
  return 'retirada';
}

export function nextExpeditionStatus(status: string, fulfillment: ReturnType<typeof getOrderFulfillment>) {
  switch (status) {
    case 'agendado':
    case 'pagamento_pendente':
      return 'pendente';
    case 'pendente':
      return 'preparando';
    case 'preparando':
      return 'pronto';
    case 'pronto':
      return fulfillment === 'mesa' ? null : fulfillment === 'delivery' ? 'entrega' : 'finalizado';
    case 'entrega':
    case 'saiu_entrega':
      return fulfillment === 'mesa' ? null : 'finalizado';
    default:
      return null;
  }
}
