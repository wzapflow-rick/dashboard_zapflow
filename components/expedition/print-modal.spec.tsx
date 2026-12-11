import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import PrintModal from './print-modal';
import { buildReceiptText, printViaRawBT } from '@/lib/rawbt-print';
import { printThermal } from '@/lib/thermal-print';
import { toCachedExpeditionOrder } from '@/lib/expedition-cache';
import type { OrderWithClient } from '@/app/actions/orders';

jest.mock('@/lib/thermal-print', () => ({ ...jest.requireActual('@/lib/thermal-print'), printThermal: jest.fn() }));
jest.mock('@/lib/rawbt-print', () => ({ ...jest.requireActual('@/lib/rawbt-print'), printViaRawBT: jest.fn(), isIOS: () => false }));
jest.mock('motion/react', () => ({
    AnimatePresence: ({ children }: React.PropsWithChildren) => children,
    motion: { div: ({ initial, animate, exit, ...props }: Record<string, unknown>) => React.createElement('div', props) },
}));

beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
});

const order = {
    id: 109, tipo_entrega: 'delivery', endereco_entrega: 'Rua de teste, 1', subtotal: '40.00',
    taxa_entrega: '8.00', desconto: '6.00', valor_total: '42.00', forma_pagamento: 'dinheiro',
    troco_necessario: '50.00', observacoes: 'Sem cebola QA',
    itens: JSON.stringify([{ produto: 'Item QA', quantidade: 2, preco_unitario: 19, subtotal: 40 }]),
};

test.each(['58mm', '80mm'] as const)('HTML e RawBT em %s imprimem a mesma composição da Expedição', largura => {
    render(<PrintModal isOpen onClose={jest.fn()} order={order} />);
    fireEvent.click(screen.getByRole('button', { name: largura }));
    fireEvent.click(screen.getByRole('button', { name: 'Imprimir' }));
    fireEvent.click(screen.getByRole('button', { name: /Imprimir no celular/ }));
    const [thermal] = jest.mocked(printThermal).mock.calls[0];
    expect(thermal.largura).toBe(largura);
    const html = new DOMParser().parseFromString(thermal.bodyHtml, 'text/html');
    expect(html.querySelector('.zf-total')?.textContent).toBe('TOTALR$ 42,00');
    expect([...html.querySelectorAll('.zf-row')].map(el => el.textContent))
        .toEqual(['SubtotalR$ 40,00', 'EntregaR$ 8,00', 'Desconto-R$ 6,00']);
    expect(html.querySelector('.zf-li')?.textContent).toContain('R$ 40,00');
    expect(html.body.textContent).toContain('Pagamento: Dinheiro');
    expect(html.body.textContent).toContain('Troco para: R$ 50,00');
    const [raw, paper] = jest.mocked(printViaRawBT).mock.calls[0];
    expect(paper).toBe(largura);
    const text = buildReceiptText(raw, paper);
    expect(text).toMatch(/Subtotal +R\$ 40,00/);
    expect(text).toMatch(/Entrega +R\$ 8,00/);
    expect(text).toMatch(/Desconto +-R\$ 6,00/);
    expect(text).toMatch(/TOTAL +R\$ 42,00/);
    expect(text).toContain('Pagamento: Dinheiro');
    expect(text).toContain('Troco para: R$ 50,00');
});

test('retirada com Pix pendente não mostra troco, frete inexistente ou confirmação de pagamento', () => {
    render(<PrintModal isOpen onClose={jest.fn()} order={{
        ...order, tipo_entrega: 'retirada', endereco_entrega: 'Retirada no balcão', taxa_entrega: 0,
        subtotal: null, desconto: null, valor_total: 0, total: 42, forma_pagamento: 'pix', status_pix_expedicao: 'aguardando',
    }} />);
    fireEvent.click(screen.getByRole('button', { name: /Imprimir no celular/ }));
    const [raw, paper] = jest.mocked(printViaRawBT).mock.calls[0];
    const text = buildReceiptText(raw, paper);
    expect(text).toContain('RETIRADA');
    expect(text).toMatch(/TOTAL +R\$ 0,00/);
    expect(text).toMatch(/Pix aguardando\s+confirmacao/);
    expect(text).not.toMatch(/Troco|Subtotal|Pix confirmado|Entrega +R\$/);
    expect(screen.getByText('Pix aguardando confirmação')).toBeInTheDocument();
    expect(screen.queryByText('Troco para:')).not.toBeInTheDocument();
});

