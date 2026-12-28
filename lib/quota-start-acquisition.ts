import { createHash, randomUUID } from 'node:crypto';
import { getPool, pg } from '@/lib/postgres';
import { isOrderQuotaEnabled } from '@/lib/order-quota-enrollment';
import { exactQuotaPaymentAmount } from '@/lib/quota-cycle-billing';
import { captureAffiliateReferral } from '@/lib/affiliate-attribution';

const prefix = 'zfstart_';
const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
const refPattern = new RegExp('^' + prefix + '(' + uuid + ')$');
const secretPattern = new RegExp('^' + uuid + uuid + '$');
const providerIdPattern = /^\d{1,20}$/;
const CENTS = 7990;

type Outcome = 'completed' | 'cancelled' | 'review';
type Intent = {
  id: string; email: string; name: string; phone: string; password_hash: string | null;
  expires_at: Date; created_at: Date; payment_id: string | null; outcome: Outcome | null;
  company_id?: number | null; late_approved_at: Date | null; late_reconciled_at: Date | null;
};

type FoundPayment = {
  id?: unknown; external_reference?: unknown; transaction_amount?: unknown;
  currency_id?: unknown; payment_method_id?: unknown; status?: unknown; date_approved?: unknown;
};

export function isQuotaDirectStartEnabled() {
  return isOrderQuotaEnabled() && process.env.ZAPFLASH_QUOTA_PIX_ENABLED === 'true'
    && process.env.ZAPFLASH_QUOTA_START_ENABLED === 'true';
}

export function quotaStartSignupId(ref: unknown): string | null {
  return typeof ref === 'string' ? refPattern.exec(ref)?.[1] ?? null : null;
}

export function quotaStartPaymentReference(id: string): string {
  return prefix + id;
}

export function quotaStartProviderId(value: unknown): string | null {
  const id = typeof value === 'string' ? value : typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : '';
  return providerIdPattern.test(id) ? id : null;
}

function secretHash(secret: string) {
  if (!secretPattern.test(secret)) throw new Error('Sessão de pagamento inválida.');
  return createHash('sha256').update(secret).digest('hex');
}

export async function findQuotaStartIntent(secret: string): Promise<Intent | null> {
  const { rows } = await pg.query<Intent & { unbound_review: boolean }>(`
    SELECT s.*, (s.outcome IS NULL AND s.payment_id IS NULL AND EXISTS (
      SELECT 1 FROM public.zapflash_quota_start_signups late
      WHERE late.email = s.email AND late.late_approved_at IS NOT NULL AND late.late_reconciled_at IS NULL
    )) AS unbound_review
    FROM public.zapflash_quota_start_signups s WHERE s.secret_hash = $1`, [secretHash(secret)]);
  const intent = rows[0];
  if (!intent) return null;
  return (intent.late_approved_at && !intent.late_reconciled_at) || intent.unbound_review
    ? { ...intent, outcome: 'review' }
    : intent;
}

export async function reserveQuotaStartIntent(
  secret: string, data: { email: string; name: string; phone: string; passwordHash: string },
) {
  const hash = secretHash(secret);
  const { rows } = await pg.query<Intent>(`
    INSERT INTO public.zapflash_quota_start_signups (id, secret_hash, email, name, phone, password_hash)
    SELECT $1, $2, $3, $4, $5, $6
    WHERE NOT EXISTS (SELECT 1 FROM public.empresas WHERE lower(btrim(email)) = $3)
      AND NOT EXISTS (SELECT 1 FROM public.zapflash_quota_start_signups
        WHERE email = $3 AND late_approved_at IS NOT NULL AND late_reconciled_at IS NULL)
    ON CONFLICT DO NOTHING RETURNING *
  `, [randomUUID(), hash, data.email, data.name, data.phone, data.passwordHash]);
  const intent = rows[0] ?? await findQuotaStartIntent(secret);
  if (!intent || intent.email !== data.email) throw new Error('Não foi possível iniciar este cadastro. Se já tem uma conta, faça login.');
  return intent;
}

export async function bindQuotaStartPayment(intentId: string, paymentId: string) {
  const { rows } = await pg.query<{ id: string }>(`
    UPDATE public.zapflash_quota_start_signups SET payment_id = $2
    WHERE id = $1 AND (payment_id IS NULL OR payment_id = $2) RETURNING id
  `, [intentId, paymentId]);
  return Boolean(rows[0]);
}

