import { getCronRunHistory, getCronStatuses, triggerCron } from './cron-monitoring';
import { getAdminSession } from '@/app/actions/admin-auth';
import { getCronHistory, getLastCronRuns } from '@/lib/cron-logger';

jest.mock('@/app/actions/admin-auth', () => ({ getAdminSession: jest.fn() }));
jest.mock('@/lib/cron-logger', () => ({ getLastCronRuns: jest.fn(), getCronHistory: jest.fn() }));

const fetchMock = jest.mocked(fetch);
const originalSecret = process.env.CRON_SECRET;
const originalAppUrl = process.env.NEXT_PUBLIC_APP_URL;

beforeEach(() => {
    jest.resetAllMocks();
    process.env.CRON_SECRET = 'fake-test-key';
    process.env.NEXT_PUBLIC_APP_URL = 'https://zapflash-test.invalid';
    jest.mocked(getAdminSession).mockResolvedValue({} as NonNullable<Awaited<ReturnType<typeof getAdminSession>>>);
});

afterEach(() => {
    if (originalSecret === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = originalSecret;
    if (originalAppUrl === undefined) delete process.env.NEXT_PUBLIC_APP_URL;
    else process.env.NEXT_PUBLIC_APP_URL = originalAppUrl;
});

function reply(body: unknown, status = 200) {
    fetchMock.mockResolvedValueOnce(new Response(body as BodyInit, { status }));
}

it('declines the manual run when there is no admin session', async () => {
    jest.mocked(getAdminSession).mockResolvedValue(null);
    await expect(triggerCron('evolution-watchdog')).resolves.toEqual({ success: false, error: 'Nao autorizado' });
    expect(fetchMock).not.toHaveBeenCalled();
});

it('does not call an unknown routine', async () => {
    await expect(triggerCron('unknown-job')).resolves.toMatchObject({ success: false });
    expect(fetchMock).not.toHaveBeenCalled();
});

it('does not report HTTP 200 with partial watchdog errors as success', async () => {
    reply({ success: false, resumo: { webhook_falhou: 1 } });
    await expect(triggerCron('evolution-watchdog')).resolves.toMatchObject({
        success: false, refreshMonitoring: true, error: expect.stringContaining('terminou com falhas'),
    });
    expect(fetchMock).toHaveBeenCalledWith('https://zapflash-test.invalid/api/cron/evolution-watchdog', {
        method: 'POST', headers: { 'x-cron-key': 'fake-test-key', 'x-zapflash-cron-origin': 'manual' }, cache: 'no-store',
    });
});

it('returns only the pending count after a confirmed incomplete scan', async () => {
    reply({ success: false, resumo: { lojas_sem_checagem_completa: 3, webhook_falhou: 1, _watchdog_resume: 42 } });
    await expect(triggerCron('evolution-watchdog')).resolves.toEqual({
        success: false, pendingStores: 3, refreshMonitoring: true,
    });
});

it.each([0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, '3', null])(
    'ignores invalid pending count %p without suppressing the failure',
    async (pending) => {
        reply({ success: false, resumo: { lojas_sem_checagem_completa: pending } });
        await expect(triggerCron('evolution-watchdog')).resolves.toEqual({
            success: false, error: expect.stringContaining('terminou com falhas'), refreshMonitoring: true,
        });
    },
);

it('reports a confirmed watchdog success', async () => {
    reply({ success: true, resumo: { ok: 1 } });
    await expect(triggerCron('evolution-watchdog')).resolves.toEqual({
        success: true, result: { success: true, resumo: { ok: 1 } },
    });
});

it('does not treat an ambiguous 2xx as confirmed', async () => {
    reply({ resumo: {} });
    await expect(triggerCron('evolution-watchdog')).resolves.toMatchObject({
        success: false, refreshMonitoring: true, error: expect.stringContaining('não confirmou'),
    });
});

it('allows history to refresh after HTTP failure without exposing the body', async () => {
    reply({ error: 'internal private detail' }, 500);
    await expect(triggerCron('evolution-watchdog')).resolves.toEqual({
        success: false, refreshMonitoring: true, error: 'O monitor retornou HTTP 500.',
    });
});

it('allows history to refresh when the request could have completed without a response', async () => {
    fetchMock.mockRejectedValueOnce(new Error('internal private detail'));
    await expect(triggerCron('evolution-watchdog')).resolves.toEqual({
        success: false, refreshMonitoring: true, error: 'Não foi possível confirmar a execução do monitor.',
    });
});

it('keeps the existing return for a successful billing request', async () => {
    reply({ count: 0 });
    await expect(triggerCron('billing-reminder')).resolves.toEqual({ success: true, result: { count: 0 } });
});

it('preserves the existing error for a failed billing request', async () => {
    reply({ error: 'Erro de cobrança' }, 500);
    await expect(triggerCron('check-payments')).resolves.toEqual({
        success: false, error: 'Erro de cobrança', result: { error: 'Erro de cobrança' },
    });
});

it('publishes expected cadence and grace period for each monitored routine', async () => {
    jest.mocked(getLastCronRuns).mockResolvedValue([]);
    const statuses = await getCronStatuses();
    expect(statuses.map(({ jobName, expectedIntervalMinutes, overdueAfterMinutes }) => ({
        jobName, expectedIntervalMinutes, overdueAfterMinutes,
    }))).toEqual([
        { jobName: 'billing-reminder', expectedIntervalMinutes: 1440, overdueAfterMinutes: 1560 },
        { jobName: 'check-payments', expectedIntervalMinutes: 1440, overdueAfterMinutes: 1560 },
        { jobName: 'evolution-watchdog', expectedIntervalMinutes: 10, overdueAfterMinutes: 30 },
    ]);
});

it('keeps the latest manual execution separate from the last scheduled execution', async () => {
    const manual = {
        job_name: 'evolution-watchdog', status: 'success', summary: { trigger_origin: 'manual' },
        created_at: '2026-12-10T15:00:00Z', duration_ms: 100,
    };
    const scheduled = { ...manual, created_at: '2026-12-10T14:00:00Z', summary: { trigger_origin: 'scheduled' } };
    jest.mocked(getLastCronRuns).mockImplementation(async (origin) => origin === 'scheduled' ? [scheduled] : [manual]);
    const statuses = await getCronStatuses();
    expect(statuses.find(({ jobName }) => jobName === 'evolution-watchdog')).toMatchObject({
        lastRun: manual, lastScheduledRun: scheduled,
    });
    expect(getLastCronRuns).toHaveBeenCalledWith('scheduled');
});

it('does not show an empty automatic status when only its database query fails', async () => {
    jest.mocked(getLastCronRuns)
        .mockResolvedValueOnce([])
        .mockRejectedValueOnce(new Error('Não foi possível consultar o status das rotinas.'));
    await expect(getCronStatuses()).rejects.toThrow('Não foi possível consultar o status das rotinas.');
});

it('propagates history failure and still requires an authenticated admin', async () => {
    jest.mocked(getCronHistory).mockRejectedValueOnce(new Error('Não foi possível consultar o histórico da rotina.'));
    await expect(getCronRunHistory('evolution-watchdog')).rejects.toThrow('Não foi possível consultar o histórico da rotina.');
    jest.mocked(getAdminSession).mockResolvedValueOnce(null);
    await expect(getCronRunHistory('evolution-watchdog')).rejects.toThrow('Nao autorizado');
    expect(getCronHistory).toHaveBeenCalledTimes(1);
});
