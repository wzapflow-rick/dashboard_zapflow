/** @jest-environment node */

import { decrypt, encrypt } from '@/lib/session';
import { createMercadoPagoOAuthContext, MP_OAUTH_SECONDS, readMercadoPagoOAuthCompany } from './mercadopago-oauth';

jest.mock('@/lib/session', () => ({ encrypt: jest.fn(), decrypt: jest.fn() }));

test('emite autorizações distintas, vinculadas à loja, que expiram em dez minutos', async () => {
    jest.mocked(encrypt).mockResolvedValue('contexto-assinado-qa');
    const now = jest.spyOn(Date, 'now').mockReturnValue(100_000);
    try {
        const first = await createMercadoPagoOAuthContext(17);
        const second = await createMercadoPagoOAuthContext(17);
        expect(first.state).not.toBe(second.state);
        expect(encrypt).toHaveBeenNthCalledWith(1, {
            empresaId: 17, purpose: 'mercadopago-oauth',
            state: first.state, expiresAt: 100_000 + MP_OAUTH_SECONDS * 1000,
        });
        expect(first.signed).toBe('contexto-assinado-qa');

        const payload = jest.mocked(encrypt).mock.calls[0][0];
        jest.mocked(decrypt).mockResolvedValue(payload);
        expect(await readMercadoPagoOAuthCompany(first.signed, first.state)).toBe(17);
        now.mockReturnValue(payload.expiresAt);
        expect(await readMercadoPagoOAuthCompany(first.signed, first.state)).toBeNull();
    } finally {
        now.mockRestore();
    }
});
