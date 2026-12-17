import { fireEvent, render, screen } from '@testing-library/react';
import { NetworkStores } from './network-stores';

const stores = [
  { id: 31, name: 'Açaí da Vila', plan: 'pro', confirmed: 8, lastDay: '2026-12-17', activeTrial: false },
  { id: 32, name: 'Cantina', plan: 'parceria', confirmed: 0, lastDay: null, activeTrial: true },
  { id: 33, name: 'Lanches', plan: null, confirmed: 0, lastDay: null, activeTrial: false },
];

test('encontra por nome sem acentos e abre a loja pelo ID', () => {
  render(<NetworkStores stores={stores} />);
  fireEvent.change(screen.getByRole('searchbox', { name: 'Buscar loja' }), { target: { value: 'acai' } });
  expect(screen.getByRole('link', { name: 'Açaí da Vila' })).toHaveAttribute('href', '/admin/empresas?loja=31');
  expect(screen.queryByRole('link', { name: 'Cantina' })).not.toBeInTheDocument();
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '#32' } });
  expect(screen.getByRole('link', { name: 'Cantina' })).toBeVisible();
});

test('atalho de onboarding mostra apenas testes ativos sem pedidos', () => {
  render(<NetworkStores stores={stores} startWithoutOrders="testes" />);
  expect(screen.getByRole('link', { name: 'Cantina' })).toBeVisible();
  expect(screen.queryByRole('link', { name: 'Lanches' })).not.toBeInTheDocument();
  fireEvent.change(screen.getByRole('combobox', { name: 'Filtrar atividade' }), { target: { value: 'todas' } });
  expect(screen.getByRole('link', { name: 'Lanches' })).toBeVisible();
  expect(screen.queryByRole('link', { name: 'Açaí da Vila' })).not.toBeInTheDocument();
});

test('a paginação não oculta lojas e a busca volta à primeira página', () => {
  render(<NetworkStores stores={Array.from({ length: 13 }, (_, i) => ({
    ...stores[0], id: i + 1, name: `Loja ${i + 1}`,
  }))} />);
  expect(screen.queryByRole('link', { name: 'Loja 13' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Próxima' }));
  expect(screen.getByRole('link', { name: 'Loja 13' })).toBeVisible();
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '#1' } });
  expect(screen.getByRole('link', { name: 'Loja 1' })).toBeVisible();
});
