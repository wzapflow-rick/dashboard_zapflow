import { parsePedidoItens, type PedidoRow } from '@/lib/types/domain';

function ingredientInputs(items: PedidoRow['itens']) {
  return parsePedidoItens(items).map(item => {
    if (!item || typeof item !== 'object') return null;
    const id = Number(item.id);
    const composite = Boolean(item.isComposite);
    const options = item.complements || (composite ? [] : item.adicionais) || [];
    return [
      id,
      Number(item.quantidade) || 1,
      composite,
      item.isComposite === true && item.compositeId === `composite-${id}`,
      item.tipo_calculo ?? null,
      Boolean(item.cobrar_mais_caro),
      // A ordem das escolhas importa: para um grupo comum, a primeira
      // opção também fornece a regra padrão de divisão da receita.
      Array.isArray(options) ? options.map(option => !option ? null : [
        Number(option.id),
        Number(option.grupo_id) || 0,
        option.receita_tipo ?? null,
        option.fator_proporcao == null ? null : Number(option.fator_proporcao),
        option.tipo_calculo ?? null,
        Boolean(option.cobrar_mais_caro),
      ]) : [],
    ];
  });
}

/** Mudanças de texto/formatação não devem reaplicar a ficha após a aceitação. */
export function hasSameStockInputs(previous: PedidoRow['itens'], next: PedidoRow['itens']): boolean {
  return JSON.stringify(ingredientInputs(previous)) === JSON.stringify(ingredientInputs(next));
}
