import { pg } from '@/lib/postgres';
import type { CronOrigin } from '@/lib/cron-origin';

/**
 * @file lib/cron-logger.ts
 * @description Registro de execucoes dos crons na tabela `cron_logs`.
 *
 * Permite que o painel admin de Monitoramento mostre o status do ultimo
 * disparo de cada cron (quando rodou, se deu certo e o resumo do resultado).
 *
 * A escrita e "best-effort": se a tabela nao existir ou der erro, o cron
 * continua funcionando normalmente (apenas registra um warn no console).
 *
 * SQL necessario (rodar uma vez no banco):
 *
 *   CREATE TABLE IF NOT EXISTS cron_logs (
 *     id          SERIAL PRIMARY KEY,
 *     job_name    TEXT NOT NULL,
 *     status      TEXT NOT NULL,          -- 'success' | 'error'
 *     summary     JSONB,                  -- resumo do resultado
 *     duration_ms INTEGER,
 *     created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
 *   );
 *   CREATE INDEX IF NOT EXISTS idx_cron_logs_job_created
 *     ON cron_logs (job_name, created_at DESC);
 */

export interface CronLogEntry {
    jobName: string;
    status: 'success' | 'error';
    summary?: Record<string, unknown>;
    durationMs?: number;
    origin?: CronOrigin | null;
}

/**
 * Registra uma execucao de cron. Nunca lanca excecao para nao quebrar o cron.
 */
export async function logCronRun(entry: CronLogEntry): Promise<void> {
    try {
        await pg.raw(
            `INSERT INTO cron_logs (job_name, status, summary, duration_ms)
             VALUES ($1, $2, $3::jsonb, $4)`,
            [
                entry.jobName,
                entry.status,
                JSON.stringify({ ...entry.summary, trigger_origin: entry.origin ?? undefined }),
                entry.durationMs ?? null,
            ]
        );
    } catch (error: any) {
        console.warn(`[cron-logger] Falha ao registrar execucao de "${entry.jobName}": ${error?.message}`);
    }
}

export interface CronLastRun {
    job_name: string;
    status: string;
    summary: Record<string, unknown> | null;
    duration_ms: number | null;
    created_at: string;
}

/**
 * Retorna o ultimo registro de cada cron (um por job_name).
 */
export async function getLastCronRuns(origin?: CronOrigin): Promise<CronLastRun[]> {
    try {
        const rows = await pg.raw<CronLastRun>(
            `SELECT DISTINCT ON (job_name)
                job_name, status, summary - '_watchdog_resume' AS summary, duration_ms, created_at
             FROM cron_logs
             WHERE ($1::text IS NULL OR summary->>'trigger_origin' = $1)
             ORDER BY job_name, created_at DESC, id DESC`,
            [origin ?? null],
        );
        return rows || [];
    } catch {
        console.warn('[cron-logger] Falha ao consultar o status das rotinas');
        throw new Error('Não foi possível consultar o status das rotinas.');
    }
}

/**
 * Retorna o historico recente de um cron especifico.
 */
export async function getCronHistory(jobName: string, limit = 10): Promise<CronLastRun[]> {
    try {
        const rows = await pg.raw<CronLastRun>(
            `SELECT job_name, status, summary - '_watchdog_resume' AS summary, duration_ms, created_at
             FROM cron_logs
             WHERE job_name = $1
             ORDER BY created_at DESC
             LIMIT $2`,
            [jobName, limit]
        );
        return rows || [];
    } catch {
        console.warn('[cron-logger] Falha ao consultar o histórico da rotina');
        throw new Error('Não foi possível consultar o histórico da rotina.');
    }
}


/** Último ponto de retomada, por origem. Registros antigos ou sem checkpoint não são usados. */
export async function getWatchdogResumeCursor(origin: CronOrigin | null): Promise<number | null> {
    try {
        const rows = await pg.raw<{ resume_id: unknown }>(
            `SELECT summary->'_watchdog_resume' AS resume_id
               FROM cron_logs
              WHERE job_name = 'evolution-watchdog'
                AND summary ? '_watchdog_resume'
                AND (summary->>'trigger_origin') IS NOT DISTINCT FROM $1::text
                AND created_at >= now() - interval '1 day'
              ORDER BY created_at DESC, id DESC
              LIMIT 1`,
            [origin],
        );
        const id = rows[0]?.resume_id;
        return typeof id === 'number' && Number.isSafeInteger(id) && id > 0 ? id : null;
    } catch {
        console.warn('[cron-logger] Não foi possível consultar o ponto de retomada');
        return null;
    }
}
