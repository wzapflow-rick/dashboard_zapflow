'use server';
import { requireCrmAccess } from '@/lib/crm-operator-session';
import { aplicarEtiquetaCRM,cancelarEnviosEtiqueta } from '@/lib/crm-etiquetas';
import { getMensagens } from '@/app/actions/remarketing';
import { getRegrasEtiqueta } from '@/app/actions/crm';
import { concluirAtendimentoContato } from '@/lib/crm-interacoes';
import { pg } from '@/lib/postgres';
import { CRM_INSTANCE, detectarOptOut, removerRodapeOptOut, chaveTelefone, travarRemetente, buscarContatosDoRemetente } from '@/lib/crm-consentimento';
import { transacaoCRM } from '@/lib/crm-etiquetas';
import { directJid, telefoneJid, inboxConnection, inboxChats, inboxMessages, inboxEvo, verificarNumero, evoDate, type InboxChat } from '@/lib/crm-inbox-evolution';
import { NOTE_CATEGORIES, type InboxLead, type InboxRow, type InboxNote, type NoteCategory, type ConversationMessage } from '@/lib/crm-inbox-types';
import { accessKey, listarResponsaveis, carregarAtendimento, registrarMetaAtendimento } from '@/lib/crm-atendimento-db';
import { ASSIGN_EVENT, RETURN_EVENT, EMPTY_ATENDIMENTO, matchesAtendimento, type AtendimentoFilter } from '@/lib/crm-atendimento';
import {FUNIL_ESTAGIOS,type FunilEstagio} from '@/lib/funil-config';
import {moverEstagioInbox} from '@/lib/crm-estagio-db';
import { avaliarRespostaEvolution } from '@/lib/whatsapp-jid';
import { validarMidiaCrm,payloadMidiaCrm } from '@/lib/crm-media-server';
import type { CrmAttachmentInput } from '@/lib/crm-media-types';

const SELECT_LEADS = `SELECT c.id,c.remote_jid,c.nome,c.telefone,c.estagio,c.ativo,c.bloqueado,c.consentimento_status,
 c.opt_out_em::text,c.automacao_pausada_em::text,c.atendimento_pendente_em::text,c.ultima_interacao::text,
 COALESCE((SELECT json_agg(json_build_object('id',e.id,'nome',e.nome,'cor',e.cor) ORDER BY e.ordem,e.id)
 FROM remarketing_contatos_etiquetas ce JOIN remarketing_etiquetas e ON e.id=ce.etiqueta_id WHERE ce.contato_id=c.id),'[]'::json) AS etiquetas
 FROM remarketing_contatos c`;
