'use client';


import { useState } from 'react';
import useSWR, { SWRConfig, unstable_serialize } from 'swr';
import { Skeleton } from '@/components/ui/skeleton';
import {
    DollarSign,
    TrendingUp,
    ShoppingBag,
    CreditCard,
    Truck,
    Calendar,
    Download,
    PieChart,
    BarChart3
} from 'lucide-react';
import { getSalesReport } from '@/app/actions/reports';
import { makeReportCsv } from '@/lib/sales-report-csv';
import { isReportDate, reportDateKey, shiftReportDate } from '@/lib/report-dates';
import { ZapflowLineChart } from '@/components/charts/zapflow-line-chart';

export interface MonthlyRow {
    mes: string;
    total: number;
    qtd: number;
}

export interface DateRange {
    start: string;
    end: string;
}

interface ReportsViewProps {
    initialRange: DateRange;
    initialReport: ReportData | null;
    monthlyData: MonthlyRow[];
}

const reportKey = (range: DateRange) => ['sales-report', range.start, range.end] as const;
const fetchReport = ([, start, end]: ReturnType<typeof reportKey>) =>
    getSalesReport(start, end) as Promise<ReportData>;

export interface ReportData {
    periodo: { inicio: string; fim: string };
    totalVendas: number;
    totalDescontos: number;
    totalTaxasEntrega: number;
    quantidadePedidos: number;
    quantidadeConcluidos: number;
    mediaPorPedido: number;
    pedidoMaisCaro: { id: number; valor: number; cliente: string; data: string } | null;
    statusCounts: Record<string, number>;
    pagamentos: Record<string, number>;
    entregas: { delivery: number; retirada: number; mesa: number };
    vendasPorDia: Record<string, number>;
    topProdutos: { nome: string; qtd: number }[];
}

const formatCurrency = (value: number | null | undefined) => `R$ ${Number(value ?? 0).toFixed(2).replace('.', ',')}`;

const quickRanges = [
    { label: 'Hoje', length: 1, offset: 0 },
    { label: 'Ontem', length: 1, offset: 1 },
    { label: 'Últimos 7 dias', length: 7, offset: 0 },
    { label: 'Últimos 30 dias', length: 30, offset: 0 },
];

export function ReportsView({ initialRange, initialReport, monthlyData }: ReportsViewProps) {
    // O relatório do período inicial chega pronto do servidor; o fallback é
    // indexado pela chave exata para não ser reaproveitado em outros períodos.
    const fallback = initialReport ? { [unstable_serialize(reportKey(initialRange))]: initialReport } : {};

    return (
        <SWRConfig value={{ fallback }}>
            <ReportsContent initialRange={initialRange} monthlyData={monthlyData} />
        </SWRConfig>
    );
}

