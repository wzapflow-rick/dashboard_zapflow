import { importIFoodOrders } from './ifood-order-sync';
import { saveIFoodOrderOnce } from '@/lib/ifood-order-store';
import { pg } from '@/lib/postgres';
import { saveCustomerByPhone } from '@/lib/customer-records';
import { acknowledgeIFoodEvents, getIFoodOrderDetails, pollIFoodOrders } from '@/lib/ifood';

jest.mock('@/lib/postgres', () => ({ pg: { query: jest.fn() } }));
jest.mock('@/lib/ifood-order-store', () => ({ saveIFoodOrderOnce: jest.fn() }));
jest.mock('@/lib/customer-records', () => ({ saveCustomerByPhone: jest.fn() }));
jest.mock('@/lib/ifood', () => ({
  ...jest.requireActual('@/lib/ifood'),
  pollIFoodOrders: jest.fn(),
  getIFoodOrderDetails: jest.fn(),
  acknowledgeIFoodEvents: jest.fn(),
}));

const token = 'ifood-qa-only';
const empresaId = 42;
const merchantId = 'mock-merchant';
const poll = jest.mocked(pollIFoodOrders);
const details = jest.mocked(getIFoodOrderDetails);
const ack = jest.mocked(acknowledgeIFoodEvents);
const lookup = jest.mocked(pg.query);
const create = jest.mocked(saveIFoodOrderOnce);
const customer = jest.mocked(saveCustomerByPhone);
const event = (id: string, code: 'PLC' | 'CFM' = 'PLC') => ({
  id, merchantId, orderId: `pedido-${id}`, code, fullCode: code, createdAt: '2026-01-01T12:00:00Z',
});
const order = (id: string): NonNullable<Awaited<ReturnType<typeof getIFoodOrderDetails>>> => ({
  id, reference: id, shortReference: 'QA', createdAt: '2026-01-01T12:00:00Z', type: 'TAKEOUT',
  merchant: { id: 'mock-merchant', name: 'Teste' },
  customer: { id: 'mock-customer', name: 'Cliente QA', phone: { number: '' } },
  items: [{ id: 'item', name: 'Prato QA', quantity: 1, price: 30, totalPrice: 30 }],
  total: { subTotal: 30, deliveryFee: 0, benefits: 0, orderAmount: 30 },
  payments: { methods: [{ method: 'CASH', value: 30 }] },
});

beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  lookup.mockResolvedValue({ rows: [] });
  create.mockResolvedValue(89);
  customer.mockResolvedValue(null);
  ack.mockResolvedValue(true);
  details.mockImplementation(async (_token, id) => order(id));
});
afterEach(() => jest.restoreAllMocks());

test('confirma só os eventos prontos em lote misto, depois de salvar', async () => {
  poll.mockResolvedValue([event('sem-detalhes'), event('gravacao-falhou'), event('ok'), event('ignorado', 'CFM')]);
  details.mockImplementation(async (_token, id) => id === 'pedido-sem-detalhes' ? null : order(id));
  create.mockRejectedValueOnce(new Error('Banco indisponível'));
  const notify = jest.fn();
  expect(await importIFoodOrders(token, empresaId, merchantId, notify))
    .toEqual({ newOrders: 1, eventsProcessed: 2, pendingEvents: 2 });
  expect(ack).toHaveBeenCalledTimes(1);
  expect(ack).toHaveBeenCalledWith(token, ['ok', 'ignorado']);
  expect(create.mock.invocationCallOrder[1]).toBeLessThan(ack.mock.invocationCallOrder[0]);
  expect(create).toHaveBeenLastCalledWith(expect.objectContaining({
    empresaId, externalOrderId: 'pedido-ok', total: 30,
  }));
  expect(notify).toHaveBeenCalledTimes(1);
});

