'use client';
import {useState} from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { MessageCircle, MessagesSquare, Clock3, History, Tag, Users, NotebookPen, Shield, MoreHorizontal, X, Settings2 } from 'lucide-react';
const items = [
  { href: '/admin/remarketing', label: 'Conversas', icon: MessageCircle },
  { href: '/admin/remarketing/contatos', label: 'Leads', icon: Users },
  { href: '/admin/remarketing/aprendizados', label: 'Aprendizados', icon: NotebookPen },
  { href: '/admin/remarketing/etiquetas', label: 'Etiquetas', icon: Tag },
  { href: '/admin/remarketing/mensagens', label: 'Mensagens', icon: MessagesSquare },
  { href: '/admin/remarketing/fila', label: 'Fila', icon: Clock3 },
  { href: '/admin/remarketing/historico', label: 'Histórico', icon: History },
  { href: '/admin/remarketing/equipe', label: 'Equipe', icon: Shield },
];
export default function CRMLayout({children}: {children: React.ReactNode}) {
  const path = usePathname();const [menu,setMenu]=useState(false);
  if (path.endsWith('/config') || path.endsWith('/ajuda')) return children;
  const inbox=path==='/admin/remarketing';
  const link=(item:typeof items[number])=>{const {href,label,icon:Icon}=item;const active=path===href;return <Link key={href} href={href} onClick={()=>setMenu(false)} aria-current={active?'page':undefined} className={`flex shrink-0 items-center gap-2 whitespace-nowrap px-3 py-2.5 min-h-11 text-sm rounded-xl ${active?'bg-emerald-400/10 text-emerald-300 font-semibold':'text-slate-400 hover:text-white hover:bg-white/5'}`}><Icon className="size-4"/>{label}</Link>};
  return <div className={`min-w-0 flex flex-col gap-2.5 ${inbox?'max-lg:h-[calc(100dvh-3rem)] max-lg:min-h-0 max-lg:gap-0 max-lg:bg-[#111715]':''}`}>
    <div className="hidden lg:flex items-center justify-between gap-3 shrink-0"><h1 className="flex items-center gap-2 text-white text-xl tracking-tight font-bold"><MessageCircle className="size-5 text-emerald-400"/> CRM ZapFlash</h1><Link className="text-xs text-slate-400 hover:text-white" href="/admin/remarketing/config">Configurações</Link></div>
    <nav aria-label="Navegação do CRM" className="hidden lg:flex shrink-0 gap-1 overflow-x-auto rounded-xl border border-white/[.07] bg-[#17271e] p-1.5">{items.map(link)}</nav>
    {children}
    <nav aria-label="Navegação móvel do CRM" className={`lg:hidden grid grid-cols-4 shrink-0 items-center gap-1 border-t border-[#2b3834] bg-[#151c19] px-1 pt-0.5 pb-[max(.25rem,env(safe-area-inset-bottom))] ${inbox?'relative':'sticky bottom-0 z-40 rounded-xl'}`}>{items.slice(0,3).map(({href,label,icon:Icon})=><Link key={href} href={href} onClick={()=>setMenu(false)} aria-current={path===href?'page':undefined} className={`min-w-0 min-h-12 flex flex-col items-center justify-center gap-1 rounded-lg text-[10px] font-medium ${path===href?'text-emerald-300 bg-emerald-400/10':'text-slate-300'}`}><Icon className="size-5"/><span className="truncate max-w-full">{label}</span></Link>)}<button type="button" aria-label="Mais páginas do CRM" aria-expanded={menu} onClick={()=>setMenu(v=>!v)} className="min-h-12 rounded-xl flex flex-col gap-1 items-center justify-center text-slate-300 text-[11px] font-semibold"><MoreHorizontal className="size-5"/> Mais</button>{menu&&<><button aria-label="Fechar menu do CRM" className="fixed inset-0 bg-black/50 z-[51]" onClick={()=>setMenu(false)}/><div className="absolute bottom-full right-0 mb-2 w-64 p-2 z-[52] rounded-2xl bg-[#203329] border border-[#3a5144] shadow-xl"><p className="text-sm font-bold text-white px-3 py-2">Mais ferramentas</p>{items.slice(3).map(link)}<Link onClick={()=>setMenu(false)} href="/admin/remarketing/config" className="flex gap-2 items-center min-h-11 px-3 text-xs text-slate-300"><Settings2 className="size-4"/> Configurações</Link></div></>}</nav>
  </div>
}
