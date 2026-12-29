import { pg } from '@/lib/postgres';
import { transacaoCRM } from '@/lib/crm-etiquetas';
import type { CrmAccess } from '@/lib/crm-operator-session';
import { ASSIGN_EVENT, RETURN_EVENT, EMPTY_ATENDIMENTO, parseAtendimentoEvent, type AtendimentoMeta, type AtendimentoResponsavel, type AtendimentoRetorno } from '@/lib/crm-atendimento';

export const accessKey = (access: CrmAccess) => access.role === 'admin' ? 'admin' : `operator:${access.username}`;
export async function listarResponsaveis(access: CrmAccess): Promise<AtendimentoResponsavel[]> {
  const [exists] = await pg.raw<{ok:boolean}>("SELECT to_regclass('remarketing_crm_operadores') IS NOT NULL AS ok");
  const team = exists?.ok ? await pg.raw<{username:string}>('SELECT username FROM remarketing_crm_operadores WHERE active=true ORDER BY username') : [];
  return [{key:'admin',nome:'Administrador'}, ...team.map(o=>({key:`operator:${o.username}`,nome:o.username}))];
}
export async function carregarAtendimento(): Promise<Map<number,AtendimentoMeta>> {
  // Only the most recent internal event per contact and field is used. Existing message records remain untouched.
  const rows=await pg.raw<{contato_id:number;tipo:string;dados:unknown}>(`SELECT DISTINCT ON (contato_id,tipo) contato_id,tipo,dados
    FROM remarketing_interacoes WHERE tipo IN ($1,$2) ORDER BY contato_id,tipo,created_at DESC,id DESC`,[ASSIGN_EVENT,RETURN_EVENT]);
  const map=new Map<number,AtendimentoMeta>();
  for (const row of rows) map.set(row.contato_id,{...(map.get(row.contato_id)??EMPTY_ATENDIMENTO),...parseAtendimentoEvent(row.tipo,row.dados)});
  return map;
}
export async function registrarMetaAtendimento(access:CrmAccess, leadId:number, tipo:typeof ASSIGN_EVENT|typeof RETURN_EVENT, dados:{responsavel:AtendimentoResponsavel|null}|{retorno:AtendimentoRetorno|null}) {
  if (!Number.isSafeInteger(leadId)||leadId<1) throw new Error('Lead inválido.');
  await transacaoCRM(async client=>{
    const {rows}=await client.query('SELECT id FROM remarketing_contatos WHERE id=$1 FOR UPDATE',[leadId]);
    if (!rows.length) throw new Error('Lead não encontrado.');
    await client.query(`INSERT INTO remarketing_interacoes(contato_id,tipo,direcao,dados,autor) VALUES($1,$2,'interna',$3::jsonb,$4)`,[leadId,tipo,JSON.stringify(dados),access.username]);
  });
}
