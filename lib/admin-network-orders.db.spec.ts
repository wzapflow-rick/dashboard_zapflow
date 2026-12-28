/** @jest-environment node */
import { Client } from 'pg';
import { networkOverviewSql, networkPeriod, type NetworkOverview } from './admin-network-orders';

const url = process.env.ZAPFLASH_TABLE_TEST_URL;
const suite = url ? describe : describe.skip;
const now = '2026-12-17T14:00:00Z';

suite.each(['TIMESTAMPTZ', 'TIMESTAMP'])('Visão geral da rede (%s)', type => {
  let db: Client;
  beforeAll(async () => {
    if (!['127.0.0.1', 'localhost'].includes(new URL(url!).hostname)) throw new Error('Use PostgreSQL descartável local');
    db = new Client({ connectionString: url });
    await db.connect();
    await db.query(`
      SET TIME ZONE 'Asia/Tokyo';
      CREATE TEMP TABLE empresas (id int, nome_fantasia text, conta_teste bool, planos text);
      CREATE TEMP TABLE assinaturas (id int, empresa_id int, plano text, status text, valor numeric, data_proxima_cobranca timestamptz);
      CREATE TEMP TABLE pedidos (empresa_id int, status text, status_pagamento text, criado_em ${type});
      INSERT INTO empresas VALUES
        (1, 'Loja A', false, 'start'), (2, 'Teste de cadastro', true, 'pro'),
        (3, 'Loja B', false, 'parceria'), (4, '', false, NULL),
        (5, '   ', false, 'parceria');
      INSERT INTO assinaturas VALUES
        (1, 1, 'start', 'authorized', 79.90, '2026-12-18 12:00Z'),
        (2, 1, 'pro', 'authorized', 149.90, '2026-12-19 12:00Z'),
        (3, 3, 'start', 'authorized', 0, '2026-12-24 12:00Z'),
        (4, 5, 'parceria', 'trialing', 0, '2026-12-16 12:00Z');
      INSERT INTO pedidos VALUES
        (1, 'pendente', 'pendente', '2026-12-17 03:00Z'),
        (1, 'finalizado', NULL, '2026-12-17 02:59Z'),
        (1, 'saiu_entrega', NULL, '2026-10-17 10:00Z'),
        (1, 'cancelado', 'aprovado', '2026-12-17 11:00Z'),
        (1, 'pagamento_pendente', 'aguardando_pix', '2026-12-17 11:00Z'),
        (1, 'pendente', 'aguardando_pix', '2026-12-17 11:00Z'),
        (2, 'finalizado', NULL, '2026-12-17 11:00Z'),
        (3, 'pagamento_pendente', 'aguardando_pix', '2026-12-17 11:00Z'),
        (4, 'cancelado', NULL, '2026-12-15 11:00Z');
    `);
  });
  afterAll(async () => { await db?.end(); });

  async function overview(days: number | null) {
    return (await db.query<NetworkOverview>(networkOverviewSql, [days, now])).rows[0];
  }

  test('fecha na meia-noite de Brasília, sem dados de teste nem Pix pendente', async () => {
    expect(await overview(1)).toMatchObject({ confirmed: 1, cancelled: 1, totalStores: 4, storesWithOrders: 1,
      renewalsSoon: 1, trialsWithoutOrders: 1, days: [{ date: '2026-12-17', count: 1 }] });
    const week = await overview(7);
    expect(week).toMatchObject({ confirmed: 2, cancelled: 2 });
    expect(week.days).toHaveLength(7);
    expect(week.days.reduce((a, d) => a + d.count, 0)).toBe(week.confirmed);
    expect([...week.stores].sort((a, b) => a.id - b.id).map(s => [s.id, s.name, s.plan, s.confirmed, s.lastDay, s.activeTrial])).toEqual([
      [1, 'Loja A', 'pro', 2, '2026-12-17', false],
      [3, 'Loja B', 'parceria', 0, null, true],
      [4, 'Loja #4', null, 0, null, false], [5, 'Loja #5', 'parceria', 0, null, false],
    ]);
  });

  test('histórico inclui pedidos antigos, mas gráfico tem só trinta dias', async () => {
    const all = await overview(null);
    expect(all.confirmed).toBe(3);
    expect(all.days).toHaveLength(30);
    expect(all.days.reduce((a, d) => a + d.count, 0)).toBe(2);
  });

  test('banco vazio produz zero sem esconder o período', async () => {
    await db.query('BEGIN');
    try {
      await db.query('DELETE FROM empresas');
      expect(await overview(1)).toMatchObject({ confirmed: 0, stores: [], days: [{ date: '2026-12-17', count: 0 }] });
    } finally {
      await db.query('ROLLBACK');
    }
  });
});

test('aceita só períodos suportados', () => {
  expect(networkPeriod('30d').days).toBe(30);
  expect(networkPeriod('todos').days).toBeNull();
  expect(networkPeriod(['hoje']).days).toBe(7);
});