test('total ausente é identificado como indisponível, não como R$ 0,00', () => {
    render(<PrintModal isOpen onClose={jest.fn()} order={{ id: 110 }} />);
    expect(screen.getByText('Não disponível')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Imprimir no celular/ }));
    const [receipt, width] = jest.mocked(printViaRawBT).mock.calls[0];
    expect(buildReceiptText(receipt, width)).toMatch(/TOTAL +Nao disponivel/);
});

test.each([
    ['58mm', 7, 'Mesa 7: consumo no local'],
    ['80mm', null, 'Consumo no local'],
] as const)('pedido de mesa em %s mantém o atendimento correto na prévia, HTML e RawBT', (largura, numero_mesa, location) => {
    render(<PrintModal isOpen onClose={jest.fn()} order={{ ...order, tipo_entrega: 'mesa', numero_mesa }} />);
    expect(screen.getByText('MESA', { exact: true })).toBeInTheDocument();
    expect(screen.getByText(location)).toBeInTheDocument();
    expect(screen.queryByText('Retirada no balcão')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: largura }));
    fireEvent.click(screen.getByRole('button', { name: 'Imprimir' }));
    fireEvent.click(screen.getByRole('button', { name: /Imprimir no celular/ }));
    const [thermal] = jest.mocked(printThermal).mock.calls[0];
    const html = new DOMParser().parseFromString(thermal.bodyHtml, 'text/html');
    expect(html.querySelector('.zf-badge')?.textContent).toBe('MESA');
    expect(html.body.textContent).toContain(location);
    expect(html.body.textContent).not.toMatch(/RETIRADA|DELIVERY|Rua de teste/);
    const [data, paper] = jest.mocked(printViaRawBT).mock.calls[0];
    expect(paper).toBe(largura);
    const text = buildReceiptText(data, paper);
    expect(text).toContain('* MESA *');
    expect(text).toContain(location);
    expect(text).not.toMatch(/RETIRADA|DELIVERY|Rua de teste/);
});

test('um recibo antigo sem tipo explícito mantém a compatibilidade com o indicador de entrega', () => {
    expect(buildReceiptText({ isDelivery: true, endereco: 'Rua QA', itens: [] }, '58mm'))
        .toMatch(/\* DELIVERY \*[\s\S]*End: Rua QA/);
    expect(buildReceiptText({ isDelivery: false, itens: [] }, '58mm'))
        .toMatch(/\* RETIRADA \*[\s\S]*Retirada no balcao/);
});

test.each([
    '2026-12-07T01:15:00.000Z',
    new Date('2026-12-06T22:15:00-03:00'),
])('prévia e reimpressão preservam a hora original no horário de Brasília (%s)', criado_em => {
    const expected = 'Pedido: 06/12/2026, 22:15';
    const props = { isOpen: true, onClose: jest.fn(), order: { ...order, criado_em } };
    const view = render(<PrintModal {...props} />);
    expect(screen.getByText(expected)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Imprimir' }));
    jest.useFakeTimers({ now: Date.UTC(2027, 0, 1) });
    try {
        view.rerender(<PrintModal {...props} />);
        fireEvent.click(screen.getByRole('button', { name: 'Imprimir' }));
        fireEvent.click(screen.getByRole('button', { name: /Imprimir no celular/ }));
    } finally {
        jest.useRealTimers();
    }
    for (const [thermal] of jest.mocked(printThermal).mock.calls) {
        const html = new DOMParser().parseFromString(thermal.bodyHtml, 'text/html');
        expect(html.querySelector('.zf-sub')?.textContent).toBe(expected);
    }
    const [data, paper] = jest.mocked(printViaRawBT).mock.calls[0];
    expect(buildReceiptText(data, paper)).toContain(expected);
});

test.each([null, '2026-12-07T12:30:00', 'data inválida'])('ticket sinaliza hora ausente ou não confiável (%s)', criado_em => {
    render(<PrintModal isOpen onClose={jest.fn()} order={{ ...order, criado_em }} />);
    expect(screen.getByText('Horário do pedido indisponível')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Imprimir no celular/ }));
    const [data, paper] = jest.mocked(printViaRawBT).mock.calls[0];
    expect(buildReceiptText(data, paper)).toContain('Horario do pedido indisponivel');
});

