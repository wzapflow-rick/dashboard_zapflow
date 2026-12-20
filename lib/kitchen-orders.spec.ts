import { nextKitchenStatus, toKitchenOrder } from './kitchen-orders';
import { CARD_NOT_SUBMITTED } from './abandoned-checkout-state';

const order = {
  id: 21, status: 'pendente', tipo_entrega: 'delivery', cliente_nome: 'Pessoa QA',
  endereco_entrega: 'Rua do Teste 13', bairro_entrega: 'Bairro QA',
  observacoes: 'Sem cebola; Rua do Teste 13; Pessoa QA; telefone 11900000000; molho à parte',
  valor_total: 77, telefone_cliente: '11900000000', token_rastreio: 'token-privado',
  pagamento: 'cartão', payment_id: 'secreto',
  itens: [{ id: 43, nome: 'Hambúrguer', quantidade: 2, preco: 12,
    observacao: 'Ao ponto; chamar no WhatsApp 11900000000; alergia a camarão',
    cliente_nome: 'Pessoa QA', endereco: 'Rua do Teste 13' },
  { nome: 'Rua do Teste 13', quantidade: 1 },
  { nome: 'Valor Extra para Pessoa QA', quantidade: 1, isExtra: true }],
};

it('manda só dados permitidos, mantém preparo e omite instruções de contato e valores', () => {
  expect(toKitchenOrder(order)).toEqual({
    id: 21,
    status: 'pendente',
    items: [
      { name: 'Hambúrguer', quantity: 2, notes: ['Ao ponto', 'alergia a camarão'], options: [] },
      { name: 'Item', quantity: 1, notes: [], options: [] },
    ],
    notes: ['Sem cebola', 'molho à parte'],
    hasNotesToConfirm: true,
  });
});

it('não exibe pedidos aguardando pagamento nem pedidos que já deixaram a cozinha', () => {
  for (const status of ['pagamento_pendente', 'aguardando_pagamento', 'agendado', 'entrega', 'finalizado', 'cancelado']) {
    expect(toKitchenOrder({ ...order, status })).toBeNull();
  }
  expect(toKitchenOrder({ ...order, origem: 'cardapio_publico', forma_pagamento: 'cartao', status_pagamento: CARD_NOT_SUBMITTED })).toBeNull();
  expect(toKitchenOrder({ ...order, origem: 'cardapio_publico', forma_pagamento: 'pix', status_pagamento: 'aguardando_pix' })).toBeNull();
  expect(toKitchenOrder({ ...order, origem: 'cardapio_publico', forma_pagamento: 'cartao', status_pagamento: 'aprovado' })).not.toBeNull();
});

it('só admite transições de preparo', () => {
  expect(nextKitchenStatus('pendente')).toBe('preparando');
  expect(nextKitchenStatus('preparando')).toBe('pronto');
  expect(nextKitchenStatus('pronto')).toBeNull();
  expect(nextKitchenStatus('pagamento_pendente')).toBeNull();
});

it('preserva alergias comuns, múltiplos ingredientes e escolhas do pedido sem passar metadados privados', () => {
  const safeOrder = toKitchenOrder({
    ...order, origem: 'cardapio_publico', forma_pagamento: 'dinheiro',
    observacoes: '📍 Endereço: Rua do Teste 13\n📅 Agendado para: 20/12/2026 às 19:30',
    itens: [{ nome: 'Pizza (Grande) (Borda de queijo)', quantidade: 1,
      observacao: 'Alergia a castanha e leite; Sem cebola e sem alho' }],
  });
  expect(safeOrder).toMatchObject({ hasNotesToConfirm: false, notes: [],
    items: [{ name: 'Pizza (Grande) (Borda de queijo)', notes: ['Alergia a castanha e leite', 'Sem cebola e sem alho'] }] });
  const manual = toKitchenOrder({ ...order, canal: 'Painel', observacoes: null,
    itens: [{ nome: 'Pizza', tamanho: 'Grande', isComposite: true,
      complements: [{ nome: 'Calabresa' }, { nome: 'Receita interna', receita_tipo: 'item_base' }],
      adicionais: [{ nome: 'Queijo' }], remocoes: ['Cebola'] }] });
  expect(manual).toMatchObject({ hasNotesToConfirm: false,
    items: [{ name: 'Pizza', options: ['Grande', 'Calabresa', '+ Queijo', 'Sem Cebola'] }] });
});
