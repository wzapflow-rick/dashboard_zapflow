import type { PoolClient } from 'pg';
import { pg } from '@/lib/postgres';
import { reportDateKey, shiftReportDate } from '@/lib/report-dates';
import type { DeliveryForReview, DeliveryReviewReason } from '@/lib/driver-settlement-review';

export type SettlementPeriod = 'hoje' | 'semana' | 'mes';

const DAYS: Record<SettlementPeriod, number> = { hoje: 1, semana: 7, mes: 30 };
const HISTORY_TIME = `CASE WHEN pg_typeof(h.entregue_em) = 'timestamp without time zone'::regtype
    THEN h.entregue_em::timestamp AT TIME ZONE 'UTC' ELSE h.entregue_em::timestamptz END`;

interface Delivery {
    pedido_id: number;
    entregador_id: number;
    comissao: string | number | null;
    instante: string;
    dia: string;
    duplicado: string;
    dia_pago_legado: boolean;
    ultimo_acerto: string | null;
    valor_quitado: string | null;
}

type Driver = { id: number; nome: string; telefone: string | null; veiculo: string | null; sem_historico: number; pedidos_sem_historico: number[] | null };

export class SettlementConflict extends Error {}

export function isSettlementPeriod(value: unknown): value is SettlementPeriod {
    return typeof value === 'string' && Object.hasOwn(DAYS, value);
}

function cents(value: unknown): number | null {
    if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return null;
    const result = Math.round(Number(value) * 100);
    return Number.isSafeInteger(result) && result >= 0 ? result : null;
}

async function listDeliveries(empresaId: number, periodo: SettlementPeriod, driverId: number | null, client?: PoolClient) {
    const today = reportDateKey();
    const sql = `WITH deliveries AS (
        SELECT DISTINCT ON (h.pedido_id) h.pedido_id, h.entregador_id, h.comissao,
               (${HISTORY_TIME}) AS instante,
               COUNT(*) OVER (PARTITION BY h.pedido_id) AS duplicado
          FROM historico_entregas h
          JOIN pedidos p ON p.id = h.pedido_id AND p.empresa_id = h.empresa_id
                         AND p.entregador_id = h.entregador_id AND p.status = 'finalizado'
         WHERE h.empresa_id = $1 AND h.entregue_em IS NOT NULL AND h.status = 'entregue'
           AND ($4::int IS NULL OR h.entregador_id = $4)
         ORDER BY h.pedido_id, h.entregue_em DESC
    )
    SELECT h.*, to_char(h.instante AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD') AS dia,
           NULLIF(to_jsonb(d)->>'ultimo_acerto_data', '') AS ultimo_acerto,
           a.valor_comissao AS valor_quitado,
           EXISTS (
             SELECT 1 FROM comissoes_entregadores c
              WHERE c.empresa_id = d.empresa_id AND c.entregador_id = d.id
                AND c.data = (h.instante AT TIME ZONE 'UTC')::date AND c.comissao_paga IS TRUE
           ) AS dia_pago_legado
      FROM deliveries h
      JOIN entregadores d ON d.id = h.entregador_id AND d.empresa_id = $1
      LEFT JOIN acertos_entregas_itens a ON a.empresa_id = $1 AND a.pedido_id = h.pedido_id
     WHERE h.instante >= ($2::date::timestamp AT TIME ZONE 'America/Sao_Paulo')
       AND h.instante < ($3::date::timestamp AT TIME ZONE 'America/Sao_Paulo')
       AND h.instante <= CURRENT_TIMESTAMP`;
    const params = [empresaId, shiftReportDate(today, 1 - DAYS[periodo]), shiftReportDate(today, 1), driverId];
    return (client ? await client.query<Delivery>(sql, params) : await pg.query<Delivery>(sql, params)).rows;
}

function classify(delivery: Delivery) {
    const paid = cents(delivery.valor_quitado);
    if (paid !== null) return { state: 'quitado' as const, cents: paid };
    const amount = cents(delivery.comissao);
    const legacy = delivery.ultimo_acerto;
    let mayBeLegacy = false;
    if (legacy) {
        if (/^\d{4}-\d{2}-\d{2}$/.test(legacy)) {
            // Registro só com dia: não sabemos em que momento as entregas foram pagas.
            mayBeLegacy = delivery.dia <= legacy;
        } else {
            // A ação antiga gravava new Date().toISOString(), inclusive em colunas sem fuso.
            const time = Date.parse(/(?:Z|[+-]\d{2}:\d{2})$/i.test(legacy) ? legacy : legacy + 'Z');
            mayBeLegacy = !Number.isFinite(time) || new Date(delivery.instante).getTime() <= time;
        }
    }
    const motivos: DeliveryReviewReason[] = [];
    if (amount === null) motivos.push('comissao_ausente');
    if (Number(delivery.duplicado) !== 1) motivos.push('registro_duplicado');
    if (delivery.dia_pago_legado) motivos.push('comissao_diaria_legada');
    if (mayBeLegacy) motivos.push('acerto_legado');
    if (motivos.length) return { state: 'revisar' as const, cents: 0, motivos };

    const value = amount ?? 0;
    return { state: value > 0 ? 'pendente' as const : 'sem_comissao' as const, cents: value };
}