test('confirma sem notificar quando outro sincronizador gravou primeiro', async () => {
  poll.mockResolvedValue([event('a')]);
  create.mockResolvedValue(null);
  const notify = jest.fn();
  expect(await importIFoodOrders(token, empresaId, merchantId, notify)).toEqual({ newOrders: 0, eventsProcessed: 1, pendingEvents: 0 });
  expect(ack).toHaveBeenCalledWith(token, ['a']);
  expect(notify).not.toHaveBeenCalled();
});

test('não confirma quando detalhes retornam outro pedido', async () => {
  poll.mockResolvedValue([event('a')]);
  details.mockResolvedValue(order('outro'));
  expect(await importIFoodOrders(token, empresaId, merchantId)).toEqual({ newOrders: 0, eventsProcessed: 0, pendingEvents: 1 });
  expect(create).not.toHaveBeenCalled();
  expect(ack).not.toHaveBeenCalled();
});

test('reconfirma evento repetido sem duplicar pedido nem consultar detalhes novamente', async () => {
  poll.mockResolvedValue([event('a'), event('a')]);
  lookup.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ id: 89 }] });
  ack.mockResolvedValueOnce(false);
  const notify = jest.fn();
  expect(await importIFoodOrders(token, empresaId, merchantId, notify)).toEqual({ newOrders: 1, eventsProcessed: 0, pendingEvents: 1 });
  expect(await importIFoodOrders(token, empresaId, merchantId, notify)).toEqual({ newOrders: 0, eventsProcessed: 1, pendingEvents: 0 });
  expect(ack.mock.calls).toEqual([[token, ['a']], [token, ['a']]]);
  expect(details).toHaveBeenCalledTimes(1);
  expect(create).toHaveBeenCalledTimes(1);
  expect(notify).toHaveBeenCalledTimes(1);
});

test('falha na notificação não impede confirmar um pedido que já foi salvo', async () => {
  poll.mockResolvedValue([event('a')]);
  const notify = jest.fn().mockRejectedValue(new Error('Push indisponível'));
  expect(await importIFoodOrders(token, empresaId, merchantId, notify)).toEqual({ newOrders: 1, eventsProcessed: 1, pendingEvents: 0 });
  expect(ack).toHaveBeenCalledWith(token, ['a']);
});

test('só processa eventos da loja configurada, inclusive na confirmação', async () => {
  poll.mockResolvedValue([
    { ...event('outra'), merchantId: 'outra-loja' },
    { ...event('sem-loja'), merchantId: undefined },
    { ...event('outra-ignorado', 'CFM'), merchantId: 'outra-loja' },
    event('ok'),
  ]);
  expect(await importIFoodOrders(token, empresaId, merchantId)).toEqual({
    newOrders: 1, eventsProcessed: 1, pendingEvents: 3,
  });
  expect(poll).toHaveBeenCalledWith(token, merchantId);
  expect(details.mock.calls).toEqual([[token, 'pedido-ok']]);
  expect(lookup).toHaveBeenCalledTimes(1);
  expect(create).toHaveBeenCalledTimes(1);
  expect(ack).toHaveBeenCalledWith(token, ['ok']);
});

test('verifica a loja também nos detalhes antes de gravar ou confirmar', async () => {
  poll.mockResolvedValue([event('detalhes')]);
  details.mockResolvedValue({ ...order('pedido-detalhes'), merchant: { id: 'outra-loja', name: 'QA' } });
  expect(await importIFoodOrders(token, empresaId, merchantId)).toEqual({
    newOrders: 0, eventsProcessed: 0, pendingEvents: 1,
  });
  expect(customer).not.toHaveBeenCalled();
  expect(create).not.toHaveBeenCalled();
  expect(ack).not.toHaveBeenCalled();
});

test.each(['', '  ', 'loja-1,loja-2'])('não consulta sem uma única loja configurada (%p)', async invalid => {
  await expect(importIFoodOrders(token, empresaId, invalid)).rejects.toThrow(/ID da loja/);
  expect(poll).not.toHaveBeenCalled();
});
