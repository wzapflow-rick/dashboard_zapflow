'use server';

import { getMe } from '@/lib/session-server';
import { pg } from '@/lib/postgres';
import { isReportDate, reportDateKey } from '@/lib/report-dates';
import { parsePedidoItens, type PedidoRow } from '@/lib/types/domain';

import { ORDER_DAY_IN_BRASILIA } from '@/lib/order-date-sql';

const FINALIZED = 'finalizado';

type ReportOrder = Pick<PedidoRow, 'id' | 'status' | 'valor_total' | 'desconto' |
    'taxa_entrega' | 'cliente_nome' | 'tipo_entrega' | 'forma_pagamento' | 'tipo_pagamento' | 'itens' | 'criado_em'> & {
    dia: string;
};

function cents(value: unknown): number {
    const amount = Number(value ?? 0);
    return Number.isFinite(amount) ? Math.round(amount * 100) : 0;
}

function paymentLabel(order: ReportOrder): string {
    const key = (order.forma_pagamento?.trim() || order.tipo_pagamento?.trim() || '').toLowerCase();
    if (key === 'cartao') return 'cartão';
    return key || 'Outro';
}

function increment(map: Map<string, number>, key: string, value: number) {
    map.set(key, (map.get(key) ?? 0) + value);
}

export async function getSalesReport(startDate: string, endDate: string) {
    const user = await getMe();
    if (!user?.empresaId || user.role === 'cozinheiro') throw new Error('Não autorizado');
    if (!isReportDate(startDate) || !isReportDate(endDate) || startDate > endDate) {
        throw new Error('Período inválido.');
    }

    // Não usar pg.list aqui: o limite de 1000 linhas omitiria vendas do período.
    const orders = await pg.raw<ReportOrder>(`
        SELECT id, status, valor_total, desconto, taxa_entrega, cliente_nome, criado_em,
               tipo_entrega, forma_pagamento, tipo_pagamento, itens,
               to_char(${ORDER_DAY_IN_BRASILIA}, 'YYYY-MM-DD') AS dia
          FROM pedidos
         WHERE empresa_id = $1 AND ${ORDER_DAY_IN_BRASILIA} BETWEEN $2::date AND $3::date
         ORDER BY criado_em DESC, id DESC
    `, [user.empresaId, startDate, endDate]);

    let total = 0;
    let descontos = 0;
    let taxasEntrega = 0;
    let quantidadeConcluidos = 0;
    let maiorPedido: ReportOrder | null = null;

    const statusCounts = new Map<string, number>();
    const pagamentos = new Map<string, number>();
    const vendasPorDia = new Map<string, number>();
    const produtos = new Map<string, { qtd: number; total: number }>();
    const entregas = { delivery: 0, retirada: 0, mesa: 0 };

    for (const order of orders) {
        // Operação: exibe todos os estados, sem confundir volume com venda.
        increment(statusCounts, order.status || 'Sem status', 1);
        if (order.tipo_entrega === 'retirada') entregas.retirada++;
        if (order.tipo_entrega === 'delivery' || order.tipo_entrega === 'entrega') entregas.delivery++;
        if (order.tipo_entrega === 'mesa') entregas.mesa++;

        // Todos os indicadores de venda partem da mesma base.
        if (order.status !== FINALIZED) continue;
        quantidadeConcluidos++;
        const valor = cents(order.valor_total);
        total += valor;
        descontos += cents(order.desconto);
        taxasEntrega += cents(order.taxa_entrega);
        if (!maiorPedido || valor > cents(maiorPedido.valor_total)) maiorPedido = order;
        increment(pagamentos, paymentLabel(order), valor);
        increment(vendasPorDia, order.dia, valor);

        for (const item of parsePedidoItens(order.itens)) {
            if (!item || typeof item !== 'object') continue;
            const label = item.produto || item.nome;
            const nome = (typeof label === 'string' ? label.split('(')[0].trim() : '') || 'Item';
            const qtd = Number(item.quantidade ?? 1);
            if (!Number.isFinite(qtd) || qtd <= 0) continue;
            const current = produtos.get(nome) ?? { qtd: 0, total: 0 };
            current.qtd += qtd;
            current.total += cents(item.preco ?? item.preco_unitario) * qtd;
            produtos.set(nome, current);
        }
    }

    const topProdutos = [...produtos.entries()]
        .sort(([nomeA, a], [nomeB, b]) => b.qtd - a.qtd || nomeA.localeCompare(nomeB, 'pt-BR'))
        .slice(0, 10)
        .map(([nome, { qtd, total }]) => ({ nome, qtd, precoMedio: total / qtd / 100 }));

    const currencyRecord = (map: Map<string, number>) =>
        Object.fromEntries([...map.entries()].map(([key, value]) => [key, value / 100]));
    return {
        periodo: { inicio: startDate, fim: endDate },
        totalVendas: total / 100,
        totalDescontos: descontos / 100,
        totalTaxasEntrega: taxasEntrega / 100,
        quantidadePedidos: orders.length,
        quantidadeConcluidos,
        mediaPorPedido: quantidadeConcluidos > 0 ? total / quantidadeConcluidos / 100 : 0,
        pedidoMaisCaro: maiorPedido ? {
            id: maiorPedido.id,
            valor: cents(maiorPedido.valor_total) / 100,
            cliente: maiorPedido.cliente_nome || 'Cliente',
            data: maiorPedido.criado_em instanceof Date ? maiorPedido.criado_em.toISOString() : (maiorPedido.criado_em ?? maiorPedido.dia),
        } : null,
        statusCounts: Object.fromEntries(statusCounts),
        pagamentos: currencyRecord(pagamentos),
        entregas,
        vendasPorDia: currencyRecord(vendasPorDia),
        topProdutos,
    };
}

export async function getMonthlyComparison() {
    const user = await getMe();
    if (!user?.empresaId || user.role === 'cozinheiro') throw new Error('Não autorizado');

    const today = reportDateKey();
    const currentMonth = new Date(`${today.slice(0, 7)}-01T00:00:00Z`);
    const monthLabel = new Intl.DateTimeFormat('pt-BR', { month: 'short', timeZone: 'UTC' });
    const months = Array.from({ length: 6 }, (_, index) => {
        const date = new Date(currentMonth);
        date.setUTCMonth(date.getUTCMonth() + index - 5);
        return { start: date.toISOString().slice(0, 10), label: monthLabel.format(date) };
    });

    const rows = await pg.raw<{ month: string; total: string; qtd: string }>(`
        SELECT to_char(${ORDER_DAY_IN_BRASILIA}, 'YYYY-MM') AS month,
               COALESCE(SUM(valor_total), 0) AS total, COUNT(*) AS qtd
          FROM pedidos
         WHERE empresa_id = $1 AND status = $2 AND ${ORDER_DAY_IN_BRASILIA} BETWEEN $3::date AND $4::date
         GROUP BY 1
    `, [user.empresaId, FINALIZED, months[0].start, today]);
    const byMonth = new Map(rows.map(row => [row.month, row]));

    return months.map(({ start, label }) => {
        const data = byMonth.get(start.slice(0, 7));
        return { mes: label, total: Number(data?.total ?? 0), qtd: Number(data?.qtd ?? 0) };
    });
}
