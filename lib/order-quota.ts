import { pg } from '@/lib/postgres';

export function isOrderQuotaUnavailable(error: unknown): boolean {
  return !!error && typeof error === 'object' && 'code' in error && error.code === 'ZQ001';
}

export type OrderQuotaPlan = 'parceria' | 'start' | 'pro';
export type OrderQuotaNotice = { message: string; cycleId: string; plan: OrderQuotaPlan; canRenew: boolean };

export async function getOrderQuotaNotice(empresaId: number, always = false): Promise<OrderQuotaNotice | null> {
  // Staged separately from database installation and payment cutover.
  if (process.env.ZAPFLASH_ORDER_QUOTA_ENABLED !== 'true') return null;
  await pg.query('SELECT public.zapflash_sync_paid_order_quota($1)', [empresaId]);
  const { rows } = await pg.query<{ id: string; plan: OrderQuotaPlan; confirmed: number; occupied: number; expired: boolean; prepaid: boolean; days_left: number }>(`
    WITH cycle AS (
      SELECT id, plan, ends_at FROM public.zapflash_order_quota_cycles
      WHERE empresa_id = $1 AND starts_at <= now()
      ORDER BY starts_at DESC, id DESC LIMIT 1
    )
    SELECT cycle.id::text, cycle.plan, cycle.ends_at <= now() AS expired,
      greatest(0, ceil(extract(epoch from (cycle.ends_at - now())) / 86400))::int AS days_left,
      EXISTS(SELECT 1 FROM public.zapflash_order_quota_renewals r WHERE r.source_cycle_id = cycle.id AND r.activated_cycle_id IS NULL) AS prepaid,
      count(*) FILTER (WHERE p.quota_confirmed)::int AS confirmed,
      count(*) FILTER (WHERE p.id IS NOT NULL AND
         (p.quota_confirmed OR p.status IS NULL OR p.status::text NOT IN ('cancelado','cancelled')))::int AS occupied
    FROM cycle LEFT JOIN public.pedidos p ON p.quota_cycle_id = cycle.id
    GROUP BY cycle.id, cycle.plan, cycle.ends_at
  `, [empresaId]);
  const row = rows[0];
  if (!row) return null;
  const cap = row.plan === 'parceria' ? 50 : row.plan === 'start' ? 200 : null;
  const notice = (message: string, canRenew: boolean): OrderQuotaNotice => ({ message, cycleId: row.id, plan: row.plan, canRenew });
  if (row.prepaid && cap == null) return notice(`Próximo ciclo pago. O ciclo atual ainda tem até ${row.days_left} dias.`, false);
  if (row.prepaid && cap != null) return notice(`Próximo ciclo pago. Ainda restam ${Math.max(0, cap - row.confirmed)} pedidos e até ${row.days_left} dias neste ciclo. A renovação começa quando o primeiro limite for atingido.`, false);
  if (row.expired) return notice('Seu ciclo terminou. Renove para voltar a receber pedidos. Seus pedidos anteriores continuam no painel.', true);
  if (cap == null) return always || row.days_left <= 3 ? notice(`Seu ciclo vence em até ${row.days_left} dias. Você pode adiantar a renovação por Pix.`, true) : null;
  if (row.confirmed >= cap) return notice(`Você chegou a ${cap} pedidos confirmados. Renove para receber novos pedidos.`, true);
  if (row.occupied >= cap) return notice(`Pedidos aguardando pagamento estão ocupando as vagas restantes do seu ciclo (${row.confirmed} de ${cap} já confirmados).`, true);
  const threshold = row.plan === 'parceria' ? 40 : 160;
  if (row.confirmed < threshold) return always || row.days_left <= 3 ? notice(`Você confirmou ${row.confirmed} de ${cap} pedidos. O ciclo vence em até ${row.days_left} dias. A renovação antecipada preserva seu saldo.`, true) : null;
  return notice(row.plan === 'parceria'
    ? `Você já confirmou ${row.confirmed} de 50 pedidos. Restam ${50 - row.confirmed} pedidos e até ${row.days_left} dias no ciclo. Renove por R$ 29,90 ou escolha o Start com 200 pedidos por ciclo.`
    : `Você já confirmou ${row.confirmed} de 200 pedidos. Renove o Start ou escolha o Pro, sem limite de pedidos.`, true);
}
