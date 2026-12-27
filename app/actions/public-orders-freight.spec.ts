import { pg } from '@/lib/postgres';
import { after } from 'next/server';
import { notifyNewOrder } from '@/lib/push';
import { sendOrderCreatedMessage, sendOrderStatusMessage, sendOwnerNewOrderMessage } from '@/lib/whatsapp';
import { calculateDeliveryFee, geocodeAddress } from './delivery';
import { createPublicOrder } from './public-orders';
import { calculatePublicOrderPricing } from './public-order-pricing';

jest.mock('@/lib/postgres', () => ({
  pg: { findById: jest.fn(), findOne: jest.fn(), listAll: jest.fn(), list: jest.fn(), query: jest.fn(), create: jest.fn(), update: jest.fn(), getClient: jest.fn() },
}));
jest.mock('next/server', () => ({ after: jest.fn() }));
jest.mock('@/lib/push', () => ({ notifyNewOrder: jest.fn() }));
jest.mock('@/lib/whatsapp', () => ({
  sendOrderStatusMessage: jest.fn(async () => {}),
  sendOrderCreatedMessage: jest.fn(async () => {}),
  sendOwnerNewOrderMessage: jest.fn(async () => {}),
}));
jest.mock('./delivery', () => ({ geocodeAddress: jest.fn(), calculateDeliveryFee: jest.fn() }));
// Run the real server-side delivery fallback. Isolate menu pricing and map provider I/O.
jest.mock('./public-order-pricing', () => ({
  ...jest.requireActual('./public-order-pricing'),
  calculatePublicOrderPricing: jest.fn(),
}));

const data = {
  empresaId: 1, clienteTelefone: '11900000000', clienteNome: 'Pessoa QA',
  clienteEndereco: 'Rua de Teste, 10', clienteBairro: 'Centro',
  tipoEntrega: 'delivery' as const, taxaEntrega: 0,
  itens: [{ id: 1, nome: 'Combo', preco: 40, quantidade: 1 }],
  subtotal: 40, desconto: 0, total: 40, pontosGanhos: 0,
  formaPagamento: 'pix' as const, pagamentoIntegrado: true,
};
const company = {
  id: 1, raio_entrega_automatico: true, taxa_entrega_fixa: 8, pagamento_integrado: true, aceita_delivery: true,
};
const create = pg.create as jest.Mock;
const find = pg.findById as jest.Mock;
const quote = { subtotal: 40, desconto: 0, taxaEntrega: 8, total: 48, taxaEntregaFallback: true };

beforeEach(() => {
  jest.clearAllMocks();
  find.mockResolvedValue(company);
  (pg.findOne as jest.Mock).mockReset().mockImplementation(async (table: string) =>
    table === 'pagamentos_config' ? { mp_access_token: 'token-ficticio-qa' } : null);
  (pg.listAll as jest.Mock).mockResolvedValue([]);
  create.mockResolvedValue({ id: 17 });
  (pg.list as jest.Mock).mockResolvedValue({ list: [] });
  (pg.query as jest.Mock).mockResolvedValue({ rows: [] });
  (geocodeAddress as jest.Mock).mockResolvedValue({ error: 'Maps indisponível' });
  (calculatePublicOrderPricing as jest.Mock).mockResolvedValue({
    itens: data.itens, subtotal: 40, discount: 0, pointsUsed: 0, pointsDiscount: 0, pointsEarned: 0,
  });
});

function noWrite() {
  expect(create).not.toHaveBeenCalled();
  expect(pg.update).not.toHaveBeenCalled();
  expect(pg.getClient).not.toHaveBeenCalled();
  expect(pg.list).not.toHaveBeenCalled();
  expect(notifyNewOrder).not.toHaveBeenCalled();
  expect(sendOrderCreatedMessage).not.toHaveBeenCalled();
  expect(sendOrderStatusMessage).not.toHaveBeenCalled();
  expect(sendOwnerNewOrderMessage).not.toHaveBeenCalled();
}

test('Maps indisponível: devolve R$ 48 sem criar pedido até o cliente aceitar', async () => {
  expect(await createPublicOrder(data)).toEqual({ success: false, reason: 'quote_changed', quote });
  noWrite();
  expect(calculateDeliveryFee).not.toHaveBeenCalled();
  expect(await createPublicOrder({ ...data, ...quote })).toMatchObject({ success: true, orderId: 17, total: 48 });
  expect(create.mock.calls.filter(([table]) => table === 'pedidos')).toEqual([
    ['pedidos', expect.objectContaining({ valor_total: 48, taxa_entrega: 8, status: 'pagamento_pendente' })],
  ]);
});

