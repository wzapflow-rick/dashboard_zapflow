import {CRM_MEDIA_MAX_BYTES,normalizarMimeCrm,tipoMidiaCrm,type CrmAttachmentInput} from './crm-media-types';

function formatoValido(buf:Buffer,mime:string){
  const texto=(a:number,b:number)=>buf.subarray(a,b).toString('ascii');
  switch(mime){
    case 'image/jpeg':return buf[0]===255&&buf[1]===216&&buf[2]===255;
    case 'image/png':return buf.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
    case 'image/webp':return texto(0,4)==='RIFF'&&texto(8,12)==='WEBP';
    case 'video/mp4':case 'audio/mp4':return texto(4,8)==='ftyp';
    case 'audio/ogg':return texto(0,4)==='OggS';
    case 'audio/webm':return buf.subarray(0,4).equals(Buffer.from([0x1a,0x45,0xdf,0xa3]));
    case 'audio/wav':return texto(0,4)==='RIFF'&&texto(8,12)==='WAVE';
    case 'audio/mpeg':return texto(0,3)==='ID3'||(buf[0]===255&&(buf[1]&0xe0)===0xe0);
    case 'audio/aac':return buf[0]===255&&(buf[1]&0xf0)===0xf0;
    default:return false;
  }
}
export function validarMidiaCrm(input:CrmAttachmentInput){
  if(!input||typeof input.nome!=='string'||typeof input.mime!=='string'||typeof input.base64!=='string'||input.nome.length>255)
    throw new Error('Arquivo inválido.');
  const mime=normalizarMimeCrm(input.mime,input.nome),kind=tipoMidiaCrm(mime);
  if(!kind)throw new Error('Selecione JPG, PNG, WEBP, vídeo MP4 ou um áudio compatível.');
  if(!input.base64||input.base64.length>Math.ceil(CRM_MEDIA_MAX_BYTES/3)*4||!/^[A-Za-z0-9+/]+={0,2}$/.test(input.base64)||input.base64.length%4!==0)
    throw new Error('Arquivo inválido ou maior que 3 MB.');
  const bytes=Buffer.from(input.base64,'base64');
  if(!bytes.length||bytes.length>CRM_MEDIA_MAX_BYTES||!formatoValido(bytes,mime))
    throw new Error('Arquivo inválido, incompatível ou maior que 3 MB.');
  const extensao=({'image/jpeg':'jpg','image/png':'png','image/webp':'webp','video/mp4':'mp4','audio/mpeg':'mp3','audio/ogg':'ogg','audio/webm':'webm','audio/mp4':'m4a','audio/wav':'wav','audio/aac':'aac'} as Record<string,string>)[mime];
  const nome=input.nome.replace(/[^\p{L}\p{N} _.-]/gu,'_').replace(/\.[^.]*$/,'').slice(0,100)||'anexo';
  return {kind,mime,nome:nome+'.'+extensao,base64:input.base64};
}
export function payloadMidiaCrm(midia:ReturnType<typeof validarMidiaCrm>,jid:string,caption:string){
  if(midia.kind==='Áudio')return {endpoint:'/message/sendWhatsAppAudio',body:{number:jid,audio:midia.base64,encoding:true}};
  return {endpoint:'/message/sendMedia',body:{number:jid,mediatype:midia.kind==='Imagem'?'image':'video',mimetype:midia.mime,media:midia.base64,fileName:midia.nome,caption}};
}
