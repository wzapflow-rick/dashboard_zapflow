import { NextResponse } from 'next/server';
import { getMe } from '@/lib/session-server';
import { isSettlementPeriod, readDriverSettlements, registerDriverSettlement, SettlementConflict } from '@/lib/driver-settlements';

const PERFIS_COM_ACESSO = ['admin', 'gerente'];

async function getEmpresaAutorizada(): Promise<number | null> {
    const user = await getMe();
    const empresaId = Number(user?.empresaId);
    return Number.isSafeInteger(empresaId) && empresaId > 0 && PERFIS_COM_ACESSO.includes(user?.role ?? '') ? empresaId : null;
}

export async function GET(request: Request) {
    try {
        const empresaId = await getEmpresaAutorizada();
        if (!empresaId) return NextResponse.json({ error: 'Não autorizado' }, { status: 401 });
        const { searchParams } = new URL(request.url);
        const requested = searchParams.get('empresaId');
        const periodo = searchParams.get('periodo') || 'hoje';
        if (requested && Number(requested) !== empresaId) return NextResponse.json({ error: 'Acesso negado' }, { status: 403 });
        if (!isSettlementPeriod(periodo)) return NextResponse.json({ error: 'Período inválido' }, { status: 400 });

        const drivers = await readDriverSettlements(empresaId, periodo);
        const totals = drivers.reduce((acc, driver) => ({
            entregas: acc.entregas + driver.quantidade_entregas,
            pending: acc.pending + Math.round(driver.valor_total * 100),
            paid: acc.paid + Math.round(driver.pago_valor * 100),
            revisar: acc.revisar + driver.quantidade_revisao,
        }), { entregas: 0, pending: 0, paid: 0, revisar: 0 });
        return NextResponse.json({
            drivers, totais: { entregas: totals.entregas, valor: totals.pending / 100, pago: totals.paid / 100, revisar: totals.revisar },
        }, { headers: { 'Cache-Control': 'no-store' } });
    } catch (error) {
        console.error('Erro ao consultar acertos:', error);
        return NextResponse.json({ error: 'Não foi possível consultar os acertos.' }, { status: 500 });
    }
}

export async function PATCH(request: Request) {
    try {
        const empresaId = await getEmpresaAutorizada();
        if (!empresaId) return NextResponse.json({ error: 'Não autorizado' }, { status: 401 });
        const body = await request.json();
        const { entregador_id, valor_pago, periodo, pedido_ids, pago } = body ?? {};
        if (pago !== true || !Number.isSafeInteger(entregador_id) || entregador_id <= 0 ||
            typeof valor_pago !== 'number' || !Number.isFinite(valor_pago) || valor_pago <= 0 ||
            !isSettlementPeriod(periodo) || !Array.isArray(pedido_ids) || !pedido_ids.length || pedido_ids.length > 5000 ||
            pedido_ids.some(id => !Number.isSafeInteger(id) || id <= 0 || id > 2147483647) ||
            new Set(pedido_ids).size !== pedido_ids.length) {
            return NextResponse.json({ error: 'Selecione as entregas e confira o valor antes de registrar.' }, { status: 400 });
        }

        const data = await registerDriverSettlement(empresaId, entregador_id, periodo, pedido_ids, valor_pago);
        return NextResponse.json({ success: true, data });
    } catch (error) {
        if (error instanceof SettlementConflict) return NextResponse.json({ error: error.message }, { status: 409 });
        console.error('Erro ao registrar acerto:', error);
        return NextResponse.json({ error: 'Não foi possível registrar o acerto.' }, { status: 500 });
    }
}
