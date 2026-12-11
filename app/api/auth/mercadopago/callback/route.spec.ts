/** @jest-environment node */

import type { NextRequest } from 'next/server';
import { cookies } from 'next/headers';
import { saveMercadoPagoAccount } from '@/lib/mercadopago-account';
import { MP_OAUTH_COOKIE, readMercadoPagoOAuthCompany } from '@/lib/mercadopago-oauth';
import { GET } from './route';

jest.mock('@/lib/mercadopago-account', () => ({ saveMercadoPagoAccount: jest.fn() }));
jest.mock('@/lib/mercadopago-oauth', () => ({
    MP_OAUTH_COOKIE: 'mp_oauth_context',
    readMercadoPagoOAuthCompany: jest.fn(),
}));
jest.mock('next/headers', () => ({ cookies: jest.fn() }));
jest.mock('next/server', () => ({
    NextResponse: { redirect: (location: URL) => ({ headers: new Headers({ Location: location.href }), cookies: { set: jest.fn() } }) },
}));

const fetchMock = jest.mocked(global.fetch);
const context = jest.mocked(readMercadoPagoOAuthCompany);
const save = jest.mocked(saveMercadoPagoAccount);

function callback() {
    const url = new URL('https://qa.invalid/api/auth/mercadopago/callback?state=estado-qa&code=codigo-qa');
    return GET({ url: url.href, nextUrl: url } as NextRequest);
}

beforeEach(() => {
    jest.resetAllMocks();
    jest.mocked(cookies).mockResolvedValue({
        get: (key: string) => key === MP_OAUTH_COOKIE ? { value: 'contexto-qa' } : undefined,
    } as Awaited<ReturnType<typeof cookies>>);
});

test('retorno com autorização válida mantém a conta anterior se a troca estiver bloqueada', async () => {
    context.mockResolvedValue(17);
    fetchMock.mockResolvedValue({
        ok: true, json: async () => ({ user_id: 123, access_token: 'token-ficticio-qa' }),
    } as Response);
    save.mockResolvedValue('mp_payments_pending');
    const response = await callback();
    expect(context).toHaveBeenCalledWith('contexto-qa', 'estado-qa');
    expect(save).toHaveBeenCalledWith(17, { userId: '123', accessToken: 'token-ficticio-qa', publicKey: null, refreshToken: null });
    expect(new URL(response.headers.get('location')!).searchParams.get('error')).toBe('mp_payments_pending');
    expect(response.cookies.set).toHaveBeenCalledWith(MP_OAUTH_COOKIE, '', expect.objectContaining({ maxAge: 0 }));
});

test('sem contexto válido não consulta o provedor nem altera a conta', async () => {
    context.mockResolvedValue(null);
    const response = await callback();
    expect(new URL(response.headers.get('location')!).searchParams.get('error')).toBe('mp_no_empresa');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
});
