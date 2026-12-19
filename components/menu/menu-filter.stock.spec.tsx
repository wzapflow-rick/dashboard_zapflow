import { fireEvent, render, screen } from '@testing-library/react';
import MenuFilter from './menu-filter';
import { useCart } from './cart-context';
import { useRouter } from 'next/navigation';

jest.mock('./cart-context', () => ({ useCart: jest.fn() }));
jest.mock('next/navigation', () => ({ useRouter: jest.fn() }));
jest.mock('sonner', () => ({ toast: { error: jest.fn(), success: jest.fn() } }));
jest.mock('next/image', () => () => null);
jest.mock('./composite-product-modal', () => function StockTestCompositeModal() { return <div>Montar pedido composto</div>; });
jest.mock('./menu-product-selection-modal', () => function StockTestProductModal() { return <div>Personalizar produto</div>; });

const mockedCart = jest.mocked(useCart);
const mockedRouter = jest.mocked(useRouter);
const product = { id: 19, nome: 'Hambúrguer', preco: 18 };
const baseProps = { compositeProducts: [], upsellProducts: [], whatsappNumber: '', empresaNome: 'Loja demo' };
function view(overrides: { sem_estoque?: boolean; tag?: 'oferta'; tamanhos?: string } = {}) {
  return <MenuFilter {...baseProps} grouped={[{ id: 1, name: 'Lanches', products: [{ ...product, ...overrides }] }]} />;
}

const addItem = jest.fn();
const refresh = jest.fn();
beforeEach(() => {
  jest.clearAllMocks();
  mockedCart.mockReturnValue({ addItem, items: [] } as unknown as ReturnType<typeof useCart>);
  mockedRouter.mockReturnValue({ refresh } as unknown as ReturnType<typeof useRouter>);
});

test('mostra item sem estoque na categoria e bloqueia compra sem apagar o produto', () => {
  const { rerender } = render(view({ sem_estoque: true, tag: 'oferta' }));
  const button = screen.getByRole('button', { name: 'Hambúrguer: Sem estoque' });
  expect(button).toBeDisabled();
  expect(screen.getByRole('heading', { name: 'Hambúrguer' })).toBeInTheDocument();
  expect(screen.queryByText('Ofertas do dia')).not.toBeInTheDocument();
  fireEvent.click(button);
  expect(addItem).not.toHaveBeenCalled();
  rerender(view({ sem_estoque: false }));
  fireEvent.click(screen.getByRole('button', { name: 'Pedir Hambúrguer' }));
  expect(addItem).toHaveBeenCalledWith(expect.objectContaining({ productId: 19, quantidade: 1 }));
});

test('não abre personalização nem edita item antigo do carrinho enquanto estiver sem estoque', () => {
  mockedCart.mockReturnValue({ addItem, items: [{ id: 'saved', productId: 19 }] } as unknown as ReturnType<typeof useCart>);
  const { rerender } = render(view({ sem_estoque: true, tamanhos: '[{}]' }));
  fireEvent.click(screen.getByRole('button', { name: 'Hambúrguer: Sem estoque' }));
  fireEvent(window, new CustomEvent('edit-cart-item', { detail: { itemId: 'saved' } }));
  expect(screen.queryByText('Personalizar produto')).not.toBeInTheDocument();
  rerender(view({ sem_estoque: false, tamanhos: '[{}]' }));
  fireEvent.click(screen.getByRole('button', { name: 'Pedir Hambúrguer' }));
  expect(screen.getByText('Personalizar produto')).toBeInTheDocument();
  rerender(view({ sem_estoque: true, tamanhos: '[{}]' }));
  expect(screen.queryByText('Personalizar produto')).not.toBeInTheDocument();
  expect(addItem).not.toHaveBeenCalled();
});

test('pede atualização do cardápio após falta de insumo apontada no checkout', () => {
  render(view());
  fireEvent(window, new Event('refresh-menu-stock'));
  fireEvent(window, new Event('refresh-menu-stock'));
  expect(refresh).toHaveBeenCalledTimes(1);
});

test('bloqueia a compra de um produto composto até a reposição', () => {
  const combo = { id: '93', _grupoId: 93, _isComposite: true as const, nome: 'Pizza meio a meio', minimo: 2, maximo: 2, items: [{ preco: 20 }] };
  const comboView = (sem_estoque: boolean) => <MenuFilter {...baseProps} grouped={[{
    id: 2, name: 'Pizzas', products: [], compositeProducts: [{ ...combo, sem_estoque }]
  }]} />;
  const { rerender } = render(comboView(true));
  const unavailable = screen.getByRole('button', { name: 'Pizza meio a meio: Sem estoque' });
  expect(unavailable).toBeDisabled();
  fireEvent.click(unavailable);
  expect(screen.queryByText('Montar pedido composto')).not.toBeInTheDocument();
  rerender(comboView(false));
  fireEvent.click(screen.getByRole('button', { name: 'Montar Pizza meio a meio' }));
  expect(screen.getByText('Montar pedido composto')).toBeInTheDocument();
});
