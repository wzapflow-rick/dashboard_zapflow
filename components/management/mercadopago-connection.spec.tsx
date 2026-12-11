import { fireEvent, render, screen, within } from '@testing-library/react';
import { getMPConnectionStatus, pauseMPPayments } from '@/app/actions/mercadopago';
import MercadoPagoConnection from './mercadopago-connection';

jest.mock('@/app/actions/mercadopago', () => ({
    getMPConnectionStatus: jest.fn(),
    checkPixAvailability: jest.fn(async () => ({ available: true })),
    getMPAuthorizationUrl: jest.fn(),
    pauseMPPayments: jest.fn(),
}));
jest.mock('next/navigation', () => {
    const params = new URLSearchParams();
    return { useSearchParams: () => params };
});

test('abrir a tela só lê a configuração e não cria Pix de teste', async () => {
    const previousPixCheck = jest.requireMock('@/app/actions/mercadopago').checkPixAvailability;
    jest.mocked(getMPConnectionStatus).mockResolvedValue({
        state: 'configured', userId: '123', onlineOptions: { pix: true, cartao: false },
    });
    render(<MercadoPagoConnection />);
    await screen.findByRole('heading', { name: 'Pagamentos Online' });
    expect(screen.getByText('Configuração salva')).toBeInTheDocument();
    expect(screen.getByText(/Pix não verificado/)).toBeInTheDocument();
    expect(getMPConnectionStatus).toHaveBeenCalledTimes(1);
    expect(previousPixCheck).not.toHaveBeenCalled();
});

test('se a leitura falha, repetir a consulta não abre uma cobrança nem sugere conectar outra conta', async () => {
    jest.mocked(getMPConnectionStatus)
        .mockResolvedValueOnce({ state: 'unavailable', userId: null, onlineOptions: null })
        .mockResolvedValueOnce({ state: 'incomplete', userId: '123', onlineOptions: { pix: false, cartao: false } });
    render(<MercadoPagoConnection />);
    expect(await screen.findByText('Não foi possível consultar a configuração do Mercado Pago.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Conectar com Mercado Pago' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Tentar novamente' }));
    expect(await screen.findByText('Configuração incompleta')).toBeInTheDocument();
    expect(jest.requireMock('@/app/actions/mercadopago').checkPixAvailability).not.toHaveBeenCalled();
});

test('a pausa exige confirmação e só atualiza o painel depois de gravar', async () => {
    jest.mocked(getMPConnectionStatus).mockResolvedValue({ state: 'configured', userId: '123', onlineOptions: { pix: true, cartao: false } });
    jest.mocked(pauseMPPayments).mockResolvedValue({ success: true });
    const confirm = jest.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    const onPaymentsPaused = jest.fn();
    try {
        render(<MercadoPagoConnection onPaymentsPaused={onPaymentsPaused} />);
        const button = await screen.findByRole('button', { name: 'Pausar pagamentos online' });
        fireEvent.click(button);
        expect(pauseMPPayments).not.toHaveBeenCalled();
        expect(onPaymentsPaused).not.toHaveBeenCalled();
        fireEvent.click(button);
        await screen.findByRole('button', { name: 'Pausar pagamentos online' });
        expect(pauseMPPayments).toHaveBeenCalledTimes(1);
        expect(onPaymentsPaused).toHaveBeenCalledTimes(1);
    } finally {
        confirm.mockRestore();
    }
});


test('explica por que só Pix online aparece, quando falta a configuração de cartão', async () => {
    jest.mocked(getMPConnectionStatus).mockResolvedValue({
        state: 'configured', userId: '123', onlineOptions: { pix: true, cartao: false },
    });
    render(<MercadoPagoConnection acceptsCash={false} />);
    const summary = await screen.findByRole('region', { name: 'Formas de pagamento no cardápio' });
    expect(within(summary).getByText('Online no cardápio.')).toBeInTheDocument();
    expect(within(summary).getByText(/Reautorize a conta do Mercado Pago para configurar o cartão/)).toBeInTheDocument();
    expect(within(summary).getByText(/Ative “Aceitar pagamento em dinheiro”/)).toBeInTheDocument();
});

test('mostra Pix e cartão combinados com a loja quando a integração está pausada', async () => {
    jest.mocked(getMPConnectionStatus).mockResolvedValue({ state: 'unavailable', userId: null, onlineOptions: null });
    render(<MercadoPagoConnection paymentsEnabled={false} />);
    const summary = await screen.findByRole('region', { name: 'Formas de pagamento no cardápio' });
    expect(within(summary).getAllByText('Combinado com a loja.')).toHaveLength(2);
    expect(within(summary).getByText('Na entrega ou retirada.')).toBeInTheDocument();
    expect(within(summary).queryByText('Não confirmado.')).not.toBeInTheDocument();
});
