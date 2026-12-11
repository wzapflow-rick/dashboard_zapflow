import { getCronHistory, getLastCronRuns, getWatchdogResumeCursor, logCronRun } from './cron-logger';
import { pg } from './postgres';

jest.mock('./postgres', () => ({ pg: { raw: jest.fn() } }));
const raw = jest.mocked(pg.raw);

beforeEach(() => {
    raw.mockReset().mockResolvedValue([]);
});

it('stores the origin beside the result without requiring a new column', async () => {
    await logCronRun({ jobName: 'evolution-watchdog', status: 'error', summary: { webhook_falhou: 1 }, origin: 'manual' });
    const args = raw.mock.calls[0][1] as unknown[];
    expect(JSON.parse(String(args[2]))).toEqual({ webhook_falhou: 1, trigger_origin: 'manual' });
});

it('does not infer origin on a legacy or unmarked call', async () => {
    await logCronRun({
        jobName: 'check-payments', status: 'success', summary: { trigger_origin: 'scheduled', total: 1 },
    });
    const args = raw.mock.calls[0][1] as unknown[];
    expect(JSON.parse(String(args[2]))).toEqual({ total: 1 });
});

it('filters on automatic records before selecting the newest by job', async () => {
    await getLastCronRuns('scheduled');
    expect(raw).toHaveBeenCalledWith(expect.stringContaining("WHERE ($1::text IS NULL OR summary->>'trigger_origin' = $1)"), ['scheduled']);
    await getLastCronRuns();
    expect(raw).toHaveBeenLastCalledWith(expect.stringContaining('SELECT DISTINCT ON (job_name)'), [null]);
});

it('returns an empty array only when the read succeeds with no rows', async () => {
    await expect(getLastCronRuns('scheduled')).resolves.toEqual([]);
    await expect(getCronHistory('evolution-watchdog')).resolves.toEqual([]);
});

it('propagates safe read errors instead of inventing an empty history', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
        raw.mockRejectedValue(new Error('private database details'));
        await expect(getLastCronRuns('scheduled')).rejects.toThrow('Não foi possível consultar o status das rotinas.');
        await expect(getCronHistory('evolution-watchdog')).rejects.toThrow('Não foi possível consultar o histórico da rotina.');
        expect(warn.mock.calls.flat().join(' ')).not.toContain('private database details');
    } finally {
        warn.mockRestore();
    }
});

it('keeps cron log writes best-effort', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
        raw.mockRejectedValue(new Error('write unavailable'));
        await expect(logCronRun({ jobName: 'evolution-watchdog', status: 'success' })).resolves.toBeUndefined();
    } finally {
        warn.mockRestore();
    }
});

it('looks up an origin-scoped, recent cursor without exposing it in status or history', async () => {
    raw.mockResolvedValueOnce([{ resume_id: 42 }]);
    await expect(getWatchdogResumeCursor('scheduled')).resolves.toBe(42);
    expect(raw).toHaveBeenCalledWith(expect.stringContaining("IS NOT DISTINCT FROM $1::text"), ['scheduled']);
    expect(raw.mock.calls[0][0]).toContain("interval '1 day'");
    await getLastCronRuns();
    await getCronHistory('evolution-watchdog');
    for (const [query] of raw.mock.calls.slice(1)) {
        expect(query).toContain("summary - '_watchdog_resume' AS summary");
    }
});

it.each([null, '4', -2, 3.2])('ignores invalid or cleared points of resumption (%s)', async (resume_id) => {
    raw.mockResolvedValueOnce([{ resume_id }]);
    await expect(getWatchdogResumeCursor(null)).resolves.toBeNull();
});
