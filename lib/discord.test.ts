const fetchMock = jest.mocked(fetch);
const originalWebhook = process.env.DISCORD_WEBHOOK_URL;
const fakeWebhook = 'https://discord-test.invalid/webhook';
const store = { empresaId: 1, nomeFantasia: 'Loja Teste', instancia: 'loja-teste' };
let discord: typeof import('./discord');

function loadDiscord() {
    jest.isolateModules(() => {
        discord = require('./discord') as typeof import('./discord');
    });
}

beforeEach(() => {
    jest.useFakeTimers();
    fetchMock.mockReset();
    process.env.DISCORD_WEBHOOK_URL = fakeWebhook;
    loadDiscord();
    jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
    if (originalWebhook === undefined) delete process.env.DISCORD_WEBHOOK_URL;
    else process.env.DISCORD_WEBHOOK_URL = originalWebhook;
    jest.useRealTimers();
    jest.restoreAllMocks();
});

it('aborts an unanswered watchdog alert at its deadline without retrying', async () => {
    fetchMock.mockImplementation((_url, init) => new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true });
    }));
    const result = discord.notifyWhatsAppDisconnected(store, { timeoutMs: 5000 });
    const signal = fetchMock.mock.calls[0][1]?.signal;

    await jest.advanceTimersByTimeAsync(4999);
    expect(signal?.aborted).toBe(false);
    await jest.advanceTimersByTimeAsync(1);

    await expect(result).resolves.toBe(false);
    expect(signal?.aborted).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(jest.getTimerCount()).toBe(0);
});

it('keeps a successful response and clears the timer', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    await expect(discord.notifyWhatsAppDisconnected(store, { timeoutMs: 5000 })).resolves.toBe(true);
    const signal = fetchMock.mock.calls[0][1]?.signal;
    expect(jest.getTimerCount()).toBe(0);
    await jest.advanceTimersByTimeAsync(5000);
    expect(signal?.aborted).toBe(false);
});

it('does not wait for or log the body of a rejected response', async () => {
    const text = jest.fn(() => new Promise<string>(() => {}));
    const cancel = jest.fn().mockResolvedValue(undefined);
    fetchMock.mockResolvedValue({ ok: false, status: 503, text, body: { cancel } } as unknown as Response);

    await expect(discord.notifyWhatsAppDisconnected(store, { timeoutMs: 5000 })).resolves.toBe(false);
    expect(text).not.toHaveBeenCalled();
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(jest.getTimerCount()).toBe(0);
});

it('does not include sensitive cause or URL in error logs', async () => {
    fetchMock.mockRejectedValue(new Error('private transport context containing ' + fakeWebhook));

    await expect(discord.notifyWhatsAppDisconnected(store, { timeoutMs: 5000 })).resolves.toBe(false);
    const logs = jest.mocked(console.error).mock.calls.flat().join(' ');
    expect(logs).not.toContain('private transport context');
    expect(logs).not.toContain(fakeWebhook);
});

it('preserves the optional timeout for callers outside the watchdog', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    await expect(discord.notifyWhatsAppDisconnected(store)).resolves.toBe(true);
    expect(fetchMock.mock.calls[0][1]?.signal).toBeUndefined();
});
