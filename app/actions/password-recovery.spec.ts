import { after } from 'next/server';
import { checkRateLimit } from '@/lib/rate-limit';
import { issueCompanyPasswordReset } from '@/lib/password-recovery';
import { requestPasswordRecovery } from './password-recovery';

jest.mock('next/server', () => ({ after: jest.fn() }));
jest.mock('@/lib/rate-limit', () => ({
    checkRateLimit: jest.fn(async () => ({ allowed: true })), getClientIp: jest.fn(async () => '127.0.0.1'),
}));
jest.mock('@/lib/password-recovery', () => ({ issueCompanyPasswordReset: jest.fn() }));

const config = {
    RESEND_API_KEY: 'chave-local-ficticia',
    PASSWORD_RESET_FROM: 'ZapFlash <senha@teste.invalid>',
    PASSWORD_RESET_ORIGIN: 'https://painel.teste.invalid',
};
const fetchMock = global.fetch as jest.Mock;
const runQueued = async () => { await (after as jest.Mock).mock.lastCall![0](); };

beforeEach(() => {
    jest.clearAllMocks();
    Object.assign(process.env, config);
    fetchMock.mockResolvedValue({ ok: true });
});

test('não distingue e-mail cadastrado de inexistente e entrega somente ao e-mail salvo', async () => {
    const token = 'a'.repeat(43);
    (issueCompanyPasswordReset as jest.Mock).mockResolvedValueOnce({ token, email: 'Loja@teste.invalid' })
        .mockResolvedValueOnce(null);
    expect(await requestPasswordRecovery('loja@teste.invalid')).toEqual({ state: 'requested' });
    expect(fetchMock).not.toHaveBeenCalled();
    await runQueued();
    const [endpoint, options] = fetchMock.mock.lastCall!;
    expect(endpoint).toBe('https://api.resend.com/emails');
    const message = JSON.parse(options.body);
    expect(message.to).toEqual(['Loja@teste.invalid']);
    expect(message.text).toContain('https://painel.teste.invalid/reset-password#token=' + token);
    expect(await requestPasswordRecovery('desconhecido@teste.invalid')).toEqual({ state: 'requested' });
    await runQueued();
    expect(fetchMock).toHaveBeenCalledTimes(1);
});

test('limite de pedidos não entrega e-mail ou indica existência da conta', async () => {
    (checkRateLimit as jest.Mock).mockResolvedValueOnce({ allowed: false });
    expect(await requestPasswordRecovery('loja@teste.invalid')).toEqual({ state: 'requested' });
    await runQueued();
    expect(issueCompanyPasswordReset).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
});

test('sem configuração segura, não emite link', async () => {
    process.env.PASSWORD_RESET_ORIGIN = 'http://painel.teste.invalid';
    expect(await requestPasswordRecovery('loja@teste.invalid')).toEqual({ state: 'unavailable' });
    expect(after).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
});