test.each([
    ['58mm', '2026-12-07 00:15:00', 'agendado'],
    ['80mm', '2026-12-07T00:15:00', 'preparando'],
] as const)('ticket em %s separa o agendamento da criação, inclusive depois de iniciar o preparo', (largura, data_agendamento, status) => {
    render(<PrintModal isOpen onClose={jest.fn()} order={{
        ...order, status, data_agendamento, criado_em: '2026-12-07T01:15:00.000Z',
    }} />);
    const scheduled = 'Agendado: 07/12/2026 às 00:15';
    expect(screen.getByText('Pedido: 06/12/2026, 22:15')).toBeInTheDocument();
    expect(screen.getByText(scheduled)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: largura }));
    fireEvent.click(screen.getByRole('button', { name: 'Imprimir' }));
    const [thermal] = jest.mocked(printThermal).mock.calls[0];
    const html = new DOMParser().parseFromString(thermal.bodyHtml, 'text/html');
    expect(Array.from(html.querySelectorAll('.zf-sub'), x => x.textContent))
        .toEqual(['Pedido: 06/12/2026, 22:15', scheduled]);
    fireEvent.click(screen.getByRole('button', { name: /Imprimir no celular/ }));
    const [raw, paper] = jest.mocked(printViaRawBT).mock.calls[0];
    const text = buildReceiptText(raw, paper);
    expect(text).toContain('Pedido: 06/12/2026, 22:15');
    expect(text).toContain('Agendado: 07/12/2026 as 00:15');
});

test.each([
    ['pendente', null, false],
    ['agendado', null, true],
    ['agendado', '2026-02-31 14:00:00', true],
] as const)('ticket não inventa a data do agendamento (%s, %s)', (status, data_agendamento, unknown) => {
    render(<PrintModal isOpen onClose={jest.fn()} order={{ ...order, status, data_agendamento }} />);
    expect(screen.queryByText('Agendamento indisponível') !== null).toBe(unknown);
    expect(screen.queryByText(/^Agendado:/)).not.toBeInTheDocument();
});

test.each(['58mm', '80mm'] as const)('cartão online pendente aparece na prévia e nas impressões em %s', largura => {
    render(<PrintModal isOpen onClose={jest.fn()} order={{
        ...order, status: 'pagamento_pendente', forma_pagamento: 'cartao',
        data_agendamento: '2026-12-07 19:00:00', aguarda_cartao_agendado: true,
    }} />);
    const pending = 'Cartão online: aguardando confirmação';
    expect(screen.getByText(pending)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: largura }));
    fireEvent.click(screen.getByRole('button', { name: 'Imprimir' }));
    const [thermal] = jest.mocked(printThermal).mock.calls[0];
    const html = new DOMParser().parseFromString(thermal.bodyHtml, 'text/html');
    expect(html.body.textContent).toContain(pending);
    fireEvent.click(screen.getByRole('button', { name: /Imprimir no celular/ }));
    const [data, paper] = jest.mocked(printViaRawBT).mock.calls[0];
    expect(buildReceiptText(data, paper)).toMatch(/Cartao online: aguardando\s+confirmacao/);
});

test.each([
    ['cartao', 'pagamento_pendente', false],
    ['cartao', 'pagamento_pendente', undefined],
    ['cartao', 'cancelado', true],
    ['cartao', 'agendado', false],
    ['dinheiro', 'pagamento_pendente', true],
] as const)('não infere pendência nem aprovação pelo meio de pagamento (%s, %s, %s)', (forma_pagamento, status, aguarda_cartao_agendado) => {
    render(<PrintModal isOpen onClose={jest.fn()} order={{
        ...order, forma_pagamento, status, aguarda_cartao_agendado, data_agendamento: '2026-12-07 19:00:00',
    }} />);
    expect(screen.queryByText(/Cartão online:|Cartão confirmado|Pagamento aprovado/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Imprimir no celular/ }));
    const [data, paper] = jest.mocked(printViaRawBT).mock.calls[0];
    expect(buildReceiptText(data, paper)).not.toMatch(/Cartao online:|Cartao confirmado|Pagamento aprovado/i);
});

