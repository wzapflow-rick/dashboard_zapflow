'use server';

import { revalidatePath } from 'next/cache';
import { getMe, requireAdmin } from '@/lib/session-server';
import { CouponSchema } from '@/lib/validations';
import { logAction } from '@/lib/audit';
import { CheckoutCouponError, getCouponForSubtotal } from '@/lib/checkout-coupon';
import { pg } from '@/lib/postgres';
import { CUPONS_TABLE } from '@/lib/tables';

export interface Coupon {
    id: number | string;
    codigo: string;
    tipo: 'percentual' | 'valor_fixo';
    valor: number;
    valor_minimo_pedido: number;
    limite_uso?: number | null;
    usos_atuais: number;
    data_inicio?: string | null;
    data_fim?: string | null;
    ativo: boolean;
    empresa_id: number | string;
}

function requireCouponId(value: number | string) {
    const id = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
    if (typeof id !== 'number' || !Number.isInteger(id) || id < 1 || id > 2147483647) {
        throw new Error('Cupom inválido');
    }
    return id;
}

export async function getCoupons(): Promise<Coupon[]> {
    try {
        const user = await getMe();
        if (!user?.empresaId) return [];

        // DATE representa um dia, não um instante no fuso horário do servidor.
        const rows = await pg.raw<Coupon>(
            `SELECT id, empresa_id, codigo, tipo, valor, valor_minimo_pedido, limite_uso, usos_atuais, ativo,
                    to_char(data_inicio::date, 'YYYY-MM-DD') AS data_inicio,
                    to_char(data_fim::date, 'YYYY-MM-DD') AS data_fim
               FROM "${CUPONS_TABLE}" WHERE empresa_id = $1 ORDER BY id DESC LIMIT 1000`,
            [user.empresaId],
        );
        return rows.map(c => ({ ...c, valor: Number(c.valor), valor_minimo_pedido: Number(c.valor_minimo_pedido) }));
    } catch (error) {
        console.error('getCoupons error:', error);
        return [];
    }
}

export async function upsertCoupon(couponData: any) {
    try {
        const user = await requireAdmin();

        const validated = CouponSchema.safeParse(couponData);
        if (!validated.success) {
            const errorMsg = validated.error.issues.map((issue: any) => issue.message).join(', ');
            throw new Error(`Dados inválidos: ${errorMsg}`);
        }

        const { id: requestedId, codigo, tipo, valor, valor_minimo_pedido, limite_uso,
            data_inicio, data_fim, ativo } = validated.data;
        const id = requestedId === undefined ? undefined : requireCouponId(requestedId);

        const existingCoupon = await pg.findOne<Coupon>(CUPONS_TABLE, {
            where: { empresa_id: user.empresaId, codigo },
        });

        if (existingCoupon && (id === undefined || requireCouponId(existingCoupon.id) !== id)) {
            throw new Error('Já existe um cupom com este código');
        }

        let result;
        if (id !== undefined) {
            // Aplica o escopo da sessão na própria mutação e preserva o contador de resgates.
            [result] = await pg.raw<Coupon>(
                `UPDATE "${CUPONS_TABLE}"
                    SET codigo = $1, tipo = $2, valor = $3, valor_minimo_pedido = $4,
                        limite_uso = $5, data_inicio = $6, data_fim = $7, ativo = $8
                  WHERE id = $9 AND empresa_id = $10
                  RETURNING *`,
                [codigo, tipo, valor, valor_minimo_pedido, limite_uso ?? null, data_inicio, data_fim, ativo, id, user.empresaId],
            );
            if (!result) throw new Error('Cupom não encontrado');
            await logAction('UPDATE_CUPOM', `Cupom atualizado: ${codigo}`);
        } else {
            result = await pg.create(CUPONS_TABLE, {
                codigo, tipo, valor, valor_minimo_pedido, limite_uso: limite_uso ?? null,
                data_inicio, data_fim, ativo, empresa_id: user.empresaId, usos_atuais: 0,
            });
            await logAction('CREATE_CUPOM', `Novo cupom criado: ${codigo}`);
        }

        revalidatePath('/dashboard/settings');
        return { success: true, data: result };
    } catch (error: any) {
        console.error('upsertCoupon error:', error);
        // Retorna o erro (em vez de lancar) para a mensagem real chegar a UI,
        // ja que em producao o Next.js oculta erros lancados em server actions.
        return { success: false, error: error.message || 'Erro ao salvar cupom' };
    }
}

export async function deleteCoupon(id: number | string) {
    try {
        const user = await requireAdmin();
        const couponId = requireCouponId(id);

        const [deleted] = await pg.raw<{ id: number }>(
            `DELETE FROM "${CUPONS_TABLE}" WHERE id = $1 AND empresa_id = $2 RETURNING id`,
            [couponId, user.empresaId],
        );
        if (!deleted) throw new Error('Cupom não encontrado');

        await logAction('DELETE_CUPOM', `Cupom ID ${deleted.id} deletado`);
        revalidatePath('/dashboard/settings');
        return { success: true };
    } catch (error: any) {
        console.error('deleteCoupon error:', error);
        throw new Error(error.message || 'Erro ao deletar cupom');
    }
}

export async function validateCoupon(codigo: string, valorPedido: number) {
    try {
        const user = await getMe();
        if (!user?.empresaId) return { valid: false, error: 'Não autorizado' };
        const cupom = await getCouponForSubtotal(user.empresaId, codigo, valorPedido);
        return { valid: true, cupom };
    } catch (error) {
        return { valid: false, error: error instanceof CheckoutCouponError ? error.message : 'Erro ao validar cupom' };
    }
}

export async function getCouponStats() {
    try {
        const user = await getMe();
        if (!user?.empresaId) return null;

        const coupons = await getCoupons();

        return {
            totalCoupons: coupons.length,
            activeCoupons: coupons.filter(c => c.ativo).length,
            totalUsage: coupons.reduce((sum, c) => sum + (c.usos_atuais || 0), 0),
            coupons: coupons.slice(0, 5)
        };
    } catch (error) {
        console.error('getCouponStats error:', error);
        return null;
    }
}
