import type { PoolClient, QueryResultRow } from 'pg';
import { PIX_RESERVATION_RELEASED } from '@/lib/pix-reservation-state';
import { pg } from '@/lib/postgres';
import type { Id, PedidoRow } from '@/lib/types/domain';

export type StockOrder = Pick<PedidoRow, 'empresa_id' | 'itens'> & Partial<Pick<PedidoRow, 'id' | 'estoque_reservado'>>;

export function readReservedUsage(snapshot: PedidoRow['estoque_reservado']): Map<number, number> | null {
  if (snapshot == null) return null;
  return new Map(Object.entries(snapshot).map(([id, amount]) => [Number(id), amount]));
}

export function roundReservation(demand: Map<number, number>) {
  // O saldo físico é registrado em centésimos na unidade do insumo.
  // Arredondar para o centésimo mais próximo pode apagar o consumo de
  // um sabor pequeno. Reserve a menor quantidade representável que cubra
  // todo o consumo já somado. A tolerância só elimina ruído de ponto flutuante.
  return new Map([...demand].flatMap(([id, amount]): [number, number][] => {
    if (!Number.isFinite(amount) || amount <= 0) return [];
    return [[id, Math.max(1, Math.ceil(amount * 100 - 1e-8)) / 100]];
  }));
}

export async function stockFreeForOrder(
  order: { empresa_id: Id; id?: number }, ids: number[], client?: PoolClient,
) {
  if (!ids.length) return new Map<number, { physical: number; reservedByOthers: number }>();
  const query = <T extends QueryResultRow>(sql: string, params: unknown[]) =>
    client ? client.query<T>(sql, params) : pg.query<T>(sql, params);
  const physical = 'SELECT id, quantidade_atual FROM insumos WHERE empresa_id = $1 AND id = ANY($2::int[]) ORDER BY id';
  type Balance = { id: number; quantidade_atual: number | string | null };
  // Uma transação concorrente aguarda no mesmo insumo. O SELECT seguinte,
  // em READ COMMITTED, inclui a reserva que a outra transação acabou de gravar.
  const { rows: stock } = await query<Balance>(physical + (client ? ' FOR UPDATE' : ''), [order.empresa_id, ids]);
  const { rows: holds } = await query<{ id: number; units: number | string }>(
    `SELECT r.key::int AS id, SUM(r.value::numeric) AS units
       FROM pedidos p CROSS JOIN LATERAL jsonb_each_text(p.estoque_reservado) r
      WHERE p.empresa_id = $1 AND p.estoque_reservado IS NOT NULL
        AND p.status NOT IN ('cancelado', 'finalizado')
        AND p.status_pagamento IS DISTINCT FROM $4
        AND p.id IS DISTINCT FROM $3::int AND r.key::int = ANY($2::int[])
      GROUP BY r.key`,
    [order.empresa_id, ids, order.id ?? null, PIX_RESERVATION_RELEASED],
  );
  const held = new Map(holds.map(row => [row.id, Number(row.units)]));
  return new Map(stock.map(row => [row.id, {
    physical: Number(row.quantidade_atual), reservedByOthers: held.get(row.id) ?? 0,
  }]));
}
