import type { PoolClient } from 'pg';
import type { Id, PedidoItem } from '@/lib/types/domain';

// Os modais de mesa e balcão usam IDs de grupos fracionados e de itens-base,
// não os de um produto composto do cardápio público. Consulte o cadastro da
// loja para que a receita não dependa do fator enviado pelo navegador.
export async function normalizeNativeOrderStockItems(
  client: PoolClient, empresaId: Id, items: unknown[],
): Promise<PedidoItem[]> {
  const normalized: PedidoItem[] = [];
  for (const value of items) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Item inválido no pedido');
    const item = value as PedidoItem;
    const id = Number(item.id);
    const quantidade = Number(item.quantidade);
    if (!Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(quantidade) || quantidade <= 0) {
      throw new Error('Produto ou quantidade inválida no pedido');
    }
    if (item.isComposite) {
      const { rows: [grupo] } = await client.query<{ itens: unknown; regra_preco: string | null }>(
        "SELECT itens, regra_preco FROM grupos_slots WHERE id = $1 AND empresa_id = $2 AND tipo = 'fracionado'",
        [id, empresaId],
      );
      if (!grupo) throw new Error('Grupo de sabores não encontrado na loja');
      const vinculados: unknown = typeof grupo.itens === 'string' ? JSON.parse(grupo.itens) : grupo.itens;
      const permitidos = new Set(Array.isArray(vinculados) ? vinculados.map(Number) : []);
      const escolhas = Array.isArray(item.complements) ? item.complements : [];
      const ids = escolhas.map((choice) => Number(choice?.id));
      if (ids.length === 0 || new Set(ids).size !== ids.length || ids.some((choiceId) => !permitidos.has(choiceId))) {
        throw new Error('Sabores inválidos no pedido');
      }
      const { rows: bases } = await client.query<{ id: number; nome: string }>(
        'SELECT id, nome FROM itens_base WHERE id = ANY($1::int[]) AND empresa_id = $2', [ids, empresaId],
      );
      if (bases.length !== ids.length) throw new Error('Sabores inválidos no pedido');
      const nomes = new Map(bases.map((base) => [base.id, base.nome]));
      const proporcional = grupo.regra_preco === 'mais_caro' || grupo.regra_preco === 'media';
      normalized.push({
        ...item, id, quantidade, compositeId: `composite-${id}`, isComposite: true,
        complements: ids.map((choiceId) => ({
          id: choiceId, nome: nomes.get(choiceId), grupo_id: id, receita_tipo: 'item_base',
          fator_proporcao: proporcional ? 1 / ids.length : 1,
        })),
      });
    } else {
      const { rows: [produto] } = await client.query<{ id: number }>(
        'SELECT id FROM produtos WHERE id = $1 AND empresa_id = $2', [id, empresaId],
      );
      if (!produto) throw new Error('Produto não encontrado na loja');
      normalized.push({ ...item, id, quantidade });
    }
  }
  return normalized;
}
