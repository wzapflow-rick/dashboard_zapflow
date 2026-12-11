import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { saveMercadoPagoAccount } from '@/lib/mercadopago-account';
import { MP_OAUTH_COOKIE, readMercadoPagoOAuthCompany } from '@/lib/mercadopago-oauth';

export async function GET(request: NextRequest) {
    const settings = new URL('/dashboard/settings?section=payments', request.url);
    const params = request.nextUrl.searchParams;
    let consumeContext = false;

    function redirect(key: 'success' | 'error', value: string) {
        settings.searchParams.set(key, value);
        const response = NextResponse.redirect(settings);
        if (consumeContext) {
            response.cookies.set(MP_OAUTH_COOKIE, '', {
                path: '/api/auth/mercadopago/callback', maxAge: 0, httpOnly: true,
                secure: process.env.NODE_ENV === 'production', sameSite: 'lax',
            });
        }
        return response;
    }

    try {
        const cookieStore = await cookies();
        const empresaId = await readMercadoPagoOAuthCompany(cookieStore.get(MP_OAUTH_COOKIE)?.value, params.get('state'));
        if (!empresaId) return redirect('error', 'mp_no_empresa');

        consumeContext = true;
        const code = params.get('code');
        if (params.has('error') || !code) return redirect('error', 'mp_auth_failed');

        const response = await fetch('https://api.mercadopago.com/oauth/token', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
                client_id: process.env.MP_CLIENT_ID || '',
                client_secret: process.env.MP_CLIENT_SECRET || '',
                grant_type: 'authorization_code',
                code,
                redirect_uri: `${process.env.NEXT_PUBLIC_APP_URL || 'https://cardapio.wzapflow.com.br'}/api/auth/mercadopago/callback`,
            }),
        });
        if (!response.ok) return redirect('error', 'mp_token_failed');

        const data = await response.json();
        const userId = String(data?.user_id ?? '');
        if (!/^[1-9]\d*$/.test(userId) || typeof data.access_token !== 'string' || !data.access_token.trim()) {
            return redirect('error', 'mp_token_failed');
        }

        const status = await saveMercadoPagoAccount(empresaId, {
            userId,
            accessToken: data.access_token,
            publicKey: typeof data.public_key === 'string' ? data.public_key : null,
            refreshToken: typeof data.refresh_token === 'string' ? data.refresh_token : null,
        });
        return status === 'saved' ? redirect('success', 'mp_connected') : redirect('error', status);
    } catch {
        console.error('[MP callback] Não foi possível concluir a autorização.');
        return redirect('error', 'internal_error');
    }
}
