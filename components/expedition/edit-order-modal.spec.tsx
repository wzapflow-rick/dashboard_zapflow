import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { updateOrderItems } from '@/app/actions/orders';
import EditOrderModal from './edit-order-modal';

jest.mock('@/app/actions/orders', () => ({ updateOrderItems: jest.fn(async () => ({ success: true })) }));
jest.mock('@/app/actions/products', () => ({ getProducts: jest.fn(async () => []) }));

test('editar quantidade de item composto da mesa mantém detalhes e envia o novo total', async () => {
  const itens = [
    { id: 11, produto: 'Lanche', quantidade: 1, preco_unitario: 25, isComposite: true,
      complements: [{ id: 7, nome: 'Queijo', fator_proporcao: 0.5 }], observacao: 'Sem cebola' },
    { id: 'extra_a', produto: 'Extra', quantidade: 1, preco_unitario: 5, isExtra: true },
  ];
  const onSuccess = jest.fn();
  render(<EditOrderModal isOpen order={{ id: 1, itens, valor_total: 30 }} onClose={jest.fn()} onSuccess={onSuccess} />);

  fireEvent.click(await screen.findByRole('button', { name: 'Aumentar quantidade de Lanche' }));
  expect(screen.getByText('R$ 55,00')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Salvar Alteracoes' }));
  await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
  expect(updateOrderItems).toHaveBeenCalledWith(
    1,
    [expect.objectContaining({ ...itens[0], quantidade: 2, subtotal: 50 }),
      expect.objectContaining({ ...itens[1], subtotal: 5 })],
    55,
    undefined,
    itens,
  );
});

test('delivery mostra frete e desconto separados e envia o total completo', async () => {
  (updateOrderItems as jest.Mock).mockClear();
  const itens = [{ id: 22, produto: 'Combo', quantidade: 1, preco: 40, subtotal: 40 }];
  render(<EditOrderModal isOpen order={{
    id: 2, itens, valor_total: '38.00', tipo_entrega: 'delivery',
    valores_para_edicao: { taxa_entrega: '8.00', desconto: '10.00', total_vinculado_ao_pagamento: false },
  }} onClose={jest.fn()} />);
  expect(await screen.findByText('Frete')).toBeInTheDocument();
  expect(screen.getByText('Desconto aplicado')).toBeInTheDocument();
  fireEvent.click(await screen.findByRole('button', { name: 'Aumentar quantidade de Combo' }));
  expect(screen.getByText('R$ 78,00')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Salvar Alteracoes' }));
  await waitFor(() => expect(updateOrderItems).toHaveBeenCalledWith(
    2, [expect.objectContaining({ quantidade: 2, subtotal: 80 })], 78, undefined, itens,
  ));
});

test('delivery com Pix vinculado não permite salvar outro total', async () => {
  const itens = [{ id: 22, produto: 'Combo', quantidade: 1, preco: 40, subtotal: 40 }];
  render(<EditOrderModal isOpen order={{
    id: 2, itens, valor_total: '48.00', tipo_entrega: 'delivery',
    valores_para_edicao: { taxa_entrega: '8.00', desconto: 0, total_vinculado_ao_pagamento: true },
  }} onClose={jest.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Aumentar quantidade de Combo' }));
  expect(screen.getByRole('alert')).toHaveTextContent('vinculado ao pagamento online');
  expect(screen.getByRole('button', { name: 'Salvar Alteracoes' })).toBeDisabled();
});
