import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import Cart from './cart';
import { createPublicOrder, getCheckoutCardOrderState, previewPublicCheckoutCoupon } from '@/app/actions/public-orders';
import { createPayment, getCheckoutPixStatus, resumeCheckoutPix } from '@/app/actions/mercadopago';
import { toast } from 'sonner';
import { pixCheckoutSessionKey } from '@/lib/pix-checkout-session';

jest.mock('motion/react', () => ({
    AnimatePresence: ({ children }: React.PropsWithChildren) => children,
    motion: {
        div: ({ initial, animate, exit, transition, ...props }: Record<string, unknown>) =>
            React.createElement('div', props),
    },
}));
jest.mock('next/dynamic', () => () => ({ checkoutKey, onPendingChange }: {
    checkoutKey: string; onPendingChange: (pending: boolean) => void;
}) => React.createElement('button', { 'data-testid': 'card-qa', 'data-key': checkoutKey, onClick: () => onPendingChange(true) }, 'Simular cartão pendente'));
jest.mock('@/components/ui/morphing-infinity', () => ({ MorphingInfinity: () => null }));
jest.mock('@/app/actions/coupons', () => ({ validateCoupon: jest.fn() }));
jest.mock('@/app/actions/public-orders', () => ({
    createPublicOrder: jest.fn(), getCheckoutCardOrderState: jest.fn(), previewPublicCheckoutCoupon: jest.fn(),
}));
jest.mock('@/app/actions/loyalty', () => ({
    getLoyaltyConfig: jest.fn(async () => null), getClientPoints: jest.fn(async () => null),
}));
jest.mock('@/app/actions/delivery', () => ({
    getDeliveryConfig: jest.fn(async () => ({ auto_radius: true, taxa_entrega_fixa: 8 })),
    getAvailableBairros: jest.fn(async () => []),
    geocodeAddress: jest.fn(async () => ({ error: 'Maps indisponível' })),
}));
jest.mock('@/app/actions/mercadopago', () => ({ createPayment: jest.fn(), getCheckoutPixStatus: jest.fn(), resumeCheckoutPix: jest.fn() }));
jest.mock('sonner', () => ({
    toast: { info: jest.fn(), error: jest.fn(), success: jest.fn(), warning: jest.fn() },
}));
jest.mock('./cart-context', () => ({ useCart: () => mockCart }));

const mockCart = {
    items: [{ id: 'qa', productId: 1, nome: 'Item QA', preco: 25, quantidade: 1 }],
    subtotal: 25, desconto: 0, total: 25, pontosGanhos: 0, itemCount: 1, clearCart: jest.fn(),
};

beforeEach(() => {
    window.sessionStorage.clear();
    (resumeCheckoutPix as jest.Mock).mockReset().mockResolvedValue({ state: 'missing' });
});

test('o botão Já Paguei e a consulta automática não confundem status do pedido com pagamento', async () => {
    jest.useFakeTimers();
    try {
        (createPublicOrder as jest.Mock).mockResolvedValue({ orderId: 7 });
        (createPayment as jest.Mock).mockResolvedValue({ success: true, pix: { state: 'waiting', attemptId: '101' }, qrCode: 'PIX-QA' });
        (getCheckoutCardOrderState as jest.Mock).mockResolvedValue({status: 'pendente', approved: false});
        (getCheckoutPixStatus as jest.Mock).mockResolvedValue({ state: 'waiting', attemptId: '101' });
        await act(async () => { render(<Cart empresaId={1} empresaNome="Loja QA" whatsappNumber="" aceitaDelivery={false} />); });
        const click = async (label: string) => act(async () => { fireEvent.click(screen.getByText(label)); });
        await click('Ver meu pedido');
        await click('CONTINUAR');
        fireEvent.change(screen.getByPlaceholderText('Seu nome'), { target: { value: 'Cliente QA' } });
        fireEvent.change(screen.getByPlaceholderText('WhatsApp (com DDD)'), { target: { value: '11900000000' } });
        await click('IR PARA PAGAMENTO');
        await click('CONFIRMAR R$ 25,00');
        await click('JA PAGUEI');
        expect(toast.info).toHaveBeenCalledWith(expect.stringMatching(/nao recebemos a confirmacao/));
        await act(async () => { await jest.advanceTimersByTimeAsync(10000); });
        expect(screen.queryByText('Pedido Recebido!')).not.toBeInTheDocument();
        expect(mockCart.clearCart).not.toHaveBeenCalled();
        expect(getCheckoutCardOrderState).not.toHaveBeenCalled();

        (getCheckoutPixStatus as jest.Mock).mockResolvedValue({ state: 'approved' });
        await act(async () => { await jest.advanceTimersByTimeAsync(10000); });
        expect(screen.getByText('Pedido Recebido!')).toBeInTheDocument();
        expect(mockCart.clearCart).toHaveBeenCalledTimes(1);
    } finally {
        jest.useRealTimers();
    }
});

