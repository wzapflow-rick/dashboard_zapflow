import { pg } from '@/lib/postgres';
import { roundReservation, stockFreeForOrder } from '@/lib/order-stock-reservation';
import { isControleEstoqueAtivo, type EmpresaEstoqueRow } from '@/lib/types/domain';

type StockRecipe = {
  produto_id: number;
  insumo_id: number;
  quantity: string | number | null;
};

export const STOCK_RECIPE_QUANTITY_SQL = "COALESCE(to_jsonb(r)->>'quantidade_necessaria', to_jsonb(r)->>'quantidade_usada')";

/** A mesma soma por insumo é usada tanto para uma unidade quanto para um pedido. */
export function accumulateStockRecipe(
  usage: Map<number, number>,
  rows: ReadonlyArray<Pick<StockRecipe, 'insumo_id' | 'quantity'>>,
  multiplier: number,
) {
  for (const row of rows) {
    const amount = Number(row.quantity) * multiplier;
    if (Number.isFinite(amount) && amount > 0) {
      usage.set(row.insumo_id, (usage.get(row.insumo_id) ?? 0) + amount);
    }
  }
}

/**
 * Só marca falta de insumo da ficha base, comum a qualquer configuração.
 * Sabores e adicionais não são pré-selecionados no cardápio e são conferidos
 * com as quantidades efetivamente escolhidas quando o cliente faz o pedido.
 * Não expõe saldos, fichas ou nomes de insumos.
 */
export async function readPublicMenuStockAvailability(
  empresaId: number, productIds: readonly number[],
): Promise<number[]> {
  if (!Number.isSafeInteger(empresaId) || empresaId < 1 || empresaId > 2147483647) return [];
  const ids = [...new Set(productIds.filter(id => Number.isSafeInteger(id) && id > 0 && id <= 2147483647))];
  if (!ids.length) return [];

  const { rows: [company] } = await pg.query<EmpresaEstoqueRow>('SELECT * FROM empresas WHERE id = $1', [empresaId]);
  if (!isControleEstoqueAtivo(company ?? null)) return [];

  const { rows } = await pg.query<StockRecipe>(
    `SELECT r.produto_id, r.insumo_id, ${STOCK_RECIPE_QUANTITY_SQL} AS quantity
       FROM produto_insumos r
       JOIN produtos p ON p.id = r.produto_id AND p.empresa_id = $1
       JOIN insumos i ON i.id = r.insumo_id AND i.empresa_id = $1
      WHERE p.id = ANY($2::int[])`,
    [empresaId, ids],
  );

  const demand = new Map<number, Map<number, number>>();
  for (const row of rows) {
    const recipe = demand.get(row.produto_id) ?? new Map<number, number>();
    accumulateStockRecipe(recipe, [row], 1);
    demand.set(row.produto_id, recipe);
  }
  const balance = await stockFreeForOrder({ empresa_id: empresaId }, [...new Set(rows.map(row => row.insumo_id))]);

  return ids.filter(id => {
    const recipe = demand.get(id);
    if (!recipe) return false;
    return [...roundReservation(recipe)].some(([ingredientId, amount]) => {
      const stock = balance.get(ingredientId);
      const free = stock && stock.physical - stock.reservedByOthers;
      return free == null || !Number.isFinite(free) || amount - free > 1e-8;
    });
  });
}
