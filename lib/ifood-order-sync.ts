import { saveCustomerByPhone } from '@/lib/customer-records';
import { saveIFoodOrderOnce } from '@/lib/ifood-order-store';
import { pg } from '@/lib/postgres';
import { PEDIDOS_TABLE } from '@/lib/tables';
import {
  acknowledgeIFoodEvents,
  convertIFoodOrderToZapFlow,
  getIFoodOrderDetails,
  normalizeIFoodMerchantId,
  pollIFoodOrders,
} from '@/lib/ifood';

type ImportedOrder = { id: number | string; clienteNome: string; total: number };

export async function importIFoodOrders(
  accessToken: string,
  empresaId: number,
  merchantId: string,
  onNewOrder?: (order: ImportedOrder) => void | Promise<unknown>,
) {
  const scope = normalizeIFoodMerchantId(merchantId);
  if (!scope) throw new Error('Informe o ID da loja na integração do iFood.');
  const events = await pollIFoodOrders(accessToken, scope);
  const ready = new Set<string>();
  const retry = new Set<string>();
  let newOrders = 0;
  for (const event of events) {
    if (ready.has(event.id) || retry.has(event.id)) continue;
    // Nunca processa ou confirma um evento cuja loja não esteja comprovada.
    if (normalizeIFoodMerchantId(event.merchantId) !== scope) {
      retry.add(event.id);
      continue;
    }
    if (event.code !== 'PLC') {
      // Os demais eventos não fazem parte da importação de novos pedidos.
      ready.add(event.id);
      continue;
    }

    let imported: ImportedOrder | undefined;
    try {
      if (!event.orderId) {
        retry.add(event.id);
        continue;
      }
      const existing = await pg.query(
        `SELECT id FROM ${PEDIDOS_TABLE}
         WHERE empresa_id = $1 AND pedido_externo_id = $2 AND origem = 'ifood' LIMIT 1`,
        [empresaId, event.orderId],
      );
      if (existing.rows.length === 0) {
        const details = await getIFoodOrderDetails(accessToken, event.orderId);
        if (!details || details.id !== event.orderId || normalizeIFoodMerchantId(details.merchant?.id) !== scope) {
          retry.add(event.id);
          continue;
        }
        const order = convertIFoodOrderToZapFlow(details, empresaId);
        const customer = await saveCustomerByPhone(empresaId, order.cliente_telefone, {
          nome: order.cliente_nome,
        });
        const id = await saveIFoodOrderOnce({
          empresaId,
          customerId: customer?.id ?? null,
          externalOrderId: event.orderId,
          items: JSON.stringify(order.itens),
          total: order.valor_total,
          deliveryFee: order.taxa_entrega,
          orderType: order.tipo_pedido,
          address: order.endereco ? JSON.stringify(order.endereco) : null,
          payment: order.pagamento,
        });
        if (id !== null) {
          imported = { id, clienteNome: order.cliente_nome, total: order.valor_total };
          newOrders++;
        }
      }
      // Só confirma a entrega do evento após encontrar ou gravar o pedido.
      ready.add(event.id);
    } catch {
      console.error('[iFood] Falha ao importar pedido; evento não confirmado.');
      retry.add(event.id);
    }

    if (imported && onNewOrder) {
      try {
        void Promise.resolve(onNewOrder(imported)).catch(() => {
          console.warn('[iFood] Pedido salvo; falha na notificação.');
        });
      } catch {
        console.warn('[iFood] Pedido salvo; falha na notificação.');
      }
    }
  }

  const confirmed = ready.size === 0 || await acknowledgeIFoodEvents(accessToken, [...ready]);
  return {
    newOrders,
    eventsProcessed: confirmed ? ready.size : 0,
    pendingEvents: retry.size + (confirmed ? 0 : ready.size),
  };
}
