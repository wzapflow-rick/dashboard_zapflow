'use client';
import {useEffect,useRef,useState,useCallback} from 'react';
import Link from 'next/link';
import {ArrowLeft,ChevronDown,ChevronLeft,ChevronRight,Check,CheckCheck,MessageCircle,Plus,Search,Send,Tag,RefreshCw,PanelRight, X,UserPlus,FileText,ImageIcon,Mic,Video,Clock3,WifiOff,MoreHorizontal,ExternalLink,NotebookPen,Settings2} from 'lucide-react';
import {getInbox,getConversaInbox,salvarConversaComoLead,adicionarProspecto,adicionarNotaInbox,getNotasInbox,atualizarLeadInbox,enviarMensagemInbox,getMidiaInbox,getLeadInbox,getEtiquetasInbox,aplicarEtiquetaInbox,removerEtiquetaInbox,concluirAtendimentoInbox} from '@/app/actions/crm-inbox';
import {type RemarketingEtiqueta,type RemarketingMensagem} from '@/app/actions/remarketing';
import {moverContatoEstagio,retomarAutomacao} from '@/app/actions/funil';
import {FUNIL_ESTAGIOS,type FunilEstagio} from '@/lib/funil-config';
import {NOTE_CATEGORIES,type NoteCategory,type InboxRow,type InboxLead,type InboxNote,type ConversationMessage} from '@/lib/crm-inbox-types';
import type {RegraEtiqueta} from '@/lib/crm-etiquetas';
import {CRMEtiquetaEditor} from '@/components/admin/crm-etiqueta-editor';

