import { pg } from '@/lib/postgres';

export function isOrderQuotaUnavailable(error: unknown): boolean {
  return !!error && typeof error === 'object' && 'code' in error && error.code === 'ZQ001';
}

export async function getOrderQuotaNotice(empresaId: number): Promise<string | null> {
  // Staged separately from database installation and payment cutover.
  if (process.env.ZAPFLASH_ORDER_QUOTA_ENABLED !== 'true') return null;
  const { rows } = await pg.query<{ plan: string; confirmed: number; occupied: number; expired: boolean }>(`
    WITH cycle AS (
      SELECT id, plan, ends_at FROM public.zapflash_order_quota_cycles
      WHERE empresa_id = $1 AND starts_at <= now()
      ORDER BY starts_at DESC, id DESC LIMIT 1
    )
    SELECT cycle.plan, cycle.ends_at <= now() AS expired,
      count(*) FILTER (WHERE p.quota_confirmed)::int AS confirmed,
      count(*) FILTER (WHERE p.id IS NOT NULL AND
         (p.quota_confirmed OR p.status IS NULL OR p.status::text NOT IN ('cancelado','cancelled')))::int AS occupied
    FROM cycle LEFT JOIN public.pedidos p ON p.quota_cycle_id = cycle.id
    GROUP BY cycle.plan, cycle.ends_at
  `, [empresaId]);
  const row = rows[0];
  if (!row) return null;
  const cap = row.plan === 'parceria' ? 50 : row.plan === 'start' ? 200 : null;
  if (row.expired) return 'Seu ciclo terminou. Renove para voltar a receber pedidos. Seus pedidos anteriores continuam no painel.';
  if (cap == null) return null;
  if (row.confirmed >= cap) return `Você chegou a ${cap} pedidos confirmados. Renove para receber novos pedidos.`;
  if (row.occupied >= cap) return `Pedidos aguardando pagamento estão ocupando as vagas restantes do seu ciclo (${row.confirmed} de ${cap} já confirmados).`;
  const threshold = row.plan === 'parceria' ? 40 : 160;
  if (row.confirmed < threshold) return null;
  return row.plan === 'parceria'
    ? `Você já confirmou ${row.confirmed} de 50 pedidos. A renovação custa R$ 29,90, ou você pode escolher o Start com 200 pedidos por ciclo.`
    : `Você já confirmou ${row.confirmed} de 200 pedidos. Renove o Start ou escolha o Pro, sem limite de pedidos.`;
}