const err=(e:unknown)=>e instanceof Error && !('code' in e)?e.message:'Não foi possível concluir a operação.';
function phoneKey(v:string|null|undefined){return chaveTelefone(v) || (v?.replace(/\D/g,'')||null)}
function sameLead(lead:Pick<InboxLead,'remote_jid'|'telefone'>, jid:string, alias?:string|null) {
  if(lead.remote_jid===jid||lead.remote_jid===alias)return true;
  const phone=telefoneJid(jid)||telefoneJid(alias);
  return !!phone&&!!lead.telefone&&phoneKey(lead.telefone)===phoneKey(phone);
}
export async function getInbox(options:{search?:string;filter?:AtendimentoFilter;responsavel?:string;etiqueta?:number;estagio?:FunilEstagio;page?:number}={}) {
  const access=await requireCrmAccess();
  const [connection,chats,leads,meta,team]=await Promise.allSettled([inboxConnection(),inboxChats(),pg.raw<InboxLead>(SELECT_LEADS+' ORDER BY c.ultima_interacao DESC NULLS LAST,c.id DESC'),carregarAtendimento(),listarResponsaveis(access)]);
  if(leads.status==='rejected')return {success:false as const,error:'Não foi possível carregar os contatos do CRM.'};
  const state=connection.status==='fulfilled'?connection.value:'unknown';
  const providerWarning=chats.status==='rejected'?'Não foi possível sincronizar as conversas do WhatsApp. Exibindo contatos cadastrados.':null;
  const allChats:InboxChat[]=chats.status==='fulfilled'?chats.value:[];
  const byJid=new Map<string,InboxLead>(),byPhone=new Map<string,InboxLead>();
  // Preserve existing opt-out record when duplicates exist.
  for(const l of leads.value){const old=byJid.get(l.remote_jid);if(!old||l.opt_out_em)byJid.set(l.remote_jid,l);
    const k=phoneKey(l.telefone);if(k&&(!byPhone.has(k)||l.opt_out_em))byPhone.set(k,l);}
  const rows:InboxRow[]=[],matched=new Set<number>(),chatJids=new Set<string>();
  for(const c of allChats){
    if(chatJids.has(c.jid)||c.alias&&chatJids.has(c.alias))continue;
    chatJids.add(c.jid);if(c.alias)chatJids.add(c.alias);
    const k=phoneKey(c.telefone),lead=byJid.get(c.jid)||(c.alias?byJid.get(c.alias):undefined)||(k?byPhone.get(k):undefined)||null;
    if(lead)matched.add(lead.id);
    rows.push({...c,nome:lead?.nome||c.nome,lead});
  }
  for(const lead of leads.value){
    if(matched.has(lead.id)||!directJid(lead.remote_jid)||chatJids.has(lead.remote_jid))continue;
    chatJids.add(lead.remote_jid);
    rows.push({jid:lead.remote_jid,alias:null,nome:lead.nome,telefone:lead.telefone||telefoneJid(lead.remote_jid),preview:'',at:evoDate(lead.ultima_interacao),unread:0,fromMe:false,lead});
  }
  const mine=accessKey(access), now=Date.now();
  for(const row of rows) row.atendimento=(row.lead&&meta.status==='fulfilled'?meta.value.get(row.lead.id):undefined)??EMPTY_ATENDIMENTO;
  const counts={unread:rows.filter(r=>r.unread>0).length,reply:rows.filter(r=>matchesAtendimento(r,'reply',mine,now)).length,due:rows.filter(r=>matchesAtendimento(r,'due',mine,now)).length};
  const filter=options.filter||'all', search=(options.search||'').trim().toLocaleLowerCase('pt-BR').slice(0,150);
  const filtered=rows.filter(r=>matchesAtendimento(r,filter,mine,now)&&
    (!options.responsavel||r.atendimento?.responsavel?.key===options.responsavel)&&
    (!options.etiqueta||r.lead?.etiquetas.some(e=>e.id===options.etiqueta))&&
    (!options.estagio||r.lead?.estagio===options.estagio)&&
    (!search||[r.nome,r.telefone,r.preview].some(v=>v?.toLocaleLowerCase('pt-BR').includes(search))));
  filtered.sort((a,b)=>filter==='return'||filter==='due'?String(a.atendimento?.retorno?.em||'').localeCompare(String(b.atendimento?.retorno?.em||'')):String(b.at||'').localeCompare(String(a.at||'')));
  const page=Number.isSafeInteger(options.page)&&options.page!>0?Math.min(options.page!,10000):1;
  return {success:true as const,state,providerWarning,metaWarning:meta.status==='rejected'||team.status==='rejected'?'Não foi possível carregar os dados de atendimento.':null,team:team.status==='fulfilled'?team.value:[],mine,counts,rows:filtered.slice((page-1)*60,page*60),total:filtered.length,page,pages:Math.ceil(filtered.length/60)};
}

