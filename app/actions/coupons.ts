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

        const existingCoupon = await pg.findOne(CUPONS_TABLE, {
            where: { empresa_id: user.empresaId, codigo: validated.data.codigo },
        }) as any;

        if (existingCoupon && existingCoupon.id !== couponData.id) {
            throw new Error('Já existe um cupom com este código');
        }

        const payload = {
            ...validated.data,
            empresa_id: user.empresaId,
            limite_uso: validated.data.limite_uso ?? null,
        };

        let result;
        if (couponData.id || existingCoupon?.id) {
            const id = couponData.id || existingCoupon.id;
            result = await pg.update(CUPONS_TABLE, { ...payload, id });
            await logAction('UPDATE_CUPOM', `Cupom atualizado: ${validated.data.codigo}`);
        } else {
            payload.usos_atuais = 0;
            result = await pg.create(CUPONS_TABLE, payload);
            await logAction('CREATE_CUPOM', `Novo cupom criado: ${validated.data.codigo}`);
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
        await requireAdmin();

        await pg.delete(CUPONS_TABLE, id);

        await logAction('DELETE_CUPOM', `Cupom ID ${id} deletado`);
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
