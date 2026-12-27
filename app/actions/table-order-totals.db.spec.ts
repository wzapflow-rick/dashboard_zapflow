/** @jest-environment node */

import { markInitialCardSubmission, releaseAbandonedCheckouts } from '@/lib/abandoned-checkout';
import { getCustomerHistory, getCustomers, upsertCustomer } from './customers';
import { toggleBotStatus } from './bot';
import { findCustomerByPhone, saveCustomerByPhone } from '@/lib/customer-records';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { driverLogin, getDriverOrders, updateOrderStatusByDriver } from './driver-auth';
import { cookies } from 'next/headers';
import { GET as trackOrder } from '../api/track/[orderId]/route';
import { GET as getSettlements, PATCH as postSettlement } from '../api/acertos/route';
import { reportDateKey, shiftReportDate } from '@/lib/report-dates';
import { GET as getRatingOptions, POST as postRating } from '../api/ratings/route';
import { deleteCategory } from './products';
import { deleteCompanyCategoryForAdmin } from './import-menu-from-image';
import { getOnboardingFirstProduct, saveOnboardingFirstProduct } from './onboarding-product';
import { getAverageRatings } from './ratings';
import { getCoupons, upsertCoupon, validateCoupon } from './coupons';
import { getMyPublicMenuLink } from './menu-disclosure';
import { assignDemoMenuSlug, resolvePublicMenuCompany } from '@/lib/public-menu-company';
import { getMe, requireRole } from '@/lib/session-server';
import { getKitchenOrders, moveKitchenOrder } from './kitchen-orders';
import { getExpeditionCacheScope, toCachedExpeditionOrder } from '@/lib/expedition-cache';
import { buildExpeditionReceipt } from '@/lib/expedition-receipt';
import { requireAdminSession } from '@/lib/admin-session';
import { updateEmpresa } from './admin';
import { Client } from 'pg';
import { pg } from '@/lib/postgres';
import { MINIMUM_PAYMENT_OPTION, updateStorePaymentSettings } from '@/lib/store-payment-settings';
import { saveMercadoPagoAccount } from '@/lib/mercadopago-account';
import { addExtraValueToOrder, cancelOrderFromExpedition, createManualOrder, getOrders, getPendingOrderIds, updateOrderItems, updateOrderStatus, verificarEstoqueDoPedido } from './orders';
import { PIX_CANCEL_ACTIVE_MESSAGE, PIX_CANCEL_PAID_MESSAGE, PIX_CANCEL_VERIFYING_MESSAGE } from '@/lib/integrated-pix';
import { checkoutPixAttemptTag, markPixSubmission } from '@/lib/pix-attempt-recovery';
import { releaseVerifiedPixReservation } from '@/lib/pix-reservation';
import { PIX_CREATION_PENDING, PIX_NOT_SUBMITTED, PIX_RESERVATION_RELEASED, PIX_RESERVATION_RENEWING } from '@/lib/pix-reservation-state';
import { confirmPublicOrderPayment } from '@/lib/order-payment-confirmation';
import { notifyNewOrder } from '@/lib/push';
import { sendOrderCreatedMessage, sendOrderStatusMessage, sendWhatsAppMessageWithInstance } from '@/lib/whatsapp';
import { checkExpeditionPix, createPayment, getMPPublicKey, pauseMPPayments, getCheckoutPixStatus, resumeCheckoutPix } from './mercadopago';
import { checkCustomerByPhone, createPublicOrder, getCheckoutCardOrderState, hasPixPaymentConfirmation, previewPublicCheckoutCoupon, updateOrderStatusPublic } from './public-orders';
import { cancelarPedidoDeMesa, createComanda, createTableOrder, fecharMesa, getMesasComDetalhes, updateComanda } from './tables';

jest.unmock('@/lib/validations');
// All scenarios reuse tenant 1 in seconds; don't let independent cases share the app's rate limit.
jest.mock('@/lib/constants', () => {
  const constants = jest.requireActual('@/lib/constants');
  return { ...constants, RATE_LIMIT: { ...constants.RATE_LIMIT, ORDER_UPDATE_MAX: 200 } };
});
jest.mock('@/lib/session-server', () => ({
  getMe: jest.fn(async () => ({ empresaId: 1 })),
  requireRole: jest.fn(async () => ({ empresaId: 1 })),
  requireAdmin: jest.fn(async () => ({ empresaId: 1, role: 'admin' })),
}));
jest.mock('@/lib/admin-session', () => ({ requireAdminSession: jest.fn(async () => ({ username: 'qa-admin', loginAt: '' })) }));
jest.mock('@/lib/audit', () => ({ logAction: jest.fn(async () => {}) }));
jest.mock('@/lib/whatsapp', () => ({
  sendOrderStatusMessage: jest.fn(async () => {}),
  sendOrderCreatedMessage: jest.fn(async () => {}),
  sendOwnerNewOrderMessage: jest.fn(async () => {}),
  sendWhatsAppMessageWithInstance: jest.fn(async () => ({ success: true })),
}));
jest.mock('@/lib/push', () => ({ notifyNewOrder: jest.fn(async () => {}) }));
jest.mock('./insumos', () => ({}));
jest.mock('./complements', () => ({}));
jest.mock('./itens-base', () => ({}));
jest.mock('./drivers', () => ({ finishDelivery: jest.fn(async () => {}) }));
jest.mock('next/headers', () => ({ cookies: jest.fn(async () => ({ get: () => undefined })) }));
jest.mock('next/server', () => ({ NextResponse: { json: (body: unknown, init?: ResponseInit) => ({
  status: init?.status ?? 200, json: async () => body,
}) } }));
jest.mock('@/lib/session', () => ({ encrypt: jest.fn(async () => 'cookie-test'), decrypt: jest.fn(async () => ({ type: 'driver', driverId: 9 })) }));
jest.mock('@/lib/rate-limit', () => ({
  getClientIp: jest.fn(async () => 'unknown'), checkRateLimit: jest.fn(async () => ({ allowed: true })),
  clearRateLimitAttempts: jest.fn(async () => {}),
}));
jest.mock('./loyalty', () => ({ addPointsForOrder: jest.fn(async () => {}) }));