test('recalcula após confirmação e pede novo aceite se mudou outra vez', async () => {
  (geocodeAddress as jest.Mock).mockResolvedValue({ lat: -23.5, lng: -46.6 });
  (calculateDeliveryFee as jest.Mock).mockResolvedValue({ success: true, taxa_entrega: 5.5 });
  expect(await createPublicOrder({ ...data, ...quote })).toMatchObject({
    success: false, reason: 'quote_changed', quote: { taxaEntrega: 5.5, total: 45.5, taxaEntregaFallback: false },
  });
  noWrite();
});

test('o frete precisa bater mesmo que o total seja igual', async () => {
  (calculatePublicOrderPricing as jest.Mock).mockResolvedValue({
    itens: data.itens, subtotal: 40, discount: 8, pointsUsed: 0,
  });
  expect(await createPublicOrder(data)).toMatchObject({
    success: false, reason: 'quote_changed', quote: { taxaEntrega: 8, desconto: 8, total: 40 },
  });
  noWrite();
});

test('taxa fixa zero não exige segundo aceite se o valor apresentado está correto', async () => {
  find.mockResolvedValue({ ...company, taxa_entrega_fixa: 0 });
  expect(await createPublicOrder(data)).toMatchObject({ success: true, total: 40, taxaEntrega: 0 });
});

test('não converte entrega em retirada sem a pessoa escolher', async () => {
  find.mockResolvedValue({ ...company, aceita_delivery: false });
  expect(await createPublicOrder(data)).toMatchObject({ success: false, reason: 'delivery_unavailable' });
  noWrite();
});

test('retirada não chama o Maps nem adiciona frete', async () => {
  expect(await createPublicOrder({ ...data, tipoEntrega: 'retirada' })).toMatchObject({ success: true, total: 40, taxaEntrega: 0 });
  expect(geocodeAddress).not.toHaveBeenCalled();
});

test('endereço fora da área continua bloqueado em vez de cair na taxa fixa', async () => {
  (geocodeAddress as jest.Mock).mockResolvedValue({ lat: -23.5, lng: -46.6 });
  (calculateDeliveryFee as jest.Mock).mockResolvedValue({ success: false, error: 'Fora da área de entrega' });
  await expect(createPublicOrder(data)).rejects.toThrow('Fora da área');
  noWrite();
});

test('pedido recuperado reutiliza o total salvo sem consultar Maps ou criar outro', async () => {
  const { orderAttempt } = await import('@/lib/order-retry');
  const chaveReenvio = '95df2ec8-85eb-4773-8e6f-ecb6ee5d3a20';
  const attempt = orderAttempt(1, chaveReenvio, {
    canal: 'cardapio_publico', nome: data.clienteNome, telefone: data.clienteTelefone, endereco: data.clienteEndereco,
    bairro: data.clienteBairro, tipoEntrega: data.tipoEntrega, itens: data.itens,
    pagamento: data.formaPagamento, integrado: data.pagamentoIntegrado,
  });
  (pg.query as jest.Mock).mockResolvedValue({
    rows: [{ id: 17, hash_reenvio: attempt?.hash, taxa_entrega: '8.00', valor_total: '48.00' }],
  });
  expect(await createPublicOrder({ ...data, chaveReenvio })).toMatchObject({
    success: true, orderId: 17, total: 48, taxaEntrega: 8, recuperado: true,
  });
  expect(geocodeAddress).not.toHaveBeenCalled();
  noWrite();
});