const stages:Record<FunilEstagio,string>={lead_frio:'Novo lead',lead_morno:'Em conversa',lead_quente:'Interessado',trial:'Em teste',cliente:'Cliente',perdido:'Sem interesse'};
const baseBtn='shrink-0 rounded-lg px-3 py-2 text-sm text-slate-300 hover:bg-[#292d2a] hover:text-white disabled:opacity-40';
const field='w-full rounded-lg bg-[#202421] border border-[#343a35] px-3 py-2.5 text-sm text-white outline-none focus:border-emerald-500';
const date=(v?:string|null)=>v?new Date(v).toLocaleString('pt-BR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}):'';
const time=(v?:string|null)=>v?new Date(v).toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'}):'';
const name=(r:InboxRow)=>r.lead?.nome||r.nome||r.telefone||'Contato WhatsApp';
const initials=(r:InboxRow)=>name(r).split(' ').slice(0,2).map(v=>v[0]).join('').toUpperCase();
const filterItems=[{id:'all',label:'Todas'},{id:'leads',label:'Leads'},{id:'pending',label:'Atendimento'},{id:'unread',label:'Não lidas'}] as const;
type Filter=typeof filterItems[number]['id'];

function Avatar({row,size='size-11'}:{row:InboxRow;size?:string}){return <span className={`${size} shrink-0 flex items-center justify-center rounded-full bg-emerald-950/90 border border-emerald-800/40 text-sm font-semibold text-emerald-300`}>{initials(row)}</span>}
function Chip({nome,cor}:{nome:string;cor:string}){return <span className="inline-flex gap-1.5 items-center text-[11px] leading-5 px-2 rounded-full bg-[#26312b] text-slate-200"><span className="size-2 rounded-full" style={{backgroundColor:cor}}/>{nome}</span>}
function useMedia(){
  const [media,setMedia]=useState<Record<string,{mime:string;url:string}|null>>({});
  const [loading,setLoading]=useState<string|null>(null);
  const [error,setError]=useState<Record<string,string>>({});
  const generation=useRef(0);
  const reset=()=>{generation.current++;setMedia(old=>{Object.values(old).forEach(m=>m&&URL.revokeObjectURL(m.url));return{}});setError({});setLoading(null)};
  const load=async(jid:string,id:string)=>{
    const g=generation.current;setLoading(id);setError(x=>({...x,[id]:''}));
    try{const r=await getMidiaInbox(jid,id);if(g!==generation.current)return;if(!r.success){setError(x=>({...x,[id]:r.error}));return;}
      const bytes=Uint8Array.from(atob(r.base64),c=>c.charCodeAt(0));const url=URL.createObjectURL(new Blob([bytes],{type:r.mime}));
      setMedia(old=>({...old,[id]:{mime:r.mime,url}}));
    }catch{if(g===generation.current)setError(x=>({...x,[id]:'Não foi possível abrir a mídia.'}))}finally{if(g===generation.current)setLoading(null)}
  };
  return {media,loading,error,load,reset};
}

export default function InboxPage({operator=false}:{operator?:boolean}={}){
  const [rows,setRows]=useState<InboxRow[]>([]);
  const [selected,setSelected]=useState<InboxRow|null>(null);
  const [filter,setFilter]=useState<Filter>('all');
  const [search,setSearch]=useState('');
  const [tagFilter,setTagFilter]=useState<number|undefined>();
  const [page,setPage]=useState(1);const [pages,setPages]=useState(1);const [total,setTotal]=useState(0);
  const [connection,setConnection]=useState('unknown'); const [warning,setWarning]=useState<string|null>(null);const [listError,setListError]=useState('');
  const [listLoading,setListLoading]=useState(true);
  const [messages,setMessages]=useState<ConversationMessage[]>([]);const [messageLoading,setMessageLoading]=useState(false);
  const [messageWarning,setMessageWarning]=useState<string|null>(null);const [historyPage,setHistoryPage]=useState(1);const [more,setMore]=useState(false);
  const [etiquetas,setEtiquetas]=useState<RemarketingEtiqueta[]>([]);const [templates,setTemplates]=useState<RemarketingMensagem[]>([]);const [rules,setRules]=useState<RegraEtiqueta[]>([]);
  const [noteList,setNoteList]=useState<InboxNote[]>([]);const [notesError,setNotesError]=useState('');
  const [noteCategory,setNoteCategory]=useState<NoteCategory>('Contexto');const [note,setNote]=useState('');
  const [draft,setDraft]=useState('');const [sending,setSending]=useState(false);const [uncertain,setUncertain]=useState(false);
  const [busy,setBusy]=useState(false);const [alert,setAlert]=useState('');
  const [details,setDetails]=useState(false);const [mobileChat,setMobileChat]=useState(false);
  const [showTag,setShowTag]=useState(false);const [newTag,setNewTag]=useState(false);const [showMenu,setShowMenu]=useState(false);
  const [showNew,setShowNew]=useState(false);const [newName,setNewName]=useState('');const [newPhone,setNewPhone]=useState('');const [rename,setRename]=useState(false);const [nameDraft,setNameDraft]=useState('');
  const listSeq=useRef(0),chatSeq=useRef(0),noteSeq=useRef(0),scrollBox=useRef<HTMLDivElement>(null),selectedRef=useRef<InboxRow|null>(null),sendLock=useRef(false),pendingDrafts=useRef<Record<string,string>>({}),lastSentRef=useRef<string|null>(null),acknowledgedUncertain=useRef(new Set<string>());
  const media=useMedia();
  const refreshList=useCallback(async(silent=false)=>{
    const seq=++listSeq.current;if(!silent)setListLoading(true);
    try{const r=await getInbox({search,filter,etiqueta:tagFilter,page});
      if(seq!==listSeq.current)return;if(!r.success){setListError(r.error);return;}
      setRows(r.rows);setConnection(r.state);setWarning(r.providerWarning);setTotal(r.total);setPages(Math.max(1,r.pages));setListError('');
      // Preserve the open chat even when search/filter no longer includes it.
      setSelected(old=>old?(r.rows.find(x=>x.jid===old.jid||x.alias===old.jid)||old):null);
    }catch{if(seq===listSeq.current)setListError('Não foi possível carregar as conversas.');}
    finally{if(seq===listSeq.current)setListLoading(false);}
  },[search,filter,tagFilter,page]);
  const loadTags=async()=>{try{const r=await getEtiquetasInbox();if(r.success){setEtiquetas(r.etiquetas);setTemplates(r.mensagens);setRules(r.regras);}else setAlert('Não foi possível carregar as etiquetas.');}catch{setAlert('Não foi possível carregar as etiquetas.')}};
  useEffect(()=>{const timer=setTimeout(()=>void refreshList(),search?250:0);return()=>{clearTimeout(timer);listSeq.current++}},[refreshList,search]);
  useEffect(()=>{void loadTags()},[]);
  useEffect(()=>{const t=setInterval(()=>{if(document.visibilityState==='visible')void refreshList(true)},20000);return()=>clearInterval(t)},[refreshList]);
  function openChat(row:InboxRow){
    if(selectedRef.current)pendingDrafts.current[selectedRef.current.jid]=draft;
    selectedRef.current=row;setSelected(row);setMobileChat(true);setDetails(false);setShowTag(false);setRename(false);setDraft(pendingDrafts.current[row.jid]||'');setAlert('');setUncertain(false);setNote('');setMessages([]);setMore(false);setHistoryPage(1);setNoteList([]);media.reset();
  }
  const readChat=useCallback(async (row:InboxRow,p=1,silent=false)=>{
    const seq=++chatSeq.current;if(!silent)setMessageLoading(true);
    const oldAtBottom=scrollBox.current?scrollBox.current.scrollHeight-scrollBox.current.scrollTop-scrollBox.current.clientHeight<100:true;
    const oldHeight=scrollBox.current?.scrollHeight||0;
    try{
      const r=await getConversaInbox(row.jid,row.lead?.id,p);
      if(seq!==chatSeq.current||selectedRef.current?.jid!==row.jid)return;
      if(!r.success){setMessageWarning(r.error);return;}
      setMessageWarning(r.warning);
      if(r.messages.some(m=>(m.uncertain||m.pending)&&!acknowledgedUncertain.current.has(m.id)))setUncertain(true);
      setMessages(old=>{const map=new Map<string,ConversationMessage>();if(p>1||silent)old.forEach(m=>map.set(m.id,m));r.messages.forEach(m=>map.set(m.id,m));
        // If the provider no longer shows a pending local record after resolving it, remove it.
        if(p===1&&silent&&!r.warning)for(const [id,m] of map)if(m.pending&&!r.messages.some(x=>x.id===id))map.delete(id);
        return [...map.values()].sort((a,b)=>String(a.at||'').localeCompare(String(b.at||'')))});
      if(!silent){setMore(r.hasMore);setHistoryPage(p);}
      requestAnimationFrame(()=>{const el=scrollBox.current;if(!el)return;if(p>1)el.scrollTop+=el.scrollHeight-oldHeight;else if(!silent||oldAtBottom)el.scrollTop=el.scrollHeight});
    }catch{if(seq===chatSeq.current)setMessageWarning('Não foi possível atualizar as mensagens.')}
    finally{if(seq===chatSeq.current)setMessageLoading(false);}
  },[]);
  const readNotes=useCallback(async(leadId:number)=>{
    const seq=++noteSeq.current;setNotesError('');
    try{const r=await getNotasInbox(leadId);if(seq!==noteSeq.current)return;if(r.success)setNoteList(r.notas);else setNotesError(r.error)}
    catch{if(seq===noteSeq.current)setNotesError('Não foi possível carregar as notas.')}
  },[]);
  useEffect(()=>{
    selectedRef.current=selected;if(!selected){chatSeq.current++;noteSeq.current++;return;}
    void readChat(selected);if(selected.lead)void readNotes(selected.lead.id);
    const timer=setInterval(()=>{if(document.visibilityState==='visible'&&!sendLock.current&&selectedRef.current)void readChat(selectedRef.current,1,true)},8000);
    return()=>{clearInterval(timer);chatSeq.current++;noteSeq.current++};
  },[selected?.jid,selected?.lead?.id,readChat,readNotes]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(()=>{selectedRef.current=selected},[selected]);
  const activeLead=selected?.lead;
  const connected=connection==='open';
  const ruleFor=(id:number)=>rules.find(r=>r.etiqueta_id===id);
  const updateSelectedLead=(lead:InboxLead,jid?:string)=>{
    const r=selectedRef.current;
    if(!r||jid&&r.jid!==jid)return;
    const updated={...r,nome:lead.nome||r.nome,lead};selectedRef.current=updated;setSelected(updated);
  };
  async function saveNew(e:React.FormEvent){
    e.preventDefault();if(busy)return;setBusy(true);setAlert('');
    try{const r=await adicionarProspecto({nome:newName,telefone:newPhone});if(!r.success){setAlert(r.error);return;}
      setShowNew(false);setNewName('');setNewPhone('');setFilter('all');setSearch('');setTagFilter(undefined);setPage(1);
      openChat({jid:r.jid,alias:null,nome:r.lead.nome,telefone:r.lead.telefone,preview:'',at:null,unread:0,fromMe:false,lead:r.lead});await refreshList(true);
    }catch{setAlert('Não foi possível adicionar o prospecto.')}finally{setBusy(false)}
  }
  async function saveLead(){
    const r=selectedRef.current;if(!r||busy)return;setBusy(true);setAlert('');
    try{const result=await salvarConversaComoLead(r.jid);if(!result.success){setAlert(result.error);return;}updateSelectedLead(result.lead,r.jid);await refreshList(true);}
    catch{setAlert('Não foi possível salvar o lead.')}finally{setBusy(false)}
  }
  async function leadAction(fn:()=>Promise<{success:boolean;error?:string;aviso?:string;agendados?:number}>,msg:string){
    if(busy)return;setBusy(true);setAlert('');
    try{const r=await fn();if(!r.success){setAlert(r.error||'Não foi possível atualizar.');return;}
      setAlert(r.aviso?msg+' • '+r.aviso:r.agendados?msg+' • '+r.agendados+' mensagem(ns) agendada(s).':msg);await refreshList(true);
      // Direct lookup by the exact visible JID works even when a filter excludes the updated lead.
      const current=selectedRef.current;if(current?.lead){const found=await getLeadInbox(current.lead.id);if(found.success)updateSelectedLead(found.lead,current.jid);}
    }catch{setAlert('Não foi possível atualizar.')}finally{setBusy(false)}
  }
  async function addNote(e:React.FormEvent){
    e.preventDefault();const lead=selectedRef.current?.lead;if(!lead||!note.trim()||busy)return;setBusy(true);setAlert('');
    try{const r=await adicionarNotaInbox(lead.id,noteCategory,note);if(!r.success){setAlert(r.error);return;}
      setNote('');await readNotes(lead.id);setAlert('Nota interna salva.');}catch{setAlert('Não foi possível salvar a nota.')}finally{setBusy(false)}
  }
  async function send(e:React.FormEvent){
    e.preventDefault();const row=selectedRef.current;const body=draft.trim();
    if(!row?.lead||!body||!connected||sendLock.current||uncertain)return;
    sendLock.current=true;setSending(true);setAlert('');
    const id=crypto.randomUUID();lastSentRef.current=id;
    try{const r=await enviarMensagemInbox({leadId:row.lead.id,jid:row.jid,texto:body,requestId:id});
      if(!r.success){if(selectedRef.current?.jid===row.jid){setAlert(r.error);if(r.uncertain)setUncertain(true);}return;}
      pendingDrafts.current[row.jid]='';
      if(selectedRef.current?.jid===row.jid){setDraft('');setMessages(old=>[...old.filter(m=>m.id!==r.id),{id:r.id,jid:row.jid,alias:null,fromMe:true,text:r.texto,kind:'texto',at:new Date().toISOString(),status:r.status,media:false,local:true}]);requestAnimationFrame(()=>{if(scrollBox.current)scrollBox.current.scrollTop=scrollBox.current.scrollHeight});void readChat(row,1,true);}
      void refreshList(true);
    }catch{if(selectedRef.current?.jid===row.jid){setUncertain(true);setAlert('Não foi possível confirmar o envio. Confira a conversa antes de tentar novamente.');}}finally{sendLock.current=false;setSending(false);}
  }
  function toggleTag(t:RemarketingEtiqueta){
    if(!activeLead)return;
    const applied=activeLead.etiquetas.some(e=>e.id===t.id);
    if(!applied&&ruleFor(t.id)?.ativo&&!confirm('Esta etiqueta tem automação ativa. Programar suas mensagens para este lead?'))return;
    void leadAction(()=>applied?removerEtiquetaInbox(activeLead.id,t.id):aplicarEtiquetaInbox(activeLead.id,t.id),applied?'Etiqueta removida.':'Etiqueta aplicada.');
  }
  const allowedSend=!!activeLead&&activeLead.ativo&&!activeLead.bloqueado&&!activeLead.opt_out_em&&activeLead.consentimento_status!=='revogado';
  const renderMedia=(m:ConversationMessage)=>{
    const a=media.media[m.id];if(a){if(a.mime.startsWith('image/'))return <img src={a.url} alt="Imagem recebida" className="rounded-lg max-h-64 max-w-full object-contain mb-2"/>;
      if(a.mime.startsWith('audio/'))return <audio controls src={a.url} className="max-w-full mb-2"/>;
      if(a.mime.startsWith('video/'))return <video controls src={a.url} className="rounded-lg max-h-64 max-w-full mb-2"/>;
      return <a href={a.url} download="documento.pdf" className="text-sm underline block mb-2">Baixar documento</a>}
    return <div className="mb-2"><button type="button" disabled={media.loading===m.id} onClick={()=>void media.load(selected!.jid,m.id)} className="flex items-center gap-2 text-sm bg-black/20 rounded-lg p-3 w-full"><FileText className="size-4"/>{media.loading===m.id?'Carregando…':'Abrir '+m.kind.toLowerCase()}</button>{media.error[m.id]&&<p className="text-xs text-amber-200">{media.error[m.id]}</p>}</div>
  };
  return <div className="space-y-2">
    <div className="flex items-center justify-between gap-2 text-xs"><div className="flex items-center gap-2 text-slate-400"><span className={`size-2 rounded-full ${connected?'bg-emerald-400':'bg-amber-400'}`}/><span className="font-medium text-slate-200">WhatsApp ZapFlow</span><span>{connected?'Conectado':connection==='unknown'?'Conexão não confirmada':'Desconectado'}</span></div><button className="text-slate-400 hover:text-white flex gap-1 items-center" type="button" onClick={()=>void refreshList()}><RefreshCw className="size-3.5"/> Atualizar</button></div>
    {(warning||listError)&&<p role="alert" className="rounded-lg bg-amber-500/10 border border-amber-500/20 text-amber-200 p-2 text-xs">{listError||warning}</p>}
    <div className="flex h-[calc(100dvh-220px)] min-h-[530px] border border-[#2b302c] rounded-xl overflow-hidden bg-[#121614]">
      {/* one practical sidebar, no cards or pipeline */}
      <aside className={`w-full lg:w-[340px] xl:w-[365px] shrink-0 flex-col border-r border-[#2c312e] bg-[#171b18] ${mobileChat?'hidden lg:flex':'flex'}`}>
        <div className="p-4 pb-3 space-y-3"><div className="flex justify-between items-center"><h2 className="text-xl font-semibold text-white">Conversas</h2><button type="button" onClick={()=>{setShowNew(true);setAlert('')}} className="rounded-lg bg-emerald-600 text-white px-3 py-2 text-sm flex items-center gap-1.5 hover:bg-emerald-500"><Plus className="size-4"/> Novo lead</button></div>
          <label className="flex items-center gap-2 bg-[#262b27] rounded-lg p-2.5"><Search className="size-4 text-slate-400"/><input aria-label="Pesquisar conversas" placeholder="Buscar nome, número ou última mensagem" value={search} onChange={e=>{setSearch(e.target.value);setPage(1)}} className="bg-transparent outline-none text-white text-sm w-full"/></label>
          <div className="flex gap-1 flex-wrap">{filterItems.map(f=><button key={f.id} aria-pressed={filter===f.id} onClick={()=>{setFilter(f.id);setPage(1)}} className={`px-2.5 py-1.5 text-xs rounded-full ${filter===f.id?'bg-emerald-600/25 text-emerald-300 font-semibold':'bg-[#292e2a] text-slate-300'}`}>{f.label}</button>)}</div>
          <div className="flex gap-2"><label className="relative flex-1"><Tag className="absolute left-2.5 top-2.5 size-4 text-slate-400"/><select aria-label="Filtrar por etiqueta" className="pl-9 pr-2 py-2 bg-[#262b27] text-xs rounded-lg text-slate-300 w-full" value={tagFilter||''} onChange={e=>{setTagFilter(e.target.value?Number(e.target.value):undefined);setPage(1)}}><option value="">Todas as etiquetas</option>{etiquetas.filter(e=>e.ativo).map(t=><option value={t.id} key={t.id}>{t.nome}</option>)}</select></label>{!operator&&<button type="button" aria-label="Criar etiqueta" onClick={()=>setNewTag(true)} className="px-3 rounded-lg bg-[#262b27] text-emerald-300"><Plus className="size-4"/></button>}</div>
        </div>
        <div className="flex-1 overflow-y-auto min-h-0" aria-busy={listLoading}>
          {listLoading&&!rows.length?<p className="p-8 text-center text-slate-400 text-sm">Sincronizando conversas…</p>:!rows.length?<p className="p-8 text-center text-slate-400 text-sm">{listError?'Não foi possível carregar a lista.':'Nenhuma conversa encontrada.'}</p>:rows.map(row=><button key={row.jid} type="button" onClick={()=>openChat(row)} aria-pressed={selected?.jid===row.jid} className={`w-full flex gap-3 px-4 py-3 text-left items-center hover:bg-[#252e28] border-b border-[#272c28] ${selected?.jid===row.jid?'bg-[#263c30]':''}`}>
            <Avatar row={row}/><div className="min-w-0 flex-1"><div className="flex justify-between items-center gap-2"><span className="font-semibold text-white text-sm truncate">{name(row)}</span><span className={`text-[10px] shrink-0 ${row.unread?'text-emerald-400':'text-slate-500'}`}>{time(row.at)}</span></div>
              <div className="flex justify-between items-center gap-2 mt-1"><span className="text-xs truncate text-slate-400">{row.preview?(row.fromMe?'Você: ':'')+row.preview:row.telefone||'Contato'}</span>{row.unread>0&&<span className="rounded-full bg-emerald-500 text-[#102019] text-[10px] font-bold px-1.5">{row.unread}</span>}</div>
              {row.lead&&<div className="flex items-center gap-1 mt-1.5 truncate"><span className="text-emerald-300 text-[10px]">• Lead</span>{row.lead.etiquetas.slice(0,2).map(t=><Chip nome={t.nome} cor={t.cor} key={t.id}/>)}{row.lead.etiquetas.length>2&&<span className="text-xs text-slate-400">+{row.lead.etiquetas.length-2}</span>}</div>}
            </div></button>)}
        </div>
        <footer className="flex justify-between items-center p-2 border-t border-[#29312b] text-[11px] text-slate-400"><button aria-label="Página anterior" disabled={page<=1||listLoading} onClick={()=>setPage(p=>p-1)} className={baseBtn}><ChevronLeft className="size-4"/></button>{total} conversas • {page}/{pages}<button aria-label="Próxima página" disabled={page>=pages||listLoading} onClick={()=>setPage(p=>p+1)} className={baseBtn}><ChevronRight className="size-4"/></button></footer>
      </aside>
      <section className={`min-w-0 flex-1 flex-col relative ${mobileChat?'flex':'hidden lg:flex'}`}>
        {!selected ? <div className="flex-1 flex flex-col items-center justify-center p-8 text-center"><div className="rounded-full bg-emerald-950 p-6 mb-4"><MessageCircle className="size-12 text-emerald-400"/></div><h3 className="text-white text-xl font-medium">Seu WhatsApp de trabalho</h3><p className="text-slate-400 text-sm mt-2 max-w-xs">Selecione uma conversa para conversar, salvar o lead e registrar dúvidas ou feedbacks.</p><button onClick={()=>setShowNew(true)} className="mt-5 px-4 py-2 rounded-lg border border-emerald-800 text-emerald-300 flex gap-2 items-center"><Plus className="size-4"/> Começar uma prospecção</button></div>:<>
          <header className="flex gap-3 items-center p-3 sm:p-4 bg-[#1c211d] border-b border-[#303630]"><button className="lg:hidden text-slate-200" aria-label="Voltar às conversas" onClick={()=>setMobileChat(false)}><ArrowLeft className="size-5"/></button><Avatar row={selected} size="size-10"/><div className="flex-1 min-w-0"><h3 className="font-semibold text-white truncate">{name(selected)}</h3><p className="text-xs text-slate-400 truncate">{selected.telefone||'Contato WhatsApp'}{activeLead?' • Lead cadastrado':''}</p></div>
            {!activeLead?<button type="button" disabled={busy} onClick={saveLead} className="bg-emerald-600 text-xs text-white rounded-lg px-3 py-2 flex items-center gap-1.5 disabled:opacity-40"><UserPlus className="size-4"/><span>Salvar lead</span></button>:<button type="button" aria-label="Detalhes do lead" onClick={()=>setDetails(v=>!v)} className={`${baseBtn} flex items-center gap-1.5 ${details?'bg-emerald-950 text-emerald-300':''}`}><PanelRight className="size-4"/><span className="hidden sm:inline">Lead</span></button>}
            <button type="button" aria-label="Mais opções" onClick={()=>setShowMenu(v=>!v)} className={baseBtn}><MoreHorizontal className="size-5"/></button>
            {showMenu&&<div className="absolute z-20 top-16 right-2 bg-[#232923] border border-[#3a423b] shadow-lg rounded-lg p-2 min-w-44"><button onClick={()=>{void readChat(selected);setShowMenu(false)}} className="block text-left text-sm text-slate-200 p-2 w-full hover:bg-[#303832] rounded">Atualizar conversa</button>{selected.telefone&&/^\d{10,15}$/.test(selected.telefone)&&<a href={`https://wa.me/${selected.telefone}`} rel="noreferrer" target="_blank" className="block text-sm text-slate-200 p-2 hover:bg-[#303832] rounded">Abrir no WhatsApp</a>}</div>}
          </header>
          {activeLead&&<div className="px-4 py-2 border-b border-[#2c342e] bg-[#1a211b] flex flex-wrap gap-1.5 items-center"><span className="text-xs text-slate-400">{stages[activeLead.estagio]||activeLead.estagio}</span>{activeLead.etiquetas.map(t=><Chip key={t.id} {...t}/>)}<button onClick={()=>{setDetails(true);setShowTag(true)}} className="text-xs font-medium text-emerald-400 flex gap-1 items-center ml-1"><Tag className="size-3.5"/> Etiquetar</button>{activeLead.atendimento_pendente_em&&<span className="text-[11px] ml-auto text-amber-300">Aguardando atendimento</span>}</div>}
          <div ref={scrollBox} className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6 space-y-3 bg-[#101b15]" style={{backgroundImage:'radial-gradient(#243329 0.65px, transparent 0.65px)',backgroundSize:'18px 18px'}}>
            {messageWarning&&<p role="alert" className="text-xs text-center p-2 bg-[#373023] border border-amber-700/40 rounded text-amber-200">{messageWarning}</p>}
            {more&&<div className="text-center"><button onClick={()=>readChat(selected,historyPage+1)} disabled={messageLoading} className="text-xs rounded-full bg-[#28352c] px-4 py-2 text-slate-300">Carregar mensagens anteriores</button></div>}
            {messageLoading&&!messages.length?<p className="text-center text-sm text-slate-400">Sincronizando mensagens…</p>:!messages.length?<p className="text-center text-sm text-slate-400 mt-12">Nenhuma mensagem disponível nesta conversa.</p>:messages.map((m,i)=><div key={m.id}>
              {(i===0||m.at?.slice(0,10)!==messages[i-1].at?.slice(0,10))&&m.at&&<div className="text-center mb-3"><span className="text-[11px] text-slate-400 bg-[#263029] rounded-md px-3 py-1">{new Date(m.at).toLocaleDateString('pt-BR')}</span></div>}
              <div className={`flex ${m.fromMe?'justify-end':'justify-start'}`}><div className={`relative py-2 px-3 text-sm whitespace-pre-wrap break-words max-w-[88%] sm:max-w-[75%] rounded-xl shadow-sm ${m.fromMe?'bg-[#164d35] text-white rounded-tr-sm':'bg-[#272e28] text-slate-100 rounded-tl-sm'}`}>{m.media&&renderMedia(m)}{m.text}<div className="mt-1 text-[10px] flex justify-end items-center gap-1 text-slate-400">{m.autor&&<span>{m.autor} • </span>}{time(m.at)}{m.fromMe&&<span title={m.status||'Mensagem enviada'}>{m.uncertain||m.pending?' • Sem confirmação':m.status==='READ'||m.status==='DELIVERY_ACK'?<CheckCheck className="size-3.5 text-emerald-300"/>:<Check className="size-3.5"/>}</span>}</div></div></div>
            </div>)}
          </div>
          <footer className="bg-[#1c211d] p-3 border-t border-[#303630] space-y-2">
            {alert&&!showNew&&<p role="status" className="text-xs text-amber-200">{alert}</p>}
            {uncertain&&<div className="text-xs text-amber-200 flex gap-2 items-center">Confira se a mensagem chegou antes de qualquer novo envio.<button className="underline" onClick={()=>{messages.filter(m=>m.uncertain||m.pending).forEach(m=>acknowledgedUncertain.current.add(m.id));setUncertain(false);void readChat(selected)}}>Conferi, atualizar</button></div>}
            {allowedSend?<form onSubmit={send} className="flex items-end gap-2"><textarea aria-label="Mensagem" rows={1} maxLength={4000} value={draft} disabled={sending||uncertain||!connected} placeholder={connected?'Digite uma mensagem…':'WhatsApp desconectado'} onChange={e=>setDraft(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();e.currentTarget.form?.requestSubmit()}}} className="min-w-0 flex-1 resize-none rounded-xl bg-[#2b332d] px-4 py-3 text-sm text-white focus:outline-none focus:ring-1 focus:ring-emerald-600 disabled:opacity-50"/>
              <button aria-label="Enviar mensagem" type="submit" disabled={!draft.trim()||sending||!connected||uncertain} className="rounded-full bg-emerald-600 hover:bg-emerald-500 text-white p-3 disabled:opacity-40"><Send className="size-5"/></button></form>:<div className="text-center text-sm text-slate-400 py-2">{!activeLead?'Salve esta conversa como lead para responder pelo CRM.':'Contato bloqueado, inativo ou descadastrado. Envio indisponível.'}</div>}
            <p className="text-[10px] text-slate-500">{connected?'Envio manual pela conta ZapFlow. Nenhum disparo automático nesta caixa.':'Reconecte a instância na Evolution para enviar mensagens.'}</p>
          </footer>
        </>}
      </section>
      {details&&selected&&activeLead&&<aside className="fixed inset-0 sm:inset-y-0 sm:left-auto sm:right-0 xl:static z-40 xl:z-auto bg-[#171c18] border-l border-[#303630] flex flex-col w-full sm:w-[360px] xl:w-[330px] shrink-0 min-w-0">
        <header className="flex items-center justify-between p-4 border-b border-[#303630]"><h3 className="text-white font-semibold">Ficha do lead</h3><button aria-label="Fechar ficha" onClick={()=>setDetails(false)} className={baseBtn}><X className="size-5"/></button></header>
        <div className="overflow-y-auto min-h-0 p-4 space-y-5 flex-1">
          <div className="space-y-2">{rename?<form className="flex gap-1" onSubmit={e=>{e.preventDefault();void leadAction(()=>atualizarLeadInbox(activeLead.id,nameDraft),'Nome atualizado.');setRename(false)}}><input aria-label="Nome do lead" value={nameDraft} onChange={e=>setNameDraft(e.target.value)} className={field}/><button className="text-emerald-300 text-xs">Salvar</button></form>:<button onClick={()=>{setNameDraft(name(selected));setRename(true)}} className="text-lg font-bold text-white text-left">{name(selected)} <span className="text-xs font-normal text-slate-400">Editar</span></button>}<p className="text-sm text-slate-400">{selected.telefone||'Número privado (LID)'}</p>
            <label className="block text-xs text-slate-400">Situação<select value={activeLead.estagio} disabled={busy||operator} onChange={e=>{const v=e.target.value as FunilEstagio;if(confirm('Alterar situação e cadência de status?'))void leadAction(()=>moverContatoEstagio(activeLead.id,v),'Situação atualizada.')}} className={field+' mt-1'}>{FUNIL_ESTAGIOS.map(v=><option key={v} value={v}>{stages[v]}</option>)}</select></label>
            {activeLead.atendimento_pendente_em&&<button className="w-full text-emerald-300 border border-emerald-800 rounded-lg p-2 text-xs" disabled={busy} onClick={()=>leadAction(()=>concluirAtendimentoInbox(activeLead.id),'Atendimento concluído.')}><CheckCheck className="size-4 inline mr-1"/> Marcar atendido</button>}{!operator&&activeLead.automacao_pausada_em&&<button className="w-full text-slate-300 border border-[#3a443c] rounded-lg p-2 text-xs" disabled={busy} onClick={()=>leadAction(()=>retomarAutomacao(activeLead.id),'Automação retomada.')}>Retomar automações</button>}
          </div>
          <section className="border-t border-[#303630] pt-4 space-y-2"><div className="flex justify-between items-center"><h4 className="font-semibold text-sm text-white">Etiquetas</h4><button onClick={()=>setShowTag(!showTag)} className="text-emerald-400 text-xs flex items-center gap-1"><Plus className="size-4"/> Adicionar</button></div><div className="flex flex-wrap gap-1.5">{activeLead.etiquetas.map(t=><Chip key={t.id} {...t}/>)}{!activeLead.etiquetas.length&&<p className="text-xs text-slate-500">Nenhuma etiqueta</p>}</div>
            {showTag&&<div className="space-y-1 p-2 rounded-lg bg-[#222923]">{etiquetas.filter(t=>t.ativo).map(t=><button key={t.id} type="button" disabled={busy} onClick={()=>toggleTag(t)} className="w-full flex gap-2 items-center text-xs text-slate-300 text-left p-2 hover:bg-[#343c35] rounded"><span className="size-2 rounded-full" style={{background:t.cor}}/>{t.nome}{activeLead.etiquetas.some(e=>e.id===t.id)&&<CheckCheck className="ml-auto size-4 text-emerald-400"/>}</button>)}{!operator&&<button onClick={()=>setNewTag(true)} className="text-emerald-400 text-xs p-2">+ Criar etiqueta</button>}</div>}
          </section>
          <section className="border-t border-[#303630] pt-4 space-y-3"><h4 className="font-semibold text-sm text-white flex gap-2 items-center"><NotebookPen className="size-4 text-emerald-400"/> Aprendizados e notas</h4><p className="text-xs text-slate-400">Registre dúvidas, objeções e feedbacks. Só a equipe vê estas notas.</p>
            <form onSubmit={addNote} className="space-y-2"><select aria-label="Tipo da nota" value={noteCategory} onChange={e=>setNoteCategory(e.target.value as NoteCategory)} className={field}>{NOTE_CATEGORIES.map(c=><option key={c}>{c}</option>)}</select><textarea aria-label="Nota interna" value={note} onChange={e=>setNote(e.target.value)} placeholder="O que aprendemos com este contato?" rows={3} maxLength={2000} className={field}/><button type="submit" disabled={busy||!note.trim()} className="w-full bg-emerald-700 hover:bg-emerald-600 text-xs text-white rounded-lg p-2.5 disabled:opacity-40">Salvar nota interna</button></form>
            {notesError&&<p className="text-red-300 text-xs">{notesError}</p>}
            {noteList.map(n=><article key={n.id} className="rounded-lg bg-[#242b25] p-3"><div className="flex justify-between items-center gap-1"><span className="text-xs font-semibold text-emerald-300">{n.categoria}</span><span className="text-[10px] text-slate-500">{date(n.created_at)}</span></div><p className="whitespace-pre-wrap break-words text-sm text-slate-200 mt-2">{n.conteudo}</p>{n.autor&&<p className="text-xs text-slate-500 mt-1">{n.autor}</p>}</article>)}
          </section>
        </div>
      </aside>}
    </div>
    {!operator&&newTag&&<CRMEtiquetaEditor mensagens={templates} onClose={()=>setNewTag(false)} onSaved={()=>{setNewTag(false);void loadTags();void refreshList(true)}}/>}
    {showNew&&<div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/65 p-4" role="dialog" aria-modal="true" aria-labelledby="new-lead-title"><form onSubmit={saveNew} className="w-full max-w-md bg-[#1c211d] rounded-xl border border-[#373f38] p-5 space-y-4"><header className="flex justify-between items-center"><h2 id="new-lead-title" className="text-white text-lg font-semibold">Novo lead</h2><button type="button" onClick={()=>setShowNew(false)} disabled={busy} aria-label="Fechar"><X className="size-5 text-slate-400"/></button></header><p className="text-sm text-slate-400">Valide o número comercial no WhatsApp e abra a conversa. Nenhuma mensagem é enviada ao cadastrar.</p><label className="block text-xs text-slate-400">Nome do negócio<input className={field+' mt-1'} placeholder="Ex.: Pizzaria Vitória" value={newName} onChange={e=>setNewName(e.target.value)} maxLength={160}/></label><label className="block text-xs text-slate-400">Telefone com DDD<input className={field+' mt-1'} required type="tel" placeholder="(11) 99999-9999" value={newPhone} onChange={e=>setNewPhone(e.target.value)}/></label>{alert&&<p role="alert" className="text-amber-200 text-sm">{alert}</p>}<button type="submit" disabled={busy} className="w-full bg-emerald-600 rounded-lg text-white p-3 font-medium text-sm disabled:opacity-40">{busy?'Validando número…':'Adicionar e abrir conversa'}</button></form></div>}
  </div>
}
