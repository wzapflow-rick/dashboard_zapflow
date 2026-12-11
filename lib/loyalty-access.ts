import type { PoolClient } from 'pg';
import { getPlanAccess } from '@/lib/plan-access';
import { pg } from '@/lib/postgres';

export class CheckoutLoyaltyUnavailable extends Error {
    constructor() {
        super('Os pontos não estão mais disponíveis. Continue sem o desconto por pontos.');
    }
}

type PlanRow = {
    planos: string | null;
    bloqueado: boolean | null;
    assinatura_plano: string | null;
    assinatura_status: string | null;
};

// A empresa vem da sessão, do cardápio resolvido ou do pedido carregado no servidor.
export async function hasCompanyLoyalty(empresaId: number, client?: PoolClient) {
    const sql = `SELECT e.planos, e.bloqueado, a.plano AS assinatura_plano, a.status AS assinatura_status
          FROM empresas e
          LEFT JOIN LATERAL (
             SELECT plano, status FROM assinaturas WHERE empresa_id = e.id ORDER BY id DESC LIMIT 1
          ) a ON TRUE
         WHERE e.id = $1`;
    const { rows: [row] } = client
        ? await client.query<PlanRow>(sql, [empresaId])
        : await pg.query<PlanRow>(sql, [empresaId]);
    if (!row || row.bloqueado) return false;
    const plan = row.assinatura_status === 'authorized' ? row.assinatura_plano : row.planos || row.assinatura_plano;
    return getPlanAccess(plan).features.loyalty;
}
