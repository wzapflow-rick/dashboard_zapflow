// Payments API: https://www.mercadopago.com.br/developers/pt/docs/checkout-api-payments/response-handling/query-results
export type PixCheckoutState =
    | 'not_started' | 'waiting' | 'verifying' | 'awaiting_expiry'
    | 'approved' | 'expired' | 'cancelled' | 'rejected' | 'order_cancelled';

export interface PixCheckoutStatus {
    state: PixCheckoutState;
    attemptId?: string;
    expiresAt?: string;
    retrySameAttempt?: boolean;
}

export function canReplaceCheckoutPix(status: PixCheckoutStatus): boolean {
    return status.state === 'expired' || status.state === 'cancelled' || status.state === 'rejected';
}

export function classifyCheckoutPix(payment: {
    id: number; status: string; status_detail?: string; date_of_expiration?: string;
}, now = Date.now()): PixCheckoutStatus {
    const attemptId = String(payment.id);
    const rawExpiry = payment.date_of_expiration;
    const expires = typeof rawExpiry === 'string' && /(?:Z|[+-]\d{2}:?\d{2})$/i.test(rawExpiry)
        ? Date.parse(rawExpiry) : NaN;
    const expiresAt = Number.isFinite(expires) ? new Date(expires).toISOString() : undefined;

    if (payment.status === 'approved') return { state: 'approved', attemptId };
    if (payment.status === 'cancelled') {
        return { state: payment.status_detail === 'expired' ? 'expired' : 'cancelled', attemptId, expiresAt };
    }
    if (payment.status === 'rejected') return { state: 'rejected', attemptId, expiresAt };
    // The clock can hide a stale QR, but only a terminal provider reply can
    // authorize creating another charge. An in-flight transfer may still clear.
    if (expires <= now) return { state: 'awaiting_expiry', attemptId, expiresAt };
    if (payment.status === 'pending') return { state: 'waiting', attemptId, expiresAt };
    return { state: 'verifying', attemptId, expiresAt };
}
