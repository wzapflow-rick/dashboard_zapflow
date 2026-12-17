import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const database = new PGlite();
await database.exec(`
CREATE TABLE empresas (id integer PRIMARY KEY);
CREATE TABLE pedidos (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  empresa_id integer NOT NULL REFERENCES empresas(id),
  status text,
  chave_reenvio uuid
);
CREATE UNIQUE INDEX pedido_reenvio_key ON pedidos (empresa_id, chave_reenvio) WHERE chave_reenvio IS NOT NULL;
INSERT INTO empresas VALUES (1), (2), (3), (4);
`);
const migration = await readFile(new URL('../scripts/order-quota.sql', import.meta.url), 'utf8');
await database.exec(migration);
await database.exec(migration);
const add = (company, status = 'pendente') => database.query('INSERT INTO pedidos (empresa_id,status) VALUES ($1,$2) RETURNING *', [company,status]);
const fill = (company, n) => database.query('INSERT INTO pedidos (empresa_id,status) SELECT $1, \'pendente\' FROM generate_series(1,$2::int)', [company,n]);
const cycle = (company, plan, beginDays, endDays) => database.query(`
INSERT INTO zapflash_order_quota_cycles (empresa_id,plan,starts_at,ends_at)
VALUES ($1,$2,now()+$3::int*interval '1 day',now()+$4::int*interval '1 day')`, [company,plan,beginDays,endDays]);
const blocked = p => assert.rejects(p, {code:'ZQ001'});

await fill(1, 70);
assert.equal((await add(1)).rows[0].quota_cycle_id, null);
await cycle(2, 'parceria', -1, 29);
await fill(2, 48);
const key = '12345678-1234-4abc-8123-123456789abc';
const retry = () => database.query(`
INSERT INTO pedidos (empresa_id,status,chave_reenvio) VALUES (2,'pendente',$1)
ON CONFLICT (empresa_id,chave_reenvio) WHERE chave_reenvio IS NOT NULL DO NOTHING RETURNING id`,[key]);
assert.equal((await retry()).rows.length, 1);
const pending = (await add(2,'pagamento_pendente')).rows[0];
assert.equal(pending.quota_confirmed, false);
await blocked(add(2));
assert.equal((await retry()).rows.length, 0);
await database.query("UPDATE pedidos SET status='cancelado' WHERE id=$1", [pending.id]);
const accepted = (await add(2,'pagamento_pendente')).rows[0];
await database.query("UPDATE pedidos SET status='pendente' WHERE id=$1", [accepted.id]);
await database.query("UPDATE pedidos SET status='cancelado' WHERE id=$1", [accepted.id]);
await blocked(add(2));
assert.equal((await database.query('SELECT count(*)::int AS n FROM pedidos WHERE empresa_id=2 AND quota_confirmed')).rows[0].n,50);
await cycle(2, 'parceria', 0, 30);
assert.notEqual((await add(2)).rows[0].quota_cycle_id, accepted.quota_cycle_id);
await cycle(3, 'start', -1, 29);
await fill(3, 200);
await blocked(add(3));
await cycle(4, 'pro', -31, -1);
await blocked(add(4));
await cycle(4, 'pro', 0, 30);
await fill(4, 250);
assert.equal((await add(4)).rows[0].quota_cycle_id,null);
await database.close();
console.log('OK: migração repetível, loja antiga, 50/51, 200/201, Pro sem cota, expiração, renovação, reenvio e Pix pendente/cancelado/confirmado');
