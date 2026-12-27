import { pg } from '@/lib/postgres';
import { sendOwnerNewOrderMessage } from '@/lib/whatsapp';
import { confirmPublicOrderPayment } from '@/lib/order-payment-confirmation';
import { createPublicOrder, hasPixPaymentConfirmation, updateOrderStatusPublic } from './public-orders';
import { updateOrderStatus } from './orders';
import { PIX_AWAITING_PROVIDER, PIX_AWAITING_PROVIDER_MESSAGE } from '@/lib/integrated-pix';

import { PIX_NOT_SUBMITTED } from '@/lib/pix-reservation-state';

jest.unmock('@/lib/validations');
jest.mock('@/lib/session-server', () => ({
    getMe: jest.fn(async () => ({ empresaId: 1 })),
    requireRole: jest.fn(async () => ({ empresaId: 1 })),
}));
jest.mock('@/lib/postgres', () => ({
    pg: { findById: jest.fn(), findOne: jest.fn(), listAll: jest.fn(), getClient: jest.fn(), query: jest.fn(), update: jest.fn(), create: jest.fn() },
}));
jest.mock('@/lib/push', () => ({ notifyNewOrder: jest.fn(async () => {}) }));
jest.mock('@/lib/whatsapp', () => ({
    sendOrderStatusMessage: jest.fn(async () => {}),
    sendOrderCreatedMessage: jest.fn(async () => {}),
    sendOwnerNewOrderMessage: jest.fn(async () => {}),
}));
jest.mock('./public-order-pricing', () => ({
    calculatePublicOrderPricing: jest.fn(async () => ({
        itens: [{ id: 7, nome: 'Item de teste', preco: 25, quantidade: 1 }],
        subtotal: 25,
        discount: 0,
        pointsUsed: 0,
        pointsDiscount: 0,
        pointsEarned: 0,
    })),
    calculatePublicDeliveryFee: jest.fn(async () => ({ taxa: 0, fallback: false })),
}));
jest.mock('./insumos', () => ({}));
jest.mock('./complements', () => ({}));
jest.mock('./itens-base', () => ({}));
jest.mock('./drivers', () => ({ finishDelivery: jest.fn(async () => {}) }));
jest.mock('./loyalty', () => ({ addPointsForOrder: jest.fn(async () => {}) }));

const find = pg.findById as jest.Mock;
const query = pg.query as jest.Mock;
const update = pg.update as jest.Mock;
const create = pg.create as jest.Mock;
const publicPix = { id: 7, empresa_id: 1, origem: 'cardapio_publico', forma_pagamento: 'pix' };
const publicOrder = {
    empresaId: 1,
    clienteTelefone: '11900000000',
    clienteNome: 'Cliente de teste',
    tipoEntrega: 'retirada' as const,
    itens: [{ id: 7, nome: 'Item de teste', preco: 25, quantidade: 1 }],
    subtotal: 25,
    desconto: 0,
    total: 25,
    pontosGanhos: 0,
    formaPagamento: 'pix' as const,
};

beforeEach(() => {
    jest.resetAllMocks();
    const session = jest.requireMock('@/lib/session-server');
    session.getMe.mockResolvedValue({ empresaId: 1 });
    session.requireRole.mockResolvedValue({ empresaId: 1 });
    const messaging = jest.requireMock('@/lib/whatsapp');
    Object.values(messaging).forEach(fn => (fn as jest.Mock).mockResolvedValue(undefined));
    const pricing = jest.requireMock('./public-order-pricing');
    pricing.calculatePublicOrderPricing.mockResolvedValue({
        itens: publicOrder.itens, subtotal: 25, discount: 0, pointsUsed: 0, pointsDiscount: 0, pointsEarned: 0,
    });
    pricing.calculatePublicDeliveryFee.mockResolvedValue({ taxa: 0, fallback: false });
    find.mockImplementation(async (table: string) => table === 'empresas' ? { id: 1, pagamento_integrado: true } : null);
    (pg.findOne as jest.Mock).mockImplementation(async (table: string) =>
        table === 'pagamentos_config' ? { mp_access_token: 'token-ficticio-qa' } : null);
    (pg.listAll as jest.Mock).mockResolvedValue([]);
    query.mockResolvedValue({ rows: [] });
    update.mockResolvedValue({ id: 7 });
    create.mockResolvedValue({ id: 7 });
});

