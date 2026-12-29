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
  const link=(item:typeof items[number])=>{const {href,label,icon:Icon}=item;const active=path===href;return <Link key={href} href={href} onClick={()=>setMenu(false)} aria-current={active?'page':undefined} className={`flex shrink-0 items-center gap-2 whitespace-nowrap px-3 py-2.5 min-h-11 text-xs rounded-lg ${active?'bg-emerald-400/10 text-emerald-300 font-semibold':'text-slate-400 hover:text-white hover:bg-white/5'}`}><Icon className="size-4"/>{label}</Link>};
  return <div className={`min-w-0 flex flex-col gap-2.5 ${inbox?'max-lg:h-[calc(100dvh-90px)] max-lg:min-h-0':''}`}>
    <div className="hidden lg:flex items-center justify-between gap-3 shrink-0"><h1 className="flex items-center gap-2 text-white text-xl tracking-tight font-bold"><MessageCircle className="size-5 text-emerald-400"/> CRM ZapFlash</h1><Link className="text-xs text-slate-400 hover:text-white" href="/admin/remarketing/config">Configurações</Link></div>
    <nav aria-label="Navegação do CRM" className="hidden lg:flex shrink-0 gap-1 overflow-x-auto rounded-xl border border-white/[.07] bg-[#151a22] p-1">{items.map(link)}</nav>
    <nav aria-label="Navegação móvel do CRM" className="lg:hidden relative flex shrink-0 justify-between items-center gap-1 rounded-xl bg-[#151a22] p-1">{items.slice(0,2).map(link)}<button type="button" aria-label="Mais páginas do CRM" aria-expanded={menu} onClick={()=>setMenu(v=>!v)} className="min-w-11 min-h-11 rounded-lg flex items-center justify-center text-slate-300"><MoreHorizontal className="size-5"/></button>{menu&&<><button aria-label="Fechar menu do CRM" className="fixed inset-0 bg-black/40 z-[51]" onClick={()=>setMenu(false)}/><div className="absolute top-full right-0 mt-2 w-52 p-2 z-[52] rounded-xl bg-[#202630] border border-white/10 shadow-xl">{items.slice(2).map(link)}<Link onClick={()=>setMenu(false)} href="/admin/remarketing/config" className="flex gap-2 items-center min-h-11 px-3 text-xs text-slate-300"><Settings2 className="size-4"/> Configurações</Link></div></>}</nav>
    {children}
  </div>
}
