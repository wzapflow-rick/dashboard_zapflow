import { createHash, randomUUID } from 'node:crypto';
import { pg } from '@/lib/postgres';

export const AFFILIATE_COOKIE = 'zf_affiliate_visit';
export const AFFILIATE_WINDOW_SECONDS = 30 * 24 * 60 * 60;
export const AFFILIATE_LINK_BASE = 'https://cardapio.wzapflow.com.br/r/';
export const AFFILIATE_LANDING = 'https://www.wzapflow.com.br/#demo';
export const codePattern = /^[a-z0-9][a-z0-9-]{2,47}$/;
export const uuidPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

const checkoutKey = (token: string) => createHash('sha256').update(token).digest('hex');

export function affiliateCode(name: string) {
  const slug = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30).replace(/-$/, '');
  return (slug || 'parceiro') + '-' + randomUUID().slice(0, 8);
}

// This count is an opening of a link, not a verified person or an on-page view.
export async function recordAffiliateVisit(code: string, previous?: string | null): Promise<string | null> {
  if (process.env.VERCEL_ENV === 'preview' || !codePattern.test(code)) return null;
  const visitor = previous && uuidPattern.test(previous) ? previous : null;
  const id = randomUUID();
  const { rows } = await pg.query<{ id: string }>(`
    WITH partner AS (
      SELECT id FROM public.zapflash_affiliates WHERE code = $1 AND active = true
    ), repeated AS (
      UPDATE public.zapflash_affiliate_visits v
      SET clicks = clicks + 1
      FROM partner p WHERE v.id = $2::uuid AND v.affiliate_id = p.id
        AND v.created_at > now() - interval '30 days'
      RETURNING v.id
    ), created AS (
      INSERT INTO public.zapflash_affiliate_visits (id, affiliate_id)
      SELECT $3::uuid, id FROM partner WHERE NOT EXISTS (SELECT 1 FROM repeated)
      RETURNING id
    )
    SELECT id FROM repeated UNION ALL SELECT id FROM created
  `, [code, visitor, id]);
  return rows[0]?.id ?? null;
}

// Persist the attribution before external checkout. Never send referral/cookie to the provider.
export async function rememberAffiliateCheckout(visit: string | undefined, token: string) {
  if (process.env.VERCEL_ENV === 'preview' || !visit || !uuidPattern.test(visit) || !uuidPattern.test(token)) return;
  try {
    await pg.query(`
      INSERT INTO public.zapflash_affiliate_checkout_refs (signup_key, visit_id)
      SELECT $1, v.id FROM public.zapflash_affiliate_visits v
      JOIN public.zapflash_affiliates a ON a.id = v.affiliate_id
      WHERE v.id = $2::uuid AND a.active AND v.created_at > now() - interval '30 days'
      ON CONFLICT (signup_key) DO NOTHING
    `, [checkoutKey(token), visit]);
  } catch { console.warn('[Afiliados] Não foi possível registrar origem do checkout'); }
}

export async function captureAffiliateReferral(input: {
  empresaId: number; kind: 'trial' | 'paid_checkout'; visit?: string; token?: string;
}) {
  if (process.env.VERCEL_ENV === 'preview' || !Number.isSafeInteger(input.empresaId) || input.empresaId <= 0) return;
  const visit = input.visit && uuidPattern.test(input.visit) ? input.visit : null;
  const token = input.token && uuidPattern.test(input.token) ? checkoutKey(input.token) : null;
  if (!visit && !token) return;
  try {
    await pg.query(`
      INSERT INTO public.zapflash_affiliate_referrals (empresa_id, visit_id, signup_kind, first_paid_at, first_payment_kind)
      SELECT e.id, v.id, $2, c.confirmed_paid_at, CASE WHEN c.confirmed_paid_at IS NOT NULL THEN 'pix' END FROM public.empresas e
      LEFT JOIN public.zapflash_affiliate_checkout_refs c ON c.signup_key = $3
      JOIN public.zapflash_affiliate_visits v ON v.id = CASE WHEN $3::text IS NOT NULL THEN c.visit_id ELSE $4::uuid END
      JOIN public.zapflash_affiliates a ON a.id = v.affiliate_id
      WHERE e.id = $1 AND NOT COALESCE(e.conta_teste, false)
        AND (CASE WHEN $3::text IS NOT NULL THEN true ELSE a.active AND v.created_at > now() - interval '30 days' END)
      ON CONFLICT (empresa_id) DO NOTHING
    `, [input.empresaId, input.kind, token, visit]);
  } catch { console.warn('[Afiliados] Não foi possível registrar origem do cadastro'); }
}

// Invoked only after the existing authenticated Mercado Pago payment lookup
// approved a signup charge. Activation may happen in another browser later.
export async function confirmAffiliateCheckoutPaid(token: unknown) {
  if (process.env.VERCEL_ENV === 'preview' || typeof token !== 'string' || !uuidPattern.test(token)) return;
  try {
    await pg.query(`
      UPDATE public.zapflash_affiliate_checkout_refs
      SET confirmed_paid_at = COALESCE(confirmed_paid_at, now()) WHERE signup_key = $1
    `, [checkoutKey(token)]);
  } catch { console.warn('[Afiliados] Não foi possível registrar pagamento do checkout'); }
}

// Only provider-confirmed receipt calls this. A positive plan price or authorized
// preapproval alone is not a collected payment.
export async function recordAffiliatePayment(empresaId: number, kind: 'pix' | 'card' | 'quota', positiveAmount: unknown) {
  if (process.env.VERCEL_ENV === 'preview' || !Number.isSafeInteger(empresaId) || empresaId <= 0 ||
      typeof positiveAmount !== 'number' || !Number.isFinite(positiveAmount) || positiveAmount <= 0) return;
  try {
    await pg.query(`
      UPDATE public.zapflash_affiliate_referrals
      SET first_paid_at = now(), first_payment_kind = $2
      WHERE empresa_id = $1 AND first_paid_at IS NULL
    `, [empresaId, kind]);
  } catch { console.warn('[Afiliados] Não foi possível registrar confirmação de mensalidade'); }
}

export function collectedCardAmount(summary: unknown): number {
  if (!summary || typeof summary !== 'object') return 0;
  const s = summary as { charged_quantity?: unknown; charged_amount?: unknown };
  return typeof s.charged_quantity === 'number' && s.charged_quantity > 0
    && typeof s.charged_amount === 'number' && Number.isFinite(s.charged_amount) && s.charged_amount > 0
    ? s.charged_amount : 0;
}
