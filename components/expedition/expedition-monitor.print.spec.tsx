import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import ExpeditionMonitor from './expedition-monitor';
import { getOrders, updateOrderStatus } from '@/app/actions/orders';
import { printThermal } from '@/lib/thermal-print';
import { buildReceiptText, printViaRawBT } from '@/lib/rawbt-print';
import { toast } from 'sonner';
import { useOffline } from '@/hooks/use-offline';
import type { ExpeditionSnapshot } from '@/lib/offline-store';

jest.mock('@/app/actions/orders', () => ({ getOrders: jest.fn(), updateOrderStatus: jest.fn() }));
jest.mock('@/app/actions/mercadopago', () => ({}));
jest.mock('@/app/actions/onboarding-status', () => ({ getOnboardingStatus: jest.fn(async () => null) }));
jest.mock('@/hooks/use-offline', () => ({ useOffline: jest.fn() }));
jest.mock('@/components/ui/contextual-banner', () => ({ ContextualBanner: () => null }));
jest.mock('@/components/expedition/register-customer-modal', () => () => null);
jest.mock('@/components/expedition/stock-warning-modal', () => () => null);
jest.mock('@/components/expedition/order-details-modal', () => ({ isOpen, order, onClose, usingSavedOrders, showingOpeningSnapshot }: {
  isOpen: boolean; order: { id: number; status_pix_expedicao?: string }; onClose: () => void; usingSavedOrders?: boolean; showingOpeningSnapshot?: boolean;
}) => isOpen ? (
  <div role="dialog" aria-label={`Detalhes QA #${order.id}`}>
    <button onClick={onClose}>Fechar detalhes QA</button>
    <span>{showingOpeningSnapshot ? 'Indisponível' : `${usingSavedOrders ? 'Salvo' : 'Live'}: ${order.status_pix_expedicao || 'sem status'}`}</span>
  </div>
) : null);
jest.mock('@/components/expedition/edit-order-modal', () => ({ isOpen, order, onClose }: {
  isOpen: boolean; order: { id: number }; onClose: () => void;
}) => isOpen ? (
  <div role="dialog" aria-label={`Editar QA #${order.id}`}>
    <button onClick={onClose}>Fechar edição QA</button>
  </div>
) : null);
jest.mock('@/components/modals/order-creator-modal', () => () => null);
jest.mock('@/lib/thermal-print', () => ({ ...jest.requireActual('@/lib/thermal-print'), printThermal: jest.fn() }));
jest.mock('@/lib/rawbt-print', () => ({ ...jest.requireActual('@/lib/rawbt-print'), printViaRawBT: jest.fn() }));
jest.mock('sonner', () => ({ toast: { info: jest.fn(), warning: jest.fn() } }));
jest.mock('@/components/expedition/kanban-column', () => ({
  KanbanColumn: ({ columnOrders, onSelectOrder, onCheckPix }: {
    columnOrders: { id: number; cliente_nome?: string; nome_cliente?: string }[];
    onSelectOrder: (id: number) => void;
    onCheckPix?: (id: number) => void;
  }) => columnOrders.map(order => (
    <div key={order.id}>
      <button onClick={() => onSelectOrder(order.id)}>{order.nome_cliente || order.cliente_nome}</button>
      {onCheckPix && order.id === 23 && <button onClick={() => onCheckPix(order.id)}>Consultar Pix QA</button>}
    </div>
  )),
}));

const label = 'Prévia de impressão do pedido selecionado';
const hint = 'Selecione um pedido visível no quadro para abrir a prévia.';

async function startMonitor() {
  render(<ExpeditionMonitor cacheScope="loja-qa" />);
  return screen.findByRole('button', { name: 'Cliente QA' });
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(useOffline).mockReturnValue({ isOnline: true, isOfflineReady: false } as ReturnType<typeof useOffline>);
  jest.mocked(getOrders).mockResolvedValue([
    { id: 23, status: 'pagamento_pendente', cliente_nome: 'Cliente QA', forma_pagamento: 'pix' },
    { id: 24, status: 'pendente', cliente_nome: 'Outro cliente' },
  ] as never);
});

