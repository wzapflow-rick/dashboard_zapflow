'use client';
import {useState} from 'react';
import {useRouter,usePathname} from 'next/navigation';
import {logoutOperadorCRM} from '@/app/actions/crm-team';
import {MessageCircle,NotebookPen,LogOut,ChevronDown,UserRound} from 'lucide-react';
import Link from 'next/link';

export function CrmTeamHeader({username}:{username:string}){
 const router=useRouter(),path=usePathname();const [open,setOpen]=useState(false);
 return <>
  <header className="relative shrink-0 flex items-center justify-between gap-2 text-slate-300 px-3 py-0.5 lg:px-1 lg:py-1">
   <h1 className="min-w-0 flex items-center gap-2.5 text-white">
    <span className="rounded-xl bg-emerald-400 text-[#09251b] size-8 lg:size-10 flex items-center justify-center shrink-0"><MessageCircle className="size-5" strokeWidth={2.5}/></span>
    <span className="leading-tight"><span className="block text-base lg:text-[18px] font-bold tracking-tight">ZapFlash <span className="text-emerald-300">CRM</span></span><span className="hidden lg:block text-[11px] text-slate-400 font-normal">Equipe de atendimento</span></span>
   </h1>
   <nav aria-label="Equipe CRM" className="hidden lg:flex gap-2 items-center"><Link aria-current={path==='/crm/atendimento'?'page':undefined} className={`min-h-11 flex gap-2 items-center rounded-xl px-4 text-sm ${path==='/crm/atendimento'?'bg-emerald-400/15 text-emerald-200':'text-slate-300'}`} href="/crm/atendimento"><MessageCircle className="size-5"/> Conversas</Link><Link aria-current={path==='/crm/aprendizados'?'page':undefined} className={`min-h-11 flex gap-2 items-center rounded-xl px-4 text-sm ${path==='/crm/aprendizados'?'bg-emerald-400/15 text-emerald-200':'text-slate-300'}`} href="/crm/aprendizados"><NotebookPen className="size-5"/> Aprendizados</Link></nav>
   <button type="button" aria-label="Minha conta" aria-expanded={open} onClick={()=>setOpen(v=>!v)} className="min-h-11 px-2 rounded-xl flex items-center gap-1.5 text-slate-200 bg-[#1b2c24] border border-[#33483c]"><UserRound className="size-5"/><span className="hidden sm:inline text-sm max-w-28 truncate">{username}</span><ChevronDown className="size-4"/></button>
   {open&&<><button aria-label="Fechar menu da conta" onClick={()=>setOpen(false)} className="fixed inset-0 z-40 bg-transparent"/><div className="absolute z-50 top-full right-1 mt-2 min-w-48 rounded-xl p-3 bg-[#203329] border border-[#3a5144] shadow-xl"><p className="text-xs text-slate-400 mb-1">Conectado como</p><p className="text-white text-sm font-semibold truncate max-w-56">{username}</p><button type="button" onClick={async()=>{await logoutOperadorCRM();router.replace('/crm')}} className="mt-2 min-h-11 px-2 flex items-center gap-2 text-sm text-slate-200 rounded-lg hover:bg-white/5 w-full"><LogOut className="size-4"/> Sair do CRM</button></div></>}
  </header>
 </>
}
export function CrmTeamBottomNav(){
 const path=usePathname();
 return <nav aria-label="Navegação móvel da equipe" className="lg:hidden grid grid-cols-2 shrink-0 border-t border-[#2b3834] bg-[#151c19] px-1 pt-0.5 pb-[max(.25rem,env(safe-area-inset-bottom))] gap-2">
  {[{href:'/crm/atendimento',label:'Conversas',icon:MessageCircle},{href:'/crm/aprendizados',label:'Aprendizados',icon:NotebookPen}].map(({href,label,icon:Icon})=><Link key={href} href={href} aria-current={path===href?'page':undefined} className={`flex flex-col items-center justify-center gap-1 min-h-12 rounded-lg text-[11px] font-semibold ${path===href?'bg-[#284c39] text-emerald-200':'text-slate-300'}`}><Icon className="size-5"/>{label}</Link>)}
 </nav>
}
