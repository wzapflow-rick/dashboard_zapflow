/** @jest-environment node */
import { Client } from 'pg';
import { adminSubscriptionStatsSql, trialDueSql } from './admin-subscription-metrics';

const url = process.env.ZAPFLASH_TABLE_TEST_URL;
const suite = url ? describe : describe.skip;

suite('Métricas administrativas no PostgreSQL descartável', () => {
  let db: Client;
  beforeAll(async () => {
    if (!['127.0.0.1', 'localhost'].includes(new URL(url!).hostname)) throw new Error('Use banco descartável local');
    db = new Client({ connectionString: url });
    await db.connect();
    await db.query(`
      CREATE TEMP TABLE empresas (id int, nome_fantasia text, conta_teste bool, planos text, created_at timestamptz);
      CREATE TEMP TABLE assinaturas (id int, empresa_id int, plano text, status text, valor numeric, data_proxima_cobranca timestamptz);
      INSERT INTO empresas SELECT i, 'Loja ' || i, i = 7, CASE WHEN i IN (1,2,3,4,5) THEN 'parceria' ELSE 'start' END, NOW() FROM generate_series(1,9) i;
      INSERT INTO assinaturas VALUES
        (1,1,'start','authorized',0,NOW()+INTERVAL '2 days'),
        (2,2,'parceria','authorized',0,NOW()-INTERVAL '1 day'),
        (3,3,'pcr','authorized',29.90,NOW()+INTERVAL '5 days'),
        (4,4,'parceria','pending',29.90,NOW()+INTERVAL '5 days'),
        (5,5,'start','authorized',0,NOW()+INTERVAL '5 days'),
        (6,5,'pro','authorized',149.90,NOW()+INTERVAL '8 days'),
        (7,6,'sta','active',79.90,NOW()+INTERVAL '30 days'),
        (8,7,'start','authorized',0,NOW()+INTERVAL '1 day'),
        (9,8,'start','authorized',NULL,NOW()+INTERVAL '2 days'),
        (10,9,'start','trialing',0,NOW()+INTERVAL '1 day');
    `);
  });
  afterAll(async () => { await db?.end(); });

  test('conta uma assinatura por loja; valor zero e trial explícito são testes, não MRR', async () => {
    const { rows: [stats] } = await db.query(adminSubscriptionStatsSql);
    expect(stats).toMatchObject({ totalEmpresas: 8, empresasRecentes: 8, assinaturasAtivas: 3, trialsAtivos: 2, vencendoEm7Dias: 1,
      assinaturasPorPlano: {parceria: 1, pro: 1, start: 1}, trialsPorPlano: {parceria: 1, start: 1} });
    expect(Number(stats.mrr)).toBe(259.7);
  });
  test('vencimentos incluem trial legado da Parceria, trialing e não lojas de teste', async () => {
    const { rows } = await db.query(trialDueSql);
    expect(rows.map(r => [r.empresa_id, r.total])).toEqual([[9,2],[1,2]]);
  });
});
