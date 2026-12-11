import { pg } from '@/lib/postgres';
import { PIX_AWAITING_PROVIDER } from '@/lib/integrated-pix';
import { PIX_CREATION_PENDING, PIX_RESERVATION_RELEASED, PIX_RESERVATION_RENEWING } from '@/lib/pix-reservation-state';

type MercadoPagoAccount = {
    userId: string;
    accessToken: string;
    publicKey: string | null;
    refreshToken: string | null;
};

/** Troca a conta da loja sem sobrescrever credenciais necessárias para pagamentos em aberto. */
export async function saveMercadoPagoAccount(
    empresaId: number,
    account: MercadoPagoAccount,
): Promise<'saved' | 'mp_pause_required' | 'mp_payments_pending'> {
    const client = await pg.getClient();
    try {
        await client.query('BEGIN');
        // Serializa trocas simultâneas para a mesma loja com a alteração da opção de cobrança.
        const { rows: [company] } = await client.query<{ pagamento_integrado: boolean | null }>(
            'SELECT pagamento_integrado FROM empresas WHERE id = $1 FOR UPDATE', [empresaId],
        );
        if (!company) throw new Error('Loja não encontrada');
        const { rows: configs } = await client.query<{ mp_user_id: string | null }>(
            'SELECT mp_user_id FROM pagamentos_config WHERE empresa_id = $1 LIMIT 2', [empresaId],
        );
        if (configs.length > 1) throw new Error('Configuração duplicada');
        const current = configs[0];

        if (String(current?.mp_user_id ?? '') !== account.userId) {
            if (current && company.pagamento_integrado !== false) {
                await client.query('ROLLBACK');
                return 'mp_pause_required';
            }
            const { rowCount } = await client.query(
                `SELECT 1 FROM pedidos WHERE empresa_id = $1
                  AND status_pagamento IS DISTINCT FROM 'aprovado'
                  AND (
                    status IN ('pagamento_pendente', 'aguardando_pagamento')
                    OR status_pagamento IN ($2, $3, $4)
                    OR (NULLIF(BTRIM(payment_id::text), '') IS NOT NULL
                        AND COALESCE(status_pagamento, '') NOT IN ('rejeitado', $5))
                  )
                  LIMIT 1`,
                [empresaId, PIX_CREATION_PENDING, PIX_RESERVATION_RENEWING, PIX_AWAITING_PROVIDER, PIX_RESERVATION_RELEASED],
            );
            if (rowCount) {
                await client.query('ROLLBACK');
                return 'mp_payments_pending';
            }
        }

        const values = [empresaId, account.accessToken, account.publicKey, account.userId, account.refreshToken];
        if (current) {
            await client.query(
                `UPDATE pagamentos_config
                 SET mp_access_token = $2, mp_public_key = $3, mp_user_id = $4, mp_refresh_token = $5
                 WHERE empresa_id = $1`, values,
            );
        } else {
            await client.query(
                `INSERT INTO pagamentos_config (empresa_id, mp_access_token, mp_public_key, mp_user_id, mp_refresh_token)
                 VALUES ($1, $2, $3, $4, $5)`, values,
            );
        }
        await client.query('COMMIT');
        return 'saved';
    } catch (error) {
        await client.query('ROLLBACK');
        throw error;
    } finally {
        client.release();
    }
}
