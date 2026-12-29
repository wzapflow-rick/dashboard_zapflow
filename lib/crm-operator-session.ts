import {cookies} from 'next/headers';
import {encrypt,decrypt} from './session';
import {readAdminSession} from './admin-session';
import {pg} from './postgres';

export const CRM_OPERATOR_COOKIE='crm_operator_session';
export type CrmAccess={username:string;role:'admin'|'operator'};
export async function readCrmAccess():Promise<CrmAccess|null>{
  const admin=await readAdminSession();
  if(admin)return {username:admin.username,role:'admin'};
  const token=(await cookies()).get(CRM_OPERATOR_COOKIE)?.value;
  if(!token)return null;
  const payload=await decrypt(token);
  if(payload?.scope!=='crm_operator'||typeof payload.id!=='string'||!Number.isSafeInteger(payload.version))return null;
  try{
    const [row]=await pg.raw<{username:string;active:boolean;version:number}>('SELECT username,active,version FROM remarketing_crm_operadores WHERE id=$1',[payload.id]);
    return row?.active&&row.version===payload.version?{username:row.username,role:'operator'}:null;
  }catch{return null;}
}
export async function requireCrmAccess(){const s=await readCrmAccess();if(!s)throw new Error('Não autorizado');return s;}
export async function createCrmOperatorToken(id:string,version:number){return encrypt({scope:'crm_operator',id,version});}
export const CRM_OPERATOR_SCHEMA=`
CREATE TABLE IF NOT EXISTS remarketing_crm_operadores (
 id uuid PRIMARY KEY, username text NOT NULL UNIQUE, password_hash text NOT NULL,
 active boolean NOT NULL DEFAULT true, version integer NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS remarketing_crm_login_attempts (
 key text NOT NULL, bucket bigint NOT NULL, attempts integer NOT NULL DEFAULT 1, PRIMARY KEY(key,bucket)
);
`;
