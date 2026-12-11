import { render, screen, within } from '@testing-library/react';
import OrderDetailsModal from './order-details-modal';
import { toCachedExpeditionOrder } from '@/lib/expedition-cache';
import type { OrderWithClient } from '@/app/actions/orders';

function open(details: Record<string, unknown>) {
  render(<OrderDetailsModal isOpen onClose={jest.fn()} order={{ id: 52, ...details }} />);
}

test('pedido de mesa usa o número cadastrado e não mostra endereço antigo', () => {
  open({
    tipo_entrega: 'mesa', numero_mesa: 7, nome_cliente: 'Cliente QA',
    endereco_entrega: 'Endereço antigo QA', bairro_entrega: 'Bairro QA',
  });
  expect(screen.getByRole('heading', { name: 'Consumo no local' })).toBeInTheDocument();
  expect(screen.getByText('Mesa 7')).toBeInTheDocument();
  expect(screen.queryByText('Endereço antigo QA')).not.toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: 'Endereço de Entrega' })).not.toBeInTheDocument();
});

test('pedido antigo de mesa sem número não inventa uma mesa', () => {
  open({ tipo_entrega: 'mesa', numero_mesa: null });
  expect(screen.getByText('Pedido de mesa')).toBeInTheDocument();
  expect(screen.queryByText(/Endereço não informado/)).not.toBeInTheDocument();
});

test.each(['retirada', null])('retirada no balcão preservada com tipo %s', tipo_entrega => {
  open({ tipo_entrega, endereco_entrega: 'Retirada no balcão' });
  expect(screen.getByRole('heading', { name: 'Retirada' })).toBeInTheDocument();
  expect(screen.getByText('Retirada no balcão')).toBeInTheDocument();
});

test('entrega mantém endereço e bairro', () => {
  open({ tipo_entrega: 'delivery', endereco_entrega: 'Rua QA, 5', bairro_entrega: 'Centro' });
  expect(screen.getByRole('heading', { name: 'Endereço de Entrega' })).toBeInTheDocument();
  expect(screen.getByText('Rua QA, 5')).toBeInTheDocument();
  expect(screen.getByText('Bairro: Centro')).toBeInTheDocument();
});


test.each([
  ['mesa', '', false], ['mesa', '', true],
  ['retirada', 'Painel', false], ['retirada', 'Painel', true],
] as const)('detalhes de %s (%s, salvo=%s) mostram as escolhas no item correto', (tipo_entrega, canal, salvo) => {
  const order = {
    id: 52, tipo_entrega, canal, status: 'preparando',
    itens: JSON.stringify([{
      produto: 'Pizza grande', quantidade: 2, preco: 32, subtotal: 64, isComposite: true,
      observacao: 'Sem cebola',
      complements: [
        { nome: ' Mussarela\n fresca ', preco: 30 }, { nome: 'Calabresa', fator_proporcao: 0.5 },
        { nome: 'Massa interna', receita_tipo: 'item_base' },
      ],
    }, {
      produto: 'Suco', quantidade: 1, preco: 6, complements: [{ nome: 'Receita interna do suco' }],
    }]),
  } as OrderWithClient;
  open({ ...(salvo ? toCachedExpeditionOrder(order) : order) });
  const pizza = within(screen.getByText('2x Pizza grande').parentElement!.parentElement!);
  expect(pizza.getAllByRole('listitem').map(el => el.textContent)).toEqual(['+ Mussarela fresca', '+ Calabresa']);
  expect(pizza.getByText('Obs: Sem cebola')).toBeInTheDocument();
  expect(pizza.getByText('R$ 64,00')).toBeInTheDocument();
  expect(screen.queryByText(/Massa interna|Receita interna do suco/)).not.toBeInTheDocument();
  expect(within(screen.getByText('1x Suco').parentElement!).queryByRole('list')).not.toBeInTheDocument();
});