// Use a disposable loopback PostgreSQL. Nothing in a configured app DB is touched.
const testUrl = process.env.ZAPFLASH_TABLE_TEST_URL;
const suite = testUrl ? describe : describe.skip;
suite('totais de pedidos em PostgreSQL', () => {
  const schema = 'mesa_test_' + randomUUID().replaceAll('-', '');
  let admin: Client;
  const envBefore = process.env.DATABASE_URL;

  beforeAll(async () => {
    const url = new URL(testUrl!);
    if (!['127.0.0.1', 'localhost'].includes(url.hostname)) throw new Error('Use PostgreSQL descartável local');
    admin = new Client({ connectionString: url.toString() });
    await admin.connect();
    await admin.query(`CREATE SCHEMA ${schema}`);
    url.searchParams.set('options', '-c search_path=' + schema);
    process.env.DATABASE_URL = url.toString();

    await pg.query(`
      CREATE TABLE empresas (id INT PRIMARY KEY, planos TEXT, bloqueado BOOLEAN DEFAULT FALSE, slug TEXT, nome_fantasia TEXT, instancia_evolution TEXT, updated_at TIMESTAMPTZ, mesa_pedido_direto BOOLEAN DEFAULT false, controle_estoque BOOLEAN DEFAULT false, taxa_entrega_fixa NUMERIC(10,2) DEFAULT 0, pagamento_integrado BOOLEAN DEFAULT TRUE, aceita_dinheiro BOOLEAN DEFAULT TRUE);
      CREATE TABLE mesas (id INT PRIMARY KEY, store_id TEXT NOT NULL, numero INT, status TEXT, taxa_entrega NUMERIC(10,2));
      CREATE TABLE comandas (id INT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY, mesa_id INT, store_id TEXT,
        status TEXT, total NUMERIC(10,2), nome_cliente TEXT, closed_at TIMESTAMPTZ);
      CREATE TABLE pedidos (id INT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY, empresa_id INT, comanda_id INT,
        mesa_id INT, numero_mesa INT, tipo_entrega TEXT, cliente_nome TEXT, telefone_cliente TEXT,
        itens JSONB, valor_total NUMERIC(10,2), status TEXT, observacoes TEXT, criado_em TIMESTAMPTZ,
        canal TEXT, subtotal NUMERIC(10,2), taxa_entrega NUMERIC(10,2), desconto NUMERIC(10,2),
        origem TEXT, status_pagamento TEXT, forma_pagamento TEXT, tipo_pagamento TEXT, payment_id TEXT,
        data_agendamento TIMESTAMP, entregador_id INT, chave_reenvio UUID, hash_reenvio TEXT, token_rastreio TEXT, cupom_id INT, endereco_entrega TEXT, bairro_entrega TEXT,
        cupom_codigo TEXT, pontos_ganhos INTEGER, troco_necessario NUMERIC(10,2));
      CREATE UNIQUE INDEX pedidos_retry_fixture ON pedidos (empresa_id, chave_reenvio) WHERE chave_reenvio IS NOT NULL;
      CREATE TABLE avaliacoes (id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
        pedido_id INT NOT NULL, empresa_id INT NOT NULL, telefone_cliente VARCHAR(20), comentario TEXT,
        nota_comida INT CHECK (nota_comida BETWEEN 1 AND 5), nota_entrega INT CHECK (nota_entrega BETWEEN 1 AND 5),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP);
      CREATE TABLE pagamentos_config (id INT GENERATED BY DEFAULT AS IDENTITY (START WITH 1000) PRIMARY KEY, empresa_id INT,
        mp_access_token TEXT, mp_public_key TEXT, mp_user_id TEXT, mp_refresh_token TEXT);
      CREATE TABLE clientes (id INT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY, empresa_id INT, telefone TEXT, ultima_compra TIMESTAMP, nome TEXT,
        endereco TEXT, bairro_entrega TEXT);
      CREATE TABLE entregadores (id INT PRIMARY KEY, empresa_id INT, ativo BOOLEAN, status TEXT,
        entregas_hoje INT DEFAULT 0, nome TEXT, telefone TEXT, veiculo TEXT, email TEXT, entregas_total INT DEFAULT 0, comissao_por_entrega NUMERIC(10,2),
        ultimo_acerto_data TIMESTAMPTZ, ultimo_acerto_valor NUMERIC(10,2));
      CREATE TABLE historico_entregas (pedido_id INT, entregador_id INT, empresa_id INT, endereco TEXT, bairro TEXT
        CHECK (bairro IS DISTINCT FROM 'FALHA_LOCAL'), valor_pedido NUMERIC(10,2), taxa_entrega NUMERIC(10,2),
        comissao NUMERIC(10,2), status TEXT, atribuida_em TIMESTAMP, entregue_em TIMESTAMP);
      CREATE TABLE comissoes_entregadores (entregador_id INT, empresa_id INT, data DATE, total_entregas INT,
        valor_total_pedidos NUMERIC(10,2), taxa_entrega_total NUMERIC(10,2), comissao_total NUMERIC(10,2),
        comissao_paga BOOLEAN, UNIQUE(entregador_id, data));
      CREATE TABLE insumos (id INT PRIMARY KEY, empresa_id INT, quantidade_atual NUMERIC(10,2),
        nome TEXT DEFAULT 'Insumo', unidade_medida TEXT DEFAULT 'un');
      CREATE TABLE categorias (id INT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY, empresa_id INT NOT NULL, nome TEXT, ordem INT, disponivel BOOLEAN);
      CREATE TABLE produtos (id INT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY, empresa_id INT, nome TEXT, tipo TEXT, preco NUMERIC(10,2),
        descricao TEXT, imagem TEXT,
        categoria_id INT, categorias INT,
        disponivel BOOLEAN DEFAULT TRUE, items JSONB, minimo INT, maximo INT, completamentos_ids TEXT, tipo_calculo TEXT);
      CREATE TABLE grupos_complementos (id INT PRIMARY KEY, empresa_id INT, nome TEXT, tipo_calculo TEXT, maximo INT, total_slots INT);
      CREATE TABLE complementos (id INT PRIMARY KEY, empresa_id INT, nome TEXT, preco NUMERIC(10,2),
        grupo_id INT, disponivel BOOLEAN DEFAULT TRUE);
      CREATE TABLE produto_grupos_complementos (id INT PRIMARY KEY, empresa_id INT, produto_id INT, grupo_complemento_id INT);
      CREATE TABLE produtos_metadados (produto_id INT, tamanhos JSONB);
      CREATE TABLE itens_base (id INT PRIMARY KEY, empresa_id INT);
      CREATE TABLE horarios (id INT PRIMARY KEY, empresa_id INT);
      CREATE TABLE configuracoes_loja (id INT PRIMARY KEY, empresa_id INT, logo TEXT, banner TEXT, aberto_manual_ate TEXT, fechado_manual_ate TEXT);
      CREATE TABLE taxas_entrega (id INT PRIMARY KEY, empresa_id INT);
      CREATE TABLE produto_insumos (produto_id INT, complemento_id INT, grupo_id INT,
        insumo_id INT, quantidade_necessaria NUMERIC(10,2), quantidade_usada NUMERIC(10,2));
      CREATE TABLE item_base_insumo (produto_id INT, insumo_id INT, empresa_id INT, quantidade_usada NUMERIC(10,2));
      CREATE TABLE assinaturas (id INT PRIMARY KEY, empresa_id INT, plano TEXT, status TEXT,
        data_proxima_cobranca TIMESTAMPTZ, created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP);
      CREATE TABLE cupons (id INT PRIMARY KEY, empresa_id INT, usos_atuais INT, limite_uso INT, ativo BOOLEAN,
        codigo TEXT, tipo TEXT, valor NUMERIC(10,2), valor_minimo_pedido NUMERIC(10,2), data_inicio DATE, data_fim DATE);
      CREATE TABLE loyalty_config (empresa_id INT PRIMARY KEY, pontos_por_real NUMERIC(10,2), ativo BOOLEAN, pontos_para_desconto INT DEFAULT 100, desconto_valor NUMERIC(10,2) DEFAULT 10);
      CREATE TABLE loyalty_points (empresa_id INT, cliente_telefone TEXT, pontos_acumulados INTEGER, pontos_gastos INTEGER DEFAULT 0, id INT GENERATED BY DEFAULT AS IDENTITY UNIQUE, UNIQUE(empresa_id, cliente_telefone));
    `);
    const migration = readFileSync('scripts/010_pedidos_reserva_estoque.sql', 'utf8');
    await pg.query(migration);
    await pg.query(migration); // o mesmo script é seguro de repetir
    const cupom = readFileSync('scripts/012_cupons_reserva_pix.sql', 'utf8');
    await pg.query(cupom);
    await pg.query(cupom);
    const aliases = readFileSync('scripts/013_cardapio_enderecos_antigos.sql', 'utf8');
    await pg.query(aliases);
    await pg.query(aliases); // mantém histórico anterior se o SQL for reaplicado
    // A proteção deve poder entrar em um banco que já possua referências antigas inválidas.
    await pg.query("INSERT INTO produtos (id, empresa_id, nome, categoria_id) VALUES (999, 1, 'Referência antiga QA', 998)");
    const categoryGuard = readFileSync('scripts/014_proteger_categorias_com_produtos.sql', 'utf8');
    await pg.query(categoryGuard);
    await pg.query(categoryGuard);
    expect(await pg.raw('SELECT categoria_id FROM produtos WHERE id = 999')).toEqual([{ categoria_id: 998 }]);
    const deliverySettlement = readFileSync('scripts/015_acertos_por_entrega.sql', 'utf8');
    await pg.query(deliverySettlement);
    await pg.query(deliverySettlement);
    const onboarding = readFileSync('scripts/016_primeiro_produto_tutorial.sql', 'utf8');
    await pg.query(onboarding);
    await pg.query(onboarding);
    const expiry = readFileSync('scripts/017_expirar_checkout_abandonado.sql', 'utf8');
    await pg.query(expiry);
    await pg.query(expiry);

  });

  beforeEach(async () => {
    jest.clearAllMocks();
    await pg.query(`
      TRUNCATE onboarding_primeiros_produtos, acertos_entregas_itens, public_menu_slug_aliases, avaliacoes, configuracoes_loja, pedidos, comandas, mesas, empresas, entregadores, historico_entregas, comissoes_entregadores,
        insumos, produto_insumos, item_base_insumo, cupons, assinaturas, loyalty_config, loyalty_points, clientes, produtos, categorias, grupos_complementos,
        complementos, produto_grupos_complementos, produtos_metadados, itens_base, pagamentos_config RESTART IDENTITY;
      INSERT INTO empresas (id) VALUES (1), (2);
      INSERT INTO mesas (id, store_id, numero, status, taxa_entrega)
        VALUES (1, '1', 7, 'ocupada', 0), (2, '2', 7, 'ocupada', 0);
      INSERT INTO comandas (mesa_id, store_id, status, total) VALUES (1, '1', 'aberta', 25), (2, '2', 'aberta', 90);
      INSERT INTO pedidos (empresa_id, comanda_id, mesa_id, tipo_entrega, itens, valor_total, status)
        VALUES (1, 1, 1, 'mesa', '[{"produto":"Lanche","preco_unitario":25,"quantidade":1}]', 25, 'pronto'),
               (2, 2, 2, 'mesa', '[{"produto":"Outro"}]', 90, 'pronto');
    `);
  });

  afterAll(async () => {
    const g = globalThis as typeof globalThis & { __zapflowPgPool?: { end(): Promise<void> } };
    await g.__zapflowPgPool?.end();
    delete g.__zapflowPgPool;
    if (envBefore === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = envBefore;
    if (admin) {
      await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await admin.end();
    }
  });

  async function conferir(total: number, fee = 0) {
    const [mesa] = await getMesasComDetalhes();
    expect(mesa.total_mesa).toBe(total + fee);
    expect(mesa.comandas[0].total).toBe(total);
    expect((await pg.findById('comandas', 1))?.total).toBe(total.toFixed(2));
    expect(await fecharMesa(1)).toEqual({ total: total + fee, comandas: 1 });
    expect(await pg.findById('comandas', 1)).toMatchObject({ status: 'paga', total: total.toFixed(2) });
    expect(await pg.findById('mesas', 1)).toMatchObject({ status: 'livre', taxa_entrega: '0.00' });
    expect(await pg.findById('pedidos', 1)).toMatchObject({ status: 'finalizado', valor_total: total.toFixed(2) });
    expect(await pg.findById('comandas', 2)).toMatchObject({ status: 'aberta', total: '90.00' });
  }

  test('aumenta quantidade: de R$ 25 para R$ 50 também no fechamento', async () => {
    await updateOrderItems(1, [{ produto: 'Lanche', quantidade: 2, preco_unitario: 25, subtotal: 50 }], 50);
    await conferir(50);
  });

  test('extra de R$ 5: fecha por R$ 30, com taxa da mesa somada uma vez', async () => {
    await pg.query('UPDATE mesas SET taxa_entrega = 8 WHERE id = 1');
    expect((await addExtraValueToOrder(1, 'Extra', 5)).novoTotal).toBe(30);
    await conferir(30, 8);
    await expect(addExtraValueToOrder(1, 'Tarde demais', 1)).rejects.toThrow('já foi fechada');
  });

  test('fechamento da mesa recupera total antigo com mais de uma comanda e sem cancelados', async () => {
    const segunda = await createComanda({ mesa_id: 1, nome_cliente: 'Pessoa B' });
    await pg.query(`INSERT INTO pedidos (empresa_id, comanda_id, tipo_entrega, valor_total, status)
                     VALUES (1, $1, 'mesa', 6.13, 'pronto'), (1, 1, 'mesa', 99, 'cancelado')`, [segunda.id]);
    await pg.query('UPDATE comandas SET total = 1 WHERE id = 1');
    expect((await getMesasComDetalhes())[0].total_mesa).toBe(31.13);
    expect(await fecharMesa(1)).toEqual({ total: 31.13, comandas: 2 });
    expect(await pg.findById('comandas', 1)).toMatchObject({ status: 'paga', total: '25.00' });
    expect(await pg.findById('comandas', segunda.id)).toMatchObject({ status: 'paga', total: '6.13' });
    expect((await pg.findById('pedidos', 4))?.status).toBe('cancelado');
  });

  test('fechamento individual também reconcilia e não libera mesa com outra comanda', async () => {
    const outra = await createComanda({ mesa_id: 1, nome_cliente: 'Pessoa B' });
    await pg.query('UPDATE comandas SET total = 5 WHERE id = 1');
    expect(await updateComanda(1, { status: 'paga' })).toMatchObject({ status: 'paga', total: '25.00' });
    expect((await pg.findById('mesas', 1))?.status).toBe('ocupada');
    expect((await pg.findById('comandas', outra.id))?.status).toBe('aberta');
  });

  test('se falhar a finalização, nenhum total, status ou taxa é gravado parcialmente', async () => {
    await pg.query(`UPDATE mesas SET taxa_entrega = 8 WHERE id = 1;
                    UPDATE comandas SET total = 2 WHERE id = 1;
                    ALTER TABLE pedidos ADD CONSTRAINT impedir_fechamento CHECK (status <> 'finalizado')`);
    try {
      await expect(fecharMesa(1)).rejects.toThrow();
      expect(await pg.findById('comandas', 1)).toMatchObject({ status: 'aberta', total: '2.00' });
      expect(await pg.findById('mesas', 1)).toMatchObject({ status: 'ocupada', taxa_entrega: '8.00' });
    } finally {
      await pg.query('ALTER TABLE pedidos DROP CONSTRAINT impedir_fechamento');
    }
  });

  test('não perde itens ou valor com dois atendentes e um extra simultâneos', async () => {
    await pg.query("UPDATE pedidos SET status = 'pendente' WHERE id = 1");
    const add = (produto: string, valor: number) => createTableOrder({
      comanda_id: 1, mesa_id: 1, numero_mesa: 7,
      itens: JSON.stringify([{ produto, quantidade: 1, preco_unitario: valor }]), valor_total: valor,
    });
    await Promise.all([add('Item A', 8), add('Item B', 12), addExtraValueToOrder(1, 'Extra', 1.15)]);
    expect((await pg.findById('pedidos', 1))?.itens).toEqual(expect.arrayContaining(
      ['Lanche', 'Item A', 'Item B', 'Extra'].map(produto => expect.objectContaining({ produto })),
    ));
    await conferir(46.15);
  });

  test('dois lançamentos em comanda vazia criam apenas um pedido pendente com ambos os itens', async () => {
    await pg.query('DELETE FROM pedidos WHERE id = 1');
    const add = (produto: string, valor: number) => createTableOrder({
      comanda_id: 1, mesa_id: 1, numero_mesa: 7,
      itens: JSON.stringify([{ produto, quantidade: 1, preco_unitario: valor }]), valor_total: valor,
    });
    await Promise.all([add('Item A', 8), add('Item B', 12)]);
    const { rows } = await pg.query("SELECT itens FROM pedidos WHERE comanda_id = 1 AND status = 'pendente'");
    expect(rows).toHaveLength(1);
    expect(rows[0].itens).toHaveLength(2);
    expect(await fecharMesa(1)).toEqual({ total: 20, comandas: 1 });
  });

  test('edição desatualizada não apaga extra recém-lançado', async () => {
    const originais = (await pg.findById('pedidos', 1))?.itens as import('@/lib/types/domain').PedidoItem[];
    await addExtraValueToOrder(1, 'Extra', 5);
    await expect(updateOrderItems(1, originais, 50, undefined, originais)).rejects.toThrow('foram alterados');
    await conferir(30);
  });

  test.each([
    ['na mesa', () => cancelarPedidoDeMesa(1)],
    ['no Kanban', () => updateOrderStatus(1, 'cancelado')],
  ])('cancelar %s retira valor da comanda e não finaliza o pedido', async (_, cancelar) => {
    await cancelar();
    expect((await pg.findById('comandas', 1))?.total).toBe('0.00');
    expect(await fecharMesa(1)).toEqual({ total: 0, comandas: 1 });
    expect((await pg.findById('pedidos', 1))?.status).toBe('cancelado');
  });
  const itensDelivery = [{ produto: 'Combo', preco: 40, quantidade: 1, subtotal: 40 }];

  async function criarDelivery(total: number, frete: number, desconto: number) {
    const { rows: [pedido] } = await pg.query<{ id: number }>(
      `INSERT INTO pedidos (empresa_id, tipo_entrega, status, subtotal, taxa_entrega, desconto, valor_total, itens)
       VALUES (1, 'delivery', 'pendente', 40, $1, $2, $3, $4) RETURNING id`,
      [frete, desconto, total, JSON.stringify(itensDelivery)],
    );
    return pedido.id;
  }

  test.each([
    [48, 8, 0], [30, 0, 10], [38, 8, 10],
  ])('editar só observação não altera o valor do delivery R$ %s', async (total, frete, desconto) => {
    const id = await criarDelivery(total, frete, desconto);
    const originais = (await pg.findById('pedidos', id))?.itens as import('@/lib/types/domain').PedidoItem[];
    await updateOrderItems(id, itensDelivery, total, 'Entregar na portaria', originais);
    expect(await pg.findById('pedidos', id)).toMatchObject({
      valor_total: total.toFixed(2), subtotal: '40.00',
      taxa_entrega: frete.toFixed(2), desconto: desconto.toFixed(2),
      observacoes: expect.stringContaining('Entregar na portaria'),
    });
  });

  test('ao dobrar quantidade salva R$ 78, mantendo R$ 8 de frete e R$ 10 de desconto', async () => {
    const id = await criarDelivery(38, 8, 10);
    const itens = [{ ...itensDelivery[0], quantidade: 2, subtotal: 80 }];
    const originais = (await pg.findById('pedidos', id))?.itens as import('@/lib/types/domain').PedidoItem[];
    await expect(updateOrderItems(id, itens, 80, undefined, originais)).rejects.toThrow('previsto mudou');
    await updateOrderItems(id, itens, 78, undefined, originais);
    expect(await pg.findById('pedidos', id)).toMatchObject({
      valor_total: '78.00', subtotal: '80.00', taxa_entrega: '8.00', desconto: '10.00', itens,
    });
  });

  test('extra manual atualiza o subtotal sem duplicar nem apagar frete ou cupom', async () => {
    const id = await criarDelivery(38, 8, 10);
    expect(await addExtraValueToOrder(id, 'Extra', 5.17)).toMatchObject({ novoTotal: 43.17 });
    const salvo = await pg.findById('pedidos', id);
    expect(salvo).toMatchObject({ valor_total: '43.17', subtotal: '45.17', taxa_entrega: '8.00', desconto: '10.00' });
    const itens = salvo?.itens as import('@/lib/types/domain').PedidoItem[];
    await updateOrderItems(id, itens, 43.17, 'Entregar na portaria', itens);
    expect((await pg.findById('pedidos', id))?.valor_total).toBe('43.17');
  });

  test.each(['aguardando_pix', 'aprovado'])('não muda o valor do Pix %s ao editar ou lançar extra', async (estado) => {
    const id = await criarDelivery(48, 8, 0);
    await pg.query(
      "UPDATE pedidos SET origem = 'cardapio_publico', forma_pagamento = 'pix', payment_id = 'fake', status_pagamento = $1 WHERE id = $2",
      [estado, id],
    );
    const originais = (await pg.findById('pedidos', id))?.itens as import('@/lib/types/domain').PedidoItem[];
    await updateOrderItems(id, itensDelivery, 48, 'Apenas observação', originais);
    const aposNota = (await pg.findById('pedidos', id))?.itens as import('@/lib/types/domain').PedidoItem[];
    const novosItens = [{ ...itensDelivery[0], quantidade: 2, subtotal: 80 }];
    await expect(updateOrderItems(id, novosItens, 88, undefined, aposNota)).rejects.toThrow('pagamento online');
    await expect(addExtraValueToOrder(id, 'Extra', 5)).rejects.toThrow('pagamento online');
    expect(await pg.findById('pedidos', id)).toMatchObject({
      valor_total: '48.00', subtotal: '40.00', status_pagamento: estado,
      observacoes: expect.stringContaining('Apenas observação'),
    });
  });

  async function criarAgendado(opcoes: { method?: 'pix' | 'cartao'; status?: string; futuro?: boolean } = {}) {
    const { method = 'pix', status = 'pagamento_pendente', futuro = true } = opcoes;
    const { rows: [pedido] } = await pg.query<{ id: number }>(
      `INSERT INTO pedidos (empresa_id, tipo_entrega, status, valor_total, origem, forma_pagamento,
        status_pagamento, telefone_cliente, payment_id, data_agendamento)
       VALUES (1, 'retirada', $1, 30, 'cardapio_publico', $2, $3, '11900000000', 'fake',
          TIMEZONE('America/Sao_Paulo', NOW()) + ($4 * INTERVAL '1 hour'))
       RETURNING id`,
      [status, method, method === 'pix' ? 'aguardando_pix' : 'pendente', futuro ? 1 : -1],
    );
    return pedido.id;
  }

  async function criarPedidoExpedicao(tipo = 'delivery', status = 'preparando') {
    const { rows: [pedido] } = await pg.query<{ id: number }>(
      `INSERT INTO pedidos (empresa_id, tipo_entrega, status, telefone_cliente, valor_total, token_rastreio)
       VALUES (1, $1, $2, '11900000000', 20, $3) RETURNING id`, [tipo, status, randomUUID()],
    );
    return pedido.id;
  }

  test('delivery termina o preparo sem entrar em rota e só despacha uma vez', async () => {
    const id = await criarPedidoExpedicao();
    await expect(updateOrderStatus(id, 'entrega')).rejects.toThrow('Finalize o preparo');
    await updateOrderStatus(id, 'pronto');
    expect(await pg.findById('pedidos', id)).toMatchObject({ status: 'pronto', entregador_id: null });
    expect(sendOrderStatusMessage).toHaveBeenNthCalledWith(1, '11900000000', id, 'pronto', 1, 'delivery');
    await expect(updateOrderStatus(id, 'finalizado')).rejects.toThrow('O pedido mudou');
    expect(sendOrderStatusMessage).toHaveBeenCalledTimes(1);

    const { assignDriverToOrder } = jest.requireActual<typeof import('./drivers')>('./drivers');
    await pg.query("INSERT INTO entregadores (id, empresa_id, ativo, status, entregas_hoje, nome, telefone, veiculo) VALUES (9, 1, TRUE, 'disponivel', 0, 'Motoboy teste', NULL, 'Moto')");
    await assignDriverToOrder(id, 9);
    expect(await pg.findById('pedidos', id)).toMatchObject({ status: 'pronto', entregador_id: 9 });

    const results = await Promise.allSettled([updateOrderStatus(id, 'entrega'), updateOrderStatus(id, 'entrega')]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(await pg.findById('pedidos', id)).toMatchObject({ status: 'entrega', entregador_id: 9 });
    expect(sendOrderStatusMessage).toHaveBeenCalledTimes(2);
    expect(sendOrderStatusMessage).toHaveBeenNthCalledWith(2, '11900000000', id, 'entrega', 1, 'delivery');
    await updateOrderStatus(id, 'finalizado');
    expect(await pg.findById('pedidos', id)).toMatchObject({ status: 'finalizado' });
  });

  test('delivery sem entregador despacha uma vez, tem rastreio e conclui sem comissão', async () => {
    const id = await criarPedidoExpedicao('delivery', 'pronto');
    const outcomes = await Promise.allSettled([updateOrderStatus(id, 'entrega'), updateOrderStatus(id, 'entrega')]);
    expect(outcomes.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(await pg.findById('pedidos', id)).toMatchObject({ status: 'entrega', entregador_id: null });
    const { token_rastreio: token } = (await pg.findById('pedidos', id))!;
    const response = await trackOrder(new Request('http://localhost'), { params: Promise.resolve({ orderId: String(token) }) });
    expect(await response.json()).toMatchObject({ status: 'entrega', tem_entregador: false, entregador_nome: null });
    await updateOrderStatus(id, 'finalizado');
    expect(await pg.findById('pedidos', id)).toMatchObject({ status: 'finalizado', entregador_id: null });
    expect(await pg.raw('SELECT pedido_id FROM historico_entregas WHERE pedido_id = $1', [id])).toEqual([]);
    expect(await pg.raw('SELECT entregador_id FROM comissoes_entregadores')).toEqual([]);
    expect(jest.mocked(sendOrderStatusMessage).mock.calls.map(call => call[2])).toEqual(['entrega', 'finalizado']);
  });

  test('vínculo de despache precisa ser de um entregador ativo da loja', async () => {
    const id = await criarPedidoExpedicao('delivery', 'pronto');
    await pg.query("INSERT INTO entregadores (id, empresa_id, ativo, status) VALUES (8, 2, TRUE, 'disponivel'), (9, 1, FALSE, 'disponivel')");
    const { assignDriverToOrder } = jest.requireActual<typeof import('./drivers')>('./drivers');
    await expect(assignDriverToOrder(id, 8)).rejects.toThrow('Erro ao atribuir entregador');
    for (const driverId of [8, 9]) {
      await pg.query('UPDATE pedidos SET entregador_id = $2 WHERE id = $1', [id, driverId]);
      await expect(updateOrderStatus(id, 'entrega')).rejects.toThrow('O entregador vinculado não está disponível');
      expect(await pg.findById('pedidos', id)).toMatchObject({ status: 'pronto' });
    }
    expect(sendOrderStatusMessage).not.toHaveBeenCalled();
  });

  test('retirada pronta conclui no balcão e mesa pronta só fecha pela comanda', async () => {
    const pickup = await criarPedidoExpedicao('retirada');
    await updateOrderStatus(pickup, 'pronto');
    await expect(updateOrderStatus(pickup, 'entrega')).rejects.toThrow();
    await updateOrderStatus(pickup, 'finalizado');
    expect(await pg.findById('pedidos', pickup)).toMatchObject({ status: 'finalizado', entregador_id: null });
    await pg.query("UPDATE pedidos SET status = 'preparando' WHERE id = 1");
    await updateOrderStatus(1, 'pronto');
    await expect(updateOrderStatus(1, 'finalizado')).rejects.toThrow('fechamento da comanda');
    await conferir(25);
  });

  test('Pix pendente e ação pública não fazem despacho', async () => {
    const id = await criarPedidoExpedicao('delivery', 'pronto');
    await pg.query("UPDATE pedidos SET status_pagamento = 'aguardando_pix' WHERE id = $1", [id]);
    await expect(updateOrderStatus(id, 'entrega')).rejects.toThrow('Aguardando confirmação do Pix');
    await expect(updateOrderStatusPublic(id, 'entrega')).rejects.toThrow('Status não permitido');
    expect(await pg.findById('pedidos', id)).toMatchObject({ status: 'pronto' });
  });

  test('entregador não sai antes do preparo e rastreio só mostra entregador em rota', async () => {
    (cookies as jest.Mock).mockResolvedValueOnce({ get: () => ({ value: 'local-test' }) })
      .mockResolvedValueOnce({ get: () => ({ value: 'local-test' }) })
      .mockResolvedValueOnce({ get: () => ({ value: 'local-test' }) })
      .mockResolvedValueOnce({ get: () => ({ value: 'local-test' }) });
    const id = await criarPedidoExpedicao();
    await pg.query("INSERT INTO entregadores (id, empresa_id, ativo, status, entregas_hoje, nome, telefone, veiculo) VALUES (9, 1, TRUE, 'ocupado', 0, 'Motoboy teste', NULL, 'Moto')");
    await pg.query('UPDATE pedidos SET entregador_id = 9 WHERE id = $1', [id]);
    expect(await getDriverOrders(9)).toEqual([expect.objectContaining({ id, status: 'preparando' })]);
    expect(await updateOrderStatusByDriver(id, 'entrega')).toMatchObject({ success: false, error: expect.stringContaining('Finalize o preparo') });
    await updateOrderStatus(id, 'pronto');
    const { token_rastreio: token } = (await pg.findById('pedidos', id))!;
    const rastrear = async () => (await trackOrder(new Request('http://localhost'), { params: Promise.resolve({ orderId: String(token) }) })).json();
    expect(await rastrear()).toMatchObject({ status: 'pronto', tem_entregador: false, entregador_nome: null });
    expect(await updateOrderStatusByDriver(id, 'entrega')).toEqual({ success: true });
    expect(await rastrear()).toMatchObject({ status: 'entrega', tem_entregador: true, entregador_nome: 'Motoboy teste' });

    await pg.query("UPDATE pedidos SET status = 'saiu_entrega' WHERE id = $1", [id]);
    expect(await updateOrderStatusByDriver(id, 'finalizado')).toEqual({ success: true });
    expect(await pg.findById('pedidos', id)).toMatchObject({ status: 'finalizado' });
  });

  test('rastreio de retirada legada reconhece o balcão nos dois tipos de link sem expor detalhes no ID numérico', async () => {
    const token = randomUUID();
    const id = 91;
    await pg.query(`INSERT INTO pedidos (id, empresa_id, tipo_entrega, endereco_entrega, bairro_entrega, telefone_cliente,
                             status, token_rastreio, entregador_id)
      VALUES ($1, 1, NULL, '  Retirada no Balcão  ', 'Centro', '11900000910', 'saiu_entrega', $2, 9)`, [id, token]);
    const rastrear = async (orderId: string) =>
      (await trackOrder(new Request('http://localhost'), { params: Promise.resolve({ orderId }) })).json();

    const completo = await rastrear(token);
    expect(completo).toMatchObject({ id, status: 'saiu_entrega', tipo_entrega: 'retirada', tem_entregador: false });
    const limitado = await rastrear(String(id));
    expect(limitado).toEqual({ id, status: 'saiu_entrega', tipo_entrega: 'retirada', limitado: true, criado_em: null });

    // O rastreio não altera nem o status do pedido nem a classificação explícita de entrega.
    await pg.query("UPDATE pedidos SET tipo_entrega = 'entrega' WHERE id = $1", [id]);
    expect(await rastrear(token)).toMatchObject({ status: 'saiu_entrega', tipo_entrega: 'delivery' });
  });

  test('rastreio usa o horário local do agendamento só no link completo e não confunde Pix pendente', async () => {
    const token = randomUUID();
    const id = 92;
    await pg.query(`INSERT INTO pedidos (id, empresa_id, tipo_entrega, status, data_agendamento, token_rastreio, forma_pagamento)
      VALUES ($1, 1, 'retirada', 'agendado', TIMESTAMP '2026-12-07 00:15:00', $2, 'pix')`, [id, token]);
    const rastrear = async (orderId: string) =>
      (await trackOrder(new Request('http://localhost'), { params: Promise.resolve({ orderId }) })).json();

    expect(await rastrear(token)).toMatchObject({
      status: 'agendado', horario_agendado_local: '2026-12-07T00:15:00', limitado: false,
    });
    const limitado = await rastrear(String(id));
    expect(limitado).toMatchObject({ status: 'agendado', limitado: true });
    expect(limitado).not.toHaveProperty('horario_agendado_local');
    expect(limitado).not.toHaveProperty('data_agendamento');

    await pg.query("UPDATE pedidos SET status = 'pagamento_pendente' WHERE id = $1", [id]);
    const pendente = await rastrear(token);
    expect(pendente).toMatchObject({ status: 'pagamento_pendente' });
    expect(pendente).not.toHaveProperty('horario_agendado_local');
  });

  const avaliar = (dados: Record<string, unknown>) =>
    postRating({ json: async () => dados } as Request);
  const notaTeste = {
    pedido_id: 1, empresa_id: 1, telefone_cliente: 'anonimo', nota_comida: 5, nota_entrega: 4, comentario: 'QA',
  };

  test('avaliações simultâneas do mesmo pedido gravam só uma sem devolver a avaliação anterior', async () => {
    const results = await Promise.all(Array.from({ length: 5 }, (_, index) =>
      avaliar({ ...notaTeste, comentario: `QA ${index}` })));
    expect(results.map(response => response.status).sort()).toEqual([200, 409, 409, 409, 409]);
    const bodies = await Promise.all(results.map(response => response.json()));
    expect(bodies.filter(body => body.success)).toHaveLength(1);
    expect(bodies.filter(body => body.code === 'already_rated')).toEqual(
      Array.from({ length: 4 }, () => ({ code: 'already_rated', error: 'Este pedido já foi avaliado.' })),
    );
    const saved = bodies.find(body => body.success).data;
    expect(await pg.raw('SELECT id, comentario FROM avaliacoes')).toEqual([{ id: saved.id, comentario: saved.comentario }]);
  });

  test('reenvio não apaga nem sobrescreve as avaliações antigas e o pedido de outra empresa não aceita vínculo falso', async () => {
    await pg.query(`INSERT INTO avaliacoes (pedido_id, empresa_id, nota_comida, nota_entrega, comentario)
      VALUES (1, 1, 4, 4, 'primeira'), (1, 1, 5, 5, 'duplicata antiga')`);
    expect(await (await avaliar(notaTeste)).json()).toMatchObject({ code: 'already_rated' });
    expect(await (await avaliar({ ...notaTeste, empresa_id: 2 })).json()).toMatchObject({ code: 'invalid_order' });
    expect(await (await avaliar({ ...notaTeste, pedido_id: 2, empresa_id: 2 })).json()).toMatchObject({ success: true });
    expect(await pg.raw('SELECT comentario FROM avaliacoes WHERE pedido_id = 1 ORDER BY id'))
      .toEqual([{ comentario: 'primeira' }, { comentario: 'duplicata antiga' }]);
  });

  test('retirada não grava nota de entrega e médias contam só notas que existem', async () => {
    await pg.query(`INSERT INTO pedidos (id, empresa_id, tipo_entrega, status)
      VALUES (101, 1, 'retirada', 'finalizado'), (102, 1, 'delivery', 'finalizado'),
             (103, 1, 'retirada', 'finalizado')`);
    const options = (empresaId: number, pedidoId: number) => getRatingOptions(
      new Request(`http://localhost/api/ratings?empresa_id=${empresaId}&pedido_id=${pedidoId}`));
    expect(await (await options(1, 101)).json()).toEqual({ avaliar_entrega: false });
    expect(await (await options(1, 102)).json()).toEqual({ avaliar_entrega: true });
    expect((await options(2, 101)).status).toBe(404);

    const pickup = await avaliar({ ...notaTeste, pedido_id: 101, nota_entrega: undefined });
    expect(await pickup.json()).toMatchObject({ success: true, data: { nota_entrega: null } });
    const pickupWithGrade = await avaliar({ ...notaTeste, pedido_id: 103, nota_entrega: 1 });
    expect(await pickupWithGrade.json()).toMatchObject({ success: true, data: { nota_entrega: null } });
    expect(await getAverageRatings(1)).toMatchObject({ media_entrega: null, notas_entrega: {} });

    const missingDeliveryScore = await avaliar({ ...notaTeste, pedido_id: 102, nota_entrega: null });
    expect(missingDeliveryScore.status).toBe(400);
    expect(await missingDeliveryScore.json()).toMatchObject({ code: 'invalid_rating' });
    expect(await (await avaliar({ ...notaTeste, pedido_id: 102, nota_entrega: 4 })).json()).toMatchObject({ success: true });
    expect(await getAverageRatings(1)).toMatchObject({ media_entrega: '4.0', notas_entrega: { 4: 1 }, total_avaliacoes: 3 });
  });

  test('divulgação usa o slug da loja da sessão e continua correto depois de renomear a loja', async () => {
    await pg.query(`UPDATE empresas SET slug = 'menu-ovo', nome_fantasia = 'Fantasia QA' WHERE id = 1;
      UPDATE empresas SET slug = 'operador-qa', nome_fantasia = 'Outra loja' WHERE id = 2;`);
    const result = { url: 'https://cardapio.wzapflow.com.br/menu/menu-ovo', nome: 'Fantasia QA' };
    expect(await getMyPublicMenuLink()).toEqual(result);
    expect(await resolvePublicMenuCompany('menu-ovo')).toMatchObject({ id: 1 });
    await pg.query("UPDATE empresas SET nome_fantasia = 'Nome novo' WHERE id = 1");
    expect(await getMyPublicMenuLink()).toEqual({ ...result, nome: 'Nome novo' });
  });

  test('divulgação com slug ambíguo usa só alternativa que abre a loja certa', async () => {
    await pg.query(`UPDATE empresas SET slug = 'repetido', nome_fantasia = 'Loja Uno', instancia_evolution = 'zapflow_1' WHERE id = 1;
      UPDATE empresas SET slug = 'repetido', nome_fantasia = 'Loja 1' WHERE id = 2;`);
    expect(await resolvePublicMenuCompany('1')).toMatchObject({ id: 2 });
    expect(await getMyPublicMenuLink()).toEqual({ url: 'https://cardapio.wzapflow.com.br/menu/zapflow_1', nome: 'Loja Uno' });
    await pg.query('UPDATE empresas SET instancia_evolution = NULL WHERE id = 1');
    expect(await getMyPublicMenuLink()).toBeNull();
    await pg.query("UPDATE empresas SET slug = NULL, nome_fantasia = 'Loja Dois' WHERE id = 2");
    await pg.query('UPDATE empresas SET slug = NULL WHERE id = 1');
    expect(await getMyPublicMenuLink()).toMatchObject({ url: 'https://cardapio.wzapflow.com.br/menu/1' });
    jest.mocked(getMe).mockResolvedValueOnce(null);
    expect(await getMyPublicMenuLink()).toBeNull();
  });

  test('admin salva e confirma o novo endereço no banco, e o menu público resolve a empresa certa', async () => {
    await pg.query("UPDATE empresas SET slug = 'antigo', nome_fantasia = 'Loja QA' WHERE id = 1");
    expect(await updateEmpresa(1, { slug: ' Novo-Menu-7 ', logo: 'qa-logo' })).toMatchObject({ success: true });
    expect(await pg.raw('SELECT slug FROM empresas WHERE id = 1')).toEqual([{ slug: 'novo-menu-7' }]);
    expect(await pg.raw('SELECT logo FROM configuracoes_loja WHERE empresa_id = 1')).toEqual([{ logo: 'qa-logo' }]);
    expect(await resolvePublicMenuCompany('novo-menu-7')).toMatchObject({ id: 1 });
    expect(await getMyPublicMenuLink()).toMatchObject({ url: 'https://cardapio.wzapflow.com.br/menu/novo-menu-7' });
  });

  test('admin não remove endereços sem querer nem toma links já usados por outra loja', async () => {
    await pg.query(`UPDATE empresas SET slug = 'antigo' WHERE id = 1;
      UPDATE empresas SET slug = 'PÍZZA', nome_fantasia = 'Café Antigo', instancia_evolution = 'zapflow_2' WHERE id = 2;`);
    for (const slug of ['', '42', 'zapflow-2', 'https://example.invalid/menu', 'pízza', 'pizza', 'cafe-antigo']) {
      expect(await updateEmpresa(1, { slug })).toMatchObject({ success: false });
    }
    expect(await pg.raw('SELECT slug FROM empresas WHERE id = 1')).toEqual([{ slug: 'antigo' }]);
    expect(await updateEmpresa(9999, { slug: 'nao-existe' })).toMatchObject({ success: false });
    jest.mocked(requireAdminSession).mockRejectedValueOnce(new Error('Nao autorizado'));
    await expect(updateEmpresa(1, { slug: 'deve-falhar' })).rejects.toThrow('Nao autorizado');
    await pg.query('UPDATE empresas SET slug = NULL WHERE id = 1');
    expect(await updateEmpresa(1, { slug: '', nome_fantasia: 'Sem configuração' })).toMatchObject({ success: true });
    expect(await pg.raw('SELECT slug FROM empresas WHERE id = 1')).toEqual([{ slug: null }]);
  });

  test('duas edições simultâneas não gravam o mesmo endereço em lojas diferentes', async () => {
    const results = await Promise.all([
      updateEmpresa(1, { slug: 'endereco-exclusivo' }),
      updateEmpresa(2, { slug: 'ENDERECO-EXCLUSIVO' }),
    ]);
    expect(results.filter(result => result.success)).toHaveLength(1);
    expect(await pg.raw("SELECT id FROM empresas WHERE slug = 'endereco-exclusivo'")).toHaveLength(1);
  });

  test('endereços antigos continuam na mesma loja em várias trocas e não podem passar para outra loja', async () => {
    await pg.query("UPDATE empresas SET slug = 'menu-impresso', nome_fantasia = 'Loja QA' WHERE id = 1");
    expect(await updateEmpresa(1, { slug: 'menu-novo' })).toMatchObject({ success: true });
    expect(await updateEmpresa(1, { slug: 'menu-final' })).toMatchObject({ success: true });
    for (const key of ['Menu-Impresso', 'menu-novo', 'menu-final']) {
      expect(await resolvePublicMenuCompany(key)).toMatchObject({ id: 1, slug: 'menu-final' });
    }
    expect(await getMyPublicMenuLink()).toMatchObject({ url: 'https://cardapio.wzapflow.com.br/menu/menu-final' });
    expect(await updateEmpresa(2, { slug: 'menu-impresso' })).toMatchObject({ success: false });
    expect(await assignDemoMenuSlug(2, 'Menu Impresso')).toBe('menu-impresso-2');
    expect(await resolvePublicMenuCompany('menu-impresso')).toMatchObject({ id: 1 });
    expect(await resolvePublicMenuCompany('menu-impresso-2')).toMatchObject({ id: 2 });
    await pg.query(readFileSync('scripts/013_cardapio_enderecos_antigos.sql', 'utf8'));
    expect(await pg.raw('SELECT slug, empresa_id FROM public_menu_slug_aliases ORDER BY slug')).toEqual([
      { slug: 'menu-impresso', empresa_id: 1 }, { slug: 'menu-novo', empresa_id: 1 },
    ]);
  });

  test('o endereço legado com acento não toma o caminho sem acento de outra loja', async () => {
    await pg.query(`UPDATE empresas SET slug = 'Café-QA' WHERE id = 1;
      UPDATE empresas SET nome_fantasia = 'Cafe QA' WHERE id = 2;`);
    expect(await resolvePublicMenuCompany('caf%C3%A9-qa')).toMatchObject({ id: 1 });
    expect(await resolvePublicMenuCompany('cafe-qa')).toMatchObject({ id: 2 });
    expect(await updateEmpresa(1, { slug: 'novo-cafe-qa' })).toMatchObject({ success: true });
    expect(await resolvePublicMenuCompany('caf%C3%A9-qa')).toMatchObject({ id: 1, slug: 'novo-cafe-qa' });
    expect(await resolvePublicMenuCompany('cafe-qa')).toMatchObject({ id: 2 });
    expect(await updateEmpresa(2, { slug: 'cafe-qa' })).toMatchObject({ success: false });
  });

  test('sem SQL mantém o menu atual e recusa a troca que poderia perder o endereço antigo', async () => {
    await pg.query(`UPDATE empresas SET slug = 'link-atual' WHERE id = 1;
      ALTER TABLE public_menu_slug_aliases RENAME TO public_menu_slug_aliases_test_backup;`);
    try {
      expect(await resolvePublicMenuCompany('link-atual')).toMatchObject({ id: 1 });
      expect(await updateEmpresa(1, { slug: 'link-mudou' })).toMatchObject({
        success: false, error: expect.stringContaining('histórico de endereços'),
      });
      expect(await resolvePublicMenuCompany('link-atual')).toMatchObject({ id: 1 });
    } finally {
      await pg.query('ALTER TABLE public_menu_slug_aliases_test_backup RENAME TO public_menu_slug_aliases');
    }
  });

  test('as duas telas bloqueiam categoria com produtos ativos, indisponíveis ou vínculo legado', async () => {
    await pg.query(`INSERT INTO categorias VALUES (101, 1, 'Lanches'), (102, 1, 'Vazia'), (103, 2, 'Outra loja');
      INSERT INTO produtos (id, empresa_id, nome, categoria_id, categorias, disponivel)
       VALUES (31, 1, 'Produto com dois vínculos', 101, 101, true),
              (32, 1, 'Produto indisponível', 101, NULL, false),
              (33, 1, 'Produto legado', NULL, 101, false),
              (34, 2, 'Produto de outra loja', 103, NULL, true)`);
    const expected = { success: false, count: 3, message: expect.stringContaining('3 produtos vinculados') };
    expect(await deleteCategory(101)).toMatchObject(expected);
    expect(await deleteCompanyCategoryForAdmin(1, 101)).toMatchObject(expected);
    expect(await deleteCategory(103)).toMatchObject({ success: false, message: 'Categoria não encontrada nesta loja.' });
    expect(await deleteCompanyCategoryForAdmin(1, 103)).toMatchObject({ success: false, message: 'Categoria não encontrada nesta loja.' });
    expect(await pg.raw('SELECT id FROM produtos ORDER BY id')).toEqual([{ id: 31 }, { id: 32 }, { id: 33 }, { id: 34 }]);
    expect(await deleteCompanyCategoryForAdmin(1, 102)).toEqual({ success: true });
    expect(await pg.raw('SELECT id FROM categorias ORDER BY id')).toEqual([{ id: 101 }, { id: 103 }]);
  });

  test('a proteção do banco impede nova associação à categoria apagada ou de outra loja', async () => {
    await pg.query("INSERT INTO categorias VALUES (101, 1, 'Vazia'), (102, 2, 'Outra loja')");
    expect(await deleteCategory(101)).toEqual({ success: true });
    await expect(pg.query("INSERT INTO produtos (id, empresa_id, categoria_id) VALUES (44, 1, 101)"))
      .rejects.toMatchObject({ code: '23503' });
    await expect(pg.query("INSERT INTO produtos (id, empresa_id, categoria_id) VALUES (44, 1, 102)"))
      .rejects.toMatchObject({ code: '23503' });
  });

  test('entre remoção e criação concorrentes, o produto nunca fica órfão de categoria', async () => {
    await pg.query("INSERT INTO categorias VALUES (101, 1, 'Corrida QA')");
    const [deleted, inserted] = await Promise.allSettled([
      deleteCategory(101),
      pg.query("INSERT INTO produtos (id, empresa_id, categoria_id) VALUES (44, 1, 101)"),
    ]);
    const product = await pg.findById('produtos', 44);
    if (product) {
      expect(inserted.status).toBe('fulfilled');
      expect(deleted).toMatchObject({ status: 'fulfilled', value: { success: false } });
      expect(await pg.findById('categorias', 101)).toBeTruthy();
    } else {
      expect(inserted).toMatchObject({ status: 'rejected', reason: { code: '23503' } });
      expect(deleted).toMatchObject({ status: 'fulfilled', value: { success: true } });
      expect(await pg.findById('categorias', 101)).toBeNull();
    }
  });

  test('pedido da Expedição e cache recebem o nome fantasia apenas da própria loja', async () => {
    await pg.query(`UPDATE empresas SET nome_fantasia = CASE id WHEN 1 THEN ' Loja QA ' ELSE 'Outra loja' END`);
    await pg.query(`INSERT INTO pedidos (id, empresa_id, valor_total)
      VALUES (109, 1, 42), (110, 2, 42)`);
    const orders = await getOrders();
    const ownOrder = orders.find(order => order.id === 109)!;
    expect(ownOrder.empresa_nome).toBe('Loja QA');
    expect(toCachedExpeditionOrder(ownOrder).empresa_nome).toBe('Loja QA');
    expect(orders.find(order => order.id === 110)).toBeUndefined();

    await pg.query(`UPDATE empresas SET nome_fantasia = '  ' WHERE id = 1`);
    expect((await getOrders()).find(order => order.id === 109)?.empresa_nome).toBeNull();
  });

  test('cozinha recebe só preparo da própria loja, sem alterar o quadro do titular', async () => {
    await pg.query(`INSERT INTO pedidos
        (id, empresa_id, status, itens, cliente_nome, telefone_cliente, endereco_entrega, valor_total, observacoes)
      VALUES (109, 1, 'pendente', '[{"nome":"Hambúrguer","quantidade":2,"preco":30}]',
        'Nome Privado', '11987654321', 'Rua Privada 10', 60, 'Sem cebola; telefone 11987654321'),
        (110, 2, 'pendente', '[]', 'Outra loja', NULL, NULL, 0, NULL)`);
    const user = { empresaId: 1, role: 'cozinheiro' } as NonNullable<Awaited<ReturnType<typeof getMe>>>;
    const scope = getExpeditionCacheScope(user);
    jest.mocked(getMe).mockResolvedValueOnce(user);
    const [order, ...others] = (await getKitchenOrders(scope))!;
    expect(order).toMatchObject({ id: 109, notes: ['Sem cebola'], items: [{ name: 'Hambúrguer', quantity: 2 }] });
    expect(others.some(o => o.id === 110)).toBe(false);
    expect(JSON.stringify(order)).not.toMatch(/Nome Privado|11987654321|Rua Privada|valor_total|preco/);
    jest.mocked(getMe).mockResolvedValueOnce(user);
    await expect(getOrders(scope)).rejects.toThrow('Failed to fetch orders');
    jest.mocked(getMe).mockResolvedValueOnce(user);
    await expect(moveKitchenOrder(scope, 109, 'entrega' as never)).resolves.toMatchObject({ ok: false });
    jest.mocked(getMe).mockResolvedValueOnce(user);
    jest.mocked(requireRole).mockResolvedValueOnce(user).mockResolvedValueOnce(user);
    await expect(moveKitchenOrder(scope, 109, 'preparando')).resolves.toEqual({ ok: true });
    jest.mocked(getMe).mockResolvedValueOnce({ ...user, role: 'admin' });
    expect((await getOrders()).find(order => order.id === 109)).toMatchObject({ telefone_cliente: '11987654321' });
  });

  test('Expedição e cópia offline preservam o instante original do pedido', async () => {
    await pg.query(`INSERT INTO pedidos (id, empresa_id, valor_total, criado_em)
      VALUES (109, 1, 42, '2026-12-06 22:15:00-03'), (110, 1, 42, NULL)`);
    const orders = await getOrders();
    const original = orders.find(order => order.id === 109)!;
    const instant = original.criado_em instanceof Date ? original.criado_em : new Date(original.criado_em ?? NaN);
    expect(instant.toISOString()).toBe('2026-12-07T01:15:00.000Z');
    expect(toCachedExpeditionOrder(original).criado_em).toEqual(original.criado_em);
    expect(orders.find(order => order.id === 110)?.criado_em).toBeNull();
  });

  test('Expedição preserva o número de mesa no quadro e na cópia offline', async () => {
    await pg.query(`INSERT INTO pedidos (id, empresa_id, tipo_entrega, numero_mesa, valor_total)
      VALUES (109, 1, 'mesa', 7, 42), (110, 1, 'delivery', 9, 42), (111, 1, 'mesa', NULL, 42)`);
    const orders = await getOrders();
    const mesa = orders.find(order => order.id === 109)!;
    expect(mesa).toMatchObject({ tipo_entrega: 'mesa', numero_mesa: 7 });
    expect(toCachedExpeditionOrder(mesa)).toMatchObject({ tipo_entrega: 'mesa', numero_mesa: 7 });
    expect(orders.find(order => order.id === 110)?.numero_mesa).toBeNull();
    expect(orders.find(order => order.id === 111)?.numero_mesa).toBeNull();
  });

  test('Expedição e cache distinguem a origem salva do tipo de atendimento', async () => {
    await pg.query(`INSERT INTO pedidos (id, empresa_id, origem, canal, tipo_entrega)
      VALUES (109, 1, 'cardapio_publico', NULL, 'mesa'),
             (110, 1, NULL, 'Mesa', 'mesa'),
             (111, 1, NULL, 'Painel', 'retirada'),
             (112, 1, 'ifood', NULL, 'delivery'),
             (113, 1, NULL, NULL, 'mesa'),
             (114, 1, 'canal_desconhecido', 'Painel', 'retirada'),
             (115, 2, 'cardapio_publico', NULL, 'retirada')`);
    const orders = await getOrders();
    for (const [id, origin] of [[109, 'cardapio_publico'], [110, 'mesa'], [111, 'painel'],
      [112, 'ifood'], [113, null], [114, null]] as const) {
      const order = orders.find(order => order.id === id)!;
      expect(order.origem_expedicao).toBe(origin);
      const cached = toCachedExpeditionOrder(order);
      expect(cached.origem_expedicao).toBe(origin);
      expect(cached).not.toHaveProperty('origem');
    }
    expect(orders.some(order => order.id === 115)).toBe(false);
  });

  test('Expedição retorna os valores gravados e o troco, sem trazer pedidos de outra loja', async () => {
    await pg.query(`INSERT INTO pedidos (id, empresa_id, tipo_entrega, subtotal, taxa_entrega, desconto, valor_total, tipo_pagamento, troco_necessario, observacoes)
      VALUES (109, 1, 'delivery', 40, 8, 6, 42, 'dinheiro', 50, 'Sem cebola QA'),
             (110, 2, 'delivery', 90, 10, 0, 100, 'dinheiro', 120, 'Outra loja')`);
    const orders = await getOrders();
    expect(orders.find(order => order.id === 109)).toMatchObject({
      subtotal: '40.00', taxa_entrega: '8.00', desconto: '6.00', valor_total: '42.00',
      forma_pagamento: 'dinheiro', troco_necessario: '50.00', observacoes: 'Sem cebola QA',
    });
    expect(orders.find(order => order.id === 110)).toBeUndefined();
    const scope = getExpeditionCacheScope((await getMe())!);
    expect(await getOrders(scope)).toEqual(orders);
    jest.mocked(getMe).mockResolvedValueOnce({ empresaId: 2 } as Awaited<ReturnType<typeof getMe>>);
    await expect(getOrders(scope)).rejects.toThrow('Failed to fetch orders');

  });

  const asAcertosUser = (empresaId = 1, role = 'admin') => jest.mocked(getMe).mockResolvedValueOnce({
    empresaId, role,
  } as NonNullable<Awaited<ReturnType<typeof getMe>>>);

  async function settlementGet(periodo = 'semana', empresaId = 1) {
    asAcertosUser();
    return getSettlements(new Request(`http://localhost/api/acertos?periodo=${periodo}&empresaId=${empresaId}`));
  }

  async function settlementPatch(body: unknown) {
    asAcertosUser();
    return postSettlement({ json: async () => body } as Request);
  }

  test('acerto legado não torna novas entregas pagas: registra só a seleção ao valor histórico', async () => {
    await pg.query(`
        INSERT INTO entregadores (id, empresa_id, nome, comissao_por_entrega, ultimo_acerto_data, ultimo_acerto_valor)
        VALUES (31,1,'Entregador QA',99,CURRENT_TIMESTAMP - INTERVAL '3 days',10)
    `);
    await pg.query(`
        INSERT INTO pedidos (id, empresa_id, tipo_entrega, status, entregador_id)
        VALUES (121,1,'delivery','finalizado',31), (122,1,'delivery','finalizado',31),
               (123,1,'delivery','finalizado',31), (124,1,'delivery','finalizado',31);
        INSERT INTO historico_entregas (pedido_id, entregador_id, empresa_id, comissao, status, entregue_em)
        VALUES (121,31,1,5,'entregue',CURRENT_TIMESTAMP - INTERVAL '4 days'),
               (122,31,1,6.25,'entregue',CURRENT_TIMESTAMP - INTERVAL '2 days');
    `);
    const first = await (await settlementGet()).json();
    expect(first.drivers[0]).toMatchObject({
      quantidade_entregas: 2, quantidade_quitadas: 0, quantidade_revisao: 1,
      valor_total: 6.25, pago_valor: 0, pedidos_pendentes: [122], sem_historico: 2,
      pedidos_revisao: [{ pedido_id: 121, motivos: ['acerto_legado'] }],
      pedidos_sem_historico: [124, 123],
    });
    await pg.query(`INSERT INTO historico_entregas (pedido_id, entregador_id, empresa_id, comissao, status, entregue_em)
      VALUES (123,31,1,7.50,'entregue',CURRENT_TIMESTAMP - INTERVAL '1 day')`);
    const body = { entregador_id: 31, periodo: 'semana', pedido_ids: [122], valor_pago: 6.25, pago: true };
    expect((await settlementPatch({ ...body, valor_pago: 99 })).status).toBe(409);
    expect((await settlementPatch({ ...body, pedido_ids: [121] })).status).toBe(409);
    const calls = await Promise.all([settlementPatch(body), settlementPatch(body)]);
    expect(calls.map(result => result.status).sort()).toEqual([200, 409]);
    expect(await pg.raw('SELECT pedido_id, valor_comissao FROM acertos_entregas_itens')).toEqual([
      { pedido_id: 122, valor_comissao: '6.25' },
    ]);
    const final = await (await settlementGet()).json();
    expect(final.totais).toMatchObject({ entregas: 3, valor: 7.5, pago: 6.25, revisar: 1 });
    expect(final.drivers[0]).toMatchObject({
      quantidade_quitadas: 1, pedidos_pendentes: [123], sem_historico: 1, pedidos_sem_historico: [124],
      pedidos_revisao: [{ pedido_id: 121, motivos: ['acerto_legado'] }],
    });
    expect(await pg.raw('SELECT ultimo_acerto_valor FROM entregadores WHERE id = 31')).toEqual([{ ultimo_acerto_valor: '10.00' }]);
  });

  test.each([
    ['12:00', '13:00', 0],
    ['20:30', '21:30', 1],
  ] as const)('Acertos lista todos os motivos sem mudar o saldo (Brasília %s e %s)', async (earlier, later, legacyDayOffset) => {
    const day = shiftReportDate(reportDateKey(), -1);
    // A janela do relatório segue Brasília; a comissão legada usa a data UTC da entrega mais recente.
    await pg.query(`INSERT INTO entregadores (id, empresa_id, nome) VALUES (41,1,'Loja QA'), (42,2,'Outra loja');
      INSERT INTO pedidos (id, empresa_id, tipo_entrega, status, entregador_id)
        VALUES (141,1,'delivery','finalizado',41), (142,2,'delivery','finalizado',42);`);
    await pg.query(`INSERT INTO historico_entregas (pedido_id, entregador_id, empresa_id, comissao, status, entregue_em)
        VALUES (141,41,1,4,'entregue',$1::timestamptz AT TIME ZONE 'UTC'),
               (141,41,1,NULL,'entregue',$2::timestamptz AT TIME ZONE 'UTC')`,
      [`${day}T${earlier}:00-03:00`, `${day}T${later}:00-03:00`]);
    await pg.query(`INSERT INTO comissoes_entregadores (entregador_id, empresa_id, data, comissao_paga)
        VALUES (41,1,$1::date,true)`, [shiftReportDate(day, legacyDayOffset)]);
    const report = await (await settlementGet()).json();
    expect(report.totais).toEqual({ entregas: 1, valor: 0, pago: 0, revisar: 1 });
    expect(report.drivers).toHaveLength(1);
    expect(report.drivers[0]).toMatchObject({
      pedidos_revisao: [{ pedido_id: 141, motivos: ['comissao_ausente', 'registro_duplicado', 'comissao_diaria_legada'] }],
      pedidos_sem_historico: [],
    });
  });

  test('Acertos usa a data de Brasília da entrega e não aceita outra loja, perfil ou período', async () => {
    const today = reportDateKey();
    const yesterday = shiftReportDate(today, -1);
    await pg.query(`INSERT INTO entregadores (id, empresa_id, nome) VALUES (31,1,'Loja QA'), (32,2,'Outra');
      INSERT INTO pedidos (id, empresa_id, tipo_entrega, status, entregador_id)
        VALUES (121,1,'delivery','finalizado',31), (122,1,'delivery','finalizado',31), (123,2,'delivery','finalizado',32)`);
    await pg.query(`INSERT INTO historico_entregas (pedido_id, entregador_id, empresa_id, comissao, status, entregue_em)
        VALUES (121,31,1,5,'entregue',$1::timestamptz AT TIME ZONE 'UTC'),
               (122,31,1,6,'entregue',$2::timestamptz AT TIME ZONE 'UTC'),
               (123,32,2,999,'entregue',$1::timestamptz AT TIME ZONE 'UTC')`,
      [`${today}T00:00:00-03:00`, `${yesterday}T23:59:00-03:00`]);
    const report = await (await settlementGet('hoje')).json();
    expect(report.totais).toMatchObject({ entregas: 1, valor: 5 });
    expect(report.drivers).toHaveLength(1);
    expect(report.drivers[0].pedidos_pendentes).toEqual([121]);
    expect((await settlementGet('hoje', 2)).status).toBe(403);
    expect((await settlementGet('errado')).status).toBe(400);
    expect((await settlementPatch({ entregador_id: 32, periodo: 'hoje', pedido_ids: [123], valor_pago: 999, pago: true })).status).toBe(409);
    asAcertosUser(1, 'atendente');
    expect((await getSettlements(new Request('http://localhost/api/acertos'))).status).toBe(401);
  });

  const firstProduct = { nome: "Lanche D'água", categoria: 'Bebidas', preco: 12.5, descricao: 'Descrição QA' };

  test('tutorial reusa categoria da loja e edita somente o produto vinculado, inclusive após recarregar', async () => {
    await pg.query(`INSERT INTO categorias (id, empresa_id, nome) VALUES
      (61,1,'Bebidas'), (62,2,'Bebidas'), (63,1,'Novidades');
      INSERT INTO produtos (id, empresa_id, nome, preco, categoria_id, imagem)
      VALUES (71,1,'Produto anterior',30,61,'foto-qa')`);
    expect(await saveOnboardingFirstProduct({ ...firstProduct, categoria: 'bebidas', empresa_id: 2 }))
      .toMatchObject({ success: true, created: true });
    const [saved] = await pg.raw<{ produto_id: number }>('SELECT produto_id FROM onboarding_primeiros_produtos WHERE empresa_id = 1');
    expect(saved.produto_id).not.toBe(71);
    expect(await pg.findById('produtos', saved.produto_id)).toMatchObject({ empresa_id: 1, categoria_id: 61 });
    await pg.query('UPDATE produtos SET imagem = $2 WHERE id = $1', [saved.produto_id, 'foto-do-produto']);
    expect(await saveOnboardingFirstProduct({ ...firstProduct, categoria: 'Novidades', preco: 16.25 }))
      .toEqual({ success: true, id: saved.produto_id, created: false });
    expect(await saveOnboardingFirstProduct({ ...firstProduct, categoria: 'novidades', preco: 17.5 }))
      .toEqual({ success: true, id: saved.produto_id, created: false });
    expect(await pg.findById('produtos', saved.produto_id))
      .toMatchObject({ categoria_id: 63, categorias: 63, preco: '17.50', imagem: 'foto-do-produto' });
    expect(await pg.findById('produtos', 71)).toMatchObject({ preco: '30.00', imagem: 'foto-qa' });
    expect(await pg.raw('SELECT id FROM categorias ORDER BY id')).toEqual([{ id: 61 }, { id: 62 }, { id: 63 }]);
    asAcertosUser();
    expect(await getOnboardingFirstProduct()).toEqual({ ...firstProduct, categoria: 'Novidades', preco: '17,50' });
    asAcertosUser(2);
    expect(await getOnboardingFirstProduct()).toBeNull();
  });

  test('gravações simultâneas do tutorial não duplicam categoria ou produto', async () => {
    const attempts = await Promise.all([saveOnboardingFirstProduct(firstProduct), saveOnboardingFirstProduct(firstProduct)]);
    expect(attempts.filter(result => result.success && result.created)).toHaveLength(1);
    expect(attempts.every(result => result.success)).toBe(true);
    expect(await pg.raw('SELECT id FROM produtos')).toHaveLength(1);
    expect(await pg.raw('SELECT id FROM categorias')).toHaveLength(1);
  });

  test('falha ao inserir produto não deixa categoria duplicada na nova tentativa', async () => {
    await pg.query("ALTER TABLE produtos ADD CONSTRAINT produto_teste_fail CHECK (nome <> 'Falha QA')");
    try {
      expect(await saveOnboardingFirstProduct({ ...firstProduct, nome: 'Falha QA' })).toMatchObject({ success: false });
      expect(await pg.raw('SELECT id FROM categorias')).toEqual([]);
      expect(await pg.raw('SELECT produto_id FROM onboarding_primeiros_produtos')).toEqual([]);
      expect(await saveOnboardingFirstProduct(firstProduct)).toMatchObject({ success: true });
      expect(await pg.raw('SELECT id FROM categorias')).toHaveLength(1);
    } finally {
      await pg.query('ALTER TABLE produtos DROP CONSTRAINT produto_teste_fail');
    }
  });

  async function criarEntregadores() {
    await pg.query(`INSERT INTO entregadores (id, empresa_id, ativo, status, nome, telefone, email)
      VALUES (9, 1, TRUE, 'disponivel', 'Joana', '11900000009', 'joana@example.invalid'),
             (10, 1, TRUE, 'disponivel', 'Carlos', NULL, NULL),
             (11, 2, TRUE, 'ocupado', 'Outra loja', NULL, NULL)`);
  }

  async function disponibilidade(...ids: number[]) {
    return Promise.all(ids.map(async id => (await pg.findById('entregadores', id))?.status));
  }

  test('troca e remoção liberam só quem não tem mais pedido; reatribuir o mesmo não manda outro aviso', async () => {
    const { assignDriverToOrder } = jest.requireActual<typeof import('./drivers')>('./drivers');
    await criarEntregadores();
    const a = await criarPedidoExpedicao();
    const b = await criarPedidoExpedicao('delivery', 'pronto');
    await assignDriverToOrder(a, 9);
    await assignDriverToOrder(b, 9);
    await assignDriverToOrder(a, 9);
    await assignDriverToOrder(a, 10);
    expect(await disponibilidade(9, 10, 11)).toEqual(['ocupado', 'ocupado', 'ocupado']);
    await assignDriverToOrder(b, null);
    expect(await disponibilidade(9, 10)).toEqual(['disponivel', 'ocupado']);
    expect(await pg.findById('pedidos', b)).toMatchObject({ status: 'pronto', entregador_id: null });
    await assignDriverToOrder(a, null);
    expect(await disponibilidade(9, 10)).toEqual(['disponivel', 'disponivel']);
    expect(sendWhatsAppMessageWithInstance).toHaveBeenCalledTimes(2);
  });

  test('trocas cruzadas e remoção concorrente com nova atribuição preservam a carga real', async () => {
    const { assignDriverToOrder } = jest.requireActual<typeof import('./drivers')>('./drivers');
    await criarEntregadores();
    const a = await criarPedidoExpedicao();
    const b = await criarPedidoExpedicao();
    const c = await criarPedidoExpedicao('delivery', 'pronto');
    await assignDriverToOrder(a, 9);
    await assignDriverToOrder(b, 10);
    await Promise.all([assignDriverToOrder(a, 10), assignDriverToOrder(b, 9)]);
    expect(await disponibilidade(9, 10)).toEqual(['ocupado', 'ocupado']);
    await Promise.all([assignDriverToOrder(b, null), assignDriverToOrder(c, 9)]);
    expect(await disponibilidade(9, 10)).toEqual(['ocupado', 'ocupado']);
    expect(await pg.findById('pedidos', c)).toMatchObject({ status: 'pronto', entregador_id: 9 });
  });

  test('conclusão no painel libera o último pedido; cancelamento deixa offline intacto', async () => {
    const { assignDriverToOrder } = jest.requireActual<typeof import('./drivers')>('./drivers');
    await criarEntregadores();
    const a = await criarPedidoExpedicao('delivery', 'entrega');
    const b = await criarPedidoExpedicao('delivery', 'pronto');
    await assignDriverToOrder(a, 9);
    await assignDriverToOrder(b, 9);
    await updateOrderStatus(a, 'finalizado');
    expect(await disponibilidade(9)).toEqual(['ocupado']);
    await updateOrderStatus(b, 'cancelado', 'A pedido do cliente');
    expect(await disponibilidade(9)).toEqual(['disponivel']);
    expect(await pg.findById('pedidos', b)).toMatchObject({
      status: 'cancelado', entregador_id: 9, observacoes: expect.stringContaining('A pedido do cliente'),
    });
    const c = await criarPedidoExpedicao('delivery', 'pronto');
    await assignDriverToOrder(c, 9);
    await pg.query("UPDATE entregadores SET status = 'offline' WHERE id = 9");
    await updateOrderStatusPublic(c, 'cancelado');
    expect(await disponibilidade(9)).toEqual(['offline']);
  });

  test('login recompõe ocupação e confirmação pelo entregador só libera após a última rota', async () => {
    (cookies as jest.Mock).mockResolvedValueOnce({ set: jest.fn() })
      .mockResolvedValueOnce({ get: () => ({ value: 'local-test' }) })
      .mockResolvedValueOnce({ get: () => ({ value: 'local-test' }) });
    const { assignDriverToOrder } = jest.requireActual<typeof import('./drivers')>('./drivers');
    await criarEntregadores();
    const a = await criarPedidoExpedicao('delivery', 'saiu_entrega');
    const b = await criarPedidoExpedicao('delivery', 'entrega');
    await assignDriverToOrder(a, 9);
    await assignDriverToOrder(b, 9);
    await pg.query("UPDATE entregadores SET status = 'offline' WHERE id = 9");
    expect(await driverLogin('joana@example.invalid', '11900000009')).toMatchObject({ success: true });
    expect(await disponibilidade(9)).toEqual(['ocupado']);
    expect(await updateOrderStatusByDriver(a, 'finalizado')).toEqual({ success: true });
    expect(await disponibilidade(9)).toEqual(['ocupado']);
    expect(await updateOrderStatusByDriver(b, 'finalizado')).toEqual({ success: true });
    expect(await disponibilidade(9)).toEqual(['disponivel']);
    expect(await pg.findById('entregadores', 9)).toMatchObject({ entregas_hoje: 2 });
  });

  async function prepararBaixaEstoque() {
    await pg.query(`UPDATE empresas SET controle_estoque = TRUE, planos = 'elite' WHERE id = 1;
      INSERT INTO insumos VALUES (101, 1, 20), (102, 2, 30);
      INSERT INTO produto_insumos (produto_id, insumo_id, quantidade_usada) VALUES (42, 101, 2), (42, 102, 9);
      INSERT INTO produto_insumos (grupo_id, insumo_id, quantidade_necessaria) VALUES (7, 101, 0.5);
      INSERT INTO item_base_insumo VALUES (15, 101, 1, 1), (16, 101, 1, 3);
      INSERT INTO clientes VALUES (1, 1, '11900000000', NULL), (2, 2, '11900000000', NULL);
      INSERT INTO loyalty_config VALUES (1, 2, TRUE);
      INSERT INTO cupons (id, empresa_id, usos_atuais, limite_uso, ativo) VALUES (1, 1, 1, 3, TRUE);
      UPDATE entregadores SET comissao_por_entrega = 4 WHERE id = 9;`);
  }

  async function criarEmRota(driverId = 9, withOptions = false) {
    const id = await criarPedidoExpedicao('delivery', 'entrega');
    const item = { id: 42, quantidade: 2, ...(withOptions ? {
      isComposite: true, tipo_calculo: 'media',
      complements: [{ id: 15, grupo_id: 7 }, { id: 16, grupo_id: 7 }],
    } : {}) };
    await pg.query(`UPDATE pedidos SET entregador_id = $2, itens = $3, taxa_entrega = 8,
      cupom_id = 1, origem = 'cardapio_publico', endereco_entrega = 'Endereço teste' WHERE id = $1`,
      [id, driverId, JSON.stringify([item])]);
    return id;
  }

  test.each(['painel', 'entregador'] as const)('conclusão via %s dá baixa, registra comissão e avisa só uma vez', async path => {
    await criarEntregadores();
    await prepararBaixaEstoque();
    const id = await criarEmRota(9, true);
    if (path === 'painel') await updateOrderStatus(id, 'finalizado');
    else {
      (cookies as jest.Mock).mockResolvedValueOnce({ get: () => ({ value: 'local-test' }) });
      expect(await updateOrderStatusByDriver(id, 'finalizado')).toEqual({ success: true });
    }
    await expect(updateOrderStatus(id, 'finalizado')).rejects.toThrow('O pedido mudou');
    await expect(updateOrderStatus(id, 'preparando')).rejects.toThrow('O pedido mudou');
    await expect(updateOrderStatusPublic(id, 'pendente')).rejects.toThrow('O pedido mudou');
    expect(await pg.findById('pedidos', id)).toMatchObject({ status: 'finalizado' });
    expect(await pg.findById('insumos', 101)).toMatchObject({ quantidade_atual: '11.00' });
    expect(await pg.findById('insumos', 102)).toMatchObject({ quantidade_atual: '30.00' });
    expect(await pg.raw('SELECT * FROM historico_entregas')).toEqual([expect.objectContaining({
      pedido_id: id, entregador_id: 9, empresa_id: 1, comissao: '4.00', status: 'entregue',
    })]);
    expect(await pg.raw('SELECT * FROM comissoes_entregadores')).toEqual([expect.objectContaining({
      total_entregas: 1, valor_total_pedidos: '20.00', taxa_entrega_total: '8.00', comissao_total: '4.00',
    })]);
    expect(await pg.findById('entregadores', 9)).toMatchObject({ entregas_hoje: 1, entregas_total: 1 });
    expect(await pg.findById('cupons', 1)).toMatchObject({ usos_atuais: 1 });
    expect(await pg.raw('SELECT pontos_acumulados FROM loyalty_points')).toEqual([{ pontos_acumulados: 40 }]);
    expect((await pg.findById('clientes', 1))?.ultima_compra).toBeTruthy();
    expect((await pg.findById('clientes', 2))?.ultima_compra).toBeNull();
    expect(sendOrderStatusMessage).toHaveBeenCalledTimes(1);
    expect(sendOrderStatusMessage).toHaveBeenCalledWith('11900000000', id, 'finalizado', 1, 'delivery');
  });

  test('painel e entregador concorrendo pelo mesmo pedido só contabilizam um encerramento', async () => {
    await criarEntregadores();
    await prepararBaixaEstoque();
    const id = await criarEmRota();
    (cookies as jest.Mock).mockResolvedValueOnce({ get: () => ({ value: 'local-test' }) });
    await Promise.allSettled([updateOrderStatus(id, 'finalizado'), updateOrderStatusByDriver(id, 'finalizado')]);
    expect(await pg.findById('pedidos', id)).toMatchObject({ status: 'finalizado' });
    expect(await pg.findById('insumos', 101)).toMatchObject({ quantidade_atual: '16.00' });
    expect(await pg.raw('SELECT pedido_id FROM historico_entregas')).toEqual([{ pedido_id: id }]);
    expect(sendOrderStatusMessage).toHaveBeenCalledTimes(1);
  });

  test('pedidos diferentes concorrentes somam as duas baixas no mesmo insumo', async () => {
    await criarEntregadores();
    await prepararBaixaEstoque();
    const [first, second] = await Promise.all([criarEmRota(9), criarEmRota(10)]);
    await Promise.all([updateOrderStatus(first, 'finalizado'), updateOrderStatus(second, 'finalizado')]);
    expect(await pg.findById('insumos', 101)).toMatchObject({ quantidade_atual: '12.00' });
    expect(await pg.raw('SELECT pedido_id FROM historico_entregas')).toHaveLength(2);
    expect(await pg.raw('SELECT pontos_acumulados FROM loyalty_points')).toEqual([{ pontos_acumulados: 80 }]);
  });

  test('falha ao gravar histórico desfaz a baixa e permite concluir novamente', async () => {
    await criarEntregadores();
    await prepararBaixaEstoque();
    const id = await criarEmRota();
    await pg.query("UPDATE pedidos SET bairro_entrega = 'FALHA_LOCAL' WHERE id = $1", [id]);
    await expect(updateOrderStatus(id, 'finalizado')).rejects.toThrow();
    expect(await pg.findById('pedidos', id)).toMatchObject({ status: 'entrega' });
    expect(await pg.findById('insumos', 101)).toMatchObject({ quantidade_atual: '20.00' });
    expect(sendOrderStatusMessage).not.toHaveBeenCalled();
    await pg.query("UPDATE pedidos SET bairro_entrega = 'Bairro teste' WHERE id = $1", [id]);
    await updateOrderStatus(id, 'finalizado');
    expect(await pg.findById('insumos', 101)).toMatchObject({ quantidade_atual: '16.00' });
    expect(await pg.raw('SELECT pedido_id FROM historico_entregas')).toEqual([{ pedido_id: id }]);
  });

  const checkout = {
    empresaId: 1, clienteTelefone: '11900000000', clienteNome: 'QA',
    clienteEndereco: 'Rua de Teste, 10', clienteBairro: 'Centro', taxaEntrega: 0,
    formaPagamento: 'dinheiro' as const, desconto: 0, pontosGanhos: 0,
  };

  async function prepararCardapio() {
    await criarEntregadores();
    await prepararBaixaEstoque();
    await pg.query(`INSERT INTO produtos (id, empresa_id, nome, tipo, preco, items, minimo, maximo, completamentos_ids, tipo_calculo)
      VALUES (42, 1, 'Combo', 'simples', 20, NULL, NULL, NULL, NULL, NULL),
             (43, 1, 'Composto', 'composto', 20, '[{"id":15,"nome":"Um","preco":20},{"id":16,"nome":"Dois","preco":22}]', 1, 2, '[7]', 'media'),
             (44, 2, 'Outra loja', 'simples', 20, NULL, NULL, NULL, NULL, NULL);
      INSERT INTO grupos_complementos VALUES (7, 1, 'Adicionais', 'media', 2, 2);
      INSERT INTO complementos (id, empresa_id, nome, preco, grupo_id) VALUES
        (15, 1, 'Queijo', 3, 7), (17, 1, 'Molho', 4, 7), (18, 2, 'Outro', 3, 7);
      INSERT INTO produto_grupos_complementos VALUES (1, 1, 42, 7);
      INSERT INTO itens_base VALUES (15, 1), (16, 1);
      INSERT INTO produto_insumos (complemento_id, insumo_id, quantidade_necessaria) VALUES (15, 101, 2), (17, 101, 3);
    `);
  }

  test('painel, cardápio e integração reconhecem a mesma ficha antiga com ID e telefone preservados', async () => {
    await prepararCardapio();
    await pg.query(`
      DELETE FROM clientes;
      INSERT INTO clientes (id, empresa_id, telefone, nome, endereco, bairro_entrega) VALUES
        (71, 1, '+55 (11) 90000-0000', 'Nome real', 'Rua Antiga, 12', 'Centro'),
        (72, 2, '11900000000', 'Outra loja', 'Outra rua', 'Outro bairro')
    `);
    expect(await checkCustomerByPhone(1, '11900000000')).toMatchObject({ id: 71, nome: 'Nome real' });
    expect(await checkCustomerByPhone(2, '(11) 90000-0000')).toMatchObject({ id: 72 });

    await expect(upsertCustomer({ telefone: '55 11 90000-0000', nome: 'Nome atualizado' }))
      .resolves.toMatchObject({ success: true });
    expect(await saveCustomerByPhone(1, '11900000000', { nome: 'Nome do app externo' }))
      .toEqual({ id: 71, created: false });

    const ordered = await createPublicOrder({ ...pedidoComEstoque(), clienteNome: 'Cliente Cardápio' });
    expect(ordered).toMatchObject({ success: true });
    expect(await pg.raw('SELECT id FROM clientes ORDER BY id')).toEqual([{ id: 71 }, { id: 72 }]);
    expect(await pg.findById('clientes', 71)).toMatchObject({
      telefone: '+55 (11) 90000-0000', nome: 'Nome atualizado', endereco: 'Rua Antiga, 12',
    });
    expect((await getOrders()).find(order => order.telefone_cliente === '11900000000'))
      .toMatchObject({ nome_cliente: 'Nome atualizado', is_recorrente: true });
  });

  test('gravações concorrentes com formatos diferentes criam apenas uma ficha por loja', async () => {
    const [registered, imported] = await Promise.all([
      upsertCustomer({ telefone: '(11) 90000-0000', nome: 'Nome no painel' }),
      saveCustomerByPhone(1, '+55 11 90000-0000', { nome: 'Nome na integração' }),
    ]);
    expect(registered).toMatchObject({ success: true });
    expect(imported?.id).toBeTruthy();
    const otherStore = await saveCustomerByPhone(2, '11900000000', { nome: 'Outra empresa' });

    expect(await pg.raw('SELECT empresa_id, telefone FROM clientes ORDER BY empresa_id')).toEqual([
      { empresa_id: 1, telefone: '11900000000' }, { empresa_id: 2, telefone: '11900000000' },
    ]);
    expect(otherStore?.id).not.toBe(imported?.id);
  });

  test('histórico encontra as máscaras antigas mas não mistura DDD, outro país ou outra loja', async () => {
    await pg.query(`
      INSERT INTO clientes (id, empresa_id, telefone, nome) VALUES (71, 1, '(11) 90000-0000', 'Mesmo cliente');
      INSERT INTO pedidos (id, empresa_id, telefone_cliente, status, valor_total) VALUES
        (31, 1, '(11) 90000-0000', 'finalizado', 10),
        (32, 1, '+55 11 90000-0000', 'finalizado', 15),
        (33, 1, '11900000000', 'finalizado', 20),
        (34, 1, '21900000000', 'finalizado', 90),
        (35, 2, '11900000000', 'finalizado', 95),
        (36, 1, '+1 1900000000', 'finalizado', 99),
        (37, 1, 'telefone 11 90000-0000', 'finalizado', 99)
    `);
    const history = await getCustomerHistory('55 (11) 90000-0000');
    expect(history.map(order => order.id)).toEqual([33, 32, 31]);
    expect(await getCustomers()).toMatchObject([{ id: 71, qtd_pedidos: 3, valor_total_gasto: 45 }]);
    expect(await checkCustomerByPhone(1, '21900000000')).toBeNull();
    expect(await findCustomerByPhone(1, '+1 1900000000')).toBeNull();
    expect(await upsertCustomer({ telefone: '00000000000', nome: 'Sem telefone' })).toMatchObject({ success: false });
  });

  test('cadastro sem nome cria ficha, preserva nome já informado e ainda exige telefone válido', async () => {
    const telefone = '11900000400';
    expect(await upsertCustomer({ telefone, nome: '' })).toEqual({ success: true });
    expect(await pg.raw('SELECT nome, telefone FROM clientes WHERE empresa_id = 1'))
      .toEqual([{ telefone, nome: 'Cliente sem nome' }]);

    expect(await upsertCustomer({ telefone, nome: '  Ana QA  ' })).toEqual({ success: true });
    expect(await upsertCustomer({ telefone: '+55 (11) 90000-0400', nome: '   ', bairro_entrega: 'Centro' }))
      .toEqual({ success: true });
    expect(await upsertCustomer({ telefone })).toEqual({ success: true });
    expect(await pg.raw('SELECT nome, telefone, bairro_entrega FROM clientes WHERE empresa_id = 1'))
      .toEqual([{ telefone, nome: 'Ana QA', bairro_entrega: 'Centro' }]);

    expect(await upsertCustomer({ nome: '' })).toMatchObject({ success: false });
    expect(await upsertCustomer({ telefone: '00000000000' })).toMatchObject({ success: false });
    expect(await upsertCustomer({ telefone, nome: ' A ' })).toMatchObject({ success: false });
    expect(await pg.raw('SELECT telefone, nome FROM clientes WHERE empresa_id = 1'))
      .toEqual([{ telefone, nome: 'Ana QA' }]);
  });

  test('a ficha lê o modo salvo e alterna só pelo ID da loja, sem depender da máscara do telefone', async () => {
    await pg.query(`
      INSERT INTO clientes (id, empresa_id, telefone, nome) VALUES
        (71, 1, '+55 (11) 90000-0000', 'Cliente QA'),
        (72, 1, '11900000000', 'Duplicata antiga'),
        (73, 2, '11900000000', 'Outra loja'),
        (74, 1, '21900000000', 'Sem modo')
    `);
    expect((await getCustomers()).find(customer => customer.id === 71)).not.toHaveProperty('modo_robo');
    await pg.query('ALTER TABLE clientes ADD COLUMN modo_robo BOOLEAN');
    try {
      await pg.query('UPDATE clientes SET modo_robo = true WHERE id IN (72, 73)');
      expect(await toggleBotStatus(71, false)).toEqual({ success: true, botActive: false });
      expect(await getCustomers()).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: 71, modo_robo: false }),
        expect.objectContaining({ id: 72, modo_robo: true }),
        expect.objectContaining({ id: 74, modo_robo: null }),
      ]));
      expect(await toggleBotStatus(73, false)).toHaveProperty('error');
      expect(await toggleBotStatus(71, true)).toEqual({ success: true, botActive: true });
      expect((await getCustomers()).find(customer => customer.id === 71)?.modo_robo).toBe(true);
      expect(await pg.raw('SELECT modo_robo FROM clientes WHERE id = 73')).toEqual([{ modo_robo: true }]);
    } finally {
      await pg.query('ALTER TABLE clientes DROP COLUMN modo_robo');
    }
  });

  test('última compra usa a data de Brasília do último pedido concluído, sem depender do campo da ficha', async () => {
    await pg.query(`
      INSERT INTO clientes (id, empresa_id, telefone, nome, ultima_compra) VALUES
        (71, 1, '(11) 90000-0000', 'Cliente QA', '2099-01-01'),
        (72, 1, '21900000000', 'Cliente sem compras', '2099-01-01');
      INSERT INTO pedidos (id, empresa_id, telefone_cliente, status, criado_em) VALUES
        (31, 1, '11900000000', 'finalizado', '2026-12-01T18:00:00Z'),
        (32, 1, '+55 11 90000-0000', 'finalizado', '2026-12-04T02:59:00Z'),
        (33, 1, '11900000000', 'cancelado', '2026-12-04T12:00:00Z'),
        (34, 1, '11900000000', 'pagamento_pendente', '2026-12-05T12:00:00Z'),
        (35, 1, '21900000000', 'pendente', '2026-12-05T12:00:00Z'),
        (36, 2, '11900000000', 'finalizado', '2026-12-08T12:00:00Z');
      INSERT INTO pedidos (id, empresa_id, telefone_cliente, status, criado_em)
        SELECT 1000 + i, 1, '11999999999', 'finalizado', '2026-12-04T12:00:00Z' FROM generate_series(1, 1050) i;
    `);
    expect(await getCustomers()).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 71, ultima_compra: '2026-12-03' }),
      expect.objectContaining({ id: 72, ultima_compra: null }),
    ]));
    expect((await getCustomerHistory('11900000000')).find(order => order.id === 32))
      .toMatchObject({ data_pedido: '2026-12-03' });
  });

  test('última compra inclui pedido de integração ligado à ficha pelo ID, sem telefone no pedido', async () => {
    await pg.query('ALTER TABLE pedidos ADD COLUMN cliente_id INTEGER');
    try {
      await pg.query(`
        INSERT INTO clientes (id, empresa_id, telefone, nome) VALUES (71, 1, '11900000000', 'Cliente QA');
        INSERT INTO pedidos (id, empresa_id, cliente_id, telefone_cliente, status, criado_em) VALUES
          (31, 1, NULL, '11900000000', 'finalizado', '2026-12-01T18:00:00Z'),
          (32, 1, 71, NULL, 'finalizado', '2026-12-04T15:59:00Z'),
          (33, 1, 71, NULL, 'cancelado', '2026-12-05T12:00:00Z'),
          (34, 2, 71, NULL, 'finalizado', '2026-12-06T12:00:00Z');
      `);
      expect(await getCustomers()).toMatchObject([{ id: 71, ultima_compra: '2026-12-04' }]);
    } finally {
      await pg.query('ALTER TABLE pedidos DROP COLUMN cliente_id');
    }
  });

  test('quando já há fichas duplicadas antigas, reaproveita a mais recente sem apagar nenhuma', async () => {
    await pg.query(`
      INSERT INTO clientes (id, empresa_id, telefone, nome) VALUES
        (71, 1, '11900000000', 'Ficha antiga'), (72, 1, '+55 11 90000-0000', 'Ficha recente')
    `);
    expect(await saveCustomerByPhone(1, '(11) 90000-0000', { nome: 'Cadastro atualizado' }, true))
      .toEqual({ id: 72, created: false });
    expect(await pg.raw('SELECT id, nome FROM clientes ORDER BY id')).toEqual([
      { id: 71, nome: 'Ficha antiga' }, { id: 72, nome: 'Cadastro atualizado' },
    ]);
  });

  test('checkout público guarda ficha canônica, alerta no preparo e baixa no fim do delivery', async () => {
    await prepararCardapio();
    const created = await createPublicOrder({
      ...checkout, tipoEntrega: 'delivery', subtotal: 40, total: 40,
      itens: [{ id: 42, nome: 'Nome do navegador', preco: 20, quantidade: 2, isComposite: true,
        complementos: [{ grupoId: 7, grupoNome: 'Nome do navegador', items: [
          { id: 15, nome: 'Nome do navegador', preco: 0, fator_proporcao: 0.01 },
          { id: 17, nome: 'Nome do navegador', preco: 0, fator_proporcao: 50 },
        ] }] }],
    });
    expect(created).toMatchObject({ success: true, total: 40 });
    if (!created.success) throw new Error('Pedido teste não foi criado');
    const id = created.orderId;
    const saved = (await pg.findById('pedidos', id))!;
    expect(saved.itens).toEqual([expect.objectContaining({
      id: 42, produto: 'Combo (Queijo, Molho)', preco: 20, quantidade: 2, isComposite: false,
      complements: [
        expect.objectContaining({ id: 15, grupo_id: 7, receita_tipo: 'complemento', fator_proporcao: 0.5 }),
        expect.objectContaining({ id: 17, grupo_id: 7, receita_tipo: 'complemento', fator_proporcao: 0.5 }),
      ],
    })]);
    expect(sendOrderCreatedMessage).toHaveBeenCalledWith('11900000000', id, 40, null,
      [expect.objectContaining({ produto: 'Combo (Queijo, Molho)' })], 1);
    await pg.query('UPDATE insumos SET quantidade_atual = 9 WHERE id = 101');
    expect(await verificarEstoqueDoPedido(id)).toMatchObject({ hasEnough: false, shortages:
      [expect.objectContaining({ insumoId: 101, necessario: 10, disponivel: 9 })],
    });
    await expect(updateOrderStatus(id, 'preparando')).rejects.toThrow('sem estoque');
    expect(await pg.findById('pedidos', id)).toMatchObject({ status: 'pendente' });
    await pg.query('UPDATE insumos SET quantidade_atual = 20 WHERE id = 101');
    await updateOrderStatus(id, 'preparando');
    await updateOrderStatus(id, 'pronto');
    const { assignDriverToOrder } = jest.requireActual<typeof import('./drivers')>('./drivers');
    await assignDriverToOrder(id, 9);
    await updateOrderStatus(id, 'entrega');
    (cookies as jest.Mock).mockResolvedValueOnce({ get: () => ({ value: 'local-test' }) });
    expect(await updateOrderStatusByDriver(id, 'finalizado')).toEqual({ success: true });
    expect(await pg.findById('insumos', 101)).toMatchObject({ quantidade_atual: '10.00' });
    expect(await pg.findById('insumos', 102)).toMatchObject({ quantidade_atual: '30.00' });
  });

  test('preparo de pedidos antigos concorre pelo saldo e reserva só uma vez', async () => {
    await prepararCardapio();
    const item = [{ id: 42, produto: 'Combo', quantidade: 1 }];
    await pg.query(`
      UPDATE produto_insumos SET quantidade_usada = 12 WHERE produto_id = 42 AND insumo_id = 101;
      UPDATE insumos SET quantidade_atual = 20 WHERE id = 101;
    `);
    const { rows } = await pg.query<{ id: number }>(`
      INSERT INTO pedidos (empresa_id, status, tipo_entrega, itens)
      VALUES (1, 'pendente', 'retirada', $1::jsonb), (1, 'pendente', 'retirada', $1::jsonb) RETURNING id
    `, [JSON.stringify(item)]);
    const outcomes = await Promise.allSettled(rows.map(({ id }) => updateOrderStatus(id, 'preparando')));
    expect(outcomes.filter(outcome => outcome.status === 'fulfilled')).toHaveLength(1);
    const rejected = outcomes.find(outcome => outcome.status === 'rejected');
    expect(rejected).toMatchObject({ reason: expect.objectContaining({ message: expect.stringContaining('sem estoque') }) });
    const saved = await Promise.all(rows.map(({ id }) => pg.findById('pedidos', id)));
    expect(saved).toEqual(expect.arrayContaining([
      expect.objectContaining({ status: 'preparando', estoque_reservado: { 101: 12 } }),
      expect.objectContaining({ status: 'pendente', estoque_reservado: null }),
    ]));
  });

  test('composto distingue ID de sabor e ID de adicional mesmo quando os números coincidem', async () => {
    await prepararCardapio();
    const created = await createPublicOrder({
      ...checkout, tipoEntrega: 'retirada', subtotal: 25, total: 25,
      itens: [{ id: 43, nome: 'Composto', preco: 25, quantidade: 1, sabores: [15, 16],
        complementos: [{ grupoId: 7, grupoNome: 'Adicionais', items: [
          { id: 15, nome: 'Queijo', preco: 3, fator_proporcao: 0 },
        ] }] }],
    });
    if (!created.success) throw new Error('Pedido teste não foi criado');
    const id = created.orderId;
    expect((await pg.findById('pedidos', id))?.itens).toEqual([expect.objectContaining({
      id: 43, sabores_ids: [15, 16], produto: 'Composto (Um / Dois) (Queijo)',
      complements: [
        expect.objectContaining({ id: 15, receita_tipo: 'item_base', fator_proporcao: 0.5 }),
        expect.objectContaining({ id: 16, receita_tipo: 'item_base', fator_proporcao: 0.5 }),
        expect.objectContaining({ id: 15, receita_tipo: 'complemento', fator_proporcao: 1, grupo_id: 7 }),
      ],
    })]);
    await updateOrderStatus(id, 'preparando');
    await updateOrderStatus(id, 'pronto');
    await updateOrderStatus(id, 'finalizado');
    expect(await pg.findById('insumos', 101)).toMatchObject({ quantidade_atual: '15.50' });
  });

  test('checkout não vincula adicionais de outra loja nem repete um grupo', async () => {
    await prepararCardapio();
    const group = { grupoId: 7, grupoNome: 'Adicionais', items: [
      { id: 18, nome: 'Outro', preco: 3, fator_proporcao: 1 },
    ] };
    const input = { ...checkout, tipoEntrega: 'retirada' as const, subtotal: 20, total: 20 };
    const item = { id: 42, nome: 'Combo', preco: 20, quantidade: 1 };
    await expect(createPublicOrder({ ...input, itens: [{ ...item, complementos: [group] }] }))
      .rejects.toThrow('adicional selecionado não está mais disponível');
    const allowed = { ...group, items: [{ ...group.items[0], id: 15 }] };
    await expect(createPublicOrder({ ...input, itens: [{ ...item, complementos: [allowed, allowed] }] }))
      .rejects.toThrow('grupos de adicionais duplicados');
    expect(await pg.raw("SELECT id FROM pedidos WHERE origem = 'cardapio_publico'")).toEqual([]);
  });

  function pedidoComEstoque(formaPagamento: 'dinheiro' | 'pix' = 'dinheiro') {
    return {
      ...checkout, formaPagamento, tipoEntrega: 'retirada' as const, subtotal: 20, total: 20,
      itens: [{ id: 42, nome: 'Combo', preco: 20, quantidade: 1,
        complementos: [{ grupoId: 7, grupoNome: 'Adicionais', items: [
          { id: 15, nome: 'Queijo', preco: 3, fator_proporcao: 1 },
        ] }] }],
    };
  }

  test.each(['sta', 'pcr'])('plano %s preserva saldo antigo sem gastar nem gerar pontos', async plano => {
    await prepararCardapio();
    await pg.query("UPDATE empresas SET planos = $1 WHERE id = 1", [plano]);
    await pg.query(`
      INSERT INTO loyalty_points (empresa_id, cliente_telefone, pontos_acumulados)
        VALUES (1, '11900000000', 200), (2, '11900000000', 500);
    `);
    await expect(createPublicOrder({ ...pedidoComEstoque(), pontosUsados: 100 }))
      .resolves.toMatchObject({ success: false, reason: 'loyalty_unavailable' });
    expect(await pg.raw("SELECT id FROM pedidos WHERE origem = 'cardapio_publico'")).toEqual([]);

    const result = await createPublicOrder({ ...pedidoComEstoque(), pontosGanhos: 40 });
    if (!result.success) throw new Error('A loja pode fechar venda normalmente, sem pontos.');
    expect(await pg.findById('pedidos', result.orderId)).toMatchObject({ pontos_ganhos: 0 });
    await updateOrderStatus(result.orderId, 'preparando');
    await updateOrderStatus(result.orderId, 'pronto');
    await updateOrderStatus(result.orderId, 'finalizado');
    expect(await pg.findById('pedidos', result.orderId)).toMatchObject({ status: 'finalizado' });
    expect(await pg.raw('SELECT empresa_id, pontos_acumulados FROM loyalty_points ORDER BY empresa_id')).toEqual([
      { empresa_id: 1, pontos_acumulados: 200 },
      { empresa_id: 2, pontos_acumulados: 500 },
    ]);
  });

  test('checkout do Elite mantém o resgate do saldo com assinatura ativa', async () => {
    await prepararCardapio();
    await pg.query(`
      UPDATE empresas SET planos = 'sta' WHERE id = 1;
      INSERT INTO assinaturas (id, empresa_id, plano, status) VALUES (1, 1, 'eli', 'authorized');
      INSERT INTO loyalty_points (empresa_id, cliente_telefone, pontos_acumulados)
        VALUES (1, '11900000000', 200), (2, '11900000000', 500);
    `);
    await expect(createPublicOrder({ ...pedidoComEstoque(), pontosUsados: 100, desconto: 10, total: 10 }))
      .resolves.toMatchObject({ success: true, total: 10 });
    expect(await pg.raw('SELECT empresa_id, pontos_acumulados FROM loyalty_points ORDER BY empresa_id')).toEqual([
      { empresa_id: 1, pontos_acumulados: 100 },
      { empresa_id: 2, pontos_acumulados: 500 },
    ]);
  });

  test('cupom público do Start usa o catálogo, não grava na prévia e confirma o mesmo total', async () => {
    await prepararCardapio();
    await pg.query(`
      INSERT INTO assinaturas (id, empresa_id, plano, status) VALUES (1, 1, 'sta', 'authorized'), (2, 2, 'pcr', 'authorized');
      INSERT INTO cupons (id, empresa_id, ativo, codigo, tipo, valor, valor_minimo_pedido, data_inicio, data_fim, usos_atuais, limite_uso)
        VALUES (71, 1, TRUE, 'PROMO20', 'percentual', 20, 15, '2020-01-01', '2099-01-01', 0, 5),
               (72, 2, TRUE, 'OUTRALOJA', 'valor_fixo', 9, 0, NULL, NULL, 0, NULL)
    `);
    const input = { ...pedidoComEstoque(), chaveReenvio: randomUUID(), cupomCodigo: 'PROMO20' };
    const preview = await previewPublicCheckoutCoupon({ empresaId: 1, codigo: ' promo20 ', itens: input.itens });
    expect(preview).toEqual({ ok: true, cupom: { codigo: 'PROMO20', subtotal: 20, desconto: 4 } });
    expect(await pg.findById('cupons', 71)).toMatchObject({ usos_atuais: 0 });
    expect(await pg.raw("SELECT id FROM pedidos WHERE origem = 'cardapio_publico'")).toEqual([]);
    expect(await previewPublicCheckoutCoupon({ empresaId: 1, codigo: 'OUTRALOJA', itens: input.itens }))
      .toMatchObject({ ok: false, message: expect.stringContaining('indisponível nesta loja') });

    expect(await createPublicOrder({ ...input, desconto: 0, total: 20 }))
      .toMatchObject({ success: false, reason: 'quote_changed', quote: { subtotal: 20, desconto: 4, total: 16 } });
    expect(await pg.raw("SELECT id FROM pedidos WHERE origem = 'cardapio_publico'")).toEqual([]);
    const confirmed = await createPublicOrder({ ...input, desconto: 4, total: 16 });
    expect(confirmed).toMatchObject({ success: true, total: 16 });
    if (!confirmed.success) throw new Error('Pedido teste não criado');
    expect(await pg.findById('pedidos', confirmed.orderId)).toMatchObject({
      cupom_codigo: 'PROMO20', desconto: '4.00', valor_total: '16.00', cupom_checkout_estado: 'consumido',
    });
    expect(await pg.findById('cupons', 71)).toMatchObject({ usos_atuais: 1 });
  });

  test('Parceria usa a mesma regra de cupom e o checkout recusa um código vencido após a prévia', async () => {
    await prepararCardapio();
    await pg.query("INSERT INTO pagamentos_config VALUES (1, 1, 'token-ficticio-local')");
    await pg.query(`
      INSERT INTO assinaturas (id, empresa_id, plano, status) VALUES (1, 1, 'pcr', 'authorized');
      INSERT INTO cupons (id, empresa_id, ativo, codigo, tipo, valor, valor_minimo_pedido, usos_atuais, limite_uso)
        VALUES (71, 1, TRUE, 'FIXO', 'valor_fixo', 25, 0, 0, 3);
    `);
    const input = { ...pedidoComEstoque('pix'), cupomCodigo: 'FIXO', desconto: 19, total: 1 };
    const preview = { empresaId: 1, codigo: 'FIXO', itens: input.itens };
    expect(await previewPublicCheckoutCoupon(preview))
      .toEqual({ ok: true, cupom: { codigo: 'FIXO', subtotal: 20, desconto: 19 } });
    await pg.query("UPDATE cupons SET data_fim = '2020-01-01' WHERE id = 71");
    expect(await createPublicOrder(input)).toMatchObject({
      success: false, reason: 'coupon_unavailable', message: expect.stringContaining('expirou'),
    });
    expect(await pg.raw("SELECT id FROM pedidos WHERE origem = 'cardapio_publico'")).toEqual([]);
    await pg.query("UPDATE assinaturas SET plano = 'iniciante' WHERE id = 1");
    expect(await previewPublicCheckoutCoupon(preview)).toMatchObject({
      ok: false, message: expect.stringContaining('não está aceitando cupons'),
    });
  });

  test('edita cupom sem limite, preserva o dia civil e aceita 100% no dia de início e fim', async () => {
    const today = reportDateKey();
    await pg.query(`INSERT INTO cupons (id, empresa_id, codigo, tipo, valor, valor_minimo_pedido,
      ativo, usos_atuais, data_inicio) VALUES (72, 1, 'DIA100', 'percentual', 20, 0, TRUE, 0, $1)`, [today]);
    const coupon = (await getCoupons()).find(c => c.id === 72);
    expect(coupon).toMatchObject({ data_inicio: today, data_fim: null, limite_uso: null, valor: 20 });
    await expect(upsertCoupon({ ...coupon, valor: 100, data_fim: today })).resolves.toMatchObject({ success: true });
    await expect(validateCoupon('DIA100', 20)).resolves.toMatchObject({ valid: true, cupom: { desconto: 19 } });
    expect((await getCoupons()).find(c => c.id === 72)).toMatchObject({ valor: 100, data_inicio: today, data_fim: today });
  });

  async function prepararCupomPix(limite = 1) {
    await prepararCardapio();
    await pg.query(`
      UPDATE empresas SET controle_estoque = false WHERE id = 1;
      INSERT INTO assinaturas (id, empresa_id, plano, status) VALUES (1, 1, 'start', 'authorized');
      INSERT INTO pagamentos_config VALUES (1, 1, 'token-ficticio-local');
    `);
    await pg.query(`INSERT INTO cupons (id, empresa_id, ativo, codigo, tipo, valor, usos_atuais, limite_uso)
      VALUES (71, 1, TRUE, 'PIX20', 'percentual', 20, 0, $1)`, [limite]);
    return { ...pedidoComEstoque('pix'), cupomCodigo: 'PIX20', desconto: 4, total: 16, chaveReenvio: randomUUID() };
  }

  test('duas compras não reservam a mesma vaga; reenvio recupera a reserva original', async () => {
    const input = await prepararCupomPix();
    const other = { ...input, chaveReenvio: randomUUID() };
    const first = await Promise.all([createPublicOrder(input), createPublicOrder(other)]);
    const success = first.filter(result => result.success);
    expect(success).toHaveLength(1);
    expect(first.find(result => !result.success)).toMatchObject({ reason: 'coupon_unavailable' });
    expect(await pg.raw("SELECT cupom_checkout_estado FROM pedidos WHERE cupom_checkout_id = 71"))
      .toEqual([{ cupom_checkout_estado: 'reservado' }]);
    expect(await pg.findById('cupons', 71)).toMatchObject({ usos_atuais: 0, ativo: true });
    const winner = first[0].success ? input : other;
    expect(await createPublicOrder(winner)).toMatchObject({ success: true, recuperado: true });
    await expect(pg.query('DELETE FROM cupons WHERE id = 71')).rejects.toThrow('Desative em vez de excluir');
    expect(await previewPublicCheckoutCoupon({ empresaId: 1, codigo: 'PIX20', itens: input.itens }))
      .toMatchObject({ ok: false, message: expect.stringContaining('reservados') });
  });

  test('cancelamento de pedido com Pix comprovadamente não iniciado devolve a vaga', async () => {
    const input = await prepararCupomPix();
    const first = await createPublicOrder(input);
    if (!first.success) throw new Error('Pedido teste não foi criado');
    expect(await pg.findById('pedidos', first.orderId)).toMatchObject({ cupom_checkout_estado: 'reservado' });
    await cancelOrderFromExpedition(first.orderId, 'Cancelamento local antes do Pix');
    expect(await pg.findById('pedidos', first.orderId)).toMatchObject({ cupom_checkout_estado: 'liberado' });
    expect(await pg.findById('cupons', 71)).toMatchObject({ usos_atuais: 0, ativo: true });
    expect(await createPublicOrder({ ...input, chaveReenvio: randomUUID() })).toMatchObject({ success: true });
  });

  test('libera estoque, devolve os pontos exatos uma vez e permite um novo pedido', async () => {
    await prepararCardapio();
    await pg.query(`
      INSERT INTO assinaturas (id, empresa_id, plano, status) VALUES (1, 1, 'eli', 'authorized');
      INSERT INTO pagamentos_config VALUES (1, 1, 'token-ficticio-local');
      INSERT INTO loyalty_points (empresa_id, cliente_telefone, pontos_acumulados)
        VALUES (1, '11900000000', 200), (2, '11900000000', 500);
    `);
    const input = { ...pedidoComEstoque('pix'), pontosUsados: 100, desconto: 10, total: 10, chaveReenvio: randomUUID() };
    const first = await createPublicOrder(input);
    if (!first.success) throw new Error('Pedido teste não foi criado');
    const id = first.orderId;
    expect(await pg.findById('pedidos', id)).toMatchObject({
      pontos_checkout_resgatados: 100, status: 'pagamento_pendente', status_pagamento: PIX_NOT_SUBMITTED,
    });
    expect(await pg.raw('SELECT pontos_acumulados FROM loyalty_points ORDER BY empresa_id'))
      .toEqual([{ pontos_acumulados: 100 }, { pontos_acumulados: 500 }]);
    await releaseAbandonedCheckouts(1);
    expect(await pg.findById('pedidos', id)).toMatchObject({ status: 'pagamento_pendente' });
    await pg.query("UPDATE pedidos SET criado_em = now() - interval '31 minutes' WHERE id = $1", [id]);
    await Promise.all([releaseAbandonedCheckouts(1), releaseAbandonedCheckouts(1)]);
    await releaseAbandonedCheckouts(1);
    expect(await pg.findById('pedidos', id)).toMatchObject({ status: 'cancelado', status_pagamento: 'checkout_expirado' });
    expect(await pg.raw('SELECT pontos_acumulados FROM loyalty_points ORDER BY empresa_id'))
      .toEqual([{ pontos_acumulados: 200 }, { pontos_acumulados: 500 }]);
    const provider = jest.fn();
    const realFetch = global.fetch;
    global.fetch = provider;
    try {
      expect(await createPayment({ pedidoId: id, paymentMethodId: 'pix', checkoutKey: input.chaveReenvio }))
        .toMatchObject({ pix: { state: 'order_cancelled' } });
      expect(provider).not.toHaveBeenCalled();
    } finally { global.fetch = realFetch; }
    expect(await createPublicOrder({ ...input, chaveReenvio: randomUUID() })).toMatchObject({ success: true });
  });

  test('checkout Pix vencido devolve a última vaga do cupom sem consumir uso', async () => {
    const input = await prepararCupomPix();
    const first = await createPublicOrder(input);
    if (!first.success) throw new Error('Pedido teste não foi criado');
    await pg.query("UPDATE pedidos SET criado_em = now() - interval '31 minutes' WHERE id = $1", [first.orderId]);
    expect(await createPublicOrder({ ...input, chaveReenvio: randomUUID() })).toMatchObject({ success: true });
    expect(await pg.findById('pedidos', first.orderId)).toMatchObject({ cupom_checkout_estado: 'liberado' });
    expect(await pg.findById('cupons', 71)).toMatchObject({ usos_atuais: 0, ativo: true });
  });

  test('cartão comprovadamente não iniciado libera o cupom e não abre cobrança ao retornar', async () => {
    await prepararCupomPix();
    const key = randomUUID();
    await pg.query(`INSERT INTO pedidos (id, empresa_id, status, status_pagamento, forma_pagamento, origem,
         chave_reenvio, desconto, pontos_checkout_resgatados, criado_em)
         VALUES (810, 1, 'pagamento_pendente', 'cartao_nao_iniciado', 'cartao', 'cardapio_publico',
                  $1, 4, 0, now() - interval '31 minutes')`, [key]);
    await pg.query('UPDATE pedidos SET cupom_checkout_id = 71 WHERE id = 810');
    expect(await pg.findById('pedidos', 810)).toMatchObject({ cupom_checkout_estado: 'reservado' });
    const provider = jest.fn();
    const realFetch = global.fetch;
    global.fetch = provider;
    try {
      expect(await createPayment({ pedidoId: 810, paymentMethodId: 'master', checkoutKey: key, token: 'ficticio' }))
        .toMatchObject({ success: false, checkoutExpired: true });
      expect(provider).not.toHaveBeenCalled();
    } finally { global.fetch = realFetch; }
    expect(await pg.findById('pedidos', 810)).toMatchObject({
      status: 'cancelado', status_pagamento: 'checkout_expirado', cupom_checkout_estado: 'liberado',
    });
    expect(await pg.findById('cupons', 71)).toMatchObject({ usos_atuais: 0, ativo: true });
  });

  test('não libera checkout de outra loja, Pix em envio ou legado com desconto, nem cartão antigo sem ID', async () => {
    await pg.query(`INSERT INTO pedidos (id, empresa_id, status, status_pagamento, forma_pagamento, origem,
        payment_id, desconto, estoque_reservado, criado_em) VALUES
        (800, 1, 'pagamento_pendente', 'pix_envio_iniciado', 'pix', 'cardapio_publico', NULL, 0, '{"1":1}', now() - interval '31 minutes'),
        (801, 1, 'pagamento_pendente', 'aguardando_pix', 'pix', 'cardapio_publico', '101', 0, '{"1":1}', now() - interval '31 minutes'),
        (802, 1, 'pagamento_pendente', 'pix_nao_iniciado', 'pix', 'cardapio_publico', NULL, 5, '{"1":1}', now() - interval '31 minutes'),
        (803, 2, 'pagamento_pendente', 'pix_nao_iniciado', 'pix', 'cardapio_publico', NULL, 0, '{"1":1}', now() - interval '31 minutes'),
        (804, 1, 'pagamento_pendente', NULL, 'cartao', 'cardapio_publico', NULL, 0, '{"1":1}', now() - interval '31 minutes'),
        (805, 1, 'pagamento_pendente', 'pix_nao_iniciado', 'pix', 'cardapio_publico', NULL, 0, '{"1":1}', now() - interval '31 minutes')`);
    await releaseAbandonedCheckouts(1);
    expect(await pg.raw("SELECT id FROM pedidos WHERE id >= 800 AND status = 'cancelado'")).toEqual([{ id: 805 }]);
  });

  test.each(['pix', 'cartao'] as const)('%s: início do pagamento e limpeza não podem vencer juntos', async method => {
    const pay = async (id: number, chave_reenvio: string) => method === 'pix'
      ? markPixSubmission({ id, empresa_id: 1, chave_reenvio, valor_total: 20 })
      : markInitialCardSubmission({ id, empresa_id: 1 }, chave_reenvio);
    for (let n = 0; n < 8; n++) {
      const id = 950 + n;
      const key = randomUUID();
      const status = method === 'pix' ? PIX_NOT_SUBMITTED : 'cartao_nao_iniciado';
      await pg.query(`INSERT INTO pedidos (id, empresa_id, status, status_pagamento, forma_pagamento, origem,
         chave_reenvio, desconto, estoque_reservado, criado_em)
         VALUES ($1, 1, 'pagamento_pendente', $2, $3, 'cardapio_publico', $4, 0, '{"1":1}', now() - interval '31 minutes')`,
         [id, status, method, key]);
      const [, submitted] = await Promise.all([releaseAbandonedCheckouts(1), pay(id, key)]);
      await releaseAbandonedCheckouts(1);
      expect(await pg.findById('pedidos', id)).toMatchObject(
        submitted ? { status: 'pagamento_pendente', status_pagamento: method === 'pix' ? PIX_CREATION_PENDING : 'cartao_envio_iniciado' }
          : { status: 'cancelado', status_pagamento: 'checkout_expirado' });
    }
  });

  test('Pix pendente não devolve cupom; aprovação concorrente consome uma só vez', async () => {
    const input = await prepararCupomPix();
    const created = await createPublicOrder(input);
    if (!created.success) throw new Error('Pedido teste não foi criado');
    const id = created.orderId;
    await pg.query("UPDATE pedidos SET payment_id = '101', status_pagamento = 'aguardando_pix' WHERE id = $1", [id]);
    expect(await cancelOrderFromExpedition(id, 'Um Pix pendente não pode ser cancelado'))
      .toMatchObject({ ok: false, message: expect.stringContaining('encerramento') });
    // Outra cobrança (ou evento atrasado para outro ID) não afeta a vaga.
    await releaseVerifiedPixReservation({ id, empresa_id: 1 }, '102');
    expect(await pg.findById('pedidos', id)).toMatchObject({ cupom_checkout_estado: 'reservado' });

    expect((await Promise.all([confirmPublicOrderPayment(id, 1, '101'), confirmPublicOrderPayment(id, 1, '101')])).sort())
      .toEqual([false, true]);
    await releaseVerifiedPixReservation({ id, empresa_id: 1 }, '101');
    expect(await pg.findById('pedidos', id)).toMatchObject({ status_pagamento: 'aprovado', cupom_checkout_estado: 'consumido' });
    expect(await pg.findById('cupons', 71)).toMatchObject({ usos_atuais: 1 });
  });

  test('renova Pix com cupom e sem controle de estoque somente se ainda houver uma vaga', async () => {
    const input = await prepararCupomPix();
    const first = await createPublicOrder(input);
    if (!first.success) throw new Error('Pedido teste não foi criado');
    const id = first.orderId;
    await pg.query("UPDATE pedidos SET payment_id = '101', status_pagamento = 'aguardando_pix' WHERE id = $1", [id]);
    const old = {
      id: 101, status: 'cancelled', status_detail: 'expired', external_reference: String(id),
      transaction_amount: 16, payment_method_id: 'pix', currency_id: 'BRL',
    };
    const fakeFetch = global.fetch as jest.Mock;
    let terminal = false;
    fakeFetch.mockImplementation(async (_url, options) => {
      if (options.method === 'POST') {
        expect(await pg.findById('pedidos', id)).toMatchObject({
          cupom_checkout_estado: 'reservado', estoque_reservado: null, status_pagamento: PIX_RESERVATION_RENEWING,
        });
        return { ok: true, json: async () => ({
          ...old, id: 102, status: 'pending', status_detail: 'pending_waiting_transfer',
          point_of_interaction: { transaction_data: { qr_code: 'QR LOCAL' } },
        }) };
      }
      return { ok: true, json: async () => terminal ? old : {
        ...old, status: 'pending', status_detail: 'pending_waiting_transfer',
        date_of_expiration: '2020-01-01T00:00:00Z',
      } };
    });
    try {
      expect(await getCheckoutPixStatus(id, input.chaveReenvio)).toMatchObject({ state: 'awaiting_expiry' });
      expect(await pg.findById('pedidos', id)).toMatchObject({ cupom_checkout_estado: 'reservado' });
      terminal = true;
      await getCheckoutPixStatus(id, input.chaveReenvio);
      expect(await pg.findById('pedidos', id)).toMatchObject({ cupom_checkout_estado: 'liberado' });
      expect(await pg.findById('cupons', 71)).toMatchObject({ usos_atuais: 0 });
      const competitor = await createPublicOrder({ ...input, chaveReenvio: randomUUID() });
      if (!competitor.success) throw new Error('Segunda reserva teste não foi criada');

      const renew = () => createPayment({
        pedidoId: id, paymentMethodId: 'pix', checkoutKey: input.chaveReenvio, replacePixId: '101',
      });
      expect(await renew()).toMatchObject({ success: false, error: expect.stringContaining('cupom não está mais disponível') });
      expect(fakeFetch.mock.calls.filter(([, options]) => options.method === 'POST')).toHaveLength(0);

      await cancelOrderFromExpedition(competitor.orderId, 'Cancelamento local');
      expect(await renew()).toMatchObject({ success: true, pix: { state: 'waiting', attemptId: '102' } });
      // Um retorno terminal antigo não solta a reserva renovada.
      await releaseVerifiedPixReservation({ id, empresa_id: 1 }, '101');
      expect(await pg.findById('pedidos', id)).toMatchObject({ payment_id: '102', cupom_checkout_estado: 'reservado' });
      expect(await pg.findById('cupons', 71)).toMatchObject({ usos_atuais: 0 });
      expect(fakeFetch.mock.calls.filter(([, options]) => options.method === 'POST')).toHaveLength(1);
    } finally { fakeFetch.mockReset(); }
  });


  test('não desconta do contador de um Pix antigo cujo cupom já foi contabilizado', async () => {
    const input = await prepararCupomPix(3);
    const saved = await createPublicOrder({ ...input, cupomCodigo: undefined, desconto: 0, total: 20 });
    if (!saved.success) throw new Error('Pedido teste não foi criado');
    await pg.query("UPDATE cupons SET usos_atuais = 1 WHERE id = 71");
    await pg.query("UPDATE pedidos SET cupom_codigo = 'PIX20', payment_id = '101', status_pagamento = 'aguardando_pix' WHERE id = $1", [saved.orderId]);
    await releaseVerifiedPixReservation({ id: saved.orderId, empresa_id: 1 }, '101');
    expect(await pg.findById('pedidos', saved.orderId)).toMatchObject({
      status_pagamento: PIX_RESERVATION_RELEASED, cupom_checkout_estado: null,
    });
    expect(await pg.findById('cupons', 71)).toMatchObject({ usos_atuais: 1 });
  });

  test('checkout sem estoque não grava pedido nem notifica; estoque exato é aceito', async () => {
    await prepararCardapio();
    await pg.query("INSERT INTO pagamentos_config VALUES (1, 1, 'token-ficticio-local')");
    const input = { ...pedidoComEstoque('pix'), chaveReenvio: randomUUID() };
    await pg.query('UPDATE insumos SET quantidade_atual = 3.49 WHERE id = 101');
    expect(await createPublicOrder(input)).toMatchObject({ success: false, reason: 'stock_insufficient' });
    expect(await pg.raw("SELECT id FROM pedidos WHERE origem = 'cardapio_publico'")).toEqual([]);
    expect(notifyNewOrder).not.toHaveBeenCalled();
    expect(sendOrderCreatedMessage).not.toHaveBeenCalled();
    expect(sendOrderStatusMessage).not.toHaveBeenCalled();
    await pg.query('UPDATE insumos SET quantidade_atual = 3.50 WHERE id = 101');
    const saved = await createPublicOrder(input);
    expect(saved).toMatchObject({ success: true });
    await pg.query('UPDATE insumos SET quantidade_atual = 0 WHERE id = 101');
    // Reenvio é leitura do pedido já criado, não uma segunda compra.
    expect(await createPublicOrder(input)).toMatchObject({ success: true, recuperado: true });
  });

  test('checkout mantém a reserva quando o controle é desligado durante a gravação', async () => {
    await prepararCardapio();
    await pg.query(`
      CREATE OR REPLACE FUNCTION qa_pause_stock_checkout() RETURNS trigger AS $$
      BEGIN PERFORM pg_advisory_xact_lock(210840); RETURN NEW; END;
      $$ LANGUAGE plpgsql;
      CREATE TRIGGER qa_pause_stock_checkout BEFORE INSERT ON pedidos
      FOR EACH ROW EXECUTE FUNCTION qa_pause_stock_checkout();
    `);
    const blocker = await pg.getClient();
    let submission: ReturnType<typeof createPublicOrder> | undefined;
    try {
      await blocker.query('BEGIN');
      await blocker.query('SELECT pg_advisory_xact_lock(210840)');
      submission = createPublicOrder({ ...pedidoComEstoque(), chaveReenvio: randomUUID() });
      submission.catch(() => undefined);
      let waiting = false;
      for (let tries = 0; !waiting && tries < 75; tries++) {
        const { rows: [row] } = await pg.query<{ waiting: boolean }>(
          "SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE wait_event = 'advisory' AND query ILIKE '%INSERT INTO pedidos%') AS waiting",
        );
        waiting = row.waiting;
        if (!waiting) await new Promise(resolve => setTimeout(resolve, 20));
      }
      expect(waiting).toBe(true);
      await blocker.query('UPDATE empresas SET controle_estoque = FALSE WHERE id = 1');
      await blocker.query('COMMIT');
      const saved = await submission;
      if (!saved.success) throw new Error('O checkout de teste não foi aceito');
      expect(await pg.findById('pedidos', saved.orderId)).toMatchObject({ estoque_reservado: { '101': 3.5 } });
    } finally {
      await blocker.query('ROLLBACK');
      blocker.release();
      await submission?.catch(() => undefined);
      await pg.query('DROP TRIGGER qa_pause_stock_checkout ON pedidos');
    }
  });

  test('loja sem controle de estoque mantém checkout mesmo com insumos zerados', async () => {
    await prepararCardapio();
    await pg.query('UPDATE empresas SET controle_estoque = FALSE WHERE id = 1; UPDATE insumos SET quantidade_atual = 0 WHERE id = 101');
    expect(await createPublicOrder(pedidoComEstoque())).toMatchObject({ success: true });
  });

  test('não desativa a última forma de pagamento e permite desativar dinheiro quando há Pix configurado', async () => {
    await pg.query("INSERT INTO pagamentos_config VALUES (2, 2, 'token-de-outra-loja-qa')");
    const fakeFetch = global.fetch as jest.Mock;
    fakeFetch.mockClear();
    expect(await updateStorePaymentSettings(1, { aceita_dinheiro: false }))
      .toEqual({ success: false, error: MINIMUM_PAYMENT_OPTION });
    expect(await pg.findById('empresas', 1)).toMatchObject({ pagamento_integrado: true, aceita_dinheiro: true });
    await pg.query("INSERT INTO pagamentos_config VALUES (1, 1, 'token-da-loja-qa')");
    expect(await updateStorePaymentSettings(1, { aceita_dinheiro: false }))
      .toMatchObject({ success: true, pagamento_integrado: true, aceita_dinheiro: false });
    expect(await pg.findById('empresas', 2)).toMatchObject({ aceita_dinheiro: true });
    expect(fakeFetch).not.toHaveBeenCalled();
  });

  test('duas mudanças simultâneas não deixam o cardápio sem opções', async () => {
    await pg.query('UPDATE empresas SET pagamento_integrado = false WHERE id = 1');
    const results = await Promise.all([
      updateStorePaymentSettings(1, { aceita_dinheiro: false }),
      updateStorePaymentSettings(1, { pagamento_integrado: true }),
    ]);
    expect(results.filter(result => result.success)).toHaveLength(1);
    expect(results.filter(result => !result.success)).toEqual([{ success: false, error: MINIMUM_PAYMENT_OPTION }]);
    const company = await pg.findById('empresas', 1);
    expect(company?.aceita_dinheiro !== false || company?.pagamento_integrado === false).toBe(true);
    expect(await updateStorePaymentSettings(1, { pagamento_integrado: false, aceita_dinheiro: false }))
      .toMatchObject({ success: true, pagamento_integrado: false, aceita_dinheiro: false });
  });

  test('falha na leitura da conta mantém as opções e não finge que faltam credenciais', async () => {
    await pg.query('ALTER TABLE pagamentos_config RENAME TO pagamentos_config_backup_qa');
    try {
      expect(await updateStorePaymentSettings(1, { aceita_dinheiro: false })).toEqual({
        success: false, error: expect.stringContaining('Não foi possível confirmar'),
      });
      expect(await pg.findById('empresas', 1)).toMatchObject({ pagamento_integrado: true, aceita_dinheiro: true });
    } finally {
      await pg.query('ALTER TABLE pagamentos_config_backup_qa RENAME TO pagamentos_config');
    }
  });

  test('troca de conta exige pausa e preserva Pix emitido ou ainda conciliando; mesma conta pode renovar', async () => {
    const account = (userId: string, accessToken: string) => ({
      userId, accessToken, publicKey: null, refreshToken: null,
    });
    expect(await saveMercadoPagoAccount(1, account('100', 'conta-antiga-qa'))).toBe('saved');
    expect(await saveMercadoPagoAccount(1, account('200', 'conta-nova-qa'))).toBe('mp_pause_required');
    await pg.query(`
      UPDATE empresas SET pagamento_integrado = false WHERE id = 1;
      INSERT INTO pedidos (id, empresa_id, status, status_pagamento, payment_id)
        VALUES (301, 1, 'pagamento_pendente', 'aguardando_pix', '77'),
               (302, 1, 'pagamento_pendente', 'pix_envio_iniciado', NULL),
               (303, 2, 'pagamento_pendente', 'aguardando_pix', '88');
    `);
    expect(await saveMercadoPagoAccount(1, account('200', 'conta-nova-qa'))).toBe('mp_payments_pending');
    expect(await saveMercadoPagoAccount(1, account('100', 'mesma-conta-token-renovado-qa'))).toBe('saved');
    await pg.query("UPDATE pedidos SET status_pagamento = 'aprovado' WHERE id = 301");
    expect(await saveMercadoPagoAccount(1, account('200', 'conta-nova-qa'))).toBe('mp_payments_pending');
    expect(await pg.raw('SELECT mp_user_id, mp_access_token FROM pagamentos_config WHERE empresa_id = 1'))
      .toEqual([{ mp_user_id: '100', mp_access_token: 'mesma-conta-token-renovado-qa' }]);

    await pg.query("UPDATE pedidos SET status = 'cancelado', status_pagamento = 'pix_reserva_liberada' WHERE id = 302");
    expect(await saveMercadoPagoAccount(1, account('200', 'conta-nova-qa'))).toBe('saved');
    expect(await pg.raw('SELECT mp_user_id FROM pagamentos_config WHERE empresa_id = 1')).toEqual([{ mp_user_id: '200' }]);
    expect(await pg.findById('empresas', 1)).toMatchObject({ pagamento_integrado: false });
    // A primeira conexão de outra loja também não encobre uma cobrança antiga.
    expect(await saveMercadoPagoAccount(2, account('300', 'outra-conta-qa'))).toBe('mp_payments_pending');
    expect(await pg.raw('SELECT mp_user_id FROM pagamentos_config WHERE empresa_id = 2')).toEqual([]);
  });

  test('sem conta própria, não grava pedido online nem cria Pix ou cartão em nome da plataforma', async () => {
    await prepararCardapio();
    await pg.query("INSERT INTO pagamentos_config VALUES (2, 2, 'token-de-outra-loja-qa', 'chave-de-outra-loja-qa')");
    const fakeFetch = global.fetch as jest.Mock;
    fakeFetch.mockReset();
    const checkoutKey = randomUUID();
    const pix = { ...pedidoComEstoque('pix'), chaveReenvio: checkoutKey, pagamentoIntegrado: true };
    await expect(createPublicOrder(pix)).resolves.toMatchObject({ success: false, reason: 'payment_unavailable' });
    await expect(createPublicOrder({ ...pix, formaPagamento: 'cartao' })).resolves.toMatchObject({ success: false, reason: 'payment_unavailable' });
    await expect(getMPPublicKey(1)).resolves.toBe('');
    expect(await pg.raw("SELECT id FROM pedidos WHERE origem = 'cardapio_publico'")).toEqual([]);

    const unstartedKey = randomUUID();
    // Simula tentativas antigas, criadas antes de a guarda ser introduzida.
    await pg.query(`INSERT INTO pedidos (id, empresa_id, origem, valor_total, status, status_pagamento,
      forma_pagamento, chave_reenvio, payment_id) VALUES
      (301, 1, 'cardapio_publico', 20, 'pagamento_pendente', 'pix_nao_iniciado', 'pix', $2, NULL),
      (302, 1, 'cardapio_publico', 20, 'pagamento_pendente', NULL, 'cartao', NULL, NULL),
      (303, 1, 'cardapio_publico', 20, 'pagamento_pendente', 'aguardando_pix', 'pix', $1, '77');`,
      [checkoutKey, unstartedKey]);
    expect(await createPayment({ pedidoId: 301, paymentMethodId: 'pix', checkoutKey: unstartedKey })).toMatchObject({ success: false });
    expect(await createPayment({ pedidoId: 302, paymentMethodId: 'master', token: 'cartao-ficticio' })).toMatchObject({ success: false });
    expect(fakeFetch).not.toHaveBeenCalled();

    fakeFetch.mockResolvedValueOnce({ ok: true, json: async () => ({
      id: 77, external_reference: '303', status: 'pending', payment_method_id: 'pix', currency_id: 'BRL',
      transaction_amount: 20, point_of_interaction: { transaction_data: { qr_code: 'PIX-LEGADO-TESTE' } },
    }) });
    expect(await createPayment({ pedidoId: 303, paymentMethodId: 'pix', checkoutKey })).toMatchObject({
      success: true, pix: { state: 'waiting' }, qrCode: 'PIX-LEGADO-TESTE',
    });
    expect(fakeFetch.mock.calls.map(([, init]) => init.method ?? 'GET')).toEqual(['GET']);
  });

  test('pausar Mercado Pago bloqueia novas cobranças, mas preserva a conta e consulta o Pix emitido', async () => {
    await prepararCardapio();
    await pg.query(`INSERT INTO pagamentos_config VALUES
      (1, 1, 'token-ficticio-local'), (2, 2, 'outra-loja-ficticia');`);
    const firstKey = randomUUID();
    const secondKey = randomUUID();
    const oldOrder = await createPublicOrder({ ...pedidoComEstoque('pix'), chaveReenvio: firstKey });
    const newOrder = await createPublicOrder({ ...pedidoComEstoque('pix'), chaveReenvio: secondKey });
    if (!oldOrder.success || !newOrder.success) throw new Error('Pedidos de teste não criados');
    await pg.query("UPDATE pedidos SET payment_id = '101' WHERE id = $1", [oldOrder.orderId]);

    expect(await pauseMPPayments()).toEqual({ success: true });
    expect(await pg.raw('SELECT id, pagamento_integrado FROM empresas ORDER BY id')).toEqual([
      { id: 1, pagamento_integrado: false }, { id: 2, pagamento_integrado: true },
    ]);
    expect(await pg.raw('SELECT empresa_id, mp_access_token FROM pagamentos_config ORDER BY empresa_id')).toEqual([
      { empresa_id: 1, mp_access_token: 'token-ficticio-local' },
      { empresa_id: 2, mp_access_token: 'outra-loja-ficticia' },
    ]);

    const fakeFetch = global.fetch as jest.Mock;
    fakeFetch.mockReset();
    const pending = { id: 101, external_reference: String(oldOrder.orderId), status: 'pending',
      payment_method_id: 'pix', currency_id: 'BRL', transaction_amount: 20,
      point_of_interaction: { transaction_data: { qr_code: 'PIX-TESTE' } },
    };
    fakeFetch.mockResolvedValueOnce({ ok: true, json: async () => pending });
    const oldInput = { pedidoId: oldOrder.orderId, paymentMethodId: 'pix', checkoutKey: firstKey };
    expect(await createPayment(oldInput)).toMatchObject({ success: true, pix: { state: 'waiting' }, qrCode: 'PIX-TESTE' });
    fakeFetch.mockResolvedValueOnce({ ok: true, json: async () => ({ ...pending, status: 'cancelled', status_detail: 'expired' }) });
    expect(await createPayment({ ...oldInput, replacePixId: '101' })).toMatchObject({
      success: false, pix: { state: 'expired' }, error: expect.stringContaining('pausou'),
    });
    expect(await createPayment({ pedidoId: newOrder.orderId, paymentMethodId: 'pix', checkoutKey: secondKey })).toMatchObject({
      success: false, error: expect.stringContaining('pausou'),
    });
    expect(fakeFetch.mock.calls.map(([, init]) => init?.method ?? 'GET')).toEqual(['GET', 'GET']);
    expect(fakeFetch.mock.calls[0][1]).toMatchObject({ headers: { Authorization: 'Bearer token-ficticio-local' } });
    await expect(createPublicOrder({
      ...pedidoComEstoque('pix'), chaveReenvio: randomUUID(), pagamentoIntegrado: true,
    })).rejects.toThrow('mudou a forma de receber Pix');
    const manual = await createPublicOrder({
      ...pedidoComEstoque('pix'), chaveReenvio: randomUUID(), pagamentoIntegrado: false,
    });
    if (!manual.success) throw new Error('Pedido manual não criado');
    expect(await pg.findById('pedidos', manual.orderId)).not.toMatchObject({ status: 'pagamento_pendente' });
  });

  test('falta de insumos impede POST de Pix novo e renovação, sem esconder Pix ainda ativo', async () => {
    await prepararCardapio();
    await pg.query("INSERT INTO pagamentos_config VALUES (1, 1, 'token-ficticio-local')");
    const key = randomUUID();
    const created = await createPublicOrder({ ...pedidoComEstoque('pix'), chaveReenvio: key });
    if (!created.success) throw new Error('Pedido teste não criado');
    const input = { pedidoId: created.orderId, paymentMethodId: 'pix', checkoutKey: key };
    const external_reference = String(created.orderId);
    const fakePayment = { id: 101, external_reference, status: 'pending', payment_method_id: 'pix',
      currency_id: 'BRL', transaction_amount: 20,
      point_of_interaction: { transaction_data: { qr_code: 'PIX-TESTE' } },
    };
    const fakeFetch = global.fetch as jest.Mock;
    fakeFetch.mockResolvedValue({ ok: true, json: async () => fakePayment });
    await pg.query('UPDATE insumos SET quantidade_atual = 0 WHERE id = 101');
    expect(await createPayment(input)).toMatchObject({
      success: false, pix: { state: 'not_started' }, error: expect.stringContaining('sem estoque'),
    });
    expect(fakeFetch).not.toHaveBeenCalled();
    await pg.query("UPDATE pedidos SET payment_id = '101' WHERE id = $1", [created.orderId]);
    expect(await createPayment(input)).toMatchObject({ success: true, pix: { state: 'waiting' }, qrCode: 'PIX-TESTE' });
    fakeFetch.mockResolvedValue({ ok: true, json: async () => ({ ...fakePayment, status: 'cancelled', status_detail: 'expired' }) });
    expect(await createPayment({ ...input, replacePixId: '101' })).toMatchObject({
      success: false, pix: { state: 'expired', attemptId: '101' }, error: expect.stringContaining('sem estoque'),
    });
    expect(fakeFetch.mock.calls.map(([, options]) => options.method ?? 'GET')).toEqual(['GET', 'GET']);
    fakeFetch.mockReset();
  });

  test('dois checkouts da última unidade têm exatamente uma reserva; cancelar libera o saldo', async () => {
    await prepararCardapio();
    await pg.query("INSERT INTO pagamentos_config VALUES (1, 1, 'token-ficticio-local')");
    await pg.query('UPDATE insumos SET quantidade_atual = 3.50 WHERE id = 101');
    const first = { ...pedidoComEstoque('pix'), chaveReenvio: randomUUID() };
    const second = { ...pedidoComEstoque(), chaveReenvio: randomUUID() };
    const [a, b] = await Promise.all([createPublicOrder(first), createPublicOrder(second)]);
    expect([a, b].filter(order => order.success)).toHaveLength(1);
    expect([a, b].filter(order => !order.success)).toEqual([expect.objectContaining({ reason: 'stock_insufficient' })]);
    const [winner] = [a, b].filter(order => order.success);
    if (!winner?.success) throw new Error('Faltou o pedido vencedor');
    expect(await pg.raw("SELECT id, estoque_reservado FROM pedidos WHERE origem = 'cardapio_publico'"))
      .toEqual([{ id: winner.orderId, estoque_reservado: { '101': 3.5 } }]);
    expect(await pg.findById('insumos', 101)).toMatchObject({ quantidade_atual: '3.50' });
    expect(await createPublicOrder(a.success ? first : second)).toMatchObject({ success: true, recuperado: true });
    await updateOrderStatus(winner.orderId, 'cancelado', 'Teste local');
    expect(await createPublicOrder(a.success ? second : first)).toMatchObject({ success: true });
  });

  test('finalização consome a reserva original uma vez, mesmo se a receita mudar depois do pedido', async () => {
    await prepararCardapio();
    await pg.query('UPDATE insumos SET quantidade_atual = 7 WHERE id = 101');
    const a = await createPublicOrder(pedidoComEstoque());
    const b = await createPublicOrder(pedidoComEstoque());
    if (!a.success || !b.success) throw new Error('Reservas teste não criadas');
    await pg.query('UPDATE produto_insumos SET quantidade_usada = 10 WHERE produto_id = 42 AND insumo_id = 101');
    const finish = async (id: number) => {
      await updateOrderStatus(id, 'preparando');
      await updateOrderStatus(id, 'pronto');
      await updateOrderStatus(id, 'finalizado');
    };
    await Promise.all([finish(a.orderId), finish(b.orderId)]);
    expect(await pg.findById('insumos', 101)).toMatchObject({ quantidade_atual: '0.00' });
    await expect(updateOrderStatus(a.orderId, 'finalizado')).rejects.toThrow('O pedido mudou');
    expect(await pg.findById('insumos', 101)).toMatchObject({ quantidade_atual: '0.00' });
  });

  test('ajuste de quantidade respeita outra reserva e mantém o pedido intacto quando falta saldo', async () => {
    await prepararCardapio();
    await pg.query('UPDATE insumos SET quantidade_atual = 7 WHERE id = 101');
    const first = await createPublicOrder(pedidoComEstoque());
    const second = await createPublicOrder(pedidoComEstoque());
    if (!first.success || !second.success) throw new Error('Reservas teste não criadas');
    const before = (await pg.findById('pedidos', first.orderId))!;
    const items = (before.itens as import('@/lib/types/domain').PedidoItem[]).map(item => ({ ...item, quantidade: 2, subtotal: 40 }));
    await expect(updateOrderItems(first.orderId, items, 40)).rejects.toThrow('sem estoque');
    expect(await pg.findById('pedidos', first.orderId)).toMatchObject({
      itens: before.itens, estoque_reservado: { '101': 3.5 }, valor_total: '20.00',
    });
    await updateOrderStatus(second.orderId, 'cancelado');
    await updateOrderItems(first.orderId, items, 40);
    expect(await pg.findById('pedidos', first.orderId)).toMatchObject({
      estoque_reservado: { '101': 7 }, valor_total: '40.00',
    });
  });

  test('Pix do próprio pedido usa a última reserva sem disputar com ele mesmo', async () => {
    await prepararCardapio();
    await pg.query(`UPDATE insumos SET quantidade_atual = 3.50 WHERE id = 101;
      INSERT INTO pagamentos_config VALUES (1, 1, 'token-ficticio-local')`);
    const key = randomUUID();
    const saved = await createPublicOrder({ ...pedidoComEstoque('pix'), chaveReenvio: key });
    if (!saved.success) throw new Error('Pedido teste não criado');
    const fakeFetch = global.fetch as jest.Mock;
    fakeFetch.mockResolvedValue({ ok: true, json: async () => ({
      id: 711, external_reference: String(saved.orderId), currency_id: 'BRL',
      transaction_amount: 20, status: 'pending', payment_method_id: 'pix',
      point_of_interaction: { transaction_data: { qr_code: 'QR DE TESTE' } },
    }) });
    try {
      expect(await createPayment({ pedidoId: saved.orderId, paymentMethodId: 'pix', checkoutKey: key }))
        .toMatchObject({ success: true, qrCode: 'QR DE TESTE' });
      expect(await createPublicOrder(pedidoComEstoque()))
        .toMatchObject({ success: false, reason: 'stock_insufficient' });
    } finally { fakeFetch.mockReset(); }
  });

  async function pixComUltimaReserva(sequence?: number) {
    await prepararCardapio();
    await pg.query(`UPDATE insumos SET quantidade_atual = 3.50 WHERE id = 101;
      INSERT INTO pagamentos_config VALUES (1, 1, 'token-ficticio-local')`);
    const checkoutKey = randomUUID();
    if (sequence) await pg.query("SELECT setval(pg_get_serial_sequence('pedidos', 'id'), $1)", [sequence]);
    const saved = await createPublicOrder({ ...pedidoComEstoque('pix'), chaveReenvio: checkoutKey });
    if (!saved.success) throw new Error('Pedido teste não criado');
    await pg.query("UPDATE pedidos SET payment_id = '101', status_pagamento = 'aguardando_pix' WHERE id = $1", [saved.orderId]);
    const payment = {
      id: 101, external_reference: String(saved.orderId), currency_id: 'BRL',
      transaction_amount: 20, status: 'cancelled', status_detail: 'expired', payment_method_id: 'pix',
    };
    return { id: saved.orderId, checkoutKey, payment };
  }

  test('consulta do painel exige perfil e empresa do pedido e não consulta Pix local', async () => {
    const { id } = await pixComUltimaReserva(2100);
    const fakeFetch = global.fetch as jest.Mock;
    const session = jest.requireMock('@/lib/session-server');
    session.requireRole.mockRejectedValueOnce(new Error('Sem sessão'));
    expect(await checkExpeditionPix(id)).toEqual({ state: 'unavailable' });
    expect(session.requireRole).toHaveBeenCalledWith(['admin', 'gerente', 'atendente']);
    session.requireRole.mockResolvedValueOnce({ empresaId: 2 });
    expect(await checkExpeditionPix(id)).toEqual({ state: 'unavailable' });
    expect(await checkExpeditionPix(-1)).toEqual({ state: 'unavailable' });
    const local = await criarPedidoExpedicao('retirada', 'pendente');
    await pg.query("UPDATE pedidos SET origem = 'cardapio_publico', forma_pagamento = 'pix' WHERE id = $1", [local]);
    expect(await checkExpeditionPix(local)).toEqual({ state: 'unavailable' });
    expect(fakeFetch).not.toHaveBeenCalled();
  });

  test('consulta confirma um Pix agendado sem adiantar o preparo, sem expor QR ou chave', async () => {
    const { id, payment } = await pixComUltimaReserva(2200);
    const fakeFetch = global.fetch as jest.Mock;
    try {
      await pg.query("UPDATE pedidos SET data_agendamento = TIMEZONE('America/Sao_Paulo', NOW()) + INTERVAL '1 hour' WHERE id = $1", [id]);
      fakeFetch.mockResolvedValue({ ok: true, json: async () => ({
        ...payment, status: 'approved', point_of_interaction: { transaction_data: { qr_code: 'QR LOCAL' } },
      }) });
      expect(await checkExpeditionPix(id)).toEqual({ state: 'approved' });
      expect(await pg.findById('pedidos', id)).toMatchObject({ status: 'agendado', status_pagamento: 'aprovado' });
      expect((await getOrders()).find(o => o.id === id)).toMatchObject({ agendamento_liberado: false });
      expect(await checkExpeditionPix(id)).toEqual({ state: 'approved' });
      expect(fakeFetch.mock.calls.map(([, options]) => options.method ?? 'GET')).toEqual(['GET']);
    } finally { fakeFetch.mockReset(); }
  });

  test.each([
    [2300, { status: 'pending', date_of_expiration: '2025-01-01T00:00:00-03:00' }, 'awaiting_expiry', false],
    [2400, { transaction_amount: 21 }, 'verifying', false],
    [2500, {}, 'closed', true],
  ] as const)('consulta %s não confunde divergência ou horário vencido com cobrança encerrada', async (sequence, override, state, canCancel) => {
    const { id, payment } = await pixComUltimaReserva(sequence);
    const fakeFetch = global.fetch as jest.Mock;
    try {
      fakeFetch.mockResolvedValue({ ok: true, json: async () => ({ ...payment, ...override }) });
      expect(await checkExpeditionPix(id)).toEqual({ state });
      expect(await checkExpeditionPix(id)).toEqual({ state: canCancel ? 'closed' : 'cooldown' });
      expect(fakeFetch.mock.calls.map(([, options]) => options.method ?? 'GET')).toEqual(['GET']);
      expect(await cancelOrderFromExpedition(id, 'Cliente solicitou')).toMatchObject({ ok: canCancel });
    } finally { fakeFetch.mockReset(); }
  });

  test('consulta recupera o Pix enviado sem resposta apenas por GET, sem devolver o QR', async () => {
    const { id, payment } = await pixComUltimaReserva(2600);
    await pg.query('UPDATE pedidos SET payment_id = NULL, status_pagamento = $2 WHERE id = $1', [id, PIX_CREATION_PENDING]);
    const order = (await pg.findById<Parameters<typeof checkoutPixAttemptTag>[0]>('pedidos', id))!;
    const match = { ...payment, status: 'pending', metadata: { zapflash_pix_attempt: checkoutPixAttemptTag(order) },
      point_of_interaction: { transaction_data: { qr_code: 'QR LOCAL' } } };
    const fakeFetch = global.fetch as jest.Mock;
    try {
      fakeFetch.mockImplementation(async (url: string) => ({
        ok: true, json: async () => url.includes('/search?') ? { paging: { total: 1 }, results: [match] } : match,
      }));
      expect(await checkExpeditionPix(id)).toEqual({ state: 'waiting' });
      expect(await pg.findById('pedidos', id)).toMatchObject({
        status: 'pagamento_pendente', payment_id: '101', status_pagamento: 'aguardando_pix',
      });
      expect(fakeFetch.mock.calls.map(([, options]) => options.method ?? 'GET')).toEqual(['GET', 'GET']);
    } finally { fakeFetch.mockReset(); }
  });

  test('consulta não trata a resposta atrasada de uma cobrança anterior como encerramento da nova', async () => {
    const { id, payment } = await pixComUltimaReserva(2700);
    const fakeFetch = global.fetch as jest.Mock;
    let finish!: () => void;
    let start!: () => void;
    const waiting = new Promise<void>(resolve => { start = resolve; });
    const gate = new Promise<void>(resolve => { finish = resolve; });
    fakeFetch.mockImplementation(async () => {
      start();
      await gate;
      return { ok: true, json: async () => payment };
    });
    const request = checkExpeditionPix(id);
    try {
      await Promise.race([waiting, request.then(() => { throw new Error('A consulta não foi iniciada'); })]);
      await pg.query("UPDATE pedidos SET payment_id = '102' WHERE id = $1", [id]);
      finish();
      expect(await request).toEqual({ state: 'verifying' });
      expect(await pg.findById('pedidos', id)).toMatchObject({ payment_id: '102', status_pagamento: 'aguardando_pix' });
      expect(await cancelOrderFromExpedition(id, 'Cliente solicitou')).toMatchObject({ ok: false });
    } finally { finish(); await request; fakeFetch.mockReset(); }
  });

  test('Pix ativo ou pago bloqueia o cancelamento pelas duas ações sem avisar o cliente', async () => {
    const { id, checkoutKey, payment } = await pixComUltimaReserva();
    const fakeFetch = global.fetch as jest.Mock;
    try {
      fakeFetch.mockResolvedValue({ ok: true, json: async () => ({ ...payment, status: 'pending',
        date_of_expiration: '2025-01-01T00:00:00-03:00' }) });
      expect(await getCheckoutPixStatus(id, checkoutKey)).toMatchObject({ state: 'awaiting_expiry' });
      (sendOrderStatusMessage as jest.Mock).mockClear();
      expect(await cancelOrderFromExpedition(id, 'Pedido duplicado')).toEqual({
        ok: false, message: PIX_CANCEL_ACTIVE_MESSAGE,
      });
      await expect(updateOrderStatusPublic(id, 'cancelado')).rejects.toThrow(PIX_CANCEL_ACTIVE_MESSAGE);
      expect(await createPublicOrder(pedidoComEstoque())).toMatchObject({ reason: 'stock_insufficient' });
      expect(sendOrderStatusMessage).not.toHaveBeenCalled();
      expect(await confirmPublicOrderPayment(id, 1, '101')).toBe(true);
      (sendOrderStatusMessage as jest.Mock).mockClear();
      expect(await cancelOrderFromExpedition(id, 'Pedido duplicado')).toEqual({
        ok: false, message: PIX_CANCEL_PAID_MESSAGE,
      });
      await expect(updateOrderStatusPublic(id, 'cancelado')).rejects.toThrow(PIX_CANCEL_PAID_MESSAGE);
      expect(sendOrderStatusMessage).not.toHaveBeenCalled();
      expect(await pg.findById('pedidos', id)).toMatchObject({ status: 'pendente', status_pagamento: 'aprovado' });
      expect(fakeFetch).toHaveBeenCalledTimes(1);
    } finally { fakeFetch.mockReset(); }
  });

  test('encerramento verificado permite cancelar, mas Pix antigo sem ID não é presumido não iniciado', async () => {
    const { id, checkoutKey, payment } = await pixComUltimaReserva();
    const fakeFetch = global.fetch as jest.Mock;
    try {
      await pg.query('UPDATE pedidos SET payment_id = NULL WHERE id = $1', [id]);
      expect(await cancelOrderFromExpedition(id, 'Cliente solicitou')).toEqual({ ok: false, message: PIX_CANCEL_VERIFYING_MESSAGE });
      await pg.query("UPDATE pedidos SET payment_id = '101' WHERE id = $1", [id]);
      fakeFetch.mockResolvedValue({ ok: true, json: async () => payment });
      expect(await getCheckoutPixStatus(id, checkoutKey)).toMatchObject({ state: 'expired' });
      expect(await cancelOrderFromExpedition(id, 'Cliente solicitou')).toEqual({ ok: true });
      expect(await pg.findById('pedidos', id)).toMatchObject({ status: 'cancelado', status_pagamento: PIX_RESERVATION_RELEASED });
      expect(await createPayment({ pedidoId: id, paymentMethodId: 'pix', checkoutKey, replacePixId: '101' }))
        .toMatchObject({ pix: { state: 'order_cancelled' } });
      expect(fakeFetch).toHaveBeenCalledTimes(1);
      expect(await createPublicOrder(pedidoComEstoque())).toMatchObject({ success: true });
    } finally { fakeFetch.mockReset(); }
  });

  test.each([false, true])('cancelamento e envio do Pix não passam juntos (envio já iniciado: %s)', async envioPrimeiro => {
    const { id, checkoutKey } = await pixComUltimaReserva();
    await pg.query('UPDATE pedidos SET payment_id = NULL, status_pagamento = $2 WHERE id = $1', [id, PIX_NOT_SUBMITTED]);
    type PixSubmission = Parameters<typeof markPixSubmission>[0];
    const order = (await pg.findById<PixSubmission>('pedidos', id))!;
    expect(order.chave_reenvio).toBe(checkoutKey);

    // Mantém a ordem inicial travada até ambas as operações estarem enfileiradas.
    const client = await pg.getClient();
    try {
      await client.query('BEGIN');
      await client.query('SELECT id FROM pedidos WHERE id = $1 FOR UPDATE', [id]);
      const mutator = envioPrimeiro
        ? client.query('UPDATE pedidos SET status_pagamento = $2 WHERE id = $1', [id, PIX_CREATION_PENDING])
        : client.query("UPDATE pedidos SET status = 'cancelado' WHERE id = $1", [id]);
      const contender = envioPrimeiro ? cancelOrderFromExpedition(id, 'Cliente solicitou') : markPixSubmission(order);
      await mutator;
      await client.query('COMMIT');
      if (envioPrimeiro) {
        expect(await contender).toEqual({ ok: false, message: PIX_CANCEL_VERIFYING_MESSAGE });
        expect(await pg.findById('pedidos', id)).toMatchObject({ status: 'pagamento_pendente', status_pagamento: PIX_CREATION_PENDING });
      } else {
        expect(await contender).toBe(false);
        expect(await pg.findById('pedidos', id)).toMatchObject({ status: 'cancelado', status_pagamento: PIX_NOT_SUBMITTED });
      }
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  });

  test('relógio vencido e resposta divergente mantêm reserva, encerramento confirmado libera sem cancelar pedido', async () => {
    const { id, checkoutKey, payment } = await pixComUltimaReserva();
    const fakeFetch = global.fetch as jest.Mock;
    const respond = (body: unknown) => fakeFetch.mockResolvedValue({ ok: true, json: async () => body });
    try {
      respond({ ...payment, status: 'pending', date_of_expiration: '2025-01-01T00:00:00-03:00' });
      expect(await getCheckoutPixStatus(id, checkoutKey)).toMatchObject({ state: 'awaiting_expiry' });
      expect((await getOrders()).find(o => o.id === id)).toMatchObject({
        status_pix_expedicao: 'aguardando', aguarda_confirmacao_pix: true,
      });
      expect(await createPublicOrder(pedidoComEstoque())).toMatchObject({ reason: 'stock_insufficient' });
      respond({ ...payment, transaction_amount: 21 });
      expect(await getCheckoutPixStatus(id, checkoutKey)).toMatchObject({ state: 'verifying' });
      expect(await createPublicOrder(pedidoComEstoque())).toMatchObject({ reason: 'stock_insufficient' });

      respond(payment);
      expect(await getCheckoutPixStatus(id, checkoutKey)).toMatchObject({ state: 'expired', attemptId: '101' });
      expect(await pg.findById('pedidos', id)).toMatchObject({
        status: 'pagamento_pendente', payment_id: '101', status_pagamento: PIX_RESERVATION_RELEASED,
        estoque_reservado: { '101': 3.5 },
      });
      expect(await createPublicOrder(pedidoComEstoque())).toMatchObject({ success: true });
      expect(await createPayment({ pedidoId: id, paymentMethodId: 'pix', checkoutKey, replacePixId: '101' }))
        .toMatchObject({ success: false, error: expect.stringContaining('sem estoque'), pix: { state: 'expired' } });
      expect(fakeFetch.mock.calls.some(([, options]) => options.method === 'POST')).toBe(false);
      expect(await confirmPublicOrderPayment(id, 1, '101')).toBe(false);
    } finally { fakeFetch.mockReset(); }
  });

  test('Expedição acompanha Pix encerrado e renovado mesmo sem reserva, sem liberar preparo antes de aprovar', async () => {
    const { id, checkoutKey, payment } = await pixComUltimaReserva();
    await pg.query('UPDATE pedidos SET estoque_reservado = NULL WHERE id = $1', [id]);
    const fakeFetch = global.fetch as jest.Mock;
    const status = async (state: string, blocked = true) => {
      const order = (await getOrders()).find(o => o.id === id);
      expect(order).toMatchObject({ status_pix_expedicao: state, aguarda_confirmacao_pix: blocked });
      expect(order).not.toHaveProperty('chave_reenvio');
      expect(order).not.toHaveProperty('payment_id');
    };
    try {
      await status('aguardando');
      fakeFetch.mockResolvedValue({ ok: true, json: async () => payment });
      expect(await getCheckoutPixStatus(id, checkoutKey)).toMatchObject({ state: 'expired' });
      await status('encerrado');
      await expect(updateOrderStatus(id, 'preparando')).rejects.toThrow('confirmação do Pix');

      await pg.query('UPDATE pedidos SET status_pagamento = $2 WHERE id = $1', [id, PIX_CREATION_PENDING]);
      await releaseVerifiedPixReservation({ id, empresa_id: 1 }, '101');
      await status('verificando');
      expect(await confirmPublicOrderPayment(id, 1, '101')).toBe(false);

      await pg.query("UPDATE pedidos SET payment_id = '102', status_pagamento = 'aguardando_pix' WHERE id = $1", [id]);
      await releaseVerifiedPixReservation({ id, empresa_id: 1 }, '101');
      await status('aguardando');
      expect(await confirmPublicOrderPayment(id, 1, '102')).toBe(true);
      await releaseVerifiedPixReservation({ id, empresa_id: 1 }, '102');
      await status('confirmado', false);
    } finally { fakeFetch.mockReset(); }
  });

  test('novo Pix readquire a última unidade antes do POST e webhook antigo não solta a nova reserva', async () => {
    const { id, checkoutKey, payment } = await pixComUltimaReserva();
    const fakeFetch = global.fetch as jest.Mock;
    const ok = (body: unknown) => ({ ok: true, json: async () => body });
    let onPost: (() => void) | undefined;
    let finishPost: (() => void) | undefined;
    const postStarted = new Promise<void>(resolve => { onPost = resolve; });
    const postGate = new Promise<void>(resolve => { finishPost = resolve; });
    fakeFetch.mockImplementation(async (_url: string, options: RequestInit) => {
      if (options.method !== 'POST') return ok(payment);
      onPost?.();
      await postGate;
      return ok({ ...payment, id: 102, status: 'pending', status_detail: 'pending_waiting_transfer',
        point_of_interaction: { transaction_data: { qr_code: 'QR LOCAL NOVO' } } });
    });
    const renewing = createPayment({ pedidoId: id, paymentMethodId: 'pix', checkoutKey, replacePixId: '101' });
    try {
      await Promise.race([postStarted, renewing.then(() => { throw new Error('O POST não foi iniciado'); })]);
      expect(await pg.findById('pedidos', id)).toMatchObject({ payment_id: '101', status_pagamento: PIX_RESERVATION_RENEWING });
      await releaseVerifiedPixReservation({ id, empresa_id: 1, estoque_reservado: { '101': 3.5 } }, '101');
      expect(await confirmPublicOrderPayment(id, 1, '101')).toBe(false);
      expect(await createPublicOrder(pedidoComEstoque())).toMatchObject({ reason: 'stock_insufficient' });
    } finally {
      finishPost?.();
      await renewing;
      fakeFetch.mockReset();
    }
    expect(await renewing).toMatchObject({ success: true, pix: { state: 'waiting', attemptId: '102' }, qrCode: 'QR LOCAL NOVO' });
    await releaseVerifiedPixReservation({ id, empresa_id: 1, estoque_reservado: { '101': 3.5 } }, '101');
    expect(await pg.findById('pedidos', id)).toMatchObject({ payment_id: '102', status_pagamento: 'aguardando_pix' });
    expect(await confirmPublicOrderPayment(id, 1, '102')).toBe(true);
    await releaseVerifiedPixReservation({ id, empresa_id: 1, estoque_reservado: { '101': 3.5 } }, '102');
    expect(await pg.findById('pedidos', id)).toMatchObject({ status: 'pendente', status_pagamento: 'aprovado' });
  });

  test('resposta de renovação perdida conserva estoque e repete a mesma chave ao tentar de novo', async () => {
    const { id, checkoutKey, payment } = await pixComUltimaReserva();
    const fakeFetch = global.fetch as jest.Mock;
    const keys: string[] = [];
    fakeFetch.mockImplementation(async (_url: string, options: RequestInit) => {
      if (_url.includes('/search?')) return { ok: true, json: async () => ({ paging: { total: 1 }, results: [payment] }) };
      if (options.method !== 'POST') return { ok: true, json: async () => payment };
      keys.push((options.headers as Record<string, string>)['X-Idempotency-Key']);
      if (keys.length === 1) throw new Error('resposta perdida no teste');
      return { ok: true, json: async () => ({ ...payment, id: 102, status: 'pending' }) };
    });
    const request = { pedidoId: id, paymentMethodId: 'pix', checkoutKey, replacePixId: '101' };
    try {
      expect(await createPayment(request)).toMatchObject({ success: false });
      expect(await getCheckoutPixStatus(id, checkoutKey)).toMatchObject({ state: 'verifying', attemptId: '101', retrySameAttempt: true });
      expect(await pg.findById('pedidos', id)).toMatchObject({ status_pagamento: PIX_RESERVATION_RENEWING });
      expect(await createPublicOrder(pedidoComEstoque())).toMatchObject({ reason: 'stock_insufficient' });
      expect(await createPayment(request)).toMatchObject({ success: true, pix: { state: 'waiting', attemptId: '102' } });
      expect(keys).toEqual([`zapflow-${id}-pix-101`, `zapflow-${id}-pix-101`]);
    } finally { fakeFetch.mockReset(); }
  });

  test.each([false, true])('acha Pix sem resposta na primeira geração ou renovação (%s) sem novo POST', async renew => {
    let id: number;
    let key: string;
    if (renew) {
      const prepared = await pixComUltimaReserva();
      id = prepared.id;
      key = prepared.checkoutKey;
    } else {
      await prepararCardapio();
      await pg.query("INSERT INTO pagamentos_config VALUES (1, 1, 'token-ficticio-local')");
      key = randomUUID();
      const saved = await createPublicOrder({ ...pedidoComEstoque('pix'), chaveReenvio: key });
      if (!saved.success) throw new Error('Pedido teste não criado');
      id = saved.orderId;
    }
    const fakeFetch = global.fetch as jest.Mock;
    const old = {
      id: 101, external_reference: String(id), currency_id: 'BRL', transaction_amount: 20,
      status: 'cancelled', status_detail: 'expired', payment_method_id: 'pix',
    };
    let metadata: Record<string, unknown> | undefined;
    let otherMatching = false;
    let approved = false;
    const payment = () => ({
      ...old, id: 102, status: approved ? 'approved' : 'pending', status_detail: 'pending_waiting_transfer',
      metadata, point_of_interaction: { transaction_data: { qr_code: 'QR LOCAL RECUPERADO' } },
    });
    fakeFetch.mockImplementation(async (url: string, options: RequestInit) => {
      if (options.method === 'POST') {
        const body = JSON.parse(String(options.body));
        metadata = body.metadata;
        expect(new URL(body.notification_url).searchParams.get('zf_order')).toBe(String(id));
        throw new Error('resposta perdida no teste');
      }
      if (url.includes('/search?')) {
        expect(new URL(url).searchParams.get('external_reference')).toBe(String(id));
        expect((options.headers as Record<string, string>).Authorization).toBe('Bearer token-ficticio-local');
        const results = [old, { ...payment(), transaction_amount: '20.00' },
          ...(otherMatching ? [{ ...payment(), id: 103 }] : [])];
        return { ok: true, json: async () => ({ paging: { total: results.length }, results }) };
      }
      return { ok: true, json: async () => url.endsWith('/102') ? payment() : old };
    });
    try {
      expect(await createPayment({ pedidoId: id, paymentMethodId: 'pix', checkoutKey: key,
        ...(renew && { replacePixId: '101' }) })).toMatchObject({ success: false });
      expect(metadata?.zapflash_pix_attempt).toEqual(expect.stringMatching(/^[0-9a-f]{64}$/));
      expect(Object.values(metadata!)).not.toContain(key);
      expect(await pg.findById('pedidos', id)).toMatchObject({
        payment_id: renew ? '101' : null,
        status_pagamento: renew ? PIX_RESERVATION_RENEWING : PIX_CREATION_PENDING,
      });
      otherMatching = true;
      expect(await getCheckoutPixStatus(id, key)).toEqual({ state: 'verifying' });
      expect((await pg.findById('pedidos', id))?.payment_id).toBe(renew ? '101' : null);
      otherMatching = false;
      if (renew) {
        approved = true;
        expect(await getCheckoutPixStatus(id, key)).toEqual({ state: 'approved' });
        expect(await pg.findById('pedidos', id)).toMatchObject({ payment_id: '102', status_pagamento: 'aprovado' });
      } else {
        const restored = await resumeCheckoutPix(1, key);
        expect(restored).toMatchObject({ state: 'restored', pix: { state: 'waiting', attemptId: '102' },
          qr: { code: 'QR LOCAL RECUPERADO' } });
        expect(await getCheckoutPixStatus(id, key)).toMatchObject({ state: 'waiting', qr: { code: 'QR LOCAL RECUPERADO' } });
      }
      expect(fakeFetch.mock.calls.filter(([, options]) => options.method === 'POST')).toHaveLength(1);
    } finally { fakeFetch.mockReset(); }
  });

  test('consulta dos avisos exclui Pix e cartão não confirmados, agendamento futuro e outras lojas', async () => {
    await pg.query(`
      INSERT INTO pedidos (id, empresa_id, status, origem, forma_pagamento, payment_id, status_pagamento, data_agendamento)
      VALUES
        (81, 1, 'pendente', 'cardapio_publico', 'pix', '501', 'pending', NULL),
        (82, 1, 'pendente', 'cardapio_publico', 'pix', NULL, $1, NULL),
        (83, 1, 'pendente', 'cardapio_publico', 'cartao', '502', 'pending', NULL),
        (84, 1, 'pagamento_pendente', 'cardapio_publico', 'cartao', NULL, NULL, NULL),
        (85, 1, 'pendente', 'cardapio_publico', 'pix', '503', 'aprovado',
          (CURRENT_TIMESTAMP AT TIME ZONE 'America/Sao_Paulo') + INTERVAL '1 hour'),
        (86, 1, 'pendente', 'cardapio_publico', 'cartao', NULL, NULL, NULL),
        (87, 1, 'pendente', 'cardapio_publico', 'pix', NULL, NULL, NULL),
        (88, 2, 'pendente', 'cardapio_publico', 'dinheiro', NULL, NULL, NULL),
        (89, 1, 'agendado', 'cardapio_publico', 'dinheiro', NULL, NULL,
          (CURRENT_TIMESTAMP AT TIME ZONE 'America/Sao_Paulo') - INTERVAL '1 minute')
    `, [PIX_NOT_SUBMITTED]);

    expect(await getPendingOrderIds()).toEqual([87, 86]);
    await pg.query("UPDATE pedidos SET status_pagamento = 'aprovado' WHERE id IN (81, 83)");
    expect(await getPendingOrderIds()).toEqual([87, 86, 83, 81]);
  });

  test('expedição separa pedidos após 96 horas, preserva agendamentos futuros, mesas e dados financeiros', async () => {
    await pg.query(`
      INSERT INTO pedidos (id, empresa_id, status, tipo_entrega, forma_pagamento, status_pagamento, criado_em, data_agendamento)
      VALUES
        (101, 1, 'agendado', 'delivery', 'pix', 'aprovado', NOW() - INTERVAL '36 days', (NOW() AT TIME ZONE 'America/Sao_Paulo') - INTERVAL '36 days'),
        (102, 1, 'agendado', 'delivery', 'dinheiro', NULL, NOW() - INTERVAL '8 days', (NOW() AT TIME ZONE 'America/Sao_Paulo') + INTERVAL '1 day'),
        (103, 1, 'pendente', 'delivery', 'dinheiro', NULL, NOW() - INTERVAL '97 hours', NULL),
        (104, 1, 'pendente', 'delivery', 'dinheiro', NULL, NOW() - INTERVAL '95 hours', NULL),
        (105, 1, 'pagamento_pendente', 'delivery', 'pix', 'pending', NOW() - INTERVAL '5 days', NULL),
        (106, 1, 'finalizado', 'retirada', 'dinheiro', NULL, NOW() - INTERVAL '5 days', NULL),
        (107, 1, 'pendente', 'mesa', 'dinheiro', NULL, NOW() - INTERVAL '5 days', NULL),
        (108, 1, 'agendado', 'delivery', 'dinheiro', NULL, NOW() - INTERVAL '8 days', (NOW() AT TIME ZONE 'America/Sao_Paulo') - INTERVAL '2 days'),
        (109, 2, 'agendado', 'delivery', 'dinheiro', NULL, NOW() - INTERVAL '5 days', NULL)
    `);
    const orders = await getOrders();
    expect(orders.filter(o => o.antigo_expedicao).map(o => o.id)).toEqual([106, 105, 103, 101]);
    expect(orders.filter(o => !o.antigo_expedicao).map(o => o.id)).toEqual([108, 107, 104, 102]);
    expect(await getPendingOrderIds()).toEqual([107, 104]);
    expect(await pg.findById('pedidos', 101)).toMatchObject({ status: 'agendado', status_pagamento: 'aprovado' });
    expect(await pg.findById('pedidos', 105)).toMatchObject({ status: 'pagamento_pendente', status_pagamento: 'pending' });
    expect(toCachedExpeditionOrder(orders.find(o => o.id === 101)!)).toMatchObject({ antigo_expedicao: true });
  });

  test('confirma pagamentos separadamente por loja', async () => {
    const pedidoA = await criarAgendado();
    const pedidoB = await criarAgendado();
    await pg.query('UPDATE pedidos SET empresa_id = 2, payment_id = $2 WHERE id = $1', [pedidoB, '902']);
    await pg.query('UPDATE pedidos SET payment_id = $2 WHERE id = $1', [pedidoA, '901']);

    const antes = await pg.findById('pedidos', pedidoB);
    expect(await confirmPublicOrderPayment(pedidoA, 1, '901')).toBe(true);
    expect(await pg.findById('pedidos', pedidoB)).toEqual(antes);
    expect(await confirmPublicOrderPayment(pedidoB, 2, '902')).toBe(true);
    expect((await pg.findById('pedidos', pedidoB))?.status_pagamento).toBe('aprovado');
  });

  test('Pix antecipado é confirmado uma vez, mas não permite preparar nem notifica como venda imediata', async () => {
    const id = await criarAgendado();
    const results = await Promise.all([confirmPublicOrderPayment(id, 1), confirmPublicOrderPayment(id, 1)]);
    expect(results.sort()).toEqual([false, true]);
    const key = randomUUID();
    await pg.query('UPDATE pedidos SET chave_reenvio = $2 WHERE id = $1', [id, key]);
    expect(await hasPixPaymentConfirmation(id, key)).toBe(true);
    expect(await pg.findById('pedidos', id)).toMatchObject({ status: 'agendado', status_pagamento: 'aprovado' });
    expect(notifyNewOrder).not.toHaveBeenCalled();
    expect(sendOrderStatusMessage).toHaveBeenCalledTimes(1);
    expect(sendOrderStatusMessage).toHaveBeenCalledWith('11900000000', id, 'aprovado', 1, 'retirada', expect.any(String));
    expect((await getOrders()).find(p => p.id === id)).toMatchObject({ status: 'agendado', agendamento_liberado: false });
    expect(await getPendingOrderIds()).not.toContain(id);
    await expect(updateOrderStatus(id, 'preparando')).rejects.toThrow('Aguarde o horário agendado');
    await expect(updateOrderStatusPublic(id, 'pendente')).rejects.toThrow('Aguarde o horário agendado');
    expect((await pg.findById('pedidos', id))?.status).toBe('agendado');
  });

  test('ao chegar o horário, o operador pode liberar um agendamento pago sem voltar ao pagamento', async () => {
    const id = await criarAgendado();
    await confirmPublicOrderPayment(id, 1);
    await pg.query("UPDATE pedidos SET data_agendamento = TIMEZONE('America/Sao_Paulo', NOW()) - INTERVAL '1 second' WHERE id = $1", [id]);
    expect((await getOrders()).find(p => p.id === id)).toMatchObject({ status: 'agendado', agendamento_liberado: true });
    await updateOrderStatus(id, 'pendente');
    expect(await getPendingOrderIds()).toContain(id);
    await updateOrderStatus(id, 'preparando');
    expect(await pg.findById('pedidos', id)).toMatchObject({ status: 'preparando', status_pagamento: 'aprovado' });
  });

  test('depois do horário ainda bloqueia Pix não confirmado e libera quando o provedor aprovar', async () => {
    const id = await criarAgendado({ futuro: false });
    await expect(updateOrderStatus(id, 'preparando')).rejects.toThrow('Aguardando confirmação do Pix');
    expect(await confirmPublicOrderPayment(id, 1)).toBe(true);
    expect(await pg.findById('pedidos', id)).toMatchObject({ status: 'pendente', status_pagamento: 'aprovado' });
    expect(notifyNewOrder).toHaveBeenCalledTimes(1);
  });

  test('protege agendamento antigo que o pagamento já havia empurrado para Novos Pedidos', async () => {
    const id = await criarAgendado({ status: 'pendente' });
    await pg.query("UPDATE pedidos SET status_pagamento = 'aprovado' WHERE id = $1", [id]);
    expect((await getOrders()).find(p => p.id === id)).toMatchObject({ status: 'agendado', agendamento_liberado: false });
    expect(await getPendingOrderIds()).not.toContain(id);
    await expect(updateOrderStatus(id, 'entrega')).rejects.toThrow('Aguarde o horário agendado');
  });

  test('cartão online imediato só entra nos pedidos novos após aprovação; cartão externo segue direto', async () => {
    const { rows: [online] } = await pg.query<{ id: number }>(`
      INSERT INTO pedidos (empresa_id, status, status_pagamento, forma_pagamento, origem, payment_id, criado_em)
      VALUES (1, 'pagamento_pendente', 'pendente', 'cartao', 'cardapio_publico', '550016', NOW()) RETURNING id`);
    const { rows: [external] } = await pg.query<{ id: number }>(`
      INSERT INTO pedidos (empresa_id, status, forma_pagamento, origem, criado_em)
      VALUES (1, 'pendente', 'cartao', 'cardapio_publico', NOW()) RETURNING id`);

    const before = await getOrders();
    expect(before.find(o => o.id === online.id)).toMatchObject({ aguarda_cartao_online: true, cartao_online_aprovado: false });
    expect(before.find(o => o.id === external.id)).toMatchObject({ aguarda_cartao_online: false, cartao_online_aprovado: false });
    expect(await getPendingOrderIds()).toContain(external.id);
    expect(await getPendingOrderIds()).not.toContain(online.id);
    await expect(updateOrderStatus(online.id, 'pendente')).rejects.toThrow('confirmação do cartão pelo Mercado Pago');
    await expect(updateOrderStatusPublic(online.id, 'pendente')).rejects.toThrow('confirmação do cartão pelo Mercado Pago');
    await expect(updateOrderStatus(external.id, 'preparando')).resolves.toMatchObject({ status: 'preparando' });

    expect(await confirmPublicOrderPayment(online.id, 1, '550016')).toBe(true);
    expect(await getPendingOrderIds()).toContain(online.id);
    expect((await getOrders()).find(o => o.id === online.id)).toMatchObject({ aguarda_cartao_online: false, cartao_online_aprovado: true });
  });

  test('cartão confirmado cedo também fica agendado; cartão ainda não pago não é liberado', async () => {
    const early = await criarAgendado({ method: 'cartao' });
    const late = await criarAgendado({ method: 'cartao', futuro: false });
    await expect(updateOrderStatus(late, 'pendente')).rejects.toThrow('confirmação do pagamento online');
    await confirmPublicOrderPayment(early, 1);
    const key = randomUUID();
    await pg.query('UPDATE pedidos SET chave_reenvio = $2 WHERE id = $1', [early, key]);
    expect(await getCheckoutCardOrderState(early, key)).toEqual({ approved: true, status: 'agendado' });
    expect(await getCheckoutCardOrderState(early, randomUUID())).toBeNull();
    expect(await hasPixPaymentConfirmation(early, key)).toBe(false);
    expect(await pg.findById('pedidos', early)).toMatchObject({ status: 'agendado', status_pagamento: 'aprovado' });
  });

  test('não vincula entregador nem dispara entrega antes da liberação', async () => {
    const id = await criarAgendado();
    await confirmPublicOrderPayment(id, 1);
    const { assignDriverToOrder } = jest.requireActual<typeof import('./drivers')>('./drivers');
    await expect(assignDriverToOrder(id, 9)).rejects.toThrow('Erro ao atribuir entregador');
    expect(await pg.findById('pedidos', id)).toMatchObject({ status: 'agendado', entregador_id: null });
  });

  test('aprovação vinculada a um Pix anterior não muda o estado do pedido', async () => {
    const id = await criarAgendado();
    await pg.query("UPDATE pedidos SET payment_id = 'novo' WHERE id = $1", [id]);
    expect(await confirmPublicOrderPayment(id, 1, 'anterior')).toBe(false);
    expect(await pg.findById('pedidos', id)).toMatchObject({
      payment_id: 'novo', status: 'pagamento_pendente', status_pagamento: 'aguardando_pix',
    });
    expect(await confirmPublicOrderPayment(id, 1, 'novo')).toBe(true);
    expect(await pg.findById('pedidos', id)).toMatchObject({ status: 'agendado', status_pagamento: 'aprovado' });
  });

  test('confirmação tardia de Pix não reabre um agendamento cancelado', async () => {
    const id = await criarAgendado({ status: 'cancelado' });
    await confirmPublicOrderPayment(id, 1);
    expect(await pg.findById('pedidos', id)).toMatchObject({ status: 'cancelado', status_pagamento: 'aprovado' });
    expect(sendOrderStatusMessage).not.toHaveBeenCalled();
    expect(notifyNewOrder).not.toHaveBeenCalled();
  });

  test('recupera pedido confirmado com data e UUID da empresa sem escrever ou cobrar outro', async () => {
    const id = await criarAgendado();
    const key = '95df2ec8-85eb-4773-8e6f-ecb6ee5d3a20';
    await pg.query(
      "UPDATE pedidos SET chave_reenvio = $1, status_pagamento = 'aprovado', data_agendamento = '2030-12-04 12:30:00' WHERE id = $2",
      [key, id],
    );
    const original = await pg.findById('pedidos', id);
    expect(await resumeCheckoutPix(2, key)).toEqual({ state: 'missing' });
    expect(await resumeCheckoutPix(1, key)).toEqual({
      state: 'restored', orderId: id, total: 30, scheduledFor: '2030-12-04T12:30:00', pix: { state: 'approved' },
    });
    expect(await pg.findById('pedidos', id)).toEqual(original);
  });

  test('preserva as escolhas de um pedido manual da criação ao ticket, inclusive no cache', async () => {
    const created = await createManualOrder({
      chaveReenvio: randomUUID(), cliente_nome: 'Cliente QA', telefone_cliente: '11900000000',
      itens: JSON.stringify([
        { produto: 'Pizza grande', isComposite: true, quantidade: 2, preco_unitario: 32,
          complements: [{ id: 10, nome: 'Mussarela', fator_proporcao: 0.5 }, { id: 11, nome: 'Calabresa', fator_proporcao: 0.5 }] },
        { produto: 'Suco', quantidade: 1, preco_unitario: 6 },
      ]),
      valor_total: 70,
    });
    const live = (await getOrders()).find(order => order.id === created.id)!;
    expect(live).toMatchObject({ canal: 'Painel', tipo_entrega: 'retirada' });
    const cached = toCachedExpeditionOrder(live);
    expect(cached.itens).toEqual([expect.objectContaining({
      complements: [{ nome: 'Mussarela' }, { nome: 'Calabresa' }],
    }), expect.not.objectContaining({ complements: expect.anything() })]);
    for (const source of [live, cached]) {
      expect(buildExpeditionReceipt(source)).toMatchObject({
        fulfillment: 'retirada', total: 70, itens: [
          { nome: 'Pizza grande', qtd: 2, preco: 32, componentes: ['Mussarela', 'Calabresa'] },
          { nome: 'Suco', qtd: 1, preco: 6, componentes: [] },
        ],
      });
    }
  });

});