test.each([0, 1])('botão responsivo %s abre a prévia do pedido selecionado sem imprimir nem avançar status', async index => {
  const card = await startMonitor();
  fireEvent.click(card);
  fireEvent.click(screen.getAllByRole('button', { name: label })[index]);
  expect(await screen.findByRole('heading', { name: 'Imprimir Ticket' })).toBeInTheDocument();
  expect(screen.getByText('#23')).toBeInTheDocument();
  expect(screen.queryByText('#24')).not.toBeInTheDocument();
  expect(printThermal).not.toHaveBeenCalled();
  expect(printViaRawBT).not.toHaveBeenCalled();
  expect(updateOrderStatus).not.toHaveBeenCalled();
});

test('sem seleção ou com pedido oculto pela busca, orienta sem abrir ficha de outro pedido', async () => {
  const card = await startMonitor();
  const print = screen.getAllByRole('button', { name: label })[0];
  fireEvent.click(print);
  expect(toast.info).toHaveBeenCalledWith(hint);
  fireEvent.click(card);
  fireEvent.change(screen.getByPlaceholderText('Buscar pedido...'), { target: { value: 'Outro cliente' } });
  fireEvent.click(print);
  expect(toast.info).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole('heading', { name: 'Imprimir Ticket' })).not.toBeInTheDocument();
});

test('atalho P abre a mesma prévia, sem capturar Ctrl+P nem digitação na busca', async () => {
  fireEvent.click(await startMonitor());
  expect(fireEvent.keyDown(window, { key: 'p', ctrlKey: true })).toBe(true);
  fireEvent.keyDown(screen.getByPlaceholderText('Buscar pedido...'), { key: 'p' });
  expect(screen.queryByRole('heading', { name: 'Imprimir Ticket' })).not.toBeInTheDocument();
  fireEvent.keyDown(window, { key: 'p' });
  expect(await screen.findByText('#23')).toBeInTheDocument();
});

