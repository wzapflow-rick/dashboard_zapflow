import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { getSalesReport } from '@/app/actions/reports';
import { makeReportCsv } from '@/lib/sales-report-csv';
import { ReportsView, type ReportData } from './reports-view';

jest.mock('@/app/actions/reports', () => ({ getSalesReport: jest.fn() }));
jest.mock('@/components/charts/zapflow-line-chart', () => ({ ZapflowLineChart: () => null }));

const initialRange = { start: '2026-12-03', end: '2026-12-03' };
const report: ReportData = {
    periodo: { inicio: initialRange.start, fim: initialRange.end },
    totalVendas: 35,
    totalDescontos: 0,
    totalTaxasEntrega: 0,
    quantidadePedidos: 3,
    quantidadeConcluidos: 1,
    mediaPorPedido: 35,
    pedidoMaisCaro: null,
    statusCounts: { finalizado: 1, cancelado: 1, pagamento_pendente: 1 },
    pagamentos: { pix: 35 },
    entregas: { delivery: 1, retirada: 1, mesa: 1 },
    vendasPorDia: { '2026-12-03': 35 },
    topProdutos: [{ nome: 'Lanche "da casa"; especial', qtd: 2 }],
};

test('mostra pedidos concluídos no faturamento e mantém o volume total nos estados', async () => {
    jest.mocked(getSalesReport).mockResolvedValue({
        ...report,
        topProdutos: report.topProdutos.map(item => ({ ...item, precoMedio: 17.5 })),
    });
    render(<ReportsView initialRange={initialRange} initialReport={report} monthlyData={[]} />);
    expect(screen.getByText('1 pedido concluído')).toBeInTheDocument();
    expect(screen.getByText('3 pedidos no período')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Pagamentos de Pedidos Concluídos' })).toBeInTheDocument();
    expect(screen.getByText('cancelado')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Exportar' })).toBeEnabled());

    fireEvent.change(screen.getByLabelText('Data inicial'), { target: { value: '2026-12-04' } });
    expect(screen.getByRole('alert')).toHaveTextContent('Escolha um período válido');
    expect(screen.getByRole('button', { name: 'Exportar' })).toBeDisabled();
    expect(getSalesReport).not.toHaveBeenCalledWith('2026-12-04', '2026-12-03');
});

test('CSV preserva os números de concluídos e separa o volume operacional', () => {
    const csv = makeReportCsv(report);
    expect(csv).toContain('"Faturamento (R$)";"35,00"');
    expect(csv).toContain('"Pedidos concluídos";"1"');
    expect(csv).toContain('"Pedidos no período";"3"');
    expect(csv).toContain('"pix";"35,00"');
    expect(csv).toContain('"Lanche ""da casa""; especial";"2"');
    expect(csv).toContain('"2026-12-03";"35,00"');
});

test('CSV mantém quatro colunas, aspas, vírgulas, quebras de linha e decimais de cada seção', () => {
    const csv = makeReportCsv({
        ...report,
        totalVendas: 1234.56,
        totalDescontos: 2.30,
        topProdutos: [
            { nome: 'Porção, grande; sabor "da casa"\ncom molho', qtd: 2 },
            { nome: '\t=1+1', qtd: 1 },
            { nome: '-10,00', qtd: 1 },
        ],
        pagamentos: { 'Pix, balcão': 1234.56, 'Ajuste': -10 },
    });

    // Ler os campos citados sem dividir o conteúdo quando há quebra de linha no nome.
    const records = [...csv.matchAll(/^((?:"(?:[^"]|"")*";){3}"(?:[^"]|"")*")\r\n/gm)];
    expect(records.map(match => match[0]).join('')).toBe(csv);
    const values = records.map(match =>
        [...match[1].matchAll(/"((?:[^"]|"")*)"/g)].map(cell => cell[1].replace(/""/g, '"')),
    );
    expect(values).toContainEqual(['RELATÓRIO DE VENDAS', '', '', '']);
    expect(values).toContainEqual(['Início', '2026-12-03', 'Fim', '2026-12-03']);
    expect(values).toContainEqual(['Porção, grande; sabor "da casa"\ncom molho', '2', '', '']);
    expect(values).toContainEqual(["'\t=1+1", '1', '', '']);
    expect(values).toContainEqual(["'-10,00", '1', '', '']);
    expect(values).toContainEqual(['Pix, balcão', '1234,56', '', '']);
    expect(values).toContainEqual(['Descontos (R$)', '2,30', '', '']);
    expect(values).toContainEqual(['Ajuste', '-10,00', '', '']);
});
