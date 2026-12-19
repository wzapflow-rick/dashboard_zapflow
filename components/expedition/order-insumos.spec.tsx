import { fireEvent, render, screen } from '@testing-library/react';
import { OrderInsumos } from './order-insumos';
import { getOrderInsumos } from '@/app/actions/order-insumos';

jest.mock('@/app/actions/order-insumos', () => ({ getOrderInsumos: jest.fn() }));
const get = jest.mocked(getOrderInsumos);

test('exibe quantidades registradas no pedido, com unidade e status da reserva', async () => {
  get.mockResolvedValueOnce({ status: 'reservado', items: [{ id: 1, nome: 'Muçarela', quantidade: 0.5, unidade: 'KG' }] });
  render(<OrderInsumos orderId={42} />);
  fireEvent.click(screen.getByRole('button', { name: 'Ver quantidades' }));
  expect(await screen.findByText('Reservados para este pedido')).toBeInTheDocument();
  expect(screen.getByText('0,5 kg')).toBeInTheDocument();
  expect(get).toHaveBeenCalledWith(42);
});

test('distingue falha de consulta e pedido sem registro', async () => {
  get.mockRejectedValueOnce(new Error()).mockResolvedValueOnce({ status: 'sem-registro', items: [] });
  render(<OrderInsumos orderId={43} />);
  fireEvent.click(screen.getByRole('button', { name: 'Ver quantidades' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Não foi possível consultar');
  fireEvent.click(screen.getByRole('button', { name: 'Tentar novamente' }));
  expect(await screen.findByText('Não há insumos registrados neste pedido.')).toBeInTheDocument();
});
