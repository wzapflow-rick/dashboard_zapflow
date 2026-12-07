import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import SubscriptionPage from './page';
import { createSubscription, generatePixPayment, getSubscription } from '@/app/actions/subscription';

jest.mock('@/app/actions/subscription', () => ({
    getSubscription: jest.fn(), getInvoices: jest.fn(async () => []),
    createSubscription: jest.fn(), changePlan: jest.fn(), cancelSubscription: jest.fn(),
    generatePixPayment: jest.fn(), getMPPublicKeyForSubscription: jest.fn(),
}));
jest.mock('@/components/ui/morphing-infinity', () => ({ MorphingInfinity: () => null }));
jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn() } }));

test('o teste Start mostra R$ 29,90 e oferece ativação por cartão e Pix', async () => {
    (getSubscription as jest.Mock).mockResolvedValue({
        plano: 'start', valor: 0, status: 'authorized', data_proxima_cobranca: '2026-12-10T12:00:00Z',
        mp_subscription_id: 'trial_1_qa', cartao_bandeira: 'TRIA', cartao_ultimos_digitos: 'TRIA',
    });
    (createSubscription as jest.Mock).mockResolvedValue({ success: true });
    (generatePixPayment as jest.Mock).mockResolvedValue({ success: true, qrCode: 'QA', valor: 29.9 });
    render(<SubscriptionPage />);
    const title = await screen.findByRole('heading', { name: /^Start$/ });
    const card = within(title.closest('.flex-col') as HTMLElement);
    expect(card.getByText(/R\$\s*29,90/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Teste grátis/ })).toBeInTheDocument();
    expect(screen.getByText(/Nenhum cartão cadastrado/)).toBeInTheDocument();
    expect(screen.queryByText(/Cartão final TRIA/)).not.toBeInTheDocument();

    fireEvent.click(card.getByRole('button', { name: 'Assinar com Cartão' }));
    expect(screen.getByText(/R\$\s*29,90\/mês/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Confirmar$/ }));
    await waitFor(() => expect(createSubscription).toHaveBeenCalledWith('start'));

    const reloaded = within((await screen.findByRole('heading', { name: /^Start$/ })).closest('.flex-col') as HTMLElement);
    fireEvent.click(reloaded.getByRole('button', { name: 'Pagar com PIX' }));
    await waitFor(() => expect(generatePixPayment).toHaveBeenCalledWith('start'));
    expect(await screen.findByRole('heading', { name: 'Pague com PIX' })).toBeInTheDocument();
});
