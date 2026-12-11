import { randomUUID } from 'node:crypto';
import { decrypt, encrypt } from '@/lib/session';

export const MP_OAUTH_COOKIE = 'mp_oauth_context';
export const MP_OAUTH_SECONDS = 600;

export async function createMercadoPagoOAuthContext(empresaId: number) {
    const state = randomUUID();
    const signed = await encrypt({
        purpose: 'mercadopago-oauth', empresaId, state,
        expiresAt: Date.now() + MP_OAUTH_SECONDS * 1000,
    });
    return { state, signed };
}

export async function readMercadoPagoOAuthCompany(value?: string, state?: string | null): Promise<number | null> {
    if (!value || !state) return null;
    const context = await decrypt(value);
    if (!context || context.purpose !== 'mercadopago-oauth' || context.state !== state ||
        !Number.isSafeInteger(context.empresaId) || context.empresaId <= 0 ||
        !Number.isSafeInteger(context.expiresAt) || context.expiresAt <= Date.now()) return null;
    return context.empresaId;
}
