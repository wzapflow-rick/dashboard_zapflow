'use client';
import {useEffect,useRef,useState,useCallback} from 'react';
import Link from 'next/link';
import {ArrowLeft,ChevronDown,ChevronLeft,ChevronRight,Check,CheckCheck,MessageCircle,Plus,Search,Send,Tag,RefreshCw,PanelRight, X,UserPlus,FileText,ImageIcon,Mic,Video,Clock3,WifiOff,MoreHorizontal,ExternalLink,NotebookPen,Settings2,CalendarClock,UserRound,Inbox,SlidersHorizontal} from 'lucide-react';
import {getInbox,salvarConversaComoLead,adicionarProspecto,adicionarNotaInbox,getNotasInbox,atualizarLeadInbox,getMidiaInbox,getLeadInbox,getEtiquetasInbox,aplicarEtiquetaInbox,removerEtiquetaInbox,concluirAtendimentoInbox,atribuirResponsavelInbox,salvarRetornoInbox,alterarEstagioInbox} from '@/app/actions/crm-inbox';
import {type RemarketingEtiqueta,type RemarketingMensagem} from '@/app/actions/remarketing';
import {retomarAutomacao} from '@/app/actions/funil';
import {type FunilEstagio} from '@/lib/funil-config';
import {NOTE_CATEGORIES,type NoteCategory,type InboxRow,type InboxLead,type InboxNote,type ConversationMessage} from '@/lib/crm-inbox-types';
import type {RegraEtiqueta} from '@/lib/crm-etiquetas';
import {EMPTY_ATENDIMENTO,type AtendimentoFilter,type AtendimentoMeta,type AtendimentoResponsavel} from '@/lib/crm-atendimento';
import {AtendimentoControls,QuickReplies,formatRetorno} from './crm-atendimento-controls';
import {CRM_ESTAGIOS,CRM_ESTAGIOS_ORDEM} from '@/lib/crm-estagios';
import {CRMEtiquetaEditor} from '@/components/admin/crm-etiqueta-editor';
import {CrmAttachmentButtons,CrmAttachmentPreview} from './crm-attachment';
import {normalizarMimeCrm,tipoMidiaCrm} from '@/lib/crm-media-types';
import {chatPollDelay,mergeConversationMessages} from '@/lib/crm-inbox-live';
import type {getConversaInbox,enviarMensagemInbox} from '@/app/actions/crm-inbox';

