import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ComandaComPedidos, MesaComDetalhes } from '@/app/actions/tables';
import { buildTableReceiptText, printTableViaRawBT } from '@/lib/rawbt-print';
import { printThermal } from '@/lib/thermal-print';
import TablePrintModal from './table-print-modal';

jest.mock('@/lib/thermal-print', () => ({ ...jest.requireActual('@/lib/thermal-print'), printThermal: jest.fn() }));
jest.mock('@/lib/rawbt-print', () => ({
  ...jest.requireActual('@/lib/rawbt-print'), printTableViaRawBT: jest.fn(), isIOS: () => false,
}));
jest.mock('motion/react', () => ({
  AnimatePresence: ({ children }: React.PropsWithChildren) => children,
  motion: { div: ({ initial, animate, exit, ...props }: Record<string, unknown>) => React.createElement('div', props) },
}));

const pizza = {
  produto: 'Pizza grande', quantidade: 2, preco_unitario: '32.00', isComposite: true, observacao: 'Sem cebola',
  complements: [
    { nome: 'Mussarela', preco: 30, fator_proporcao: 0.5 },
    { nome: 'Frango com requeijão cremoso e tomate seco', preco: 34, fator_proporcao: 0.5 },
    { nome: 'Massa interna', receita_tipo: 'item_base' },
  ],
};
const comanda: ComandaComPedidos = {
  id: 11, mesa_id: 1, store_id: '1', nome_cliente: 'Ana QA', status: 'aberta',
  pedidos: [{ id: 101, tipo_entrega: 'mesa', valor_total: '64.00', itens: JSON.stringify([pizza]) }],
};
const segunda: ComandaComPedidos = {
  ...comanda, id: 12, nome_cliente: 'Bia QA',
  pedidos: [{ id: 102, tipo_entrega: 'mesa', valor_total: '6.00', itens: [{
    produto: 'Suco', quantidade: 1, preco_unitario: 6, complements: [{ nome: 'Insumo interno' }],
  }] }],
};
const mesa: MesaComDetalhes = {
  id: 1, store_id: '1', numero: 4, status: 'ocupada', comandas: [comanda, segunda], taxa_entrega: 5, total_mesa: 75,
};

beforeEach(() => {
  jest.clearAllMocks();
  localStorage.clear();
});

test.each([
  ['mesa', '58mm'], ['mesa', '80mm'], ['comanda', '58mm'], ['comanda', '80mm'],
] as const)('%s em %s mostra os sabores junto do item, sem mudar preço ou total', (tipo, largura) => {
  render(<TablePrintModal isOpen onClose={jest.fn()} mesa={mesa} comanda={comanda} tipo={tipo} />);
  const choices = ['+ Mussarela', '+ Frango com requeijão cremoso e tomate seco'];
  const bloco = screen.getByText('Ana QA').parentElement!;
  const preview = within(bloco);
  for (const choice of choices) expect(preview.getByText(choice)).toBeInTheDocument();
  expect(preview.getByText('Pizza grande').parentElement).toHaveTextContent('2xPizza grandeR$ 64,00');
  expect(screen.queryByText(/Massa interna|Insumo interno/)).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: largura }));
  fireEvent.click(screen.getByRole('button', { name: 'Imprimir' }));
  fireEvent.click(screen.getByRole('button', { name: /Imprimir no celular/ }));
  const [thermal] = jest.mocked(printThermal).mock.calls[0];
  const html = new DOMParser().parseFromString(thermal.bodyHtml, 'text/html');
  expect(thermal.largura).toBe(largura);
  expect([...html.querySelectorAll('.zf-component')].map(el => el.textContent)).toEqual(choices);
  expect(html.querySelector('.zf-li')?.textContent).toBe('2xPizza grandeR$ 64,00');

  const [data, paper] = jest.mocked(printTableViaRawBT).mock.calls[0];
  expect(paper).toBe(largura);
  const raw = buildTableReceiptText(data, paper);
  expect(raw).toMatch(/Pizza grande +R\$ 64,00\n  \+ Mussarela\n  \+ Frango com requeijao\s+cremoso\s+e tomate seco\n +> Sem cebola/);
  expect(raw.split('\n').filter(line => /^  [^ ]/.test(line)).every(line => line.length <= (largura === '58mm' ? 32 : 48))).toBe(true);
  expect(raw).not.toMatch(/Massa interna|Insumo interno|R\$ 30,00|R\$ 34,00/);

  if (tipo === 'mesa') {
    expect(screen.getByText('Bia QA')).toBeInTheDocument();
    expect(html.querySelector('.zf-total')?.textContent).toBe('TOTALR$ 75,00');
    expect(raw).toMatch(/Bia QA[\s\S]*Taxa de entrega +R\$ 5,00[\s\S]*TOTAL +R\$ 75,00/);
  } else {
    expect(screen.queryByText('Bia QA')).not.toBeInTheDocument();
    expect(html.querySelector('.zf-total')).toBeNull();
    expect(raw).toMatch(/Subtotal +R\$ 64,00/);
    expect(raw).not.toMatch(/Bia QA|Taxa de entrega|TOTAL/);
  }
});
