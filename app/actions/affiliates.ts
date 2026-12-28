'use server';

import { randomUUID } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { requireAdminSession } from '@/lib/admin-session';
import { getPool, pg } from '@/lib/postgres';
import { AFFILIATE_SCHEMA_SQL } from '@/lib/affiliate-schema';
import { affiliateCode, codePattern, uuidPattern } from '@/lib/affiliate-attribution';
import { referralStatus, type Affiliate, type AffiliateReferral, type ReferralRow } from '@/lib/affiliate-dashboard';
import { isOrderQuotaEnabled } from '@/lib/order-quota-enrollment';

async function storageReady() {
  const { rows } = await pg.query<{ ready: boolean }>(`
    SELECT to_regclass('public.zapflash_affiliates') IS NOT NULL
      AND to_regclass('public.zapflash_affiliate_visits') IS NOT NULL
      AND to_regclass('public.zapflash_affiliate_checkout_refs') IS NOT NULL
      AND to_regclass('public.zapflash_affiliate_referrals') IS NOT NULL AS ready
  `);
  return rows[0]?.ready === true;
}

/** Initialization only on explicit authenticated admin setup, not on public requests. */
export async function initializeAffiliates() {
  await requireAdminSession();
  if (process.env.VERCEL_ENV === 'preview') return { success: false, error: 'A inicialização está disponível apenas em produção ou ambiente local isolado.' };
  try {
    const client = await getPool().connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(203820261228)');
      await client.query(AFFILIATE_SCHEMA_SQL);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally { client.release(); }
    revalidatePath('/admin/afiliados');
    return { success: true };
  } catch {
    return { success: false, error: 'Não foi possível preparar o banco de afiliados. Confira a migração antes de tentar novamente.' };
  }
}

export async function getAffiliateDashboard(): Promise<
  { success: true; ready: boolean; preview?: boolean; affiliates: Affiliate[]; referrals: AffiliateReferral[] } |
  { success: false; error: string }
> {
  await requireAdminSession();
  // The production DB can be shared with previews. Use isolated, explicitly
  // illustrative figures in preview instead of reading or changing real records.
  if (process.env.VERCEL_ENV === 'preview') return {
    success: true, ready: true, preview: true,
    affiliates: [{id:'preview-demo', code:'exemplo-apenas-preview', name:'Criador de exemplo', phone:'00000000000', active:true, created_at:'2026-12-28T00:00:00Z', clicks:42, visits:30}],
    referrals: [
      {empresaId:1, affiliateId:'preview-demo', visitId:'demo1', name:'Lanchonete Exemplo', registeredAt:'2026-12-27T00:00:00Z', firstPaidAt:null, paid:false,status:'trial'},
      {empresaId:2, affiliateId:'preview-demo', visitId:'demo2', name:'Pizzaria Exemplo', registeredAt:'2026-12-27T00:00:00Z', firstPaidAt:'2026-12-28T00:00:00Z', paid:true,status:'paid_active'},
      {empresaId:3, affiliateId:'preview-demo', visitId:'demo3', name:'Delivery Exemplo', registeredAt:'2026-12-27T00:00:00Z', firstPaidAt:null, paid:false,status:'trial_expired'},
    ],
  };
  try {
    if (!(await storageReady())) return { success: true, ready: false, affiliates: [], referrals: [] };
    const quota = isOrderQuotaEnabled();
    const [partners, referrals] = await Promise.all([
      pg.query<Affiliate>(`
        SELECT a.id, a.code, a.name, a.phone, a.active, a.created_at,
          COALESCE(v.clicks, 0)::int AS clicks, COALESCE(v.visits, 0)::int AS visits
        FROM public.zapflash_affiliates a
        LEFT JOIN (SELECT affiliate_id, sum(clicks) AS clicks, count(*) AS visits
          FROM public.zapflash_affiliate_visits GROUP BY affiliate_id) v ON v.affiliate_id = a.id
        ORDER BY a.created_at DESC
      `),
      pg.query<ReferralRow>(`
        SELECT r.empresa_id, r.visit_id, v.affiliate_id, r.registered_at,
          r.signup_kind, e.nome_fantasia AS name, e.id IS NOT NULL AS exists,
          e.ativo AS active, e.bloqueado AS blocked,
          s.status AS subscription_status, s.valor AS subscription_value,
          ${quota ? 'COALESCE(q.ends_at, s.data_proxima_cobranca)' : 's.data_proxima_cobranca'} AS expiry,
          r.first_paid_at,
          ${quota ? "(COALESCE(q.payment_ref LIKE 'mercadopago:%', false) OR EXISTS (SELECT 1 FROM public.zapflash_order_quota_cycles h WHERE h.empresa_id = r.empresa_id AND h.payment_ref LIKE 'mercadopago:%'))" : 'false'} AS quota_paid,
          ${quota ? "(q.plan = 'parceria' AND q.payment_ref IS NULL)" : 'false'} AS quota_trial
        FROM public.zapflash_affiliate_referrals r
        JOIN public.zapflash_affiliate_visits v ON v.id = r.visit_id
        LEFT JOIN public.empresas e ON e.id = r.empresa_id
        LEFT JOIN LATERAL (SELECT status, valor, data_proxima_cobranca FROM public.assinaturas
          WHERE empresa_id = r.empresa_id ORDER BY id DESC LIMIT 1) s ON true
        ${quota ? 'LEFT JOIN LATERAL (SELECT plan, ends_at, payment_ref FROM public.zapflash_order_quota_cycles WHERE empresa_id = r.empresa_id AND starts_at <= now() ORDER BY starts_at DESC LIMIT 1) q ON true' : ''}
        WHERE e.id IS NULL OR NOT COALESCE(e.conta_teste, false)
        ORDER BY r.registered_at DESC
      `),
    ]);
    const result: AffiliateReferral[] = referrals.rows.map(row => ({
      empresaId: row.empresa_id, affiliateId: row.affiliate_id, visitId: row.visit_id,
      name: row.name || 'Empresa removida', registeredAt: new Date(row.registered_at).toISOString(),
      firstPaidAt: row.first_paid_at ? new Date(row.first_paid_at).toISOString() : null,
      paid: Boolean(row.first_paid_at) || row.quota_paid, status: referralStatus(row),
    }));
    return { success: true, ready: true, affiliates: partners.rows.map(a => ({
      ...a, created_at: new Date(a.created_at).toISOString(),
    })), referrals: result };
  } catch { return { success: false, error: 'Não foi possível consultar os afiliados. Tente atualizar a página.' }; }
}

