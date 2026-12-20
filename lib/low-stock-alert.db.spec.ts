/** @jest-environment node */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pg, getPool } from '@/lib/postgres';
import { lowStockMessage, runLowStockAlerts, stockAlertOwnerPhone } from '@/lib/low-stock-alert';
import { sendWhatsAppMessageDetailed } from '@/lib/whatsapp';

jest.mock('@/lib/whatsapp', () => ({
  ...jest.requireActual('@/lib/whatsapp'),
  sendWhatsAppMessageDetailed: jest.fn(),
}));

const send = jest.mocked(sendWhatsAppMessageDetailed);
const dbUrl = process.env.ZAPFLASH_STOCK_ALERT_TEST_URL;
const suite = dbUrl ? describe : describe.skip;

test('formata o aviso em português sem dados de pedidos e rejeita telefone impróprio', () => {
  const body = lowStockMessage({
    nome: '*Queijo*\nMuçarela', unidade_medida: 'kg', quantidade_atual: '1.50', estoque_minimo: '2',
  });
  expect(body).toContain('⚠️ *ZapFlash | Estoque baixo*');
  expect(body).toContain('Queijo Muçarela');
  expect(body).toContain('*Saldo físico:* 1,5 kg');
  expect(stockAlertOwnerPhone('(11) 99999-1234')).toBe('5511999991234');
  expect(stockAlertOwnerPhone('123456789012345')).toBeNull();
});

suite('alertas de insumo em PostgreSQL descartável', () => {
  const original = process.env.DATABASE_URL;
  let connected = false;
  beforeAll(async () => {
    const url = new URL(dbUrl!);
    if (!['127.0.0.1', 'localhost'].includes(url.hostname) || !url.pathname.startsWith('/test_stock_alert')) {
      throw new Error('Use um banco dedicado e descartável de estoque (test_stock_alert*) em localhost.');
    }
    process.env.DATABASE_URL = url.toString();
    connected = true;
    await pg.query(`
      CREATE TABLE public.empresas (id int PRIMARY KEY, controle_estoque bool, ativo bool,
        telefone_loja text, conta_teste bool, bloqueado bool);
      CREATE TABLE public.insumos (id int PRIMARY KEY, empresa_id int, nome text,
        unidade_medida text, quantidade_atual numeric, estoque_minimo numeric, ativo bool);
      INSERT INTO public.empresas VALUES
        (1, true, true, '11999991234', false, false), (2, true, true, '11999998765', false, false),
        (3, true, true, '11999996543', true, false);
      INSERT INTO public.insumos VALUES (9, 1, 'Legado baixo', 'kg', 1, 2, true);
    `);
  });
  afterAll(async () => {
    if (connected) {
      await pg.query(`DROP TABLE public.insumos_whatsapp_destinatarios, public.insumos, public.empresas;
        DROP FUNCTION IF EXISTS public.zapflash_marcar_alerta_insumo();`);
      await getPool().end();
    }
    if (original === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = original;
  });
  test('sem a migração não envia; com ela detecta cruzamentos, respeita loja e não duplica', async () => {
    expect(await runLowStockAlerts()).toMatchObject({ migrationPending: true, accepted: 0 });
    expect(send).not.toHaveBeenCalled();
    const migration = readFileSync(join(process.cwd(), 'database/migrations/20261220_low_stock_owner_whatsapp.sql'), 'utf8');
    await pg.query(migration);
    await pg.query(migration);
    await pg.query(`INSERT INTO public.insumos_whatsapp_destinatarios VALUES (1, '5511999992222'), (3, '5511999993333');
      UPDATE public.empresas SET notificar_insumo_whatsapp = true WHERE id IN (1, 3);
      INSERT INTO public.insumos VALUES
        (10, 1, 'Queijo', 'kg', 5, 2, true, DEFAULT, DEFAULT, DEFAULT),
        (11, 2, 'Outra loja', 'kg', 3, 2, true, DEFAULT, DEFAULT, DEFAULT),
        (12, 3, 'Loja teste', 'kg', 3, 2, true, DEFAULT, DEFAULT, DEFAULT),
        (13, 1, 'Sem mínimo', 'un', 4, 0, true, DEFAULT, DEFAULT, DEFAULT);
      UPDATE public.insumos SET quantidade_atual = 2 WHERE id IN (10, 11, 12);
      UPDATE public.insumos SET quantidade_atual = 0 WHERE id = 13;`);
    send.mockResolvedValueOnce({ success: true, status: 201, error: null });
    const attempts = await Promise.all([runLowStockAlerts(), runLowStockAlerts()]);
    expect(attempts.reduce((total, result) => total + result.accepted, 0)).toBe(1);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenLastCalledWith('5511999992222', expect.stringContaining('Queijo'), { singleAttempt: true });

    await pg.query('UPDATE public.insumos SET quantidade_atual = 1 WHERE id = 10');
    expect(await runLowStockAlerts()).toMatchObject({ accepted: 0 });
    await pg.query('UPDATE public.insumos SET quantidade_atual = 4 WHERE id = 10');
    await pg.query('UPDATE public.insumos SET quantidade_atual = 1 WHERE id = 10');
    send.mockResolvedValueOnce({ success: false, status: 0, error: 'timeout simulado' });
    expect(await runLowStockAlerts()).toMatchObject({ accepted: 0, unconfirmed: 1 });
    expect((await pg.query("SELECT alerta_baixa_estado FROM public.insumos WHERE id = 10")).rows[0])
      .toEqual({ alerta_baixa_estado: 'nao_confirmado' });
    expect(await runLowStockAlerts()).toMatchObject({ accepted: 0, unconfirmed: 0 });
    expect(send).toHaveBeenCalledTimes(2);

    await pg.query('UPDATE public.insumos SET quantidade_atual = 4 WHERE id = 10');
    await pg.query('UPDATE public.insumos SET quantidade_atual = 2 WHERE id = 10');
    await pg.query('UPDATE public.insumos SET quantidade_atual = 3 WHERE id = 10');
    await runLowStockAlerts();
    expect(send).toHaveBeenCalledTimes(2);
  });
});
