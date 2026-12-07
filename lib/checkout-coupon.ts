import { pg } from '@/lib/postgres';
import { CUPONS_TABLE } from '@/lib/tables';
import { checkoutCents } from '@/lib/public-checkout-quote';
import { reportDateKey } from '@/lib/report-dates';

export class CheckoutCouponError extends Error {}

export function isCouponReservationUnavailable(error: unknown): boolean {
    return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ZC001';
}

export type CheckoutCouponPreview = { codigo: string; subtotal: number; desconto: number };

interface CouponRow {
    id: number | string;
    codigo: string;
    tipo: 'percentual' | 'valor_fixo';
    valor: number | string;
    valor_minimo_pedido: number | string | null;
    limite_uso: number | string | null;
    usos_atuais: number | string | null;
    reservados?: number | string;
    data_inicio: string | null;
    data_fim: string | null;
}

export async function getCouponForSubtotal(empresaId: number | string, code: string, subtotal: number) {
    const codigo = typeof code === 'string' ? code.trim().toUpperCase() : '';
    if (codigo.length < 3 || codigo.length > 20) {
        throw new CheckoutCouponError('Digite um código de cupom válido.');
    }
    const cents = checkoutCents(subtotal);
    if (cents === null) throw new CheckoutCouponError('Não foi possível conferir o valor dos itens.');
    const [coupon] = await pg.raw<CouponRow>(
        `SELECT c.id, c.codigo, c.tipo, c.valor, c.valor_minimo_pedido, c.limite_uso, c.usos_atuais,
                to_char(c.data_inicio::date, 'YYYY-MM-DD') AS data_inicio,
                to_char(c.data_fim::date, 'YYYY-MM-DD') AS data_fim,
                (SELECT COUNT(*) FROM pedidos p WHERE p.empresa_id = c.empresa_id
                  AND p.cupom_checkout_id = c.id AND p.cupom_checkout_estado = 'reservado') AS reservados
           FROM "${CUPONS_TABLE}" c
          WHERE c.empresa_id = $1 AND c.ativo = TRUE AND UPPER(c.codigo) = $2
          ORDER BY c.id LIMIT 1`,
        [empresaId, codigo],
    );
    if (!coupon) throw new CheckoutCouponError('Cupom não encontrado ou indisponível nesta loja.');
    if (Number(coupon.limite_uso) > 0) {
        const usados = Number(coupon.usos_atuais ?? 0);
        const limite = Number(coupon.limite_uso);
        if (usados >= limite) throw new CheckoutCouponError('Limite de uso do cupom atingido.');
        if (usados + Number(coupon.reservados ?? 0) >= limite) {
            throw new CheckoutCouponError('Os usos disponíveis deste cupom estão reservados em outros pedidos.');
        }
    }
    const today = reportDateKey();
    if (coupon.data_inicio && today < coupon.data_inicio) throw new CheckoutCouponError('Este cupom ainda não está válido.');
    if (coupon.data_fim && today > coupon.data_fim) throw new CheckoutCouponError('Este cupom expirou.');
    const minCents = checkoutCents(Number(coupon.valor_minimo_pedido ?? 0));
    if (minCents === null) throw new CheckoutCouponError('Este cupom está indisponível.');
    if (minCents > cents) {
        throw new CheckoutCouponError(`Valor mínimo dos itens para este cupom: R$ ${(minCents / 100).toFixed(2).replace('.', ',')}.`);
    }
    const valor = Number(coupon.valor);
    const rawDiscount = checkoutCents(coupon.tipo === 'percentual' ? (cents / 100) * valor / 100 : valor);
    if (rawDiscount === null) throw new CheckoutCouponError('Este cupom está indisponível.');
    // Mantém a regra vigente do checkout: cupom não deixa os itens abaixo de R$ 1.
    const desconto = Math.max(0, Math.min(rawDiscount, cents - 100)) / 100;
    if (desconto === 0) throw new CheckoutCouponError('Este cupom não gera desconto para o valor dos itens.');
    return { id: coupon.id, codigo, tipo: coupon.tipo, valor, desconto };
}