test('retirada em dinheiro reaproveita a mesma tentativa se a resposta se perde', async () => {
    jest.clearAllMocks();
    (createPublicOrder as jest.Mock)
        .mockRejectedValueOnce(new TypeError('Failed to fetch'))
        .mockResolvedValueOnce({ orderId: 44, recuperado: true });
    await act(async () => { render(<Cart empresaId={1} empresaNome="Loja QA" whatsappNumber="" aceitaDelivery={false} />); });
    const click = async (label: string) => act(async () => { fireEvent.click(screen.getByText(label)); });
    await click('Ver meu pedido');
    await click('CONTINUAR');
    fireEvent.change(screen.getByPlaceholderText('Seu nome'), { target: { value: 'Cliente QA' } });
    fireEvent.change(screen.getByPlaceholderText('WhatsApp (com DDD)'), { target: { value: '11900000000' } });
    await click('IR PARA PAGAMENTO');
    await click('dinheiro');
    await click('CONFIRMAR R$ 25,00');
    expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/Tente novamente nesta tela/));
    await click('CONFIRMAR R$ 25,00');
    const calls = (createPublicOrder as jest.Mock).mock.calls;
    expect(calls).toHaveLength(2);
    expect(calls[0][0].chaveReenvio).toMatch(/^[a-f0-9-]{36}$/i);
    expect(calls[1][0]).toMatchObject({ chaveReenvio: calls[0][0].chaveReenvio, formaPagamento: 'dinheiro' });
    expect(screen.getByText('Pedido Recebido!')).toBeInTheDocument();
    expect(createPayment).not.toHaveBeenCalled();
});

const fallbackQuote = {
    success: false, reason: 'quote_changed',
    quote: { subtotal: 25, desconto: 0, taxaEntrega: 8, total: 33, taxaEntregaFallback: true },
};
const click = async (name: string | RegExp) => act(async () => { fireEvent.click(screen.getByRole('button', { name })); });

async function openDeliveryPayment() {
    await act(async () => { render(<Cart empresaId={1} empresaNome="Loja QA" whatsappNumber="" />); });
    await click(/Ver meu pedido/);
    await click('CONTINUAR');
    fireEvent.change(screen.getByPlaceholderText('Seu nome'), { target: { value: 'Pessoa QA' } });
    fireEvent.change(screen.getByPlaceholderText('WhatsApp (com DDD)'), { target: { value: '11900000000' } });
    fireEvent.change(screen.getByPlaceholderText('Bairro'), { target: { value: 'Centro' } });
    fireEvent.change(screen.getByLabelText('Rua, avenida ou estrada'), { target: { value: 'Rua Teste' } });
    fireEvent.change(screen.getByLabelText('Número ou s/n'), { target: { value: '10' } });
    await click('Calcular Taxa de Entrega');
    await click('IR PARA PAGAMENTO');
}

test('queda do Maps: mostra o frete fixo e não gera Pix até o segundo clique', async () => {
    jest.clearAllMocks();
    (createPublicOrder as jest.Mock).mockResolvedValueOnce(fallbackQuote)
        .mockResolvedValueOnce({ success: true, orderId: 17, total: 33, taxaEntrega: 8, taxaEntregaFallback: true });
    (createPayment as jest.Mock).mockResolvedValue({ success: true, pix: { state: 'waiting', attemptId: '101' }, qrCode: 'PIX-QA' });

    await openDeliveryPayment();
    await click('CONFIRMAR R$ 25,00');

    expect(screen.getByRole('status')).toHaveTextContent('Confira o valor atualizado');
    expect(screen.getByRole('status')).toHaveTextContent('FreteR$ 8,00');
    expect(screen.getByRole('status')).toHaveTextContent('Total atualizadoR$ 33,00');
    expect(createPublicOrder).toHaveBeenCalledTimes(1);
    expect(createPayment).not.toHaveBeenCalled();
    expect(mockCart.clearCart).not.toHaveBeenCalled();

    await click('CONFIRMAR NOVO TOTAL R$ 33,00');
    const [first, second] = (createPublicOrder as jest.Mock).mock.calls;
    expect(second[0]).toMatchObject({ chaveReenvio: first[0].chaveReenvio, taxaEntrega: 8, total: 33 });
    expect(createPayment).toHaveBeenCalledTimes(1);
    expect(createPayment).toHaveBeenCalledWith({ pedidoId: 17, paymentMethodId: 'pix', checkoutKey: expect.any(String) });
});

