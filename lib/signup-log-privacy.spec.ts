import { logWebhook } from './webhook-logger';
import { pg } from './postgres';

jest.mock('./postgres', () => ({ pg: { query: jest.fn(async () => ({ rows: [{ existe: true }] })), raw: jest.fn(async () => [{ empresa_id: 71 }]) } }));
jest.mock('./order-tracking', () => ({ getTrackingPath: jest.fn() }));

test.each([
    [JSON.stringify({ tipo: 'pix', token: 'activation-qa', email: 'test@example.invalid', telefone: '00123456789' }), 'signup_pix'],
    ['{"token":"activation-qa"', null],
    ['https://example.invalid/ativar/activation-qa', null],
    ['42', '42'],
    ['sub_1_start_123456', 'sub_1_start_123456'],
    ['{"tipo":"pix_mensal","empresaId":1,"plano":"start"}', 'pix_mensal'],
])('registra só referências seguras de pagamentos', async (externalReference, expected) => {
    await logWebhook({ topic: 'payment', resourceId: '123', externalReference }, 200, { received: true });
    expect(pg.query).toHaveBeenLastCalledWith(expect.stringContaining('INSERT INTO webhook_logs'),
        ['payment', '123', null, expected, 200, '{"received":true}', null]);
});

test('WhatsApp envia a ativação sem registrar destinatário, conteúdo ou resposta bruta', async () => {
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const error = jest.spyOn(console, 'error').mockImplementation(() => {});
    const oldKey = process.env.EVOLUTION_API_KEY;
    process.env.EVOLUTION_API_KEY = 'evolution-test-key';
    const phone = '11912345678';
    const token = 'activation-qa';
    try {
        const fetchMock = jest.mocked(global.fetch);
        fetchMock.mockResolvedValueOnce({ ok: true, status: 200, text: async () => JSON.stringify({ phone, token, body: 'resposta privada' }) } as Response);
        let whatsapp!: typeof import('./whatsapp');
        jest.isolateModules(() => { whatsapp = require('./whatsapp'); });
        expect(await whatsapp.sendWelcomeSignupMessage(phone, 'Cadastro QA', token)).toBe(true);
        const send = JSON.parse(fetchMock.mock.calls.at(-1)?.[1]?.body as string);
        expect(send.text).toContain('/ativar/' + token);
        const output = JSON.stringify([...log.mock.calls, ...warn.mock.calls, ...error.mock.calls]);
        for (const secret of [phone, token, 'Cadastro QA', 'resposta privada']) expect(output).not.toContain(secret);
    } finally {
        log.mockRestore();
        warn.mockRestore();
        error.mockRestore();
        if (oldKey === undefined) delete process.env.EVOLUTION_API_KEY;
        else process.env.EVOLUTION_API_KEY = oldKey;
    }
});


test('boas-vindas exibem máscara fixa e os dois últimos caracteres, sem alterar o trial', async () => {
    const oldKey = process.env.EVOLUTION_API_KEY;
    process.env.EVOLUTION_API_KEY = 'evolution-test-key';
    try {
        const fetchMock = jest.mocked(global.fetch);
        const jid = '5511912345678@s.whatsapp.net';
        const success = { ok: true, status: 200, json: async () => ({ key: { id: 'qa', fromMe: true, remoteJid: jid } }) } as Response;
        const connected = { ok: true, status: 200, json: async () => ({ instance: { state: 'open' } }) } as Response;
        const verified = { ok: true, status: 200, json: async () => [{ exists: true, jid }] } as Response;
        fetchMock.mockResolvedValueOnce(connected).mockResolvedValueOnce(verified).mockResolvedValueOnce(success)
            .mockResolvedValueOnce(connected).mockResolvedValueOnce(verified).mockResolvedValueOnce(success);
        let whatsapp!: typeof import('./whatsapp');
        jest.isolateModules(() => { whatsapp = require('./whatsapp'); });
        const { getSignupPasswordHint } = await import('./signup-password-hint');
        const password = 'outro-prefixo-privado7@';
        const email = 'cliente@example.invalid';
        expect(await whatsapp.sendWelcomeMessage('11912345678', 'Cadastro QA', email, 'elite', getSignupPasswordHint(password), 71)).toBe(true);
        expect(await whatsapp.sendTrialWelcomeMessage('11912345678', 'Cadastro QA', email, false, 72)).toBe(true);
        const [paid, trial] = fetchMock.mock.calls.filter(([url]) => String(url).includes('/message/sendText/')).slice(-2).map(([, init]) => JSON.parse(init?.body as string).text);
        expect(paid).toContain('Final da senha: ``` ******7@ ```');
        expect(paid).toContain('use a senha completa que você criou no cadastro');
        expect(paid).toContain(email);
        expect(paid).toContain('ELITE');
        expect(paid).not.toContain(password);
        expect(trial).toContain('30 dias GRÁTIS');
        expect(trial).not.toContain('Final da senha');
    } finally {
        if (oldKey === undefined) delete process.env.EVOLUTION_API_KEY;
        else process.env.EVOLUTION_API_KEY = oldKey;
    }
});
