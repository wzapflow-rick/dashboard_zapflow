import { fireEvent, render, screen } from '@testing-library/react';
import StockWarningModal from './stock-warning-modal';

const shortages = [{ insumoId: 1, nome: 'Farinha', necessario: 1, disponivel: 0.25, faltando: 0.75, unidade: 'kg' }];

test('encaminha o lojista para reposição ou edição, sem permitir preparo insuficiente', () => {
    const onClose = jest.fn();
    const onEdit = jest.fn();
    render(<StockWarningModal isOpen onClose={onClose} canReplenish onEdit={onEdit} shortages={shortages} orderId={7} cliente={null} />);
    expect(screen.getByText('Faltam 0,75 kg')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Repor insumo/ })).toHaveAttribute('href', '/dashboard/insumos');
    expect(screen.queryByRole('button', { name: /preparo/i })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Editar pedido' }));
    fireEvent.click(screen.getByRole('button', { name: 'Voltar ao pedido' }));
    expect(onEdit).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
});

test('sem acesso de edição ou reposição, orienta a pedir ajuda ao responsável', () => {
    render(<StockWarningModal isOpen onClose={jest.fn()} canReplenish={false} shortages={shortages} orderId={7} cliente={null} />);
    expect(screen.getByText(/Peça ao responsável/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Repor insumo/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Editar pedido' })).not.toBeInTheDocument();
});
