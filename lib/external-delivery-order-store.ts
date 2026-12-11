import { pg } from '@/lib/postgres';
import { PEDIDOS_TABLE } from '@/lib/tables';

// Os dois caminhos mantêm os campos próprios; somente colunas conhecidas entram no INSERT.
const ORDER_FIELDS = [
  'cliente_id', 'telefone_cliente', 'cliente_nome', 'itens', 'subtotal', 'taxa_entrega',
  'desconto', 'valor_total', 'tipo_pagamento', 'status_pagamento', 'troco_necessario',
  'endereco_entrega', 'bairro_entrega', 'cidade_entrega', 'estado_entrega', 'numero_casa',
  'complemento', 'referencia', 'tipo_entrega', 'observacoes', 'data_agendamento',
  'tipo_pedido', 'forma_pagamento', 'status',
] as const;

type ExternalOrderDraft = {
  empresa_id: number | string;
  origem: string;
  pedido_externo_id: string;
} & Partial<Record<typeof ORDER_FIELDS[number], unknown>>;

/** Retorna o ID da nova gravação ou null quando a mesma loja já tem esse pedido da plataforma. */
export async function saveExternalDeliveryOrderOnce(order: ExternalOrderDraft): Promise<number | string | null> {
  const { empresa_id, origem, pedido_externo_id } = order;
  const client = await pg.getClient();
  try {
    // Após esperar a trava, o SELECT precisa enxergar o COMMIT do outro processo.
    await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtextextended('zapflash:' || $3::text || ':pedido:' || $1::bigint::text || ':' || $2::text, 0))",
      [empresa_id, pedido_externo_id, origem],
    );
    const existing = await client.query(
      `SELECT id FROM ${PEDIDOS_TABLE}
       WHERE empresa_id = $1 AND pedido_externo_id = $2 AND origem = $3 LIMIT 1`,
      [empresa_id, pedido_externo_id, origem],
    );
    if (existing.rows.length > 0) {
      await client.query('COMMIT');
      return null;
    }
    const fields = ORDER_FIELDS.filter(field => Object.hasOwn(order, field));
    const values = [empresa_id, pedido_externo_id, origem, ...fields.map(field => order[field])];
    const columns = ['empresa_id', 'pedido_externo_id', 'origem', ...fields];
    const { rows: [created] } = await client.query<{ id: number | string }>(
      `INSERT INTO ${PEDIDOS_TABLE} (${columns.join(', ')})
       VALUES (${values.map((_, index) => '$' + (index + 1)).join(', ')}) RETURNING id`,
      values,
    );
    if (!created?.id) throw new Error('Pedido de delivery sem identificação após gravação');
    await client.query('COMMIT');
    return created.id;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