async function saveLead(jid:string,phone:string|null,nome:string|null):Promise<InboxLead> {
  const chave=phoneKey(phone);
  return transacaoCRM(async client=>{
    await travarRemetente(client,chave,jid);
    const jids=[jid];if(phone&&phone.length>=10)jids.push(phone+'@s.whatsapp.net');
    const encontrados=await buscarContatosDoRemetente(client,jids,chave);
    const match=encontrados.find(x=>x.opt_out_em)||encontrados.find(x=>x.remote_jid===jid)||encontrados[0];
    let id=match?.id;
    if(!id){
      const r=await client.query<{id:number}>(`INSERT INTO remarketing_contatos(remote_jid,telefone,nome,origem,estagio,estagio_desde,kanban_ordem,score,ativo,bloqueado,consentimento_status,created_at,updated_at)
        VALUES($1,$2,$3,'crm_manual','lead_frio',NOW(),0,50,true,false,'pendente',NOW(),NOW()) RETURNING id`,[jid,phone||'',nome]);id=r.rows[0].id;
    } else if(nome) await client.query('UPDATE remarketing_contatos SET nome=COALESCE(NULLIF(nome,\'\'),$2),updated_at=NOW() WHERE id=$1',[id,nome]);
    const result=await client.query<InboxLead>(SELECT_LEADS+' WHERE c.id=$1',[id]);
    return result.rows[0];
  });
}
export async function adicionarProspecto(input:{telefone:string;nome?:string}) {
  await requireCrmAccess();
  try {
    if(await inboxConnection()!=='open')return {success:false as const,error:'Conecte o WhatsApp da ZapFlow antes de validar o telefone.'};
    const verified=await verificarNumero(input.telefone);
    const lead=await saveLead(verified.jid,verified.telefone,input.nome?.trim().slice(0,160)||null);
    return {success:true as const,lead,jid:verified.jid};
  }catch(e){return {success:false as const,error:err(e)}}
}
export async function salvarConversaComoLead(jid:string) {
  await requireCrmAccess();
  try {
    if(!directJid(jid))throw new Error('Conversa inválida.');
    const chats=await inboxChats(),chat=chats.find(c=>c.jid===jid||c.alias===jid);
    if(!chat)throw new Error('Não foi possível confirmar a conversa no WhatsApp. Atualize a lista.');
    const lead=await saveLead(chat.jid,chat.telefone,chat.nome);
    return {success:true as const,lead,jid:chat.jid};
  }catch(e){return {success:false as const,error:err(e)}}
}