test('mudar endereço descarta a cotação anterior sem gerar pedido ou Pix', async () => {
    jest.clearAllMocks();
    (createPublicOrder as jest.Mock).mockResolvedValueOnce(fallbackQuote)
        .mockResolvedValueOnce({ ...fallbackQuote, quote: { ...fallbackQuote.quote, taxaEntrega: 12, total: 37 } });

    await openDeliveryPayment();
    await click('CONFIRMAR R$ 25,00');
    await click('Voltar');
    fireEvent.change(screen.getByLabelText('Número ou s/n'), { target: { value: '20' } });
    await click('IR PARA PAGAMENTO');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    await click('CONFIRMAR R$ 25,00');

    expect(createPublicOrder).toHaveBeenLastCalledWith(expect.objectContaining({
        taxaEntrega: 0, total: 25, clienteEndereco: 'Rua Teste, 20',
    }));
    expect(screen.getByRole('status')).toHaveTextContent('Total atualizadoR$ 37,00');
    expect(createPayment).not.toHaveBeenCalled();
});

test('fechada sem próxima abertura: deixa ver o carrinho sem avançar ao checkout', async () => {
    jest.clearAllMocks();
    await act(async () => {
        render(<Cart empresaId={1} empresaNome="Loja QA" whatsappNumber="" aceitaDelivery={false} lojaAberta={false} />);
    });
    await click(/Ver meu pedido/);
    expect(screen.getByRole('status')).toHaveTextContent('O pedido não pode ser finalizado agora');
    expect(screen.getByRole('button', { name: 'PEDIDOS INDISPONÍVEIS' })).toBeDisabled();
    expect(createPublicOrder).not.toHaveBeenCalled();
    expect(createPayment).not.toHaveBeenCalled();
});

test('cardápio aberto antes do fechamento exige que o cliente confirme o novo agendamento', async () => {
    jest.clearAllMocks();
    const opening = '2026-12-04T09:00:00';
    (createPublicOrder as jest.Mock).mockResolvedValueOnce({
        success: false, reason: 'store_schedule_changed',
        availability: { aberto: false, proximaAbertura: { iso: opening, label: 'amanhã às 09:00' } },
    }).mockResolvedValueOnce({ success: true, orderId: 17, total: 25, dataAgendamento: opening });
    await act(async () => {
        render(<Cart empresaId={1} empresaNome="Loja QA" whatsappNumber="" aceitaDelivery={false} pagamentoIntegrado={false} />);
    });
    await click(/Ver meu pedido/);
    await click('CONTINUAR');
    fireEvent.change(screen.getByPlaceholderText('WhatsApp (com DDD)'), { target: { value: '11900000000' } });
    await click('IR PARA PAGAMENTO');
    await click(/dinheiro/);
    await click('CONFIRMAR R$ 25,00');
    expect(screen.getByRole('status')).toHaveTextContent('agendado para amanhã às 09:00');
    expect(createPublicOrder).toHaveBeenCalledTimes(1);
    expect(createPayment).not.toHaveBeenCalled();
    await click('CONFIRMAR AGENDAMENTO R$ 25,00');
    expect(createPublicOrder).toHaveBeenLastCalledWith(expect.objectContaining({ dataAgendamento: opening }));
    expect(screen.getByText('Seu pedido foi agendado para 04/12/2026 às 09:00.')).toBeInTheDocument();
});

test('fechamento sem reabertura percebido só no servidor também bloqueia o Pix', async () => {
    jest.clearAllMocks();
    (createPublicOrder as jest.Mock).mockResolvedValueOnce({
        success: false, reason: 'store_schedule_changed',
        availability: { aberto: false, proximaAbertura: null },
    });
    await act(async () => {
        render(<Cart empresaId={1} empresaNome="Loja QA" whatsappNumber="" aceitaDelivery={false} />);
    });
    await click(/Ver meu pedido/);
    await click('CONTINUAR');
    fireEvent.change(screen.getByPlaceholderText('WhatsApp (com DDD)'), { target: { value: '11900000000' } });
    await click('IR PARA PAGAMENTO');
    await click('CONFIRMAR R$ 25,00');
    expect(screen.getByRole('status')).toHaveTextContent('A loja ainda não informou quando volta a abrir');
    expect(screen.getByRole('button', { name: 'PEDIDOS INDISPONÍVEIS' })).toBeDisabled();
    expect(createPayment).not.toHaveBeenCalled();
});

