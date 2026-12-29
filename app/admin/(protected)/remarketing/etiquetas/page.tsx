'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Tag, Plus, Pencil, Zap } from 'lucide-react';
import { getEtiquetas, getMensagens, type RemarketingEtiqueta, type RemarketingMensagem } from '@/app/actions/remarketing';
import { getRegrasEtiqueta } from '@/app/actions/crm';
import type { RegraEtiqueta } from '@/lib/crm-etiquetas';
import { CRMEtiquetaEditor } from '@/components/admin/crm-etiqueta-editor';
import { RemarketingLoadError, requireRead, useRemarketingRead } from '@/components/admin/remarketing-read';

export default function EtiquetasPage() {
  const [etiquetas,setEtiquetas]=useState<RemarketingEtiqueta[]>([]);
  const [mensagens,setMensagens]=useState<RemarketingMensagem[]>([]);
  const [regras,setRegras]=useState<RegraEtiqueta[]>([]);
  const [editor,setEditor]=useState<RemarketingEtiqueta|'nova'|null>(null);
  const {loading,loadError,run}=useRemarketingRead();
  function load(){return run(async()=>{
    const [t,m,r]=await Promise.all([getEtiquetas(),getMensagens(),getRegrasEtiqueta()]);
    return {t:requireRead(t),m:requireRead(m),r:requireRead(r)};
  },({t,m,r})=>{setEtiquetas(t.etiquetas??[]);setMensagens(m.mensagens??[]);setRegras(r.regras??[])})}
  useEffect(()=>{queueMicrotask(load)},[]); // eslint-disable-line react-hooks/exhaustive-deps
  if(loadError)return <RemarketingLoadError title="Etiquetas" retry={load}/>;
  return <div className="space-y-4">
    <Link href="/admin/remarketing/cadencias" className="inline-flex text-sm text-emerald-400 hover:underline">Automações de status existentes →</Link>
    <header className="flex justify-between gap-2 items-center"><div><h2 className="text-xl font-bold text-white">Etiquetas e automações</h2><p className="text-sm text-slate-400 mt-1">Organize contatos e programe mensagens com uma etiqueta.</p></div><button type="button" disabled={loading} onClick={()=>setEditor('nova')} className="flex shrink-0 items-center gap-2 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 rounded-lg px-3 py-2 text-sm text-white"><Plus className="size-5"/> Nova etiqueta</button></header>
    <div className="rounded-xl border border-[#29292d] bg-[#111113] divide-y divide-[#29292d]">
      {loading?<p className="p-10 text-center text-slate-400">Carregando etiquetas…</p>:!etiquetas.length?<p className="p-10 text-center text-slate-400">Nenhuma etiqueta cadastrada</p>:etiquetas.map(e=>{
        const regra=regras.find(r=>r.etiqueta_id===e.id);
        return <button type="button" key={e.id} onClick={()=>setEditor(e)} className="w-full flex items-center gap-4 p-4 text-left hover:bg-[#202024]"><span className="size-10 rounded-xl flex items-center justify-center" style={{backgroundColor:e.cor}}><Tag className="size-5 text-white"/></span><span className="flex-1 min-w-0"><span className="block text-white font-semibold truncate">{e.nome} {!e.ativo && <span className="text-xs text-slate-500">(inativa)</span>}</span><span className="flex text-xs text-slate-400 items-center gap-1 mt-1"><Zap className={`size-3.5 ${regra?.ativo?'text-emerald-400':''}`}/>{regra?.ativo?`${regra.passos.length} mensagem(ns) programada(s)`:'Automação desativada'}</span></span><Pencil className="size-4 text-slate-400"/></button>
      })}
    </div>
    {editor && <CRMEtiquetaEditor etiqueta={editor==='nova'?undefined:editor} regra={editor==='nova'?undefined:regras.find(r=>r.etiqueta_id===editor.id)} mensagens={mensagens} onClose={()=>setEditor(null)} onSaved={()=>{setEditor(null);void load()}}/>}
  </div>
}
