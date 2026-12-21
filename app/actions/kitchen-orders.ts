'use server';

import { getMe } from '@/lib/session-server';
import { pg } from '@/lib/postgres';
import { SCHEDULE_ALLOWS_OPERATION } from '@/lib/scheduled-order-status';
import { getExpeditionCacheScope } from '@/lib/expedition-cache';
import { toKitchenOrder, type KitchenAction, type KitchenOrder } from '@/lib/kitchen-orders';
import { updateOrderStatus, verificarEstoqueDoPedido } from '@/app/actions/orders';

async function currentKitchenUser(scope: string) {
  const user = await getMe();
  return user?.role === 'cozinheiro' && user.empresaId && getExpeditionCacheScope(user) === scope ? user : null;
}

export async function getKitchenOrders(scope: string): Promise<KitchenOrder[] | null> {
  const user = await currentKitchenUser(scope);
  if (!user) return null;
  const { rows } = await pg.query<Parameters<typeof toKitchenOrder>[0]>(
    "SELECT id, status, itens, observacoes, cliente_nome, endereco_entrega, bairro_entrega, " +
    "tipo_entrega, canal, origem, forma_pagamento, tipo_pagamento, payment_id, status_pagamento FROM pedidos " +
    "WHERE empresa_id = $1 AND status IN ('pendente', 'preparando', 'pronto') AND " +
    SCHEDULE_ALLOWS_OPERATION + " ORDER BY id DESC LIMIT 1000",
    [user.empresaId],
  );
  return rows.flatMap(order => toKitchenOrder(order) ?? []);
}

export async function moveKitchenOrder(scope: string, id: number, next: KitchenAction) {
  if (!(await currentKitchenUser(scope))) return { ok: false, denied: true } as const;
  if (!Number.isSafeInteger(id) || id <= 0 || (next !== 'preparando' && next !== 'pronto')) {
    return { ok: false, message: 'Ação indisponível para a cozinha.' } as const;
  }
  try {
    if (next === 'preparando') {
      const stock = await verificarEstoqueDoPedido(id);
      if (!stock.ok) return { ok: false, message: 'Não foi possível conferir os insumos. Atualize a fila e tente novamente.' } as const;
      if (!stock.hasEnough) return { ok: false, message: 'Estoque insuficiente. Avise o responsável pela loja.' } as const;
    }
    await updateOrderStatus(id, next);
    return { ok: true } as const;
  } catch {
    return { ok: false, message: 'Não foi possível atualizar o preparo. Confira a fila e tente novamente.' } as const;
  }
}
