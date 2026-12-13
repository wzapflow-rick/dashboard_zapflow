import type { NextRequest } from 'next/server';
import { checkoutPixAttemptTag } from '@/lib/pix-attempt-recovery';
import { PIX_CREATION_PENDING } from '@/lib/pix-reservation-state';
import { POST } from './route';
import { createAssinatura, updateAssinaturaById } from '@/lib/assinaturas';
import { unblockCompany } from '@/lib/billing-admin';
import { pg } from '@/lib/postgres';
import { releaseVerifiedPixReservation } from '@/lib/pix-reservation';
import { confirmPublicOrderPayment } from '@/lib/order-payment-confirmation';

jest.mock('next/server', () => ({
    NextResponse: { json: (body: unknown, options?: { status?: number }) => ({
        status: options?.status ?? 200, clone: () => ({ json: async () => body }),
    }) },
}));
jest.mock('@/lib/postgres', () => ({ pg: { findOne: jest.fn(), findById: jest.fn(), query: jest.fn(), update: jest.fn(async () => ({})) } }));
jest.mock('@/lib/mercadopago-token', () => ({ getPlatformMpAccessToken: () => 'qa', fetchPlatformPayment: jest.fn(async () => null) }));
jest.mock('@/lib/pix-reservation', () => ({ releaseVerifiedPixReservation: jest.fn(async () => {}) }));
jest.mock('@/lib/order-payment-confirmation', () => ({ confirmPublicOrderPayment: jest.fn(async () => true) }));
jest.mock('@/lib/assinaturas', () => ({
    getAssinaturaByMpSubscriptionId: jest.fn(async () => null),
    getAssinaturaByEmpresaId: jest.fn(async () => ({
        id: 2, empresa_id: 1, plano: 'start', valor: 0, mp_subscription_id: 'trial_1_qa',
    })),
    createAssinatura: jest.fn(), updateAssinaturaById: jest.fn(),
}));
jest.mock('@/lib/discord', () => ({ notifyPayment: jest.fn() }));
jest.mock('@/lib/billing-admin', () => ({ unblockCompany: jest.fn(async () => ({ success: true })) }));
jest.mock('@/lib/mercadopago-signature', () => ({ validateMercadoPagoSignature: () => ({ valid: true }) }));
jest.mock('@/lib/webhook-logger', () => ({ logWebhook: jest.fn(async () => {}) }));

const notify = () => POST({
    headers: new Headers(),
    url: 'http://localhost/api/webhooks/mercadopago',
    text: async () => JSON.stringify({ type: 'subscription_preapproval', data: { id: 'payment-auth-qa' } }),
} as unknown as NextRequest);

function reply(status: string) {
    (global.fetch as jest.Mock).mockResolvedValue({
        ok: true,
        json: async () => ({
            id: 'payment-auth-qa', external_reference: 'empresa_1_start', status,
            auto_recurring: { transaction_amount: 29.9 },
        }),
    });
}

beforeEach(() => { jest.clearAllMocks(); });

test('um aviso de assinatura pendente não interrompe o teste grátis', async () => {
    reply('pending');
    await notify();
    expect(createAssinatura).not.toHaveBeenCalled();
    expect(updateAssinaturaById).not.toHaveBeenCalled();
    expect(unblockCompany).not.toHaveBeenCalled();
});

test('a autorização converte o registro de teste para Start de R$ 29,90', async () => {
    reply('authorized');
    await notify();
    expect(updateAssinaturaById).toHaveBeenCalledWith(2, expect.objectContaining({
        plano: 'start', valor: 29.9, status: 'authorized', mp_subscription_id: 'payment-auth-qa',
    }));
    expect(unblockCompany).toHaveBeenCalledWith(1, 'start');
    expect(createAssinatura).not.toHaveBeenCalled();
});

