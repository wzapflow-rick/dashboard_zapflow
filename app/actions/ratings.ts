'use server';

import { getMe } from '@/lib/session-server';
import { revalidatePath } from 'next/cache';
import { pg } from '@/lib/postgres';
import { getTrackingFulfillment } from '@/lib/order-tracking';
import { AVALIACOES_TABLE, CLIENTES_TABLE, PEDIDOS_TABLE } from '@/lib/tables';

export async function getClientByPhone(telefone: string): Promise<{ nome?: string; id?: number } | null> {
    try {
        const user = await getMe();
        if (!user?.empresaId) return null;

        const cleanPhone = telefone.replace(/\D/g, '');

        const client = await pg.findOne(CLIENTES_TABLE, {
            where: { empresa_id: user.empresaId, telefone: cleanPhone },
        }) as any;

        return client ? { nome: client.nome, id: client.id } : null;
    } catch (error) {
        console.error('getClientByPhone error:', error);
        return null;
    }
}

type RatingOrder = Parameters<typeof getTrackingFulfillment>[0];

const RATING_ORDER_FIELDS = 'tipo_entrega, endereco_entrega, bairro_entrega, itens';
const shouldRateDelivery = (order: RatingOrder) => getTrackingFulfillment(order) === 'delivery';
const validId = (id: number) => Number.isSafeInteger(id) && id > 0;
const validScore = (score: unknown): score is number =>
    typeof score === 'number' && Number.isInteger(score) && score >= 1 && score <= 5;

export async function getRatingOrderOptions(empresaId: number, pedidoId: number) {
    if (!validId(empresaId) || !validId(pedidoId)) return null;
    const [order] = await pg.raw<RatingOrder>(
        `SELECT ${RATING_ORDER_FIELDS} FROM "${PEDIDOS_TABLE}" WHERE id = $1 AND empresa_id = $2`,
        [pedidoId, empresaId],
    );
    return order ? { avaliar_entrega: shouldRateDelivery(order) } : null;
}

export interface Rating {
    id?: number;
    pedido_id: number;
    empresa_id: number;
    telefone_cliente: string;
    nota_comida: number;
    nota_entrega: number | null;
    comentario?: string;
    created_at?: string;
}

export async function createRating(data: {
    pedido_id: number;
    empresa_id: number;
    telefone_cliente: string;
    nota_comida: number;
    nota_entrega?: number | null;
    comentario?: string | null;
}) {
    const { pedido_id, empresa_id, telefone_cliente, nota_comida, nota_entrega, comentario } = data;
    if (!validId(pedido_id) || !validId(empresa_id)) {
        return { success: false as const, code: 'invalid_order' as const, error: 'Pedido inválido para avaliação.' };
    }

    try {
        const client = await pg.getClient();
        let saved: Rating | undefined;
        try {
            await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
            // Serializa os envios pelo pedido real, inclusive em instâncias diferentes.
            // O INSERT é uma segunda instrução para enxergar o commit do envio anterior.
            const { rows: [order] } = await client.query<RatingOrder>(
                `SELECT ${RATING_ORDER_FIELDS} FROM "${PEDIDOS_TABLE}" WHERE id = $1 AND empresa_id = $2 FOR NO KEY UPDATE`,
                [pedido_id, empresa_id],
            );
            if (!order) {
                await client.query('ROLLBACK');
                return { success: false as const, code: 'invalid_order' as const, error: 'Pedido inválido para avaliação.' };
            }

            const rateDelivery = shouldRateDelivery(order);
            if (!validScore(nota_comida) || (rateDelivery && !validScore(nota_entrega))) {
                await client.query('ROLLBACK');
                return { success: false as const, code: 'invalid_rating' as const, error: 'Informe as notas de 1 a 5.' };
            }

            const { rows } = await client.query<Rating>(
                `INSERT INTO "${AVALIACOES_TABLE}"
                    (pedido_id, empresa_id, telefone_cliente, nota_comida, nota_entrega, comentario)
                 SELECT $1, $2, $3, $4, $5, $6
                 WHERE NOT EXISTS (SELECT 1 FROM "${AVALIACOES_TABLE}" WHERE pedido_id = $1 AND empresa_id = $2)
                 RETURNING *`,
                [pedido_id, empresa_id, telefone_cliente, nota_comida, rateDelivery ? nota_entrega : null, comentario ?? null],
            );
            saved = rows[0];
            await client.query('COMMIT');
        } catch (error) {
            await client.query('ROLLBACK');
            throw error;
        } finally {
            client.release();
        }

        if (!saved) {
            return { success: false as const, code: 'already_rated' as const, error: 'Este pedido já foi avaliado.' };
        }
        revalidatePath('/dashboard/customers');
        return { success: true as const, data: saved };
    } catch (error) {
        console.error('createRating error:', error);
        return { success: false as const, code: 'save_failed' as const, error: 'Erro ao salvar avaliação' };
    }
}

export async function getRatingsByEmpresa(): Promise<Rating[]> {
    try {
        const user = await getMe();
        if (!user?.empresaId) return [];

        const data = await pg.list(AVALIACOES_TABLE, {
            where: { empresa_id: user.empresaId },
            sort: '-created_at',
            limit: 100,
        });

        return (data.list || []).map((r: any) => ({
            id: r.id,
            pedido_id: r.pedido_id,
            empresa_id: r.empresa_id,
            telefone_cliente: r.telefone_cliente,
            nota_comida: r.nota_comida,
            nota_entrega: r.nota_entrega,
            comentario: r.comentario,
            created_at: r.created_at
        }));
    } catch (error) {
        console.error('getRatingsByEmpresa error:', error);
        return [];
    }
}

export async function getAverageRatings(empresaId: number) {
    try {
        const data = await pg.list<Rating>(AVALIACOES_TABLE, {
            where: { empresa_id: empresaId },
            limit: 500,
        });
        const ratings = data.list || [];

        if (ratings.length === 0) return null;

        const totalComida = ratings.reduce((sum: number, r: any) => sum + (r.nota_comida || 0), 0);
        const deliveryScores = ratings.map(rating => rating.nota_entrega).filter(validScore);
        const totalEntrega = deliveryScores.reduce((sum, score) => sum + score, 0);

        return {
            media_comida: (totalComida / ratings.length).toFixed(1),
            media_entrega: deliveryScores.length ? (totalEntrega / deliveryScores.length).toFixed(1) : null,
            total_avaliacoes: ratings.length,
            notas_comida: ratings.reduce((acc: any, r: any) => {
                acc[r.nota_comida] = (acc[r.nota_comida] || 0) + 1;
                return acc;
            }, {}),
            notas_entrega: deliveryScores.reduce<Record<number, number>>((acc, score) => {
                acc[score] = (acc[score] || 0) + 1;
                return acc;
            }, {})
        };
    } catch (error) {
        console.error('getAverageRatings error:', error);
        return null;
    }
}

export async function getRatingByOrder(orderId: number) {
    try {
        const result = await pg.findOne(AVALIACOES_TABLE, {
            where: { pedido_id: orderId },
        });
        return result || null;
    } catch (error) {
        console.error('getRatingByOrder error:', error);
        return null;
    }
}
