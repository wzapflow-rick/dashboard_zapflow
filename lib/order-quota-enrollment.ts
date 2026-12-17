import { pg } from '@/lib/postgres';

export const QUOTA_TRIAL_DAYS = 30;
export const QUOTA_TRIAL_ORDERS = 50;

export function isOrderQuotaEnabled(): boolean {
  return process.env.ZAPFLASH_ORDER_QUOTA_ENABLED === 'true';
}

/** Fixed fragment, safe to interpolate only with a known empresas e alias. */
export function legacyBillingOnlySql(): string {
  return isOrderQuotaEnabled()
    ? 'AND NOT EXISTS (SELECT 1 FROM public.zapflash_order_quota_cycles q WHERE q.empresa_id = e.id)'
    : '';
}

type EffectiveCycle = {
  id: string;
  plan: 'parceria' | 'start' | 'pro';
  starts_at: string | Date;
  ends_at: string | Date;
  payment_ref: string | null;
};

export async function getQuotaMembership(empresaId: number): Promise<EffectiveCycle | null> {
  if (!isOrderQuotaEnabled()) return null;
  await pg.query('SELECT public.zapflash_sync_paid_order_quota($1)', [empresaId]);
  const { rows } = await pg.query<EffectiveCycle>(`
    SELECT id::text, plan, starts_at, ends_at, payment_ref
    FROM public.zapflash_order_quota_cycles
    WHERE empresa_id = $1 AND starts_at <= now()
    ORDER BY starts_at DESC, id DESC LIMIT 1
  `, [empresaId]);
  // Keep account and menu access at expiry. The order gate handles new orders.
  return rows[0] ?? null;
}

export async function createQuotaTrialCompany(data: {
  email: string;
  hashedPassword: string;
  nome: string;
  telefone: string;
}): Promise<{id: number} | undefined> {
  // A single SQL statement is atomic. No legacy Start subscription is created.
  // The new company ID is private to this statement until commit.
  const { rows } = await pg.query<{id: number}>(`
    WITH new_company AS (
      INSERT INTO public.empresas
        (email, senha_hash, login, nome_admin, nome_fantasia, telefone_loja,
         nincho, instancia_evolution, planos, ativo)
      VALUES ($1, $2, $1, $3, $3, $4, 'Outros', '', 'parceria', true)
      RETURNING id
    )
    INSERT INTO public.zapflash_order_quota_cycles (empresa_id, plan, starts_at, ends_at)
    SELECT id, 'parceria', now(), now() + ($5::int * INTERVAL '24 hours')
    FROM new_company
    RETURNING empresa_id::int AS id
  `, [data.email, data.hashedPassword, data.nome, data.telefone, QUOTA_TRIAL_DAYS]);
  return rows[0];
}
