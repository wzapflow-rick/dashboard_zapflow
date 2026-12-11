import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { MesaComDetalhes } from '@/app/actions/tables';
import TableDetailModal from './table-detail-modal';

jest.mock('@/app/actions/tables', () => ({}));
jest.mock('./table-order-modal', () => () => null);
jest.mock('./table-print-modal', () => () => null);
jest.mock('./delivery-info-modal', () => () => null);
jest.mock('@/components/expedition/add-extra-value-modal', () => ({ AddExtraValueModal: () => null }));
jest.mock('@/components/expedition/edit-order-modal', () => () => null);
jest.mock('motion/react', () => {
  function element(tag: string) {
    return ({ initial, animate, exit, transition, whileHover, whileTap, ...props }: Record<string, unknown>) => React.createElement(tag, props);
  }
  return {
    AnimatePresence: ({ children }: React.PropsWithChildren) => children,
    motion: { div: element('div'), button: element('button') },
  };
});

const mesa: MesaComDetalhes = {
  id: 1, store_id: '1', numero: 4, status: 'ocupada', total_mesa: 70,
  comandas: [
    {
      id: 11, mesa_id: 1, store_id: '1', nome_cliente: 'Ana QA', status: 'aberta',
      pedidos: [
        {
          id: 100, tipo_entrega: 'mesa', status: 'preparando', valor_total: '64.00',
          itens: JSON.stringify([{
            produto: 'Pizza grande', quantidade: 2, preco_unitario: '32.00', isComposite: true,
            observacao: 'Sem cebola',
            complements: [
              { nome: ' Mussarela\n fresca ', preco: 30, fator_proporcao: 0.5 },
              { nome: 'Calabresa' },
              { nome: 'Massa interna', receita_tipo: 'item_base' },
            ],
          }]),
        },
        { id: 101, tipo_entrega: 'mesa', status: 'pendente', valor_total: 0, itens: '{' },
      ],
    },
    {
      id: 12, mesa_id: 1, store_id: '1', nome_cliente: 'Bia QA', status: 'aberta',
      pedidos: [{
        id: 102, tipo_entrega: 'mesa', status: 'pronto', valor_total: 6,
        itens: [null, { produto: 'Suco', quantidade: 1, preco_unitario: 6, complements: [{ nome: 'Receita interna' }] }],
      }],
    },
  ],
};

test('Ver itens mostra apenas os sabores da comanda expandida, abaixo do item certo', () => {
  render(<TableDetailModal isOpen mesa={mesa} onClose={jest.fn()} onUpdate={jest.fn()} />);
  const [ana, bia] = screen.getAllByRole('button', { name: /Ver itens/ });
  expect(ana).toHaveAttribute('aria-expanded', 'false');
  expect(screen.queryByText('+ Calabresa')).not.toBeInTheDocument();
  fireEvent.click(ana);
  expect(ana).toHaveAttribute('aria-expanded', 'true');
  expect(bia).toHaveAttribute('aria-expanded', 'false');

  const pizza = screen.getByText('Pizza grande').parentElement!.parentElement!.parentElement!;
  const item = within(pizza);
  expect(item.getAllByRole('listitem').map(li => li.textContent)).toEqual(['+ Mussarela fresca', '+ Calabresa']);
  expect(item.getByText('OBS: Sem cebola')).toBeInTheDocument();
  expect(item.getByText('R$ 64,00')).toBeInTheDocument();
  expect(item.getByTitle('Editar pedido')).toBeInTheDocument();
  expect(screen.queryByText('Massa interna', { exact: false })).not.toBeInTheDocument();
  expect(screen.queryByText('Suco')).not.toBeInTheDocument();

  fireEvent.click(bia);
  const suco = screen.getByText('Suco').parentElement!.parentElement!.parentElement!;
  expect(within(suco).queryByRole('list')).not.toBeInTheDocument();
  fireEvent.click(ana);
  expect(ana).toHaveAttribute('aria-expanded', 'false');
  expect(screen.queryByText('+ Calabresa')).not.toBeInTheDocument();
  expect(screen.getByText('Suco')).toBeInTheDocument();
});