test.each([false, true])('cardápio público não repete sabor nem mostra a receita (salvo=%s)', salvo => {
  const order = {
    id: 52, tipo_entrega: 'retirada', canal: '', status: 'preparando', origem: 'cardapio_publico',
    itens: [{ produto: 'Pizza (Calabresa)', isComposite: true,
      complements: [{ nome: 'Calabresa' }, { nome: 'Insumo interno' }] }],
  } as unknown as OrderWithClient;
  open({ ...(salvo ? toCachedExpeditionOrder(order) : order) });
  expect(screen.getByText('1x Pizza (Calabresa)')).toBeInTheDocument();
  expect(screen.queryByText(/Insumo interno|^\+ Calabresa$/)).not.toBeInTheDocument();
});

test('lista inválida não impede abrir os detalhes', () => {
  open({ tipo_entrega: 'mesa', itens: JSON.stringify({ produto: 'Inválido' }) });
  expect(screen.getByText('Nenhum item encontrado')).toBeInTheDocument();
});

test.each([
  ['mesa', '', false], ['mesa', '', true],
  ['retirada', 'Painel', false], ['retirada', 'Painel', true],
] as const)('detalhes de %s (%s, salvo=%s) usam o preço salvo sem mudar o total', (tipo_entrega, canal, salvo) => {
  const order = {
    id: 52, tipo_entrega, canal, status: 'preparando', valor_total: '50.73',
    itens: JSON.stringify([
      { produto: 'Dois lanches', quantidade: '2', preco_unitario: '19.50', subtotal: null },
      { produto: 'Valor registrado', quantidade: 3, preco: 7, subtotal: '18.00' },
      { produto: 'Cortesia', quantidade: 1, preco: 10, subtotal: 0 },
      { produto: 'Item sem preço', quantidade: 1, preco_unitario: '' },
      { produto: 'Item antigo', qtd: 3, valor_unitario: '2.50' },
    ]),
  } as OrderWithClient;

  open({ ...(salvo ? toCachedExpeditionOrder(order) : order) });
  const linhas = [
    ['2x Dois lanches', 'R$ 39,00'],
    ['3x Valor registrado', 'R$ 18,00'],
    ['1x Cortesia', 'R$ 0,00'],
    ['1x Item sem preço', 'Não disponível'],
    ['3x Item antigo', 'R$ 7,50'],
  ];
  for (const [nome, valor] of linhas) {
    const row = screen.getByText(nome).parentElement!.parentElement!;
    expect(within(row).getByText(valor)).toBeInTheDocument();
  }
  expect(within(screen.getByText('Total', { exact: true }).parentElement!).getByText('R$ 50,73')).toBeInTheDocument();
});

test.each([
  [undefined, false, 'Não registrado'],
  [null, true, 'Não registrado'],
  ['', false, 'Não registrado'],
  ['inválido', true, 'Não registrado'],
  [0, false, 'R$ 0,00'],
  ['0.00', true, 'R$ 0,00'],
  ['35.00', false, 'R$ 35,00'],
  ['35.00', true, 'R$ 35,00'],
] as const)('subtotal %s (salvo=%s) aparece como %s sem alterar as outras linhas', (subtotal, salvo, expected) => {
  const order = {
    id: 52, tipo_entrega: 'delivery', status: 'preparando',
    subtotal, desconto: '3.25', taxa_entrega: '5.75', valor_total: '37.50',
    itens: JSON.stringify([{ produto: 'Lanche', quantidade: 2, preco: '22.00' }]),
  } as OrderWithClient;
  open({ ...(salvo ? toCachedExpeditionOrder(order) : order) });

  for (const [rotulo, valor] of [
    ['Subtotal', expected], ['Desconto', '-R$ 3,25'],
    ['Taxa de Entrega', 'R$ 5,75'], ['Total', 'R$ 37,50'],
  ]) {
    const row = screen.getByText(rotulo, { exact: true }).parentElement!;
    expect(within(row).getByText(valor, { exact: true })).toBeInTheDocument();
  }
});

