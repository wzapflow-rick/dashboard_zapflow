import { completeSignup, createCheckoutSession, createPixCheckoutSession, getPendingSignup } from './signup';
import { pg } from '@/lib/postgres';
import db from '@/lib/db';
import { encrypt } from '@/lib/session';
import { setupEvolutionInstance } from '@/lib/evolution';
import { sendWelcomeMessage } from '@/lib/whatsapp';
import { signupCardReference } from '@/lib/signup-card-reference';

jest.mock('@/lib/postgres', () => ({ pg: { list: jest.fn(), create: jest.fn(), update: jest.fn() } }));
jest.mock('@/lib/db', () => ({ __esModule: true, default: { query: jest.fn() } }));
jest.mock('next/headers', () => ({ cookies: jest.fn(async () => ({ set: jest.fn() })) }));
jest.mock('@/lib/whatsapp', () => ({ sendWelcomeMessage: jest.fn(async () => true) }));
jest.mock('@/lib/session', () => ({ encrypt: jest.fn() }));
jest.mock('uuid', () => ({ v4: () => 'signup-activation-qa' }));
jest.mock('@/lib/evolution', () => ({ setupEvolutionInstance: jest.fn() }));
jest.mock('./signup-trial', () => ({ createTrialAccount: jest.fn() }));
jest.mock('@/lib/funil-leads', () => ({ registrarLeadDoCadastro: jest.fn() }));
jest.mock('@/lib/mercadopago-token', () => ({ getPlatformMpAccessToken: () => 'provider-test-only' }));

const input = { email: 'cadastro-qa@example.invalid', telefone: '00123456789', nome: 'Cadastro Privado QA', plano: 'elite' } as const;
const fetchMock = jest.mocked(global.fetch);
let logs: jest.SpyInstance[];

beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(pg.list).mockResolvedValue({
        list: [], pageInfo: { totalRows: 0, page: 1, pageSize: 1, isFirstPage: true, isLastPage: true },
    });
    jest.mocked(pg.create).mockResolvedValue({ id: 1 });
    logs = [
        jest.spyOn(console, 'log').mockImplementation(() => {}),
        jest.spyOn(console, 'warn').mockImplementation(() => {}),
        jest.spyOn(console, 'error').mockImplementation(() => {}),
    ];
});
afterEach(() => logs.forEach(spy => spy.mockRestore()));

const logText = () => JSON.stringify(logs.flatMap(spy => spy.mock.calls));
const checkoutUrl = 'https://checkout.example.invalid/qa-checkout';
const actions = [['cartao', createCheckoutSession], ['pix', createPixCheckoutSession]] as const;

test.each(actions)('checkout %s mantém link e token fora dos logs no sucesso', async (tipo, create) => {
    fetchMock.mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ id: 'mp-qa', init_point: checkoutUrl, payer: input }) } as Response);
    const result = await create(input);
    expect(result).toMatchObject({ success: true, tipo, initPoint: checkoutUrl, token: expect.any(String) });
    const payload = JSON.parse(fetchMock.mock.calls[0][1]!.body as string);
    const token = 'signup-activation-qa';
    if (tipo === 'cartao') {
        expect(payload).toMatchObject({
            external_reference: signupCardReference(token), payer_email: input.email, status: 'pending',
            auto_recurring: { currency_id: 'BRL', transaction_amount: 297.90, frequency: 1, frequency_type: 'months' },
        });
        expect(payload.back_url).toMatch(/^https:\/\/[^/]+\/ativar\/signup-activation-qa$/);
        expect(payload.external_reference).not.toContain(token);
        for (const secret of [input.email, input.telefone, input.nome]) expect(payload.external_reference).not.toContain(secret);
        expect(pg.create).toHaveBeenCalledWith('pending_signups', expect.objectContaining({
            token, status: 'pending', mp_subscription_id: 'mp-qa',
        }));
    } else {
        expect(JSON.parse(payload.external_reference)).toMatchObject({ token, tipo: 'pix', email: input.email });
        expect(pg.create).not.toHaveBeenCalled();
    }
    for (const secret of [input.email, input.telefone, input.nome, checkoutUrl, token, 'provider-test-only']) {
        expect(logText()).not.toContain(secret);
    }
});

