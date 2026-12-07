import { pg } from '@/lib/postgres';
import { withDriverWorkTransaction } from '@/lib/driver-workload';
import { requirePublicCheckoutStock } from '@/lib/public-checkout-stock';
import { PIX_CREATION_PENDING, PIX_RESERVATION_RELEASED, PIX_RESERVATION_RENEWING } from '@/lib/pix-reservation-state';
import type { PedidoRow } from '@/lib/types/domain';

export type ReservedPixOrder = Pick<PedidoRow, 'id' | 'empresa_id' | 'estoque_reservado' | 'cupom_checkout_id'>;

// Só os consumidores de uma resposta terminal autenticada da API do MP chamam esta função.
export async function releaseVerifiedPixReservation(order: ReservedPixOrder, paymentId: string) {
  // A mudança de estado libera também o cupom reservado pela cobrança.
  await pg.query(
    `UPDATE pedidos SET status_pagamento = $4
     WHERE id = $1 AND empresa_id = $2 AND payment_id::text = $3
       AND origem = 'cardapio_publico' AND COALESCE(forma_pagamento, tipo_pagamento) = 'pix'
       AND status = 'pagamento_pendente'
       AND status_pagamento IS DISTINCT FROM 'aprovado'
       AND status_pagamento IS DISTINCT FROM $4
       AND status_pagamento IS DISTINCT FROM $5
       AND status_pagamento IS DISTINCT FROM $6`,
    [order.id, order.empresa_id, paymentId, PIX_RESERVATION_RELEASED, PIX_RESERVATION_RENEWING, PIX_CREATION_PENDING],
  );
}

// Fixa as reservas ANTES do POST. O ID anterior não muda até o MP devolver
// o novo ID; confirmações terminais atrasadas não podem soltar a nova reserva.
export async function holdReservationsForPixReplacement(order: ReservedPixOrder, previousPaymentId: string) {
  return withDriverWorkTransaction(async client => {
    const { rows: [current] } = await client.query<PedidoRow>(
      `SELECT * FROM pedidos WHERE id = $1 AND empresa_id = $2 AND payment_id::text = $3
       AND origem = 'cardapio_publico' AND COALESCE(forma_pagamento, tipo_pagamento) = 'pix'
       AND status = 'pagamento_pendente'
       AND (estoque_reservado IS NOT NULL OR cupom_checkout_id IS NOT NULL) FOR UPDATE`,
      [order.id, order.empresa_id, previousPaymentId],
    );
    if (!current || current.status_pagamento === 'aprovado') return false;
    // Após resposta incerta, a mesma chave do MP reconcilia a tentativa
    // anterior sem abrir mão do estoque que já foi reservado para ela.
    if (current.status_pagamento === PIX_RESERVATION_RENEWING) return true;
    if (current.status_pagamento !== PIX_RESERVATION_RELEASED) return false;
    await requirePublicCheckoutStock(current, client);
    // A transição abaixo retoma o cupom ou aborta, antes de enviar uma nova cobrança.
    await client.query(
      'UPDATE pedidos SET status_pagamento = $3 WHERE id = $1 AND empresa_id = $2',
      [current.id, current.empresa_id, PIX_RESERVATION_RENEWING],
    );
    return true;
  });
}
