import type { NextRequest } from 'next/server';
import { GET, POST } from './route';
import { pg } from '@/lib/postgres';
import { getWatchdogResumeCursor, logCronRun } from '@/lib/cron-logger';
import { claimInstanceRestart, getInstanceHealthMap, saveInstanceState } from '@/lib/evolution-health';
import { notifyWhatsAppDisconnected } from '@/lib/discord';
import { configureInstanceWebhook, getInstanceStatus } from '@/lib/evolution';

jest.mock('@/lib/postgres', () => ({ pg: { raw: jest.fn() } }));
jest.mock('@/lib/cron-logger', () => ({ getWatchdogResumeCursor: jest.fn(), logCronRun: jest.fn() }));
jest.mock('@/lib/evolution-health', () => ({ claimInstanceRestart: jest.fn(), getInstanceHealthMap: jest.fn(), saveInstanceState: jest.fn() }));
jest.mock('@/lib/discord', () => ({ notifyWhatsAppDisconnected: jest.fn() }));
jest.mock('next/server', () => ({
    NextResponse: { json: (body: unknown, options?: { status?: number }) => new Response(body as BodyInit, options) },
}));

const provider = jest.mocked(fetch);
const originalSecret = process.env.CRON_SECRET;
const missingMessage = 'The "loja-teste" instance does not exist';
const store = { id: 1, nome_fantasia: 'Loja de Teste', instancia_evolution: 'loja-teste' };
const open = { instance: { state: 'open' } };
const closed = { instance: { state: 'close' } };

function reply(payload: unknown, status = 200) {
    provider.mockResolvedValueOnce(new Response(payload as BodyInit, { status }));
}

function webhookConfig() {
    return {
        enabled: true,
        url: process.env.NEXT_PUBLIC_APP_URL
            ? `${process.env.NEXT_PUBLIC_APP_URL}/api/webhooks/evolution`
            : 'https://cardapio.wzapflow.com.br/api/webhooks/evolution',
        events: ['MESSAGES_UPSERT', 'CONNECTION_UPDATE'],
    };
}

function verifyWebhook() {
    reply(webhookConfig());
}

function request(key = 'watchdog-test', origin?: string) {
    const headers = new Headers({ 'x-cron-key': key });
    if (origin) headers.set('x-zapflash-cron-origin', origin);
    return { headers } as NextRequest;
}

async function run(origin?: string) {
    const work = POST(request(undefined, origin));
    await jest.runAllTimersAsync();
    const res = await work;
    expect(res.status).toBe(200);
    return res.json();
}

function calls() {
    return provider.mock.calls.map(([url, init]) => {
        const path = new URL(String(url)).pathname;
        return `${init?.method} ${path.slice(0, path.lastIndexOf('/'))}`;
    });
}

