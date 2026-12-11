/** @jest-environment node */

import { randomUUID } from 'node:crypto';
import { Client, type Pool } from 'pg';
import { pg } from '@/lib/postgres';
import { saveIFoodOrderOnce } from './ifood-order-store';
import { POST as receiveDeliveryOrder } from '@/app/api/webhooks/delivery-apps/route';
import type { NextRequest } from 'next/server';
import { notifyNewOrder } from '@/lib/push';
import { notifyCustom } from '@/lib/discord';

jest.mock('@/lib/push', () => ({ notifyNewOrder: jest.fn(async () => {}) }));
jest.mock('@/lib/discord', () => ({ notifyCustom: jest.fn(async () => {}) }));
jest.mock('next/server', () => ({ NextResponse: { json: (body: unknown, init?: ResponseInit) => ({
  status: init?.status ?? 200, json: async () => body,
}) } }));

const testUrl = process.env.ZAPFLASH_TABLE_TEST_URL;
const suite = testUrl ? describe : describe.skip;
suite('gravação de pedidos iFood no PostgreSQL', () => {
  const envBefore = process.env.DATABASE_URL;
  const poolBefore = process.env.DB_POOL_MAX;
  const schema = 'ifood_qa_' + randomUUID().replaceAll('-', '');
  let admin: Client | undefined;
  const draft = {
    empresaId: 1, externalOrderId: 'pedido-qa', customerId: null, items: '[]',
    total: 30, deliveryFee: 0, orderType: 'retirada', address: null, payment: 'DINHEIRO',
  };

  const request = (orderId: string) => ({
    json: async () => ({
      empresa_token: 'webhook-qa-fake', plataforma: 'ifood', pedido_externo_id: orderId,
      cliente_nome: 'Cliente QA', itens: [{ nome: 'Prato', preco_unitario: 30, quantidade: 1 }],
      subtotal: 30, taxa_entrega: 5, valor_total: 35, tipo_entrega: 'delivery',
      tipo_pagamento: 'PIX', status_pagamento: 'pago', endereco: 'Endereço de teste',
    }),
  }) as NextRequest;

  beforeAll(async () => {
    const url = new URL(testUrl!);
    if (!['127.0.0.1', 'localhost'].includes(url.hostname)) throw new Error('Use PostgreSQL descartável local');
    admin = new Client({ connectionString: url.toString() });
    await admin.connect();
    await admin.query(`CREATE SCHEMA ${schema}`);
    url.searchParams.set('options', '-c search_path=' + schema);
    process.env.DATABASE_URL = url.toString();
    process.env.DB_POOL_MAX = '4';
    await pg.query(`
      CREATE TABLE empresas (id INT PRIMARY KEY, nome_fantasia TEXT, instancia_evolution TEXT, webhook_token TEXT);
      INSERT INTO empresas (id, nome_fantasia, webhook_token) VALUES (1, 'Loja QA', 'webhook-qa-fake');
      CREATE TABLE pedidos (
        id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        empresa_id INT NOT NULL, cliente_id INT, origem TEXT NOT NULL, pedido_externo_id TEXT NOT NULL,
        itens JSONB, valor_total NUMERIC CHECK (valor_total >= 0), taxa_entrega NUMERIC,
        tipo_pedido TEXT, endereco_entrega TEXT, forma_pagamento TEXT, status TEXT,
        telefone_cliente TEXT, cliente_nome TEXT, subtotal NUMERIC, desconto NUMERIC, tipo_pagamento TEXT,
        status_pagamento TEXT, troco_necessario NUMERIC, bairro_entrega TEXT, cidade_entrega TEXT,
        estado_entrega TEXT, numero_casa TEXT, complemento TEXT, referencia TEXT, tipo_entrega TEXT,
        observacoes TEXT, data_agendamento TIMESTAMP
      )
    `);
  });

  afterAll(async () => {
    if (!admin) return;
    const g = globalThis as typeof globalThis & { __zapflowPgPool?: Pool };
    try {
      await g.__zapflowPgPool?.end();
      delete g.__zapflowPgPool;
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
    } finally {
      await admin.end();
      if (envBefore === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = envBefore;
      if (poolBefore === undefined) delete process.env.DB_POOL_MAX;
      else process.env.DB_POOL_MAX = poolBefore;
    }
  });

  async function runTogether<T, V>(orderId: string, first: () => Promise<T>, second: () => Promise<V>) {
    const lockKey = 'zapflash:ifood:pedido:1:' + orderId;
    await admin!.query('BEGIN');
    await admin!.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [lockKey]);
    const writes = Promise.allSettled([first(), second()] as const);
    let waiters = 0;
    try {
      for (let attempt = 0; attempt < 100 && waiters < 2; attempt++) {
        const { rows: [r] } = await admin!.query<{ waiters: number }>(
          `SELECT count(*)::int AS waiters FROM pg_locks
           WHERE locktype = 'advisory' AND NOT granted AND database = (SELECT oid FROM pg_database WHERE datname = current_database())
             AND classid = ((hashtextextended($1, 0) >> 32) & 4294967295)::oid
             AND objid = (hashtextextended($1, 0) & 4294967295)::oid AND objsubid = 1`,
          [lockKey],
        );
        waiters = r.waiters;
        if (waiters < 2) await new Promise(resolve => setTimeout(resolve, 15));
      }
    } finally {
      await admin!.query('COMMIT');
    }
    const results = await writes;
    expect(waiters).toBe(2);
    return results;
  }

  test('duas gravações concorrentes do mesmo pedido resultam em uma única linha', async () => {
    const results = await runTogether(draft.externalOrderId, () => saveIFoodOrderOnce(draft), () => saveIFoodOrderOnce(draft));
    expect(results).toEqual(expect.arrayContaining([
      { status: 'fulfilled', value: expect.any(Number) },
      { status: 'fulfilled', value: null },
    ]));
    const { rows } = await pg.query('SELECT id FROM pedidos WHERE empresa_id = $1 AND pedido_externo_id = $2', [1, draft.externalOrderId]);
    expect(rows).toHaveLength(1);
  });

  test('o identificador externo não bloqueia outra loja ou outra origem', async () => {
    const order = { ...draft, externalOrderId: 'id-reutilizado' };
    await pg.query("INSERT INTO pedidos (empresa_id, origem, pedido_externo_id) VALUES (1, 'outra', $1)", [order.externalOrderId]);
    const [first, second] = await Promise.all([
      saveIFoodOrderOnce(order),
      saveIFoodOrderOnce({ ...order, empresaId: 2 }),
    ]);
    expect(first).toEqual(expect.any(Number));
    expect(second).toEqual(expect.any(Number));
    expect(first).not.toBe(second);
  });

  test('webhook e sincronização disputam a mesma trava e só gravam uma vez', async () => {
    jest.clearAllMocks();
    const order = { ...draft, externalOrderId: 'webhook-concorrente' };
    const [direct, webhook] = await runTogether(
      order.externalOrderId, () => saveIFoodOrderOnce(order), () => receiveDeliveryOrder(request(order.externalOrderId)),
    );
    if (direct.status !== 'fulfilled' || webhook.status !== 'fulfilled') throw new Error('Falha inesperada em concorrência');
    expect(webhook.value.status).toBe(200);
    const body = await webhook.value.json();
    expect(body.success).toBe(true);
    const { rows } = await pg.query<{ id: number }>(
      'SELECT id FROM pedidos WHERE empresa_id = 1 AND origem = $1 AND pedido_externo_id = $2',
      ['ifood', order.externalOrderId],
    );
    expect(rows).toHaveLength(1);
    if (direct.value !== null) {
      expect(body.duplicado).toBe(true);
      expect(notifyNewOrder).not.toHaveBeenCalled();
      expect(notifyCustom).not.toHaveBeenCalled();
    } else {
      expect(body.pedido_id).toBe(rows[0].id);
      expect(notifyNewOrder).toHaveBeenCalledTimes(1);
      expect(notifyCustom).toHaveBeenCalledTimes(1);
    }
  });

  test('webhook preserva os campos próprios e não notifica de novo na repetição', async () => {
    jest.clearAllMocks();
    const orderId = 'webhook-campos';
    const result = await receiveDeliveryOrder(request(orderId));
    expect(result.status).toBe(200);
    const { pedido_id } = await result.json();
    const { rows } = await pg.query(
      'SELECT subtotal, status_pagamento, endereco_entrega, tipo_entrega FROM pedidos WHERE id = $1', [pedido_id],
    );
    expect(rows).toEqual([{
      subtotal: '30', status_pagamento: 'pago', endereco_entrega: 'Endereço de teste', tipo_entrega: 'delivery',
    }]);
    const retry = await receiveDeliveryOrder(request(orderId));
    expect(await retry.json()).toMatchObject({ success: true, duplicado: true });
    expect(notifyNewOrder).toHaveBeenCalledTimes(1);
    expect(notifyCustom).toHaveBeenCalledTimes(1);
  });

  test('uma gravação rejeitada libera a trava para nova tentativa', async () => {
    const order = { ...draft, externalOrderId: 'falha-retry' };
    await expect(saveIFoodOrderOnce({ ...order, total: -1 })).rejects.toThrow();
    await expect(saveIFoodOrderOnce(order)).resolves.toEqual(expect.any(Number));
  });
});
