import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { toast } from 'sonner';
import AcertosPage from './page';

jest.mock('@/components/ui/morphing-infinity', () => ({ MorphingInfinity: () => null }));
jest.mock('sonner', () => ({ toast: { error: jest.fn(), success: jest.fn() } }));

test('mostra acertos mistos e registra só os IDs confirmados no período atual', async () => {
    const confirm = jest.spyOn(window, 'confirm').mockReturnValue(true);
    const drivers = [{
        entregador_id: 31, entregador_nome: 'Entregador QA', telefone: '', veiculo: 'Moto',
        quantidade_entregas: 3, quantidade_quitadas: 1, quantidade_revisao: 1,
        sem_historico: 1, pedidos_sem_historico: [124], pedidos_pendentes: [122],
        pedidos_revisao: [{ pedido_id: 121, dia: '2026-12-05', motivos: ['acerto_legado'] }],
        valor_total: 6.25, pago_valor: 5,
    }];
    const mock = jest.mocked(global.fetch).mockReset().mockImplementation(async (_url, init) => ({
        ok: true, json: async () => init?.method === 'PATCH'
            ? { success: true }
            : { drivers, totais: { entregas: 3, valor: 6.25, pago: 5, revisar: 1 } },
    }) as Response);

    try {
        render(<AcertosPage />);
        expect(await screen.findByText('A conferir: 1')).toBeInTheDocument();
        expect(screen.getByText('Quitado neste período')).toBeInTheDocument();
        fireEvent.click(screen.getByText('A conferir: 1'));
        expect(screen.getByText('Pedido #121')).toBeInTheDocument();
        expect(screen.getByText('Há um acerto antigo que não identifica quais pedidos foram pagos.')).toBeInTheDocument();
        fireEvent.click(screen.getByText('Sem histórico de entrega: 1'));
        expect(screen.getByText('#124')).toBeInTheDocument();
        expect(screen.getByText(/não segue o filtro de período/i)).toBeInTheDocument();
        expect(screen.getByText('#122')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Registrar acerto (1)' }));
        expect(confirm).toHaveBeenCalledWith(expect.stringContaining('Só confirme se o pagamento já foi feito por fora'));
        const [, request] = mock.mock.calls.find(([, init]) => init?.method === 'PATCH')!;
        expect(JSON.parse(String(request?.body))).toEqual({
            entregador_id: 31, periodo: 'hoje', pedido_ids: [122], valor_pago: 6.25, pago: true,
        });
        await waitFor(() => expect(toast.success).toHaveBeenCalledWith(expect.stringContaining('Nenhum pagamento')));
    } finally {
        confirm.mockRestore();
    }
});
