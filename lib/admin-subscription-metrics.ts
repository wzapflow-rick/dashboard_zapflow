// Read-only reporting rules. An authorization (or a positive amount) is not
// proof of a successful charge; the affiliate dashboard tracks actual payments.
export const trialSubscriptionSql = "(subscription_status = 'trialing' OR (subscription_status IN ('authorized', 'active') AND subscription_value = 0))";
export const valuedSubscriptionSql = "(subscription_status IN ('authorized', 'active') AND subscription_value > 0)";
export const subscriptionCurrentSql = (now: string) => "next_charge > " + now;
export const trialCurrentSql = (now: string) => "(" + trialSubscriptionSql + " AND " + subscriptionCurrentSql(now) + ")";
export const valuedCurrentSql = (now: string) => "(" + valuedSubscriptionSql + " AND " + subscriptionCurrentSql(now) + ")";

// The old enrollment records a Parceria trial as a Start subscription with
// zero amount. Prefer the company's current Parceria plan only for that trial,
// and normalize short plan IDs without changing either stored value.
export const normalizedPlanSql = "CASE LOWER(COALESCE(NULLIF(btrim(a.plano), ''), NULLIF(btrim(e.planos), ''))) WHEN 'pcr' THEN 'parceria' WHEN 'sta' THEN 'start' WHEN 'eli' THEN 'elite' ELSE LOWER(COALESCE(NULLIF(btrim(a.plano), ''), NULLIF(btrim(e.planos), ''))) END";
export const companyPlanSql = "CASE WHEN (a.status IN ('authorized', 'active') AND a.valor = 0 OR a.status = 'trialing') AND LOWER(btrim(e.planos)) IN ('parceria', 'pcr') THEN 'parceria' ELSE " + normalizedPlanSql + " END";

export const subscriptionRowsSql = `
  SELECT e.id AS empresa_id,
    COALESCE(NULLIF(btrim(e.nome_fantasia), ''), 'Loja #' || e.id) AS nome,
    e.created_at, ${companyPlanSql} AS plan,
    a.status AS subscription_status, a.valor AS subscription_value,
    a.data_proxima_cobranca AS next_charge
  FROM empresas e
  LEFT JOIN LATERAL (
    SELECT plano, status, valor, data_proxima_cobranca FROM assinaturas a
    WHERE a.empresa_id = e.id ORDER BY a.id DESC LIMIT 1
  ) a ON true
  WHERE NOT COALESCE(e.conta_teste, false)
`;

export const adminSubscriptionStatsSql = `
WITH current_subscriptions AS (${subscriptionRowsSql})
SELECT COUNT(*)::int AS "totalEmpresas",
       COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '7 days')::int AS "empresasRecentes",
       COUNT(*) FILTER (WHERE ${valuedCurrentSql('NOW()')})::int AS "assinaturasAtivas",
       COUNT(*) FILTER (WHERE ${trialCurrentSql('NOW()')})::int AS "trialsAtivos",
       COUNT(*) FILTER (WHERE ${valuedCurrentSql('NOW()')} AND next_charge <= NOW() + INTERVAL '7 days')::int AS "vencendoEm7Dias",
       COALESCE(SUM(subscription_value) FILTER (WHERE ${valuedCurrentSql('NOW()')}), 0)::numeric AS mrr,
       (SELECT COALESCE(jsonb_object_agg(plan, n), '{}'::jsonb) FROM (
         SELECT plan, COUNT(*)::int AS n FROM current_subscriptions
         WHERE plan IS NOT NULL AND ${valuedCurrentSql('NOW()')} GROUP BY plan
       ) p) AS "assinaturasPorPlano",
       (SELECT COALESCE(jsonb_object_agg(plan, n), '{}'::jsonb) FROM (
         SELECT plan, COUNT(*)::int AS n FROM current_subscriptions
         WHERE plan IS NOT NULL AND ${trialCurrentSql('NOW()')} GROUP BY plan
       ) p) AS "trialsPorPlano"
FROM current_subscriptions
`;

export const trialDueSql = `
WITH current_subscriptions AS (${subscriptionRowsSql})
SELECT empresa_id, nome, next_charge AS trial_end_date, COUNT(*) OVER ()::int AS total
FROM current_subscriptions
WHERE ${trialCurrentSql('NOW()')} AND next_charge <= NOW() + INTERVAL '3 days'
ORDER BY next_charge, empresa_id LIMIT 10
`;

type SubscriptionState = { status: string | null | undefined; amount: number | string | null | undefined; expiry: string | Date | null | undefined };
export type AdminSubscriptionStatus = { text: string; tone: 'neutral' | 'good' | 'warning' | 'bad' };
export function adminSubscriptionStatus({ status, amount, expiry }: SubscriptionState, now = Date.now()): AdminSubscriptionStatus {
  if (!status) return { text: 'Sem assinatura', tone: 'neutral' };
  switch (status) {
    case 'pending': return { text: 'Pendente', tone: 'warning' };
    case 'paused': return { text: 'Pausada', tone: 'neutral' };
    case 'cancelled': case 'canceled': return { text: 'Cancelada', tone: 'bad' };
    case 'expired': return { text: 'Vencida', tone: 'bad' };
    case 'authorized': case 'active': case 'trialing': break;
    default: return { text: 'Situação a conferir', tone: 'neutral' };
  }
  const value = amount == null || amount === '' ? NaN : Number(amount);
  const trial = status === 'trialing' || value === 0;
  const date = expiry ? new Date(expiry).getTime() : NaN;
  if (!Number.isFinite(date) || (!trial && (!Number.isFinite(value) || value < 0)))
    return { text: 'Situação a conferir', tone: 'neutral' };
  if (date <= now) return { text: trial ? 'Teste encerrado' : 'Vencida', tone: 'bad' };
  const days = Math.ceil((date - now) / 86_400_000);
  if (days <= 7) return { text: trial ? 'Teste vence em ' + days + 'd' : 'Vence em ' + days + 'd', tone: 'warning' };
  return { text: trial ? 'Em teste' : 'Autorizada', tone: 'good' };
}