describe('webhook para uma tentativa Pix do checkout', () => {
    const order = {
        id: 17, empresa_id: 1, payment_id: '102', origem: 'cardapio_publico',
        forma_pagamento: 'pix', valor_total: '25.00', status: 'pagamento_pendente',
    };

    beforeEach(() => {
        (pg.findById as jest.Mock).mockResolvedValue(order);
        (pg.findOne as jest.Mock).mockImplementation(async (table: string) =>
            table === 'pedidos' ? order : { mp_access_token: 'qa' },
        );
    });

    async function pixEvent(id: number, status: string, extra: Record<string, unknown> = {}, hint = '') {
        (global.fetch as jest.Mock).mockResolvedValue({
            ok: true,
            json: async () => ({
                id, external_reference: '17', status, payment_method_id: 'pix',
                transaction_amount: 25, currency_id: 'BRL', ...extra,
            }),
        });
        const result = await POST({
            headers: new Headers(), url: 'http://localhost/api/webhooks/mercadopago' + hint,
            text: async () => JSON.stringify({ type: 'payment', data: { id } }),
        } as unknown as NextRequest);
        return result.clone().json();
    }

    test('cancelamento ou vencimento da cobrança não cancela o pedido', async () => {
        await expect(pixEvent(102, 'cancelled', { status_detail: 'expired' }))
            .resolves.toMatchObject({ processed: 'pix_attempt_closed' });
        expect(releaseVerifiedPixReservation).toHaveBeenCalledWith(order, '102');
        expect(pg.update).not.toHaveBeenCalled();
        expect(confirmPublicOrderPayment).not.toHaveBeenCalled();
    });

    test('uma notificação atrasada da tentativa anterior não aprova nem cancela o pedido', async () => {
        await expect(pixEvent(101, 'approved')).resolves.toMatchObject({ ignored: 'not_current_checkout_pix' });
        await expect(pixEvent(101, 'cancelled')).resolves.toMatchObject({ ignored: 'not_current_checkout_pix' });
        expect(releaseVerifiedPixReservation).not.toHaveBeenCalled();
        expect(pg.update).not.toHaveBeenCalled();
        expect(confirmPublicOrderPayment).not.toHaveBeenCalled();
    });

    test('evento pendente ou terminal com valor divergente não libera a reserva', async () => {
        await pixEvent(102, 'pending', { date_of_expiration: '2025-01-01T00:00:00-03:00' });
        await expect(pixEvent(102, 'cancelled', { transaction_amount: 24 }))
            .resolves.toMatchObject({ ignored: 'not_current_checkout_pix' });
        expect(releaseVerifiedPixReservation).not.toHaveBeenCalled();
    });

    test('webhook recupera ID não salvo com a credencial da loja e marcador do envio', async () => {
        const submitted = { ...order, valor_total: 25, payment_id: null, status_pagamento: PIX_CREATION_PENDING,
            chave_reenvio: '95df2ec8-85eb-4773-8e6f-ecb6ee5d3a20' };
        (pg.findOne as jest.Mock).mockImplementation(async (table: string) =>
            table === 'pedidos' ? null : { mp_access_token: 'token-da-loja-teste' },
        );
        (pg.findById as jest.Mock).mockResolvedValue(submitted);
        await expect(pixEvent(103, 'approved', { metadata: { zapflash_pix_attempt: 'errado' } }, '?zf_order=17'))
            .resolves.toMatchObject({ ignored: 'not_current_checkout_pix' });
        expect(pg.query).not.toHaveBeenCalled();
        expect(confirmPublicOrderPayment).not.toHaveBeenCalled();
        (pg.query as jest.Mock).mockImplementationOnce(async () => {
            (pg.findById as jest.Mock).mockResolvedValue({ ...submitted, payment_id: '103' });
            return { rows: [{ id: 17 }] };
        });
        const extra = { metadata: { zapflash_pix_attempt: checkoutPixAttemptTag(submitted) } };
        await expect(pixEvent(103, 'approved', extra, '?zf_order=17')).resolves.toMatchObject({ processed: 'order_approved' });
        expect(global.fetch).toHaveBeenLastCalledWith('https://api.mercadopago.com/v1/payments/103',
            { headers: { Authorization: 'Bearer token-da-loja-teste' } });
        expect(confirmPublicOrderPayment).toHaveBeenCalledWith(17, 1, '103');
    });

    test('aprova somente a tentativa atual com valor esperado', async () => {
        await expect(pixEvent(102, 'approved', { transaction_amount: 24 }))
            .resolves.toMatchObject({ ignored: 'not_current_checkout_pix' });
        expect(confirmPublicOrderPayment).not.toHaveBeenCalled();
        await expect(pixEvent(102, 'approved')).resolves.toMatchObject({ processed: 'order_approved' });
        expect(confirmPublicOrderPayment).toHaveBeenCalledWith(17, 1, '102');
    });

    test('cartão com cobrança vinculada confirma pela loja e pela tentativa registrada', async () => {
        const card = { ...order, forma_pagamento: 'cartao' };
        (pg.findById as jest.Mock).mockResolvedValue(card);
        (pg.findOne as jest.Mock).mockImplementation(async table => table === 'pedidos' ? card : {});
        await expect(pixEvent(102, 'approved', { payment_method_id: 'visa' }))
            .resolves.toMatchObject({ processed: 'order_approved' });
        expect(confirmPublicOrderPayment).toHaveBeenCalledWith(17, 1, '102');
    });

    test('o cancelamento de cartão usa loja e cobrança no UPDATE e preserva uma aprovação já gravada', async () => {
        const card = { ...order, forma_pagamento: 'cartao', status_pagamento: 'aprovado' };
        (pg.findById as jest.Mock).mockResolvedValue(card);
        (pg.findOne as jest.Mock).mockImplementation(async table => table === 'pedidos' ? card : {});
        (pg.query as jest.Mock).mockResolvedValue({ rows: [] });
        await expect(pixEvent(102, 'cancelled', { payment_method_id: 'visa' }))
            .resolves.toMatchObject({ ignored: 'order_payment_unchanged' });
        expect(pg.query).toHaveBeenCalledWith(
            expect.stringMatching(/empresa_id = \$2 AND payment_id::text = \$3[\s\S]*IS DISTINCT FROM 'aprovado'/),
            [17, 1, '102'],
        );
    });

    test('sem vínculo registrado o aviso não altera o estado financeiro', async () => {
        (pg.findOne as jest.Mock).mockResolvedValue(null);
        (pg.findById as jest.Mock).mockResolvedValue({ ...order, payment_id: null, forma_pagamento: 'cartao' });
        await expect(pixEvent(102, 'approved', { payment_method_id: 'visa' }))
            .resolves.toMatchObject({ ignored: 'order_payment_not_linked' });
        expect(confirmPublicOrderPayment).not.toHaveBeenCalled();
        expect(pg.query).not.toHaveBeenCalled();
    });
});
