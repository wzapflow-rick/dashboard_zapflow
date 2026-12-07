import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { pg } from '@/lib/postgres';

interface OrderAttempt {
    companyId: number;
    key: string;
    hash: string;
}

interface StoredOrder {
    id: number;
    hash_reenvio?: string | null;
    taxa_entrega?: string | number | null;
    [field: string]: unknown;
}

export function orderAttempt(companyId: number, key: string | undefined, input: unknown): OrderAttempt | null {
    if (key === undefined) return null; // Clientes de uma versão anterior ainda podem concluir pedidos.
    if (!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(key)) {
        throw new Error('Tentativa de pedido inválida. Atualize a tela e tente novamente.');
    }
    return { companyId, key, hash: createHash('sha256').update(JSON.stringify(input)).digest('hex') };
}

const FIND_ATTEMPT = 'SELECT * FROM pedidos WHERE empresa_id = $1 AND chave_reenvio = $2';

function verifyPayload(order: StoredOrder, attempt: OrderAttempt): StoredOrder {
    if (order.hash_reenvio !== attempt.hash) {
        throw new Error('Já existe um pedido confirmado nesta tentativa com os dados anteriores. Confira o pedido antes de alterar e enviar de novo.');
    }
    return order;
}

export async function findSubmittedOrder(attempt: OrderAttempt | null): Promise<StoredOrder | null> {
    if (!attempt) return null;
    const { rows } = await pg.query<StoredOrder>(FIND_ATTEMPT, [attempt.companyId, attempt.key]);
    return rows[0] ? verifyPayload(rows[0], attempt) : null;
}

export async function insertSubmittedOrder(
    payload: Record<string, unknown>,
    attempt: OrderAttempt | null,
    onInsert?: (client: PoolClient, order: StoredOrder) => Promise<void>,
): Promise<{ order: StoredOrder; created: boolean }> {
    if (!attempt && !onInsert) return { order: await pg.create<StoredOrder>('pedidos', payload), created: true };

    const client = await pg.getClient();
    try {
        await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
        // As colunas vêm do payload montado pelas ações de servidor, não do cliente.
        const values = attempt ? { ...payload, chave_reenvio: attempt.key, hash_reenvio: attempt.hash } : payload;
        const fields = Object.keys(values);
        const columns = fields.map(field => '"' + field.replaceAll('"', '""') + '"').join(', ');
        const params = fields.map((_, i) => '$' + (i + 1)).join(', ');
        const conflictClause = attempt
            ? 'ON CONFLICT (empresa_id, chave_reenvio) WHERE chave_reenvio IS NOT NULL DO NOTHING'
            : '';
        const result = await client.query<StoredOrder>(
            'INSERT INTO pedidos (' + columns + ') VALUES (' + params + ') ' + conflictClause + ' RETURNING *',
            Object.values(values),
        );
        const created = !!result.rows[0];
        let order = result.rows[0];
        if (!created && attempt) {
            // A inserção concorrente pode ter acabado de completar enquanto esta aguardava o índice.
            const existing = await client.query<StoredOrder>(FIND_ATTEMPT, [attempt.companyId, attempt.key]);
            if (existing.rows[0]) order = verifyPayload(existing.rows[0], attempt);
        }
        if (!order) throw new Error('Não foi possível recuperar este pedido. Tente novamente.');
        if (created && onInsert) await onInsert(client, order);
        await client.query('COMMIT');
        return { order, created };
    } catch (error) {
        await client.query('ROLLBACK');
        throw error;
    } finally {
        client.release();
    }
}