test.each(['58mm', '80mm'] as const)('reimpressão de cancelado em %s mantém aviso destacado e itens do histórico', largura => {
    render(<PrintModal isOpen onClose={jest.fn()} order={{
        ...order, status: 'cancelado', forma_pagamento: 'pix', status_pix_expedicao: 'confirmado',
    }} />);
    expect(screen.getByText('PEDIDO CANCELADO')).toBeInTheDocument();
    expect(screen.getByText('Não preparar este pedido')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: largura }));
    fireEvent.click(screen.getByRole('button', { name: 'Imprimir' }));
    const [thermal] = jest.mocked(printThermal).mock.calls[0];
    const html = new DOMParser().parseFromString(thermal.bodyHtml, 'text/html');
    expect(html.querySelector('.zf-cancelled')?.textContent).toContain('PEDIDO CANCELADO');
    expect(html.querySelector('.zf-cancelled')?.textContent).toContain('Não preparar este pedido');
    expect(html.querySelector('.zf-li')?.textContent).toContain('Item QA');
    expect(html.body.textContent).not.toContain('Pix confirmado');

    fireEvent.click(screen.getByRole('button', { name: /Imprimir no celular/ }));
    const [data, paper] = jest.mocked(printViaRawBT).mock.calls[0];
    const text = buildReceiptText(data, paper);
    expect(text).toMatch(/PEDIDO CANCELADO[\s\S]*Nao preparar este pedido[\s\S]*Item QA/);
    expect(text).not.toContain('Pix confirmado');
});

test('pedido em preparo mantém o ticket normal', () => {
    render(<PrintModal isOpen onClose={jest.fn()} order={{ ...order, status: 'preparando' }} />);
    expect(screen.queryByText('PEDIDO CANCELADO')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Imprimir no celular/ }));
    const [data, paper] = jest.mocked(printViaRawBT).mock.calls[0];
    expect(buildReceiptText(data, paper)).not.toMatch(/PEDIDO CANCELADO|Nao preparar este pedido/);
});

test('cópia salva trata a confirmação de Pix como registro anterior, e a versão atual não recebe o aviso', () => {
    const props = {
        isOpen: true, onClose: jest.fn(),
        order: { ...order, forma_pagamento: 'pix', status_pix_expedicao: 'confirmado' as const },
    };
    const view = render(<PrintModal {...props} usingSavedOrders />);
    expect(screen.getByText('CÓPIA DE DADOS SALVOS')).toBeInTheDocument();
    expect(screen.getByText('Último registro: Pix confirmado')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Imprimir' }));
    const [thermal] = jest.mocked(printThermal).mock.calls[0];
    const html = new DOMParser().parseFromString(thermal.bodyHtml, 'text/html');
    expect(html.querySelector('.zf-saved')?.textContent).toContain('Confira o status antes de preparar.');
    expect(html.body.textContent).toContain('Último registro: Pix confirmado');

    view.rerender(<PrintModal {...props} usingSavedOrders={false} />);
    expect(screen.queryByText('CÓPIA DE DADOS SALVOS')).not.toBeInTheDocument();
    expect(screen.getByText('Pix confirmado')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Imprimir no celular/ }));
    const [data, width] = jest.mocked(printViaRawBT).mock.calls[0];
    expect(buildReceiptText(data, width)).not.toMatch(/COPIA DE DADOS SALVOS|Ultimo registro/);
});

test('RawBT mantém a identificação de cópia salva e de pedido cancelado juntas', () => {
    render(<PrintModal isOpen onClose={jest.fn()} usingSavedOrders order={{ ...order, status: 'cancelado' }} />);
    fireEvent.click(screen.getByRole('button', { name: /Imprimir no celular/ }));
    const [data, width] = jest.mocked(printViaRawBT).mock.calls[0];
    const text = buildReceiptText(data, width);
    expect(text).toMatch(/COPIA DE DADOS SALVOS[\s\S]*Confira o status antes de\s+preparar\.[\s\S]*PEDIDO CANCELADO/);
});

