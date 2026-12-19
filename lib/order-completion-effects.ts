import { hasCompanyLoyalty } from '@/lib/loyalty-access';
import type { PoolClient, QueryResultRow } from 'pg';
import { readReservedUsage, stockFreeForOrder } from '@/lib/order-stock-reservation';
import { pg } from '@/lib/postgres';
import { accumulateStockRecipe, STOCK_RECIPE_QUANTITY_SQL } from '@/lib/public-menu-stock';
import { getOrderFulfillment } from '@/lib/order-fulfillment';
import { isControleEstoqueAtivo, parsePedidoItens, type EmpresaEstoqueRow, type PedidoRow, type ComplementoPedido } from '@/lib/types/domain';

type RecipeRow = { insumo_id: number; quantity: string | number | null };

export async function collectOrderStock(order: Pick<PedidoRow, 'empresa_id' | 'itens'>, client?: PoolClient, inventoryAlreadyEnabled = false) {
  const query = <T extends QueryResultRow>(sql: string, params: unknown[]) =>
    client ? client.query<T>(sql, params) : pg.query<T>(sql, params);
  const usage = new Map<number, number>();
  const items = parsePedidoItens(order.itens);
  if (!items.length) return usage;
  if (!inventoryAlreadyEnabled) {
    const { rows: [company] } = await query<EmpresaEstoqueRow>(
      'SELECT * FROM empresas WHERE id = $1', [order.empresa_id],
    );
    if (!isControleEstoqueAtivo(company ?? null)) return usage;
  }
  const add = (rows: RecipeRow[], multiplier: number) => accumulateStockRecipe(usage, rows, multiplier);

  async function recipe(kind: 'produto_id' | 'grupo_id' | 'complemento_id', id: number) {
    // Há instalações com quantidade_usada e outras com quantidade_necessaria.
    const criteria = kind === 'produto_id' ? 'r.produto_id = $1::int' : "(to_jsonb(r)->>$3) = $1::text";
    const params = kind === 'produto_id' ? [id, order.empresa_id] : [id, order.empresa_id, kind];
    const { rows } = await query<RecipeRow>(
      `SELECT r.insumo_id, ${STOCK_RECIPE_QUANTITY_SQL} AS quantity
       FROM produto_insumos r JOIN insumos i ON i.id = r.insumo_id AND i.empresa_id = $2
       WHERE ${criteria}`, params,
    );
    return rows;
  }

  for (const item of items) {
    const itemId = Number(item.id);
    if (!Number.isSafeInteger(itemId) || itemId <= 0) continue;
    const qty = Number(item.quantidade) || 1;
    if (!Number.isFinite(qty) || qty <= 0) continue;
    // O caixa e a mesa também vendem grupos montáveis antigos; seu ID
    // pertence a grupos_slots, não às tabelas produtos/grupos_complementos.
    const legacySlot = item.isComposite === true && item.compositeId === `composite-${itemId}`;
    if (!legacySlot) add(await recipe('produto_id', itemId), qty);

    const choices = item.complements || (item.isComposite ? [] : item.adicionais) || [];
    const groups = new Map<number, ComplementoPedido[]>();
    for (const choice of Array.isArray(choices) ? choices : []) {
      const choiceId = Number(choice.id);
      if (!Number.isSafeInteger(choiceId) || choiceId <= 0) continue;
      const groupId = Number(choice.grupo_id) || 0;
      const group = groups.get(groupId) ?? [];
      group.push(choice);
      groups.set(groupId, group);
    }

    for (const [groupId, choicesInGroup] of groups) {
      if (groupId > 0 && !legacySlot) add(await recipe('grupo_id', groupId), qty);
      const basis = item.isComposite ? item : choicesInGroup[0];
      const proportional = ['media', 'maior_valor'].includes(basis.tipo_calculo ?? '') || basis.cobrar_mais_caro;
      for (const choice of choicesInGroup) {
        const share = choice.fator_proporcao ?? (proportional ? 1 / choicesInGroup.length : 1);
        const id = Number(choice.id);
        const itemBase = choice.receita_tipo === 'item_base' || (choice.receita_tipo == null && item.isComposite);
        if (itemBase) {
          const { rows } = await query<RecipeRow>(
            `SELECT r.insumo_id, r.quantidade_usada AS quantity FROM item_base_insumo r
             JOIN insumos i ON i.id = r.insumo_id AND i.empresa_id = $2
             WHERE r.produto_id = $1 AND r.empresa_id = $2`, [id, order.empresa_id],
          );
          add(rows, Number(share) * qty);
        } else {
          add(await recipe('complemento_id', id), Number(share) * qty);
        }
      }
    }
  }

  return usage;
}

export async function deductOrderStock(client: PoolClient, order: PedidoRow) {
  const reservation = readReservedUsage(order.estoque_reservado);
  const usage = reservation ?? await collectOrderStock(order, client);
  const stock = await stockFreeForOrder(order, [...usage.keys()], client);
  for (const [id, units] of usage) {
    const balance = stock.get(id);
    // Pedidos antigos/manuais continuam com a regra anterior, mas não podem
    // consumir insumos já comprometidos com outro pedido do cardápio.
    if ((reservation || (balance?.reservedByOthers ?? 0) > 0) &&
        (!balance || units - (balance.physical - balance.reservedByOthers) > 1e-8)) {
      throw new Error('Saldo insuficiente para baixar o pedido sem afetar reservas.');
    }
  }
  // Mantém a ordem dos locks entre pedidos diferentes que usam os mesmos insumos.
  for (const [id, amount] of [...usage].sort(([a], [b]) => a - b)) {
    await client.query(
      'UPDATE insumos SET quantidade_atual = COALESCE(quantidade_atual, 0) - $3 WHERE id = $1 AND empresa_id = $2',
      [id, order.empresa_id, amount],
    );
  }
}

