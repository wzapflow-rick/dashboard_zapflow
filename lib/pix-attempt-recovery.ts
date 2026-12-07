import { createHash } from 'node:crypto';
import { pg } from '@/lib/postgres';
import { PIX_AWAITING_PROVIDER } from '@/lib/integrated-pix';
import { isPixCheckoutKey } from '@/lib/pix-checkout-session';
import { PIX_CREATION_PENDING, PIX_RESERVATION_RENEWING } from '@/lib/pix-reservation-state';

type CheckoutOrder = {
  id: number; empresa_id: number; valor_total: number; chave_reenvio?: string | null;
  origem?: string | null; forma_pagamento?: string | null; tipo_pagamento?: string | null;
  status?: string | null; status_pagamento?: string | null; payment_id?: string | null;
};

export type PixProviderRecord = {
  id: number; status: string; external_reference?: string; payment_method_id?: string;
  currency_id?: string; transaction_amount?: number | string; metadata?: Record<string, unknown>;
};

export function checkoutPixAttemptTag(order: CheckoutOrder) {
  if (!isPixCheckoutKey(order.chave_reenvio)) return null;
  return createHash('sha256').update(JSON.stringify([
    'zapflash-pix-v1', order.empresa_id, order.id, order.chave_reenvio, order.payment_id ?? null,
  ])).digest('hex');
}

export function pixSubmissionPending(order: CheckoutOrder) {
  return order.origem === 'cardapio_publico' && (order.forma_pagamento || order.tipo_pagamento) === 'pix'
    && order.status === 'pagamento_pendente'
    && (order.status_pagamento === PIX_CREATION_PENDING || order.status_pagamento === PIX_RESERVATION_RENEWING)
    && checkoutPixAttemptTag(order) != null;
}

export function matchesOrderPix(order: CheckoutOrder, payment: PixProviderRecord, paymentId?: string) {
  const raw = payment.transaction_amount;
  const amount = typeof raw === 'string' && /^\d+(?:\.\d{1,2})?$/.test(raw) ? Number(raw) : raw;
  return Number.isSafeInteger(payment.id) && payment.id > 0 &&
      (!paymentId || String(payment.id) === paymentId) &&
      payment.payment_method_id === 'pix' && payment.currency_id === 'BRL' &&
      String(payment.external_reference) === String(order.id) &&
      typeof amount === 'number' && Number.isFinite(amount) && amount > 0 &&
      Math.round(amount * 100) === Math.round(Number(order.valor_total) * 100);
}

export function matchesUnlinkedPix(order: CheckoutOrder, payment: PixProviderRecord) {
  return pixSubmissionPending(order) && String(payment.id) !== order.payment_id &&
    matchesOrderPix(order, payment) && checkoutPixAttemptTag(order) === payment.metadata?.zapflash_pix_attempt;
}

export async function markPixSubmission(order: CheckoutOrder) {
  const { rows } = await pg.query(
    `UPDATE pedidos SET status_pagamento = $3 WHERE id = $1 AND empresa_id = $2
       AND payment_id::text IS NOT DISTINCT FROM $4::text AND chave_reenvio = $5
       AND origem = 'cardapio_publico' AND COALESCE(forma_pagamento, tipo_pagamento) = 'pix'
       AND status = 'pagamento_pendente'
       AND status_pagamento IS DISTINCT FROM 'aprovado'
       AND status_pagamento IS DISTINCT FROM $6
       RETURNING id`,
    [order.id, order.empresa_id, PIX_CREATION_PENDING, order.payment_id ?? null, order.chave_reenvio, PIX_RESERVATION_RENEWING],
  );
  return Boolean(rows.length);
}

// O webhook e o polling concorrem com o retorno original do POST. Só a
// mesma tentativa pendente pode aceitar o ID que foi encontrado.
export async function linkRecoveredPix(order: CheckoutOrder, payment: PixProviderRecord) {
  if (!matchesUnlinkedPix(order, payment)) return false;
  const { rows } = await pg.query(
    `UPDATE pedidos SET payment_id = $2, status_pagamento = $3
       WHERE id = $1 AND payment_id::text IS NOT DISTINCT FROM $4::text AND empresa_id = $5
         AND status_pagamento = $6 AND chave_reenvio = $7 AND status = 'pagamento_pendente'
       RETURNING id`,
    [order.id, String(payment.id), PIX_AWAITING_PROVIDER, order.payment_id ?? null,
      order.empresa_id, order.status_pagamento, order.chave_reenvio],
  );
  return Boolean(rows.length);
}
