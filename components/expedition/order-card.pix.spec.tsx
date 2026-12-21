import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { OrderCard } from './order-card';

jest.mock('motion/react', () => ({
    motion: {
        div: ({ initial, animate, transition, whileHover, whileTap, ...props }: Record<string, unknown>) =>
            React.createElement('div', props),
    },
}));

jest.mock('./add-extra-value-modal', () => ({ AddExtraValueModal: () => null }));
jest.mock("@/components/ui/morphing-infinity", () => ({ MorphingInfinity: () => null }));

jest.mock('@/app/actions/drivers', () => ({
    getAvailableDrivers: jest.fn(async () => []),
    assignDriverToOrder: jest.fn(),
}));

const order = {
    id: 7,
    status: 'pagamento_pendente',
    tipo_entrega: 'retirada',
    forma_pagamento: 'pix',
    itens: [],
    valor_total: 25,
};

function renderOrder(extra = {}, columnId = order.status) {
    const move = jest.fn();
    render(<OrderCard order={{ ...order, ...extra }} columnId={columnId}
        onMoveOrder={move} onOpenPrintModal={jest.fn()} onRegisterCustomer={jest.fn()} />);
    return move;
}

test('exibe o aguardando Pix sem oferecer confirmação manual', () => {
    renderOrder({ aguarda_confirmacao_pix: true });
    expect(screen.getByText('Aguardando confirmação do Pix pelo Mercado Pago.')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Confirmar Pagamento' })).not.toBeInTheDocument();
    expect(screen.getByText('pix')).toBeVisible();
});

test.each([
    ['nao_iniciado', 'Pix ainda não gerado', /gerar o Pix na página/],
    ['aguardando', 'Pix aguardando pagamento', /confirmação do Pix pelo Mercado Pago/],
    ['verificando', 'Pix em verificação', /Não peça outro pagamento/],
    ['encerrado', 'Cobrança Pix encerrada', /gerar outro Pix na mesma página/],
])('mostra o estado %s e orienta a loja sem liberar ação de pagamento', (status, label, detail) => {
    renderOrder({ status_pix_expedicao: status, aguarda_confirmacao_pix: true });
    expect(screen.getByText(label)).toBeVisible();
    expect(screen.getByText(detail)).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Confirmar Pagamento' })).not.toBeInTheDocument();
});

test('Pix local não recebe o aviso nem perde a confirmação manual', () => {
    renderOrder({ status_pix_expedicao: null, aguarda_confirmacao_pix: false });
    expect(screen.queryByText('Pix ainda não gerado')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirmar Pagamento' })).toBeEnabled();
});

test.each(['nao_iniciado', 'encerrado'])('permite abrir o cancelamento com Pix %s', status => {
    const cancel = jest.fn();
    render(<OrderCard order={{ ...order, status_pix_expedicao: status, aguarda_confirmacao_pix: true }}
        columnId={order.status} onMoveOrder={jest.fn()} onOpenPrintModal={jest.fn()}
        onRegisterCustomer={jest.fn()} onCancelOrder={cancel} />);
    fireEvent.click(screen.getByTitle('Cancelar Pedido'));
    expect(cancel).toHaveBeenCalledWith(7);
});

test.each([
    ['aguardando', 'pagamento_pendente', /aguarde o Mercado Pago confirmar o encerramento/],
    ['verificando', 'pagamento_pendente', /primeiro é preciso confirmar/],
    ['confirmado', 'pendente', /o Pix já foi pago/],
])('explica o bloqueio do cancelamento no Pix %s', (status, col, detail) => {
    render(<OrderCard order={{ ...order, status: col, status_pix_expedicao: status, aguarda_confirmacao_pix: status !== 'confirmado' }}
        columnId={col} onMoveOrder={jest.fn()} onOpenPrintModal={jest.fn()}
        onRegisterCustomer={jest.fn()} onCancelOrder={jest.fn()} />);
    expect(screen.queryByTitle('Cancelar Pedido')).not.toBeInTheDocument();
    expect(screen.getByText(detail)).toBeVisible();
});

test('Consultar Pix é explícito e desabilita repetição durante a consulta', async () => {
    let finish!: () => void;
    const check = jest.fn(() => new Promise<void>(resolve => { finish = resolve; }));
    const select = jest.fn();
    render(<OrderCard order={{ ...order, status_pix_expedicao: 'verificando', aguarda_confirmacao_pix: true }}
        columnId={order.status} onMoveOrder={jest.fn()} onOpenPrintModal={jest.fn()}
        onRegisterCustomer={jest.fn()} onCheckPix={check} onSelect={select} />);
    expect(check).not.toHaveBeenCalled();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Consultar Pix' }));
    await user.click(screen.getByRole('button', { name: 'Consultando Pix…' }));
    expect(check).toHaveBeenCalledTimes(1);
    expect(check).toHaveBeenCalledWith(7);
    expect(select).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Consultando Pix…' })).toBeDisabled();
    await act(async () => { finish(); });
    expect(screen.getByRole('button', { name: 'Consultar Pix' })).toBeEnabled();
});

test('consulta não aparece com dados salvos nem para um Pix já encerrado', () => {
    const check = jest.fn(async () => {});
    const props = { columnId: order.status, onMoveOrder: jest.fn(), onOpenPrintModal: jest.fn(), onRegisterCustomer: jest.fn() };
    const { rerender } = render(<OrderCard {...props} order={{ ...order, status_pix_expedicao: 'aguardando' }} />);
    expect(screen.queryByRole('button', { name: 'Consultar Pix' })).not.toBeInTheDocument();
    rerender(<OrderCard {...props} order={{ ...order, status_pix_expedicao: 'encerrado' }} onCheckPix={check} />);
    expect(screen.queryByRole('button', { name: 'Consultar Pix' })).not.toBeInTheDocument();
});

test('um Pix não aprovado em Novos Pedidos não deixa clicar para preparar', () => {
    const move = renderOrder({ status: 'pendente', aguarda_confirmacao_pix: true }, 'pendente');
    const prepare = screen.getByRole('button', { name: 'Mover para Preparando' });
    expect(prepare).toBeDisabled();
    fireEvent.click(prepare);
    expect(move).not.toHaveBeenCalled();
});

test('dinheiro continua com a ação de preparo no Kanban', () => {
    const move = renderOrder({ forma_pagamento: 'dinheiro', status: 'pendente', aguarda_confirmacao_pix: false }, 'pendente');
    fireEvent.click(screen.getByRole('button', { name: 'Mover para Preparando' }));
    expect(move).toHaveBeenCalledWith(7, 'pendente');
});

test('Pix confirmado não libera agendamento futuro no Kanban', () => {
    renderOrder({ status: 'agendado', aguarda_confirmacao_pix: false, status_pix_expedicao: 'confirmado',
        data_agendamento: '2026-12-04 12:30:00', agendamento_liberado: false }, 'agendado');
    expect(screen.getByText('Pix confirmado')).toBeVisible();
    expect(screen.getByText('Aguardando até 04/12/2026 às 12:30')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Liberar para preparo' })).not.toBeInTheDocument();
});

test('horário alcançado habilita liberar agendado sem oferecer novo pagamento', () => {
    const move = renderOrder({ status: 'agendado', aguarda_confirmacao_pix: false,
        data_agendamento: '2026-12-04 12:30:00', agendamento_liberado: true }, 'agendado');
    fireEvent.click(screen.getByRole('button', { name: 'Liberar para preparo' }));
    expect(move).toHaveBeenCalledWith(7, 'agendado');
    expect(screen.queryByRole('button', { name: 'Confirmar Pagamento' })).not.toBeInTheDocument();
});

test('o card em preparo ainda não oferece despachar', async () => {
    await act(async () => { renderOrder({ status: 'preparando', tipo_entrega: 'delivery' }, 'preparando'); });
    expect(screen.getByRole('button', { name: 'Finalizar Preparo' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Saiu para Entrega' })).not.toBeInTheDocument();
});

test('delivery pronto sai mesmo sem cadastro ou seleção de entregador', async () => {
    const { getAvailableDrivers, assignDriverToOrder } = jest.requireMock('@/app/actions/drivers');
    getAvailableDrivers.mockResolvedValueOnce([]);
    let move: ReturnType<typeof renderOrder>;
    await act(async () => { move = renderOrder({ status: 'pronto', tipo_entrega: 'delivery' }, 'pronto'); });
    expect(screen.getByRole('button', { name: 'Atribuir entregador (opcional)' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Saiu para Entrega' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Saiu para Entrega' }));
    expect(move!).toHaveBeenCalledWith(7, 'pronto');
    expect(assignDriverToOrder).not.toHaveBeenCalled();
});

test('atribuir entregador continua disponível antes do despacho', async () => {
    const { getAvailableDrivers, assignDriverToOrder } = jest.requireMock('@/app/actions/drivers');
    getAvailableDrivers.mockResolvedValueOnce([{ id: 9, veiculo: 'Moto', nome: 'Joana' }]);
    assignDriverToOrder.mockResolvedValueOnce({ success: true });
    let move: ReturnType<typeof renderOrder>;
    await act(async () => { move = renderOrder({ status: 'pronto', tipo_entrega: 'delivery' }, 'pronto'); });
    expect(screen.getByRole('button', { name: 'Saiu para Entrega' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: /Atribuir entregador/ }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Moto - Joana' })); });
    expect(assignDriverToOrder).toHaveBeenCalledWith(7, 9);
    fireEvent.click(screen.getByRole('button', { name: 'Saiu para Entrega' }));
    expect(move!).toHaveBeenCalledWith(7, 'pronto');
});

test('retirada pronta não exige entregador; mesa direciona para a comanda', () => {
    const move = renderOrder({ status: 'pronto', tipo_entrega: 'retirada' }, 'pronto');
    expect(screen.queryByRole('button', { name: /Atribuir entregador/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar Retirada' }));
    expect(move).toHaveBeenCalledWith(7, 'pronto');
    renderOrder({ status: 'pronto', tipo_entrega: 'mesa' }, 'pronto');
    expect(screen.getByText('Feche a comanda em Mesas.')).toBeVisible();
});

test.each([
    [{ agendamento_liberado: false }, 'Aguardando até 04/12/2026 às 12:30', false],
    [{ agendamento_liberado: true, aguarda_confirmacao_pix: true, status_pix_expedicao: 'aguardando' },
        'Preparo bloqueado até confirmar o Pix', false],
    [{ agendamento_liberado: true, aguarda_cartao_agendado: true, forma_pagamento: 'cartao' },
        'Aguarde a confirmação do pagamento online.', false],
    [{ agendamento_liberado: true }, null, true],
] as const)('Ver detalhes funciona uma única vez no cartão agendado (%j)', async (extra, reason, released) => {
    const scheduled = { ...order, status: 'agendado', data_agendamento: '2026-12-04 12:30:00', ...extra };
    const details = jest.fn();
    const move = jest.fn();
    const print = jest.fn();
    render(<OrderCard order={scheduled} columnId="agendado" onMoveOrder={move} onOpenPrintModal={print}
        onRegisterCustomer={jest.fn()} onOpenDetails={details} />);

    const button = screen.getByRole('button', { name: 'Ver detalhes' });
    expect(button).toBeVisible();
    if (reason) expect(screen.getByText(reason)).toBeVisible();
    await userEvent.setup().click(button);
    expect(details).toHaveBeenCalledTimes(1);
    expect(details).toHaveBeenCalledWith(scheduled);
    expect(move).not.toHaveBeenCalled();
    expect(print).not.toHaveBeenCalled();

    const releaseButton = screen.queryByRole('button', { name: 'Liberar para preparo' });
    if (released) {
        expect(releaseButton).toBeEnabled();
        fireEvent.click(releaseButton!);
        expect(move).toHaveBeenCalledWith(7, 'agendado');
    } else {
        expect(button).toHaveTextContent('Ver detalhes');
        expect(releaseButton).not.toBeInTheDocument();
    }
});

test.each(['delivery', 'retirada', 'mesa'])('Ver detalhes consulta o pedido finalizado de %s sem reabri-lo', async (tipo_entrega) => {
    const completed = { ...order, status: 'finalizado', tipo_entrega, forma_pagamento: 'dinheiro' };
    const details = jest.fn();
    const move = jest.fn();
    const print = jest.fn();
    const select = jest.fn();
    render(<OrderCard order={completed} columnId="finalizado" onMoveOrder={move} onOpenPrintModal={print}
        onRegisterCustomer={jest.fn()} onOpenDetails={details} onSelect={select} />);

    expect(screen.getByText('Concluído com Sucesso')).toBeVisible();
    const button = screen.getByRole('button', { name: 'Ver detalhes' });
    expect(button).toBeVisible();
    await userEvent.setup().click(button);
    expect(details).toHaveBeenCalledTimes(1);
    expect(details).toHaveBeenCalledWith(completed);
    expect(move).not.toHaveBeenCalled();
    expect(print).not.toHaveBeenCalled();
    expect(select).not.toHaveBeenCalled();
});

test('cartão online imediato aguarda Mercado Pago sem confirmação manual', () => {
    renderOrder({ forma_pagamento: 'cartao', aguarda_cartao_online: true });
    expect(screen.getByText('Aguardando confirmação do cartão pelo Mercado Pago.')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Confirmar Pagamento' })).not.toBeInTheDocument();
});

test('cartão fora do ZapFlash já aparece em Novos Pedidos, sem status de aprovação', () => {
    renderOrder({ forma_pagamento: 'cartao', status: 'pendente' }, 'pendente');
    expect(screen.getByRole('button', { name: 'Mover para Preparando' })).toBeEnabled();
    expect(screen.queryByText(/Mercado Pago/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Confirmar Pagamento' })).not.toBeInTheDocument();
});
