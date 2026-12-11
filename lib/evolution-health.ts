import { pg } from '@/lib/postgres';

/**
 * Histórico de eventos, estados observados e tentativas de reparo das instâncias.
 *
 * Tabela (criar manualmente no pgAdmin):
 *   CREATE TABLE IF NOT EXISTS evolution_instance_health (
 *     instancia           TEXT PRIMARY KEY,
 *     ultimo_evento       TIMESTAMPTZ,
 *     ultimo_estado       TEXT,
 *     ultimo_restart      TIMESTAMPTZ,
 *     restarts_seguidos   INTEGER NOT NULL DEFAULT 0,
 *     atualizado_em       TIMESTAMPTZ NOT NULL DEFAULT now()
 *   );
 */

export interface InstanceHealth {
    instancia: string;
    ultimo_evento: string | null;
    ultimo_estado: string | null;
    ultimo_restart: string | null;
    restarts_seguidos: number;
}

const TOUCH_THROTTLE_MS = 60_000;
const lastTouch = new Map<string, number>();

/**
 * Registra que a instancia entregou um evento ao webhook. Limitado a 1 escrita
 * por minuto por instancia para nao gerar carga no banco. Nunca lanca excecao.
 */
export async function touchInstanceEvent(instancia: string | undefined | null): Promise<void> {
    if (!instancia) return;
    const now = Date.now();
    if (now - (lastTouch.get(instancia) ?? 0) < TOUCH_THROTTLE_MS) return;
    lastTouch.set(instancia, now);

    try {
        await pg.raw(
            `INSERT INTO evolution_instance_health (instancia, ultimo_evento, restarts_seguidos, atualizado_em)
             VALUES ($1, now(), 0, now())
             ON CONFLICT (instancia) DO UPDATE
               SET ultimo_evento = now(), restarts_seguidos = 0, atualizado_em = now()`,
            [instancia]
        );
    } catch (error: any) {
        console.warn(`[evolution-health] Falha ao registrar evento de ${instancia}: ${error?.message}`);
    }
}

export async function getInstanceHealthMap(): Promise<Map<string, InstanceHealth>> {
    try {
        const rows = await pg.raw<InstanceHealth>(
            `SELECT instancia, ultimo_evento, ultimo_estado, ultimo_restart, restarts_seguidos
               FROM evolution_instance_health`
        );
        return new Map(rows.map((r) => [r.instancia, r]));
    } catch (error: any) {
        console.warn(`[evolution-health] Tabela indisponivel: ${error?.message}`);
        return new Map();
    }
}

/**
 * Reserva uma tentativa de reparo antes da chamada externa. O UPSERT
 * concorrente decide pelo relógio do banco, sem manter conexão ou transação
 * presa durante a operação na Evolution.
 */
export async function claimInstanceRestart(instancia: string, cooldownMinutes: number) {
    try {
        const rows = await pg.raw<{ restarts_seguidos: number }>(
            `INSERT INTO evolution_instance_health
               (instancia, ultimo_evento, ultimo_restart, restarts_seguidos, atualizado_em)
             VALUES ($1, now(), now(), 1, now())
             ON CONFLICT (instancia) DO UPDATE
               SET ultimo_restart = now(),
                   restarts_seguidos = evolution_instance_health.restarts_seguidos + 1,
                   atualizado_em = now()
               WHERE evolution_instance_health.ultimo_restart IS NULL
                  OR evolution_instance_health.ultimo_restart <= now() - ($2::int * interval '1 minute')
             RETURNING restarts_seguidos`,
            [instancia, cooldownMinutes],
        );
        if (rows.length === 0) return { outcome: 'cooldown' } as const;
        return { outcome: 'claimed', attempts: rows[0].restarts_seguidos } as const;
    } catch {
        console.warn('[evolution-health] Não foi possível reservar a tentativa de reparo');
        return { outcome: 'unavailable' } as const;
    }
}

/**
 * Salva apenas o estado observado, sem mudar a reserva de reparo.
 * Na primeira observação, usa "agora" como base de ultimo_evento.
 */
export async function saveInstanceState(instancia: string, estado: string): Promise<void> {
    try {
        await pg.raw(
            `INSERT INTO evolution_instance_health (instancia, ultimo_evento, ultimo_estado, atualizado_em)
             VALUES ($1, now(), $2, now())
             ON CONFLICT (instancia) DO UPDATE
               SET ultimo_estado = EXCLUDED.ultimo_estado,
                   atualizado_em = now()`,
            [instancia, estado],
        );
    } catch (error: any) {
        console.warn(`[evolution-health] Falha ao salvar estado de ${instancia}: ${error?.message}`);
    }
}