export async function createAffiliate(data: { name: string; phone: string; code?: string }) {
  await requireAdminSession();
  if (process.env.VERCEL_ENV === 'preview') return { success: false, error: 'Cadastro de afiliados disponível após a publicação.' };
  if (!data || typeof data.name !== 'string' || typeof data.phone !== 'string' || (data.code != null && typeof data.code !== 'string'))
    return { success: false, error: 'Confira os dados do afiliado.' };
  const name = data.name.trim();
  const phone = data.phone.replace(/\D/g, '');
  const code = data.code?.trim().toLowerCase() || affiliateCode(name);
  if (name.length < 2 || name.length > 120 || !/^\d{10,15}$/.test(phone) || !codePattern.test(code))
    return { success: false, error: 'Informe nome, telefone com DDD e um código de 3 a 48 caracteres (letras, números e hífen).' };
  try {
    const { rows } = await pg.query<{ code: string }>(`
      INSERT INTO public.zapflash_affiliates (id, name, phone, code)
      VALUES ($1, $2, $3, $4) ON CONFLICT (code) DO NOTHING RETURNING code
    `, [randomUUID(), name, phone, code]);
    if (!rows[0]) return { success: false, error: 'Esse link já está sendo utilizado. Escolha outro código.' };
    revalidatePath('/admin/afiliados');
    return { success: true, code };
  } catch { return { success: false, error: 'Não foi possível cadastrar o afiliado.' }; }
}

export async function setAffiliateActive(id: string, active: boolean) {
  await requireAdminSession();
  if (process.env.VERCEL_ENV === 'preview') return { success: false, error: 'Alteração de afiliados disponível após a publicação.' };
  if (typeof id !== 'string' || !uuidPattern.test(id) || typeof active !== 'boolean') return { success: false, error: 'Dados inválidos.' };
  try {
    const { rows } = await pg.query<{ id: string }>(
      'UPDATE public.zapflash_affiliates SET active = $2 WHERE id = $1 RETURNING id', [id, active]);
    if (!rows.length) return { success: false, error: 'Afiliado não encontrado.' };
    revalidatePath('/admin/afiliados');
    return { success: true };
  } catch { return { success: false, error: 'Não foi possível atualizar o afiliado.' }; }
}