describe('horários do checkout público', () => {
  const now = new Date('2026-12-04T11:00:00Z'); // sexta, 08:00 em Brasília
  const friday = [{ dia_semana: 5, hora_abertura: '09:00', hora_fechamento: '17:00' }];
  const opening = '2026-12-04T09:00:00';
  const pickup = {
    ...data, tipoEntrega: 'retirada' as const,
    formaPagamento: 'dinheiro' as const,
  };

  beforeEach(() => jest.useFakeTimers({ now }));
  afterEach(() => jest.useRealTimers());

  test('sem nenhuma reabertura: bloqueia antes de calcular frete, gravar ou avisar', async () => {
    (pg.listAll as jest.Mock).mockResolvedValue([
      { ...friday[0], fechado_o_dia_todo: true },
    ]);
    expect(await createPublicOrder(data)).toEqual({
      success: false, reason: 'store_schedule_changed', availability: { aberto: false, proximaAbertura: null },
    });
    expect(calculatePublicOrderPricing).not.toHaveBeenCalled();
    expect(geocodeAddress).not.toHaveBeenCalled();
    noWrite();
  });

  test('fechamento manual sem reabertura impede mesmo se alguém cadastrar horários depois', async () => {
    (pg.findOne as jest.Mock).mockImplementation(async (table: string) =>
      table === 'pagamentos_config' ? { mp_access_token: 'token-ficticio-qa' } : { fechado_manual_ate: '2999-12-31T00:00:00' });
    (pg.listAll as jest.Mock).mockResolvedValue(friday);
    expect(await createPublicOrder({ ...pickup, dataAgendamento: opening })).toMatchObject({
      success: false, availability: { aberto: false, proximaAbertura: null },
    });
    noWrite();
  });

  test('checkout antigo aberto precisa aceitar o horário; depois grava pedido agendado', async () => {
    (pg.listAll as jest.Mock).mockResolvedValue(friday);
    expect(await createPublicOrder(pickup)).toMatchObject({
      success: false, reason: 'store_schedule_changed',
      availability: { aberto: false, proximaAbertura: { iso: opening } },
    });
    noWrite();
    expect(await createPublicOrder({ ...pickup, dataAgendamento: opening })).toMatchObject({
      success: true, dataAgendamento: opening,
    });
    expect(create).toHaveBeenCalledWith('pedidos', expect.objectContaining({
      status: 'agendado', data_agendamento: opening,
      observacoes: expect.stringContaining('04/12/2026 às 09:00'),
    }));
  });

  test('pedido agendado externo avisa o lojista depois da resposta com data, itens e modalidade', async () => {
    find.mockResolvedValue({ ...company, notificar_pedido_whatsapp: true, telefone_loja: '11911111111' });
    (pg.listAll as jest.Mock).mockResolvedValue(friday);
    await expect(createPublicOrder({ ...pickup, dataAgendamento: opening, observacoes: 'Sem cebola' })).resolves.toMatchObject({ success: true });
    expect(after).toHaveBeenCalledTimes(1);
    expect(sendOwnerNewOrderMessage).not.toHaveBeenCalled();
    const callback = (after as jest.Mock).mock.calls[0][0];
    await callback();
    expect(sendOwnerNewOrderMessage).toHaveBeenCalledTimes(1);
    expect(sendOwnerNewOrderMessage).toHaveBeenCalledWith(expect.objectContaining({
      ownerPhone: '11911111111', orderId: 17, total: 40, agendadoPara: opening,
      isDelivery: false, pagamento: 'Dinheiro', pagamentoConfirmado: false, observacoes: 'Sem cebola',
      itens: [expect.objectContaining({ nome: 'Combo', quantidade: 1 })],
    }));
    expect(notifyNewOrder).not.toHaveBeenCalled();
  });

  test('pedido agendado respeita a preferência de WhatsApp desativada', async () => {
    find.mockResolvedValue({ ...company, notificar_pedido_whatsapp: false, telefone_loja: '11911111111' });
    (pg.listAll as jest.Mock).mockResolvedValue(friday);
    await createPublicOrder({ ...pickup, dataAgendamento: opening });
    await (after as jest.Mock).mock.calls[0][0]();
    expect(sendOwnerNewOrderMessage).not.toHaveBeenCalled();
  });

  test('mesmo com Pix integrado, salva a data sem liberar preparo', async () => {
    find.mockResolvedValue({ ...company, notificar_pedido_whatsapp: true, telefone_loja: '11911111111' });
    (pg.listAll as jest.Mock).mockResolvedValue(friday);
    expect(await createPublicOrder({ ...data, taxaEntrega: 8, total: 48, dataAgendamento: opening })).toMatchObject({
      success: true, dataAgendamento: opening,
    });
    expect(create).toHaveBeenCalledWith('pedidos', expect.objectContaining({
      status: 'pagamento_pendente', data_agendamento: opening,
      observacoes: expect.stringMatching(/Agendado para:.*\n.*Endereço:/),
    }));
    expect(after).not.toHaveBeenCalled();
    expect(sendOwnerNewOrderMessage).not.toHaveBeenCalled();
  });

  test('lojista fecha durante a checagem de preço: não confirma um pedido imediato', async () => {
    (pg.findOne as jest.Mock).mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ fechado_manual_ate: '2999-12-31T00:00:00' });
    expect(await createPublicOrder(pickup)).toMatchObject({
      success: false, reason: 'store_schedule_changed', availability: { aberto: false, proximaAbertura: null },
    });
    expect(calculatePublicOrderPricing).toHaveBeenCalledTimes(1);
    noWrite();
  });

  test('erro ao ler horários não é confundido com loja sem restrição', async () => {
    (pg.listAll as jest.Mock).mockRejectedValueOnce(new Error('Banco temporariamente indisponível'));
    expect(await createPublicOrder(pickup)).toMatchObject({ success: false, reason: 'store_hours_unavailable' });
    noWrite();
  });

  test('se a loja abriu e o horário passou, exige novo aceite para pedido imediato', async () => {
    jest.setSystemTime(new Date('2026-12-04T12:30:00Z'));
    (pg.listAll as jest.Mock).mockResolvedValue(friday);
    expect(await createPublicOrder({ ...pickup, dataAgendamento: opening })).toMatchObject({
      success: false, reason: 'store_schedule_changed', availability: { aberto: true, proximaAbertura: null },
    });
    noWrite();
    expect(await createPublicOrder(pickup)).toMatchObject({ success: true, dataAgendamento: null });
    expect(create).toHaveBeenCalledWith('pedidos', expect.objectContaining({ status: 'pendente' }));
  });
});

