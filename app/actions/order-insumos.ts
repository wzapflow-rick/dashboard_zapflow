'use server';

import { requireRole } from '@/lib/session-server';
import { pg } from '@/lib/postgres';
import { readReservedUsage } from '@/lib/order-stock-reservation';
import { PIX_RESERVATION_RELEASED } from '@/lib/pix-reservation-state';
import type { PedidoRow } from '@/lib/types/domain';

export type OrderInsumoReport = {
  status: 'sem-registro' | 'reservado' | 'baixado' | 'liberado';
  items: { id: number; nome: string; unidade: string; quantidade: number }[];
};

export async function getOrderInsumos(orderId: number): Promise<OrderInsumoReport> {
  if (!Number.isSafeInteger(orderId) || orderId < 1) throw new Error('Pedido inválido.');
  const { empresaId } = await requireRole(['admin', 'gerente', 'atendente', 'cozinheiro']);
  const { rows: [order] } = await pg.query<Pick<PedidoRow, 'estoque_reservado' | 'status' | 'status_pagamento'>>(
    'SELECT estoque_reservado, status, status_pagamento FROM pedidos WHERE empresa_id = $1 AND id = $2',
    [empresaId, orderId],
  );
  if (!order) throw new Error('Pedido não encontrado.');
  const usage = readReservedUsage(order.estoque_reservado);
  if (!usage?.size) return { status: 'sem-registro', items: [] };

  // Só a reserva registrada é uma fonte histórica; a receita pode ter mudado.
  const { rows } = await pg.query<{ id: number; nome: string; unidade_medida: string }>(
    'SELECT id, nome, unidade_medida FROM insumos WHERE empresa_id = $1 AND id = ANY($2::int[]) ORDER BY nome, id',
    [empresaId, [...usage.keys()]],
  );
  const byId = new Map(rows.map(row => [Number(row.id), row]));
  return {
    status: order.status === 'finalizado' ? 'baixado'
      : order.status === 'cancelado' || order.status_pagamento === PIX_RESERVATION_RELEASED ? 'liberado' : 'reservado',
    items: [...usage].map(([id, quantidade]) => ({
      id, quantidade, nome: byId.get(id)?.nome || 'Insumo removido', unidade: byId.get(id)?.unidade_medida || '',
    })).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')),
  };
}