const stageName=(estagio:FunilEstagio)=>CRM_ESTAGIOS[estagio]?.nome||estagio;
const baseBtn='shrink-0 rounded-xl min-h-11 min-w-11 px-3 py-2 text-sm text-slate-200 hover:bg-[#27332f] hover:text-white disabled:opacity-40';
const field='w-full rounded-xl bg-[#171f22] border border-[#34433e] px-3 py-3 text-base sm:text-sm text-white outline-none focus:border-emerald-400';
const date=(v?:string|null)=>v?new Date(v).toLocaleString('pt-BR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}):'';
const time=(v?:string|null)=>v?new Date(v).toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'}):'';
const dayLabel=(v:string)=>{const d=new Date(v),now=new Date(),yesterday=new Date();yesterday.setDate(now.getDate()-1);return d.toDateString()===now.toDateString()?'Hoje':d.toDateString()===yesterday.toDateString()?'Ontem':d.toLocaleDateString('pt-BR')};
const name=(r:InboxRow)=>r.lead?.nome||r.nome||r.telefone||'Contato WhatsApp';
const initials=(r:InboxRow)=>name(r).split(' ').slice(0,2).map(v=>v[0]).join('').toUpperCase();
const filterItems=[{id:'all',label:'Todas'},{id:'unread',label:'Não lidas'},{id:'reply',label:'A responder'},{id:'return',label:'Retornos'}] as const;
const otherFilters=[{id:'waiting',label:'Aguardando cliente'},{id:'due',label:'Retornos pendentes'},{id:'mine',label:'Minhas conversas'},{id:'unassigned',label:'Sem responsável'},{id:'leads',label:'Leads cadastrados'},{id:'pending',label:'Atendimento pendente'}] as const;
type Filter=AtendimentoFilter;

function Avatar({row,size='size-12'}:{row:InboxRow;size?:string}){const color=row.lead?CRM_ESTAGIOS[row.lead.estagio]?.cor:undefined;return <span className={`${size} shrink-0 flex items-center justify-center rounded-full bg-[#243832] border border-white/10 text-[15px] font-bold text-emerald-100`} style={color?{backgroundColor:color+'20',color,borderColor:color+'35'}:undefined}>{initials(row)}</span>}
function Chip({nome,cor}:{nome:string;cor:string}){return <span className="inline-flex min-w-0 shrink-0 max-w-[145px] gap-1.5 items-center text-[10px] lg:text-[11px] leading-[14px] lg:leading-5 px-1.5 lg:px-2 rounded-full bg-[#26342f] text-slate-100"><span className="size-2 rounded-full" style={{backgroundColor:cor}}/><span className="truncate">{nome}</span></span>}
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
  const [responsavel,setResponsavel]=useState('');
  const [team,setTeam]=useState<AtendimentoResponsavel[]>([]);const [mine,setMine]=useState('');
  const [counts,setCounts]=useState({unread:0,reply:0,due:0});const [metaWarning,setMetaWarning]=useState<string|null>(null);
  const [expandedFilters,setExpandedFilters]=useState(false);
  const [tagFilter,setTagFilter]=useState<number|undefined>();
  const [stageFilter,setStageFilter]=useState<FunilEstagio|undefined>();
  const [tagLoading,setTagLoading]=useState(true);const [tagError,setTagError]=useState('');
  const [rulesAvailable,setRulesAvailable]=useState(false);const [templatesAvailable,setTemplatesAvailable]=useState(false);
  const [viewportHeight,setViewportHeight]=useState<number|null>(null);const composerRef=useRef<HTMLTextAreaElement>(null);
  const [page,setPage]=useState(1);const [pages,setPages]=useState(1);const [total,setTotal]=useState(0);
  const [connection,setConnection]=useState('unknown'); const [warning,setWarning]=useState<string|null>(null);const [listError,setListError]=useState('');
  const [listLoading,setListLoading]=useState(true);
  const [messages,setMessages]=useState<ConversationMessage[]>([]);const [messageLoading,setMessageLoading]=useState(false);
  const [messageWarning,setMessageWarning]=useState<string|null>(null);const [historyPage,setHistoryPage]=useState(1);const [more,setMore]=useState(false);
  const [etiquetas,setEtiquetas]=useState<RemarketingEtiqueta[]>([]);const [templates,setTemplates]=useState<RemarketingMensagem[]>([]);const [rules,setRules]=useState<RegraEtiqueta[]>([]);
  const [noteList,setNoteList]=useState<InboxNote[]>([]);const [notesError,setNotesError]=useState('');
  const [noteCategory,setNoteCategory]=useState<NoteCategory>('Contexto');const [note,setNote]=useState('');
  const [draft,setDraft]=useState('');const [sending,setSending]=useState(false);const [uncertain,setUncertain]=useState(false);
  const [attachment,setAttachment]=useState<File|null>(null);const [recording,setRecording]=useState(false);
  const [pendingSend,setPendingSend]=useState<ConversationMessage|null>(null);
  const [busy,setBusy]=useState(false);const [alert,setAlert]=useState('');
  const [details,setDetails]=useState(false);const detailsScroll=useRef<HTMLDivElement>(null);const noteSection=useRef<HTMLElement>(null);const stageSection=useRef<HTMLElement>(null);const noteRequested=useRef(false);const [mobileChat,setMobileChat]=useState(false);
  const [newTag,setNewTag]=useState(false);const [showMenu,setShowMenu]=useState(false);
  const [showNew,setShowNew]=useState(false);const [newName,setNewName]=useState('');const [newPhone,setNewPhone]=useState('');const [rename,setRename]=useState(false);const [nameDraft,setNameDraft]=useState('');
  const listSeq=useRef(0),chatSeq=useRef(0),noteSeq=useRef(0),scrollBox=useRef<HTMLDivElement>(null),selectedRef=useRef<InboxRow|null>(null),sendLock=useRef(false),pendingDrafts=useRef<Record<string,string>>({}),lastSentRef=useRef<string|null>(null),acknowledgedUncertain=useRef(new Set<string>());
  const chatInFlight=useRef<{jid:string;seq:number}|null>(null),lastChatActivity=useRef(Date.now()),lastIncomingObserved=useRef<{jid:string;id:string}|null>(null);
  const media=useMedia();
  useEffect(()=>{if(details&&noteRequested.current){noteRequested.current=false;noteSection.current?.scrollIntoView({block:'start'})}},[details]);
  function openNotes(){setShowMenu(false);if(details)noteSection.current?.scrollIntoView({block:'start'});else{noteRequested.current=true;setDetails(true)}}
  const refreshList=useCallback(async(silent=false)=>{
    const seq=++listSeq.current;if(!silent)setListLoading(true);
    try{const r=await getInbox({search,filter,responsavel:responsavel||undefined,etiqueta:tagFilter,estagio:stageFilter,page});
      if(seq!==listSeq.current)return;if(!r.success){setListError(r.error);return;}
      setTeam(r.team||[]);setMine(r.mine||'');setCounts(r.counts||{unread:0,reply:0,due:0});setMetaWarning(r.metaWarning||null);
      setRows(r.rows);setConnection(r.state);setWarning(r.providerWarning);setTotal(r.total);setPages(Math.max(1,r.pages));setListError('');
      // Preserve the open chat even when search/filter no longer includes it.
      setSelected(old=>old?(r.rows.find(x=>x.jid===old.jid||x.alias===old.jid)||old):null);
    }catch{if(seq===listSeq.current)setListError('Não foi possível carregar as conversas.');}
    finally{if(seq===listSeq.current)setListLoading(false);}
  },[search,filter,responsavel,tagFilter,stageFilter,page]);
  const loadTags=async()=>{setTagLoading(true);setTagError('');try{const r=await getEtiquetasInbox();if(r.success){setEtiquetas(r.etiquetas);setTemplates(r.mensagens);setRules(r.regras);setRulesAvailable(r.rulesAvailable!==false);setTemplatesAvailable(r.templatesAvailable!==false);}else {setTagError(r.error);setRulesAvailable(false);setTemplatesAvailable(false);}}catch{setTagError('Não foi possível carregar as etiquetas.');setRulesAvailable(false);setTemplatesAvailable(false);}finally{setTagLoading(false);}};
  useEffect(()=>{const timer=setTimeout(()=>void refreshList(),search?250:0);return()=>{clearTimeout(timer);listSeq.current++}},[refreshList,search]);
  useEffect(()=>{void loadTags()},[]);
  // The visual viewport shrinks on mobile keyboards (including iOS). Keep composer within it.
  useEffect(()=>{const v=window.visualViewport;const update=()=>setViewportHeight(window.innerWidth<1024?Math.round(v?.height||window.innerHeight):null);update();v?.addEventListener('resize',update);window.addEventListener('resize',update);return()=>{v?.removeEventListener('resize',update);window.removeEventListener('resize',update)}},[]);
  useEffect(()=>{const el=composerRef.current;if(!el)return;el.style.height='auto';el.style.height=Math.min(el.scrollHeight,120)+'px';},[draft,mobileChat]);
  useEffect(()=>{if(!mobileChat||window.innerWidth>=1024)return;const old=document.body.style.overflow;document.body.style.overflow='hidden';return()=>{document.body.style.overflow=old}},[mobileChat]);
  useEffect(()=>{const t=setInterval(()=>{if(document.visibilityState==='visible')void refreshList(true)},20000);return()=>clearInterval(t)},[refreshList]);
  function openChat(row:InboxRow){
    if(selectedRef.current)pendingDrafts.current[selectedRef.current.jid]=draft;
    lastChatActivity.current=Date.now();setAttachment(null);setRecording(false);selectedRef.current=row;setSelected(row);setMobileChat(true);setDetails(false);setShowMenu(false);setRename(false);setDraft(pendingDrafts.current[row.jid]||'');setAlert('');setUncertain(false);setNote('');setMessages([]);setMore(false);setHistoryPage(1);setNoteList([]);media.reset();
  }
  const readChat=useCallback(async (row:InboxRow,p=1,silent=false)=>{
    if(silent&&chatInFlight.current?.jid===row.jid)return;
    const seq=++chatSeq.current;chatInFlight.current={jid:row.jid,seq};if(!silent)setMessageLoading(true);
    const oldAtBottom=scrollBox.current?scrollBox.current.scrollHeight-scrollBox.current.scrollTop-scrollBox.current.clientHeight<100:true;
    const oldHeight=scrollBox.current?.scrollHeight||0;
    try{
      const response=await fetch('/api/crm/chat',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({op:'history',jid:row.jid,leadId:row.lead?.id,page:p})});
      const r:Awaited<ReturnType<typeof getConversaInbox>>=await response.json();
      if(seq!==chatSeq.current||selectedRef.current?.jid!==row.jid)return;
      if(!r.success){setMessageWarning(r.error);return;}
      setMessageWarning(r.warning);
      const latestInbound=[...r.messages].reverse().find(m=>!m.fromMe);
      if(p===1&&latestInbound&&(lastIncomingObserved.current?.jid!==row.jid||lastIncomingObserved.current?.id!==latestInbound.id)){
        lastIncomingObserved.current={jid:row.jid,id:latestInbound.id};lastChatActivity.current=Date.now();
      }
      if(!sendLock.current&&r.messages.some(m=>(m.uncertain||m.pending)&&!acknowledgedUncertain.current.has(m.id)))setUncertain(true);
      const incoming=sendLock.current?r.messages.filter(m=>!(m.pending&&m.id===lastSentRef.current)):r.messages;
      setMessages(old=>mergeConversationMessages(old,incoming,{merge:p>1||silent,removeResolvedPending:p===1&&silent&&!r.warning}));
      if(!silent){setMore(r.hasMore);setHistoryPage(p);}
      requestAnimationFrame(()=>{const el=scrollBox.current;if(!el)return;if(p>1)el.scrollTop+=el.scrollHeight-oldHeight;else if(!silent||oldAtBottom)el.scrollTop=el.scrollHeight});
    }catch{if(seq===chatSeq.current)setMessageWarning('Não foi possível atualizar as mensagens.')}
    finally{if(chatInFlight.current?.seq===seq)chatInFlight.current=null;if(seq===chatSeq.current)setMessageLoading(false);}
  },[]);
  const readNotes=useCallback(async(leadId:number)=>{
    const seq=++noteSeq.current;setNotesError('');
    try{const r=await getNotasInbox(leadId);if(seq!==noteSeq.current)return;if(r.success)setNoteList(r.notas);else setNotesError(r.error)}
    catch{if(seq===noteSeq.current)setNotesError('Não foi possível carregar as notas.')}
  },[]);
  useEffect(()=>{
    selectedRef.current=selected;if(!selected){chatSeq.current++;noteSeq.current++;return;}
    lastChatActivity.current=Date.now();
    let cancelled=false,timer:ReturnType<typeof setTimeout>|undefined,running=false;
    const schedule=()=>{if(!cancelled){if(timer)clearTimeout(timer);timer=setTimeout(tick,chatPollDelay(Date.now(),lastChatActivity.current))}};
    const tick=async()=>{
      if(cancelled||running)return;running=true;
      try{if(document.visibilityState==='visible'&&!sendLock.current&&selectedRef.current)await readChat(selectedRef.current,1,true);}
      finally{running=false;schedule()}
    };
    const onVisible=()=>{if(document.visibilityState==='visible'){lastChatActivity.current=Date.now();if(!running&&!chatInFlight.current)void tick();else schedule()}};
    // A new fetch is scheduled only after the previous one finishes.
    running=true;void readChat(selected).finally(()=>{running=false;schedule()});
    if(selected.lead)void readNotes(selected.lead.id);
    document.addEventListener('visibilitychange',onVisible);
    return()=>{cancelled=true;if(timer)clearTimeout(timer);document.removeEventListener('visibilitychange',onVisible);chatSeq.current++;noteSeq.current++};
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
      setShowNew(false);setNewName('');setNewPhone('');setFilter('all');setSearch('');setResponsavel('');setTagFilter(undefined);setStageFilter(undefined);setPage(1);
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
  async function updateAtendimento(action:'assign'|'return',value:string|null,nota?:string){
    const row=selectedRef.current;if(!row?.lead||busy)return false;setBusy(true);setAlert('');
    try{let meta:Partial<AtendimentoMeta>;
      if(action==='assign'){const result=await atribuirResponsavelInbox(row.lead.id,value);if(!result.success){setAlert(result.error);return false;}meta={responsavel:result.responsavel};}
      else{const result=await salvarRetornoInbox(row.lead.id,value,nota);if(!result.success){setAlert(result.error);return false;}meta={retorno:result.retorno};}
      if(selectedRef.current?.jid===row.jid){const updated={...selectedRef.current,atendimento:{...(selectedRef.current.atendimento??EMPTY_ATENDIMENTO),...meta}};selectedRef.current=updated;setSelected(updated);setAlert(action==='assign'?'Responsável atualizado.':value?'Lembrete salvo.':'Retorno concluído.');}
      await refreshList(true);return true;
    }catch{setAlert('Não foi possível atualizar o atendimento.');return false;}finally{setBusy(false)}
  }
  async function addNote(e:React.FormEvent){
    e.preventDefault();const lead=selectedRef.current?.lead;if(!lead||!note.trim()||busy)return;setBusy(true);setAlert('');
    try{const r=await adicionarNotaInbox(lead.id,noteCategory,note);if(!r.success){setAlert(r.error);return;}
      setNote('');await readNotes(lead.id);setAlert('Nota interna salva.');}catch{setAlert('Não foi possível salvar a nota.')}finally{setBusy(false)}
  }
  async function send(e:React.FormEvent){
    e.preventDefault();const row=selectedRef.current;const file=attachment;const draftText=draft.trim();
    const audio=!!file&&tipoMidiaCrm(normalizarMimeCrm(file.type,file.name))==='Áudio';const body=audio?'':draftText;
    if(!row?.lead||(!body&&!file)||recording||!connected||sendLock.current||uncertain)return;
    sendLock.current=true;setSending(true);setAlert('');
    const id=crypto.randomUUID();lastSentRef.current=id;lastChatActivity.current=Date.now();
    const kind=file?tipoMidiaCrm(normalizarMimeCrm(file.type,file.name))||'Anexo':'texto';
    const optimistic:ConversationMessage={id:'sending:'+id,jid:row.jid,alias:null,fromMe:true,text:body||kind,kind,at:new Date().toISOString(),status:'ENVIANDO',media:false,pending:true,local:true};
    setPendingSend(optimistic);
    requestAnimationFrame(()=>{if(scrollBox.current&&selectedRef.current?.jid===row.jid)scrollBox.current.scrollTop=scrollBox.current.scrollHeight});
    try{
      let r:Awaited<ReturnType<typeof enviarMensagemInbox>>;
      if(file){const form=new FormData();form.set('arquivo',file);form.set('leadId',String(row.lead.id));form.set('jid',row.jid);form.set('texto',body);form.set('requestId',id);
        const response=await fetch('/api/crm/media',{method:'POST',body:form,credentials:'same-origin'});
        if(response.status===413){setAlert('O arquivo deve ter até 3 MB.');return;}
        if(!response.headers.get('content-type')?.includes('application/json'))throw new Error('Resposta inesperada.');
        r=await response.json();
      }else{
        const response=await fetch('/api/crm/chat',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({op:'send',leadId:row.lead.id,jid:row.jid,texto:body,requestId:id})});
        if(!response.headers.get('content-type')?.includes('application/json'))throw new Error('Resposta inesperada.');
        r=await response.json();
      }
      if(!r.success){if(selectedRef.current?.jid===row.jid){setAlert(r.error);if(r.uncertain)setUncertain(true);}return;}
      pendingDrafts.current[row.jid]=audio?draftText:'';
      if(selectedRef.current?.jid===row.jid){if(!audio)setDraft('');setAttachment(null);setMessages(old=>[...old.filter(m=>m.id!==r.id&&m.id!==id),{id:r.id,jid:row.jid,alias:null,fromMe:true,text:r.texto,kind:r.kind||'texto',at:optimistic.at,status:r.status,media:!!r.media,local:true}]);requestAnimationFrame(()=>{if(scrollBox.current)scrollBox.current.scrollTop=scrollBox.current.scrollHeight});void readChat(row,1,true);}
      setRows(old=>old.map(r0=>r0.jid===row.jid?{...r0,preview:r.texto.slice(0,180),at:optimistic.at,fromMe:true}:r0));
    }catch{if(selectedRef.current?.jid===row.jid){setUncertain(true);setAlert('Não foi possível confirmar o envio. Confira a conversa antes de tentar novamente.');}}finally{setPendingSend(null);sendLock.current=false;setSending(false);}
  }
  function toggleTag(t:RemarketingEtiqueta){
    if(!activeLead)return;
    const applied=activeLead.etiquetas.some(e=>e.id===t.id);
    if(!applied&&(!rulesAvailable||!t.ativo))return;
    const hasRule=!!ruleFor(t.id)?.ativo;
    if(!applied&&hasRule&&!confirm('Esta etiqueta tem automação ativa. Programar suas mensagens para este lead?'))return;
    void leadAction(()=>applied?removerEtiquetaInbox(activeLead.id,t.id):aplicarEtiquetaInbox(activeLead.id,t.id,hasRule),applied?'Etiqueta removida.':'Etiqueta aplicada.');
  }
  function changeStage(v:FunilEstagio){
    if(!activeLead||activeLead.estagio===v||busy)return;
    if(!confirm(`Alterar para ${stageName(v)}? A mudança pode alterar as cadências de acompanhamento existentes. Automações pausadas continuarão pausadas.`))return;
    void leadAction(()=>alterarEstagioInbox(activeLead.id,v,true),'Etapa atualizada.');
  }
  const visiblePending=pendingSend?.jid===selected?.jid?pendingSend:null;
  const visibleMessages=visiblePending?[...messages,visiblePending]:messages;
  const allowedSend=!!activeLead&&activeLead.ativo&&!activeLead.bloqueado&&!activeLead.opt_out_em&&activeLead.consentimento_status!=='revogado';
  const renderMedia=(m:ConversationMessage)=>{
    const a=media.media[m.id];if(a){if(a.mime.startsWith('image/'))return <img src={a.url} alt="Imagem da conversa" className="rounded-lg max-h-64 max-w-full object-contain mb-2"/>;
      if(a.mime.startsWith('audio/'))return <audio controls src={a.url} className="max-w-full mb-2"/>;
      if(a.mime.startsWith('video/'))return <video controls src={a.url} className="rounded-lg max-h-64 max-w-full mb-2"/>;
      return <a href={a.url} download="documento.pdf" className="text-sm underline block mb-2">Baixar documento</a>}
    return <div className="mb-2"><button type="button" disabled={media.loading===m.id} onClick={()=>void media.load(selected!.jid,m.id)} className="flex items-center gap-2 text-sm bg-black/20 rounded-lg p-3 w-full"><FileText className="size-4"/>{media.loading===m.id?'Carregando…':'Abrir '+m.kind.toLowerCase()}</button>{media.error[m.id]&&<p className="text-xs text-amber-200">{media.error[m.id]}</p>}</div>
  };
  return <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-0 lg:gap-2.5 text-[#eaf2ee]" style={viewportHeight?{['--crm-viewport' as string]:`${viewportHeight}px`}:undefined}>

    {(warning||listError||metaWarning)&&<p role="alert" className="rounded-lg bg-amber-500/10 border border-amber-500/20 text-amber-200 p-2 text-xs">{[listError||warning,metaWarning].filter(Boolean).join(" • ")}</p>}
    <div className="flex min-h-0 flex-1 lg:flex-none lg:h-[calc(100dvh-220px)] lg:min-h-[530px] lg:border border-[#2a303b] lg:rounded-2xl overflow-hidden bg-[#101917] lg:shadow-xl shadow-black/25">
      {/* one practical sidebar, no cards or pipeline */}
      <aside className={`w-full lg:w-[320px] 2xl:w-[360px] shrink-0 flex-col lg:border-r border-[#2a303b] bg-[#111715] lg:bg-[#151e1c] ${mobileChat?'hidden lg:flex':'flex'}`}>
        <div className="px-3 lg:px-4 pt-2 pb-1.5 lg:pt-3 lg:pb-3 space-y-1.5 lg:space-y-2.5 border-b border-[#27322e] shrink-0"><div className="flex justify-between items-center"><div className="min-w-0"><h2 className="text-xl lg:text-[21px] leading-tight font-bold tracking-tight text-white">Conversas</h2><div className="flex items-center gap-1.5 text-[11px] leading-tight mt-0.5" title="WhatsApp ZapFlash"><span className={`size-1.5 shrink-0 rounded-full ${connected?'bg-emerald-400':'bg-amber-400'}`}/><span className={connected?'text-emerald-300':'text-amber-200'}>{connected?'Conectado':connection==='unknown'?'Conexão não confirmada':'Desconectado'}</span></div></div><div className="flex items-center gap-1.5"><button aria-label="Atualizar conversas" className="shrink-0 flex items-center justify-center min-w-11 min-h-11 text-slate-400 hover:text-white" type="button" onClick={()=>void refreshList()}><RefreshCw className={`size-4 ${listLoading?'animate-spin':''}`}/></button><button type="button" onClick={()=>{setShowNew(true);setAlert('')}} className="rounded-lg shrink-0 bg-emerald-400 text-[#071a12] px-3 min-h-11 py-2 text-sm font-semibold flex items-center gap-1.5 hover:bg-emerald-300"><Plus className="size-4"/> Novo lead</button></div></div>
          <div className="flex gap-2 items-center"><label className="flex flex-1 min-w-0 items-center gap-2 bg-[#1c2420] rounded-lg px-3 py-2 min-h-11"><Search className="size-4 text-slate-400"/><input aria-label="Pesquisar conversas" placeholder="Nome ou telefone" value={search} onChange={e=>{setSearch(e.target.value);setPage(1)}} className="bg-transparent outline-none text-white text-base sm:text-sm w-full"/></label>
<button type="button" aria-label="Mais filtros" aria-expanded={expandedFilters} onClick={()=>setExpandedFilters(v=>!v)} className={`text-sm rounded-lg flex gap-1.5 items-center justify-center min-w-11 px-2 py-2 min-h-11 ${expandedFilters||otherFilters.some(f=>f.id===filter)||responsavel||tagFilter||stageFilter?'text-emerald-300 bg-emerald-400/5':'text-slate-400 hover:text-white'}`}><SlidersHorizontal className="size-4"/><span className="hidden lg:inline">Filtros</span></button>{!operator&&templatesAvailable&&rulesAvailable&&!tagLoading&&!tagError&&<button type="button" aria-label="Criar etiqueta" onClick={()=>setNewTag(true)} className="shrink-0 px-2 min-h-11 rounded-xl text-emerald-300 hover:bg-white/5 flex items-center gap-1.5 text-xs"><Tag className="size-4"/></button>}</div>
          <div className="flex items-center gap-0.5 min-[360px]:gap-1 overflow-x-auto [scrollbar-width:none] lg:grid lg:grid-cols-2">{filterItems.map(f=><button key={f.id} aria-label={f.label} aria-pressed={filter===f.id} onClick={()=>{setFilter(f.id);setPage(1)}} className={`shrink-0 whitespace-nowrap px-1.5 min-[360px]:px-2.5 py-1.5 min-h-9 lg:min-h-10 text-[11px] min-[360px]:text-[12px] leading-tight rounded-full flex justify-center items-center gap-1 transition-colors ${filter===f.id?'bg-emerald-400/15 text-emerald-200 font-semibold':'bg-[#202823] text-slate-300 hover:bg-white/10'}`}>{f.id==='reply'?'Responder':f.label}{f.id!=='all'&&counts[f.id==='return'?'due':f.id]>0&&<span className="font-semibold text-[11px]">{counts[f.id==='return'?'due':f.id]}</span>}</button>)}</div>
          {(otherFilters.some(f=>f.id===filter)||responsavel||tagFilter||stageFilter)&&<span className="block min-w-0 truncate text-xs text-emerald-300">{otherFilters.find(f=>f.id===filter)?.label|| (responsavel?team.find(t=>t.key===responsavel)?.nome:'') || (stageFilter?stageName(stageFilter):'') || (tagFilter?etiquetas.find(t=>t.id===tagFilter)?.nome:'')}</span>}
          {expandedFilters&&<><button type="button" aria-label="Fechar filtros" className="lg:hidden fixed inset-0 z-[70] bg-black/55" onClick={()=>setExpandedFilters(false)}/><section aria-label="Filtros de atendimento" className="max-lg:fixed max-lg:inset-x-0 max-lg:bottom-0 max-lg:z-[71] max-lg:rounded-t-3xl max-lg:p-5 max-lg:pb-[max(1.25rem,env(safe-area-inset-bottom))] max-lg:max-h-[85dvh] max-lg:overflow-y-auto space-y-3 lg:p-2 rounded-xl bg-[#11151c] border border-white/[.08]"><div className="lg:hidden flex justify-between items-center"><h3 className="font-semibold text-white">Filtrar conversas</h3><button type="button" aria-label="Fechar painel de filtros" onClick={()=>setExpandedFilters(false)} className={baseBtn}><X className="size-5"/></button></div><select aria-label="Tipo de conversa" value={otherFilters.some(f=>f.id===filter)?filter:''} onChange={e=>{setFilter((e.target.value||'all') as Filter);setPage(1)}} className="block w-full p-3 lg:p-2 min-h-11 lg:min-h-0 rounded-lg text-base lg:text-xs bg-[#222833] text-slate-200"><option value="">Todos os tipos</option>{otherFilters.map(f=><option key={f.id} value={f.id}>{f.label}</option>)}</select><select aria-label="Filtrar por responsável" className="block w-full p-3 lg:p-2 min-h-11 lg:min-h-0 rounded-lg text-base lg:text-xs bg-[#222833] text-slate-200" value={responsavel} onChange={e=>{setResponsavel(e.target.value);setPage(1)}}><option value="">Todos os responsáveis</option>{team.map(t=><option key={t.key} value={t.key}>{t.nome}{t.key===mine?' (eu)':''}</option>)}</select><select aria-label="Filtrar por etapa" className="block w-full p-3 lg:p-2 min-h-11 lg:min-h-0 rounded-lg text-base lg:text-xs bg-[#222833] text-slate-200" value={stageFilter||''} onChange={e=>{setStageFilter((e.target.value||undefined) as FunilEstagio|undefined);setPage(1)}}><option value="">Todas as etapas</option>{CRM_ESTAGIOS_ORDEM.map(v=><option key={v} value={v}>{stageName(v)}</option>)}</select><select aria-label="Filtrar por etiqueta" className="block w-full p-3 lg:p-2 min-h-11 lg:min-h-0 rounded-lg text-base lg:text-xs bg-[#222833] text-slate-200" value={tagFilter||''} onChange={e=>{setTagFilter(e.target.value?Number(e.target.value):undefined);setPage(1)}}><option value="">Todas as etiquetas</option>{etiquetas.map(t=><option value={t.id} key={t.id}>{t.nome}{!t.ativo?' (inativa)':''}</option>)}</select><button type="button" onClick={()=>{setFilter('all');setResponsavel('');setTagFilter(undefined);setStageFilter(undefined);setSearch('');setPage(1);setExpandedFilters(false)}} className="text-sm lg:text-[11px] text-emerald-300">Limpar filtros</button><button type="button" onClick={()=>setExpandedFilters(false)} className="lg:hidden block w-full rounded-xl bg-emerald-500 py-3 font-semibold text-black">Ver conversas</button></section></>}

        </div>
        <div className="flex-1 overflow-y-auto min-h-0 overscroll-contain" aria-label="Lista de conversas" aria-busy={listLoading}>
          {listLoading&&!rows.length?<p className="p-8 text-center text-slate-400 text-sm">Sincronizando conversas…</p>:!rows.length?<p className="p-8 text-center text-slate-400 text-sm">{listError?'Não foi possível carregar a lista.':'Nenhuma conversa encontrada.'}</p>:rows.map(row=><button key={row.jid} type="button" onClick={()=>openChat(row)} aria-pressed={selected?.jid===row.jid} className={`w-full flex gap-2.5 lg:gap-3 px-3 lg:px-4 py-1.5 lg:py-3.5 min-h-[64px] lg:min-h-[78px] text-left items-center hover:bg-[#21332c] border-b border-[#283830]/70 transition-colors ${selected?.jid===row.jid?'bg-[#234136] shadow-[inset_3px_0_0_#34d399]':''}`}>
            <Avatar row={row} size="size-10 lg:size-12"/><div className="min-w-0 flex-1"><div className="flex justify-between items-center gap-2"><span className="font-semibold text-white text-[15px] leading-5 truncate">{name(row)}</span><span className={`text-xs shrink-0 ${row.unread?'text-emerald-400':'text-slate-500'}`}>{time(row.at)}</span></div>
              <div className="flex justify-between items-center gap-2 mt-0.5 lg:mt-1"><span className="text-sm leading-4 lg:leading-5 truncate text-slate-300">{row.preview?(row.fromMe?'Você: ':'')+row.preview:row.telefone||'Contato'}</span>{row.unread>0&&<span className="rounded-full bg-emerald-500 text-[#102019] text-xs font-bold min-w-5 text-center px-1.5">{row.unread}</span>}</div>
              <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 mt-1 lg:mt-0">{row.lead&&<div className="flex items-center min-w-0 gap-1 overflow-hidden lg:w-full lg:mt-1.5"><Chip nome={stageName(row.lead.estagio)} cor={CRM_ESTAGIOS[row.lead.estagio]?.cor||'#94a3b8'}/>{row.lead.etiquetas.slice(0,2).map(t=><Chip nome={t.nome} cor={t.cor} key={t.id}/>)}{row.lead.etiquetas.length>2&&<span className="text-xs text-slate-400">+{row.lead.etiquetas.length-2}</span>}</div>}{(row.atendimento?.responsavel||row.atendimento?.retorno)&&<div className="flex flex-wrap items-center gap-1.5 text-[10px] lg:text-[11px] lg:mt-1.5 lg:w-full">{row.atendimento.responsavel&&<span className="flex items-center gap-1 text-slate-400"><UserRound className="size-3"/>{row.atendimento.responsavel.nome}</span>}{row.atendimento.retorno&&<span className={`flex items-center gap-1 ${Date.parse(row.atendimento.retorno.em)<=Date.now()?'text-amber-300':'text-emerald-300'}`}><Clock3 className="size-3"/>{formatRetorno(row.atendimento.retorno.em)}</span>}</div>}</div>
            </div></button>)}
        </div>
        <footer className="flex justify-between items-center px-2 shrink-0 border-t border-[#27322e] bg-[#111715] lg:bg-[#151e1c] text-[11px] lg:text-xs text-slate-400"><button aria-label="Página anterior" disabled={page<=1||listLoading} onClick={()=>setPage(p=>p-1)} className={baseBtn}><ChevronLeft className="size-4"/></button>{total} conversas • {page}/{pages}<button aria-label="Próxima página" disabled={page>=pages||listLoading} onClick={()=>setPage(p=>p+1)} className={baseBtn}><ChevronRight className="size-4"/></button></footer>
      </aside>
      <section className={`min-w-0 flex-1 flex-col lg:relative ${mobileChat?'flex max-lg:fixed max-lg:inset-x-0 max-lg:top-0 max-lg:h-[var(--crm-viewport,100dvh)] max-lg:z-[60] max-lg:bg-[#101917]':'hidden lg:flex'}`}>
        {!selected ? <div className="flex-1 flex flex-col items-center justify-center p-8 text-center"><div className="rounded-3xl bg-emerald-500/10 border border-emerald-500/10 p-6 mb-4"><MessageCircle className="size-12 text-emerald-400"/></div><h3 className="text-white text-xl font-medium">Atendimento, em um só lugar</h3><p className="text-slate-400 text-sm mt-2 max-w-xs">Abra uma conversa para responder, atribuir um atendimento ou lembrar de retornar.</p><button onClick={()=>setShowNew(true)} className="mt-5 px-4 py-2 rounded-lg border border-emerald-800 text-emerald-300 flex gap-2 items-center"><Plus className="size-4"/> Começar uma prospecção</button></div>:<>
          <header className="flex shrink-0 gap-2 sm:gap-3 items-center px-2 sm:px-4 py-2 sm:py-3 max-lg:pt-[max(.5rem,env(safe-area-inset-top))] bg-[#17231e] border-b border-[#304238]"><button className="lg:hidden p-2.5 min-h-11 min-w-11 rounded-full text-slate-200" aria-label="Voltar às conversas" onClick={()=>{if(selectedRef.current)pendingDrafts.current[selectedRef.current.jid]=draft;selectedRef.current=null;setSelected(null);setAttachment(null);setRecording(false);media.reset();setMobileChat(false);setDetails(false);setShowMenu(false)}}><ArrowLeft className="size-5"/></button><Avatar row={selected} size="size-10"/><div className="flex-1 min-w-0"><h3 className="font-semibold text-white text-[17px] leading-tight truncate">{name(selected)}</h3><p className="text-[12px] text-slate-300 truncate">{selected.telefone||'Contato WhatsApp'}<span className="hidden sm:inline">{activeLead?' • Lead cadastrado':''}</span></p></div>
            {!activeLead?<button type="button" disabled={busy} onClick={saveLead} className="bg-emerald-600 text-xs text-white rounded-lg px-3 py-2 flex items-center gap-1.5 disabled:opacity-40"><UserPlus className="size-4"/><span>Salvar lead</span></button>:<button type="button" aria-label="Detalhes do lead" onClick={()=>{setDetails(v=>!v);setShowMenu(false)}} className={`${baseBtn} flex items-center gap-1.5 ${details?'bg-emerald-950 text-emerald-300':''}`}><UserRound className="size-5"/><span className="hidden sm:inline">Ficha do lead</span></button>}
            <button type="button" aria-label="Mais opções" aria-expanded={showMenu} onClick={()=>setShowMenu(v=>!v)} className={baseBtn}><MoreHorizontal className="size-5"/></button>
            {showMenu&&<div className="absolute z-20 top-16 right-2 bg-[#203028] border border-[#35483e] shadow-xl rounded-xl p-2 min-w-48"><button onClick={()=>{void readChat(selected);setShowMenu(false)}} className="block text-left text-sm text-slate-200 p-2 w-full hover:bg-[#2d3643] rounded">Atualizar conversa</button>{activeLead&&<button onClick={openNotes} className="block text-left text-sm text-slate-200 p-3 min-h-11 w-full hover:bg-white/5 rounded-lg">Registrar aprendizado</button>}{selected.telefone&&/^\d{10,15}$/.test(selected.telefone)&&<a href={`https://wa.me/${selected.telefone}`} rel="noreferrer" target="_blank" className="block text-sm text-slate-200 p-2 hover:bg-[#2d3643] rounded">Abrir no WhatsApp</a>}</div>}
          </header>
          {activeLead&&<div className="flex shrink-0 items-center gap-2 px-3 lg:px-4 py-2 bg-[#17231e] border-b border-[#304238]"><button type="button" aria-label="Classificar lead e etiquetas" onClick={()=>{setDetails(true);setShowMenu(false)}} className="flex min-h-11 items-center gap-1.5 px-2.5 rounded-xl bg-[#22392e] text-sm text-emerald-200 font-semibold"><span className="size-2 rounded-full" style={{background:CRM_ESTAGIOS[activeLead.estagio]?.cor||'#94a3b8'}}/>{stageName(activeLead.estagio)} <ChevronDown className="size-3.5"/><Tag className="size-4 ml-1 hidden min-[375px]:inline"/><span className="text-slate-200 text-xs whitespace-nowrap hidden min-[375px]:inline">Etiquetas{activeLead.etiquetas.length?' · '+activeLead.etiquetas.length:''}</span></button><div className="hidden lg:flex items-center gap-1.5 max-w-[40%] overflow-hidden">{activeLead.etiquetas.slice(0,2).map(t=><Chip key={t.id} {...t}/>)}</div><button type="button" aria-label="Organizar atendimento" className="lg:hidden ml-auto flex items-center gap-1 text-xs text-slate-200 min-h-11 px-2 rounded-xl bg-[#22332b]" onClick={()=>{setDetails(true);}}>{selected.atendimento?.retorno?<><CalendarClock className="size-4 text-amber-300"/>{formatRetorno(selected.atendimento.retorno.em)}</>:<><UserRound className="size-4"/> Atendimento</>}</button>{activeLead.atendimento_pendente_em&&<span className="hidden lg:inline text-[11px] ml-auto text-amber-300">Aguardando atendimento</span>}</div>}
          {activeLead&&<div className="hidden lg:flex items-center gap-2 justify-between px-4 py-2 bg-[#18241f] border-b border-[#304238]"><AtendimentoControls key={selected.jid} meta={selected.atendimento??EMPTY_ATENDIMENTO} team={team} mine={mine} busy={busy} onAssign={v=>updateAtendimento('assign',v)} onReturn={(em,nota)=>updateAtendimento('return',em,nota)}/>{selected.atendimento?.retorno?.nota&&<span title={selected.atendimento.retorno.nota} className="hidden xl:block text-[11px] text-slate-500 truncate max-w-[180px]">{selected.atendimento.retorno.nota}</span>}</div>}
          <div ref={scrollBox} className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3 py-4 sm:p-6 bg-[#101a16]" style={{backgroundImage:'radial-gradient(circle at 15% 15%,rgba(32,83,61,.12),transparent 42%),radial-gradient(#24362d 0.65px,transparent 0.65px)',backgroundSize:'auto,22px 22px'}}>
            <div className="flex min-h-full flex-col max-w-[1120px] mx-auto"><div className="mt-auto space-y-2.5">
            {messageWarning&&<p role="alert" className="text-xs text-center p-2 bg-[#373023] border border-amber-700/40 rounded text-amber-200">{messageWarning}</p>}
            {more&&<div className="text-center"><button onClick={()=>readChat(selected,historyPage+1)} disabled={messageLoading} className="text-xs rounded-full bg-[#28352c] px-4 py-2 text-slate-300">Carregar mensagens anteriores</button></div>}
            {messageLoading&&!visibleMessages.length?<p className="text-center text-sm text-slate-400">Sincronizando mensagens…</p>:!visibleMessages.length?<p className="text-center text-sm text-slate-400 mt-12">Nenhuma mensagem disponível nesta conversa.</p>:visibleMessages.map((m,i)=><div key={m.id}>
              {(i===0||m.at?.slice(0,10)!==visibleMessages[i-1].at?.slice(0,10))&&m.at&&<div className="text-center mb-3"><span className="text-xs font-medium text-slate-300 bg-[#26372f] rounded-full px-3 py-1">{dayLabel(m.at)}</span></div>}
              <div className={`flex ${m.fromMe?'justify-end':'justify-start'}`}><div className={`relative py-2.5 px-3 text-[16px] leading-[1.5] whitespace-pre-wrap break-words [overflow-wrap:anywhere] max-w-[88%] sm:max-w-[76%] lg:max-w-[72%] rounded-xl shadow-sm border border-white/[.035] ${m.fromMe?'bg-[#20543e] text-white rounded-tr-sm':'bg-[#25352d] text-slate-100 rounded-tl-sm'}`}>{m.media&&renderMedia(m)}{m.text}<div className="mt-1 text-[11px] flex justify-end items-center gap-1 text-slate-300">{m.autor&&<span>{m.autor} • </span>}{time(m.at)}{m.fromMe&&<span title={m.status||'Mensagem enviada'}>{m.id.startsWith('sending:')?<span role="status" className="inline-flex items-center gap-1 text-emerald-200"><Clock3 className="size-3"/>Enviando…</span>:m.uncertain||m.pending?' • Sem confirmação':m.status==='READ'||m.status==='PLAYED'?<CheckCheck className="size-3.5 text-emerald-300"/>:m.status==='DELIVERY_ACK'?<CheckCheck className="size-3.5"/>:m.status?.toUpperCase()==='PENDING'?<Clock3 className="size-3.5"/>:<Check className="size-3.5"/>}</span>}</div></div></div>
            </div>)}
            </div></div>
          </div>
          <footer className="shrink-0 bg-[#17231e] px-3 pt-2 pb-[max(.5rem,env(safe-area-inset-bottom))] lg:pb-3 border-t border-[#304238] space-y-2">
            {alert&&!showNew&&<p role="status" className="text-xs text-amber-200">{alert}</p>}
            {uncertain&&<div className="text-xs text-amber-200 flex gap-2 items-center">Confira se a mensagem chegou antes de qualquer novo envio.<button className="underline" onClick={()=>{messages.filter(m=>m.uncertain||m.pending).forEach(m=>acknowledgedUncertain.current.add(m.id));setUncertain(false);void readChat(selected)}}>Conferi, atualizar</button></div>}
            {allowedSend&&attachment&&<CrmAttachmentPreview file={attachment} disabled={sending||uncertain} onRemove={()=>setAttachment(null)}/>}
            {allowedSend?<form onSubmit={send} className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-x-2 gap-y-1 lg:flex lg:gap-2"><div className="col-span-2 flex items-center justify-between gap-2 lg:contents"><CrmAttachmentButtons key={'attachment:'+selected.jid} disabled={sending||uncertain||!connected||!!attachment} onFile={file=>{setAttachment(file);setAlert('')}} onError={setAlert} onRecording={setRecording}/><QuickReplies key={'quick:'+selected.jid} disabled={sending||uncertain||!connected} onInsert={text=>{setDraft(old=>[old.trimEnd(),text].filter(Boolean).join('\n\n').slice(0,4000))}}/></div><textarea ref={composerRef} aria-label="Mensagem" rows={1} maxLength={4000} value={visiblePending&&visiblePending.kind!=='Áudio'?'':draft} disabled={sending||uncertain||!connected} placeholder={visiblePending?'Enviando…':connected?'Digite uma mensagem…':'WhatsApp desconectado'} onChange={e=>setDraft(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&window.innerWidth>=1024){e.preventDefault();e.currentTarget.form?.requestSubmit()}}} className="min-w-0 flex-1 resize-none rounded-2xl border border-[#35473d] bg-[#202f27] px-3 py-3 text-base text-white min-h-11 max-h-[120px] focus:outline-none focus:ring-1 focus:ring-emerald-600 disabled:opacity-50"/>
              <button aria-label={attachment?'Enviar anexo':'Enviar mensagem'} type="submit" disabled={(!draft.trim()&&!attachment)||recording||sending||!connected||uncertain} className="rounded-2xl bg-emerald-400 hover:bg-emerald-300 text-[#09251b] min-w-12 min-h-12 flex items-center justify-center disabled:opacity-40"><Send className="size-5"/></button></form>:<div className="text-center text-sm text-slate-400 py-2">{!activeLead?'Salve esta conversa como lead para responder pelo CRM.':'Contato bloqueado, inativo ou descadastrado. Envio indisponível.'}</div>}
            <p className={`text-[10px] text-slate-500 ${connected?'hidden lg:block':''}`}>{connected?'Envio manual pela conta ZapFlow. Nenhum disparo automático nesta caixa.':'Reconecte a instância na Evolution para enviar mensagens.'}</p>
          </footer>
        </>}
      </section>
      {details&&selected&&activeLead&&<aside className="fixed inset-x-0 top-0 max-lg:h-[var(--crm-viewport,100dvh)] lg:inset-y-0 lg:left-auto lg:right-0 2xl:static z-[65] 2xl:z-auto bg-[#121c17] border-l border-[#304238] flex flex-col w-full lg:w-[360px] 2xl:w-[335px] shrink-0 min-w-0">
        <header className="flex shrink-0 items-center gap-2 px-3 py-2 max-lg:pt-[max(.5rem,env(safe-area-inset-top))] border-b border-[#304238] bg-[#17231e]"><button aria-label="Fechar ficha" onClick={()=>setDetails(false)} className={baseBtn}><ArrowLeft className="size-5 lg:hidden"/><X className="hidden lg:block size-5"/></button><h3 className="text-white font-semibold text-lg">Ficha do contato</h3></header>
        <div ref={detailsScroll} className="overflow-y-auto overscroll-contain min-h-0 px-4 pt-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] space-y-4 flex-1">
          <div className="rounded-2xl bg-[#1b2b22] border border-[#31443a] p-4 space-y-3"><Avatar row={selected} size="size-14"/>{rename?<form className="flex gap-1" onSubmit={e=>{e.preventDefault();void leadAction(()=>atualizarLeadInbox(activeLead.id,nameDraft),'Nome atualizado.');setRename(false)}}><input aria-label="Nome do lead" value={nameDraft} onChange={e=>setNameDraft(e.target.value)} className={field}/><button className="text-emerald-300 text-xs">Salvar</button></form>:<button onClick={()=>{setNameDraft(name(selected));setRename(true)}} className="text-lg font-bold text-white text-left">{name(selected)} <span className="text-xs font-normal text-slate-400">Editar</span></button>}<p className="text-sm text-slate-300">{selected.telefone||'Número privado (LID)'}</p>
            {alert&&<div role="status" className="text-xs p-2 rounded-lg bg-white/5 text-amber-200">{alert}</div>}
            <div className="lg:hidden pt-3 border-t border-white/10"><p className="text-sm font-semibold text-slate-200 mb-2">Atendimento</p><AtendimentoControls key={selected.jid+'-detail'} meta={selected.atendimento??EMPTY_ATENDIMENTO} team={team} mine={mine} busy={busy} onAssign={v=>updateAtendimento('assign',v)} onReturn={(em,nota)=>updateAtendimento('return',em,nota)}/></div>
            {activeLead.atendimento_pendente_em&&<button className="w-full text-[#09251b] bg-emerald-400 rounded-xl min-h-11 p-2 text-sm font-semibold" disabled={busy} onClick={()=>leadAction(()=>concluirAtendimentoInbox(activeLead.id),'Atendimento concluído.')}><CheckCheck className="size-4 inline mr-1"/> Marcar atendido</button>}{!operator&&activeLead.automacao_pausada_em&&<button className="w-full text-slate-300 border border-[#343e4b] rounded-lg p-2 text-xs" disabled={busy} onClick={()=>leadAction(()=>retomarAutomacao(activeLead.id),'Automação retomada.')}>Retomar automações</button>}
          </div>
          <div className="grid grid-cols-2 gap-2 lg:hidden"><button type="button" onClick={()=>stageSection.current?.scrollIntoView({block:'start'})} className="min-h-11 rounded-xl border border-[#31443a] bg-[#1b2b22] text-sm text-slate-200 flex items-center justify-center gap-2"><Tag className="size-4 text-emerald-300"/> Classificar</button><button type="button" onClick={openNotes} className="min-h-11 rounded-xl border border-[#31443a] bg-[#1b2b22] text-sm text-slate-200 flex items-center justify-center gap-2"><NotebookPen className="size-4 text-emerald-300"/> Notas</button></div>
          <section ref={stageSection} className="rounded-2xl bg-[#1b2b22] border border-[#31443a] p-4 space-y-3"><div className="flex items-center gap-2"><Tag className="size-4 text-emerald-400"/><h4 className="font-semibold text-base lg:text-sm text-white">Etapa do lead</h4></div><p className="text-xs text-slate-400">Escolha a etapa atual. Apenas uma por contato.</p><div className="grid grid-cols-2 gap-2">{CRM_ESTAGIOS_ORDEM.map(v=><button type="button" key={v} disabled={busy} aria-pressed={activeLead.estagio===v} onClick={()=>changeStage(v)} className={`min-h-[50px] flex gap-2 items-center text-left rounded-xl border px-3 py-2 text-sm disabled:opacity-50 ${activeLead.estagio===v?'border-emerald-400/70 bg-emerald-400/15 text-white':'border-white/10 bg-white/[.025] text-slate-300'}`}><span className="size-2.5 shrink-0 rounded-full" style={{backgroundColor:CRM_ESTAGIOS[v].cor}}/><span className="flex-1">{stageName(v)}</span>{activeLead.estagio===v&&<Check className="size-4 shrink-0 text-emerald-300"/>}</button>)}</div></section>
          <section className="rounded-2xl bg-[#1b2b22] border border-[#31443a] p-4 space-y-3"><div className="flex justify-between items-center gap-2"><h4 className="font-semibold text-base lg:text-sm text-white">Etiquetas personalizadas</h4>{!operator&&!tagLoading&&!tagError&&rulesAvailable&&templatesAvailable&&<button aria-label="Criar etiqueta na ficha" onClick={()=>setNewTag(true)} className="text-emerald-400 text-xs flex min-h-10 items-center gap-1"><Plus className="size-4"/> Nova</button>}</div><p className="text-xs text-slate-400">Etiquetas cadastradas no sistema. Você pode selecionar várias.</p>
            {tagLoading?<p className="text-sm text-slate-400">Carregando etiquetas…</p>:tagError?<div role="alert" className="rounded-lg bg-amber-400/10 p-3 text-xs text-amber-200">{tagError}<button onClick={loadTags} className="block mt-2 underline">Tentar novamente</button></div>:!etiquetas.length?<p className="text-sm text-slate-400">Nenhuma etiqueta personalizada cadastrada. Use as etapas acima.</p>:<div className="divide-y divide-white/[.06] rounded-xl border border-white/10 overflow-hidden">{etiquetas.map(t=>{const applied=activeLead.etiquetas.some(e=>e.id===t.id);return <button key={t.id} type="button" aria-pressed={applied} disabled={busy||(!applied&&(!t.ativo||!rulesAvailable))} onClick={()=>toggleTag(t)} className="w-full flex gap-3 min-h-12 items-center text-sm text-slate-200 text-left px-3 py-3 hover:bg-white/5 disabled:opacity-50"><span className="size-3 rounded-full shrink-0" style={{background:t.cor}}/><span className="flex-1 min-w-0 break-words">{t.nome}{!t.ativo&&<span className="ml-1 text-xs text-slate-500">(inativa)</span>}{ruleFor(t.id)?.ativo&&<span className="block text-xs text-emerald-400">Automação ativa</span>}</span><span className={`size-5 border rounded-md shrink-0 flex items-center justify-center ${applied?'bg-emerald-500 border-emerald-500 text-[#071a12]':'border-white/20'}`}>{applied&&<Check className="size-4"/>}</span></button>})}</div>}
            {!rulesAvailable&&!tagLoading&&!tagError&&<p className="text-xs text-amber-300">As etiquetas foram carregadas, mas as automações não. <button onClick={loadTags} className="underline">Tente novamente</button> antes de aplicar.</p>}
          </section>
          <section ref={noteSection} className="rounded-2xl bg-[#1b2b22] border border-[#31443a] p-4 space-y-3"><h4 className="font-semibold text-base text-white flex gap-2 items-center"><NotebookPen className="size-4 text-emerald-400"/> Aprendizados e notas</h4><p className="text-xs text-slate-400">Registre dúvidas, objeções e feedbacks. Só a equipe vê estas notas.</p>
            <form onSubmit={addNote} className="space-y-2"><select aria-label="Tipo da nota" value={noteCategory} onChange={e=>setNoteCategory(e.target.value as NoteCategory)} className={field}>{NOTE_CATEGORIES.map(c=><option key={c}>{c}</option>)}</select><textarea aria-label="Nota interna" value={note} onChange={e=>setNote(e.target.value)} placeholder="O que aprendemos com este contato?" rows={3} maxLength={2000} className={field}/><button type="submit" disabled={busy||!note.trim()} className="w-full bg-emerald-400 hover:bg-emerald-300 text-sm font-semibold text-[#09251b] rounded-xl min-h-11 p-2.5 disabled:opacity-40">Salvar nota interna</button></form>
            {notesError&&<p className="text-red-300 text-xs">{notesError}</p>}
            {noteList.map(n=><article key={n.id} className="rounded-xl bg-[#24382d] p-3"><div className="flex justify-between items-center gap-1"><span className="text-xs font-semibold text-emerald-300">{n.categoria}</span><span className="text-[10px] text-slate-500">{date(n.created_at)}</span></div><p className="whitespace-pre-wrap break-words text-sm text-slate-200 mt-2">{n.conteudo}</p>{n.autor&&<p className="text-xs text-slate-500 mt-1">{n.autor}</p>}</article>)}
          </section>
        </div>
      </aside>}
    </div>
    {!operator&&newTag&&<CRMEtiquetaEditor mensagens={templates} onClose={()=>setNewTag(false)} onSaved={()=>{setNewTag(false);void loadTags();void refreshList(true)}}/>}
    {showNew&&<div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/65 p-4" role="dialog" aria-modal="true" aria-labelledby="new-lead-title"><form onSubmit={saveNew} className="w-full max-w-md bg-[#17231e] rounded-2xl border border-[#35483e] p-5 space-y-4 max-h-[90dvh] overflow-y-auto"><header className="flex justify-between items-center"><h2 id="new-lead-title" className="text-white text-lg font-semibold">Novo lead</h2><button type="button" onClick={()=>setShowNew(false)} disabled={busy} aria-label="Fechar"><X className="size-5 text-slate-400"/></button></header><p className="text-sm text-slate-400">Valide o número comercial no WhatsApp e abra a conversa. Nenhuma mensagem é enviada ao cadastrar.</p><label className="block text-xs text-slate-400">Nome do negócio<input className={field+' mt-1'} placeholder="Ex.: Pizzaria Vitória" value={newName} onChange={e=>setNewName(e.target.value)} maxLength={160}/></label><label className="block text-xs text-slate-400">Telefone com DDD<input className={field+' mt-1'} required type="tel" placeholder="(11) 99999-9999" value={newPhone} onChange={e=>setNewPhone(e.target.value)}/></label>{alert&&<p role="alert" className="text-amber-200 text-sm">{alert}</p>}<button type="submit" disabled={busy} className="w-full bg-emerald-400 rounded-xl text-[#09251b] p-3 font-semibold text-sm disabled:opacity-40">{busy?'Validando número…':'Adicionar e abrir conversa'}</button></form></div>}
  </div>
}