test.each([
  ['cardapio_publico', 'mesa', 'Cardápio Online'],
  ['mesa', 'mesa', 'Mesa / Comanda'],
  ['painel', 'retirada', 'Painel Admin'],
  ['ifood', 'delivery', 'iFood'],
  [null, 'mesa', 'Não registrada'],
] as const)('origem %s não é deduzida pelo tipo de atendimento (%s)', (origem_expedicao, tipo_entrega, label) => {
  const order = { id: 52, origem_expedicao, tipo_entrega, status: 'preparando', itens: null } as OrderWithClient;
  const { rerender } = render(<OrderDetailsModal isOpen onClose={jest.fn()} order={order} />);
  expect(screen.getByText(`Origem: ${label}`)).toBeInTheDocument();
  rerender(<OrderDetailsModal isOpen onClose={jest.fn()} order={toCachedExpeditionOrder(order)} />);
  expect(screen.getByText(`Origem: ${label}`)).toBeInTheDocument();
});

test('cópia anterior usa o canal manual registrado, sem adivinhar a origem quando ele falta', () => {
  const { rerender } = render(<OrderDetailsModal isOpen onClose={jest.fn()} order={{ id: 52, canal: 'Painel' }} />);
  expect(screen.getByText('Origem: Painel Admin')).toBeInTheDocument();
  rerender(<OrderDetailsModal isOpen onClose={jest.fn()} order={{ id: 53, tipo_entrega: 'mesa' }} />);
  expect(screen.getByText('Origem: Não registrada')).toBeInTheDocument();
});

test.each([
  ['pix', 'pagamento_pendente', 'aguardando', false, 'Pix aguardando confirmação'],
  ['pix', 'pagamento_pendente', 'verificando', false, 'Pix em verificação'],
  ['pix', 'preparando', 'confirmado', false, 'Pix confirmado'],
  ['pix', 'pagamento_pendente', 'encerrado', false, 'Cobrança Pix encerrada'],
  ['pix', 'pagamento_pendente', 'nao_iniciado', false, 'Cobrança Pix não iniciada'],
  ['cartao', 'pagamento_pendente', null, true, 'Cartão online: aguardando confirmação'],
] as const)('%s %s %s mostra a confirmação correta online e o último registro offline', (forma_pagamento, status, status_pix_expedicao, aguarda_cartao_agendado, label) => {
  const order = { id: 52, forma_pagamento, status, status_pix_expedicao, aguarda_cartao_agendado, itens: null } as OrderWithClient;
  const { rerender } = render(<OrderDetailsModal order={order} isOpen onClose={jest.fn()} />);
  expect(screen.getByText(label)).toBeInTheDocument();
  rerender(<OrderDetailsModal order={toCachedExpeditionOrder(order)} isOpen onClose={jest.fn()} usingSavedOrders />);
  expect(screen.getByText(`Último registro: ${label}`)).toBeInTheDocument();
});

test.each([
  { forma_pagamento: 'pix', status: 'pendente' },
  { forma_pagamento: 'cartao', status: 'pagamento_pendente' },
  { forma_pagamento: 'pix', status: 'cancelado', status_pix_expedicao: 'confirmado' },
  { forma_pagamento: 'cartao', status: 'cancelado', aguarda_cartao_agendado: true },
])('não inventa confirmação para pedido manual ou cancelado (%j)', order => {
  open(order);
  expect(screen.queryByText(/aguardando confirmação|Pix confirmado|em verificação/i)).not.toBeInTheDocument();
});

test('pedido que saiu do quadro não mostra uma confirmação antiga', () => {
  render(<OrderDetailsModal isOpen onClose={jest.fn()} order={{
    id: 52, forma_pagamento: 'pix', status_pix_expedicao: 'confirmado',
  }} showingOpeningSnapshot />);
  expect(screen.getByText('Status do pagamento indisponível')).toBeInTheDocument();
  expect(screen.queryByText(/Pix confirmado/i)).not.toBeInTheDocument();
});

