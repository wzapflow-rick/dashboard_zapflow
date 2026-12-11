import { saveExternalDeliveryOrderOnce } from '@/lib/external-delivery-order-store';

type IFoodOrderDraft = {
  empresaId: number;
  externalOrderId: string;
  customerId: number | null;
  items: string;
  total: number;
  deliveryFee: number;
  orderType: string;
  address: string | null;
  payment: string;
};

/** Mantém os campos usados pela importação direta do iFood. */
export function saveIFoodOrderOnce(order: IFoodOrderDraft): Promise<number | string | null> {
  return saveExternalDeliveryOrderOnce({
    empresa_id: order.empresaId,
    pedido_externo_id: order.externalOrderId,
    origem: 'ifood',
    cliente_id: order.customerId,
    itens: order.items,
    valor_total: order.total,
    taxa_entrega: order.deliveryFee,
    tipo_pedido: order.orderType,
    endereco_entrega: order.address,
    forma_pagamento: order.payment,
    status: 'pendente',
  });
}