function ReportsContent({ initialRange, monthlyData }: Omit<ReportsViewProps, 'initialReport'>) {
    const [dateRange, setDateRange] = useState(initialRange);

    const validRange = isReportDate(dateRange.start) && isReportDate(dateRange.end) && dateRange.start <= dateRange.end;
    const { data: report, error, isLoading, isValidating } = useSWR(validRange ? reportKey(dateRange) : null, fetchReport, {
        keepPreviousData: false,
        revalidateOnFocus: false,
        onError: (err) => console.error('Erro ao carregar relatório:', err),
    });
    const loading = isLoading && !report;

    const handleQuickRange = (range: typeof quickRanges[number]) => {
        const end = shiftReportDate(reportDateKey(), -range.offset);
        setDateRange({ start: shiftReportDate(end, 1 - range.length), end });
    };

    const handleExport = () => {
        if (!validRange || error || !report || isValidating) return;
        const csvContent = makeReportCsv(report);
        const blob = new Blob(['\uFEFF', csvContent], { type: 'text/csv;charset=utf-8;' });
        const link = document.createElement('a');
        const url = URL.createObjectURL(blob);
        link.href = url;
        link.download = `relatorio_vendas_${report.periodo.inicio}_ate_${report.periodo.fim}.csv`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 0);
    };

    const monthlyChartData = monthlyData.map((month) => ({
        label: month.mes,
        value: Number(month.total ?? 0),
        detail: `${Number(month.qtd ?? 0).toLocaleString('pt-BR')} pedidos finalizados`,
    }));

    return (
        <div className="p-6 space-y-6">
            <div className="flex items-center justify-between">
                <div>
                    <h1 className="text-2xl font-black text-slate-900 dark:text-zinc-200">Relatórios</h1>
                    <p className="text-slate-500 dark:text-slate-400 mt-1">Vendas por data do pedido (horário de Brasília)</p>
                </div>
                <button
                    onClick={handleExport}
                    disabled={!validRange || Boolean(error) || !report || isValidating}
                    className="flex items-center gap-2 px-4 py-2 bg-primary text-white rounded-xl font-bold hover:bg-primary/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                >
                    <Download className="size-4" />
                    Exportar
                </button>
            </div>

            {/* Date Range Selector */}
            <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-slate-200 dark:border-zinc-800/60 p-4">
                <div className="flex flex-wrap items-center gap-4">
                    <div className="flex gap-2">
                        {quickRanges.map((range) => (
                            <button
                                key={range.label}
                                onClick={() => handleQuickRange(range)}
                                className="px-3 py-1.5 text-sm font-medium rounded-lg bg-slate-100 dark:bg-zinc-800 hover:bg-slate-200 dark:hover:bg-zinc-700 text-slate-700 dark:text-zinc-200 transition-colors"
                            >
                                {range.label}
                            </button>
                        ))}
                    </div>
                    <div className="flex items-center gap-2 ml-auto">
                        <input
                            type="date"
                            aria-label="Data inicial"
                            value={dateRange.start}
                            onChange={(e) => setDateRange({ ...dateRange, start: e.target.value })}
                            className="px-3 py-1.5 border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-slate-900 dark:text-zinc-200 rounded-lg text-sm"
                        />
                        <span className="text-slate-400 dark:text-slate-500">até</span>
                        <input
                            type="date"
                            aria-label="Data final"
                            value={dateRange.end}
                            onChange={(e) => setDateRange({ ...dateRange, end: e.target.value })}
                            className="px-3 py-1.5 border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-slate-900 dark:text-zinc-200 rounded-lg text-sm"
                        />
                    </div>
                </div>
            </div>

            {!validRange || error ? (
                <p role="alert" className="text-sm text-slate-600 dark:text-slate-400">
                    {!validRange ? 'Escolha um período válido, com início igual ou anterior ao fim.' : 'Não foi possível carregar o relatório deste período.'}
                </p>
            ) : loading ? (
                <div className="space-y-4" aria-busy="true" aria-label="Carregando relatório">
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                        {Array.from({ length: 4 }, (_, i) => (
                            <Skeleton key={i} className="h-24 rounded-2xl" />
                        ))}
                    </div>
                    <Skeleton className="h-72 rounded-2xl" />
                </div>
            ) : report ? (
                <div
                    className="space-y-6 transition-opacity"
                    style={{ opacity: isValidating ? 0.6 : 1 }}
                    aria-busy={isValidating}
                >
                    {/* Main Metrics */}
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                        <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-slate-200 dark:border-zinc-800/60 p-4">
                            <div className="flex items-center gap-2 text-slate-500 dark:text-slate-400 mb-2">
                                <DollarSign className="size-4" />
                                <span className="text-sm font-medium">Faturamento</span>
                            </div>
                            <p className="text-2xl font-black text-green-600 dark:text-green-400">{formatCurrency(report.totalVendas)}</p>
                            <p className="text-xs text-slate-400 dark:text-slate-500 mt-1">{report.quantidadeConcluidos} {report.quantidadeConcluidos === 1 ? 'pedido concluído' : 'pedidos concluídos'}</p>
                        </div>

                        <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-slate-200 dark:border-zinc-800/60 p-4">
                            <div className="flex items-center gap-2 text-slate-500 dark:text-slate-400 mb-2">
                                <TrendingUp className="size-4" />
                                <span className="text-sm font-medium">Média/Pedido</span>
                            </div>
                            <p className="text-2xl font-black text-violet-600 dark:text-violet-400">{formatCurrency(report.mediaPorPedido)}</p>
                            <p className="text-xs text-slate-400 dark:text-slate-500 mt-1">por pedido concluído</p>
                        </div>

                        <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-slate-200 dark:border-zinc-800/60 p-4">
                            <div className="flex items-center gap-2 text-slate-500 dark:text-slate-400 mb-2">
                                <ShoppingBag className="size-4" />
                                <span className="text-sm font-medium">Descontos</span>
                            </div>
                            <p className="text-2xl font-black text-red-500 dark:text-red-400">{formatCurrency(report.totalDescontos)}</p>
                            <p className="text-xs text-slate-400 dark:text-slate-500 mt-1">total concedidos</p>
                        </div>

                        <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-slate-200 dark:border-zinc-800/60 p-4">
                            <div className="flex items-center gap-2 text-slate-500 dark:text-slate-400 mb-2">
                                <Truck className="size-4" />
                                <span className="text-sm font-medium">Taxas Entrega</span>
                            </div>
                            <p className="text-2xl font-black text-blue-600 dark:text-blue-400">{formatCurrency(report.totalTaxasEntrega)}</p>
                            <p className="text-xs text-slate-400 dark:text-slate-500 mt-1">recebidas</p>
                        </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                        {/* Top Produtos */}
                        <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-slate-200 dark:border-zinc-800/60 p-4">
                            <h3 className="font-bold text-slate-900 dark:text-zinc-200 mb-4 flex items-center gap-2">
                                <BarChart3 className="size-5 text-primary" />
                                Produtos Mais Vendidos
                            </h3>
                            <div className="space-y-3">
                                {report.topProdutos.map((produto, idx) => (
                                    <div key={idx} className="flex items-center gap-3">
                                        <span className="w-6 h-6 rounded-full bg-violet-100 dark:bg-violet-900/50 text-violet-600 dark:text-violet-400 text-xs font-bold flex items-center justify-center">
                                            {idx + 1}
                                        </span>
                                        <span className="flex-1 font-medium text-slate-900 dark:text-zinc-200 text-sm truncate">{produto.nome}</span>
                                        <span className="text-sm font-bold text-slate-500 dark:text-slate-400">{produto.qtd}x</span>
                                    </div>
                                ))}
                                {report.topProdutos.length === 0 && (
                                    <p className="text-slate-400 dark:text-slate-500 text-center py-4">Nenhum produto vendido no período</p>
                                )}
                            </div>
                        </div>

                        {/* Pagamentos */}
                        <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-slate-200 dark:border-zinc-800/60 p-4">
                            <h3 className="font-bold text-slate-900 dark:text-zinc-200 mb-4 flex items-center gap-2">
                                <CreditCard className="size-5 text-primary" />
                                Pagamentos de Pedidos Concluídos
                            </h3>
                            <div className="space-y-3">
                                {Object.entries(report.pagamentos).map(([forma, valor]) => (
                                    <div key={forma} className="flex items-center justify-between">
                                        <div className="flex items-center gap-2">
                                            <div className={`w-2 h-2 rounded-full ${forma === 'pix' ? 'bg-purple-500' :
                                                    forma === 'dinheiro' ? 'bg-green-500' :
                                                        forma === 'cartão' ? 'bg-blue-500' : 'bg-slate-400'
                                                }`} />
                                            <span className="font-medium text-slate-900 dark:text-zinc-200 capitalize">{forma}</span>
                                        </div>
                                        <span className="font-bold text-slate-700 dark:text-slate-300">{formatCurrency(valor)}</span>
                                    </div>
                                ))}
                                {Object.keys(report.pagamentos).length === 0 && (
                                    <p className="text-slate-400 dark:text-slate-500 text-center py-4">Nenhum pagamento registrado</p>
                                )}
                            </div>
                        </div>

                        {/* Tipo de Entrega */}
                        <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-slate-200 dark:border-zinc-800/60 p-4">
                            <h3 className="font-bold text-slate-900 dark:text-zinc-200 mb-4 flex items-center gap-2">
                                <Truck className="size-5 text-primary" />
                                Modalidade dos Pedidos
                            </h3>
                            <div className="space-y-4">
                                <div className="flex items-center justify-between">
                                    <div className="flex items-center gap-2">
                                        <Truck className="size-4 text-blue-500" />
                                        <span className="font-medium text-slate-900 dark:text-zinc-200">Delivery</span>
                                    </div>
                                    <span className="font-bold text-blue-600 dark:text-blue-400">{report.entregas.delivery}</span>
                                </div>
                                <div className="flex items-center justify-between">
                                    <div className="flex items-center gap-2">
                                        <ShoppingBag className="size-4 text-purple-500" />
                                        <span className="font-medium text-slate-900 dark:text-zinc-200">Retirada</span>
                                    </div>
                                    <span className="font-bold text-purple-600 dark:text-purple-400">{report.entregas.retirada}</span>
                                </div>
                                <div className="flex items-center justify-between">
                                    <span className="font-medium text-slate-900 dark:text-zinc-200">Mesa</span>
                                    <span className="font-bold text-slate-700 dark:text-slate-300">{report.entregas.mesa}</span>
                                </div>
                            </div>
                        </div>

                        {/* Todos os pedidos, inclusive não concluídos */}
                        <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-slate-200 dark:border-zinc-800/60 p-4">
                            <h3 className="font-bold text-slate-900 dark:text-zinc-200 mb-4 flex items-center gap-2">
                                <PieChart className="size-5 text-primary" />
                                Status dos Pedidos
                            </h3>
                            <p className="text-xs text-slate-500 mb-2">{report.quantidadePedidos} pedidos no período</p>
                            <div className="space-y-2">
                                {Object.entries(report.statusCounts).map(([status, count]) => (
                                    <div key={status} className="flex items-center justify-between text-sm">
                                        <span className="capitalize text-slate-600 dark:text-slate-400">{status}</span>
                                        <span className="font-bold text-slate-900 dark:text-zinc-200">{count}</span>
                                    </div>
                                ))}
                            </div>
                        </div>
                    </div>

                    {/* Comparativo Mensal */}
                    <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-slate-200 dark:border-zinc-800/60 p-4">
                        <h3 className="font-bold text-slate-900 dark:text-zinc-200 mb-4 flex items-center gap-2">
                            <Calendar className="size-5 text-primary" />
                            Evolução Mensal (Últimos 6 meses)
                        </h3>
                        <ZapflowLineChart
                            data={monthlyChartData}
                            valueLabel="Faturamento"
                            formatValue={formatCurrency}
                            formatYAxis={(value) => value >= 1000 ? `R$ ${(value / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mil` : `R$ ${value.toLocaleString('pt-BR')}`}
                            className="h-56"
                            emptyMessage="Nenhum faturamento nos últimos seis meses"
                        />
                    </div>
                </div>
            ) : (
                <div className="text-center py-12">
                    <p className="text-slate-500 dark:text-slate-400">Nenhum dado encontrado para o período selecionado</p>
                </div>
            )}
        </div>
    );
}
