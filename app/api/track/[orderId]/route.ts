import { NextResponse } from 'next/server';
import { isOrderOnRoute } from '@/lib/order-fulfillment';
import { pg } from '@/lib/postgres';
import { getTrackingFulfillment, isTrackingToken } from '@/lib/order-tracking';

const NO_STORE = { 'Cache-Control': 'no-store' };

/**
 * Rastreio publico do pedido.
 * - /track/<token>: visao completa para quem recebeu o link (sem nome do
 *   cliente nem telefone do entregador).
 * - /track/<id numerico>: links antigos. Como o ID e sequencial e qualquer um
 *   pode tentar outros numeros, devolve apenas o status, sem dados pessoais.
 */
export async function GET(
    _request: Request,
    { params }: { params: Promise<{ orderId: string }> }
) {
    try {
        const { orderId: identificador } = await params;

        if (isTrackingToken(identificador)) {
            const rows = await pg.raw<any>(
                // data_agendamento é TIMESTAMP sem fuso, no relógio de Brasília.
                // Leia como texto para evitar a conversão automática do driver pg.
                `SELECT p.*, to_jsonb(p)->>'data_agendamento' AS horario_agendado_local
                   FROM pedidos p WHERE p.token_rastreio = $1 LIMIT 1`,
                [identificador]
            );
            const order = rows[0];
            if (!order) {
                return NextResponse.json({ error: 'Pedido não encontrado' }, { status: 404, headers: NO_STORE });
            }

            const fulfillment = getTrackingFulfillment(order);
            let driver: { nome: string; veiculo: string } | undefined;
            if (fulfillment === 'delivery' && order.entregador_id && isOrderOnRoute(order.status)) {
                [driver] = await pg.raw<{ nome: string; veiculo: string }>(
                    'SELECT nome, veiculo FROM entregadores WHERE id = $1 AND empresa_id = $2 LIMIT 1',
                    [order.entregador_id, order.empresa_id],
                ).catch(() => []);
            }

            return NextResponse.json({
                id: order.id,
                limitado: false,
                status: order.status,
                tipo_entrega: fulfillment,
                ...(order.status === 'agendado' ? { horario_agendado_local: order.horario_agendado_local ?? null } : {}),
                endereco_entrega: order.endereco_entrega,
                bairro_entrega: order.bairro_entrega,
                taxa_entrega: order.taxa_entrega,
                subtotal: order.subtotal,
                desconto: order.desconto,
                valor_total: order.valor_total,
                forma_pagamento: order.forma_pagamento,
                itens: order.itens,
                criado_em: order.criado_em,
                tem_entregador: !!driver,
                entregador_nome: driver?.nome || null,
                entregador_veiculo: driver?.veiculo || null,
            }, { headers: NO_STORE });
        }

        if (!/^\d{1,12}$/.test(identificador)) {
            return NextResponse.json({ error: 'Link de rastreio inválido' }, { status: 400, headers: NO_STORE });
        }

        const order = await pg.findById('pedidos', Number(identificador)) as any;
        if (!order) {
            return NextResponse.json({ error: 'Pedido não encontrado' }, { status: 404, headers: NO_STORE });
        }

        return NextResponse.json({
            id: order.id,
            limitado: true,
            status: order.status,
            tipo_entrega: getTrackingFulfillment(order),
            criado_em: order.criado_em,
        }, { headers: NO_STORE });
    } catch (error) {
        console.error('Erro ao rastrear pedido:', error);
        return NextResponse.json({ error: 'Erro ao processar solicitação' }, { status: 500, headers: NO_STORE });
    }
}
