import { pg } from '@/lib/postgres';
import type { PoolClient } from 'pg';
import type { StoreOnlinePaymentOptions } from '@/lib/menu-payment-options';

export const STORE_PAYMENT_UNAVAILABLE = 'O pagamento online nesta forma está indisponível para esta loja. Escolha outra opção ou fale com a loja.';

type StorePaymentRecord = {
    mp_access_token?: string | null;
    mp_public_key?: string | null;
    mp_user_id?: string | number | null;
};

export async function readStorePaymentRecord(empresaId: number, client?: Pick<PoolClient, 'query'>) {
    if (client) {
        const { rows: [row] } = await client.query<StorePaymentRecord>(
            `SELECT mp_access_token, mp_public_key, mp_user_id FROM pagamentos_config
             WHERE empresa_id = $1 LIMIT 1`, [empresaId],
        );
        return row ?? null;
    }
    return pg.findOne<StorePaymentRecord>('pagamentos_config', {
        fields: ['mp_access_token', 'mp_public_key', 'mp_user_id'],
        where: { empresa_id: empresaId },
    });
}

export function storePaymentCredentials(row: Awaited<ReturnType<typeof readStorePaymentRecord>>) {
    const accessToken = row?.mp_access_token?.trim();
    return accessToken ? { accessToken, publicKey: row?.mp_public_key?.trim() || '' } : null;
}

export async function getStorePaymentCredentials(empresaId: number) {
    return storePaymentCredentials(await readStorePaymentRecord(empresaId));
}

export function storeOnlinePaymentOptions(
    credentials: ReturnType<typeof storePaymentCredentials>,
): StoreOnlinePaymentOptions {
    return { pix: !!credentials, cartao: !!credentials?.publicKey };
}

export async function getStoreOnlinePaymentOptions(empresaId?: number): Promise<StoreOnlinePaymentOptions> {
    try {
        return storeOnlinePaymentOptions(empresaId ? await getStorePaymentCredentials(empresaId) : null);
    } catch {
        return storeOnlinePaymentOptions(null);
    }
}