beforeEach(() => {
    jest.resetAllMocks();
    jest.useFakeTimers({ now: 0 });
    process.env.CRON_SECRET = 'watchdog-test';
    jest.mocked(pg.raw).mockResolvedValue([store]);
    jest.mocked(getWatchdogResumeCursor).mockResolvedValue(null);
    jest.mocked(getInstanceHealthMap).mockResolvedValue(new Map());
    jest.mocked(claimInstanceRestart).mockResolvedValue({ outcome: 'claimed', attempts: 1 });
    jest.mocked(notifyWhatsAppDisconnected).mockResolvedValue(true);
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
    if (originalSecret === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = originalSecret;
    jest.useRealTimers();
    jest.restoreAllMocks();
});

it('keeps cron authorization intact', async () => {
    expect((await GET(request('wrong'))).status).toBe(401);
    expect(pg.raw).not.toHaveBeenCalled();
    expect(provider).not.toHaveBeenCalled();
});

it.each([400, 404])('does not repair an instance reported absent (HTTP %s)', async (status) => {
    reply({ response: { message: [missingMessage] } }, status);
    expect((await run()).resumo).toEqual({ instancia_ausente: 1 });
    expect(calls()).toEqual(['GET /instance/connectionState']);
    expect(saveInstanceState).not.toHaveBeenCalled();
    expect(notifyWhatsAppDisconnected).not.toHaveBeenCalled();
});

it('preserves closed status for the configuration screen when the instance is absent', async () => {
    reply({ message: missingMessage }, 404);
    expect(await getInstanceStatus('loja-teste')).toMatchObject({ state: 'close', missingInstance: true });
});

it('does not treat a generic 404 from polling as proof of instance absence', async () => {
    reply({ message: 'Cannot GET route' }, 404);
    expect(await run()).toMatchObject({ success: false, resumo: { evolution_indisponivel: 1 } });
    expect(calls()).toEqual(['GET /instance/connectionState']);
    expect(logCronRun).toHaveBeenCalledWith(expect.objectContaining({ status: 'error' }));
});

it('keeps healthy connections out of the repair flow', async () => {
    reply(open);
    verifyWebhook();
    expect(await run()).toMatchObject({ success: true, resumo: { ok: 1 } });
    expect(calls()).toEqual(['GET /instance/connectionState', 'GET /webhook/find']);
    expect(saveInstanceState).toHaveBeenCalledWith('loja-teste', 'open');
});

it('honors the cooldown', async () => {
    jest.mocked(getInstanceHealthMap).mockResolvedValue(new Map([['loja-teste', {
        instancia: 'loja-teste', ultimo_evento: null, ultimo_estado: 'close',
        ultimo_restart: new Date().toISOString(), restarts_seguidos: 1,
    }]]));
    reply(closed);
    expect((await run()).resumo).toEqual({ aguardando_cooldown: 1 });
    expect(calls()).toEqual(['GET /instance/connectionState']);
});

it.each([200, 404])('stops if restart reports the instance missing (HTTP %s)', async (status) => {
    reply(closed);
    reply({ error: true, message: missingMessage }, status);
    expect((await run()).resumo).toEqual({ instancia_ausente: 1 });
    expect(calls()).toEqual(['GET /instance/connectionState', 'POST /instance/restart']);
});

it('stops when an instance disappears between restart and the status check', async () => {
    reply(closed);
    reply({});
    reply({ message: missingMessage }, 404);
    expect((await run()).resumo).toEqual({ instancia_ausente: 1 });
    expect(calls()).toEqual(['GET /instance/connectionState', 'POST /instance/restart', 'GET /instance/connectionState']);
});

it.each([404, 405])('keeps the PUT fallback for a missing POST route (HTTP %s)', async (status) => {
    reply(closed);
    provider.mockResolvedValueOnce({ status, ok: false, headers: new Headers(), text: async () => '<p>POST indisponível</p>' } as Response);
    reply({});
    reply(open);
    verifyWebhook();
    expect(await run()).toMatchObject({ success: true, resumo: { reinicio_aceito: 1 } });
    expect(calls()).toEqual([
        'GET /instance/connectionState', 'POST /instance/restart', 'PUT /instance/restart',
        'GET /instance/connectionState', 'GET /webhook/find',
    ]);
});

it('counts a failed repair without retrying restart after a 503', async () => {
    reply(closed);
    reply({ message: 'Provider unavailable' }, 503);
    reply({ error: true, message: 'Could not connect' });
    expect(await run()).toMatchObject({ success: false, resumo: { reparo_falhou: 1 } });
    expect(calls()).toEqual(['GET /instance/connectionState', 'POST /instance/restart', 'GET /instance/connect']);
    expect(saveInstanceState).toHaveBeenCalledWith('loja-teste', 'close');
    expect(claimInstanceRestart).toHaveBeenCalledWith('loja-teste', 30);
    expect(logCronRun).toHaveBeenCalledWith(expect.objectContaining({ status: 'error' }));
});

it('does not call a repair successful if connection stays closed', async () => {
    reply(closed);
    reply({});
    reply(closed);
    reply({});
    reply(closed);
    expect(await run()).toMatchObject({ success: false, resumo: { conexao_nao_confirmada: 1 } });
    expect(calls()).not.toContain('POST /webhook/set');
});

it('reports reconnection only after seeing open', async () => {
    reply(closed);
    reply({ error: true, message: 'Instance is not connected' });
    reply({});
    reply(open);
    verifyWebhook();
    expect(await run()).toMatchObject({ success: true, resumo: { reconectada: 1 } });
});

it('still reports QR if the provider requests it and the connection stays closed', async () => {
    reply(closed);
    reply({ error: true, message: 'Instance is not connected' });
    reply({ qrcode: { base64: 'test-qrcode' } });
    reply(closed);
    expect((await run()).resumo).toEqual({ precisa_qr: 1, alerta_discord_aceito: 1 });
    expect(notifyWhatsAppDisconnected).toHaveBeenCalledWith(expect.objectContaining({
        motivo: expect.stringContaining('QR Code'),
    }), { timeoutMs: 5_000 });
});

it('continues checking other stores after a repair failure', async () => {
    jest.mocked(pg.raw).mockResolvedValue([store, { ...store, id: 2, instancia_evolution: 'outra-loja-teste' }]);
    reply(closed);
    reply({ error: true });
    reply({ error: true });
    reply(open);
    verifyWebhook();
    expect(await run()).toMatchObject({ success: false, resumo: { reparo_falhou: 1, ok: 1 } });
});

it.each([
    null,
    { webhook: null },
    { enabled: false },
    { enabled: true, url: 'https://old.invalid/hook', events: ['MESSAGES_UPSERT'] },
])('writes once and confirms a missing or mismatched webhook (%j)', async (current) => {
    reply(open);
    reply(current);
    reply({}, 201);
    verifyWebhook();

    expect(await run()).toMatchObject({
        success: true, resumo: { ok: 1, webhook_corrigido: 1 },
        resultados: [{ acao: 'ok', webhook: 'updated' }],
    });
    expect(calls()).toEqual([
        'GET /instance/connectionState', 'GET /webhook/find', 'POST /webhook/set', 'GET /webhook/find',
    ]);
    expect(JSON.parse(String(provider.mock.calls[2][1]?.body)).webhook).toEqual({
        ...webhookConfig(), byEvents: false, base64: false,
    });
});

it('keeps a matching webhook with extra events and a trailing slash', async () => {
    const expected = webhookConfig();
    reply(open);
    reply({ webhook: { ...expected, url: expected.url + '/', events: [...expected.events, 'APPLICATION_STARTUP'] } });

    expect(await run()).toMatchObject({ success: true, resultados: [{ acao: 'ok', webhook: 'verified' }] });
    expect(calls()).toEqual(['GET /instance/connectionState', 'GET /webhook/find']);
});

it.each([
    [{ error: true, webhook: null }, 200],
    [{}, 200],
    [{ message: 'Cannot GET route' }, 404],
    [{ message: 'Provider unavailable' }, 503],
])('does not overwrite a webhook after an unsuccessful read (%j, %s)', async (payload, code) => {
    reply(open);
    reply(payload, code);

    expect(await run()).toMatchObject({
        success: false, resumo: { webhook_falhou: 1 },
        resultados: [{ estado: 'open', webhook: 'check_failed' }],
    });
    expect(calls()).toEqual(['GET /instance/connectionState', 'GET /webhook/find']);
    expect(logCronRun).toHaveBeenCalledWith(expect.objectContaining({
        status: 'error', summary: expect.objectContaining({ webhook_falhou: 1 }),
    }));
});

it('reports a rejected write separately and does not leak its body', async () => {
    reply(open);
    reply(null);
    reply({ error: true, message: 'private provider detail' });

    const outcome = await run();
    expect(outcome).toMatchObject({
        success: false, resumo: { webhook_falhou: 1 },
        resultados: [{ estado: 'open', webhook: 'update_failed' }],
    });
    expect(JSON.stringify(outcome)).not.toContain('private provider detail');
    expect(calls()).toEqual(['GET /instance/connectionState', 'GET /webhook/find', 'POST /webhook/set']);
});

it('does not count a write as corrected if the read-back still differs', async () => {
    reply(open);
    reply(null);
    reply({}, 201);
    reply({ ...webhookConfig(), webhookByEvents: true });

    const outcome = await run();
    expect(outcome).toMatchObject({
        success: false, resumo: { webhook_falhou: 1 },
        resultados: [{ estado: 'open', webhook: 'unverified' }],
    });
    expect(outcome.resumo).not.toHaveProperty('webhook_corrigido');
});

it('retains a confirmed reconnection even when webhook verification fails', async () => {
    reply(closed);
    reply({ error: true, message: 'Instance is not connected' });
    reply({});
    reply(open);
    reply({ message: 'Unavailable' }, 503);

    expect(await run()).toMatchObject({
        success: false, resumo: { reconectada: 1, webhook_falhou: 1 },
        resultados: [{ estado: 'open', acao: 'reconectada', webhook: 'check_failed' }],
    });
});

function markLastEvent(minutesAgo: number | null) {
    jest.mocked(getInstanceHealthMap).mockResolvedValue(new Map([['loja-teste', {
        instancia: 'loja-teste',
        ultimo_evento: minutesAgo === null ? null : new Date(Date.now() - minutesAgo * 60_000).toISOString(),
        ultimo_estado: 'open', ultimo_restart: null, restarts_seguidos: 0,
    }]]));
}

it.each([120, 128, 130, null, 0])('does not disrupt an open connection based on event age (%s minutes)', async (age) => {
    markLastEvent(age);
    reply(open);
    verifyWebhook();

    expect(await run()).toMatchObject({
        success: true, resumo: { ok: 1 },
        resultados: [{ estado: 'open', acao: 'ok', webhook: 'verified' }],
    });
    expect(calls()).toEqual(['GET /instance/connectionState', 'GET /webhook/find']);
    expect(claimInstanceRestart).not.toHaveBeenCalled();
    expect(notifyWhatsAppDisconnected).not.toHaveBeenCalled();
});

it('repairs only the webhook on a quiet open connection with a confirmed configuration mismatch', async () => {
    markLastEvent(130);
    reply(open);
    reply({ ...webhookConfig(), enabled: false });
    reply({}, 201);
    verifyWebhook();

    expect(await run()).toMatchObject({ success: true, resumo: { ok: 1, webhook_corrigido: 1 } });
    expect(calls()).toEqual([
        'GET /instance/connectionState', 'GET /webhook/find', 'POST /webhook/set', 'GET /webhook/find',
    ]);
    expect(claimInstanceRestart).not.toHaveBeenCalled();
});

it('reports a failed webhook check without restarting a quiet open connection', async () => {
    markLastEvent(128);
    reply(open);
    reply({ message: 'Provider unavailable' }, 503);

    expect(await run()).toMatchObject({ success: false, resumo: { webhook_falhou: 1 } });
    expect(calls()).toEqual(['GET /instance/connectionState', 'GET /webhook/find']);
    expect(claimInstanceRestart).not.toHaveBeenCalled();
    expect(notifyWhatsAppDisconnected).not.toHaveBeenCalled();
});

it('keeps write-then-verify for explicit signup or settings configuration', async () => {
    reply({}, 201);
    verifyWebhook();
    expect(await configureInstanceWebhook('loja-teste')).toEqual({ success: true });
    expect(calls()).toEqual(['POST /webhook/set', 'GET /webhook/find']);
});

it.each([['manual', 'manual'], ['scheduled', 'scheduled'], ['unknown', null], [undefined, null]])(
    'records the declared origin on authorized runs (%s)',
    async (origin, expected) => {
        jest.mocked(pg.raw).mockResolvedValue([]);
        expect((await run(origin ?? undefined)).success).toBe(true);
        expect(logCronRun).toHaveBeenCalledWith(expect.objectContaining({ origin: expected }));
    },
);

it('does not let the origin marker replace cron authorization', async () => {
    expect((await POST(request('bad-key', 'scheduled'))).status).toBe(401);
    expect(pg.raw).not.toHaveBeenCalled();
    expect(logCronRun).not.toHaveBeenCalled();
});

it('does not repair if a simultaneous scan already reserved this instance', async () => {
    jest.mocked(claimInstanceRestart).mockResolvedValue({ outcome: 'cooldown' });
    reply(closed);

    expect(await run()).toMatchObject({ success: true, resumo: { aguardando_cooldown: 1 } });
    expect(calls()).toEqual(['GET /instance/connectionState']);
    expect(saveInstanceState).not.toHaveBeenCalled();
    expect(notifyWhatsAppDisconnected).not.toHaveBeenCalled();
});

it('does not initiate repair without the database reservation', async () => {
    jest.mocked(claimInstanceRestart).mockResolvedValue({ outcome: 'unavailable' });
    reply(closed);

    expect(await run()).toMatchObject({ success: false, resumo: { controle_reparo_indisponivel: 1 } });
    expect(calls()).toEqual(['GET /instance/connectionState']);
    expect(logCronRun).toHaveBeenCalledWith(expect.objectContaining({ status: 'error' }));
});

it('uses the counter returned by the reservation for repeated repair alerts', async () => {
    jest.mocked(claimInstanceRestart).mockResolvedValue({ outcome: 'claimed', attempts: 3 });
    reply(closed);
    reply({ error: true });
    reply({ error: true });

    await run();
    expect(notifyWhatsAppDisconnected).toHaveBeenCalledWith(expect.objectContaining({
        motivo: expect.stringContaining('3 tentativas'),
    }), { timeoutMs: 5_000 });
});

const connecting = { instance: { state: 'connecting' } };

it('observes a connection in progress without reserving or attempting a repair', async () => {
    reply(connecting);

    expect(await run()).toMatchObject({
        success: true, resumo: { aguardando_conexao: 1 },
        resultados: [{ estado: 'connecting', acao: 'aguardando_conexao' }],
    });
    expect(calls()).toEqual(['GET /instance/connectionState']);
    expect(saveInstanceState).toHaveBeenCalledWith('loja-teste', 'connecting');
    expect(claimInstanceRestart).not.toHaveBeenCalled();
    expect(notifyWhatsAppDisconnected).not.toHaveBeenCalled();
});

it('does not start another reconnection when an accepted restart is already connecting', async () => {
    jest.mocked(claimInstanceRestart).mockResolvedValue({ outcome: 'claimed', attempts: 3 });
    reply(closed);
    reply({});
    reply(connecting);

    expect(await run()).toMatchObject({ success: true, resumo: { aguardando_conexao: 1 } });
    expect(calls()).toEqual(['GET /instance/connectionState', 'POST /instance/restart', 'GET /instance/connectionState']);
    expect(notifyWhatsAppDisconnected).not.toHaveBeenCalled();
});

it('does not reconnect again when the status after an accepted restart is inconclusive', async () => {
    reply(closed);
    reply({});
    reply({ message: 'Provider unavailable' }, 503);

    expect(await run()).toMatchObject({ success: false, resumo: { conexao_nao_confirmada: 1 } });
    expect(calls()).not.toContain('GET /instance/connect');
});

it('does not repair an unfamiliar state', async () => {
    reply({ instance: { state: 'unrecognized-state' } });

    expect(await run()).toMatchObject({ success: false, resumo: { evolution_indisponivel: 1 } });
    expect(calls()).toEqual(['GET /instance/connectionState']);
    expect(claimInstanceRestart).not.toHaveBeenCalled();
});

it('allows an explicitly disconnected session to enter recovery', async () => {
    reply({ instance: { state: 'disconnected' } });
    reply({ error: true, message: 'Instance is not connected' });
    reply({});
    reply(connecting);

    expect(await run()).toMatchObject({ success: true, resumo: { aguardando_conexao: 1 } });
    expect(calls()).toEqual([
        'GET /instance/connectionState', 'POST /instance/restart', 'GET /instance/connect', 'GET /instance/connectionState',
    ]);
    expect(notifyWhatsAppDisconnected).not.toHaveBeenCalled();
});

it('still tells the operator if a QR was returned while the session is connecting', async () => {
    reply(closed);
    reply({ error: true, message: 'Instance is not connected' });
    reply({ qrcode: { base64: 'test-qrcode' } });
    reply(connecting);

    expect((await run()).resumo).toEqual({ precisa_qr: 1, alerta_discord_aceito: 1 });
    expect(notifyWhatsAppDisconnected).toHaveBeenCalledWith(expect.objectContaining({
        motivo: expect.stringContaining('QR Code'),
    }), { timeoutMs: 5_000 });
});

it('does not send a disconnect alert after the third restart returns an open connection', async () => {
    jest.mocked(claimInstanceRestart).mockResolvedValue({ outcome: 'claimed', attempts: 3 });
    reply(closed);
    reply({});
    reply(open);
    verifyWebhook();

    expect(await run()).toMatchObject({ success: true, resumo: { reinicio_aceito: 1 } });
    expect(notifyWhatsAppDisconnected).not.toHaveBeenCalled();
});

it('keeps a webhook failure separate from disconnection after a successful reconnect', async () => {
    jest.mocked(claimInstanceRestart).mockResolvedValue({ outcome: 'claimed', attempts: 4 });
    reply(closed);
    reply({ error: true, message: 'Instance is not connected' });
    reply({});
    reply(open);
    reply({ message: 'Provider unavailable' }, 503);

    expect(await run()).toMatchObject({
        success: false, resumo: { reconectada: 1, webhook_falhou: 1 },
        resultados: [{ estado: 'open', acao: 'reconectada', webhook: 'check_failed' }],
    });
    expect(notifyWhatsAppDisconnected).not.toHaveBeenCalled();
});

it('records an unconfirmed Discord alert without changing the reason for the repair', async () => {
    jest.mocked(notifyWhatsAppDisconnected).mockResolvedValueOnce(false);
    reply(closed);
    reply({ error: true, message: 'Instance is not connected' });
    reply({ qrcode: { base64: 'test-qrcode' } });
    reply(closed);

    expect(await run()).toMatchObject({
        success: false,
        resumo: { precisa_qr: 1, alerta_discord_nao_confirmado: 1 },
        resultados: [{ acao: 'precisa_qr', alerta_discord: 'nao_confirmado' }],
    });
    expect(logCronRun).toHaveBeenCalledWith(expect.objectContaining({
        status: 'error', summary: expect.objectContaining({ precisa_qr: 1, alerta_discord_nao_confirmado: 1 }),
    }));
});

it('keeps scanning other stores when the alert sender throws', async () => {
    jest.mocked(pg.raw).mockResolvedValue([store, { ...store, id: 2, instancia_evolution: 'outra-loja-teste' }]);
    jest.mocked(claimInstanceRestart).mockResolvedValue({ outcome: 'claimed', attempts: 3 });
    jest.mocked(notifyWhatsAppDisconnected).mockRejectedValueOnce(new Error('private Discord context'));
    reply(closed);
    reply({ error: true });
    reply({ error: true });
    reply(open);
    verifyWebhook();

    const outcome = await run();
    expect(outcome).toMatchObject({
        success: false, resumo: { reparo_falhou: 1, alerta_discord_nao_confirmado: 1, ok: 1 },
    });
    expect(JSON.stringify(outcome)).not.toContain('private Discord context');
    expect(notifyWhatsAppDisconnected).toHaveBeenCalledTimes(1);
});

function slowStatus(_url: RequestInfo | URL, init?: RequestInit) {
    return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true });
    });
}

