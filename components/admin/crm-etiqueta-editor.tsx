'use client';
import { useState } from 'react';
import { Plus, X, Trash2, Zap } from 'lucide-react';
import { salvarEtiquetaCRM } from '@/app/actions/crm';
import type { PassoEtiqueta, RegraEtiqueta } from '@/lib/crm-etiquetas';
import type { RemarketingEtiqueta, RemarketingMensagem } from '@/app/actions/remarketing';

const cores = ['#22c55e','#3b82f6','#a855f7','#f59e0b','#f97316','#ec4899','#ef4444','#06b6d4'];
export function CRMEtiquetaEditor({ etiqueta, regra, mensagens, onClose, onSaved }: { etiqueta?: RemarketingEtiqueta; regra?: RegraEtiqueta; mensagens: RemarketingMensagem[]; onClose: () => void; onSaved: () => void }) {
  const [nome,setNome]=useState(etiqueta?.nome ?? '');
  const [cor,setCor]=useState(etiqueta?.cor ?? cores[0]);
  const [ativo,setAtivo]=useState(etiqueta?.ativo ?? true);
  const [automacaoAtiva,setAutomacao]=useState(regra?.ativo ?? false);
  const [passos,setPassos]=useState<PassoEtiqueta[]>(regra?.passos ?? []);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const alterar=(i:number,p:Partial<PassoEtiqueta>)=>setPassos(old=>old.map((x,j)=>i===j?{...x,...p}:x));
  async function save(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    try {
      const res=await salvarEtiquetaCRM({id:etiqueta?.id,nome,cor,ativo,passos,automacaoAtiva});
      if (!res.success) {setError(res.error || 'Não foi possível salvar.');return;}
      onSaved();
    } catch {setError('Não foi possível salvar. Tente novamente.');}
    finally {setBusy(false);}
  }
  return <div className="fixed inset-0 z-[70] bg-black/70 flex items-center justify-center p-3" role="dialog" aria-modal="true" aria-labelledby="crm-tag-title">
    <form onSubmit={save} className="bg-[#18181b] border border-[#303034] rounded-2xl w-full max-w-xl max-h-[90dvh] overflow-y-auto p-5 space-y-5 shadow-2xl">
      <header className="flex justify-between items-center"><h2 id="crm-tag-title" className="font-semibold text-lg text-white">{etiqueta?'Editar etiqueta':'Nova etiqueta'}</h2><button type="button" aria-label="Fechar" disabled={busy} onClick={onClose}><X className="size-5 text-slate-400"/></button></header>
      {error && <p role="alert" className="text-red-300 text-sm">{error}</p>}
      <label className="block text-sm text-slate-300">Nome<input autoFocus required maxLength={80} value={nome} onChange={e=>setNome(e.target.value)} placeholder="Ex.: Interessados" className="block mt-2 w-full rounded-lg bg-[#101012] border border-[#34343a] p-3 text-white"/></label>
      <div className="flex gap-2 flex-wrap" aria-label="Cor da etiqueta">{cores.map(c=><button key={c} type="button" aria-label={`Cor ${c}`} aria-pressed={c===cor} onClick={()=>setCor(c)} style={{background:c}} className={`size-8 rounded-full ${c===cor?'ring-2 ring-offset-2 ring-offset-[#18181b] ring-white':''}`}/>)}</div>
      <label className="flex gap-2 text-sm text-slate-300 items-center"><input type="checkbox" checked={ativo} onChange={e=>setAtivo(e.target.checked)}/> Etiqueta ativa</label>
      <section className="rounded-xl border border-[#38383c] p-4 space-y-3">
        <div className="flex justify-between items-center gap-2"><h3 className="font-semibold text-white flex items-center gap-2"><Zap className="size-4 text-emerald-400"/> Automação</h3><label className="flex gap-2 items-center text-sm text-slate-300"><input type="checkbox" checked={automacaoAtiva} onChange={e=>setAutomacao(e.target.checked)} disabled={!ativo}/> Ativar</label></div>
        <p className="text-xs leading-relaxed text-slate-400">Ao adicionar esta etiqueta a um contato, as mensagens são programadas na fila. Alterações valem para novas associações; desativar ou remover a etiqueta cancela envios ainda pendentes. Respeita consentimento, respostas e descadastro.</p>
        {passos.map((p,i)=><div key={i} className="rounded-lg bg-[#101012] p-3 space-y-2">
          <div className="flex items-center justify-between text-xs text-slate-400"><span>Mensagem {i+1}</span><button type="button" aria-label={`Remover mensagem ${i+1}`} onClick={()=>setPassos(old=>old.filter((_,j)=>i!==j))}><Trash2 className="size-4"/></button></div>
          <select aria-label={`Modelo ${i+1}`} required value={p.mensagem_id || ''} onChange={e=>alterar(i,{mensagem_id:Number(e.target.value)})} className="w-full rounded-md bg-[#222225] border border-[#343439] px-2 py-2 text-sm text-white"><option value="">Escolher mensagem</option>{mensagens.filter(m=>m.ativo || m.id===p.mensagem_id).map(m=><option key={m.id} value={m.id}>{m.nome}{!m.ativo?' (inativa)':''}</option>)}</select>
          <div className="grid grid-cols-2 gap-2"><label className="text-xs text-slate-400">Horas após etiquetar<input type="number" min={0} max={8760} required value={p.horas} onChange={e=>alterar(i,{horas:e.target.valueAsNumber})} className="w-full rounded-md bg-[#222225] border border-[#343439] px-2 py-2 text-white mt-1"/></label>
          <label className="text-xs text-slate-400">Envio<select value={p.modo} onChange={e=>alterar(i,{modo:e.target.value as PassoEtiqueta['modo']})} className="w-full rounded-md bg-[#222225] border border-[#343439] px-2 py-2 text-white mt-1"><option value="aprovacao">Com aprovação</option><option value="auto">Automático</option></select></label></div>
        </div>)}
        <button type="button" disabled={passos.length>=10} className="flex items-center gap-2 text-emerald-400 text-sm font-medium disabled:opacity-40" onClick={()=>setPassos(old=>[...old,{mensagem_id:0,horas:24,modo:'aprovacao'}])}><Plus className="size-4"/> Adicionar mensagem</button>
        <p className="text-xs text-slate-500">Contatos sem consentimento registrado exigem aprovação e continuam sujeitos às regras de primeiro contato. As cadências de status existentes não são alteradas.</p>
      </section>
      <button disabled={busy} type="submit" className="w-full py-3 rounded-lg font-semibold bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-50">{busy?'Salvando…':'Salvar etiqueta'}</button>
    </form>
  </div>
}