export async function getConversaInbox(jid:string,leadId?:number,page=1):Promise<{success:true;messages:ConversationMessage[];hasMore:boolean;warning:string|null}|{success:false;error:string}> {
  await requireCrmAccess();
  if(!directJid(jid)||!Number.isSafeInteger(page)||page<1||page>1000) return {success:false as const,error:'Conversa inválida.'};
  // Provider and DB reads are independent. Do not wait for Evolution before starting the
  // local history query; avoid loading the lead's labels on every chat refresh.
  const remotePromise=inboxMessages(jid,page).then(x=>({ok:true as const,...x})).catch(()=>({ok:false as const,messages:[],hasMore:false}));
  const localPromise=(async()=>{
    if(!leadId||page!==1)return [];
    try{
      const [lead]=await pg.raw<Pick<InboxLead,'remote_jid'|'telefone'>>('SELECT remote_jid,telefone FROM remarketing_contatos WHERE id=$1',[leadId]);
      if(!lead||!sameLead(lead,jid))return [];
      return await pg.raw<{id:string;message_id:string|null;direcao:string;tipo:string;conteudo:string|null;dados:Record<string,any>;created_at:string;autor:string|null}>(`
          SELECT id::text,message_id,direcao,tipo,conteudo,dados,created_at::text,autor FROM remarketing_interacoes
          WHERE contato_id=$1 AND ((instancia=$2 AND tipo IN ('mensagem_recebida','mensagem_enviada')) OR instancia='crm_manual')
          ORDER BY created_at DESC,id DESC LIMIT 200`,[leadId,CRM_INSTANCE]);
    }catch{return []}
  })();
  const [remote,records]=await Promise.all([remotePromise,localPromise]);
  const seen=new Set(remote.messages.map(m=>m.id));
  const local:ConversationMessage[]=records.flatMap(r=>{
    const providerId=r.dados?.provider_id || r.message_id;
    if(providerId&&seen.has(providerId)||r.tipo==='envio_manual_falhou')return [];
    if(providerId)seen.add(providerId);
    return [{id:providerId||'local:'+r.id,jid,alias:null,fromMe:r.direcao==='saida'||r.tipo.startsWith('envio_manual'),text:r.conteudo||'Mensagem registrada',kind:r.dados?.tipo_midia||'texto',at:evoDate(r.created_at),status:r.dados?.estado||null,media:!!r.dados?.provider_id&&['Imagem','Vídeo','Áudio'].includes(r.dados?.tipo_midia),local:true,autor:r.autor,pending:r.tipo==='envio_manual_pendente',uncertain:r.tipo==='envio_manual_incerto'}];
  });
  return {success:true as const,messages:[...remote.messages,...local].sort((a,b)=>String(a.at||'').localeCompare(String(b.at||''))),hasMore:remote.hasMore,warning:remote.ok?null:'Não foi possível ler o WhatsApp agora. Exibindo apenas o histórico registrado no CRM.'};
}
export async function getMidiaInbox(jid:string,id:string) {
  await requireCrmAccess();
  try {
    if(!directJid(jid)||typeof id!=='string'||id.length>150)throw new Error('Mensagem inválida.');
    const res=await inboxMessages(jid,1,10,id);
    const msg=res.messages.find(m=>m.id===id&&m.media);
    if(!msg)throw new Error('Mídia não disponível nesta conversa.');
    const data=await inboxEvo('/chat/getBase64FromMediaMessage',{message:{key:{id:msg.id,remoteJid:msg.jid,fromMe:msg.fromMe}},convertToMp4:false});
    const mime=String(data.mimetype||data.mimeType||'').split(';')[0].toLowerCase();
    const base64=typeof data.base64==='string'?data.base64:'';
    if(!/^(image\/(jpeg|png|webp|gif)|audio\/(mpeg|ogg|mp4|aac|wav|webm)|video\/mp4|application\/pdf)$/.test(mime)||!base64||base64.length>4_200_000||!/^[A-Za-z0-9+/=]+$/.test(base64))throw new Error('Arquivo indisponível ou muito grande. Abra-o no WhatsApp.');
    return {success:true as const,mime,base64};
  }catch(e){return {success:false as const,error:err(e)}}
}

export async function getNotasInbox(leadId?:number,categoria?:NoteCategory) {
  await requireCrmAccess();
  try{
    if(leadId!==undefined&&(!Number.isSafeInteger(leadId)||leadId<1))throw new Error('Contato inválido.');
    if(categoria&&!NOTE_CATEGORIES.includes(categoria))throw new Error('Categoria inválida.');
    const notas=await pg.raw<InboxNote>(`
      SELECT i.id::text,i.contato_id,i.dados->>'categoria' AS categoria,i.conteudo,i.autor,i.created_at::text,c.nome AS contato_nome,c.telefone AS contato_telefone
        FROM remarketing_interacoes i JOIN remarketing_contatos c ON c.id=i.contato_id
       WHERE i.tipo='nota_crm' AND ($1::integer IS NULL OR c.id=$1) AND ($2::text IS NULL OR i.dados->>'categoria'=$2)
       ORDER BY i.created_at DESC,i.id DESC LIMIT 300`,[leadId??null,categoria??null]);
    return {success:true as const,notas};
  }catch(e){return {success:false as const,error:err(e)}}
}
export async function adicionarNotaInbox(leadId:number,categoria:NoteCategory,conteudo:string) {
  const session=await requireCrmAccess();
  try{
    const texto=conteudo.trim();
    if(!Number.isSafeInteger(leadId)||leadId<1||!NOTE_CATEGORIES.includes(categoria)||!texto||texto.length>2000)throw new Error('Informe o contato, categoria e uma nota de até 2.000 caracteres.');
    const rows=await pg.raw<{id:string}>(`INSERT INTO remarketing_interacoes(contato_id,tipo,direcao,conteudo,dados,autor)
      SELECT id,'nota_crm','interna',$2,$3::jsonb,$4 FROM remarketing_contatos WHERE id=$1 RETURNING id::text`,[leadId,texto,JSON.stringify({categoria}),session.username]);
    return rows.length?{success:true as const}:{success:false as const,error:'Contato não encontrado.'};
  }catch(e){return {success:false as const,error:err(e)}}
}

