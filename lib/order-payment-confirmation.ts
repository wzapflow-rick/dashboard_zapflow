import { PIX_CREATION_PENDING, PIX_RESERVATION_RELEASED, PIX_RESERVATION_RENEWING } from '@/lib/pix-reservation-state';
import { pg } from '@/lib/postgres';
import { notifyNewOrder } from '@/lib/push';
import { SCHEDULE_IS_DUE } from '@/lib/scheduled-order-status';
import { sendOrderStatusMessage, sendOwnerNewOrderMessage } from '@/lib/whatsapp';

/**
 * Confirma o pagamento sem adiantar um preparo agendado.
 * A atualização condicional torna webhook, retorno do pagamento e polling idempotentes.
 */
export async function confirmPublicOrderPayment(orderId: number, scopedEmpresaId: number, expectedPaymentId?: string): Promise<boolean> {
  if (!Number.isSafeInteger(orderId) || orderId <= 0 || !Number.isSafeInteger(scopedEmpresaId) || scopedEmpresaId <= 0) return false;

  const result = await pg.query(
    `UPDATE pedidos
        SET status_pagamento = 'aprovado',
            status = CASE
              WHEN status = 'cancelado' THEN status
              WHEN data_agendamento IS NOT NULL AND NOT ${SCHEDULE_IS_DUE}
                AND status IN ('agendado', 'pendente', 'pagamento_pendente', 'aguardando_pagamento') THEN 'agendado'
              WHEN status = 'agendado' AND data_agendamento IS NULL THEN status
              WHEN status IN ('agendado', 'pagamento_pendente', 'aguardando_pagamento') THEN 'pendente'
              ELSE status
            END
      WHERE id = $1 AND empresa_id = $6 AND status_pagamento IS DISTINCT FROM 'aprovado'
        AND ($2::text IS NULL OR payment_id::text = $2)
        AND status_pagamento IS DISTINCT FROM $3
        AND status_pagamento IS DISTINCT FROM $4
        AND status_pagamento IS DISTINCT FROM $5
      RETURNING *, data_agendamento::text AS horario_agendado`,
    [orderId, expectedPaymentId ?? null, PIX_RESERVATION_RELEASED, PIX_RESERVATION_RENEWING, PIX_CREATION_PENDING, scopedEmpresaId],
  );
  const order = result.rows?.[0] as Record<string, any> | undefined;
  if (!order) return false;
  // Um Pix que chega depois do cancelamento não ressuscita o pedido nem
  // dispara avisos. O valor recebido ainda fica registrado no financeiro.
  if (order.status === 'cancelado') return true;

  const empresaId = Number(order.empresa_id);
  const customerPhone = String(order.telefone_cliente || '').trim();
  const tasks: Promise<unknown>[] = [];

  if (customerPhone) {
    tasks.push(
      sendOrderStatusMessage(
        customerPhone, orderId, 'aprovado', empresaId, order.tipo_entrega,
        order.status === 'agendado' ? String(order.horario_agendado || '') : undefined,
      )
        .catch((error) => console.error('[OrderPayment] Falha no WhatsApp de confirmação ao cliente:', error)),
    );
  }

  if (order.status !== 'agendado') tasks.push(
    notifyNewOrder(empresaId, {
      id: orderId,
      clienteNome: order.cliente_nome,
      total: order.valor_total,
      origem: order.origem,
    }),
  );

  try {
    const empresa = await pg.findById('empresas', empresaId) as Record<string, any> | null;
    const ownerPhone = String(empresa?.telefone_loja || '').trim();
    if (empresa?.notificar_pedido_whatsapp === true && ownerPhone) {
      let itens: any[] = [];
      try {
        const parsed = typeof order.itens === 'string' ? JSON.parse(order.itens) : order.itens;
        if (Array.isArray(parsed)) itens = parsed;
      } catch {
        console.warn(`[OrderPayment] Itens do pedido ${orderId} não puderam ser lidos para o aviso ao lojista`);
      }

      const pagamentoLabel: Record<string, string> = {
        pix: 'PIX',
        dinheiro: 'Dinheiro',
        cartao: 'Cartão',
      };
      const formaPagamento = String(order.forma_pagamento || order.tipo_pagamento || '');

      tasks.push(
        sendOwnerNewOrderMessage({
          ownerPhone,
          orderId,
          total: Number(order.valor_total || 0),
          clienteNome: String(order.cliente_nome || 'Cliente'),
          clienteTelefone: String(order.telefone_cliente || ''),
          isDelivery: order.tipo_entrega === 'delivery',
          endereco: String(order.endereco_entrega || ''),
          itens,
          pagamento: pagamentoLabel[formaPagamento] || formaPagamento,
          observacoes: String(order.observacoes || ''),
          agendadoPara: order.horario_agendado != null || order.status === 'agendado'
            ? String(order.horario_agendado || '') : null,
          pagamentoConfirmado: true,
        }).catch((error) => console.error('[OrderPayment] Falha no WhatsApp de novo pedido ao lojista:', error)),
      );
    }
  } catch (error) {
    console.error('[OrderPayment] Falha ao consultar preferências do lojista:', error);
  }

  await Promise.allSettled(tasks);
  return true;
}