test('após nova montagem offline, recupera composição, itens e troco da última leitura autorizada', async () => {
  let saved: ExpeditionSnapshot | null = null;
  const cacheExpeditionSnapshot = jest.fn(async (_scope: string, snapshot: ExpeditionSnapshot) => {
    saved = JSON.parse(JSON.stringify(snapshot));
  });
  const getCachedExpeditionSnapshot = jest.fn(async () => saved);
  const offline: ReturnType<typeof useOffline> = {
    isOnline: true, isOfflineReady: true, isSyncing: false, pendingCount: 0,
    cacheExpeditionSnapshot, getCachedExpeditionSnapshot, updateOrderStatusOffline: jest.fn(),
    forceSync: jest.fn(), lastSyncTime: null,
  };
  jest.mocked(useOffline).mockReturnValue(offline);
  jest.mocked(getOrders).mockResolvedValueOnce([{
    id: 73, status: 'pendente', empresa_nome: 'Lanchonete QA', nome_cliente: 'Cliente salvo', tipo_entrega: 'delivery',
    endereco_entrega: 'Rua QA', forma_pagamento: 'dinheiro', valor_total: '42.00',
    subtotal: '40.00', taxa_entrega: '8.00', desconto: '6.00', troco_necessario: '50.00',
    observacoes: 'Sem cebola', itens: '[{"produto":"Lanche QA","quantidade":2,"subtotal":"40.00","preco_unitario":"20.00","extra_interno":"não salvar"}]',
    token_rastreio: 'somente-online',
  }] as never);
  const online = render(<ExpeditionMonitor cacheScope="loja-qa" />);
  await screen.findByRole('button', { name: 'Cliente salvo' });
  expect(getOrders).toHaveBeenCalledWith('loja-qa');
  expect(cacheExpeditionSnapshot).toHaveBeenCalledWith('loja-qa', {
    requestedAt: expect.any(Number), orders: expect.any(Array),
  });
  expect(JSON.stringify(saved)).not.toMatch(/somente-online|extra_interno/);
  online.unmount();

  jest.mocked(useOffline).mockReturnValue({ ...offline, isOnline: false });
  const network = jest.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  try {
    render(<ExpeditionMonitor cacheScope="loja-qa" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Cliente salvo' }));
    expect(getCachedExpeditionSnapshot).toHaveBeenCalledWith('loja-qa');
    expect(getOrders).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getAllByRole('button', { name: label })[0]);
    expect(await screen.findByText('Lanche QA')).toBeInTheDocument();
    expect(screen.getByText('CÓPIA DE DADOS SALVOS')).toBeInTheDocument();
    expect(screen.getByText('LANCHONETE QA')).toBeInTheDocument();
    expect(screen.getByText('R$ 42,00')).toBeInTheDocument();
    expect(screen.getByText(/Troco para:/).parentElement).toHaveTextContent('R$ 50,00');

    fireEvent.click(screen.getByRole('button', { name: 'Imprimir' }));
    const html = jest.mocked(printThermal).mock.calls[0]?.[0].bodyHtml;
    expect(html).toContain('Sem cebola');
    expect(html).toContain('CÓPIA DE DADOS SALVOS');
    fireEvent.click(screen.getByRole('button', { name: /Imprimir no celular/ }));
    const [receipt, width] = jest.mocked(printViaRawBT).mock.calls[0];
    const text = buildReceiptText(receipt, width);
    expect(text).toContain('COPIA DE DADOS SALVOS');
    expect(text).toContain('LANCHONETE QA');
    expect(text).toMatch(/Entrega +R\$ 8,00/);
    expect(text).toMatch(/Desconto +-R\$ 6,00/);
    expect(text).toContain('Pagamento: Dinheiro');
    expect(text).toContain('Troco para: R$ 50,00');
  } finally {
    network.mockRestore();
  }
});

test('lista vazia substitui os pedidos antigos e continua vazia ao abrir offline', async () => {
  let saved: ExpeditionSnapshot = { requestedAt: 1, orders: [{ id: 23, status: 'pendente', nome_cliente: 'Pedido antigo' }] };
  const offline: ReturnType<typeof useOffline> = {
    isOnline: true, isOfflineReady: true, isSyncing: false, pendingCount: 0, lastSyncTime: null,
    cacheExpeditionSnapshot: jest.fn(async (_scope, snapshot) => { saved = snapshot; }),
    getCachedExpeditionSnapshot: jest.fn(async () => saved),
    updateOrderStatusOffline: jest.fn(), forceSync: jest.fn(),
  };
  jest.mocked(useOffline).mockReturnValue(offline);
  jest.mocked(getOrders).mockResolvedValueOnce([]);
  const online = render(<ExpeditionMonitor cacheScope="loja-qa" />);
  await waitFor(() => expect(saved.orders).toEqual([]));
  online.unmount();

  jest.mocked(useOffline).mockReturnValue({ ...offline, isOnline: false });
  const connection = jest.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  try {
    render(<ExpeditionMonitor cacheScope="loja-qa" />);
    expect(await screen.findByText('Dados salvos')).toBeInTheDocument();
    expect(screen.getByText('A última lista salva estava vazia. Pode haver pedidos novos.')).toBeInTheDocument();
    expect(screen.queryByText('Nenhum pedido no quadro.')).not.toBeInTheDocument();
    expect(screen.queryByText('Pedido antigo')).not.toBeInTheDocument();
    expect(offline.cacheExpeditionSnapshot).toHaveBeenCalledTimes(1);
  } finally {
    connection.mockRestore();
  }
});