test.each(actions)('checkout %s registra só o status HTTP quando o provedor devolve dados privados', async (_tipo, create) => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 400, json: async () => ({ payer: input, url: checkoutUrl, code: 'invalid_field_content' }) } as Response);
    expect(await create(input)).toMatchObject({ success: false });
    if (_tipo === 'cartao') {
        expect(logs[2]).toHaveBeenCalledWith(expect.stringContaining('recusou'), 400, 'invalid_field_content');
    } else {
        expect(logs[2]).toHaveBeenCalledWith(expect.stringContaining('recusou'), 400);
    }
    expect(pg.create).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    for (const secret of [input.email, input.telefone, input.nome, checkoutUrl]) expect(logText()).not.toContain(secret);
});

test('falha de rede não grava mensagem do erro ou causa com dados privados', async () => {
    fetchMock.mockRejectedValueOnce(new Error(input.email, { cause: checkoutUrl }));
    expect(await createCheckoutSession(input)).toMatchObject({ success: false });
    expect(logText()).not.toContain(input.email);
    expect(logText()).not.toContain(checkoutUrl);
});


function preparePaidActivation(paymentField: 'mp_subscription_id' | 'mp_payment_id', provider: Record<string, unknown> = {}) {
    const token = 'pending-test-key';
    const paymentId = paymentField === 'mp_subscription_id' ? 'mp-preapproval-qa' : '12345678';
    jest.mocked(pg.list).mockResolvedValueOnce({
        list: [{ id: 5, ...input, token, [paymentField]: paymentId, expira_em: '2099-01-01', status: 'pending' }],
        pageInfo: { totalRows: 1, page: 1, pageSize: 1, isFirstPage: true, isLastPage: true },
    });
    (db.query as jest.Mock).mockResolvedValue({ rows: [] });
    jest.mocked(encrypt).mockResolvedValue('session-for-test');
    jest.mocked(setupEvolutionInstance).mockResolvedValue({ instanceName: 'zapflow_1', webhookConfigured: true, alreadyExists: false });
    if (paymentField === 'mp_subscription_id') {
        fetchMock.mockResolvedValueOnce({
            ok: true, json: async () => ({
                id: paymentId, status: 'authorized', external_reference: JSON.stringify({ ...input, token }), ...provider,
            }),
        } as Response);
    }
    return { token, paymentId };
}

test.each([
    ['cartão', 'mp_subscription_id', { payment_method_id: 'visa', last_four_digits: '0042' }, '0042', 'visa'],
    ['cartão sem final', 'mp_subscription_id', { payment_method_id: 'master' }, null, 'master'],
    ['cartão com final inválido', 'mp_subscription_id', { payment_method_id: 'visa', last_four_digits: 'not-a-final' }, null, 'visa'],
    ['recorrência sem dados do cartão', 'mp_subscription_id', {}, null, null],
    ['outro meio de recorrência', 'mp_subscription_id', { payment_method_id: 'account_money', last_four_digits: '0042' }, null, null],
    ['Pix', 'mp_payment_id', {}, 'PIX', 'PIX'],
] as const)('ativação por %s registra o meio correto e só envia a senha mascarada', async (_label, paymentField, provider, digits, brand) => {
    const { token, paymentId } = preparePaidActivation(paymentField, provider);
    const password = 'prefixo-privado-qaQ!';
    expect(await completeSignup(token, password)).toMatchObject({ success: true, empresaId: 1 });
    expect(db.query).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO assinaturas'),
        [1, input.plano, 'authorized', expect.any(Number), paymentId, input.plano, expect.any(String), expect.any(String), digits, brand]);
    expect(fetchMock).toHaveBeenCalledTimes(paymentField === 'mp_subscription_id' ? 1 : 0);
    expect(sendWelcomeMessage).toHaveBeenCalledTimes(1);
    expect(sendWelcomeMessage).toHaveBeenCalledWith(input.telefone, input.nome, input.email, input.plano, '******Q!', 1);
    expect(JSON.stringify(jest.mocked(sendWelcomeMessage).mock.calls)).not.toContain(password);
    expect(pg.create).toHaveBeenCalledWith('empresas', expect.objectContaining({ senha_hash: expect.not.stringContaining(password) }));
    expect(logText()).not.toContain(password);
});

test.each([
    { status: 'pending' },
    { external_reference: '{ "token": "outro-cadastro" }' },
    { external_reference: signupCardReference('outro-cadastro') },
    { id: 'preapproval-de-outro-cadastro' },
])('ativação não cria empresa ou assinatura se o vínculo ainda não foi confirmado (%j)', async (provider) => {
    const { token } = preparePaidActivation('mp_subscription_id', { payment_method_id: 'visa', last_four_digits: '0042', ...provider });
    expect(await completeSignup(token, 'senha-de-teste')).toMatchObject({ success: false });
    expect(pg.create).not.toHaveBeenCalled();
    expect(db.query).not.toHaveBeenCalled();
    expect(sendWelcomeMessage).not.toHaveBeenCalled();
});