/** Receive only the result of the platform's authenticated /v1/payments/:id lookup. */
export async function applyApprovedQuotaStartPayment(payment: FoundPayment) {
  const intentId = quotaStartSignupId(payment.external_reference);
  const paymentId = quotaStartProviderId(payment.id);
  if (!intentId || !paymentId || !exactQuotaPaymentAmount(payment.transaction_amount, CENTS)
    || payment.currency_id !== 'BRL' || payment.payment_method_id !== 'pix') return 'review' as const;

  const db = await getPool().connect();
  let referredCompany: number | undefined;
  try {
    await db.query('BEGIN');
    const { rows } = await db.query<Intent>(
      'SELECT * FROM public.zapflash_quota_start_signups WHERE id = $1 FOR UPDATE', [intentId],
    );
    const intent = rows[0];
    if (!intent || (intent.payment_id && intent.payment_id !== paymentId)) {
      await db.query('ROLLBACK');
      return 'review' as const;
    }
    if (intent.outcome === 'cancelled' && payment.status === 'approved' && !intent.late_reconciled_at) {
      // Keep the terminal outcome separate: a replacement Pix can already exist.
      if (!intent.late_approved_at) {
        await db.query(`UPDATE public.zapflash_quota_start_signups
          SET late_approved_at = clock_timestamp() WHERE id = $1`, [intentId]);
      }
      await db.query('COMMIT');
      return 'review' as const;
    }
    if (intent.outcome) {
      await db.query('ROLLBACK');
      if (intent.outcome === 'completed' && payment.status === 'approved' && intent.company_id) referredCompany = intent.company_id;
      return intent.outcome === 'completed' && payment.status === 'approved' ? 'duplicate' as const : intent.outcome;
    }

    if (payment.status === 'cancelled' || payment.status === 'rejected') {
      await db.query(`
        UPDATE public.zapflash_quota_start_signups
        SET payment_id = $2, outcome = 'cancelled', password_hash = NULL WHERE id = $1
      `, [intentId, paymentId]);
      await db.query('COMMIT');
      return 'cancelled' as const;
    }
    if (payment.status !== 'approved') {
      await db.query('UPDATE public.zapflash_quota_start_signups SET payment_id = $2 WHERE id = $1', [intentId, paymentId]);
      await db.query('COMMIT');
      return 'pending' as const;
    }

    const approvedAt = typeof payment.date_approved === 'string' ? Date.parse(payment.date_approved) : NaN;
    let companyId: number | undefined;
    if (Number.isFinite(approvedAt) && approvedAt >= Number(new Date(intent.created_at)) - 60_000
      && approvedAt <= Number(new Date(intent.expires_at)) + 300_000 && approvedAt <= Date.now() + 60_000) {
      const added = await db.query<{ id: number }>(`
        INSERT INTO public.empresas
          (email, senha_hash, login, nome_admin, nome_fantasia, telefone_loja,
           nincho, instancia_evolution, planos, ativo)
        VALUES ($1, $2, $1, $3, $3, $4, 'Outros', '', 'start', true)
        ON CONFLICT DO NOTHING RETURNING id
      `, [intent.email, intent.password_hash, intent.name, intent.phone]);
      companyId = added.rows[0]?.id;
    }

    if (!companyId) {
      // No payment may take over an existing e-mail. Reconcile any approved
      // charge that loses the uniqueness race or arrives outside the validity window.
      await db.query(`
        UPDATE public.zapflash_quota_start_signups
        SET payment_id = $2, outcome = 'review', password_hash = NULL WHERE id = $1
      `, [intentId, paymentId]);
      await db.query('COMMIT');
      return 'review' as const;
    }
    // The cycle starts when access is released, not before the customer can sign in.
    await db.query(`
      INSERT INTO public.zapflash_order_quota_cycles (empresa_id, plan, starts_at, ends_at, payment_ref)
      VALUES ($1, 'start', transaction_timestamp(), transaction_timestamp() + interval '720 hours', $2)
    `, [companyId, 'mercadopago:' + paymentId]);
    await db.query(`
      UPDATE public.zapflash_quota_start_signups SET payment_id = $2, company_id = $3,
        outcome = 'completed', password_hash = NULL WHERE id = $1
    `, [intentId, paymentId, companyId]);
    await db.query('COMMIT');
    referredCompany = companyId;
    return 'completed' as const;
  } catch (error) {
    await db.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    db.release();
    if (referredCompany) await captureAffiliateReferral({ empresaId: referredCompany, kind: 'paid_checkout', token: intentId });
  }
}
