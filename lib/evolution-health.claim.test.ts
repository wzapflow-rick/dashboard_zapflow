import { Pool } from 'pg';
import { claimInstanceRestart, saveInstanceState, touchInstanceEvent } from './evolution-health';
import { pg } from './postgres';
import { randomUUID } from 'node:crypto';

jest.mock('./postgres', () => ({ pg: { raw: jest.fn() } }));

const dbUrl = process.env.ZAPFLASH_TABLE_TEST_URL;
const localOnly = dbUrl && new URL(dbUrl).hostname === '127.0.0.1';
const suite = localOnly ? describe : describe.skip;

suite('repair reservation on disposable PostgreSQL', () => {
    const schema = 'qa_evo_' + randomUUID().replace(/-/g, '');
    let pool: Pool;

    beforeAll(async () => {
        const setup = new Pool({ connectionString: dbUrl });
        try {
            await setup.query(`CREATE SCHEMA ${schema}`);
            await setup.query(`CREATE TABLE ${schema}.evolution_instance_health (
                instancia TEXT PRIMARY KEY,
                ultimo_evento TIMESTAMPTZ,
                ultimo_estado TEXT,
                ultimo_restart TIMESTAMPTZ,
                restarts_seguidos INTEGER NOT NULL DEFAULT 0,
                atualizado_em TIMESTAMPTZ NOT NULL DEFAULT now()
            )`);
        } finally {
            await setup.end();
        }

        pool = new Pool({ connectionString: dbUrl, max: 8, options: `-c search_path=${schema}` });
        jest.mocked(pg.raw).mockImplementation(async (sql, args) => (await pool.query(sql, args)).rows);
    });

    afterAll(async () => {
        if (!pool) return;
        try {
            await pool.query(`DROP SCHEMA ${schema} CASCADE`);
        } finally {
            await pool.end();
        }
    });

    it('grants exactly one reservation across simultaneous database connections', async () => {
        const name = 'concurrent-test-instance';
        await saveInstanceState(name, 'close');
        const results = await Promise.all(Array.from({ length: 8 }, () => claimInstanceRestart(name, 30)));
        expect(results.filter((row) => row.outcome === 'claimed')).toEqual([{ outcome: 'claimed', attempts: 1 }]);
        expect(results.filter((row) => row.outcome === 'cooldown')).toHaveLength(7);
        expect(await claimInstanceRestart('other-test-instance', 30)).toEqual({ outcome: 'claimed', attempts: 1 });
    });

    it('preserves the reservation across state or webhook updates and expires the cooldown', async () => {
        const name = 'expiry-test-instance';
        expect(await claimInstanceRestart(name, 30)).toEqual({ outcome: 'claimed', attempts: 1 });
        await saveInstanceState(name, 'open');
        expect(await claimInstanceRestart(name, 30)).toEqual({ outcome: 'cooldown' });
        await pool.query("UPDATE evolution_instance_health SET ultimo_restart = now() - interval '31 minutes' WHERE instancia = $1", [name]);
        expect(await claimInstanceRestart(name, 30)).toEqual({ outcome: 'claimed', attempts: 2 });
        await touchInstanceEvent(name);
        expect(await claimInstanceRestart(name, 30)).toEqual({ outcome: 'cooldown' });
        await pool.query("UPDATE evolution_instance_health SET ultimo_restart = now() - interval '31 minutes' WHERE instancia = $1", [name]);
        expect(await claimInstanceRestart(name, 30)).toEqual({ outcome: 'claimed', attempts: 1 });
    });
});
