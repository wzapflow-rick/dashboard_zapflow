/** @jest-environment node */
import {moverEstagioInbox} from './crm-estagio-db';
import {pg} from '@/lib/postgres';
jest.mock('@/lib/postgres',()=>({pg:{getClient:jest.fn()}}));
const path=process.env.ADMIN_WRITES_PGLITE_MODULE;
(path?describe:describe.skip)('stage change against isolated Postgres schema',()=>{
 let db:any;
 beforeAll(async()=>{
  const {PGlite}=require(path!);db=new PGlite();await db.waitReady;
  await db.exec(`CREATE TABLE remarketing_contatos(id integer primary key,estagio text,estagio_desde timestamptz,kanban_ordem integer,updated_at timestamptz,consentimento_status text,automacao_pausada_em timestamptz);
    CREATE TABLE remarketing_fila(id integer primary key,contato_id integer,status text,erro text,enviado_em timestamptz);
    CREATE TABLE remarketing_cadencia_envios(id integer primary key,contato_id integer,fila_id integer,status text);
    CREATE TABLE remarketing_interacoes(id serial primary key,contato_id integer,tipo text,direcao text,autor text,dados jsonb);
    CREATE TABLE remarketing_historico(id serial primary key,contato_id integer,tipo text,descricao text,dados jsonb,created_at timestamptz);
    INSERT INTO remarketing_contatos VALUES(1,'lead_frio',NOW(),4,NOW(),'pendente',NOW());
    INSERT INTO remarketing_fila VALUES(1,1,'pendente',NULL,NULL),(2,1,'enviado',NULL,NOW()),(3,1,'pendente',NULL,NULL);
    INSERT INTO remarketing_cadencia_envios VALUES(1,1,1,'agendado'),(2,1,2,'enviado');`);
  (pg.getClient as jest.Mock).mockResolvedValue({query:async(sql:string,params?:unknown[])=>{const r=await db.query(sql,params??[]);return {rows:r.rows,rowCount:r.rows.length||r.affectedRows||0}},release:()=>{}});
 });
 afterAll(async()=>{await db?.close()});
 test('preserves existing pauses and consent; cancels only unsent cadence, records stage, does not create tags or messages',async()=>{
  expect(await moverEstagioInbox({role:'operator',username:'teste'},1,'lead_morno')).toEqual({alterado:true});
  const {rows:[c]}=await db.query('SELECT * FROM remarketing_contatos');expect(c.estagio).toBe('lead_morno');expect(c.consentimento_status).toBe('pendente');expect(c.automacao_pausada_em).toBeTruthy();
  expect((await db.query('SELECT status FROM remarketing_fila ORDER BY id')).rows.map((r:any)=>r.status)).toEqual(['cancelado','enviado','pendente']);
  expect((await db.query('SELECT status FROM remarketing_cadencia_envios ORDER BY id')).rows.map((r:any)=>r.status)).toEqual(['cancelado','enviado']);
  expect((await db.query('SELECT tipo,autor FROM remarketing_interacoes')).rows).toEqual([{tipo:'estagio_alterado',autor:'teste'}]);
  expect(await moverEstagioInbox({role:'operator',username:'teste'},1,'lead_morno')).toEqual({alterado:false});
  expect((await db.query('SELECT * FROM remarketing_historico')).rows).toHaveLength(1);
 });
});