test('WhatsApp curto e delivery só com bairro não avançam para pagamento', async () => {
    jest.clearAllMocks();
    await act(async () => { render(<Cart empresaId={1} empresaNome="Loja QA" whatsappNumber="" />); });
    await click(/Ver meu pedido/);
    await click('CONTINUAR');

    const phone = screen.getByLabelText('WhatsApp com DDD');
    fireEvent.change(phone, { target: { value: '1' } });
    await click('IR PARA PAGAMENTO');
    expect(screen.getByRole('alert')).toHaveTextContent('telefone brasileiro válido com DDD');
    expect(phone).toHaveFocus();

    fireEvent.change(phone, { target: { value: '+55 (11) 91234-5678' } });
    fireEvent.change(screen.getByLabelText('Bairro'), { target: { value: 'Centro' } });
    await click('IR PARA PAGAMENTO');
    expect(screen.getByRole('alert')).toHaveTextContent('nome da rua');

    fireEvent.change(screen.getByLabelText('Rua, avenida ou estrada'), { target: { value: 'Rua 25 de Março' } });
    await click('IR PARA PAGAMENTO');
    expect(screen.getByRole('alert')).toHaveTextContent('número do endereço');
    expect(screen.getByLabelText('Número ou s/n')).toHaveFocus();
    expect(createPublicOrder).not.toHaveBeenCalled();
    expect(createPayment).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('Número ou s/n'), { target: { value: 's/n' } });
    fireEvent.change(screen.getByLabelText('Complemento (opcional)'), { target: { value: 'Portão azul' } });
    (createPublicOrder as jest.Mock).mockResolvedValueOnce({
        success: false, reason: 'quote_changed',
        quote: { subtotal: 25, desconto: 0, taxaEntrega: 8, total: 33, taxaEntregaFallback: true },
    });
    await click('IR PARA PAGAMENTO');
    await click('CONFIRMAR R$ 25,00');
    expect(createPublicOrder).toHaveBeenCalledWith(expect.objectContaining({
        clienteTelefone: '11912345678', clienteEndereco: 'Rua 25 de Março, s/n, Portão azul', clienteBairro: 'Centro',
    }));
});

test('retirada não pede endereço e mantém telefone com DDD obrigatório', async () => {
    jest.clearAllMocks();
    await act(async () => { render(<Cart empresaId={1} empresaNome="Loja QA" whatsappNumber="" aceitaDelivery={false} />); });
    await click(/Ver meu pedido/);
    await click('CONTINUAR');
    expect(screen.queryByLabelText('Rua, avenida ou estrada')).not.toBeInTheDocument();
    await click('IR PARA PAGAMENTO');
    expect(screen.getByRole('alert')).toHaveTextContent('telefone brasileiro válido');
    fireEvent.change(screen.getByLabelText('WhatsApp com DDD'), { target: { value: '(11) 3234-5678' } });
    await click('IR PARA PAGAMENTO');
    expect(screen.getByRole('heading', { name: 'Pagamento' })).toBeVisible();
});

async function openPixCheckout() {
    await act(async () => { render(<Cart empresaId={1} empresaNome="Loja QA" whatsappNumber="" aceitaDelivery={false} />); });
    await click(/Ver meu pedido/);
    await click('CONTINUAR');
    fireEvent.change(screen.getByLabelText('WhatsApp com DDD'), { target: { value: '11900000000' } });
    await click('IR PARA PAGAMENTO');
    await click('CONFIRMAR R$ 25,00');
}

