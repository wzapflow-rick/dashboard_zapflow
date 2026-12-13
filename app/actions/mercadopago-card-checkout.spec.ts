/** @jest-environment node */

import { pg } from '@/lib/postgres';
import { confirmPublicOrderPayment } from '@/lib/order-payment-confirmation';
import { createPayment, getCheckoutCardPaymentStatus } from './mercadopago';

jest.mock('@/lib/postgres', () => ({ pg: { findOne: jest.fn(), findById: jest.fn() } }));
jest.mock('@/lib/order-payment-confirmation', () => ({ confirmPublicOrderPayment: jest.fn() }));

const key = '95df2ec8-85eb-4773-8e6f-ecb6ee5d3a20';
const order = {
    id: 17, empresa_id: 8, origem: 'cardapio_publico', forma_pagamento: 'cartao',
    chave_reenvio: key, payment_id: '101', status: 'pagamento_pendente', status_pagamento: 'pendente',
};
const gateway = jest.fn();
const previousFetch = global.fetch;
const findOne = jest.mocked(pg.findOne);
const findById = jest.mocked(pg.findById);
const confirmation = jest.mocked(confirmPublicOrderPayment);

function reply(status: string) {
    gateway.mockResolvedValue({ ok: true, json: async () => ({
        id: 101, external_reference: '17', status, status_detail: 'waiting', payment_method_id: 'master',
    }) });
}

beforeEach(() => {
    jest.resetAllMocks();
    global.fetch = gateway;
    findById.mockResolvedValue(order);
    findOne.mockImplementation(async (table, options) => {
        if (table === 'pagamentos_config') return { mp_access_token: 'credencial-ficticia-loja-8' };
        const where = options?.where;
        if (where && typeof where !== 'string' && where.id === order.id &&
            where.chave_reenvio === order.chave_reenvio && where.payment_id === order.payment_id) {
            return { ...order, ...(where.empresa_id === 8 && confirmation.mock.calls.length &&
                { status: 'pendente', status_pagamento: 'aprovado' }) };
        }
        return null;
    });
});
afterEach(() => { global.fetch = previousFetch; });

test('a chave do checkout é obrigatória para consultar ou retomar a cobrança de cartão', async () => {
    await expect(getCheckoutCardPaymentStatus(17, '', 101)).resolves.toMatchObject({ success: false });
    await expect(createPayment({ pedidoId: 17, paymentMethodId: 'master' })).resolves.toMatchObject({ success: false });
    expect(findOne).not.toHaveBeenCalled();
    expect(findById).not.toHaveBeenCalled();
    expect(gateway).not.toHaveBeenCalled();
});

test('checkout legítimo consulta a tentativa pendente usando as credenciais da própria loja', async () => {
    reply('pending');
    await expect(getCheckoutCardPaymentStatus(17, key, 101)).resolves.toEqual({
        success: true, status: 'pending', statusDetail: 'waiting',
    });
    expect(findOne).toHaveBeenCalledWith('pedidos', {
        where: { id: 17, chave_reenvio: key, origem: 'cardapio_publico', payment_id: '101' },
    });
    expect(findOne).toHaveBeenCalledWith('pagamentos_config', { where: { empresa_id: 8 } });
    expect(gateway).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({
        headers: { Authorization: 'Bearer credencial-ficticia-loja-8' }, cache: 'no-store',
    }));
    expect(confirmation).not.toHaveBeenCalled();
});

test('aprovação pelo provedor só é exibida com a confirmação registrada para a mesma cobrança', async () => {
    reply('approved');
    confirmation.mockResolvedValue(true);
    await expect(getCheckoutCardPaymentStatus(17, key, 101)).resolves.toMatchObject({
        success: true, status: 'approved',
    });
    expect(confirmation).toHaveBeenCalledWith(17, 8, '101');
    expect(findOne).toHaveBeenLastCalledWith('pedidos', { where: expect.objectContaining({ empresa_id: 8 }) });
});

test('o checkout com a chave reaproveita o cartão em análise sem criar outra cobrança', async () => {
    reply('pending');
    await expect(createPayment({ pedidoId: 17, paymentMethodId: 'master', checkoutKey: key, token: 'qa' }))
        .resolves.toMatchObject({ success: true, status: 'pending', paymentId: 101 });
    expect(gateway).toHaveBeenCalledTimes(1);
    expect(gateway.mock.calls[0][1].method).toBeUndefined();
});
