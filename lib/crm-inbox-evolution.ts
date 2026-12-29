import { CRM_INSTANCE } from './crm-consentimento';

export type InboxMessage = { id: string; jid: string; alias: string | null; fromMe: boolean; text: string; kind: string; at: string | null; status: string | null; media: boolean };
export type InboxChat = { jid: string; alias: string|null; nome: string|null; telefone: string|null; preview: string; at: string|null; unread: number; fromMe: boolean };
export const directJid = (v: unknown): v is string => typeof v === 'string' && /^\d{5,25}@(s\.whatsapp\.net|lid)$/.test(v);
const obj=(v:unknown):Record<string,any> => v && typeof v==='object' && !Array.isArray(v) ? v as Record<string,any> : {};
export function telefoneJid(jid: string|null|undefined) { return jid?.endsWith('@s.whatsapp.net') ? jid.split('@')[0] : null; }
function str(v:unknown,max=3000):string { return typeof v==='string'?v.slice(0,max):''; }
export function evoDate(v: unknown): string|null {
  if(typeof v==='string' && !v.trim())return null;
  const numeric=typeof v==='number'||(typeof v==='string'&&/^\d+$/.test(v))?Number(v):NaN;
  const d=new Date(Number.isFinite(numeric)?(numeric<1e12?numeric*1000:numeric):typeof v==='string'?v:NaN);
  return Number.isNaN(d.getTime())?null:d.toISOString();
}
export function messageText(payload:unknown, hint?:string) {
  let m=obj(payload);
  // Evolution/Baileys may wrap ephemeral or view-once content. Do not unwrap view-once.
  if(m.ephemeralMessage?.message) m=obj(m.ephemeralMessage.message);
  if(m.viewOnceMessage||m.viewOnceMessageV2||m.viewOnceMessageV2Extension) return {kind:'visualização única',text:'Mensagem de visualização única',media:false};
  if(typeof m.conversation==='string')return {kind:'texto',text:str(m.conversation,8000),media:false};
  if(typeof m.extendedTextMessage?.text==='string')return {kind:'texto',text:str(m.extendedTextMessage.text,8000),media:false};
  const kinds=[['imageMessage','Imagem'],['videoMessage','Vídeo'],['audioMessage','Áudio'],['documentMessage','Documento'],['stickerMessage','Figurinha']] as const;
  for(const [key,label] of kinds){if(m[key]||hint===key) return {kind:label,text:str(m[key]?.caption || m[key]?.fileName,4000) || label,media:true}}
  if(m.buttonsResponseMessage||m.templateButtonReplyMessage||m.listResponseMessage)return {kind:'resposta',text:str(m.buttonsResponseMessage?.selectedDisplayText||m.templateButtonReplyMessage?.selectedDisplayText||m.listResponseMessage?.title)||'Resposta interativa',media:false};
  return {kind:'outro',text:'Mensagem não textual',media:false};
}
export function parseMessage(raw:unknown): InboxMessage|null {
  const row=obj(raw), key=obj(row.key);
  const jid=key.remoteJid, alias=directJid(key.remoteJidAlt)&&key.remoteJidAlt!==jid?key.remoteJidAlt:null;
  if(!directJid(jid)||typeof key.id!=='string'||!key.id||typeof key.fromMe!=='boolean')return null;
  const v=messageText(row.message,row.messageType);
  const updates=Array.isArray(row.MessageUpdate)?row.MessageUpdate:[];
  const status=str(row.status || updates.at(-1)?.status,40)||null;
  return {id:key.id,jid,alias,fromMe:key.fromMe,...v,at:evoDate(row.messageTimestamp||row.createdAt),status};
}
function records(payload:unknown,key:'messages'|'chats'): unknown[] {
  if(Array.isArray(payload))return payload;
  const p=obj(payload), inner=p[key];
  if(Array.isArray(inner))return inner;
  if(Array.isArray(inner?.records))return inner.records;
  if(Array.isArray(p.records))return p.records;
  if(Array.isArray(p.data))return p.data;
  throw new Error('Resposta inesperada da Evolution.');
}
export function parseChats(payload:unknown):InboxChat[] {
  const list=new Map<string,InboxChat>();
  for(const raw of records(payload,'chats')){
    const row=obj(raw), last=obj(row.lastMessage), m=parseMessage(last), jid=row.remoteJid??row.id??m?.jid;
    if(!directJid(jid))continue;
    // Only trust alternate JID linked to this very chat by the provider.
    const alias=directJid(row.remoteJidAlt)&&row.remoteJidAlt!==jid ? row.remoteJidAlt :
      m?.jid===jid ? m.alias : m?.alias===jid ? m.jid : null;
    const matching=m && (m.jid===jid||m.alias===jid);
    const fallback=!m&&!last.key&&last.message?messageText(last.message,last.messageType):null;
    const at=matching?m.at:evoDate(row.updatedAt||row.lastMessageTimestamp||row.conversationTimestamp);
    const unread=Number(row.unreadCount??row.unreadMessages??0);
    const item:InboxChat={jid,alias,telefone:telefoneJid(jid)||telefoneJid(alias),nome:str(row.pushName||row.name||(matching&&!m.fromMe?last.pushName:null),160)||null,
      preview:matching?m.text.slice(0,180):fallback?.text.slice(0,180)||'',at,unread:Number.isSafeInteger(unread)&&unread>0?Math.min(unread,999):0,fromMe:matching?m.fromMe:false};
    const old=list.get(jid);if(!old||String(item.at||'')>String(old.at||''))list.set(jid,item);
  }
  return [...list.values()].sort((a,b)=>String(b.at||'').localeCompare(String(a.at||'')));
}
export function parseMessages(payload:unknown,jid:string,page:number,limit:number,id?:string) {
  const raw=records(payload,'messages');
  const out=raw.map(parseMessage).filter((m):m is InboxMessage=>!!m&&(m.jid===jid||m.alias===jid)&&(!id||m.id===id));
  const seen=new Set<string>();
  const messages=out.filter(m=>{if(seen.has(m.id))return false;seen.add(m.id);return true;}).sort((a,b)=>String(a.at||'').localeCompare(String(b.at||'')));
  // Even if upstream returns an unfiltered batch, never disclose another chat.
  const envelope=obj(obj(payload).messages);
  return {messages,hasMore:typeof envelope.pages==='number'?page<envelope.pages:raw.length>=limit};
}
export const centralInstance=CRM_INSTANCE;
export async function inboxEvo(path:string,body?:unknown) {
  const url=(process.env.EVOLUTION_API_URL || process.env.EVOLUTION_URL || 'https://evo.wzapflow.com.br').replace(/\/$/,'');
  const apiKey=process.env.EVOLUTION_API_KEY;
  if(!apiKey) throw new Error('Integração WhatsApp não configurada.');
  const res=await fetch(`${url}${path}/${encodeURIComponent(CRM_INSTANCE)}`,{method:body===undefined?'GET':'POST',headers:{apikey:apiKey,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),cache:'no-store',redirect:'error',signal:AbortSignal.timeout(15000)});
  const data=await res.json().catch(()=>null);
  if(!res.ok||!data||data.error===true)throw new Error(`Evolution indisponível (HTTP ${res.status}).`);
  return data;
}
export async function inboxConnection() {
  const data=await inboxEvo('/instance/connectionState');
  const state=data.instance?.state||data.state;
  if(typeof state!=='string')throw new Error('Estado da conexão desconhecido.');
  return state;
}
export async function inboxChats(){return parseChats(await inboxEvo('/chat/findChats',{}))}
export async function inboxMessages(jid:string,page=1,limit=50,id?:string) {
  if(!directJid(jid)||!Number.isSafeInteger(page)||page<1||page>1000)throw new Error('Conversa inválida.');
  // Both keys in recent Evolution builds support alternate LID/phone. Filter defensively on our side as well.
  return parseMessages(await inboxEvo('/chat/findMessages',{where:{key:{remoteJid:jid,remoteJidAlt:jid,...(id?{id}:{})}},page,offset:limit}),jid,page,limit,id);
}
export async function verificarNumero(telefone:string) {
  const numero=telefone.replace(/\D/g,'');
  if(!/^\d{10,15}$/.test(numero))throw new Error('Informe um telefone válido com DDD.');
  const normalizado=numero.length<=11?'55'+numero:numero;
  const data=await inboxEvo('/chat/whatsappNumbers',{numbers:[normalizado]});
  const rows=Array.isArray(data)?data:Array.isArray(data.response)?data.response:[];
  const ret=rows.find((i:any)=>i?.exists===true && directJid(i.jid));
  if(!ret)throw new Error('Não foi possível confirmar este número no WhatsApp.');
  return {jid:ret.jid as string,telefone:telefoneJid(ret.jid)||normalizado};
}
