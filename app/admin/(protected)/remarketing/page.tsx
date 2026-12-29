'use client';
import { useEffect, useState, useRef } from 'react';
import Link from 'next/link';
import { Search, Plus, Tag, ChevronLeft, ChevronRight, MessageCircle, UserPlus, Settings2, ArrowLeft, CheckCheck, RefreshCw, Clock, ExternalLink, Zap } from 'lucide-react';
import { getContatos, getEtiquetas, getMensagens, addEtiquetaToContato, removeEtiquetaFromContato, type RemarketingContato, type RemarketingEtiqueta, type RemarketingMensagem } from '@/app/actions/remarketing';
import { getRegrasEtiqueta } from '@/app/actions/crm';
import { getInteracoesContato, moverContatoEstagio, concluirAtendimento, retomarAutomacao } from '@/app/actions/funil';
import { FUNIL_ESTAGIOS, type FunilEstagio } from '@/lib/funil-config';
import type { RegraEtiqueta } from '@/lib/crm-etiquetas';
import type { Interacao } from '@/lib/crm-interacoes';
import { CRMEtiquetaEditor } from '@/components/admin/crm-etiqueta-editor';
import { requireRead, useRemarketingRead, RemarketingLoadError } from '@/components/admin/remarketing-read';

const status: Record<FunilEstagio,string> = {lead_quente:'Lead quente',lead_morno:'Lead morno',lead_frio:'Lead frio',trial:'Em teste',cliente:'Cliente',perdido:'Perdido'};
const statusCor: Record<FunilEstagio,string> = {lead_quente:'#f97316',lead_morno:'#eab308',lead_frio:'#60a5fa',trial:'#a78bfa',cliente:'#34d399',perdido:'#94a3b8'};
const date = (d?: string|null)=>d ? new Date(d).toLocaleString('pt-BR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}) : '';
const iniciais=(c:RemarketingContato)=>(c.nome || c.telefone || '?').split(' ').slice(0,2).map(x=>x[0]).join('').toUpperCase();
const btn='rounded-lg border border-[#34343a] text-slate-300 hover:bg-[#262629] px-3 py-2 text-sm disabled:opacity-50';
function Chip({nome,cor}:{nome:string;cor:string}) {return <span className="inline-flex items-center gap-1.5 rounded-full border border-[#35353b] px-2 py-0.5 text-[11px] text-slate-200"><span className="size-2 rounded-full shrink-0" style={{backgroundColor:cor}}/>{nome}</span>}

export default function CRMPage() {
  const [contatos,setContatos]=useState<RemarketingContato[]>([]);
  const [etiquetas,setEtiquetas]=useState<RemarketingEtiqueta[]>([]);
  const [mensagens,setMensagens]=useState<RemarketingMensagem[]>([]);
  const [regras,setRegras]=useState<RegraEtiqueta[]>([]);
  const [search,setSearch]=useState('');
  const [filtro,setFiltro]=useState<'todos'|'atendimento'|FunilEstagio|number>('todos');
  const [page,setPage]=useState(1);
  const [total,setTotal]=useState(0);
  const [totalPages,setTotalPages]=useState(0);
  const [selected,setSelected]=useState<number|null>(null);
  const [mobileDetail,setMobileDetail]=useState(false);
  const [editor,setEditor]=useState<RemarketingEtiqueta|'nova'|null>(null);
  const [tagsOpen,setTagsOpen]=useState(false);
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState('');
  const [history,setHistory]=useState<Interacao[]|null>(null);
  const [historyError,setHistoryError]=useState(false);
  const historySeq=useRef(0);
  const {loading,loadError,run,invalidate}=useRemarketingRead();
  const contato=contatos.find(c=>c.id===selected);
  const filtroQuery=typeof filtro==='number'?{etiquetaId:filtro}:filtro==='atendimento'?{atendimento:true}:filtro==='todos'?{}:{estagio:filtro};

  function reload() {
    return run(async()=>{
      const [c,t,m,r]=await Promise.all([getContatos(page,50,search,filtroQuery),getEtiquetas(),getMensagens(),getRegrasEtiqueta()]);
      return {c:requireRead(c),t:requireRead(t),m:requireRead(m),r:requireRead(r)};
    },({c,t,m,r})=>{
      const rows=c.contatos??[];
      setContatos(rows);setEtiquetas(t.etiquetas??[]);setMensagens(m.mensagens??[]);setRegras(r.regras??[]);
      setTotal(c.pagination?.total??0);setTotalPages(c.pagination?.totalPages??0);
      setSelected(old=>rows.some(x=>x.id===old)?old:null);
    })
  }
  useEffect(()=>{
    invalidate();
    const timer=setTimeout(()=>{void reload()}, search?250:0);
    return ()=>clearTimeout(timer);
  },[search,filtro,page]); // eslint-disable-line react-hooks/exhaustive-deps

  function loadHistory(id: number) {
    const seq=++historySeq.current;setHistory(null);setHistoryError(false);
    void getInteracoesContato(id).then(r=>{
      if(seq!==historySeq.current)return;
      if(!r.success){setHistoryError(true);return;}
      setHistory((r.interacoes??[]).slice().reverse());
    }).catch(()=>{if(seq===historySeq.current)setHistoryError(true)});
  }
  useEffect(()=>{setTagsOpen(false);setNotice('');if(selected!==null)loadHistory(selected);else{historySeq.current++;setHistory(null)}},[selected]);

  function filter(v: typeof filtro){setFiltro(v);setPage(1);setSelected(null);setMobileDetail(false)}
  async function action(fn:()=>Promise<{success:boolean;error?:string;agendados?:number;aviso?:string}>, message: string) {
    setBusy(true);setNotice('');
    try {const r=await fn();if(!r.success){setNotice(r.error||'Não foi possível atualizar.');return;}
      setNotice(r.aviso ? `${message} • ${r.aviso}; nenhum envio agendado.` : r.agendados ? `${message} • ${r.agendados} mensagem(ns) na fila.` : message);
      await reload();if(selected!==null)loadHistory(selected);
    }catch{setNotice('Não foi possível atualizar. Confira e tente novamente.')}finally{setBusy(false)}
  }
  const rule=(id:number)=>regras.find(r=>r.etiqueta_id===id);
  const etiquetaAtiva=etiquetas.find(e=>e.id===filtro);
  const selectTag=(tag:RemarketingEtiqueta)=> {
    if(!contato)return;
    const applied=contato.etiquetas?.some(e=>e.id===tag.id);
    if(!applied && rule(tag.id)?.ativo && !window.confirm(`Aplicar "${tag.nome}" e programar suas mensagens para este contato?`))return;
    void action(()=>applied?removeEtiquetaFromContato(contato.id,tag.id):addEtiquetaToContato(contato.id,tag.id),applied?'Etiqueta removida.':'Etiqueta aplicada.');
  };
  if(loadError)return <RemarketingLoadError title="CRM" retry={reload}/>;
  return <div className="space-y-3">
    <div className="flex items-center justify-between gap-2 flex-wrap">
      <div className="text-sm text-slate-400">{loading?'Carregando contatos…':`${total} contato(s)`}</div>
      <div className="flex gap-2"><button aria-label="Atualizar contatos" onClick={reload} className={btn}><RefreshCw className="size-4"/></button><Link href="/admin/remarketing/contatos" className={`flex gap-2 items-center ${btn}`}><UserPlus className="size-4"/> Adicionar / importar</Link></div>
    </div>
    <div className="rounded-2xl border border-[#29292d] bg-[#101012] overflow-hidden grid min-h-[620px] lg:grid-cols-[minmax(300px,380px)_minmax(0,1fr)]">
      <aside className={`border-r border-[#29292d] min-w-0 ${mobileDetail?'hidden lg:block':''}`}>
        <div className="p-4 space-y-3 border-b border-[#29292d]">
          <div className="flex items-center justify-between"><h2 className="font-bold text-lg text-white">Contatos</h2><button type="button" className="flex gap-1.5 items-center text-emerald-400 text-xs hover:text-emerald-300 rounded-lg px-2 py-1 bg-emerald-900/20" onClick={()=>setEditor('nova')}><Plus className="size-4"/> Etiqueta</button></div>
          <label className="flex gap-2 items-center rounded-lg bg-[#202024] px-3 py-2"><Search className="size-4 text-slate-400"/><input aria-label="Buscar contatos" placeholder="Buscar nome ou telefone" value={search} onChange={e=>{setSearch(e.target.value);setPage(1);setSelected(null)}} className="min-w-0 w-full outline-none text-sm text-white bg-transparent"/></label>
          <div className="flex gap-1.5 flex-wrap max-h-36 overflow-y-auto" aria-label="Filtrar contatos">
            {[['todos','Todos'],['atendimento','Aguardando atendimento']] .map(([id,n])=><button key={id} aria-pressed={filtro===id} onClick={()=>filter(id as 'todos'|'atendimento')} className={`px-3 py-1.5 text-xs rounded-full ${filtro===id?'bg-emerald-500/20 text-emerald-300':'bg-[#222225] text-slate-300'}`}>{n}</button>)}
            {etiquetas.filter(t=>t.ativo).map(t=><button key={t.id} type="button" aria-pressed={filtro===t.id} onClick={()=>filter(t.id)} className={`flex gap-1.5 items-center px-2.5 py-1.5 rounded-full text-xs ${filtro===t.id?'ring-1 ring-emerald-400 bg-emerald-500/20 text-emerald-300':'bg-[#222225] text-slate-300'}`}><span className="size-2 rounded-full" style={{background:t.cor}}/>{t.nome}{rule(t.id)?.ativo && <Zap className="size-3 text-emerald-400"/>}</button>)}
          </div>
          <div className="flex items-center gap-2"><select aria-label="Filtrar status" value={typeof filtro==='string' && FUNIL_ESTAGIOS.includes(filtro as FunilEstagio)?filtro:''} onChange={e=>filter((e.target.value||'todos') as typeof filtro)} className="flex-1 min-w-0 bg-[#202024] text-slate-300 text-xs rounded-lg p-2"><option value="">Status do contato</option>{FUNIL_ESTAGIOS.map(x=><option value={x} key={x}>{status[x]}</option>)}</select>{etiquetaAtiva && <button onClick={()=>setEditor(etiquetaAtiva)} className={btn} title="Editar automação da etiqueta" aria-label="Editar etiqueta selecionada"><Settings2 className="size-4"/></button>}</div>
        </div>
        <div className="max-h-[55vh] overflow-y-auto min-h-[240px]" aria-busy={loading}>
          {loading ? <p className="p-8 text-center text-slate-400 text-sm">Buscando contatos…</p> : contatos.length===0 ? <p className="p-8 text-center text-sm text-slate-400">Nenhum contato encontrado.</p> : contatos.map(c=>
            <button type="button" key={c.id} onClick={()=>{setSelected(c.id);setMobileDetail(true)}} aria-pressed={selected===c.id} className={`flex w-full text-left gap-3 p-3.5 border-b border-[#252528] hover:bg-[#202024] ${selected===c.id?'bg-[#20332b]':''}`}>
              <span className="size-11 rounded-full bg-emerald-950 text-emerald-300 flex items-center justify-center font-semibold shrink-0">{iniciais(c)}</span>
              <span className="min-w-0 flex-1"><span className="flex justify-between gap-1"><span className="font-semibold text-white truncate text-sm">{c.nome || c.telefone}</span><span className="text-[10px] text-slate-500 whitespace-nowrap">{date(c.ultima_interacao)}</span></span>
                <span className="block text-xs text-slate-400 mt-1">{c.telefone}{c.atendimento_pendente_em?' • Aguardando atendimento':''}</span>
                <span className="flex flex-wrap gap-1 mt-1.5">{c.estagio && <Chip nome={status[c.estagio]??c.estagio} cor={statusCor[c.estagio]??'#888888'}/>} {c.etiquetas?.map(e=><Chip key={e.id} nome={e.nome} cor={e.cor}/>)}</span>
              </span>
            </button>)}
        </div>
        <div className="flex justify-between items-center p-3 text-xs text-slate-400 border-t border-[#29292d]"><button aria-label="Página anterior" disabled={page<=1||loading} onClick={()=>setPage(x=>x-1)} className={btn}><ChevronLeft className="size-4"/></button>{page} / {Math.max(totalPages,1)}<button aria-label="Próxima página" disabled={page>=totalPages||loading} onClick={()=>setPage(x=>x+1)} className={btn}><ChevronRight className="size-4"/></button></div>
      </aside>
      <section className={`min-w-0 bg-[#111714] flex flex-col ${mobileDetail?'':'hidden lg:flex'}`}>
        {contato && !loading ? <>
          <header className="bg-[#181b19] border-b border-[#2d332f] p-4 flex items-center gap-3 flex-wrap">
            <button aria-label="Voltar aos contatos" onClick={()=>setMobileDetail(false)} className="lg:hidden text-slate-300"><ArrowLeft className="size-5"/></button>
            <span className="size-12 rounded-full bg-emerald-950 text-emerald-300 flex items-center justify-center font-semibold">{iniciais(contato)}</span>
            <div className="flex-1 min-w-0"><h3 className="font-semibold truncate text-white">{contato.nome || contato.telefone}</h3><p className="text-xs text-slate-400">{contato.telefone} • {contato.bloqueado?'Bloqueado':contato.consentimento_status==='concedido'?'Consentimento registrado':'Sem consentimento registrado'}</p></div>
            {/^(?:55)?[1-9][0-9]{9,10}$/.test(contato.telefone.replace(/\D/g,'')) && <a target="_blank" rel="noreferrer" href={`https://wa.me/${contato.telefone.replace(/\D/g,'').length<=11?'55':''}${contato.telefone.replace(/\D/g,'')}`} className="flex items-center gap-2 text-emerald-400 text-sm"><ExternalLink className="size-4"/> WhatsApp</a>}
          </header>
          <div className="bg-[#181b19] p-4 space-y-3 border-b border-[#2d332f]">
            <div className="flex items-center gap-2 flex-wrap"><span className="text-xs text-slate-400">Status:</span><select aria-label="Status do contato" disabled={busy} value={contato.estagio || 'lead_frio'} onChange={e=>{const value=e.target.value as FunilEstagio;if(window.confirm('Alterar status e reiniciar a cadência de status deste contato?'))void action(()=>moverContatoEstagio(contato.id,value),'Status atualizado.')}} className="text-xs text-white px-2 py-1.5 rounded bg-[#2a302c]">{FUNIL_ESTAGIOS.map(x=><option value={x} key={x}>{status[x]}</option>)}</select>{contato.etiquetas?.map(e=><Chip key={e.id} nome={e.nome} cor={e.cor}/>)}<button disabled={busy} onClick={()=>setTagsOpen(x=>!x)} className="flex gap-1 items-center text-emerald-400 text-xs font-semibold"><Tag className="size-3.5"/> Etiquetar <Plus className="size-3"/></button></div>
            {tagsOpen && <div className="flex flex-wrap gap-2">{etiquetas.filter(e=>e.ativo||contato.etiquetas?.some(t=>t.id===e.id)).map(e=><button disabled={busy} type="button" key={e.id} aria-pressed={!!contato.etiquetas?.some(t=>t.id===e.id)} onClick={()=>selectTag(e)} className={`flex gap-2 items-center px-2 py-1.5 rounded-lg border text-xs ${contato.etiquetas?.some(t=>t.id===e.id)?'border-emerald-400 text-emerald-300':'border-[#3b403c] text-slate-300'}`}><span className="size-2 rounded-full" style={{background:e.cor}}/>{e.nome}{rule(e.id)?.ativo&&<Zap className="size-3"/>}</button>)}<button onClick={()=>setEditor('nova')} className="text-xs text-emerald-400">+ Nova etiqueta</button></div>}
            {(contato.atendimento_pendente_em||contato.automacao_pausada_em) && <div className="flex gap-2 items-center flex-wrap"><span className="text-amber-300 text-xs flex gap-1 items-center"><Clock className="size-3.5"/> Automação pausada</span>{contato.atendimento_pendente_em && <button disabled={busy} className={btn} onClick={()=>action(()=>concluirAtendimento(contato.id),'Atendimento concluído.')}><CheckCheck className="inline size-4 mr-1"/> Marcar atendido</button>}{contato.automacao_pausada_em && <button disabled={busy} className={btn} onClick={()=>action(()=>retomarAutomacao(contato.id),'Automação retomada.')}>Retomar</button>}</div>}
            {notice && <p role="status" className="text-xs text-emerald-200">{notice}</p>}
          </div>
          <div className="flex-1 min-h-[280px] max-h-[52vh] overflow-auto p-5 space-y-3">
            <p className="text-xs text-center text-slate-400">Histórico registrado no ZapFlash</p>
            {historyError ? <button className={btn} onClick={()=>loadHistory(contato.id)}>Erro ao carregar. Tentar novamente</button> : history===null ? <p className="text-slate-400 text-sm text-center">Carregando histórico…</p> : history.length===0 ? <p className="text-slate-500 text-sm text-center mt-12">Ainda não há mensagens registradas para este contato.</p> : history.map(i=><div key={i.id} className={`flex ${i.direcao==='saida'?'justify-end':i.direcao==='entrada'?'justify-start':'justify-center'}`}><div className={`max-w-[85%] whitespace-pre-wrap break-words rounded-xl text-sm p-3 ${i.direcao==='saida'?'bg-[#18543d] text-white':i.direcao==='entrada'?'bg-[#262d28] text-white':'text-xs text-slate-400 bg-[#222824]'}`}>{i.conteudo||i.tipo.replace(/_/g,' ')}<span className="block text-[10px] text-slate-400 text-right mt-1">{date(i.created_at)}</span></div></div>)}
          </div>
          <footer className="border-t border-[#2d332f] bg-[#181b19] px-4 py-3 text-xs text-slate-400">Mensagens programadas e aprovações ficam na <Link href="/admin/remarketing/fila" className="text-emerald-400">Fila</Link>. Para conversar manualmente, abra o WhatsApp.</footer>
        </> : <div className="flex flex-col items-center justify-center flex-1 gap-3 p-8 text-center"><MessageCircle className="size-14 text-emerald-600/50"/><h3 className="text-xl text-white font-semibold">Seus contatos, sem complicação.</h3><p className="text-sm text-slate-400 max-w-sm">Escolha um contato para ver a conversa, adicionar etiquetas e acompanhar as automações.</p></div>}
      </section>
    </div>
    {editor && <CRMEtiquetaEditor etiqueta={editor==='nova'?undefined:editor} regra={editor==='nova'?undefined:rule(editor.id)} mensagens={mensagens} onClose={()=>setEditor(null)} onSaved={()=>{setEditor(null);void reload()}}/>}
  </div>
}
