'use client';
import {useEffect,useRef,useState} from 'react';
import {Paperclip,Mic,Square,X,ImageIcon,Video,AudioLines} from 'lucide-react';
import {CRM_MEDIA_ACCEPT,CRM_MEDIA_MAX_BYTES,normalizarMimeCrm,tipoMidiaCrm} from '@/lib/crm-media-types';

export function CrmAttachmentButtons({disabled,onFile,onError,onRecording}:{disabled:boolean;onFile:(file:File)=>void;onError:(text:string)=>void;onRecording:(recording:boolean)=>void}){
 const input=useRef<HTMLInputElement>(null),rec=useRef<MediaRecorder|null>(null),stream=useRef<MediaStream|null>(null),timer=useRef<ReturnType<typeof setTimeout>|null>(null),active=useRef(true),generation=useRef(0);
 const [recording,setRecording]=useState(false),[starting,setStarting]=useState(false);
 const setState=(value:boolean)=>{setRecording(value);onRecording(value);};
 const release=()=>{if(timer.current)clearTimeout(timer.current);timer.current=null;stream.current?.getTracks().forEach(t=>t.stop());stream.current=null};
 const cancel=()=>{generation.current++;const r=rec.current;rec.current=null;if(r&&r.state!=='inactive'){r.onstop=null;r.stop()}release();if(active.current){setStarting(false);setState(false)}};
 useEffect(()=>{active.current=true;return()=>{active.current=false;generation.current++;const r=rec.current;if(r&&r.state!=='inactive'){r.onstop=null;r.stop()}release()}},[]);
 const select=(file?:File)=>{if(!file)return;const mime=normalizarMimeCrm(file.type,file.name);if(!tipoMidiaCrm(mime)){onError('Use JPG, PNG, WEBP, MP4 ou áudio compatível.');return}
  if(!file.size||file.size>CRM_MEDIA_MAX_BYTES){onError('O arquivo deve ter até 3 MB.');return}onFile(file)};
 const start=async()=>{
  if(disabled||starting||recording)return;
  if(!navigator.mediaDevices?.getUserMedia||typeof MediaRecorder==='undefined'){onError('Seu navegador não permite gravar áudio. Use o clipe para anexar um arquivo.');return}
  const g=++generation.current;setStarting(true);onRecording(true);
  try{const s=await navigator.mediaDevices.getUserMedia({audio:true});if(!active.current||g!==generation.current){s.getTracks().forEach(t=>t.stop());return}
   stream.current=s;const mime=['audio/webm;codecs=opus','audio/ogg;codecs=opus','audio/mp4'].find(t=>MediaRecorder.isTypeSupported(t));
   const r=new MediaRecorder(s,{...(mime?{mimeType:mime}:{}),audioBitsPerSecond:32000});rec.current=r;const chunks:Blob[]=[];
   r.ondataavailable=e=>{if(e.data.size)chunks.push(e.data)};
   r.onerror=()=>{if(active.current&&g===generation.current){cancel();onError('Não foi possível gravar o áudio.')}};
   r.onstop=()=>{release();rec.current=null;if(!active.current||g!==generation.current)return;setState(false);const type=normalizarMimeCrm(r.mimeType),ext=type==='audio/mp4'?'m4a':type==='audio/ogg'?'ogg':'webm';select(new File(chunks,'audio.'+ext,{type}))};
   r.start();setStarting(false);setState(true);timer.current=setTimeout(()=>{if(r.state==='recording')r.stop()},90000);
  }catch{if(active.current&&g===generation.current){release();setStarting(false);setState(false);onError('Não consegui acessar o microfone. Permita o acesso ou anexe um áudio pelo clipe.')}}};
 return <div className="flex gap-1 shrink-0 items-center">
  <input ref={input} type="file" accept={CRM_MEDIA_ACCEPT} className="hidden" aria-label="Selecionar imagem, vídeo ou áudio" onChange={e=>{select(e.target.files?.[0]);e.target.value=''}}/>
  <button type="button" title="Anexar foto, vídeo ou áudio" aria-label="Anexar mídia" disabled={disabled||recording||starting} onClick={()=>input.current?.click()} className="rounded-xl text-slate-200 hover:bg-white/10 px-2.5 min-h-11 flex items-center gap-1.5 disabled:opacity-40"><Paperclip className="size-5"/><span className="lg:hidden text-xs font-medium">Anexar</span></button>
  {recording?<><button type="button" aria-label="Parar gravação e revisar áudio" title="Parar gravação" onClick={()=>rec.current?.state==='recording'&&rec.current.stop()} className="rounded-xl bg-red-500/15 text-red-300 p-2.5 min-h-11 animate-pulse"><Square className="size-5 fill-current"/></button><button type="button" aria-label="Cancelar gravação" onClick={cancel} className="text-slate-400 p-2 min-h-11"><X className="size-4"/></button></>:<button type="button" title="Gravar áudio" aria-label="Gravar áudio" disabled={disabled||starting} onClick={()=>void start()} className="rounded-xl text-slate-200 hover:bg-white/10 px-2.5 min-h-11 flex items-center gap-1.5 disabled:opacity-40"><Mic className="size-5"/><span className="lg:hidden text-xs font-medium">Áudio</span></button>}
 </div>;
}
export function CrmAttachmentPreview({file,disabled,onRemove}:{file:File;disabled:boolean;onRemove:()=>void}){
 const [url,setUrl]=useState('');
 const kind=tipoMidiaCrm(normalizarMimeCrm(file.type,file.name));
 useEffect(()=>{const next=URL.createObjectURL(file);setUrl(next);return()=>URL.revokeObjectURL(next)},[file]);
 return <div className="rounded-xl border border-white/10 bg-[#22372b] p-2 flex items-center gap-3 min-w-0">
   {kind==='Imagem'&&url?<img src={url} alt="Prévia do anexo" className="size-14 object-cover rounded-lg shrink-0"/>:kind==='Vídeo'?<Video className="size-7 shrink-0 text-emerald-300"/>:kind==='Áudio'?<AudioLines className="size-7 shrink-0 text-emerald-300"/>:<ImageIcon className="size-7 shrink-0"/>}
   <div className="flex-1 min-w-0"><p className="text-sm text-white truncate">{file.name}</p><p className="text-[11px] text-slate-400">{kind} · {(file.size/1024/1024).toFixed(2)} MB {kind==='Áudio'?'· Envie o texto separadamente':'· Você pode adicionar uma legenda'}</p>{kind==='Áudio'&&url&&<audio controls src={url} className="max-w-full h-9 mt-1"/>}</div>
   <button type="button" aria-label="Remover anexo" title="Remover anexo" disabled={disabled} onClick={onRemove} className="p-2 text-slate-300 disabled:opacity-40"><X className="size-5"/></button>
 </div>;
}