test.each([['cancelled', 'Este Pix foi cancelado.'], ['expired', 'Este Pix venceu.']])(
    'oculta QR no estado %s e gera outro Pix para o mesmo pedido só com novo clique',
    async (state, text) => {
        jest.clearAllMocks();
        (createPublicOrder as jest.Mock).mockResolvedValue({ success: true, orderId: 17 });
        (createPayment as jest.Mock)
            .mockResolvedValueOnce({ success: true, pix: { state: 'waiting', attemptId: '101' }, qrCode: 'PIX-ANTIGO' })
            .mockResolvedValueOnce({ success: true, pix: { state: 'waiting', attemptId: '102' }, qrCode: 'PIX-NOVO' });
        (getCheckoutPixStatus as jest.Mock).mockResolvedValue({ state, attemptId: '101' });
        await openPixCheckout();
        expect(screen.getByRole('button', { name: 'Copiar Código Pix' })).toBeVisible();
        await click('JA PAGUEI');
        expect(screen.getByRole('status')).toHaveTextContent(text);
        expect(screen.queryByRole('button', { name: 'Copiar Código Pix' })).not.toBeInTheDocument();
        expect(createPayment).toHaveBeenCalledTimes(1);
        await click('Gerar novo Pix');
        expect(createPublicOrder).toHaveBeenCalledTimes(1);
        expect(createPayment).toHaveBeenCalledTimes(2);
        const calls = (createPayment as jest.Mock).mock.calls;
        expect(calls[1][0]).toEqual({
            pedidoId: 17, paymentMethodId: 'pix', checkoutKey: calls[0][0].checkoutKey, replacePixId: '101',
        });
        expect(screen.getByRole('button', { name: 'Copiar Código Pix' })).toBeVisible();
    },
);

test('hora de vencimento esconde o QR, mas não autoriza outro enquanto o provedor não encerrar', async () => {
    jest.clearAllMocks();
    jest.useFakeTimers({ now: new Date('2026-12-04T05:00:00Z') });
    try {
        (createPublicOrder as jest.Mock).mockResolvedValue({ success: true, orderId: 17 });
        (createPayment as jest.Mock).mockResolvedValue({
            success: true, pix: { state: 'waiting', attemptId: '101', expiresAt: '2026-12-04T05:00:05.000Z' }, qrCode: 'PIX-ANTIGO',
        });
        (getCheckoutPixStatus as jest.Mock).mockResolvedValue({ state: 'awaiting_expiry', attemptId: '101' });
        await openPixCheckout();
        expect(screen.getByRole('button', { name: 'Copiar Código Pix' })).toBeVisible();
        await act(async () => { await jest.advanceTimersByTimeAsync(5000); });
        expect(screen.queryByRole('button', { name: 'Copiar Código Pix' })).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Gerar novo Pix' })).not.toBeInTheDocument();
        expect(screen.getByRole('status')).toHaveTextContent('Aguarde a confirmação do encerramento');
        expect(createPayment).toHaveBeenCalledTimes(1);
        (getCheckoutPixStatus as jest.Mock).mockResolvedValue({ state: 'approved' });
        await click('Verificar pagamento');
        expect(screen.getByText('Pedido Recebido!')).toBeVisible();
        expect(createPayment).toHaveBeenCalledTimes(1);
    } finally {
        jest.useRealTimers();
    }
});

const recoveryKey = '95df2ec8-85eb-4773-8e6f-ecb6ee5d3a20';
const savedCheckout = {
    state: 'restored', orderId: 17, total: 48, scheduledFor: null,
    pix: { state: 'waiting', attemptId: '101' },
    qr: { code: 'QR-QA' },
};

