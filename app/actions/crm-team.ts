'use server';
import {requireAdminSession} from '@/lib/admin-session';
import {CRM_OPERATOR_COOKIE,CRM_OPERATOR_SCHEMA,createCrmOperatorToken} from '@/lib/crm-operator-session';
import {pg} from '@/lib/postgres';
import {transacaoCRM} from '@/lib/crm-etiquetas';
import {getClientIp} from '@/lib/rate-limit';
import {cookies} from 'next/headers';
import {createHash,randomUUID} from 'node:crypto';
import bcrypt from 'bcryptjs';

export async function listarOperadoresCRM(){
 await requireAdminSession();
 try{
  const [exists]=await pg.raw<{ok:boolean}>("SELECT to_regclass('remarketing_crm_operadores') IS NOT NULL AS ok");
  const operadores=exists?.ok?await pg.raw<{id:string;username:string;active:boolean;created_at:string}>('SELECT id,username,active,created_at::text FROM remarketing_crm_operadores ORDER BY created_at DESC'):[];
  return {success:true as const,operadores};
 }catch{return {success:false as const,error:'Não foi possível carregar a equipe.'}}
}
export async function criarOperadorCRM(username:string,password:string){
 await requireAdminSession();
 const user=username.trim().toLowerCase();
 if(!/^[a-z\d_.-]{3,40}$/.test(user)||password.length<12||Buffer.byteLength(password)>72)return {success:false as const,error:'Usuário de 3–40 caracteres e senha de pelo menos 12 caracteres (máx. 72 bytes).'};
 try{
  const hash=await bcrypt.hash(password,12);
  await transacaoCRM(async client=>{
    const {rows:[exists]}=await client.query<{ok:boolean}>("SELECT to_regclass('remarketing_crm_operadores') IS NOT NULL AND to_regclass('remarketing_crm_login_attempts') IS NOT NULL AS ok");
    if(!exists?.ok)await client.query(CRM_OPERATOR_SCHEMA);
    await client.query('INSERT INTO remarketing_crm_operadores(id,username,password_hash) VALUES($1,$2,$3)',[randomUUID(),user,hash]);
  });
  return {success:true as const};
 }catch{return {success:false as const,error:'Não foi possível criar o acesso. Confira se o usuário já existe e se a migração está disponível.'}}
}
export async function revogarOperadorCRM(id:string){
 await requireAdminSession();
 if(!/^[a-f\d-]{36}$/i.test(id))return {success:false as const,error:'Acesso inválido.'};
 try{const rows=await pg.raw<{id:string}>('UPDATE remarketing_crm_operadores SET active=false,version=version+1 WHERE id=$1 AND active=true RETURNING id',[id]);return rows.length?{success:true as const}:{success:false as const,error:'Acesso não encontrado ou já revogado.'}}
 catch{return {success:false as const,error:'Não foi possível revogar o acesso.'}}
}
export async function loginOperadorCRM(username:string,password:string){
 const generic={success:false as const,error:'Credenciais inválidas ou acesso indisponível.'};
 const user=String(username||'').trim().toLowerCase();
 if(!/^[a-z\d_.-]{3,40}$/.test(user)||typeof password!=='string'||Buffer.byteLength(password)>72)return generic;
 try{
  const ip=await getClientIp();
  const bucket=Math.floor(Date.now()/(15*60*1000));
  const keys=[['u:'+user,5],['ip:'+ip,20]] as const;
  const allowed=await transacaoCRM(async client=>{
   let allow=true;
   // Atomic distributed counters. Database errors fail closed, unlike generic rate limits.
   for(const [name,max] of keys){
    const key=createHash('sha256').update(name).digest('hex');
    const {rows:[r]}=await client.query<{attempts:number}>(`INSERT INTO remarketing_crm_login_attempts(key,bucket,attempts) VALUES($1,$2,1)
      ON CONFLICT(key,bucket) DO UPDATE SET attempts=remarketing_crm_login_attempts.attempts+1 RETURNING attempts`,[key,bucket]);
    if(!r||r.attempts>max)allow=false;
   }
   return allow;
  });
  if(!allowed)return {success:false as const,error:'Muitas tentativas. Aguarde alguns minutos.'};
  const [row]=await pg.raw<{id:string;password_hash:string;active:boolean;version:number}>('SELECT id,password_hash,active,version FROM remarketing_crm_operadores WHERE username=$1',[user]);
  if(!row?.active||!await bcrypt.compare(password,row.password_hash))return generic;
  const token=await createCrmOperatorToken(row.id,row.version);
  (await cookies()).set(CRM_OPERATOR_COOKIE,token,{httpOnly:true,secure:process.env.NODE_ENV==='production',sameSite:'lax',path:'/crm',maxAge:8*3600});
  // Cleanup is bounded by our own temporary login table, not contact records.
  await pg.raw('DELETE FROM remarketing_crm_login_attempts WHERE bucket < $1',[bucket-192]).catch(()=>undefined);
  return {success:true as const};
 }catch{return generic;}
}
export async function logoutOperadorCRM(){(await cookies()).set(CRM_OPERATOR_COOKIE,'',{httpOnly:true,secure:process.env.NODE_ENV==='production',sameSite:'lax',path:'/crm',maxAge:0});return {success:true as const};}