test('detalhes já abertos passam a destacar cancelamento, mesmo com Pix confirmado antes', () => {
  const order = {
    id: 52, status: 'preparando', forma_pagamento: 'pix', status_pix_expedicao: 'confirmado',
    observacoes: 'Cancelado: Cliente desistiu',
  };
  const { rerender } = render(<OrderDetailsModal isOpen order={order} onClose={jest.fn()} />);
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(screen.getByText('Pix confirmado')).toBeInTheDocument();

  rerender(<OrderDetailsModal isOpen order={{ ...order, status: 'cancelado' }} onClose={jest.fn()} />);
  const warning = within(screen.getByRole('alert'));
  expect(warning.getByText('PEDIDO CANCELADO')).toBeInTheDocument();
  expect(warning.getByText('Não preparar este pedido')).toBeInTheDocument();
  expect(warning.queryByText('Último registro:')).not.toBeInTheDocument();
  expect(screen.queryByText('Pix confirmado')).not.toBeInTheDocument();
  expect(screen.getByText('Cancelado: Cliente desistiu')).toBeInTheDocument();
});

test('cópia offline mostra cancelamento como último registro e mantém o aviso de não preparar', () => {
  const order = { id: 52, status: 'cancelado', itens: null, forma_pagamento: 'cartao' } as OrderWithClient;
  render(<OrderDetailsModal isOpen order={toCachedExpeditionOrder(order)} onClose={jest.fn()} usingSavedOrders />);
  const warning = within(screen.getByRole('alert'));
  expect(warning.getByText('Último registro:')).toBeInTheDocument();
  expect(warning.getByText('PEDIDO CANCELADO')).toBeInTheDocument();
  expect(warning.getByText('Não preparar este pedido')).toBeInTheDocument();
});

