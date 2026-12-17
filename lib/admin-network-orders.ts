import { ORDER_CREATED_INSTANT } from '@/lib/order-date-sql';

export const NETWORK_PERIODS = [
  { value: 'hoje', label: 'Hoje', days: 1 },
  { value: '7d', label: '7 dias', days: 7 },
  { value: '30d', label: '30 dias', days: 30 },
  { value: 'todos', label: 'Desde o início', days: null },
] as const;
export type NetworkPeriod = (typeof NETWORK_PERIODS)[number];

export function networkPeriod(value: unknown): NetworkPeriod {
  return NETWORK_PERIODS.find(period => period.value === value) ?? NETWORK_PERIODS[1];
}

export type NetworkStore = {
  id: number;
  name: string;
  plan: string | null;
  confirmed: number;
  lastDay: string | null;
  activeTrial: boolean;
};
export type NetworkDay = { date: string; count: number };
export type NetworkOverview = {
  confirmed: number;
  cancelled: number;
  storesWithOrders: number;
  totalStores: number;
  trialsWithoutOrders: number;
  renewalsSoon: number;
  stores: NetworkStore[];
  days: NetworkDay[];
};

// "Confirmados" significa que o pedido entrou na operação (inclui dinheiro
// na entrega); Pix aguardando confirmação não entra. Não representa receita
// ou consumo de cota. A data é a da criação no fuso usado em Relatórios.
export const networkOverviewSql = `
WITH bounds AS (
  SELECT today, today - ($1::int - 1) AS start_day,
         today - (COALESCE($1::int, 30) - 1) AS chart_start
  FROM (SELECT ($2::timestamptz AT TIME ZONE 'America/Sao_Paulo')::date AS today) d
),
companies AS (
  SELECT e.id, COALESCE(NULLIF(btrim(e.nome_fantasia), ''), NULLIF(btrim(e.nome), ''), 'Loja #' || e.id) AS name,
         COALESCE(NULLIF(btrim(a.plano), ''), NULLIF(btrim(e.planos), '')) AS plan,
         a.status AS subscription_status, a.data_proxima_cobranca AS next_charge
  FROM empresas e
  LEFT JOIN LATERAL (
    SELECT plano, status, data_proxima_cobranca FROM assinaturas a
    WHERE a.empresa_id = e.id ORDER BY a.id DESC LIMIT 1
  ) a ON true
  WHERE NOT COALESCE(e.conta_teste, false)
),
order_groups AS (
  SELECT p.empresa_id, CASE WHEN created.day >= b.chart_start THEN created.day END AS chart_day,
         count(*) FILTER (WHERE p.status::text IN
           ('pendente','agendado','confirmado','preparando','pronto','entrega','saiu_entrega','finalizado','entregue')
           AND COALESCE(p.status_pagamento::text, '') <> 'aguardando_pix'
           AND (b.start_day IS NULL OR created.day >= b.start_day))::int AS confirmed,
         count(*) FILTER (WHERE p.status::text IN ('cancelado','cancelled')
           AND (b.start_day IS NULL OR created.day >= b.start_day))::int AS cancelled,
         max(created.day) FILTER (WHERE p.status::text IN
           ('pendente','agendado','confirmado','preparando','pronto','entrega','saiu_entrega','finalizado','entregue')
           AND COALESCE(p.status_pagamento::text, '') <> 'aguardando_pix') AS last_day
  FROM pedidos p JOIN companies c ON c.id = p.empresa_id
  CROSS JOIN bounds b
  CROSS JOIN LATERAL (SELECT (${ORDER_CREATED_INSTANT} AT TIME ZONE 'America/Sao_Paulo')::date AS day) created
  WHERE created.day <= b.today
  GROUP BY p.empresa_id, 2
),
store_orders AS (
  SELECT empresa_id, sum(confirmed)::int AS confirmed, sum(cancelled)::int AS cancelled,
         max(last_day) AS last_day
  FROM order_groups GROUP BY empresa_id
),
stores AS (
  SELECT c.id, c.name, c.plan, COALESCE(o.confirmed, 0) AS confirmed,
         COALESCE(o.cancelled, 0) AS cancelled, o.last_day, c.subscription_status, c.next_charge
  FROM companies c LEFT JOIN store_orders o ON o.empresa_id = c.id
),
chart AS (
  SELECT chart_day, sum(confirmed)::int AS count FROM order_groups
  WHERE chart_day IS NOT NULL GROUP BY chart_day
)
SELECT COALESCE(sum(confirmed), 0)::int AS confirmed,
       COALESCE(sum(cancelled), 0)::int AS cancelled,
       count(*) FILTER (WHERE confirmed > 0)::int AS "storesWithOrders",
       count(*)::int AS "totalStores",
       count(*) FILTER (WHERE last_day IS NULL AND subscription_status = 'trialing'
         AND next_charge > $2::timestamptz)::int AS "trialsWithoutOrders",
       count(*) FILTER (WHERE subscription_status = 'authorized' AND next_charge > $2::timestamptz
         AND next_charge <= $2::timestamptz + interval '7 days')::int AS "renewalsSoon",
       COALESCE(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'plan', plan, 'confirmed', confirmed,
         'lastDay', to_char(last_day, 'YYYY-MM-DD'), 'activeTrial',
         COALESCE(subscription_status = 'trialing' AND next_charge > $2::timestamptz, false)) ORDER BY confirmed DESC, last_day DESC NULLS LAST, name, id),
         '[]'::jsonb) AS stores,
       (SELECT jsonb_agg(jsonb_build_object('date', to_char(days.day, 'YYYY-MM-DD'), 'count', COALESCE(c.count, 0))
         ORDER BY days.day) FROM bounds b
         CROSS JOIN LATERAL generate_series(b.chart_start::timestamp, b.today::timestamp, interval '1 day') days(day)
         LEFT JOIN chart c ON c.chart_day = days.day::date) AS days
FROM stores
`;