export async function atualizarLeadInbox(id:number,nome:string) {
  await requireCrmAccess();
  try {
    if(!Number.isSafeInteger(id)||id<1||!nome.trim()||nome.length>160)throw new Error('Informe um nome válido.');
    const rows=await pg.raw<{id:number}>('UPDATE remarketing_contatos SET nome=$2,updated_at=NOW() WHERE id=$1 RETURNING id',[id,nome.trim()]);
    return rows.length?{success:true as const}:{success:false as const,error:'Contato não encontrado.'};
  }catch(e){return {success:false as const,error:err(e)}}
}

// Manual single-message composer. Never sends on load, never accepts an instance from client.
// Each request is durable and at-most-once, with a distinct record for uncertain delivery.
export async function enviarMensagemInbox(input:{leadId:number;jid:string;texto:string;requestId:string;midia?:CrmAttachmentInput}) {
  const session=await requireCrmAccess();
  const {leadId,jid,requestId}=input;
  const texto=typeof input.texto==='string'?removerRodapeOptOut(input.texto).trim():'';
  if(!directJid(jid)||!Number.isSafeInteger(leadId)||(!texto&&!input.midia)||texto.length>4000||!/^([a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12})$/i.test(requestId))return {success:false as const,error:'Mensagem ou destinatário inválido.'};
  let claimId:string|null=null;
  let postStarted=false;
  const started=Date.now();let beforePost=0,afterPost=0;
  try {
    const midia=input.midia===undefined?null:validarMidiaCrm(input.midia);
    if(midia?.kind==='Áudio'&&texto)throw new Error('Envie a mensagem de texto separadamente do áudio.');
    const [connection,[pre]]=await Promise.all([
      inboxConnection(),pg.raw<InboxLead>('SELECT id,remote_jid,telefone,consentimento_status FROM remarketing_contatos WHERE id=$1',[leadId])
    ]);
    if(connection!=='open')throw new Error('WhatsApp da ZapFlow desconectado.');
    if(!pre)throw new Error('Salve o lead antes de enviar.');
    let target=jid;
    // Reuse the same provider snapshot if an alternate JID needs validation.
    let chatsPromise:ReturnType<typeof inboxChats>|undefined;
    const chats=()=>chatsPromise??(chatsPromise=inboxChats());
    if(!sameLead(pre,jid)){
      const chat=(await chats()).find(c=>c.jid===jid||c.alias===jid);
      if(!chat||!sameLead(pre,chat.jid,chat.alias))throw new Error('O destinatário não corresponde ao contato cadastrado.');
    }
    // Independent network reads are concurrent. Keep all destination, opt-out,
    // and first-contact checks before the durable claim and the single send.
    const [verifiedTarget,historico]=await Promise.all([
      (async()=>{
        if(jid.endsWith('@s.whatsapp.net')){
          const verified=await verificarNumero(telefoneJid(jid)!);
          if(phoneKey(verified.telefone)!==phoneKey(telefoneJid(jid)))throw new Error('O WhatsApp retornou outro número; confira o contato.');
          return verified.jid;
        }
        if(!(await chats()).some(c=>c.jid===jid||c.alias===jid))throw new Error('Não foi possível confirmar essa conversa.');
        return jid;
      })(),
      pre.consentimento_status!=='concedido'
        ? inboxMessages(jid,1,50).then(r=>r.messages).catch(()=>null)
        : Promise.resolve(null)
    ]);
    target=verifiedTarget;
    const entradas=historico?.filter(m=>!m.fromMe&&m.kind!=='outro'&&m.at!==null)??[];
    const respostaRecebida=entradas.some(m=>!!m.text.trim()&&!detectarOptOut(m.text));
    if(entradas.some(m=>detectarOptOut(m.text)))throw new Error('O número solicitou descadastro.');
    const claimed=await transacaoCRM(async client=>{
      await travarRemetente(client,phoneKey(pre.telefone),pre.remote_jid);
      const {rows:[c]}=await client.query<InboxLead&{contato_inicial_em:string|null}>(`SELECT * FROM remarketing_contatos WHERE id=$1 FOR UPDATE`,[leadId]);
      if(!c||!c.ativo||c.bloqueado||c.opt_out_em||c.consentimento_status==='revogado')throw new Error('Contato bloqueado, inativo ou descadastrado.');
      if(c.remote_jid!==pre.remote_jid||c.telefone!==pre.telefone)throw new Error('Contato atualizado. Abra a conversa novamente.');
      const ids=await buscarContatosDoRemetente(client,[c.remote_jid,target],phoneKey(c.telefone));
      if(ids.some(x=>x.opt_out_em))throw new Error('O número solicitou descadastro.');
      const existing=await client.query('SELECT id FROM remarketing_interacoes WHERE contato_id=$1 AND instancia=\'crm_manual\' AND message_id=$2',[leadId,requestId]);
      if(existing.rows.length)throw new Error('Esta tentativa já foi registrada. Confira a conversa antes de repetir.');
      const pendente=c.consentimento_status!=='concedido';
      // Preserve the limit on unsolicited approaches; allow a real conversation to
      // continue without requiring the contact to reply again after every message.
      if(pendente&&c.contato_inicial_em&&!respostaRecebida)
        throw new Error('Aguarde uma resposta do contato antes de enviar outra abordagem.');
      const first=pendente&&!c.contato_inicial_em;
      // No implicit footer on any CRM send. Never store the attachment bytes.
      const conteudo=texto||midia?.kind||'';
      const result=await client.query<{id:string}>(`INSERT INTO remarketing_interacoes(contato_id,tipo,direcao,instancia,message_id,conteudo,dados,autor)
        VALUES($1,'envio_manual_pendente','saida','crm_manual',$2,$3,$4::jsonb,$5) ON CONFLICT DO NOTHING RETURNING id::text`,[leadId,requestId,conteudo,JSON.stringify({estado:'pendente',jid:target,tipo_midia:midia?.kind}),session.username]);
      if(!result.rows[0])throw new Error('Tentativa já registrada.');
      if(first){
        const updated=await client.query('UPDATE remarketing_contatos SET contato_inicial_em=NOW(),updated_at=NOW() WHERE id=$1 AND contato_inicial_em IS NULL RETURNING id',[leadId]);
        if(!updated.rows.length)throw new Error('Já existe uma abordagem pendente.');
      }
      // Manual conversation takes precedence; prevent simultaneous scheduled follow-ups.
      await client.query(`UPDATE remarketing_contatos SET automacao_pausada_em=COALESCE(automacao_pausada_em,NOW()),automacao_pausada_motivo=COALESCE(automacao_pausada_motivo,'atendimento_manual'),updated_at=NOW() WHERE id=$1`,[leadId]);
      await client.query(`UPDATE remarketing_fila SET status='cancelado',erro='atendimento_manual' WHERE contato_id=$1 AND status IN ('pendente','aguardando_aprovacao') AND enviado_em IS NULL`,[leadId]);
      return {id:result.rows[0].id,conteudo};
    });
    claimId=claimed.id;
    // Recheck suppression before making the external call, without resetting first-contact state.
    const [current]=await pg.raw<InboxLead>('SELECT ativo,bloqueado,opt_out_em,consentimento_status FROM remarketing_contatos WHERE id=$1',[leadId]);
    if(!current||!current.ativo||current.bloqueado||current.opt_out_em||current.consentimento_status==='revogado')throw new Error('Contato não elegível para envio.');
    postStarted=true;beforePost=Date.now();
    const payload=midia?payloadMidiaCrm(midia,target,texto):{endpoint:'/message/sendText',body:{number:target,text:claimed.conteudo}};
    const data=await inboxEvo(payload.endpoint,payload.body);
    afterPost=Date.now();
    const check=avaliarRespostaEvolution(true,201,data);
    if(!check.success||typeof data.key?.id!=='string'||data.key?.fromMe!==true||!(data.key.remoteJid===target||data.key.remoteJidAlt===target))throw new Error('O WhatsApp não confirmou o envio.');
    const status=String(data.status||'aceito');
    await transacaoCRM(async client=>{
      await client.query(`UPDATE remarketing_interacoes SET tipo='envio_manual_confirmado',dados=$2::jsonb WHERE id=$1 AND tipo='envio_manual_pendente'`,[claimId,JSON.stringify({estado:status,provider_id:data.key.id,jid:target,tipo_midia:midia?.kind})]);
      await client.query('UPDATE remarketing_contatos SET total_msgs_enviadas=COALESCE(total_msgs_enviadas,0)+1,ultima_interacao=NOW(),primeira_interacao=COALESCE(primeira_interacao,NOW()),updated_at=NOW() WHERE id=$1',[leadId]);
    });
    console.info('[CRM timing]',{preflightMs:beforePost-started,evolutionMs:afterPost-beforePost,confirmMs:Date.now()-afterPost,totalMs:Date.now()-started});
    return {success:true as const,id:data.key.id,status,texto:claimed.conteudo,kind:midia?.kind||'texto',media:!!midia};
  }catch(e){
    if(claimId){
      // A timeout or ambiguous API reply never retries, even across two operators.
      const tipo=postStarted?'envio_manual_incerto':'envio_manual_falhou';
      await pg.raw('UPDATE remarketing_interacoes SET tipo=$2,dados=dados || $3::jsonb WHERE id=$1 AND tipo=\'envio_manual_pendente\'',[claimId,tipo,JSON.stringify({estado:postStarted?'incerto':'não enviado'})]).catch(()=>undefined);
      return {success:false as const,uncertain:postStarted,error:postStarted?'Envio sem confirmação. Atualize a conversa e confira antes de tentar novamente.':err(e)};
    }
    return {success:false as const,error:err(e)};
  }
}