test('guarda apenas a chave antes do envio e remonta com o mesmo pedido e Pix', async () => {
    jest.clearAllMocks();
    (createPublicOrder as jest.Mock).mockImplementationOnce(async (request) => {
        expect(window.sessionStorage.getItem(pixCheckoutSessionKey(1))).toBe(request.chaveReenvio);
        return { success: true, orderId: 17, total: 48 };
    });
    (createPayment as jest.Mock).mockResolvedValueOnce({
        success: true, pix: { state: 'waiting', attemptId: '101' }, qrCode: 'QR-QA',
    });
    const first = await act(async () => render(
        <Cart empresaId={1} empresaNome="Loja QA" whatsappNumber="" aceitaDelivery={false} />,
    ));
    await click(/Ver meu pedido/);
    await click('CONTINUAR');
    fireEvent.change(screen.getByLabelText('WhatsApp com DDD'), { target: { value: '11900000000' } });
    await click('IR PARA PAGAMENTO');
    await click('CONFIRMAR R$ 25,00');
    expect(createPublicOrder).toHaveBeenCalledTimes(1);
    expect(createPayment).toHaveBeenCalledTimes(1);
    const key = window.sessionStorage.getItem(pixCheckoutSessionKey(1));
    expect(key).toMatch(/^[0-9a-f-]{36}$/);
    expect(window.sessionStorage.length).toBe(1);
    first.unmount();

    (resumeCheckoutPix as jest.Mock).mockResolvedValueOnce(savedCheckout);
    await act(async () => {
        render(<Cart empresaId={1} empresaNome="Loja QA" whatsappNumber="" pagamentoIntegrado={false} />);
    });
    expect(resumeCheckoutPix).toHaveBeenCalledWith(1, key);
    expect(screen.getByText('Pedido #17 · R$ 48,00')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Copiar Código Pix' })).toBeVisible();
    expect(createPublicOrder).toHaveBeenCalledTimes(1);
    expect(createPayment).toHaveBeenCalledTimes(1);
});

test('se a resposta do pedido se perde, encontra o pedido e não gera Pix automaticamente', async () => {
    jest.clearAllMocks();
    (createPublicOrder as jest.Mock).mockRejectedValueOnce(new TypeError('Failed to fetch'));
    (resumeCheckoutPix as jest.Mock).mockResolvedValueOnce({
        ...savedCheckout, pix: { state: 'not_started' }, qr: undefined,
    });
    await openPixCheckout();
    expect(screen.getByText('Pedido #17 · R$ 48,00')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Gerar novo Pix' })).toBeVisible();
    expect(createPublicOrder).toHaveBeenCalledTimes(1);
    expect(createPayment).not.toHaveBeenCalled();
});

test('retomada sem pedido confirmado preserva a mesma chave no próximo envio', async () => {
    jest.clearAllMocks();
    window.sessionStorage.setItem(pixCheckoutSessionKey(1), recoveryKey);
    (createPublicOrder as jest.Mock).mockResolvedValueOnce({
        success: false, reason: 'quote_changed',
        quote: { subtotal: 25, desconto: 0, taxaEntrega: 0, total: 27, taxaEntregaFallback: false },
    });
    await openPixCheckout();
    expect(createPublicOrder).toHaveBeenCalledWith(expect.objectContaining({ chaveReenvio: recoveryKey }));
    expect(window.sessionStorage.getItem(pixCheckoutSessionKey(1))).toBe(recoveryKey);
    expect(createPayment).not.toHaveBeenCalled();
});

test('não inicia outro pedido enquanto a recuperação estiver indisponível', async () => {
    jest.clearAllMocks();
    window.sessionStorage.setItem(pixCheckoutSessionKey(1), recoveryKey);
    (resumeCheckoutPix as jest.Mock).mockResolvedValueOnce({ state: 'unavailable' }).mockResolvedValueOnce(savedCheckout);
    await act(async () => { render(<Cart empresaId={1} empresaNome="Loja QA" whatsappNumber="" />); });
    await click(/Retomar Pix/);
    expect(screen.getByRole('button', { name: 'CONTINUAR' })).toBeDisabled();
    await click('Tentar recuperar o Pix');
    expect(screen.getByText('Pedido #17 · R$ 48,00')).toBeVisible();
    expect(createPayment).not.toHaveBeenCalled();
    expect(createPublicOrder).not.toHaveBeenCalled();
});

test('outra loja não recebe a chave da sessão', async () => {
    jest.clearAllMocks();
    window.sessionStorage.setItem(pixCheckoutSessionKey(1), recoveryKey);
    await act(async () => { render(<Cart empresaId={2} empresaNome="Outra loja QA" whatsappNumber="" />); });
    expect(resumeCheckoutPix).not.toHaveBeenCalled();
    expect(window.sessionStorage.getItem(pixCheckoutSessionKey(1))).toBe(recoveryKey);
});

test('Pix confirmado durante a ausência mostra o pedido recebido sem cobrar de novo', async () => {
    jest.clearAllMocks();
    window.sessionStorage.setItem(pixCheckoutSessionKey(1), recoveryKey);
    (resumeCheckoutPix as jest.Mock).mockResolvedValueOnce({
        ...savedCheckout, pix: { state: 'approved' }, qr: undefined,
    });
    await act(async () => { render(<Cart empresaId={1} empresaNome="Loja QA" whatsappNumber="" />); });
    expect(screen.getByText('Pedido Recebido!')).toBeVisible();
    expect(createPayment).not.toHaveBeenCalled();
    expect(mockCart.clearCart).not.toHaveBeenCalled();
    await click('VOLTAR AO CARDÁPIO');
    expect(window.sessionStorage.getItem(pixCheckoutSessionKey(1))).toBeNull();
    expect(mockCart.clearCart).toHaveBeenCalledTimes(1);
});

test('remonta durante uma resposta pendente usando a chave já salva, sem reenviar a compra', async () => {
    jest.clearAllMocks();
    (createPublicOrder as jest.Mock).mockImplementationOnce(() => new Promise(() => {}));
    const first = render(<Cart empresaId={1} empresaNome="Loja QA" whatsappNumber="" aceitaDelivery={false} />);
    await act(async () => {});
    await click(/Ver meu pedido/);
    await click('CONTINUAR');
    fireEvent.change(screen.getByLabelText('WhatsApp com DDD'), { target: { value: '11900000000' } });
    await click('IR PARA PAGAMENTO');
    await click('CONFIRMAR R$ 25,00');
    const key = window.sessionStorage.getItem(pixCheckoutSessionKey(1));
    expect(createPublicOrder).toHaveBeenCalledWith(expect.objectContaining({ chaveReenvio: key }));
    first.unmount();
    (resumeCheckoutPix as jest.Mock).mockResolvedValueOnce({ ...savedCheckout, qr: undefined, pix: { state: 'not_started' } });
    await act(async () => { render(<Cart empresaId={1} empresaNome="Loja QA" whatsappNumber="" />); });
    expect(resumeCheckoutPix).toHaveBeenCalledWith(1, key);
    expect(screen.getByText('Pedido #17 · R$ 48,00')).toBeVisible();
    expect(createPublicOrder).toHaveBeenCalledTimes(1);
    expect(createPayment).not.toHaveBeenCalled();
});

test('aplica cupom no carrinho e confirma o valor mostrado, sem exigir login do cliente', async () => {
    jest.mocked(previewPublicCheckoutCoupon).mockReset().mockResolvedValue({
        ok: true, cupom: { codigo: 'PROMO20', subtotal: 25, desconto: 5 },
    });
    jest.mocked(createPublicOrder).mockReset().mockResolvedValue({
        success: true, orderId: 77, total: 20, taxaEntrega: 0, taxaEntregaFallback: false,
        recuperado: false, dataAgendamento: null, message: '',
    });
    await act(async () => {
        render(<Cart empresaId={1} empresaNome="Loja QA" whatsappNumber="" aceitaDelivery={false}
            aceitaCupom pagamentoIntegrado={false} />);
    });
    const click = async (label: string) => act(async () => { fireEvent.click(screen.getByText(label)); });
    await click('Ver meu pedido');
    fireEvent.change(screen.getByLabelText('Cupom de desconto'), { target: { value: ' promo20 ' } });
    await click('Aplicar');
    expect(screen.getByRole('button', { name: 'CONTINUAR' })).toBeDisabled();
    expect(await screen.findByText('Cupom PROMO20 aplicado.')).toBeInTheDocument();
    expect(previewPublicCheckoutCoupon).toHaveBeenCalledWith({
        empresaId: 1, codigo: 'PROMO20', itens: [expect.objectContaining({ id: 1, quantidade: 1 })],
    });
    expect(createPublicOrder).not.toHaveBeenCalled();
    await click('CONTINUAR');
    fireEvent.change(screen.getByPlaceholderText('WhatsApp (com DDD)'), { target: { value: '11900000000' } });
    await click('IR PARA PAGAMENTO');
    expect(screen.getByText('Cupom PROMO20: −R$ 5,00')).toBeInTheDocument();
    await click('CONFIRMAR R$ 20,00');
    expect(createPublicOrder).toHaveBeenCalledWith(expect.objectContaining({
        cupomCodigo: 'PROMO20', subtotal: 25, desconto: 5, total: 20,
    }));
});

test('revalida o cupom quando muda a quantidade e permite removê-lo para continuar', async () => {
    jest.mocked(previewPublicCheckoutCoupon).mockReset()
        .mockResolvedValueOnce({ ok: true, cupom: { codigo: 'MINIMO', subtotal: 25, desconto: 5 } })
        .mockResolvedValueOnce({ ok: false, message: 'Valor mínimo dos itens alterado.' });
    const props = { empresaId: 1, empresaNome: 'Loja QA', whatsappNumber: '', aceitaCupom: true };
    const ui = render(<Cart {...props} />);
    const oldItems = mockCart.items;
    try {
        await act(async () => { fireEvent.click(screen.getByText('Ver meu pedido')); });
        fireEvent.change(screen.getByLabelText('Cupom de desconto'), { target: { value: 'MINIMO' } });
        fireEvent.click(screen.getByRole('button', { name: 'Aplicar' }));
        expect(await screen.findByText('Cupom MINIMO aplicado.')).toBeInTheDocument();

        mockCart.items = [{ ...oldItems[0], quantidade: 2 }];
        ui.rerender(<Cart {...props} />);
        expect(screen.queryByText('Cupom MINIMO aplicado.')).not.toBeInTheDocument();
        expect(await screen.findByRole('alert')).toHaveTextContent('Valor mínimo');
        expect(previewPublicCheckoutCoupon).toHaveBeenLastCalledWith(expect.objectContaining({
            itens: [expect.objectContaining({ quantidade: 2 })],
        }));
        expect(screen.getByRole('button', { name: 'CONTINUAR' })).toBeDisabled();
        fireEvent.click(screen.getByRole('button', { name: 'Continuar sem cupom' }));
        await waitFor(() => expect(screen.getByRole('button', { name: 'CONTINUAR' })).toBeEnabled());
    } finally {
        mockCart.items = oldItems;
    }
});


test('quando a loja não tem conta pronta, confirma só depois de escolher dinheiro', async () => {
    jest.clearAllMocks();
    (createPublicOrder as jest.Mock).mockResolvedValue({ success: true, orderId: 91 });
    await act(async () => { render(<Cart empresaId={1} empresaNome="Loja QA" whatsappNumber="" aceitaDelivery={false}
        opcoesPagamentoOnline={{ pix: false, cartao: false }} />); });
    await click(/Ver meu pedido/);
    await click('CONTINUAR');
    fireEvent.change(screen.getByLabelText('WhatsApp com DDD'), { target: { value: '11900000000' } });
    await click('IR PARA PAGAMENTO');
    expect(screen.queryByRole('button', { name: /^pix/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^cartao/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'CONFIRMAR R$ 25,00' })).toBeDisabled();
    await click(/^dinheiro/i);
    await click('CONFIRMAR R$ 25,00');
    expect(createPublicOrder).toHaveBeenCalledWith(expect.objectContaining({ formaPagamento: 'dinheiro' }));
    expect(createPayment).not.toHaveBeenCalled();
});


test('o cartão usa a mesma chave do pedido para o formulário e para confirmar pelo carrinho', async () => {
    jest.clearAllMocks();
    (createPublicOrder as jest.Mock).mockResolvedValue({ success: true, orderId: 88 });
    (getCheckoutCardOrderState as jest.Mock).mockResolvedValue({ status: 'pendente', approved: true });
    await act(async () => { render(<Cart empresaId={1} empresaNome="Loja QA" whatsappNumber="" aceitaDelivery={false} />); });
    const click = async (label: string) => act(async () => { fireEvent.click(screen.getByText(label)); });
    await click('Ver meu pedido');
    await click('CONTINUAR');
    fireEvent.change(screen.getByPlaceholderText('Seu nome'), { target: { value: 'Cliente QA' } });
    fireEvent.change(screen.getByPlaceholderText('WhatsApp (com DDD)'), { target: { value: '11900000000' } });
    await click('IR PARA PAGAMENTO');
    await click('cartao');
    await click('CONFIRMAR R$ 25,00');
    const checkoutKey = (createPublicOrder as jest.Mock).mock.calls[0][0].chaveReenvio;
    expect(screen.getByTestId('card-qa')).toHaveAttribute('data-key', checkoutKey);
    await click('Simular cartão pendente');
    expect(getCheckoutCardOrderState).toHaveBeenCalledWith(88, checkoutKey);
    expect(screen.getByText('Pedido Recebido!')).toBeInTheDocument();
});


test('falta de estoque volta ao carrinho com aviso persistente sem cobrar nem apagar os itens', async () => {
    jest.clearAllMocks();
    (createPublicOrder as jest.Mock).mockResolvedValue({ success: false, reason: 'stock_insufficient', message: 'A loja está sem estoque para parte deste pedido.' });
    const refresh = jest.fn();
    window.addEventListener('refresh-menu-stock', refresh);
    try {
        await act(async () => { render(<Cart empresaId={1} empresaNome="Loja QA" whatsappNumber="" aceitaDelivery={false} />); });
        await click(/Ver meu pedido/);
        await click('CONTINUAR');
        fireEvent.change(screen.getByPlaceholderText('Seu nome'), { target: { value: 'Cliente QA' } });
        fireEvent.change(screen.getByPlaceholderText('WhatsApp (com DDD)'), { target: { value: '11900000000' } });
        await click('IR PARA PAGAMENTO');
        await click(/CONFIRMAR R\$ 25,00/);
        expect(screen.getByRole('alert')).toHaveTextContent('sem estoque');
        expect(screen.getByRole('button', { name: 'Remover Item QA' })).toBeInTheDocument();
        expect(screen.getByText('Item QA')).toBeInTheDocument();
        expect(createPayment).not.toHaveBeenCalled();
        expect(mockCart.clearCart).not.toHaveBeenCalled();
        expect(refresh).toHaveBeenCalledTimes(1);
    } finally {
        window.removeEventListener('refresh-menu-stock', refresh);
    }
});