test('marca o Pix integrado antes de o provedor criar a cobrança', async () => {
    await createPublicOrder({ ...publicOrder, pagamentoIntegrado: true });
    expect(create).toHaveBeenCalledWith('pedidos', expect.objectContaining({
        status: 'pagamento_pendente', status_pagamento: PIX_NOT_SUBMITTED,
    }));
});

test('não cria pedido Pix quando o cardápio aberto não corresponde à configuração atual', async () => {
    await expect(createPublicOrder({ ...publicOrder, pagamentoIntegrado: false })).rejects.toThrow(/Atualize o cardápio/);
    expect(create).not.toHaveBeenCalled();
});

test.each(['dinheiro', 'pix'] as const)('mantém o fluxo sem pagamento integrado em %s', async (formaPagamento) => {
    find.mockResolvedValue({ id: 1, pagamento_integrado: false });
    await createPublicOrder({ ...publicOrder, formaPagamento, pagamentoIntegrado: false });
    const [, saved] = create.mock.calls[0];
    expect(saved).toMatchObject({ status: 'pendente', forma_pagamento: formaPagamento });
    expect(saved).not.toHaveProperty('status_pagamento');
});

test('dinheiro na retirada entra como novo pedido mesmo com Pix integrado ativo', async () => {
    await createPublicOrder({ ...publicOrder, formaPagamento: 'dinheiro', pagamentoIntegrado: true });
    expect(create).toHaveBeenCalledWith('pedidos', expect.objectContaining({
        status: 'pendente', forma_pagamento: 'dinheiro',
    }));
});

test.each([
    { status: 'pagamento_pendente', status_pagamento: 'pendente' },
    { status: 'pendente', status_pagamento: PIX_AWAITING_PROVIDER },
    { status: 'pendente', status_pagamento: 'pendente', payment_id: 'qa' },
    { status: 'pagamento_pendente', status_pagamento: 'rejeitado', payment_id: 'qa' },
])('Kanban e ação pública não liberam Pix não confirmado: %j', async (estado) => {
    find.mockResolvedValue({ ...publicPix, ...estado });
    await expect(updateOrderStatus(7, 'preparando')).rejects.toThrow(PIX_AWAITING_PROVIDER_MESSAGE);
    await expect(updateOrderStatusPublic(7, 'pendente')).rejects.toThrow(PIX_AWAITING_PROVIDER_MESSAGE);
    expect(update).not.toHaveBeenCalled();
});

test('permite cancelar um Pix que não foi enviado', async () => {
    const pending = { ...publicPix, status: 'pagamento_pendente', status_pagamento: PIX_NOT_SUBMITTED };
    find.mockResolvedValue(pending);
    const txQuery = jest.fn(async (sql: string) => ({
        rows: sql.startsWith('SELECT') ? [pending] : sql.startsWith('UPDATE') ? [{ ...pending, status: 'cancelado' }] : [],
    }));
    (pg.getClient as jest.Mock).mockResolvedValue({ query: txQuery, release: jest.fn() });
    await expect(updateOrderStatus(7, 'cancelado')).resolves.toMatchObject({ status: 'cancelado' });
    expect(txQuery).toHaveBeenCalledWith(expect.stringContaining("status = 'cancelado'"), [7, 1, null]);
    expect(txQuery).toHaveBeenCalledWith('COMMIT');
});

