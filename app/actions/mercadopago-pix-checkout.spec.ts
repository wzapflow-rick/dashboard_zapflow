/** @jest-environment node */

import { pg } from '@/lib/postgres';
import { confirmPublicOrderPayment } from '@/lib/order-payment-confirmation';
import { createPayment, getCheckoutPixStatus, resumeCheckoutPix } from './mercadopago';

jest.mock('@/lib/postgres', () => ({
    pg: { findById: jest.fn(), findOne: jest.fn(), query: jest.fn() },
}));
jest.mock('@/lib/order-payment-confirmation', () => ({ confirmPublicOrderPayment: jest.fn() }));

const key = '95df2ec8-85eb-4773-8e6f-ecb6ee5d3a20';
const input = { pedidoId: 17, checkoutKey: key, paymentMethodId: 'pix' };
const initialOrder = {
    id: 17, empresa_id: 1, valor_total: 25, status: 'pagamento_pendente', status_pagamento: 'aguardando_pix',
    origem: 'cardapio_publico', forma_pagamento: 'pix', chave_reenvio: key, payment_id: '101',
};
let order: Omit<typeof initialOrder, 'payment_id'> & { payment_id: string | null } = { ...initialOrder };
let failLinkOnce = false;
const fakeFetch = jest.fn();
const payment = (id: number, status: string, extra = {}) => ({
    id, status, status_detail: 'pending_waiting_transfer', currency_id: 'BRL', transaction_amount: 25,
    external_reference: '17', payment_method_id: 'pix',
    point_of_interaction: { transaction_data: { qr_code: `QR-DE-TESTE-${id}` } }, ...extra,
});
const ok = (body: unknown) => ({ ok: true, json: async () => body });
const originalFetch = global.fetch;
const callsToCreate = () => fakeFetch.mock.calls.filter(([, opts]) => opts.method === 'POST');

beforeEach(() => {
    jest.resetAllMocks();
    order = { ...initialOrder };
    failLinkOnce = false;
    global.fetch = fakeFetch as typeof fetch;
    (pg.findById as jest.Mock).mockImplementation(async () => ({ ...order }));
    (pg.findOne as jest.Mock).mockResolvedValue({ mp_access_token: 'token-ficticio' });
    (pg.query as jest.Mock).mockImplementation(async (sql: string, args) => {
        if (sql.includes('zapflash_expire_abandoned_checkout')) return { rows: [] };
        if (sql.includes('UPDATE pedidos SET status_pagamento = $3')) {
            if (order.payment_id !== args[3]) return { rows: [] };
            order.status_pagamento = args[2];
            return { rows: [{ id: order.id }] };
        }
        if (sql.includes('UPDATE pedidos SET status_pagamento = $4')) {
            if (order.payment_id === args[2] && order.status === 'pagamento_pendente'
                && !['aprovado', ...args.slice(3)].includes(order.status_pagamento)) {
                order.status_pagamento = args[3];
            }
            return { rows: [] };
        }
        if (failLinkOnce) {
            failLinkOnce = false;
            throw new Error('resposta perdida');
        }
        if (order.payment_id !== args[3] || order.status === 'cancelado' || order.status_pagamento === 'aprovado') {
            return { rows: [] };
        }
        order.payment_id = args[1];
        order.status_pagamento = args[2];
        return { rows: [{ id: order.id }] };
    });
    (confirmPublicOrderPayment as jest.Mock).mockImplementation(async (_id, _empresaId, expected) => {
        if (order.payment_id !== expected) return false;
        order.status_pagamento = 'aprovado';
        return true;
    });
});
afterEach(() => { global.fetch = originalFetch; });

test('status e criação exigem a chave do checkout, sem consultas externas em caso de divergência', async () => {
    expect(await getCheckoutPixStatus(17, 'outra-chave')).toEqual({ state: 'verifying' });
    expect(await createPayment({ ...input, checkoutKey: 'outra-chave' })).toMatchObject({ success: false });
    expect(fakeFetch).not.toHaveBeenCalled();
});

