import { updatePaymentCard } from './subscription';
import { getMe } from './auth';
import { getAssinaturaByEmpresaId } from '@/lib/assinaturas';
import { pg } from '@/lib/postgres';

jest.mock('./auth', () => ({ getMe: jest.fn() }));
jest.mock('@/lib/postgres', () => ({ pg: { query: jest.fn() } }));
jest.mock('@/lib/assinaturas', () => ({ getAssinaturaByEmpresaId: jest.fn() }));
jest.mock('@/lib/billing-admin', () => ({ unblockCompany: jest.fn() }));
jest.mock('@/lib/mercadopago-token', () => ({ getPlatformMpAccessToken: () => 'unit-test-platform' }));

const token = 'synthetic_card_token_1234567890';
const subscription = { id: 4, empresa_id: 1, plano: 'elite', status: 'authorized', valor: 249.9, mp_subscription_id: 'mp-preapproval-qa' };
const fetchMock = jest.mocked(global.fetch);
const loggedError = jest.spyOn(console, 'error').mockImplementation(() => {});

beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(getMe).mockResolvedValue({ role: 'admin', empresaId: 1 } as Awaited<ReturnType<typeof getMe>>);
    jest.mocked(getAssinaturaByEmpresaId).mockResolvedValue(subscription);
    jest.mocked(pg.query).mockResolvedValue({ rows: [{ id: 4 }], rowCount: 1 } as Awaited<ReturnType<typeof pg.query>>);
});

afterAll(() => loggedError.mockRestore());

test('troca apenas o token da recorrência existente e atualiza os metadados da própria assinatura', async () => {
    fetchMock.mockResolvedValueOnce({
        ok: true, json: async () => ({ payment_method_id: 'visa', last_four_digits: '0042' }),
    } as Response);
    expect(await updatePaymentCard(token)).toEqual({ success: true });
    expect(getAssinaturaByEmpresaId).toHaveBeenCalledWith(1, { failOnError: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('https://api.mercadopago.com/preapproval/mp-preapproval-qa',
        expect.objectContaining({ method: 'PUT', body: JSON.stringify({ card_token_id: token }) }));
    expect(pg.query).toHaveBeenCalledWith(expect.stringContaining('WHERE id = $3 AND empresa_id = $4 AND mp_subscription_id = $5'),
        ['0042', 'visa', 4, 1, 'mp-preapproval-qa']);
});

test.each([
    ['PIX', '12345678', 'authorized'],
    ['teste', 'trial_1_qa', 'authorized'],
    ['Pix legado', 'pix_123', 'authorized'],
    ['cancelada', 'preapproval-qa', 'cancelled'],
    ['pendente', 'preapproval-qa', 'pending'],
])('não aceita trocar cartão de assinatura %s', async (_case, mp_subscription_id, status) => {
    jest.mocked(getAssinaturaByEmpresaId).mockResolvedValueOnce({ ...subscription, mp_subscription_id, status });
    expect(await updatePaymentCard(token)).toMatchObject({ success: false });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(pg.query).not.toHaveBeenCalled();
});

test('nega operador sem perfil administrador e não encaminha número em vez de token', async () => {
    jest.mocked(getMe).mockResolvedValueOnce({ role: 'atendente', empresaId: 1 } as Awaited<ReturnType<typeof getMe>>);
    expect(await updatePaymentCard(token)).toMatchObject({ success: false });
    expect(await updatePaymentCard('1111111111111111')).toMatchObject({ success: false });
    expect(getAssinaturaByEmpresaId).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
});

test('recusa do provedor não atualiza o banco e não despeja a resposta no log', async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 400, json: async () => ({ token }) } as Response);
    expect(await updatePaymentCard(token)).toMatchObject({ success: false });
    expect(loggedError).toHaveBeenCalledWith(expect.any(String), 400);
    expect(JSON.stringify(loggedError.mock.calls)).not.toContain(token);
    expect(pg.query).not.toHaveBeenCalled();
});

test('confirma troca e avisa quando a assinatura não pôde ser sincronizada', async () => {
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({}) } as Response);
    jest.mocked(pg.query).mockResolvedValueOnce({ rows: [], rowCount: 0 } as Awaited<ReturnType<typeof pg.query>>);
    expect(await updatePaymentCard(token)).toMatchObject({ success: true, warning: expect.stringContaining('painel') });
    expect(pg.query).toHaveBeenCalledWith(expect.any(String), [null, null, 4, 1, 'mp-preapproval-qa']);
    expect(fetchMock).toHaveBeenCalledTimes(1);
});