test('retirada em dinheiro continua avançando com status financeiro pendente', async () => {
    find.mockResolvedValue({ ...publicPix, tipo_entrega: 'retirada', forma_pagamento: 'dinheiro', status: 'pendente', status_pagamento: 'pendente' });
    query.mockResolvedValue({ rows: [{ ...publicPix, status: 'preparando' }] });
    await updateOrderStatus(7, 'preparando');
    expect(query).toHaveBeenCalledWith(expect.stringContaining('UPDATE pedidos SET status'), [7, 1, 'preparando', 'pendente', expect.any(String)]);
});

test('o cliente não recebe confirmação pelo status do Kanban; depois da aprovação a cozinha pode avançar', async () => {
    let current = { ...publicPix, status: 'pendente', status_pagamento: PIX_AWAITING_PROVIDER };
    find.mockImplementation(async (table: string) => table === 'pedidos' ? current : { id: 1 });
    query.mockImplementation(async (sql: string) => {
        if (sql.includes("SET status_pagamento = 'aprovado'")) {
            if (current.status_pagamento === 'aprovado') return { rows: [] };
            current = { ...current, status_pagamento: 'aprovado' };
        }
        return { rows: [current] };
    });
    expect(await hasPixPaymentConfirmation(7, '95df2ec8-85eb-4773-8e6f-ecb6ee5d3a20')).toBe(false);
    expect(await confirmPublicOrderPayment(7, 1)).toBe(true);
    expect(await confirmPublicOrderPayment(7, 1)).toBe(false);
    expect(await hasPixPaymentConfirmation(7, '95df2ec8-85eb-4773-8e6f-ecb6ee5d3a20')).toBe(true);
    await updateOrderStatus(7, 'preparando');
    expect(query).toHaveBeenCalledWith(expect.stringContaining('UPDATE pedidos SET status'), [7, 1, 'preparando', 'pendente', expect.any(String)]);
});

test.each(['pix', 'cartao'] as const)('pagamento integrado %s confirma e avisa uma única vez com dados do agendamento', async (forma_pagamento) => {
    find.mockResolvedValue({ id: 1, notificar_pedido_whatsapp: true, telefone_loja: '11911111111' });
    const saved = { ...publicPix, forma_pagamento, status: 'agendado', status_pagamento: 'aprovado', horario_agendado: '2026-12-28 09:00:00',
        cliente_nome: 'Cliente QA', telefone_cliente: '11900000000', tipo_entrega: 'delivery', endereco_entrega: 'Rua QA, 10',
        itens: JSON.stringify([{ nome: 'Combo', quantidade: 2, preco: 25 }]), valor_total: 50, observacoes: 'Sem cebola' };
    query.mockResolvedValueOnce({ rows: [saved] }).mockResolvedValueOnce({ rows: [] });
    expect(await confirmPublicOrderPayment(7, 1, '001')).toBe(true);
    expect(await confirmPublicOrderPayment(7, 1, '001')).toBe(false);
    expect(sendOwnerNewOrderMessage).toHaveBeenCalledTimes(1);
    expect(sendOwnerNewOrderMessage).toHaveBeenCalledWith(expect.objectContaining({
        ownerPhone: '11911111111', orderId: 7, agendadoPara: saved.horario_agendado,
        pagamentoConfirmado: true, isDelivery: true, endereco: 'Rua QA, 10', total: 50,
        pagamento: forma_pagamento === 'pix' ? 'PIX' : 'Cartão', observacoes: 'Sem cebola',
        itens: [{ nome: 'Combo', quantidade: 2, preco: 25 }],
    }));
});

test('confirmação tardia de agendamento cancelado não envia aviso ao lojista', async () => {
    query.mockResolvedValue({ rows: [{ ...publicPix, status: 'cancelado', horario_agendado: '2026-12-28 09:00:00' }] });
    expect(await confirmPublicOrderPayment(7, 1)).toBe(true);
    expect(sendOwnerNewOrderMessage).not.toHaveBeenCalled();
});