export async function readDriverSettlements(empresaId: number, periodo: SettlementPeriod) {
    const [{ rows: drivers }, deliveries] = await Promise.all([
        pg.query<Driver>(`SELECT d.id, d.nome, d.telefone, d.veiculo,
                                   sem.total AS sem_historico, sem.ids AS pedidos_sem_historico
            FROM entregadores d
            CROSS JOIN LATERAL (
                SELECT COALESCE(MAX(missing.total), 0)::int AS total, ARRAY_AGG(missing.id ORDER BY missing.id DESC) AS ids
                  FROM (
                    SELECT p.id, COUNT(*) OVER () AS total FROM pedidos p
                     WHERE p.empresa_id = d.empresa_id AND p.entregador_id = d.id
                       AND p.status = 'finalizado' AND p.tipo_entrega IN ('delivery', 'entrega')
                       AND NOT EXISTS (SELECT 1 FROM historico_entregas h
                         WHERE h.empresa_id = p.empresa_id AND h.pedido_id = p.id AND h.entregador_id = d.id
                           AND h.status = 'entregue' AND h.entregue_em IS NOT NULL)
                     ORDER BY p.id DESC LIMIT 100
                  ) missing
            ) sem
            WHERE d.empresa_id = $1 ORDER BY d.nome, d.id`, [empresaId]),
        listDeliveries(empresaId, periodo, null),
    ]);
    const groups = new Map<number, Delivery[]>();
    for (const delivery of deliveries) {
        const group = groups.get(delivery.entregador_id) ?? [];
        group.push(delivery);
        groups.set(delivery.entregador_id, group);
    }
    return drivers.map(driver => {
        const rows = groups.get(driver.id) ?? [];
        const ids: number[] = [];
        let pending = 0;
        let paid = 0;
        const review: DeliveryForReview[] = [];
        let settledCount = 0;
        for (const row of rows) {
            const result = classify(row);
            if (result.state === 'quitado') {
                paid += result.cents;
                settledCount++;
            } else if (result.state === 'pendente') {
                pending += result.cents;
                ids.push(row.pedido_id);
            } else if (result.state === 'revisar') {
                review.push({ pedido_id: row.pedido_id, dia: row.dia, motivos: result.motivos });
            }
        }
        return {
            entregador_id: driver.id, entregador_nome: driver.nome, telefone: driver.telefone, veiculo: driver.veiculo,
            quantidade_entregas: rows.length, quantidade_quitadas: settledCount, quantidade_revisao: review.length,
            pedidos_revisao: review.sort((a, b) => b.dia.localeCompare(a.dia) || b.pedido_id - a.pedido_id),
            sem_historico: driver.sem_historico, pedidos_sem_historico: driver.pedidos_sem_historico ?? [],
            pedidos_pendentes: ids.sort((a, b) => a - b), valor_total: pending / 100, pago_valor: paid / 100,
        };
    });
}

export async function registerDriverSettlement(
    empresaId: number, driverId: number, periodo: SettlementPeriod, orderIds: number[], expectedValue: number,
) {
    const client = await pg.getClient();
    try {
        await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
        const { rows: [driver] } = await client.query(
            'SELECT id FROM entregadores WHERE empresa_id = $1 AND id = $2 FOR UPDATE', [empresaId, driverId],
        );
        if (!driver) throw new SettlementConflict('Entregador não encontrado nesta loja.');
        // O lock do entregador também é usado na conclusão de uma entrega.
        const deliveries = await listDeliveries(empresaId, periodo, driverId, client);
        const byOrder = new Map(deliveries.map(d => [d.pedido_id, d]));
        let total = 0;
        const amounts = orderIds.map(id => {
            const delivery = byOrder.get(id);
            const current = delivery && classify(delivery);
            if (current?.state !== 'pendente') {
                throw new SettlementConflict('As entregas selecionadas mudaram. Atualize o período antes de registrar.');
            }
            total += current.cents;
            return (current.cents / 100).toFixed(2);
        });
        if (total !== cents(expectedValue) || total <= 0) {
            throw new SettlementConflict('O valor do acerto mudou. Confira o valor atualizado antes de registrar.');
        }
        await client.query(
            `INSERT INTO acertos_entregas_itens (empresa_id, pedido_id, entregador_id, valor_comissao)
             SELECT $1, p.pedido_id, $2, p.valor FROM unnest($3::int[], $4::numeric[]) p(pedido_id, valor)`,
            [empresaId, driverId, orderIds, amounts],
        );
        await client.query('COMMIT');
        return { valor: total / 100, quantidade: orderIds.length };
    } catch (error) {
        await client.query('ROLLBACK');
        throw error;
    } finally {
        client.release();
    }
}
