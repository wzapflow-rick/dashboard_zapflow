export type CronOrigin = 'manual' | 'scheduled';

export const CRON_ORIGIN_HEADER = 'x-zapflash-cron-origin';

function parseCronOrigin(value: unknown): CronOrigin | null {
    return value === 'manual' || value === 'scheduled' ? value : null;
}

/** Classificação declarada pelo chamador. A autorização continua na rota. */
export function readCronOrigin(headers: Pick<Headers, 'get'>): CronOrigin | null {
    return parseCronOrigin(headers.get(CRON_ORIGIN_HEADER));
}

export function cronOriginFromSummary(summary: Record<string, unknown> | null): CronOrigin | null {
    return parseCronOrigin(summary?.trigger_origin);
}