async function recordDelivery(client: PoolClient, order: PedidoRow, driverId: number) {
  // O pedido e o entregador já estão bloqueados na mesma transação.
  const { rows: [amounts] } = await client.query<{ commission: string; fee: string; value: string }>(
    `SELECT CASE WHEN d.comissao_por_entrega > 0 THEN d.comissao_por_entrega
          ELSE ROUND(COALESCE(p.taxa_entrega, 0) / 2, 2) END AS commission,
          COALESCE(p.taxa_entrega, 0) AS fee, COALESCE(p.valor_total, 0) AS value
     FROM entregadores d JOIN pedidos p ON p.empresa_id = d.empresa_id AND p.entregador_id = d.id
     WHERE p.id = $1 AND p.empresa_id = $2 AND d.id = $3`, [order.id, order.empresa_id, driverId],
  );
  if (!amounts) throw new Error('Entregador do pedido não encontrado');
  const { commission, fee, value } = amounts;
  await client.query(
    `INSERT INTO historico_entregas
      (pedido_id, entregador_id, empresa_id, endereco, bairro, valor_pedido, taxa_entrega, comissao, status, atribuida_em, entregue_em)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'entregue', COALESCE($9::timestamp, CURRENT_TIMESTAMP), CURRENT_TIMESTAMP)`,
    [order.id, driverId, order.empresa_id, order.endereco_entrega || '', order.bairro_entrega || '',
      value, fee, commission, order.criado_em ?? null],
  );
  await client.query(
    `INSERT INTO comissoes_entregadores (entregador_id, empresa_id, data, total_entregas, valor_total_pedidos,
       taxa_entrega_total, comissao_total, comissao_paga)
     VALUES ($1, $2, (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date, 1, $3, $4, $5, FALSE)
     ON CONFLICT (entregador_id, data) DO UPDATE
       SET total_entregas = COALESCE(comissoes_entregadores.total_entregas, 0) + 1,
           valor_total_pedidos = COALESCE(comissoes_entregadores.valor_total_pedidos, 0) + EXCLUDED.valor_total_pedidos,
           taxa_entrega_total = COALESCE(comissoes_entregadores.taxa_entrega_total, 0) + EXCLUDED.taxa_entrega_total,
           comissao_total = COALESCE(comissoes_entregadores.comissao_total, 0) + EXCLUDED.comissao_total
     WHERE comissoes_entregadores.empresa_id = EXCLUDED.empresa_id`,
    [driverId, order.empresa_id, value, fee, commission],
  );
  await client.query(
    `UPDATE entregadores SET entregas_hoje = COALESCE(entregas_hoje, 0) + 1,
       entregas_total = COALESCE(entregas_total, 0) + 1 WHERE id = $1 AND empresa_id = $2`,
    [driverId, order.empresa_id],
  );
}

export async function applyOrderCompletion(client: PoolClient, order: PedidoRow, driverId?: number) {
  await deductOrderStock(client, order);
  if (driverId != null && getOrderFulfillment(order) === 'delivery') await recordDelivery(client, order, driverId);

  // O checkout público contabiliza na criação ou na aprovação do Pix, nunca aqui.
  if (order.cupom_id && order.origem !== 'cardapio_publico') {
    await client.query(
      `UPDATE cupons SET usos_atuais = COALESCE(usos_atuais, 0) + 1,
         ativo = CASE WHEN limite_uso > 0 AND COALESCE(usos_atuais, 0) + 1 >= limite_uso THEN FALSE ELSE ativo END
       WHERE id = $1 AND empresa_id = $2`, [order.cupom_id, order.empresa_id],
    );
  }

  if (!order.telefone_cliente) return;
  const { rows: [customerColumn] } = await client.query<{ installed: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass('clientes')
       AND attname = 'ultima_compra' AND NOT attisdropped) AS installed`,
  );
  if (customerColumn?.installed) {
    await client.query(
      'UPDATE clientes SET ultima_compra = CURRENT_TIMESTAMP WHERE empresa_id = $1 AND telefone = $2',
      [order.empresa_id, order.telefone_cliente],
    );
  }
  if (!(Number(order.valor_total) > 0)) return;

  // Instalações antigas podem não ter o módulo opcional de fidelidade.
  const { rows: [schema] } = await client.query<{ installed: boolean }>(
    "SELECT to_regclass('loyalty_config') IS NOT NULL AND to_regclass('loyalty_points') IS NOT NULL AS installed",
  );
  if (!schema?.installed || !(await hasCompanyLoyalty(Number(order.empresa_id), client))) return;
  await client.query(
    `INSERT INTO loyalty_points (empresa_id, cliente_telefone, pontos_acumulados)
     SELECT empresa_id, $2, FLOOR($3::numeric * pontos_por_real)::integer
     FROM loyalty_config WHERE empresa_id = $1 AND ativo IS TRUE AND FLOOR($3::numeric * pontos_por_real) > 0
     ON CONFLICT (empresa_id, cliente_telefone)
       DO UPDATE SET pontos_acumulados = COALESCE(loyalty_points.pontos_acumulados, 0) + EXCLUDED.pontos_acumulados`,
    [order.empresa_id, order.telefone_cliente, order.valor_total],
  );
}
