import { priceEditedOrder } from './order-edit-pricing';
import type { PedidoItem } from '@/lib/types/domain';

const item = (quantidade: number, subtotal = quantidade * 40): PedidoItem => ({
  produto: 'Item', preco_unitario: 40, quantidade, subtotal,
});

test.each([
  [48, 8, 0, 88],
  [30, 0, 10, 70],
  [38, 8, 10, 78],
  [43, 8, 10, 83],
])('preserva o total anterior %s e reconcilia o novo total', (valor_total, taxa_entrega, desconto, novo) => {
  const order = { itens: [item(1)], tipo_entrega: 'delivery', valor_total, taxa_entrega, desconto };
  expect(priceEditedOrder(order, [item(1)])).toMatchObject({ total: valor_total, subtotalChanged: false });
  expect(priceEditedOrder(order, [item(2)])).toMatchObject({ subtotal: 80, total: novo, subtotalChanged: true });
});

test('extra já lançado faz parte dos itens, sem contar duas vezes', () => {
  const extra = { produto: 'Extra', preco_unitario: 5.17, quantidade: 1, isExtra: true };
  const order = { itens: JSON.stringify([item(1), extra]), tipo_entrega: 'delivery', valor_total: '43.17', taxa_entrega: '8.00', desconto: '10.00' };
  expect(priceEditedOrder(order, [item(2), extra])).toMatchObject({
    subtotal: 85.17, total: 83.17, adjustment: 0,
  });
});

test('reduzir abaixo do desconto exige outra decisão, sem absorver o frete', () => {
  const order = { itens: [item(1)], tipo_entrega: 'delivery', valor_total: 28, taxa_entrega: 8, desconto: 20 };
  expect(priceEditedOrder(order, [item(1, 15)])).toMatchObject({ discountExceedsItems: true });
});

test('mesa usa só as linhas e total legado sem detalhamento é preservado', () => {
  expect(priceEditedOrder({ itens: [item(1)], tipo_entrega: 'mesa', valor_total: 48, taxa_entrega: 8 }, [item(1)])?.total).toBe(40);
  expect(priceEditedOrder({ itens: [item(1)], valor_total: '51.10' }, [item(2)])).toMatchObject({
    adjustment: 11.10, total: 91.10,
  });
});
