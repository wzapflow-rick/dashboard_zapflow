import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
// These UI tests exercise the legacy client component, not the async RSC route.
import SubscriptionPage from './legacy-subscription';
import { createSubscription, generatePixPayment, getSubscription, getMPPublicKeyForSubscription, updatePaymentCard } from '@/app/actions/subscription';

jest.mock('@/app/actions/subscription', () => ({
    getSubscription: jest.fn(), getInvoices: jest.fn(async () => []),
    createSubscription: jest.fn(), changePlan: jest.fn(), cancelSubscription: jest.fn(),
    generatePixPayment: jest.fn(), getMPPublicKeyForSubscription: jest.fn(), updatePaymentCard: jest.fn(),
}));
jest.mock('@/components/ui/morphing-infinity', () => ({ MorphingInfinity: () => null }));
jest.mock('@mercadopago/sdk-js', () => ({ loadMercadoPago: jest.fn(async () => {}) }));
jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn() } }));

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
    expect(card.getByText('Resposta automática no WhatsApp (bot simples)')).toBeInTheDocument();
    expect(card.getByText('Suporte por WhatsApp')).toBeInTheDocument();
    expect(screen.getByText(/Plano Atual: PARCERIA · TESTE/)).toBeInTheDocument();
    expect(screen.getByText(/Suporte por e-mail/)).toBeInTheDocument();
    expect(card.queryByText('Agente de IA no WhatsApp')).not.toBeInTheDocument();
    const pro = within(screen.getByRole('heading', { name: /^PRO$/ }).closest('.flex-col') as HTMLElement);
    expect(pro.getByText('Agente de IA no WhatsApp')).toBeInTheDocument();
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

test.each([
    ['cartão com final confirmado', 'preapproval-qa', 'visa', '0042', /Cartão final 0042/],
    ['recorrência sem final', 'preapproval-qa', null, null, /Recorrência ativa no Mercado Pago/],
    ['Pix confirmado', '1234567', 'PIX', 'PIX', /Nenhum cartão cadastrado/],
    ['legado sem recorrência', 'pix_1234567', 'PIX', 'PIX', /Nenhum cartão cadastrado/],
])('assinatura por %s não exibe meio de pagamento incorreto', async (_case, id, brand, lastFour, display) => {
    (getSubscription as jest.Mock).mockResolvedValue({
        plano: 'elite', valor: 249.90, status: 'authorized', data_proxima_cobranca: null,
        mp_subscription_id: id, cartao_bandeira: brand, cartao_ultimos_digitos: lastFour,
    });
    render(<SubscriptionPage />);
    expect(await screen.findByText(display)).toBeInTheDocument();
    expect(screen.queryByText(/Cartão final PIX|Cartão final TRIA/)).not.toBeInTheDocument();
    if (brand === 'PIX') expect(screen.queryByRole('button', { name: 'Alterar Cartão' })).not.toBeInTheDocument();
});


const secureToken = 'synthetic_card_token_1234567890';
const recurring = {
    plano: 'elite', valor: 249.90, status: 'authorized', data_proxima_cobranca: null,
    mp_subscription_id: 'preapproval-qa', cartao_bandeira: null, cartao_ultimos_digitos: null,
};

