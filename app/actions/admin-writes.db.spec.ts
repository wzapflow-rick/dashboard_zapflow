/** @jest-environment node */

import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import db from '@/lib/db';
import { requireAdminSession } from '@/lib/admin-session';
import { sendWelcomeSignupMessage } from '@/lib/whatsapp';
import { createEmpresa, deleteEmpresa, updateAssinatura, concederTrialGratuito } from './admin';
import { criarDemoCardapio } from './demo-cardapio';

jest.mock('@/lib/db', () => ({ __esModule: true, default: { connect: jest.fn(), query: jest.fn() } }));
jest.mock('@/lib/admin-session', () => ({ requireAdminSession: jest.fn(async () => ({ username: 'qa' })) }));
jest.mock('@/lib/whatsapp', () => ({ sendWelcomeSignupMessage: jest.fn(async () => true) }));
jest.mock('ai', () => ({}));
jest.mock('@ai-sdk/openai', () => ({ createOpenAI: () => () => ({}) }));

// Real SQL against a disposable local PostgreSQL or an explicitly provided
// in-memory PGlite module. Never use the app's DATABASE_URL or contact providers.
const localUrl = process.env.ZAPFLASH_TABLE_TEST_URL;
const inMemoryModule = process.env.ADMIN_WRITES_PGLITE_MODULE;
const suite = localUrl || inMemoryModule ? describe : describe.skip;
suite('Admin writes on isolated PostgreSQL', () => {
  const schema = 'admin_writes_' + randomUUID().replaceAll('-', '');
  let query: (sql: string, params?: any[]) => Promise<any>;
  let exec: (sql: string) => Promise<unknown>;
  let teardown: () => Promise<unknown>;
  const statements: string[] = [];
  const release = jest.fn();

  beforeAll(async () => {
    if (inMemoryModule) {
      const { PGlite } = require(inMemoryModule);
      const isolated = new PGlite();
      await isolated.waitReady;
      query = async (sql, params = []) => {
        const result = await isolated.query(sql, params);
        return {
          rows: result.rows,
          rowCount: /^\s*SELECT/i.test(sql) ? result.rows.length : (result.affectedRows ?? result.rows.length),
        };
      };
      exec = sql => isolated.exec(sql);
      teardown = () => isolated.close();
    } else {
      const url = new URL(localUrl!);
      if (!['127.0.0.1', 'localhost'].includes(url.hostname)) throw new Error('Use a disposable local PostgreSQL');
      const isolated = new Client({ connectionString: url.toString() });
      await isolated.connect();
      await isolated.query(`CREATE SCHEMA ${schema}; SET search_path TO ${schema}`);
      query = (sql, params = []) => isolated.query(sql, params);
      exec = sql => isolated.query(sql);
      teardown = async () => {
        await isolated.query(`DROP SCHEMA ${schema} CASCADE`);
        await isolated.end();
      };
    }

    await exec(`
      CREATE TABLE empresas (
        id SERIAL PRIMARY KEY, nome_fantasia VARCHAR(255) NOT NULL, email TEXT, telefone_loja TEXT,
        nome_admin TEXT, instancia_evolution TEXT, slug TEXT, login TEXT, senha_hash TEXT,
        ativo BOOLEAN DEFAULT TRUE, conta_teste BOOLEAN DEFAULT FALSE,
        bloqueado BOOLEAN DEFAULT TRUE, dias_inadimplente INT DEFAULT 3, ultimo_aviso_enviado INT DEFAULT 2,
        data_vencimento TIMESTAMPTZ, planos TEXT, created_at TIMESTAMPTZ, updated_at TIMESTAMPTZ,
        CONSTRAINT reject_unlock CHECK (bloqueado OR nome_fantasia <> 'Impedir desbloqueio')
      );
      CREATE UNIQUE INDEX empresa_email_unique ON empresas(LOWER(TRIM(email)));
      CREATE TABLE assinaturas (
        id SERIAL PRIMARY KEY, empresa_id INT REFERENCES empresas(id), plano TEXT CHECK (plano <> 'INVALID'),
        status TEXT, valor NUMERIC(10,2), data_inicio TIMESTAMPTZ, data_proxima_cobranca TIMESTAMPTZ,
        cartao_ultimos_digitos VARCHAR(4), cartao_bandeira TEXT, created_at TIMESTAMPTZ, updated_at TIMESTAMPTZ
      );
      CREATE TABLE usuarios (id SERIAL PRIMARY KEY, empresa_id INT REFERENCES empresas(id));
      CREATE TABLE pedidos (id SERIAL PRIMARY KEY, empresa_id INT REFERENCES empresas(id));
      CREATE TABLE pending_signups (
        token TEXT PRIMARY KEY, email TEXT CHECK (email <> 'reject@example.invalid'), nome TEXT, telefone TEXT,
        plano TEXT, status TEXT, criado_em TIMESTAMPTZ, expira_em TIMESTAMPTZ
      );
      CREATE TABLE public_menu_slug_aliases (slug TEXT PRIMARY KEY, empresa_id INT REFERENCES empresas(id));
      CREATE TABLE categorias (
        id SERIAL PRIMARY KEY, empresa_id INT REFERENCES empresas(id), nome VARCHAR(100),
        ordem INT, disponivel BOOLEAN, created_at TIMESTAMPTZ, updated_at TIMESTAMPTZ
      );
      CREATE TABLE produtos (
        id SERIAL PRIMARY KEY, empresa_id INT REFERENCES empresas(id), nome VARCHAR(255) CHECK (nome <> 'FALHA'),
        preco NUMERIC(10,2), descricao TEXT, categoria_id INT REFERENCES categorias(id), disponivel BOOLEAN,
        ordem INT, created_at TIMESTAMPTZ, updated_at TIMESTAMPTZ
      );
    `);
    (db.connect as jest.Mock).mockResolvedValue({
      query: (sql: string, params?: any[]) => {
        statements.push(sql.trim().split(/\s+/).slice(0, 2).join(' '));
        return query(sql, params);
      },
      release,
    });
    (db.query as jest.Mock).mockImplementation(() => {
      throw new Error('Admin mutation attempted to escape its transaction');
    });
  }, 30000);

  beforeEach(async () => {
    statements.length = 0;
    release.mockClear();
    (sendWelcomeSignupMessage as jest.Mock).mockReset().mockResolvedValue(true);
    (requireAdminSession as jest.Mock).mockReset().mockResolvedValue({ username: 'qa' });
    await exec('TRUNCATE produtos, categorias, public_menu_slug_aliases, pedidos, usuarios, assinaturas, pending_signups, empresas RESTART IDENTITY;');
  });

  afterAll(async () => {
    if (teardown) await teardown();
  });

  const count = async (name: string) => Number((await query(`SELECT COUNT(*) AS total FROM ${name}`)).rows[0].total);
  const company = async (nome = 'Loja QA') =>
    (await query('INSERT INTO empresas (nome_fantasia) VALUES ($1) RETURNING id', [nome])).rows[0].id as number;
  const subscription = async (empresaId: number) => query(
    "INSERT INTO assinaturas (empresa_id, plano, status, valor) VALUES ($1, 'start', 'authorized', 79.90)",
    [empresaId]
  );
  const demo = (items: Array<{ nome: string; preco: number }>) => ({
    nomeLoja: 'Loja QA',
    cardapio: {
      nome_loja: 'Loja QA',
      categorias: [{ nome: 'Lanches', itens: items.map(item => ({ descricao: '', ...item })) }],
    },
  });

  it('keeps company, subscription, hashed password and instance together on successful direct creation', async () => {
    const result = await createEmpresa({ nome: 'Loja QA', email: 'qa@example.invalid', senha: 'test-only', plano: 'start' });
    expect(result.success).toBe(true);
    const [saved] = (await query('SELECT * FROM empresas')).rows;
    expect(saved.login).toBe('qa@example.invalid');
    expect(saved.senha_hash).toMatch(/^\$2/);
    expect(saved.instancia_evolution).toBe(`zapflow_${saved.id}`);
    expect(await count('assinaturas')).toBe(1);
    expect(statements.at(-1)).toBe('COMMIT');
    expect(release).toHaveBeenCalledTimes(1);
    expect(sendWelcomeSignupMessage).not.toHaveBeenCalled();
  });

  it('rolls back company creation when subscription insertion fails', async () => {
    expect(await createEmpresa({ nome: 'Loja QA', email: 'qa@example.invalid', plano: 'INVALID' })).toMatchObject({ success: false });
    expect(await count('empresas')).toBe(0);
    expect(await count('assinaturas')).toBe(0);
    expect(statements.at(-1)).toBe('ROLLBACK');
  });

  it('does not create companies with a normalized duplicate email', async () => {
    await createEmpresa({ nome: 'Loja QA', email: 'qa@example.invalid' });
    expect(await createEmpresa({ nome: 'Outra', email: ' QA@example.invalid ' })).toMatchObject({ success: false, error: 'Email ja cadastrado' });
    expect(await count('empresas')).toBe(1);
  });

  it('rolls back company and subscription when activation-token creation fails, without contacting WhatsApp', async () => {
    expect(await createEmpresa({ nome: 'Loja QA', email: 'reject@example.invalid', telefone: '0000000000', plano: 'start', enviar_link_ativacao: true })).toMatchObject({ success: false });
    expect(await count('empresas')).toBe(0);
    expect(await count('assinaturas')).toBe(0);
    expect(await count('pending_signups')).toBe(0);
    expect(sendWelcomeSignupMessage).not.toHaveBeenCalled();
  });

  it('only requests activation delivery after commit; reports an unconfirmed delivery without deleting the company', async () => {
    (sendWelcomeSignupMessage as jest.Mock).mockImplementation(async () => {
      expect(statements.at(-1)).toBe('COMMIT');
      expect(await count('pending_signups')).toBe(1);
      return false;
    });
    const result = await createEmpresa({ nome: 'Loja QA', email: 'qa@example.invalid', telefone: '0000000000', plano: 'start', enviar_link_ativacao: true });
    expect(result).toMatchObject({ success: false, empresaId: 1, error: expect.stringContaining('Empresa criada') });
    expect(await count('empresas')).toBe(1);
    expect(await count('assinaturas')).toBe(1);
    expect(sendWelcomeSignupMessage).toHaveBeenCalledTimes(1);
  });

  it('preserves users, subscriptions and orders when a company cannot be deleted', async () => {
    const id = await company();
    await subscription(id);
    await query('INSERT INTO usuarios (empresa_id) VALUES ($1)', [id]);
    await query('INSERT INTO pedidos (empresa_id) VALUES ($1)', [id]);
    expect(await deleteEmpresa(id)).toMatchObject({ success: false });
    for (const table of ['empresas', 'usuarios', 'assinaturas', 'pedidos']) expect(await count(table)).toBe(1);
    expect(statements.at(-1)).toBe('ROLLBACK');
  });

  it('deletes only the selected company and the same related rows as before when deletion succeeds', async () => {
    const id = await company();
    const other = await company('Outra');
    await subscription(id);
    await subscription(other);
    await query('INSERT INTO usuarios (empresa_id) VALUES ($1), ($2)', [id, other]);
    expect(await deleteEmpresa(id)).toMatchObject({ success: true });
    expect((await query('SELECT id FROM empresas')).rows).toEqual([{ id: other }]);
    expect((await query('SELECT empresa_id FROM assinaturas')).rows).toEqual([{ empresa_id: other }]);
    expect((await query('SELECT empresa_id FROM usuarios')).rows).toEqual([{ empresa_id: other }]);
  });

  it('rolls back subscription updates and new trials when company unlock fails', async () => {
    const id = await company('Impedir desbloqueio');
    await subscription(id);
    expect(await updateAssinatura(id, { plano: 'pro', valor: 149.90 })).toMatchObject({ success: false });
    expect((await query('SELECT plano FROM assinaturas')).rows).toEqual([{ plano: 'start' }]);
    expect(await concederTrialGratuito(id, 30, 'elite')).toMatchObject({ success: false });
    expect((await query('SELECT plano, valor FROM assinaturas')).rows[0]).toMatchObject({ plano: 'start' });
    expect(Number((await query('SELECT valor FROM assinaturas')).rows[0].valor)).toBeCloseTo(79.9);
    expect((await query('SELECT bloqueado FROM empresas')).rows[0].bloqueado).toBe(true);
  });

  it('creates an admin subscription with no fake card; grants trial and unlocks consistently', async () => {
    const id = await company();
    expect(await updateAssinatura(id, { plano: 'pro', status: 'authorized', valor: 149.9 })).toMatchObject({ success: true });
    expect((await query('SELECT plano, cartao_ultimos_digitos FROM assinaturas')).rows[0]).toEqual({ plano: 'pro', cartao_ultimos_digitos: null });
    await query('UPDATE empresas SET bloqueado = TRUE, dias_inadimplente = 5');
    expect(await concederTrialGratuito(id, 30, 'start')).toMatchObject({ success: true });
    expect((await query('SELECT bloqueado, dias_inadimplente, planos FROM empresas')).rows[0]).toEqual({ bloqueado: false, dias_inadimplente: 0, planos: 'start' });
    expect((await query('SELECT plano, status, valor FROM assinaturas')).rows[0]).toMatchObject({ plano: 'start', status: 'authorized' });
    expect(Number((await query('SELECT valor FROM assinaturas')).rows[0].valor)).toBe(0);
  });

  it('does not unlock a cancellation or pause, and rejects absent companies', async () => {
    const id = await company();
    await subscription(id);
    for (const status of ['cancelled', 'paused']) {
      expect(await updateAssinatura(id, { status })).toMatchObject({ success: true });
      expect((await query('SELECT bloqueado FROM empresas')).rows[0].bloqueado).toBe(true);
    }
    expect(await updateAssinatura(999, { valor: 123 })).toMatchObject({ success: false });
    expect(await concederTrialGratuito(999, 30, 'start')).toMatchObject({ success: false });
    expect(await deleteEmpresa(999)).toMatchObject({ success: false });
    expect(await count('assinaturas')).toBe(1);
  });

  it('rolls back demo company, slug, subscription, categories and products on a later bad product', async () => {
    expect(await criarDemoCardapio(demo([{ nome: 'Bom', preco: 10 }, { nome: 'FALHA', preco: 10 }]))).toMatchObject({ success: false });
    for (const table of ['empresas', 'assinaturas', 'categorias', 'produtos']) expect(await count(table)).toBe(0);
    expect(statements.at(-1)).toBe('ROLLBACK');
  });

  it('reserves an unambiguous demo slug and leaves zero, negative and sub-cent products unavailable', async () => {
    const existing = await company('Outra');
    await query("INSERT INTO public_menu_slug_aliases VALUES ('loja-qa', $1)", [existing]);
    expect(await criarDemoCardapio(demo([
      { nome: 'Legivel', preco: 12.5 }, { nome: 'Ausente', preco: 0 },
      { nome: 'Negativo', preco: -1 }, { nome: 'Sub-centavo', preco: 0.001 },
      { nome: 'Ilegivel', preco: NaN },
    ]))).toMatchObject({ success: true, slug: 'loja-qa-2', totalItens: 5 });
    const products = (await query('SELECT nome, preco, disponivel FROM produtos ORDER BY ordem')).rows;
    expect(products.map((p: any) => ({ ...p, preco: Number(p.preco) }))).toEqual([
      { nome: 'Legivel', preco: 12.5, disponivel: true },
      { nome: 'Ausente', preco: 0, disponivel: false },
      { nome: 'Negativo', preco: 0, disponivel: false },
      { nome: 'Sub-centavo', preco: 0, disponivel: false },
      { nome: 'Ilegivel', preco: 0, disponivel: false },
    ]);
  });

  it('keeps the legacy instance-link fallback when alias migration does not exist', async () => {
    await exec('DROP TABLE public_menu_slug_aliases');
    try {
      expect(await criarDemoCardapio(demo([{ nome: 'Bom', preco: 10 }]))).toMatchObject({ success: true, slug: 'zapflow_1' });
      expect((await query('SELECT instancia_evolution FROM empresas')).rows[0]).toEqual({ instancia_evolution: 'zapflow_1' });
      expect(await count('produtos')).toBe(1);
    } finally {
      await exec('CREATE TABLE public_menu_slug_aliases (slug TEXT PRIMARY KEY, empresa_id INT REFERENCES empresas(id))');
    }
  });

  it('does not begin any writes without an admin session', async () => {
    (requireAdminSession as jest.Mock).mockRejectedValue(new Error('Nao autorizado'));
    await expect(deleteEmpresa(1)).rejects.toThrow('Nao autorizado');
    await expect(createEmpresa({ nome: 'Loja QA' })).rejects.toThrow('Nao autorizado');
    await expect(updateAssinatura(1, {})).rejects.toThrow('Nao autorizado');
    await expect(concederTrialGratuito(1, 30, 'start')).rejects.toThrow('Nao autorizado');
    await expect(criarDemoCardapio(demo([{ nome: 'Bom', preco: 10 }]))).rejects.toThrow('Nao autorizado');
    expect(statements).toEqual([]);
  });
});