function seedStores(count: number) {
    jest.mocked(pg.raw).mockResolvedValue(Array.from({ length: count }, (_, i) => ({
        ...store, id: i + 1, instancia_evolution: `loja-teste-${i + 1}`,
    })));
}

it('cancels an in-flight provider check at the scan limit and records all unfinished stores', async () => {
    seedStores(12);
    provider.mockImplementation(slowStatus);

    const result = await run();

    expect(Date.now()).toBe(240_000);
    expect(result).toMatchObject({
        success: false, resumo: { evolution_indisponivel: 9, lojas_sem_checagem_completa: 3 },
    });
    expect(provider).toHaveBeenCalledTimes(10);
    expect(provider.mock.calls[9][1]?.signal?.aborted).toBe(true);
    expect(logCronRun).toHaveBeenCalledWith(expect.objectContaining({
        status: 'error', summary: expect.objectContaining({ total: 9, lojas_sem_checagem_completa: 3, _watchdog_resume: 10 }),
    }));
});

it('does not reserve or start a restart when there is no margin to follow up', async () => {
    seedStores(10);
    for (let i = 0; i < 9; i++) provider.mockImplementationOnce(slowStatus);
    reply(closed);

    expect(await run()).toMatchObject({ success: false, resumo: { lojas_sem_checagem_completa: 1 } });
    expect(Date.now()).toBe(225_000);
    expect(claimInstanceRestart).not.toHaveBeenCalled();
    expect(calls()).not.toContain('POST /instance/restart');
});