test('cabeçalho usa o mesmo nome fantasia na prévia e em ambas as impressões', () => {
    const companyName = 'Café Jardim Alto Confeitaria e Salgados';
    render(<PrintModal isOpen onClose={jest.fn()} order={{
        ...order, empresa_nome: ` ${companyName} `, nome_empresa: 'Nome alternativo',
    }} />);
    expect(screen.getByText(companyName.toUpperCase())).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '58mm' }));
    fireEvent.click(screen.getByRole('button', { name: 'Imprimir' }));
    const [thermal] = jest.mocked(printThermal).mock.calls[0];
    const html = new DOMParser().parseFromString(thermal.bodyHtml, 'text/html');
    expect(html.querySelector('.zf-name')?.textContent).toBe(companyName.toUpperCase());
    fireEvent.click(screen.getByRole('button', { name: /Imprimir no celular/ }));
    const [data, width] = jest.mocked(printViaRawBT).mock.calls[0];
    const lines = buildReceiptText(data, width).split('\n').slice(0, 2);
    expect(lines.map(line => line.trim()).join(' ')).toBe('CAFE JARDIM ALTO CONFEITARIA E SALGADOS');
    expect(lines.every(line => line.length <= 32)).toBe(true);
});

test.each([
    ['mesa', '', false], ['mesa', '', true],
    ['retirada', 'Painel', false], ['retirada', 'Painel', true],
] as const)('pedido de %s (canal=%s, cópia salva=%s) mostra escolhas sem recalcular o preço', (tipo_entrega, canal, cached) => {
    const composedOrder = {
        ...order, tipo_entrega, canal, numero_mesa: tipo_entrega === 'mesa' ? 4 : null,
        itens: JSON.stringify([{
            produto: 'Pizza grande', quantidade: 2, preco_unitario: 32, subtotal: 64,
            isComposite: true, observacao: 'Sem cebola',
            complements: [
                { nome: 'Mussarela', fator_proporcao: 0.5, preco: 30 },
                { nome: 'Calabresa', fator_proporcao: 0.5, preco: 34 },
                { nome: 'Farinha estoque', receita_tipo: 'item_base' },
            ],
        }]),
        valor_total: 64, taxa_entrega: 0, desconto: 0, subtotal: 64,
    } as unknown as OrderWithClient;
    const source = cached ? toCachedExpeditionOrder(composedOrder) : composedOrder;
    if (cached) {
        expect(JSON.stringify(source.itens)).not.toMatch(/Farinha estoque|fator_proporcao/);
    }
    render(<PrintModal isOpen onClose={jest.fn()} order={source} usingSavedOrders={cached} />);
    expect(screen.getByText('+ Mussarela')).toBeInTheDocument();
    expect(screen.getByText('+ Calabresa')).toBeInTheDocument();
    expect(screen.queryByText(/Farinha estoque/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Imprimir' }));
    const [thermal] = jest.mocked(printThermal).mock.calls[0];
    const html = new DOMParser().parseFromString(thermal.bodyHtml, 'text/html');
    expect([...html.querySelectorAll('.zf-component')].map(node => node.textContent)).toEqual(['+ Mussarela', '+ Calabresa']);
    expect(html.querySelector('.zf-li')?.textContent).toContain('R$ 64,00');

    fireEvent.click(screen.getByRole('button', { name: /Imprimir no celular/ }));
    const [data, width] = jest.mocked(printViaRawBT).mock.calls[0];
    const raw = buildReceiptText(data, width);
    expect(raw).toMatch(/Pizza grande[\s\S]*\+ Mussarela[\s\S]*\+ Calabresa[\s\S]*Sem cebola/);
    expect(raw).toMatch(/TOTAL +R\$ 64,00/);
    expect(raw).not.toMatch(/Farinha estoque|R\$ 30,00|R\$ 34,00/);
});

test.each([false, true])('item do cardápio não duplica o sabor nem imprime a receita (cópia salva=%s)', cached => {
    const publicOrder = {
        ...order, tipo_entrega: 'retirada', canal: '',
        itens: [{
            produto: 'Pizza (Mussarela)', isComposite: true,
            complements: [{ nome: 'Mussarela' }, { nome: 'Insumo interno' }],
        }],
    } as unknown as OrderWithClient;
    const source = cached ? toCachedExpeditionOrder(publicOrder) : publicOrder;
    if (cached) expect(JSON.stringify(source.itens)).not.toContain('complements');
    render(<PrintModal isOpen onClose={jest.fn()} order={source} usingSavedOrders={cached} />);
    expect(screen.getByText('Pizza (Mussarela)')).toBeInTheDocument();
    expect(screen.queryByText('+ Mussarela')).not.toBeInTheDocument();
    expect(screen.queryByText('+ Insumo interno')).not.toBeInTheDocument();
});
