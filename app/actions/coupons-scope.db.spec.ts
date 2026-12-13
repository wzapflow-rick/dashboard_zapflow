/** @jest-environment node */

import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { deleteCoupon, upsertCoupon } from './coupons';
import { requireAdmin } from '@/lib/session-server';
import { getPool } from '@/lib/postgres';

jest.mock('@/lib/session-server', () => ({ getMe: jest.fn(), requireAdmin: jest.fn() }));
jest.mock('@/lib/audit', () => ({ logAction: jest.fn().mockResolvedValue(undefined) }));
jest.mock('next/cache', () => ({ revalidatePath: jest.fn() }));
jest.unmock('@/lib/validations');

const testUrl = process.env.ZAPFLASH_TABLE_TEST_URL;
const suite = testUrl ? describe : describe.skip;

suite('mutações normais de cupons por loja no PostgreSQL descartável', () => {
    const schema = 'coupon_scope_' + randomUUID().replaceAll('-', '');
    let admin: Client | undefined;
    const priorUrl = process.env.DATABASE_URL;

    beforeAll(async () => {
        const url = new URL(testUrl!);
        if (!['127.0.0.1', 'localhost'].includes(url.hostname)) throw new Error('Use PostgreSQL local descartável');
        admin = new Client({ connectionString: url.toString() });
        await admin.connect();
        await admin.query(`CREATE SCHEMA ${schema};
            CREATE TABLE ${schema}.cupons (
                id SERIAL PRIMARY KEY, empresa_id INTEGER NOT NULL,
                codigo VARCHAR(20) NOT NULL, tipo VARCHAR(20) NOT NULL,
                valor NUMERIC(10,2) NOT NULL, valor_minimo_pedido NUMERIC(10,2) NOT NULL,
                limite_uso INTEGER, usos_atuais INTEGER NOT NULL DEFAULT 0,
                data_inicio DATE, data_fim DATE, ativo BOOLEAN NOT NULL,
                UNIQUE (empresa_id, codigo)
            );
            INSERT INTO ${schema}.cupons
                (id, empresa_id, codigo, tipo, valor, valor_minimo_pedido, usos_atuais, ativo)
                VALUES (101, 1, 'MESMO', 'percentual', 10, 0, 7, TRUE),
                       (202, 2, 'MESMO', 'percentual', 20, 0, 3, TRUE);`);
        url.searchParams.set('options', '-c search_path=' + schema);
        process.env.DATABASE_URL = url.toString();
    });

    afterAll(async () => {
        if (admin) {
            await getPool().end();
            await admin.query(`DROP SCHEMA ${schema} CASCADE`);
            await admin.end();
        }
        if (priorUrl === undefined) delete process.env.DATABASE_URL;
        else process.env.DATABASE_URL = priorUrl;
    });

    it('edita e exclui o cupom da loja da sessão sem mexer no cupom homônimo', async () => {
        jest.mocked(requireAdmin).mockResolvedValue({ empresaId: 1 } as Awaited<ReturnType<typeof requireAdmin>>);
        await expect(upsertCoupon({ id: '101', codigo: 'MESMO', tipo: 'percentual', valor: 25 }))
            .resolves.toMatchObject({ success: true, data: { id: 101, usos_atuais: 7, empresa_id: 1 } });
        const rows = () => admin!.query(`SELECT id, empresa_id, valor::text, usos_atuais FROM ${schema}.cupons ORDER BY id`);
        const other = { id: 202, empresa_id: 2, valor: '20.00', usos_atuais: 3 };
        expect((await rows()).rows).toEqual([
            { id: 101, empresa_id: 1, valor: '25.00', usos_atuais: 7 }, other,
        ]);
        await expect(deleteCoupon(101)).resolves.toEqual({ success: true });
        expect((await rows()).rows).toEqual([other]);
    });
});
