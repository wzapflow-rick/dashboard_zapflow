import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import PrintModal from './print-modal';
import { buildReceiptText, printViaRawBT } from '@/lib/rawbt-print';
import { printThermal } from '@/lib/thermal-print';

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
