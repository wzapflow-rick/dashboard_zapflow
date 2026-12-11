import type { NextRequest } from 'next/server';
import { POST } from './route';
import { pg } from '@/lib/postgres';
import { saveExternalDeliveryOrderOnce } from '@/lib/external-delivery-order-store';
import { notifyNewOrder } from '@/lib/push';
import { notifyCustom } from '@/lib/discord';

jest.mock('@/lib/postgres', () => ({ pg: { query: jest.fn() } }));
jest.mock('@/lib/customer-records', () => ({ saveCustomerByPhone: jest.fn(async () => null) }));
jest.mock('@/lib/external-delivery-order-store', () => ({ saveExternalDeliveryOrderOnce: jest.fn() }));
jest.mock('@/lib/push', () => ({ notifyNewOrder: jest.fn() }));
jest.mock('@/lib/discord', () => ({ notifyCustom: jest.fn() }));
jest.mock('next/server', () => ({ NextResponse: { json: (body: unknown, init?: ResponseInit) => ({
  status: init?.status ?? 200, json: async () => body,
}) } }));

const detail = 'detalhe-interno-sintético';
const request = () => ({
  json: async () => ({
    plataforma: 'ifood', pedido_externo_id: 'pedido-qa', empresa_token: 'token-qa',
    cliente_nome: 'Cliente QA', itens: [{ nome: 'Prato QA', quantidade: 1, preco_unitario: 10 }],
    subtotal: 10, valor_total: 10, taxa_entrega: 0, tipo_pagamento: 'dinheiro',
  }),
}) as NextRequest;

beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => {});
  jest.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

test('falha no armazenamento retorna mensagem fixa e registra apenas a etapa', async () => {
  jest.mocked(pg.query).mockResolvedValueOnce({ rows: [{ id: 42 }] }).mockResolvedValueOnce({ rows: [] });
  jest.mocked(saveExternalDeliveryOrderOnce).mockRejectedValueOnce(new Error(detail));
  const result = await POST(request());
  expect(result.status).toBe(500);
  expect(await result.json()).toEqual({ error: 'Erro interno ao processar pedido' });
  expect(console.error).toHaveBeenCalledTimes(1);
  expect(console.error).toHaveBeenCalledWith('[Webhook Delivery] Falha ao processar pedido.', { etapa: 'gravacao' });
  expect(notifyNewOrder).not.toHaveBeenCalled();
  expect(notifyCustom).not.toHaveBeenCalled();
});

test('falha de leitura não expõe o erro e não chega ao banco', async () => {
  const result = await POST({ json: async () => { throw new Error(detail); } } as unknown as NextRequest);
  expect(result.status).toBe(500);
  expect(await result.json()).toEqual({ error: 'Erro interno ao processar pedido' });
  expect(console.error).toHaveBeenCalledWith('[Webhook Delivery] Falha ao processar pedido.', { etapa: 'leitura' });
  expect(pg.query).not.toHaveBeenCalled();
});
