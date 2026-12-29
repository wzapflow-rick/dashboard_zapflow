import {NextResponse} from 'next/server';
import {enviarMensagemInbox,getConversaInbox} from '@/app/actions/crm-inbox';
export const runtime='nodejs';
export const maxDuration=60;
const json=(value:unknown,status=200)=>NextResponse.json(value,{status,headers:{'Cache-Control':'no-store'}});
export async function POST(req:Request){
 if(req.headers.get('origin')!==new URL(req.url).origin)return json({success:false,error:'Origem inválida.'},403);
 if(!req.headers.get('content-type')?.startsWith('application/json'))return json({success:false,error:'Requisição inválida.'},415);
 if(Number(req.headers.get('content-length')||0)>24576)return json({success:false,error:'Requisição muito grande.'},413);
 let body:Record<string,unknown>;
 try{const text=await req.text();if(new TextEncoder().encode(text).length>24576)return json({success:false,error:'Requisição muito grande.'},413);body=JSON.parse(text);if(!body||typeof body!=='object'||Array.isArray(body))throw new Error();}
 catch{return json({success:false,error:'Requisição inválida.'},400)}
 const {op,jid,leadId,page,texto,requestId}=body;
 if(typeof jid!=='string'||(leadId!==undefined&&(!Number.isSafeInteger(leadId)||Number(leadId)<1)))return json({success:false,error:'Conversa inválida.'},400);
 // Both existing actions independently authorize the CRM session and validate
 // the recipient. Using fetch separates chat traffic from queued Server Actions.
 try{
  if(op==='history')return json(await getConversaInbox(jid,leadId as number|undefined,page===undefined?1:Number(page)));
  if(op==='send'&&typeof leadId==='number'&&typeof texto==='string'&&typeof requestId==='string')
   return json(await enviarMensagemInbox({leadId,jid,texto,requestId}));
  return json({success:false,error:'Requisição inválida.'},400);
 }catch(e){
  if(e instanceof Error&&e.message==='Não autorizado')return json({success:false,error:'Sessão expirada. Entre novamente no CRM.'},401);
  return json({success:false,uncertain:op==='send',error:op==='send'?'Não foi possível confirmar o envio. Confira a conversa antes de tentar novamente.':'Não foi possível atualizar a conversa.'},500);
 }
}