it('marks the scan as incomplete when the list of stores cannot be read before the deadline', async () => {
    jest.mocked(pg.raw).mockImplementationOnce(() => new Promise(() => {}));

    expect(await run()).toMatchObject({
        success: false, resumo: { lista_de_lojas_nao_confirmada: 1 }, resultados: [],
    });
    expect(provider).not.toHaveBeenCalled();
    expect(logCronRun).toHaveBeenCalledWith(expect.objectContaining({ status: 'error' }));
});

it('rotates store priority between ten-minute scan windows', async () => {
    jest.setSystemTime(10 * 60_000);
    seedStores(3);
    for (let i = 0; i < 3; i++) reply({ instance: { state: 'connecting' } });

    expect((await run()).resultados.map((r: { instancia: string }) => r.instancia)).toEqual([
        'loja-teste-2', 'loja-teste-3', 'loja-teste-1',
    ]);
});

it('starts with the stored pending store for its own trigger origin and clears the cursor on completion', async () => {
    seedStores(4);
    jest.mocked(getWatchdogResumeCursor).mockResolvedValue(3);
    for (let i = 0; i < 4; i++) reply({ instance: { state: 'connecting' } });

    const outcome = await run('scheduled');
    expect(outcome.resultados.map((r: { instancia: string }) => r.instancia)).toEqual([
        'loja-teste-3', 'loja-teste-4', 'loja-teste-1', 'loja-teste-2',
    ]);
    expect(outcome.resumo).not.toHaveProperty('_watchdog_resume');
    expect(getWatchdogResumeCursor).toHaveBeenCalledWith('scheduled');
    expect(logCronRun).toHaveBeenCalledWith(expect.objectContaining({
        origin: 'scheduled', summary: expect.objectContaining({ _watchdog_resume: null }),
    }));
});

it('falls back to rotation without waiting indefinitely for the cursor lookup', async () => {
    seedStores(2);
    jest.mocked(getWatchdogResumeCursor).mockImplementationOnce(() => new Promise(() => {}));
    reply({ instance: { state: 'connecting' } });
    reply({ instance: { state: 'connecting' } });

    expect(await run('manual')).toMatchObject({ success: true, resumo: { aguardando_conexao: 2 } });
    expect(Date.now()).toBe(2_000);
    expect(getWatchdogResumeCursor).toHaveBeenCalledWith('manual');
});