describe('Alterar Cartão', () => {
    let unmountField: jest.Mock;
    let makeToken: jest.Mock;
    let secureField: jest.Mock;
    let priorMercadoPago: typeof window.MercadoPago;
    let originalShow: PropertyDescriptor | undefined;
    let originalClose: PropertyDescriptor | undefined;

    beforeEach(() => {
        jest.clearAllMocks();
        originalShow = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'showModal');
        originalClose = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'close');
        Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
            configurable: true, value(this: HTMLDialogElement) { this.setAttribute('open', ''); },
        });
        Object.defineProperty(HTMLDialogElement.prototype, 'close', {
            configurable: true, value(this: HTMLDialogElement) { this.removeAttribute('open'); },
        });
        priorMercadoPago = window.MercadoPago;
        unmountField = jest.fn();
        makeToken = jest.fn(async () => ({ id: secureToken, last_four_digits: '0042' }));
        secureField = jest.fn(() => {
            let ready: () => void;
            return {
                on: (event: string, callback: () => void) => { if (event === 'ready') ready = callback; },
                mount: (id: string) => {
                    expect(document.getElementById(id)).not.toBeNull();
                    ready();
                },
                unmount: unmountField,
            };
        });
        window.MercadoPago = jest.fn(() => ({
            fields: { create: secureField, createCardToken: makeToken },
            getIdentificationTypes: async () => [{ id: 'CPF', name: 'CPF' }],
        })) as unknown as typeof window.MercadoPago;
        jest.mocked(getSubscription).mockResolvedValue(recurring as Awaited<ReturnType<typeof getSubscription>>);
        jest.mocked(getMPPublicKeyForSubscription).mockResolvedValue('public-qa');
    });

    afterEach(() => {
        cleanup();
        window.MercadoPago = priorMercadoPago;
        if (originalShow) Object.defineProperty(HTMLDialogElement.prototype, 'showModal', originalShow);
        else Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
        if (originalClose) Object.defineProperty(HTMLDialogElement.prototype, 'close', originalClose);
        else Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
    });

    async function openCardDialog() {
        render(<SubscriptionPage />);
        fireEvent.click(await screen.findByRole('button', { name: 'Alterar Cartão' }));
        return within(screen.getByRole('dialog', { name: 'Alterar cartão da assinatura' }));
    }

    test('abre os campos seguros e envia só o token da troca; atualiza o painel', async () => {
        jest.mocked(getSubscription).mockResolvedValueOnce(recurring as Awaited<ReturnType<typeof getSubscription>>)
            .mockResolvedValueOnce({ ...recurring, cartao_ultimos_digitos: '0042', cartao_bandeira: 'visa' } as Awaited<ReturnType<typeof getSubscription>>);
        jest.mocked(updatePaymentCard).mockResolvedValue({ success: true });
        const modal = await openCardDialog();
        const save = modal.getByRole('button', { name: 'Salvar novo cartão' });
        await waitFor(() => expect(save).toBeEnabled());
        expect(secureField.mock.calls.map((call: unknown[]) => call[0])).toEqual(['cardNumber', 'expirationDate', 'securityCode']);
        expect(modal.queryByRole('textbox', { name: /número do cartão|código de segurança/i })).not.toBeInTheDocument();
        expect(updatePaymentCard).not.toHaveBeenCalled();
        fireEvent.change(modal.getByLabelText('Nome no cartão'), { target: { value: 'Titular QA' } });
        fireEvent.change(modal.getByLabelText('Número do documento'), { target: { value: '111.111.111-11' } });
        fireEvent.click(save);
        expect(await screen.findByText(/Cartão final 0042/)).toBeInTheDocument();
        expect(updatePaymentCard).toHaveBeenCalledTimes(1);
        expect(updatePaymentCard).toHaveBeenCalledWith(secureToken);
        expect(makeToken).toHaveBeenCalledWith({ cardholderName: 'Titular QA', identificationType: 'CPF', identificationNumber: '11111111111' });
        expect(unmountField).toHaveBeenCalledTimes(3);
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    test('mostra erro sem tentar atualizar quando tokenização falha', async () => {
        makeToken.mockRejectedValueOnce(new Error('detalhes não devem ser exibidos'));
        const modal = await openCardDialog();
        const save = modal.getByRole('button', { name: 'Salvar novo cartão' });
        await waitFor(() => expect(save).toBeEnabled());
        fireEvent.change(modal.getByLabelText('Nome no cartão'), { target: { value: 'Titular QA' } });
        fireEvent.change(modal.getByLabelText('Número do documento'), { target: { value: '11111111111' } });
        fireEvent.click(save);
        expect(await modal.findByRole('alert')).toHaveTextContent('Não foi possível validar o cartão');
        expect(modal.getByRole('button', { name: 'Cancelar' })).toBeEnabled();
        expect(updatePaymentCard).not.toHaveBeenCalled();
    });

    test('sem chave pública, não abre campos inseguros e permite fechar', async () => {
        jest.mocked(getMPPublicKeyForSubscription).mockResolvedValue('');
        const modal = await openCardDialog();
        expect(await modal.findByRole('alert')).toHaveTextContent('ainda não está configurada');
        expect(secureField).not.toHaveBeenCalled();
        expect(modal.queryByRole('button', { name: 'Salvar novo cartão' })).not.toBeInTheDocument();
        fireEvent.click(modal.getByRole('button', { name: 'Fechar' }));
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
});