test('vencimento confirmado só gera outro Pix se a pessoa aceitar a nova tentativa', async () => {
    fakeFetch.mockResolvedValueOnce(ok(payment(101, 'cancelled', { status_detail: 'expired' })))
        .mockResolvedValueOnce(ok(payment(101, 'cancelled', { status_detail: 'expired' })))
        .mockResolvedValueOnce(ok(payment(101, 'cancelled', { status_detail: 'expired' })))
        .mockResolvedValueOnce(ok(payment(102, 'pending')));
    expect(await getCheckoutPixStatus(17, key)).toMatchObject({ state: 'expired', attemptId: '101' });
    expect(await createPayment(input)).toMatchObject({ pix: { state: 'expired' }, qrCode: undefined });
    expect(callsToCreate()).toHaveLength(0);
    expect(await createPayment({ ...input, replacePixId: '101' })).toMatchObject({
        pix: { state: 'waiting', attemptId: '102' }, qrCode: 'QR-DE-TESTE-102',
    });
    expect(order.payment_id).toBe('102');
    expect(order.status).toBe('pagamento_pendente');
    const [[_, opts]] = callsToCreate();
    expect(JSON.parse(opts.body)).toMatchObject({ external_reference: '17', transaction_amount: 25 });
    expect(opts.headers['X-Idempotency-Key']).toBe('zapflow-17-pix-101');
});

test('data vencida não permite reemitir enquanto o provedor ainda retorna pending', async () => {
    fakeFetch.mockResolvedValue(ok(payment(101, 'pending', { date_of_expiration: '2020-01-01T00:00:00-03:00' })));
    expect(await getCheckoutPixStatus(17, key)).toMatchObject({ state: 'awaiting_expiry', attemptId: '101' });
    expect(await createPayment({ ...input, replacePixId: '101' })).toMatchObject({
        pix: { state: 'awaiting_expiry' }, qrCode: undefined,
    });
    expect(callsToCreate()).toHaveLength(0);
    expect(pg.query).not.toHaveBeenCalled();
});

test('pagamento aprovado na checagem ganha do clique de reemitir', async () => {
    fakeFetch.mockResolvedValue(ok(payment(101, 'approved')));
    expect(await createPayment({ ...input, replacePixId: '101' })).toMatchObject({ pix: { state: 'approved' } });
    expect(confirmPublicOrderPayment).toHaveBeenCalledWith(17, 1, '101');
    expect(callsToCreate()).toHaveLength(0);
});

test('pedido realmente cancelado não pode gerar nem mostrar QR', async () => {
    order.status = 'cancelado';
    expect(await createPayment({ ...input, replacePixId: '101' })).toMatchObject({ pix: { state: 'order_cancelled' } });
    expect(await getCheckoutPixStatus(17, key)).toEqual({ state: 'order_cancelled' });
    expect(fakeFetch).not.toHaveBeenCalled();
});

test.each(['reference', 'amount', 'method', 'transport'])('resposta não verificável (%s) não libera outro Pix', async (why) => {
    if (why === 'transport') fakeFetch.mockRejectedValue(new Error('provider indisponível'));
    else fakeFetch.mockResolvedValue(ok(payment(101, 'cancelled', {
        ...(why === 'reference' ? { external_reference: '24' } : {}),
        ...(why === 'amount' ? { transaction_amount: 35 } : {}),
        ...(why === 'method' ? { payment_method_id: 'master' } : {}),
    })));
    expect(await getCheckoutPixStatus(17, key)).toEqual({ state: 'verifying' });
    expect(await createPayment({ ...input, replacePixId: '101' })).toMatchObject({ success: false });
    expect(callsToCreate()).toHaveLength(0);
    expect(pg.query).not.toHaveBeenCalled();
});

test('dois cliques concorrentes reusam a mesma chave; só um troca o ID salvo', async () => {
    fakeFetch.mockImplementation(async (url: string, opts) => opts.method === 'POST'
        ? ok(payment(102, 'pending')) : url.endsWith('/101') ? ok(payment(101, 'cancelled')) : ok(payment(102, 'pending')));
    const payments = await Promise.all([
        createPayment({ ...input, replacePixId: '101' }),
        createPayment({ ...input, replacePixId: '101' }),
    ]);
    expect(payments.map(p => p.pix)).toEqual([
        expect.objectContaining({ attemptId: '102', state: 'waiting' }),
        expect.objectContaining({ attemptId: '102', state: 'waiting' }),
    ]);
    expect(new Set(callsToCreate().map(([, opts]) => opts.headers['X-Idempotency-Key']))).toEqual(new Set(['zapflow-17-pix-101']));
    expect(order.payment_id).toBe('102');
});

