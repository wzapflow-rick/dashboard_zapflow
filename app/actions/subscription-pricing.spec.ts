import { changePlan, createSubscription, generatePixPayment } from './subscription';
import { generateCheckoutLink, generatePixPayment as generateBillingPix } from './billing';
import { getAssinaturaByEmpresaId, updateAssinaturaByEmpresaId } from '@/lib/assinaturas';
import { pg } from '@/lib/postgres';

jest.mock('./auth', () => ({ getMe: jest.fn(async () => ({ empresaId: 1 })) }));
jest.mock('@/lib/session-server', () => ({ getMe: jest.fn(async () => ({ empresaId: 1 })) }));
jest.mock('@/lib/postgres', () => ({ pg: { findById: jest.fn(), update: jest.fn() } }));
jest.mock('@/lib/billing-admin', () => ({ unblockCompany: jest.fn(async () => ({ success: true })) }));
jest.mock('@/lib/mercadopago-token', () => ({ getPlatformMpAccessToken: () => 'unit-test-token' }));
jest.mock('@/lib/assinaturas', () => ({
    getAssinaturaByEmpresaId: jest.fn(),
    updateAssinaturaByEmpresaId: jest.fn(async () => ({})),
    createAssinatura: jest.fn(async () => ({})),
}));

const load = getAssinaturaByEmpresaId as jest.Mock;
const fetchMock = global.fetch as jest.Mock;
const trial = { empresa_id: 1, plano: 'start', valor: 0, mp_subscription_id: 'trial_1_test', cartao_bandeira: 'TRIA' };
const providerPayload = () => JSON.parse(fetchMock.mock.calls[0][1].body);

beforeEach(() => {
    jest.clearAllMocks();
    load.mockResolvedValue(trial);
    (pg.findById as jest.Mock).mockResolvedValue({ id: 1, email: 'lojista@example.invalid', planos: 'parceria' });
    (pg.update as jest.Mock).mockResolvedValue({});
    fetchMock.mockResolvedValue({ json: async () => ({
        id: 'mp-test-created', status: 'pending', init_point: 'https://checkout.example.invalid/',
        point_of_interaction: { transaction_data: { qr_code: 'QA-PIX' } },
    }), ok: true });
});

test('Start em teste cria recorrência de R$ 29,90, sem atualizar o ID local do trial no provedor', async () => {
    expect(await changePlan('start')).toMatchObject({ success: true, initPoint: 'https://checkout.example.invalid/' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]).toEqual(['https://api.mercadopago.com/preapproval', expect.objectContaining({ method: 'POST' })]);
    expect(providerPayload()).toMatchObject({
        auto_recurring: { transaction_amount: 29.9, frequency: 1, frequency_type: 'months' },
        external_reference: 'empresa_1_start',
    });
    expect(updateAssinaturaByEmpresaId).not.toHaveBeenCalled();
});

test('cartão autorizado salva valor promocional como preço contratado', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ id: 'mp-approved-qa', status: 'authorized' }) });
    expect(await createSubscription('start')).toMatchObject({ success: true });
    expect(updateAssinaturaByEmpresaId).toHaveBeenCalledWith(1, expect.objectContaining({
        plano: 'start', valor: 29.9, status: 'authorized',
    }));
});

test('Pix da tela de assinatura usa os mesmos R$ 29,90', async () => {
    expect(await generatePixPayment('start')).toMatchObject({ success: true, valor: 29.9 });
    expect(providerPayload()).toMatchObject({ transaction_amount: 29.9, payment_method_id: 'pix' });
    expect(providerPayload().external_reference).toMatch(/^sub_1_start_/);
    expect(updateAssinaturaByEmpresaId).not.toHaveBeenCalled();
});

test.each([
    ['banner', () => generateCheckoutLink(1)],
    ['checkout Pix alternativo', () => generateBillingPix(1, 'start')],
] as const)('%s usa R$ 29,90 e registra Start, não Parceria', async (_case, pay) => {
    load.mockResolvedValue({ ...trial, plano: 'pcr' });
    expect(await pay()).toMatchObject({ success: true, valor: 29.9 });
    const body = providerPayload();
    expect(body.items[0].unit_price).toBe(29.9);
    expect(JSON.parse(body.external_reference)).toMatchObject({ plano: 'start', valorPersonalizado: 29.9 });
});

test('Start regular continua a R$ 79,90', async () => {
    load.mockResolvedValue(null);
    (pg.findById as jest.Mock).mockResolvedValue({ id: 1, planos: 'iniciante' });
    await createSubscription('start');
    expect(providerPayload().auto_recurring.transaction_amount).toBe(79.9);
});

test('assinatura Start promocional paga por Pix mantém o valor na renovação manual', async () => {
    load.mockResolvedValue({ ...trial, valor: '29.90', mp_subscription_id: '12345678' });
    await generatePixPayment('start');
    expect(providerPayload().transaction_amount).toBe(29.9);
});

test('a promoção não é reaproveitada para pagar Pro', async () => {
    await generatePixPayment('pro');
    expect(providerPayload().transaction_amount).toBe(149.9);
});

test('trocar assinatura Start ativa para Pro conserva a atualização da recorrência existente', async () => {
    load.mockResolvedValue({ ...trial, valor: 29.9, cartao_bandeira: 'visa', mp_subscription_id: 'subscription-qa' });
    await changePlan('pro');
    expect(fetchMock.mock.calls[0][0]).toContain('/preapproval/subscription-qa');
    expect(fetchMock.mock.calls[0][1].method).toBe('PUT');
    expect(providerPayload().auto_recurring.transaction_amount).toBe(149.9);
});

test('valor customizado de uma assinatura do mesmo plano continua sendo respeitado', async () => {
    load.mockResolvedValue({ ...trial, plano: 'elite', mp_subscription_id: 'mp-qa', valor: '219.90', cartao_bandeira: 'visa' });
    await generatePixPayment('elite');
    expect(providerPayload().transaction_amount).toBe(219.9);
});

test('falha ao consultar o registro não cria cobrança com valor padrão', async () => {
    load.mockRejectedValue(new Error('Não foi possível confirmar o preço da assinatura.'));
    expect(await generatePixPayment('start')).toMatchObject({ success: false });
    expect(fetchMock).not.toHaveBeenCalled();
});

test('conta Parceria sem registro verificável não recebe cobrança de R$ 79,90', async () => {
    load.mockResolvedValue(null);
    expect(await createSubscription('start')).toMatchObject({ success: false });
    expect(await generateCheckoutLink(1)).toMatchObject({ success: false });
    expect(fetchMock).not.toHaveBeenCalled();
});
