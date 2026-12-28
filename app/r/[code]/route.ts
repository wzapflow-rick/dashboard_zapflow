import { NextRequest, NextResponse } from 'next/server';
import { AFFILIATE_COOKIE, AFFILIATE_LANDING, AFFILIATE_WINDOW_SECONDS, recordAffiliateVisit } from '@/lib/affiliate-attribution';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const response = NextResponse.redirect(AFFILIATE_LANDING, 302);
  response.headers.set('Cache-Control', 'private, no-store');
  const purpose = request.headers.get('sec-purpose') || request.headers.get('purpose') || '';
  const agent = request.headers.get('user-agent') || '';
  // Common social preview crawlers and prefetch requests are not real clicks.
  if (/prefetch|prerender/i.test(purpose) || /bot|crawler|spider|facebookexternalhit/i.test(agent)) return response;
  try {
    const visit = await recordAffiliateVisit(code, request.cookies.get(AFFILIATE_COOKIE)?.value);
    if (visit) response.cookies.set(AFFILIATE_COOKIE, visit, {
      httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax',
      maxAge: AFFILIATE_WINDOW_SECONDS, path: '/',
    });
  } catch { console.warn('[Afiliados] Link aberto sem registro de origem'); }
  return response;
}