test('resposta antiga que termina depois não atualiza a tela nem o retrato offline', async () => {
  const cacheExpeditionSnapshot = jest.fn(async () => {});
  jest.mocked(useOffline).mockReturnValue({
    isOnline: true, isOfflineReady: true, cacheExpeditionSnapshot, pendingCount: 0,
    getCachedExpeditionSnapshot: jest.fn(async () => null),
  } as unknown as ReturnType<typeof useOffline>);
  const get = jest.mocked(getOrders);
  let finishOld!: (orders: Awaited<ReturnType<typeof getOrders>>) => void;
  get.mockImplementationOnce(() => new Promise(resolve => { finishOld = resolve; }))
    .mockResolvedValueOnce([]);
  render(<ExpeditionMonitor cacheScope="loja-qa" />);
  await waitFor(() => expect(get).toHaveBeenCalledTimes(1));
  const visibility = jest.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  try {
    fireEvent(document, new Event('visibilitychange'));
    await waitFor(() => expect(cacheExpeditionSnapshot).toHaveBeenCalled());
    await act(async () => finishOld([{ id: 23, status: 'pendente', nome_cliente: 'Pedido antigo' }] as never));
    expect(screen.queryByText('Pedido antigo')).not.toBeInTheDocument();
    expect(cacheExpeditionSnapshot).toHaveBeenCalledTimes(1);
    expect(cacheExpeditionSnapshot).toHaveBeenCalledWith('loja-qa', { requestedAt: expect.any(Number), orders: [] });
  } finally {
    visibility.mockRestore();
  }
});

test('não mostra Live antes de obter os pedidos; sucesso vazio significa quadro vazio', async () => {
  let finish!: (orders: Awaited<ReturnType<typeof getOrders>>) => void;
  jest.mocked(getOrders).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  render(<ExpeditionMonitor cacheScope="loja-qa" />);
  expect(screen.getByText('Carregando pedidos…')).toBeInTheDocument();
  expect(screen.queryByText('Live')).not.toBeInTheDocument();
  expect(screen.queryByText('Nenhum pedido no quadro.')).not.toBeInTheDocument();
  await waitFor(() => expect(getOrders).toHaveBeenCalled());
  await act(async () => finish([]));
  expect(screen.getByText('Live')).toBeInTheDocument();
  expect(screen.getByText('Nenhum pedido no quadro.')).toBeInTheDocument();
});

test('com navegador conectado e servidor indisponível, mostra dados salvos e não consulta Pix', async () => {
  jest.mocked(getOrders).mockRejectedValueOnce(new Error('servidor indisponível'));
  jest.mocked(useOffline).mockReturnValue({
    isOnline: true, isOfflineReady: true, pendingCount: 0, isSyncing: false, lastSyncTime: null,
    cacheExpeditionSnapshot: jest.fn(async () => {}),
    getCachedExpeditionSnapshot: jest.fn(async () => ({
      requestedAt: 1, orders: [{ id: 23, status: 'pagamento_pendente', nome_cliente: 'Cliente salvo' }],
    })),
    updateOrderStatusOffline: jest.fn(), forceSync: jest.fn(),
  });
  render(<ExpeditionMonitor cacheScope="loja-qa" />);
  expect(await screen.findByText('Mostrando a última lista salva. Os pedidos podem ter mudado.')).toBeInTheDocument();
  expect(screen.getByText('Dados salvos')).toBeInTheDocument();
  expect(screen.getByText('Cliente salvo')).toBeInTheDocument();
  expect(screen.queryByText('Live')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Consultar Pix QA' })).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Tentar novamente' }));
  expect(await screen.findByText('Live')).toBeInTheDocument();
  expect(screen.queryByText('Dados salvos')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Consultar Pix QA' })).toBeInTheDocument();
});