describe('validação dos dados antes de criar o pedido', () => {
  test.each([
    [{ clienteTelefone: '1' }, 'telefone'],
    [{ clienteTelefone: '' }, 'telefone'],
    [{ clienteEndereco: '', clienteBairro: 'Centro' }, 'endereco'],
    [{ clienteEndereco: 'Centro', clienteBairro: 'Centro' }, 'endereco'],
    [{ clienteEndereco: 'Rua 25 de Março' }, 'numero'],
    [{ clienteBairro: '    ' }, 'bairro'],
  ])('não consulta preço, frete ou cria pedido com dados incompletos: %j', async (fields, field) => {
    await expect(createPublicOrder({ ...data, ...fields })).resolves.toMatchObject({
      success: false, reason: 'invalid_contact', issue: { field },
    });
    expect(find).not.toHaveBeenCalled();
    expect(calculatePublicOrderPricing).not.toHaveBeenCalled();
    expect(geocodeAddress).not.toHaveBeenCalled();
    noWrite();
  });

  test('delivery preserva s/n, bairro e complemento e normaliza um celular com +55', async () => {
    await expect(createPublicOrder({
      ...data, clienteTelefone: '+55 (11) 91234-5678', clienteEndereco: 'Estrada das Flores, sem número, portão azul',
      clienteBairro: ' Zona Rural ', taxaEntrega: 8, total: 48,
    })).resolves.toMatchObject({ success: true, total: 48 });
    expect(calculatePublicOrderPricing).toHaveBeenCalledWith(expect.objectContaining({ telefone: '11912345678' }));
    expect(create).toHaveBeenCalledWith('pedidos', expect.objectContaining({
      telefone_cliente: '11912345678', endereco_entrega: 'Estrada das Flores, s/n, portão azul, Zona Rural',
      bairro_entrega: 'Zona Rural',
    }));
  });

  test('retirada aceita telefone fixo com DDD e não salva endereço', async () => {
    await expect(createPublicOrder({
      ...data, clienteTelefone: '(11) 3234-5678', tipoEntrega: 'retirada', clienteEndereco: '', clienteBairro: '',
    })).resolves.toMatchObject({ success: true });
    expect(create).toHaveBeenCalledWith('pedidos', expect.objectContaining({
      telefone_cliente: '1132345678', endereco_entrega: 'Retirada no balcão', bairro_entrega: '',
    }));
    expect(geocodeAddress).not.toHaveBeenCalled();
  });

  test('reenvio de pedido legado já salvo não é invalidado nem duplicado', async () => {
    const { orderAttempt } = await import('@/lib/order-retry');
    const chaveReenvio = '95df2ec8-85eb-4773-8e6f-ecb6ee5d3a20';
    const old = { ...data, chaveReenvio, clienteTelefone: '1', clienteEndereco: '', clienteBairro: '' };
    const attempt = orderAttempt(1, chaveReenvio, {
      canal: 'cardapio_publico', nome: old.clienteNome, telefone: old.clienteTelefone, endereco: old.clienteEndereco,
      bairro: old.clienteBairro, tipoEntrega: old.tipoEntrega, itens: old.itens, pagamento: old.formaPagamento, integrado: true,
    });
    (pg.query as jest.Mock).mockResolvedValue({
      rows: [{ id: 17, hash_reenvio: attempt?.hash, taxa_entrega: '8.00', valor_total: '48.00' }],
    });
    await expect(createPublicOrder(old)).resolves.toMatchObject({ success: true, recuperado: true, orderId: 17 });
    expect(find).not.toHaveBeenCalled();
    noWrite();
  });
});
