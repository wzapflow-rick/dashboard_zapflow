import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const database = new PGlite();
await database.exec(`
CREATE TABLE empresas (id integer PRIMARY KEY, planos text DEFAULT 'parceria');
CREATE TABLE pedidos (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  empresa_id integer NOT NULL REFERENCES empresas(id),
  status text,
  status_pagamento text,
  origem text,
  chave_reenvio uuid
);
CREATE UNIQUE INDEX pedido_reenvio_key ON pedidos (empresa_id, chave_reenvio) WHERE chave_reenvio IS NOT NULL;
INSERT INTO empresas (id) VALUES (1), (2), (3), (4), (5), (6), (7);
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
assert.equal((await database.query("INSERT INTO pedidos (empresa_id,status,origem) VALUES (2,'pendente','ifood') RETURNING quota_cycle_id")).rows[0].quota_cycle_id,null);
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
await cycle(5, 'parceria', -1, 29);
const cid = (await database.query('SELECT id FROM zapflash_order_quota_cycles WHERE empresa_id=5')).rows[0].id;
await fill(5,40);
await database.query("INSERT INTO zapflash_order_quota_renewals (source_cycle_id,plan,paid_at,payment_ref) VALUES ($1,'parceria',now(),'simulado:1')",[cid]);
assert.equal((await database.query('SELECT zapflash_sync_paid_order_quota(5) AS activated')).rows[0].activated,null);
await fill(5,9);
const finalPending = (await add(5,'pagamento_pendente')).rows[0];
assert.equal(finalPending.quota_cycle_id,cid);
await blocked(add(5));
await database.query("UPDATE pedidos SET status_pagamento='aprovado' WHERE id=$1",[finalPending.id]);
const newOrder = (await add(5)).rows[0];
assert.notEqual(newOrder.quota_cycle_id,cid);
assert.equal((await database.query("SELECT count(*)::int AS n FROM zapflash_order_quota_cycles WHERE empresa_id=5")).rows[0].n,2);
await fill(5,49);
await blocked(add(5));

await cycle(6, 'parceria', -40, -10);
await database.query(`INSERT INTO zapflash_order_quota_renewals (source_cycle_id,plan,paid_at,payment_ref)
SELECT id,'parceria', now()-interval '11 days','simulado:2' FROM zapflash_order_quota_cycles WHERE empresa_id=6`);
await add(6);
assert.equal((await database.query(`SELECT round(extract(epoch FROM (now()-starts_at))/86400)::int AS elapsed
FROM zapflash_order_quota_cycles WHERE empresa_id=6 ORDER BY id DESC LIMIT 1`)).rows[0].elapsed,10);
await cycle(7, 'parceria', -1, 29);
const changeId = (await database.query('SELECT id FROM zapflash_order_quota_cycles WHERE empresa_id=7')).rows[0].id;
await database.query("INSERT INTO zapflash_order_quota_renewals (source_cycle_id,plan,paid_at,payment_ref) VALUES ($1,'start',now(),'simulado:upgrade')",[changeId]);
await fill(7,50);
assert.equal((await database.query('SELECT planos FROM empresas WHERE id=7')).rows[0].planos,'parceria');
await add(7);
assert.equal((await database.query('SELECT planos FROM empresas WHERE id=7')).rows[0].planos,'start');
// A pending Pix frees its slot on cancellation. A late approved status
// does not consume that slot when the order stays cancelled.
await database.query('INSERT INTO empresas (id) VALUES (8)');
await cycle(8, 'parceria', -1, 29);
await fill(8, 49);
const late = (await add(8, 'aguardando_pagamento')).rows[0];
await blocked(add(8));
await database.query("UPDATE pedidos SET status='cancelado' WHERE id=$1", [late.id]);
const previouslyCounted = (await add(8)).rows[0];
await database.query("UPDATE pedidos SET status_pagamento='aprovado' WHERE id=$1", [late.id]);
await database.query("UPDATE pedidos SET status='cancelado' WHERE id=$1", [previouslyCounted.id]);
assert.equal((await database.query('SELECT count(*)::int AS n FROM pedidos WHERE empresa_id=8 AND quota_confirmed')).rows[0].n, 50);
assert.equal((await database.query('SELECT quota_confirmed FROM pedidos WHERE id=$1', [late.id])).rows[0].quota_confirmed, false);
await blocked(add(8));
await database.close();
console.log('OK: migração repetível, loja antiga, 50/51, 200/201, Pro sem cota, expiração, renovação antecipada sem perder saldo, iFood, reenvio e Pix pendente/cancelado/confirmado');
