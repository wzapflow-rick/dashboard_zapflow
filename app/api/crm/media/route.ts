import {NextResponse} from 'next/server';
import {readCrmAccess} from '@/lib/crm-operator-session';
import {enviarMensagemInbox} from '@/app/actions/crm-inbox';
import {CRM_MEDIA_MAX_BYTES} from '@/lib/crm-media-types';
export const runtime='nodejs';
export const maxDuration=60;
const response=(status:number,error:string)=>NextResponse.json({success:false,error},{status,headers:{'Cache-Control':'no-store'}});
export async function POST(req:Request){
  // Cookie-authenticated, same-origin only; do not accept remote media URLs.
  if(req.headers.get('origin')!==new URL(req.url).origin)return response(403,'Origem inválida.');
  if(!await readCrmAccess())return response(401,'Sessão expirada. Entre novamente no CRM.');
  if(!req.headers.get('content-type')?.startsWith('multipart/form-data;'))return response(415,'Envie um arquivo.');
  const size=Number(req.headers.get('content-length')||0);
  if(size>CRM_MEDIA_MAX_BYTES+64*1024)return response(413,'Arquivo maior que 3 MB.');
  try{
    const form=await req.formData(),file=form.get('arquivo');
    const leadId=Number(form.get('leadId')),jid=form.get('jid'),texto=form.get('texto'),requestId=form.get('requestId');
    if(!(file instanceof File)||file.size<1||file.size>CRM_MEDIA_MAX_BYTES)return response(400,'Selecione um arquivo de até 3 MB.');
    if(!Number.isSafeInteger(leadId)||leadId<1||typeof jid!=='string'||typeof texto!=='string'||typeof requestId!=='string')
      return response(400,'Destinatário ou mensagem inválida.');
    const midia={mime:file.type,nome:file.name,base64:Buffer.from(await file.arrayBuffer()).toString('base64')};
    try{
      const result=await enviarMensagemInbox({leadId,jid,texto,requestId,midia});
      return NextResponse.json(result,{headers:{'Cache-Control':'no-store'}});
    }catch{return NextResponse.json({success:false,uncertain:true,error:'Não foi possível confirmar o envio. Confira a conversa antes de tentar novamente.'},{status:500,headers:{'Cache-Control':'no-store'}});}
  }catch{return response(400,'Não foi possível preparar o arquivo.');}
}
