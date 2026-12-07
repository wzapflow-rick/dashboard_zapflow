import type { ReportData } from '@/components/reports/reports-view';

type CsvCell = string | number | { currency: number };
const currency = (value: number): CsvCell => ({ currency: value });
const FORMULA_START = /^\s*[=+\-@＝＋－＠]/u;

function quoteCell(cell: CsvCell): string {
    let value: string;
    if (typeof cell === 'object') {
        // Valores numéricos do relatório, inclusive negativos, não são nomes de produtos.
        value = cell.currency.toFixed(2).replace('.', ',');
    } else {
        value = String(cell);
        if (typeof cell === 'string' && FORMULA_START.test(value)) value = "'" + value;
    }
    return `"${value.replace(/"/g, '""')}"`;
}

export function makeReportCsv(report: ReportData): string {
    const rows: CsvCell[][] = [
        ['RELATÓRIO DE VENDAS'],
        ['Início', report.periodo.inicio, 'Fim', report.periodo.fim],
        [],
        ['RESUMO'],
        ['Faturamento (R$)', currency(report.totalVendas)],
        ['Pedidos concluídos', report.quantidadeConcluidos],
        ['Pedidos no período', report.quantidadePedidos],
        ['Média por pedido concluído (R$)', currency(report.mediaPorPedido)],
        ['Descontos (R$)', currency(report.totalDescontos)],
        ['Taxas de entrega (R$)', currency(report.totalTaxasEntrega)],
        [],
        ['PRODUTOS VENDIDOS', 'Quantidade'],
        ...report.topProdutos.map(product => [product.nome, product.qtd]),
        [],
        ['FORMA DE PAGAMENTO', 'Total concluído (R$)'],
        ...Object.entries(report.pagamentos).map(([payment, value]) => [payment, currency(value)]),
        [],
        ['DATA DO PEDIDO', 'Total concluído (R$)'],
        ...Object.entries(report.vendasPorDia).sort(([a], [b]) => a.localeCompare(b))
            .map(([day, value]) => [day, currency(value)]),
    ];

    // Quatro colunas para o período; as outras seções mantêm o mesmo número
    // de células, inclusive na primeira linha usada para detectar o separador.
    const width = Math.max(...rows.map(cells => cells.length));
    return rows.map(cells =>
        Array.from({ length: width }, (_, index) => quoteCell(cells[index] ?? '')).join(';'),
    ).join('\r\n') + '\r\n';
}