export async function getLeadInbox(id:number) {
 await requireCrmAccess();
 try{const [lead]=await pg.raw<InboxLead>(SELECT_LEADS+' WHERE c.id=$1',[id]);return lead?{success:true as const,lead}:{success:false as const,error:'Lead não encontrado.'};}catch{return {success:false as const,error:'Não foi possível atualizar o lead.'}}
}
export async function getEtiquetasInbox(){
 const access=await requireCrmAccess();
 // Tag catalog is independent of the automation and message-template tables. Never turn a secondary failure into an empty list.
 const tags=pg.raw<import('@/app/actions/remarketing').RemarketingEtiqueta>('SELECT id,nome,cor,descricao,ativo,ordem FROM remarketing_etiquetas ORDER BY ordem NULLS LAST,id');
 const rules=access.role==='admin'?getRegrasEtiqueta(): (async()=>{
   const [schema]=await pg.raw<{ok:boolean}>("SELECT to_regclass('remarketing_crm_etiqueta_regras') IS NOT NULL AS ok");
   const regras=schema?.ok?await pg.raw<import('@/lib/crm-etiquetas').RegraEtiqueta>("SELECT etiqueta_id,ativo,'[]'::jsonb AS passos FROM remarketing_crm_etiqueta_regras"):[];
   return {success:true,regras};
 })();
 const templates=access.role==='admin'?getMensagens():Promise.resolve({success:true,mensagens:[]});
 const [t,r,m]=await Promise.allSettled([tags,rules,templates]);
 if(t.status==='rejected')return {success:false as const,error:'Não foi possível carregar as etiquetas cadastradas. Tente novamente.'};
 const rulesAvailable=r.status==='fulfilled'&&r.value.success,templatesAvailable=m.status==='fulfilled'&&m.value.success;
 return {success:true as const,etiquetas:t.value,regras:rulesAvailable&&r.status==='fulfilled'?r.value.regras||[]:[],mensagens:templatesAvailable&&m.status==='fulfilled'?m.value.mensagens||[]:[],rulesAvailable,templatesAvailable};
}
export async function aplicarEtiquetaInbox(leadId:number,tagId:number,confirmarAutomacao=false){
 await requireCrmAccess();
 try{return {success:true as const,...await aplicarEtiquetaCRM(leadId,tagId,confirmarAutomacao===true)}}catch(e){return {success:false as const,error:err(e)}}
}
export async function alterarEstagioInbox(leadId:number,estagio:FunilEstagio,confirmado:boolean){
 const access=await requireCrmAccess();
 if(confirmado!==true||!FUNIL_ESTAGIOS.includes(estagio))return {success:false as const,error:'Confirme a mudança de etapa.'};
 try{return {success:true as const,...await moverEstagioInbox(access,leadId,estagio)}}catch(e){return {success:false as const,error:err(e)}}
}
export async function removerEtiquetaInbox(leadId:number,tagId:number){
 await requireCrmAccess();
 try{await transacaoCRM(async client=>{await client.query('SELECT id FROM remarketing_contatos WHERE id=$1 FOR UPDATE',[leadId]);await client.query('SELECT id FROM remarketing_etiquetas WHERE id=$1 FOR UPDATE',[tagId]);await cancelarEnviosEtiqueta(client,tagId,leadId);await client.query('DELETE FROM remarketing_contatos_etiquetas WHERE contato_id=$1 AND etiqueta_id=$2',[leadId,tagId]);});return {success:true as const};}
 catch{return {success:false as const,error:'Não foi possível remover etiqueta.'}}
}
export async function concluirAtendimentoInbox(id:number){
 const access=await requireCrmAccess();
 try{return await concluirAtendimentoContato(id,access.username)?{success:true as const}:{success:false as const,error:'Nenhum atendimento pendente.'};}catch{return {success:false as const,error:'Não foi possível concluir o atendimento.'}}
}