test('consulta pública da ativação não devolve os dados do cartão ao navegador', async () => {
    const { token } = preparePaidActivation('mp_subscription_id', { payment_method_id: 'visa', last_four_digits: '0042' });
    const result = await getPendingSignup(token);
    expect(result).toMatchObject({ paymentConfirmed: true });
    expect(JSON.stringify(result)).not.toMatch(/visa|0042|last_four_digits/);
});


test('ativação aceita a nova referência compacta e exige a mesma assinatura', async () => {
    const { token, paymentId } = preparePaidActivation('mp_subscription_id', {
        external_reference: signupCardReference('pending-test-key'),
    });
    const result = await getPendingSignup(token);
    expect(result).toMatchObject({ paymentConfirmed: true });
    expect(fetchMock).toHaveBeenCalledWith(`https://api.mercadopago.com/preapproval/${paymentId}`, expect.any(Object));
});

test('normaliza e-mail e URL de retorno antes de criar o checkout Elite', async () => {
    const env = jest.replaceProperty(process, 'env', { ...process.env, NEXT_PUBLIC_BASE_URL: 'https://cadastro.example.invalid/' });
    try {
        fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ id: 'mp-qa', init_point: checkoutUrl }) } as Response);
        expect(await createCheckoutSession({ ...input, email: ` ${input.email} `, nome: 'Cadastro extenso '.repeat(15) })).toMatchObject({ success: true });
        expect(JSON.parse(fetchMock.mock.calls[0][1]!.body as string)).toMatchObject({
            back_url: 'https://cadastro.example.invalid/ativar/signup-activation-qa', payer_email: input.email,
            external_reference: expect.stringMatching(/^signup_[a-f0-9]{32}$/),
        });
    } finally {
        env.restore();
    }
});

test('não cria checkout de cartão com e-mail inválido', async () => {
    expect(await createCheckoutSession({ ...input, email: 'sem-dominio' })).toMatchObject({ success: false, error: expect.stringMatching(/e-mail/) });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(pg.create).not.toHaveBeenCalled();
});

test('não salva vínculo se o provedor devolver sucesso sem ID', async () => {
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ init_point: checkoutUrl }) } as Response);
    expect(await createCheckoutSession(input)).toMatchObject({ success: false, error: expect.stringMatching(/Pix/) });
    expect(pg.create).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
});

test('desfaz checkout sem link HTTPS válido e não libera cadastro', async () => {
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ id: 'mp-qa', init_point: 'http://checkout.example.invalid' }) } as Response)
        .mockResolvedValueOnce({ ok: true } as Response);
    expect(await createCheckoutSession(input)).toMatchObject({ success: false });
    expect(pg.create).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenLastCalledWith('https://api.mercadopago.com/preapproval/mp-qa',
        expect.objectContaining({ method: 'PUT', body: JSON.stringify({ status: 'canceled' }) }));
});

test('Pix devolve o link sem exigir ID de preferência ou antecipar o cadastro', async () => {
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ init_point: checkoutUrl }) } as Response);
    expect(await createPixCheckoutSession(input)).toEqual({
        success: true, initPoint: checkoutUrl, tipo: 'pix', token: 'signup-activation-qa',
    });
    expect(pg.create).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
});

test.each([
    undefined,
    null,
    42,
    '  ',
    'https:checkout.example.invalid',
    'http://checkout.example.invalid',
    'javascript:void(0)',
    'https://credencial:segredo@checkout.example.invalid',
])('Pix não retorna sucesso para link inválido (%p)', async (init_point) => {
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ init_point }) } as Response);
    expect(await createPixCheckoutSession(input)).toEqual({
        success: false, error: expect.stringMatching(/Pix.*Tente novamente/),
    });
    expect(pg.create).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(logText()).not.toContain('checkout.example.invalid');
});

test('Pix orienta nova tentativa se a resposta não for JSON', async () => {
    fetchMock.mockResolvedValueOnce({
        ok: true, json: async () => { throw new SyntaxError(input.email); },
    } as unknown as Response);
    expect(await createPixCheckoutSession(input)).toEqual({
        success: false, error: expect.stringMatching(/Pix.*Tente novamente/),
    });
    expect(pg.create).not.toHaveBeenCalled();
    expect(logText()).not.toContain(input.email);
});
