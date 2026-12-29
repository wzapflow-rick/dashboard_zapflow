// Keep multipart below Vercel's default 4.5 MB request limit, without public storage.
export const CRM_MEDIA_MAX_BYTES = 3 * 1024 * 1024;
export const CRM_MEDIA_ACCEPT = 'image/jpeg,image/png,image/webp,video/mp4,audio/mpeg,audio/ogg,audio/webm,audio/mp4,audio/wav,audio/aac,.m4a,.mp3,.ogg,.opus,.wav,.webm';
export type CrmMediaKind = 'Imagem'|'Vídeo'|'Áudio';
export type CrmAttachmentInput = {mime:string;nome:string;base64:string};
export function normalizarMimeCrm(mime:string, nome='') {
  const base=mime.toLowerCase().split(';')[0].trim();
  if(base==='audio/x-m4a'||base==='audio/m4a')return 'audio/mp4';
  if(base==='audio/x-wav')return 'audio/wav';
  if(base==='audio/mp3')return 'audio/mpeg';
  if(base==='audio/opus')return 'audio/ogg';
  if(base && base!=='application/octet-stream')return base;
  const ext=nome.toLowerCase().split('.').at(-1)||'';
  return ({jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp',mp4:'video/mp4',m4a:'audio/mp4',mp3:'audio/mpeg',ogg:'audio/ogg',opus:'audio/ogg',wav:'audio/wav',webm:'audio/webm',aac:'audio/aac'} as Record<string,string>)[ext]||'';
}
export function tipoMidiaCrm(mime:string):CrmMediaKind|null {
  if(['image/jpeg','image/png','image/webp'].includes(mime))return 'Imagem';
  if(mime==='video/mp4')return 'Vídeo';
  if(['audio/mpeg','audio/ogg','audio/webm','audio/mp4','audio/wav','audio/aac'].includes(mime))return 'Áudio';
  return null;
}
