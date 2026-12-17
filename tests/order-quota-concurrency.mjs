import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';

const dir = await mkdtemp(join(tmpdir(), 'zf-quota-db-'));
const cluster = new EmbeddedPostgres({
  databaseDir: join(dir, 'db'), port: 55437, user: 'quota_test',
  password: randomBytes(24).toString('hex'), persistent: false,
  postgresFlags: ['-h', '127.0.0.1', '-c', 'unix_socket_directories='], autoRehydrateSymlinks: true, onLog: () => {}, onError: console.error,
});
let isRunning = false;
const clients = [];
try {
  await cluster.initialise();
  await cluster.start();
  isRunning = true;
  for (let i=0;i<6;i++) {
    const c=cluster.getPgClient();
    await c.connect();
    clients.push(c);
  }
  const [admin,...workers]=clients;
  await admin.query(`CREATE TABLE empresas(id integer PRIMARY KEY, planos text DEFAULT 'parceria');
    CREATE TABLE pedidos(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, empresa_id integer REFERENCES empresas(id),
        status text, status_pagamento text, origem text, chave_reenvio uuid);
    INSERT INTO empresas (id) VALUES (1), (2), (3);
    CREATE UNIQUE INDEX retries ON pedidos(empresa_id,chave_reenvio) WHERE chave_reenvio IS NOT NULL;`);
  await admin.query(await readFile(new URL('../scripts/order-quota.sql',import.meta.url),'utf-8'));
  const newCycle=async n => (await admin.query(`INSERT INTO zapflash_order_quota_cycles(empresa_id,plan,starts_at,ends_at)
    VALUES($1,'parceria',now()-interval '1 day',now()+interval '29 days') RETURNING id`,[n])).rows[0].id;
  const fill=(n,count)=>admin.query("INSERT INTO pedidos(empresa_id,status) SELECT $1,'pendente' FROM generate_series(1,$2::int)",[n,count]);
  const add=(w,n)=>w.query("INSERT INTO pedidos(empresa_id,status) VALUES($1,'pendente') RETURNING quota_cycle_id",[n]);
  const id=await newCycle(1);
  await fill(1,49);
  const last=await Promise.allSettled(workers.map(w=>add(w,1)));
  assert.equal(last.filter(x=>x.status==='fulfilled').length,1);
  assert.ok(last.filter(x=>x.status==='rejected').every(x=>x.reason.code==='ZQ001'));

  await newCycle(2);
  await fill(2,49);
  const key='7e50903a-5db9-4ced-a194-95c63222a8cd';
  const idem=await Promise.all(workers.map(w=>w.query(`INSERT INTO pedidos(empresa_id,status,chave_reenvio)
    VALUES (2,'pendente',$1) ON CONFLICT (empresa_id,chave_reenvio) WHERE chave_reenvio IS NOT NULL DO NOTHING RETURNING id`,[key])));
  assert.equal(idem.reduce((n,r)=>n+r.rowCount,0),1);

  await admin.query("INSERT INTO zapflash_order_quota_renewals(source_cycle_id,plan,paid_at,payment_ref) VALUES($1,'parceria',now(),'test:renewal')",[id]);
  const next=await Promise.all(workers.map(w=>add(w,1)));
  assert.equal(new Set(next.map(x=>x.rows[0].quota_cycle_id)).size,1);
  assert.notEqual(next[0].rows[0].quota_cycle_id,id);
  assert.equal((await admin.query('SELECT count(*)::int n FROM zapflash_order_quota_cycles WHERE empresa_id=1')).rows[0].n,2);
  assert.equal((await add(admin,3)).rows[0].quota_cycle_id,null);
  console.log('OK: PostgreSQL / cinco conexões: última vaga, reenvio e ativação única; loja antiga preservada');
} finally {
  await Promise.allSettled(clients.map(c=>c.end()));
  try { if (isRunning) await cluster.stop(); } finally { await rm(dir,{recursive:true,force:true}); }
}