test('falha sem lista salva não diz que não existem pedidos e permite tentar de novo', async () => {
  jest.mocked(getOrders).mockRejectedValueOnce(new Error('servidor indisponível')).mockResolvedValueOnce([]);
  render(<ExpeditionMonitor cacheScope="loja-qa" />);
  expect(await screen.findByText('Não foi possível carregar os pedidos. Não há uma lista recente salva.')).toBeInTheDocument();
  expect(screen.queryByText('Nenhum pedido no quadro.')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Tentar novamente' }));
  expect(await screen.findByText('Nenhum pedido no quadro.')).toBeInTheDocument();
});

test('E e D não abrem o pedido ocultado pela busca, nem outro resultado por engano', async () => {
  await startMonitor();
  fireEvent.click(screen.getByRole('button', { name: 'Outro cliente' }));
  const search = screen.getByPlaceholderText('Buscar pedido...');
  fireEvent.change(search, { target: { value: 'Cliente QA' } });
  expect(fireEvent.keyDown(window, { key: 'e' })).toBe(true);
  expect(fireEvent.keyDown(window, { key: 'd' })).toBe(true);
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

  fireEvent.change(search, { target: { value: 'Outro cliente' } });
  fireEvent.keyDown(window, { key: 'E' });
  expect(screen.getByRole('dialog', { name: 'Editar QA #24' })).toBeInTheDocument();
  fireEvent.keyDown(window, { key: 'd' });
  expect(screen.queryByRole('dialog', { name: 'Detalhes QA #24' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Fechar edição QA' }));
  fireEvent.keyDown(window, { key: 'D' });
  expect(screen.getByRole('dialog', { name: 'Detalhes QA #24' })).toBeInTheDocument();
});

test('atalhos não interferem com navegador ou busca, e mantêm regra de edição do pedido', async () => {
  const pendingPix = await startMonitor();
  fireEvent.click(screen.getByRole('button', { name: 'Outro cliente' }));
  expect(fireEvent.keyDown(window, { key: 'd', ctrlKey: true })).toBe(true);
  expect(fireEvent.keyDown(window, { key: 'e', metaKey: true })).toBe(true);
  expect(fireEvent.keyDown(window, { key: 'd', altKey: true })).toBe(true);
  expect(fireEvent.keyDown(window, { key: 'e', repeat: true })).toBe(true);
  expect(fireEvent.keyDown(screen.getByPlaceholderText('Buscar pedido...'), { key: 'e' })).toBe(true);
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

  fireEvent.click(pendingPix);
  expect(fireEvent.keyDown(window, { key: 'e' })).toBe(true);
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  fireEvent.keyDown(window, { key: 'd' });
  expect(screen.getByRole('dialog', { name: 'Detalhes QA #23' })).toBeInTheDocument();
});


test('prévia aberta usa o cancelamento recebido na atualização do quadro em ambas as impressões', async () => {
  await startMonitor();
  fireEvent.click(screen.getByRole('button', { name: 'Outro cliente' }));
  fireEvent.click(screen.getAllByRole('button', { name: label })[0]);
  expect(screen.getByText('#24')).toBeInTheDocument();
  expect(screen.queryByText('PEDIDO CANCELADO')).not.toBeInTheDocument();

  jest.mocked(getOrders).mockResolvedValueOnce([
    { id: 24, status: 'cancelado', nome_cliente: 'Outro cliente' },
  ] as never);
  const visible = jest.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  try {
    fireEvent(document, new Event('visibilitychange'));
    expect(await screen.findByText('PEDIDO CANCELADO')).toBeInTheDocument();
    expect(screen.getByText('#24')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Imprimir' }));
    expect(jest.mocked(printThermal).mock.calls[0]?.[0].bodyHtml).toContain('PEDIDO CANCELADO');
    fireEvent.click(screen.getByRole('button', { name: /Imprimir no celular/ }));
    const [receipt, width] = jest.mocked(printViaRawBT).mock.calls[0];
    expect(buildReceiptText(receipt, width)).toContain('PEDIDO CANCELADO');
  } finally {
    visible.mockRestore();
  }
});

test('pedido que sai da lista torna a prévia indisponível sem declarar cancelamento ou imprimir cópia antiga', async () => {
  fireEvent.click(await startMonitor());
  fireEvent.click(screen.getAllByRole('button', { name: label })[0]);
  expect(screen.getByText('#23')).toBeInTheDocument();

  jest.mocked(getOrders).mockResolvedValueOnce([
    { id: 24, status: 'pendente', nome_cliente: 'Outro cliente' },
  ] as never);
  const visible = jest.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  try {
    fireEvent(document, new Event('visibilitychange'));
    expect(await screen.findByText(/O pedido não está disponível na lista atual/)).toBeInTheDocument();
    expect(screen.queryByText('PEDIDO CANCELADO')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Imprimir' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Imprimir no celular/ })).not.toBeInTheDocument();
    expect(printThermal).not.toHaveBeenCalled();
    expect(printViaRawBT).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Fechar prévia' }));
    expect(screen.queryByRole('heading', { name: 'Imprimir Ticket' })).not.toBeInTheDocument();
  } finally {
    visible.mockRestore();
  }
});


test('detalhes abertos acompanham a confirmação e não reutilizam o estado antigo se o pedido sumir', async () => {
  const pending = { id: 23, status: 'pagamento_pendente', cliente_nome: 'Cliente QA', forma_pagamento: 'pix',
    status_pix_expedicao: 'aguardando' };
  jest.mocked(getOrders)
    .mockResolvedValueOnce([pending] as never)
    .mockResolvedValueOnce([{ ...pending, status: 'pendente', status_pix_expedicao: 'confirmado' }] as never)
    .mockResolvedValueOnce([] as never)
    .mockResolvedValueOnce([{ ...pending, status: 'pendente', status_pix_expedicao: 'confirmado' }] as never);
  fireEvent.click(await startMonitor());
  fireEvent.keyDown(window, { key: 'd' });
  expect(await screen.findByText('Live: aguardando')).toBeInTheDocument();
  fireEvent(document, new Event('visibilitychange'));
  expect(await screen.findByText('Live: confirmado')).toBeInTheDocument();
  fireEvent(document, new Event('visibilitychange'));
  expect(await screen.findByText('Indisponível')).toBeInTheDocument();
  expect(screen.queryByText('Live: confirmado')).not.toBeInTheDocument();
  fireEvent(document, new Event('visibilitychange'));
  expect(await screen.findByText('Live: confirmado')).toBeInTheDocument();
  expect(screen.queryByText('Indisponível')).not.toBeInTheDocument();
});

test('pedidos antigos ficam em consulta separada sem perder status e podem ser pesquisados', async () => {
  jest.mocked(getOrders).mockResolvedValueOnce([
    { id: 101, status: 'agendado', nome_cliente: 'Agendamento QA antigo', antigo_expedicao: true },
    { id: 102, status: 'finalizado', nome_cliente: 'Concluído QA antigo', antigo_expedicao: true },
    { id: 103, status: 'agendado', nome_cliente: 'Agendamento QA futuro', antigo_expedicao: false },
    { id: 104, status: 'pendente', nome_cliente: 'Pedido QA recente', antigo_expedicao: false },
  ] as never);
  render(<ExpeditionMonitor cacheScope="loja-qa" />);
  expect(await screen.findByRole('button', { name: 'Pedido QA recente' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Agendamento QA futuro' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Agendamento QA antigo' })).not.toBeInTheDocument();
  expect(screen.getByText(/1 antigo.*conferência/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Ver antigos (2)' }));
  expect(screen.getByRole('button', { name: 'Agendamento QA antigo' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Concluído QA antigo' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Pedido QA recente' })).not.toBeInTheDocument();
  fireEvent.change(screen.getByPlaceholderText('Buscar pedido...'), { target: { value: 'Agendamento' } });
  expect(screen.queryByRole('button', { name: 'Concluído QA antigo' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Voltar à expedição' }));
  expect(screen.getByRole('button', { name: 'Agendamento QA futuro' })).toBeInTheDocument();
  expect(updateOrderStatus).not.toHaveBeenCalled();
});