test('cobrança Pix encerrada não significa pedido cancelado', () => {
  open({ forma_pagamento: 'pix', status: 'pagamento_pendente', status_pix_expedicao: 'encerrado' });
  expect(screen.getByText('Cobrança Pix encerrada')).toBeInTheDocument();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

test('a ficha inteira indica quando está mostrando a cópia salva e retira o aviso ao atualizar', () => {
  const order = { id: 52, status: 'preparando', itens: null, forma_pagamento: 'pix',
    status_pix_expedicao: 'confirmado' } as OrderWithClient;
  const { rerender } = render(<OrderDetailsModal isOpen order={toCachedExpeditionOrder(order)}
    onClose={jest.fn()} usingSavedOrders />);
  expect(within(screen.getByRole('status')).getByText('Cópia de dados salvos')).toBeInTheDocument();
  expect(screen.getByText('Último registro: Pix confirmado')).toBeInTheDocument();

  rerender(<OrderDetailsModal isOpen order={order} onClose={jest.fn()} />);
  expect(screen.queryByRole('status')).not.toBeInTheDocument();
  expect(screen.getByText('Pix confirmado')).toBeInTheDocument();
});

test('cópia da abertura é distinguida de dados salvos e mantém o aviso de cancelamento', () => {
  render(<OrderDetailsModal isOpen order={{ id: 52, status: 'cancelado', forma_pagamento: 'pix' }}
    onClose={jest.fn()} usingSavedOrders showingOpeningSnapshot />);
  const notice = within(screen.getByRole('status'));
  expect(notice.getByText('Pedido sem atualização')).toBeInTheDocument();
  expect(notice.getByText(/quando foi aberta/)).toBeInTheDocument();
  expect(notice.queryByText('Cópia de dados salvos')).not.toBeInTheDocument();
  expect(within(screen.getByRole('alert')).getByText('Não preparar este pedido')).toBeInTheDocument();
  expect(screen.getByText('Status do pagamento indisponível')).toBeInTheDocument();
});

test.each([
  ['agendado', false],
  ['agendado', true],
  ['preparando', false],
  ['pagamento_pendente', true],
] as const)('ficha %s (salva=%s) distingue o agendamento da criação em Brasília', (status, salvo) => {
  const order = {
    id: 52, status, criado_em: '2026-12-07T01:15:00Z', data_agendamento: '2026-12-07 00:15:59.123',
    observacoes: 'Deixar na portaria', itens: null,
  } as OrderWithClient;
  render(<OrderDetailsModal isOpen onClose={jest.fn()} order={salvo ? toCachedExpeditionOrder(order) : order}
    usingSavedOrders={salvo} />);
  expect(screen.getByText('Pedido feito em: 06/12/2026, 22:15')).toBeInTheDocument();
  expect(screen.getByText('Agendado: 07/12/2026 às 00:15')).toBeInTheDocument();
  expect(screen.getByText('Deixar na portaria')).toBeInTheDocument();
});

test.each([
  ['agendado', '2026-02-31 09:00:00', true],
  ['agendado', null, true],
  ['pendente', null, false],
] as const)('não inventa horários quando faltam ou são inválidos (%s, %s)', (status, data_agendamento, showUnavailable) => {
  open({ status, data_agendamento, criado_em: '2026-12-07T01:15:00' });
  expect(screen.getByText('Horário do pedido indisponível')).toBeInTheDocument();
  expect(screen.queryByText(/^Agendado:/)).not.toBeInTheDocument();
  expect(Boolean(screen.queryByText('Agendamento indisponível'))).toBe(showUnavailable);
});

const scheduleSnapshot = { data_agendamento: '2026-12-07 18:00:00', itens: null };

test.each([
  [{ status: 'agendado', agendamento_liberado: false }, 'Aguarde o horário agendado antes de liberar o pedido.'],
  [{ status: 'agendado', agendamento_liberado: true, aguarda_confirmacao_pix: true }, 'Aguardando confirmação do Pix pelo Mercado Pago.'],
  [{ status: 'pagamento_pendente', agendamento_liberado: true, aguarda_cartao_agendado: true }, 'Aguarde a confirmação do pagamento online.'],
  [{ status: 'pagamento_pendente', agendamento_liberado: true }, 'Resolva a etapa de pagamento no quadro antes de preparar.'],
  [{ status: 'agendado', agendamento_liberado: true }, 'Horário atingido. Libere o pedido no quadro antes de preparar.'],
  [{ status: 'agendado', agendamento_liberado: true, data_agendamento: null }, 'Confira o horário no quadro antes de preparar.'],
] as const)('a ficha explica a liberação ou o bloqueio do agendamento (%j)', (row, label) => {
  open({ ...scheduleSnapshot, ...row });
  expect(screen.getByText(label)).toBeInTheDocument();
});

test.each(['cancelado', 'preparando', 'finalizado'])('agendamento %s não recebe instrução de liberação', status => {
  open({ ...scheduleSnapshot, status, agendamento_liberado: true });
  expect(screen.getByText('Agendado: 07/12/2026 às 18:00')).toBeInTheDocument();
  expect(screen.queryByText(/Horário atingido|antes de liberar|antes de preparar/i)).not.toBeInTheDocument();
});

test.each(['salvo', 'abertura'])('uma ficha %s não trata liberação antiga como atual', fonte => {
  const order = { id: 52, ...scheduleSnapshot, status: 'agendado', agendamento_liberado: true } as OrderWithClient;
  render(<OrderDetailsModal isOpen onClose={jest.fn()} order={fonte === 'salvo' ? toCachedExpeditionOrder(order) : order}
    usingSavedOrders={fonte === 'salvo'} showingOpeningSnapshot={fonte === 'abertura'} />);
  expect(screen.getByText('Não foi possível verificar a liberação para preparo.')).toBeInTheDocument();
  expect(screen.queryByText(/Horário atingido/)).not.toBeInTheDocument();
});
