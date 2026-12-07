import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import OrderCreatorModal from './order-creator-modal';
import { createManualOrder } from '@/app/actions/orders';
import { toast } from 'sonner';

jest.mock('motion/react', () => ({
    AnimatePresence: ({ children }: React.PropsWithChildren) => children,
    motion: {
        div: ({ initial, animate, exit, transition, ...props }: Record<string, unknown>) =>
            React.createElement('div', props),
    },
}));
jest.mock('@/components/ui/morphing-infinity', () => ({ MorphingInfinity: () => null }));
jest.mock('@/components/expedition/register-customer-modal', () => () => null);
jest.mock('@/app/actions/products', () => ({
    getProducts: jest.fn(async () => [{ id: 1, nome: 'Item de balcão QA', preco: 25 }]),
    getCategories: jest.fn(async () => []),
}));
jest.mock('@/app/actions/grupos-slots', () => ({ getCompositeProducts: jest.fn(async () => []) }));
jest.mock('@/app/actions/auth', () => ({ getMe: jest.fn(async () => ({ empresaId: 1 })) }));
jest.mock('@/app/actions/public-orders', () => ({ checkCustomerByPhone: jest.fn() }));
jest.mock('@/app/actions/orders', () => ({ createManualOrder: jest.fn() }));
jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn() } }));

test('balcão reutiliza a mesma chave após perder a confirmação', async () => {
    (createManualOrder as jest.Mock)
        .mockRejectedValueOnce(new TypeError('Failed to fetch'))
        .mockResolvedValueOnce({ id: 12 });
    const onSuccess = jest.fn();
    render(<OrderCreatorModal isOpen onSuccess={onSuccess} onClose={jest.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: /Item de balcão QA/ }));
    const send = () => fireEvent.click(screen.getByRole('button', { name: /Finalizar|Enviar pedido|Criar pedido/i }));
    send();
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/Tente novamente nesta tela/)));
    send();
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    const calls = (createManualOrder as jest.Mock).mock.calls;
    expect(calls).toHaveLength(2);
    expect(calls[0][0].chaveReenvio).toMatch(/^[a-f0-9-]{36}$/i);
    expect(calls[1][0]).toEqual(calls[0][0]);
});
