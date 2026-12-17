import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { getPool } from '@/lib/postgres';

// Internal only. The action calling this must authenticate the account owner and
// show the amount before opening a one-time Pix. No recurrence or card on file.
const PRICES = { parceria: 2990, start: 7990, pro: 14990 } as const;
type Plan = keyof typeof PRICES;

type Intent = {
  id: string;
  empresa_id: string;
  source_cycle_id: string;
  plan: Plan;
  amount_cents: number;
  provider_payment_id: string | null;
  completed_at: string | null;
  terminal_at: string | null;
  created_at: string | Date;
};
type Payment = {
  id?: unknown;
  status?: unknown;
  external_reference?: unknown;
  transaction_amount?: unknown;
  currency_id?: unknown;
  date_approved?: unknown;
  payment_method_id?: unknown;
};
const PREFIX = 'zfquota_';
const REFERENCE = /^zfquota_([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i;
const ID = /^\d{1,20}$/;

export function quotaPaymentIntentId(reference: unknown): string | null {
  return typeof reference === 'string' ? REFERENCE.exec(reference)?.[1]?.toLowerCase() ?? null : null;
}

function paymentIdOf(payment: Payment): string | null {
  const id = typeof payment.id === 'string'
    ? payment.id
    : typeof payment.id === 'number' && Number.isSafeInteger(payment.id) ? String(payment.id) : '';
  return ID.test(id) ? id : null;
}

export function exactQuotaPaymentAmount(amount: unknown, expectedCents: number): boolean {
  if (typeof amount !== 'number' || !Number.isFinite(amount)) return false;
  const cents = amount * 100;
  return Math.abs(cents - expectedCents) < 1e-8;
}

async function transaction<T>(operation: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const result = await operation(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

async function lockStore(client: PoolClient, companyId: string | number) {
  const result = await client.query<{ email: string | null }>(
    'SELECT email FROM public.empresas WHERE id = $1 FOR UPDATE',
    [companyId],
  );
  return result.rows[0] ?? null;
}

async function latestCycle(client: PoolClient, companyId: string | number) {
  const result = await client.query<{ id: string; plan: Plan }>(
    `SELECT id, plan FROM public.zapflash_order_quota_cycles
      WHERE empresa_id = $1 AND starts_at <= clock_timestamp() ORDER BY starts_at DESC, id DESC LIMIT 1`,
    [companyId],
  );
  return result.rows[0] ?? null;
}

export async function reserveQuotaPixIntent(companyId: number, sourceCycleId: string, plan: Plan) {
  if (!Number.isSafeInteger(companyId) || companyId <= 0 || !ID.test(sourceCycleId) || !Object.hasOwn(PRICES, plan)) {
    throw new Error('Plano ou loja inválidos.');
  }
  return transaction(async (client) => {
    const company = await lockStore(client, companyId);
    if (company) await client.query('SELECT public.zapflash_sync_paid_order_quota($1)', [companyId]);
    const current = company && await latestCycle(client, companyId);
    if (!company || !current || !company.email) throw new Error('Renovação por cota não disponível para esta loja.');
    if (String(current.id) !== sourceCycleId) throw new Error('O ciclo mudou. Atualize o painel antes de pagar.');
    if (PRICES[plan] < PRICES[current.plan]) throw new Error('Escolha o plano atual ou um plano superior.');
    const queued = await client.query<{ pending: boolean }>(
      'SELECT EXISTS(SELECT 1 FROM public.zapflash_order_quota_renewals WHERE source_cycle_id = $1) AS pending',
      [current.id],
    );
    if (queued.rows[0]?.pending) throw new Error('O próximo ciclo já foi pago. Seu saldo atual continua disponível.');
    const existing = await client.query<Intent & { payer_email: string }>(
      `SELECT * FROM public.zapflash_quota_payment_intents
        WHERE empresa_id = $1 AND source_cycle_id = $2 AND terminal_at IS NULL`, [companyId, current.id],
    );
    const pending = existing.rows[0];
    if (pending && pending.plan !== plan) throw new Error('Já existe um Pix pendente para outro plano.');
    const row = pending ?? (await client.query<Intent & { payer_email: string }>(
      `INSERT INTO public.zapflash_quota_payment_intents
        (id, empresa_id, source_cycle_id, plan, amount_cents, payer_email)
        VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [randomUUID(), companyId, current.id, plan, PRICES[plan], company.email],
    )).rows[0];
    return {
      id: row.id,
      payerEmail: row.payer_email,
      amountCents: row.amount_cents,
      existingPaymentId: row.provider_payment_id,
      // Stable across retries or lost responses. Use /v1/payments with method pix.
      idempotencyKey: row.id,
      externalReference: PREFIX + row.id,
    };
  });
}

/** Accepts evidence exclusively from the platform-authenticated GET /v1/payments/:id response.
 * No webhook body, legacy subscription event, redirect status or optional client value is evidence.
 * Both payment and merchant_order notifications must fetch that resource before calling this.
 */
export async function applyPlatformQuotaPixPayment(payment: Payment) {
  const id = quotaPaymentIntentId(payment.external_reference);
  const providerId = paymentIdOf(payment);
  if (!id || !providerId || payment.currency_id !== 'BRL' || payment.payment_method_id !== 'pix') {
    return 'ignored' as const;
  }
  const source = await getPool().query<Pick<Intent, 'empresa_id'>>(
    'SELECT empresa_id FROM public.zapflash_quota_payment_intents WHERE id = $1', [id],
  );
  if (!source.rows[0]) return 'ignored' as const;
  return transaction(async (client) => {
    const companyId = source.rows[0].empresa_id;
    if (!(await lockStore(client, companyId))) return 'ignored' as const;
    const result = await client.query<Intent>(
      'SELECT * FROM public.zapflash_quota_payment_intents WHERE id = $1 AND empresa_id = $2 FOR UPDATE',
      [id, companyId],
    );
    const intent = result.rows[0];
    if (!intent || !exactQuotaPaymentAmount(payment.transaction_amount, intent.amount_cents)) return 'review' as const;
    if (intent.provider_payment_id != null && intent.provider_payment_id !== providerId) return 'review' as const;
    if (intent.completed_at) return payment.status === 'approved' ? 'duplicate' as const : 'review' as const;
    if (payment.status !== 'approved') {
      // Only release codes that the provider already cancelled/declined. Do not
      // assume an expired clock or a flaky fetch means a Pix cannot be approved.
      const terminal = payment.status === 'cancelled' || payment.status === 'rejected';
      await client.query(
        `UPDATE public.zapflash_quota_payment_intents
            SET provider_payment_id = $2,
                terminal_at = CASE WHEN $3 THEN COALESCE(terminal_at, now()) ELSE terminal_at END
          WHERE id = $1`, [id, providerId, terminal],
      );
      return terminal ? 'terminal' as const : 'pending' as const;
    }
    if (intent.terminal_at) return 'review' as const;
    const current = await latestCycle(client, companyId);
    const timestamp = typeof payment.date_approved === 'string' ? Date.parse(payment.date_approved) : NaN;
    if (!current || String(current.id) !== String(intent.source_cycle_id) || !Number.isFinite(timestamp) ||
        timestamp < new Date(intent.created_at).getTime() - 300_000 || timestamp > Date.now() + 300_000) return 'review' as const;
    await client.query(
      `INSERT INTO public.zapflash_order_quota_renewals (source_cycle_id, plan, paid_at, payment_ref)
        VALUES ($1, $2, $3, $4)`,
      [intent.source_cycle_id, intent.plan, new Date(timestamp).toISOString(), 'mercadopago:' + providerId],
    );
    await client.query('SELECT public.zapflash_sync_paid_order_quota($1)', [companyId]);
    await client.query(
      `UPDATE public.zapflash_quota_payment_intents
        SET provider_payment_id = $2, completed_at = now(), terminal_at = now() WHERE id = $1`,
      [id, providerId],
    );
    return 'applied' as const;
  });
}

