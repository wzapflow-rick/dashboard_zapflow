import {transacaoCRM} from './crm-etiquetas';
import {FUNIL_ESTAGIOS,type FunilEstagio} from './funil-config';
import type {CrmAccess} from './crm-operator-session';

/** Same existing lead stage, not a duplicate tag. Changes are explicit; never sends or resumes automations. */
export async function moverEstagioInbox(access:CrmAccess,id:number,estagio:FunilEstagio){
 if(!Number.isSafeInteger(id)||id<1||!FUNIL_ESTAGIOS.includes(estagio))throw new Error('Etapa ou contato inválido.');
 return transacaoCRM(async client=>{
  const {rows:[lead]}=await client.query<{estagio:string}>('SELECT estagio FROM remarketing_contatos WHERE id=$1 FOR UPDATE',[id]);
  if(!lead)throw new Error('Lead não encontrado.');
  if(lead.estagio===estagio)return {alterado:false};
  // Cancel only unsent cadence work before changing the stage. Existing consent and pause flags stay intact.
  await client.query(`UPDATE remarketing_fila f SET status='cancelado',erro='Etapa alterada manualmente'
    WHERE f.id IN (SELECT e.fila_id FROM remarketing_cadencia_envios e WHERE e.contato_id=$1 AND e.status='agendado')
    AND f.contato_id=$1 AND f.status IN ('pendente','aguardando_aprovacao') AND f.enviado_em IS NULL`,[id]);
  await client.query("UPDATE remarketing_cadencia_envios SET status='cancelado' WHERE contato_id=$1 AND status='agendado'",[id]);
  await client.query('UPDATE remarketing_contatos SET estagio=$2,estagio_desde=NOW(),kanban_ordem=0,updated_at=NOW() WHERE id=$1',[id,estagio]);
  await client.query(`INSERT INTO remarketing_interacoes(contato_id,tipo,direcao,autor,dados) VALUES($1,'estagio_alterado','interna',$2,$3::jsonb)`,[id,access.username,JSON.stringify({de:lead.estagio,para:estagio,motivo:'manual_crm'})]);
  await client.query(`INSERT INTO remarketing_historico(contato_id,tipo,descricao,dados,created_at) VALUES($1,'funil_mover',$2,$3::jsonb,NOW())`,[id,`Movido de "${lead.estagio}" para "${estagio}"`,JSON.stringify({de:lead.estagio,para:estagio})]);
  return {alterado:true};
 });
}
