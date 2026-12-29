/** @jest-environment node */
import { pg } from '@/lib/postgres';
import { aplicarEtiquetaCRM, SCHEMA_ETIQUETAS_CRM, validarPassos } from './crm-etiquetas';
import { salvarEtiquetaCRM, getRegrasEtiqueta } from '@/app/actions/crm';
import { removeEtiquetaFromContato, getContatos } from '@/app/actions/remarketing';
import { aprovarEnvio } from '@/app/actions/funil';
jest.mock('@/lib/admin-session',()=>({requireAdminSession:jest.fn(async()=>({username:'qa'}))}));
jest.mock('@/lib/postgres',()=>({pg:{getClient:jest.fn(),raw:jest.fn(),create:jest.fn()}}));
jest.mock('@/lib/remarketing-dispatch',()=>({despacharFila:jest.fn()}));

const modulePath=process.env.ADMIN_WRITES_PGLITE_MODULE;
const suite=modulePath?describe:describe.skip;
suite('CRM isolated database',()=>{
  let db: any;
  beforeAll(async()=>{
    const {PGlite}=require(modulePath!);
    db=new PGlite();await db.waitReady;
    await db.exec(`
      CREATE TABLE remarketing_contatos(id serial PRIMARY KEY,nome text,telefone text,ativo boolean DEFAULT true,bloqueado boolean DEFAULT false,opt_out_em timestamptz,consentimento_status text,automacao_pausada_em timestamptz,estagio text DEFAULT 'lead_morno',contato_inicial_em timestamptz,ultima_interacao timestamptz);
      CREATE TABLE remarketing_etiquetas(id serial PRIMARY KEY,nome text,cor text,ativo boolean DEFAULT true,ordem integer DEFAULT 0);
      CREATE TABLE remarketing_contatos_etiquetas(contato_id integer REFERENCES remarketing_contatos(id),etiqueta_id integer REFERENCES remarketing_etiquetas(id) ON DELETE CASCADE,adicionado_em timestamptz,origem text,PRIMARY KEY(contato_id,etiqueta_id));
      CREATE TABLE remarketing_categorias(id serial PRIMARY KEY,nome text);
      CREATE TABLE remarketing_contatos_categorias(contato_id integer,categoria_id integer);
      CREATE TABLE remarketing_mensagens(id serial PRIMARY KEY,conteudo text,ativo boolean DEFAULT true,tipo_midia text DEFAULT 'texto',midia_url text);
      CREATE TABLE remarketing_fila(id serial PRIMARY KEY,contato_id integer,mensagem_id integer,categoria_id integer,tipo_dor_id integer,prioridade integer,conteudo_final text,tipo_midia text,midia_url text,agendado_para timestamptz,status text,tentativas integer,max_tentativas integer,created_at timestamptz,enviado_em timestamptz,erro text);
    `);
    const query=async(sql:string,params?:unknown[])=>{
      if(sql===SCHEMA_ETIQUETAS_CRM){await db.exec(sql);return {rows:[],rowCount:0};}
      const r=await db.query(sql,params??[]);return {rows:r.rows,rowCount:r.rows.length || r.affectedRows || 0};
    };
    (pg.getClient as jest.Mock).mockResolvedValue({query,release:()=>{}});
    (pg.raw as jest.Mock).mockImplementation(async (sql,params)=>(await query(sql,params)).rows);
  });
  afterAll(async()=>{await db?.close()});
  beforeEach(async()=>{
    await db.exec(`TRUNCATE remarketing_contatos,remarketing_etiquetas,remarketing_mensagens,remarketing_fila RESTART IDENTITY CASCADE;
      INSERT INTO remarketing_contatos(nome,telefone,consentimento_status) VALUES ('Ana','5511980000000','concedido'),('Bia','5511980000001','pendente'),('Caio','5511980000002','revogado');
      INSERT INTO remarketing_mensagens(conteudo) VALUES ('Oi {{nome}}'),('Retorno {{telefone}}');`);
  });
  const config=()=>salvarEtiquetaCRM({nome:'Interessado',cor:'#22c55e',ativo:true,automacaoAtiva:true,passos:[{mensagem_id:1,horas:2,modo:'auto'},{mensagem_id:2,horas:24,modo:'aprovacao'}]});
  test('migration additive; configure tag without sending, assign schedules template and deduplicates',async()=>{
    expect(await getRegrasEtiqueta()).toMatchObject({success:true,regras:[]});
    const res=await config();expect(res.success).toBe(true);
    expect((await db.query('SELECT * FROM remarketing_fila')).rows).toHaveLength(0);
    expect(await aplicarEtiquetaCRM(1,res.id!)).toMatchObject({agendados:2});
    expect(await aplicarEtiquetaCRM(1,res.id!)).toMatchObject({agendados:0});
    const {rows}=await db.query('SELECT * FROM remarketing_fila ORDER BY id');
    expect(rows.map((r:any)=>r.status)).toEqual(['pendente','aguardando_aprovacao']);
    expect(rows[0].conteudo_final).toContain('Oi Ana');
    expect(rows[0].conteudo_final).not.toContain('Responda SAIR');
    expect(new Date(rows[0].agendado_para).getTime()-Date.now()).toBeGreaterThan(7_000_000);
    expect((await getContatos(1,50,'',{etiquetaId:res.id})).pagination?.total).toBe(1);
    expect((await getRegrasEtiqueta()).regras?.[0].passos).toHaveLength(2);
  });
  test('inbox must confirm active automation before associating the tag, rollback leaves no queue or association',async()=>{
    const res=await config();expect(res.success).toBe(true);
    await expect(aplicarEtiquetaCRM(1,res.id!,false)).rejects.toThrow('Confirme antes de aplicar');
    expect((await db.query('SELECT * FROM remarketing_contatos_etiquetas')).rows).toHaveLength(0);
    expect((await db.query('SELECT * FROM remarketing_fila')).rows).toHaveLength(0);
    expect(await aplicarEtiquetaCRM(1,res.id!,true)).toMatchObject({agendados:2});
  });
  test('no consent uses approval; revoked only organizes; remove cancels future unsent entries',async()=>{
    const res=await config();
    expect(await aplicarEtiquetaCRM(2,res.id!)).toMatchObject({agendados:2});
    expect(await aplicarEtiquetaCRM(3,res.id!)).toMatchObject({agendados:0,aviso:expect.any(String)});
    expect((await db.query('SELECT status FROM remarketing_fila')).rows).toEqual([{status:'aguardando_aprovacao'},{status:'aguardando_aprovacao'}]);
    const {rows:[first]}=await db.query('SELECT * FROM remarketing_fila ORDER BY id');
    expect(await aprovarEnvio(first.id)).toMatchObject({success:true}); // first contact is eligible only through existing dispatch safeguards
    expect(await removeEtiquetaFromContato(2,res.id!)).toMatchObject({success:true});
    expect((await db.query('SELECT status FROM remarketing_fila')).rows).toEqual([{status:'cancelado'},{status:'cancelado'}]);
    expect((await db.query('SELECT * FROM remarketing_contatos_etiquetas WHERE contato_id=3')).rows).toHaveLength(1);
  });
  test('approval preserves future date; disable cancels pending but never sent history',async()=>{
    const res=await config();await aplicarEtiquetaCRM(1,res.id!);
    const {rows:[f]}=await db.query("SELECT * FROM remarketing_fila WHERE status='aguardando_aprovacao'");
    expect(await aprovarEnvio(f.id)).toMatchObject({success:true});
    const {rows:[approved]}=await db.query('SELECT * FROM remarketing_fila WHERE id=$1',[f.id]);
    expect(approved.status).toBe('pendente');expect(approved.agendado_para).toEqual(f.agendado_para);
    await db.query("UPDATE remarketing_fila SET status='enviado',enviado_em=NOW() WHERE id=$1",[f.id]);
    expect(await salvarEtiquetaCRM({id:res.id,nome:'Interessado',cor:'#22c55e',ativo:true,automacaoAtiva:false,passos:[]})).toMatchObject({success:true});
    expect((await db.query('SELECT status FROM remarketing_fila ORDER BY id')).rows).toEqual([{status:'cancelado'},{status:'enviado'}]);
  });
});
test('invalid or duplicate tag automation steps are rejected',()=>{
  expect(()=>validarPassos([{mensagem_id:1,horas:-1,modo:'auto'}])).toThrow();
  expect(()=>validarPassos([{mensagem_id:1,horas:1,modo:'auto'},{mensagem_id:1,horas:1,modo:'aprovacao'}])).toThrow();
});