// Assignment and follow-up are internal CRM records only; no WhatsApp or scheduling side effects.
export async function atribuirResponsavelInbox(leadId:number,key:string|null){
 const access=await requireCrmAccess();
 try {
   const team=await listarResponsaveis(access);
   const responsavel=key===null?null:team.find(r=>r.key===key);
   if(key!==null&&!responsavel)return {success:false as const,error:'Responsável não está ativo na equipe.'};
   await registrarMetaAtendimento(access,leadId,ASSIGN_EVENT,{responsavel:responsavel??null});
   return {success:true as const,responsavel:responsavel??null};
 }catch{return {success:false as const,error:'Não foi possível atribuir o responsável.'}}
}
export async function salvarRetornoInbox(leadId:number,em:string|null,nota=''){
 const access=await requireCrmAccess();
 try {
   if(typeof nota!=='string'||nota.length>500)return {success:false as const,error:'A nota deve ter até 500 caracteres.'};
   const date=typeof em==='string'?new Date(em):null;
   if(em!==null&&(!date||!Number.isFinite(date.getTime())||date.getTime()<Date.now()-60000||date.getTime()>Date.now()+366*86400000))return {success:false as const,error:'Escolha data e hora futuras (até um ano).'};
   const retorno=date?{em:date.toISOString(),nota:nota.trim()}:null;
   await registrarMetaAtendimento(access,leadId,RETURN_EVENT,{retorno});
   return {success:true as const,retorno};
 }catch{return {success:false as const,error:'Não foi possível salvar o retorno.'}}
}
