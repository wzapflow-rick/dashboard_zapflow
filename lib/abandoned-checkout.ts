import { pg } from '@/lib/postgres';

import { CARD_CREATION_PENDING, CARD_NOT_SUBMITTED } from '@/lib/abandoned-checkout-state';

/** Bounded and store-scoped. Run before starting any order/stock transaction. */
export async function releaseAbandonedCheckouts(empresaId: number) {
    if (!Number.isSafeInteger(empresaId) || empresaId <= 0) return false;
    try {
        await pg.query('SELECT zapflash_expire_abandoned_checkout($1::bigint)', [empresaId]);
        return true;
    } catch (error) {
        // Keep the menu readable and fall back to holding stock on failure.
        if ((error as { code?: string }).code !== '42883') {
            console.error('[CHECKOUT_EXPIRY] Não foi possível liberar reservas vencidas.');
        }
        return false;
    }
}

export async function markInitialCardSubmission(order: { id: number; empresa_id: number }, key: string) {
    const { rows } = await pg.query(
        `UPDATE pedidos SET status_pagamento = $4 WHERE id = $1 AND empresa_id = $2
            AND chave_reenvio = $3 AND origem = 'cardapio_publico'
            AND COALESCE(forma_pagamento, tipo_pagamento) = 'cartao'
            AND status IN ('pagamento_pendente', 'aguardando_pagamento') AND payment_id IS NULL
            AND (status_pagamento IS NULL OR status_pagamento IN ($4, $5))
            RETURNING id`,
        [order.id, order.empresa_id, key, CARD_CREATION_PENDING, CARD_NOT_SUBMITTED],
    );
    return rows.length > 0;
}
