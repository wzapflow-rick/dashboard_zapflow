/** @jest-environment node */
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { pg } from '@/lib/postgres';
import { getMe } from '@/lib/session-server';
import { getMonthlyComparison, getSalesReport } from './reports';

const user = jest.mocked(getMe);
const testUrl = process.env.ZAPFLASH_TABLE_TEST_URL;
const suite = testUrl ? describe : describe.skip;

suite('Relatórios no PostgreSQL descartável', () => {
    let admin: Client;
    const schema = 'reports_test_' + randomUUID().replaceAll('-', '');
    const savedUrl = process.env.DATABASE_URL;

    beforeAll(async () => {
        const url = new URL(testUrl!);
        if (!['127.0.0.1', 'localhost'].includes(url.hostname)) throw new Error('Use PostgreSQL descartável local');
        admin = new Client({ connectionString: url.toString() });
        await admin.connect();
        await admin.query(`CREATE SCHEMA ${schema}`);
        url.searchParams.set('options', '-c search_path=' + schema + ' -c timezone=Asia/Tokyo');
        process.env.DATABASE_URL = url.toString();
        await pg.query(`
            CREATE TABLE pedidos (id INT PRIMARY KEY, empresa_id INT, status TEXT, criado_em TIMESTAMPTZ,
                valor_total NUMERIC(10,2), desconto NUMERIC(10,2), taxa_entrega NUMERIC(10,2), cliente_nome TEXT,
                tipo_entrega TEXT, forma_pagamento TEXT, tipo_pagamento TEXT, itens JSONB)
        `);
    });

    beforeEach(async () => {
        user.mockReset().mockResolvedValue({ empresaId: 1 } as Awaited<ReturnType<typeof getMe>>);
        await pg.query('TRUNCATE pedidos');
    });

    afterAll(async () => {
        const poolOwner = globalThis as typeof globalThis & { __zapflowPgPool?: { end(): Promise<void> } };
        await poolOwner.__zapflowPgPool?.end();
        delete poolOwner.__zapflowPgPool;
        if (savedUrl === undefined) delete process.env.DATABASE_URL;
        else process.env.DATABASE_URL = savedUrl;
        if (admin) {
            await admin.query(`DROP SCHEMA ${schema} CASCADE`);
            await admin.end();
        }
    });

    test('R$35 concluídos, R$60 cancelados e R$40 aguardando: só R$35 nas vendas e nos pagamentos', async () => {
        await pg.query(`
            INSERT INTO pedidos VALUES
                (1, 1, 'finalizado', '2026-12-04T02:59:59.999999Z', 35, 2, 5, 'Teste', 'mesa', 'PIX', NULL,
                    '[{"produto":"Lanche (Grande)","quantidade":"2","preco_unitario":"16"}]'),
                (2, 1, 'cancelado', '2026-12-03T22:00Z', 60, 9, 12, NULL, 'delivery', 'cartao', NULL,
                    '[{"produto":"Item cancelado","quantidade":30}]'),
                (3, 1, 'pagamento_pendente', '2026-12-03T22:00Z', 40, 8, 7, NULL, 'retirada', 'pix', NULL,
                    '[{"produto":"Lanche","quantidade":100}]'),
                (4, 2, 'finalizado', '2026-12-03T22:00Z', 99, 0, 0, NULL, 'delivery', 'pix', NULL, '[]'),
                (5, 1, 'finalizado', '2026-12-04T03:00Z', 25, 0, 0, NULL, 'retirada', 'pix', NULL, '[]')
        `);
        const result = await getSalesReport('2026-12-03', '2026-12-03');
        expect(result).toMatchObject({
            totalVendas: 35, totalDescontos: 2, totalTaxasEntrega: 5,
            quantidadePedidos: 3, quantidadeConcluidos: 1, mediaPorPedido: 35,
            pedidoMaisCaro: { id: 1, valor: 35 },
            statusCounts: { finalizado: 1, cancelado: 1, pagamento_pendente: 1 },
            entregas: { delivery: 1, retirada: 1, mesa: 1 },
        });
        expect(result.pagamentos).toEqual({ pix: 35 });
        expect(result.vendasPorDia).toEqual({ '2026-12-03': 35 });
        expect(result.topProdutos).toEqual([{ nome: 'Lanche', qtd: 2, precoMedio: 16 }]);
    });

    test('não omite pedidos após mil linhas e lê itens de formatos antigos', async () => {
        await pg.query(`
            INSERT INTO pedidos
                SELECT i, 1, 'finalizado', '2026-12-03T20:00Z', 1.10, 0, 0, NULL, 'delivery',
                       CASE WHEN i % 2 = 0 THEN 'cartao' ELSE ' Cartão ' END, NULL, '[]'
                FROM generate_series(1, 1001) i;
            UPDATE pedidos SET itens = to_jsonb('[{"nome":"Suco","quantidade":3,"preco":1}]'::text) WHERE id=1
        `);
        const result = await getSalesReport('2026-12-03', '2026-12-03');
        expect(result).toMatchObject({
            totalVendas: 1101.10, quantidadePedidos: 1001, quantidadeConcluidos: 1001,
            pagamentos: { cartão: 1101.10 },
            topProdutos: [{ nome: 'Suco', qtd: 3, precoMedio: 1 }],
        });
    });

    test('timestamp sem fuso gravado em UTC entra no mês e dia de Brasília', async () => {
        await pg.query(`
            ALTER TABLE pedidos ALTER COLUMN criado_em TYPE TIMESTAMP USING criado_em AT TIME ZONE 'UTC';
            INSERT INTO pedidos VALUES
                (1, 1, 'finalizado', '2026-12-01T02:59:59', 13, 0, 0, NULL, 'delivery', NULL, 'pix', '[]'),
                (2, 1, 'finalizado', '2026-12-01T03:00:00', 11, 0, 0, NULL, 'delivery', NULL, 'pix', '[]'),
                (3, 1, 'cancelado', '2026-12-01T03:10:00', 80, 0, 0, NULL, 'delivery', NULL, 'pix', '[]')
        `);
        jest.useFakeTimers({ doNotFake: ['setTimeout', 'clearTimeout', 'setImmediate', 'clearImmediate', 'nextTick'] });
        jest.setSystemTime(new Date('2026-12-04T01:30Z'));
        try {
            expect((await getSalesReport('2026-11-30', '2026-11-30')).totalVendas).toBe(13);
            expect((await getSalesReport('2026-12-01', '2026-12-03')).vendasPorDia).toEqual({ '2026-12-01': 11 });
            const months = await getMonthlyComparison();
            expect(months).toHaveLength(6);
            expect(months.slice(-2)).toEqual([
                { mes: 'nov.', total: 13, qtd: 1 },
                { mes: 'dez.', total: 11, qtd: 1 },
            ]);
        } finally {
            jest.useRealTimers();
            await pg.query("ALTER TABLE pedidos ALTER COLUMN criado_em TYPE TIMESTAMPTZ USING criado_em AT TIME ZONE 'UTC'");
        }
    });

    test('período inválido e usuário sem loja não geram relatório', async () => {
        await expect(getSalesReport('2026-11-31', '2026-12-01')).rejects.toThrow('Período inválido');
        await expect(getSalesReport('2026-12-04', '2026-12-03')).rejects.toThrow('Período inválido');
        user.mockResolvedValue(null);
        await expect(getSalesReport('2026-12-03', '2026-12-03')).rejects.toThrow('Não autorizado');
        await expect(getMonthlyComparison()).rejects.toThrow('Não autorizado');
    });
});