test('pedido sem Pix salvo pode repetir POST com a mesma chave após falha de gravação', async () => {
    order.payment_id = null;
    fakeFetch.mockResolvedValue(ok(payment(102, 'pending')));
    failLinkOnce = true;
    expect(await createPayment(input)).toMatchObject({ success: false });
    expect(await createPayment(input)).toMatchObject({ success: true, pix: { attemptId: '102' } });
    const keys = callsToCreate().map(([, opts]) => opts.headers['X-Idempotency-Key']);
    expect(keys).toEqual(['zapflow-17-pix-initial', 'zapflow-17-pix-initial']);
});

describe('retomada do checkout sem criar cobrança', () => {
    const saved = () => ({ ...order, scheduled_for: '2026-12-04T12:00:00' });

    test('restaura apenas dados operacionais e o QR vigente consultando o provedor por GET', async () => {
        (pg.query as jest.Mock).mockResolvedValueOnce({
            rows: [{ ...saved(), cliente_nome: 'NÃO EXIBIR', telefone_cliente: 'NÃO EXIBIR' }],
        });
        fakeFetch.mockResolvedValueOnce(ok(payment(101, 'pending')));
        await expect(resumeCheckoutPix(1, key)).resolves.toEqual({
            state: 'restored', orderId: 17, total: 25, scheduledFor: '2026-12-04T12:00:00',
            pix: expect.objectContaining({ state: 'waiting', attemptId: '101' }),
            qr: { code: 'QR-DE-TESTE-101', base64: undefined },
        });
        expect(pg.query).toHaveBeenCalledTimes(1);
        expect(pg.query).toHaveBeenCalledWith(expect.stringContaining('empresa_id = $1 AND chave_reenvio = $2'), [1, key]);
        expect(fakeFetch).toHaveBeenCalledTimes(1);
        expect(callsToCreate()).toHaveLength(0);
    });

    test('pedido salvo antes de ter um Pix volta para geração explícita', async () => {
        order.payment_id = null;
        (pg.query as jest.Mock).mockResolvedValueOnce({ rows: [saved()] });
        expect(await resumeCheckoutPix(1, key)).toMatchObject({ state: 'restored', orderId: 17, pix: { state: 'not_started' } });
        expect(fakeFetch).not.toHaveBeenCalled();
    });

    test.each([
        ['aprovado', 'pendente', 'approved'],
        ['aguardando_pix', 'cancelado', 'order_cancelled'],
    ])('recupera o desfecho local sem cobrar nem buscar QR (%s/%s)', async (finance, flow, state) => {
        order.status_pagamento = finance;
        order.status = flow;
        (pg.query as jest.Mock).mockResolvedValueOnce({ rows: [saved()] });
        expect(await resumeCheckoutPix(1, key)).toMatchObject({ state: 'restored', pix: { state } });
        expect(fakeFetch).not.toHaveBeenCalled();
    });

    test('expirado continua sem QR e não é reemitido só por recarregar', async () => {
        (pg.query as jest.Mock).mockResolvedValueOnce({ rows: [saved()] });
        fakeFetch.mockResolvedValueOnce(ok(payment(101, 'cancelled', { status_detail: 'expired' })));
        const result = await resumeCheckoutPix(1, key);
        expect(result).toMatchObject({ state: 'restored', pix: { state: 'expired', attemptId: '101' } });
        expect(result).not.toHaveProperty('qr');
        expect(callsToCreate()).toHaveLength(0);
    });

    test('chave inválida ou da loja errada não retorna pedido nem consulta provedor', async () => {
        await expect(resumeCheckoutPix(1, 'chave-inválida')).resolves.toEqual({ state: 'missing' });
        expect(pg.query).not.toHaveBeenCalled();
        (pg.query as jest.Mock).mockResolvedValueOnce({ rows: [] });
        await expect(resumeCheckoutPix(2, key)).resolves.toEqual({ state: 'missing' });
        expect(pg.query).toHaveBeenCalledWith(expect.any(String), [2, key]);
        expect(fakeFetch).not.toHaveBeenCalled();
    });

    test('indisponibilidade do banco não é confundida com pedido inexistente', async () => {
        (pg.query as jest.Mock).mockRejectedValueOnce(new Error('offline'));
        await expect(resumeCheckoutPix(1, key)).resolves.toEqual({ state: 'unavailable' });
        expect(fakeFetch).not.toHaveBeenCalled();
    });
});
