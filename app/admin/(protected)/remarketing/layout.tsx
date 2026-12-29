'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { MessageCircle, MessagesSquare, Clock3, History, Tag, Workflow, Users, NotebookPen, Shield } from 'lucide-react';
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
  const path = usePathname();
  if (path.endsWith('/config') || path.endsWith('/ajuda')) return children;
  return <div className="min-w-0 space-y-2.5">
    <div className="flex items-center justify-between gap-3">
      <h1 className="flex items-center gap-2 text-white text-xl tracking-tight font-bold"><MessageCircle className="size-5 text-emerald-400"/> CRM ZapFlash</h1>
      <Link className="text-xs text-slate-400 hover:text-white" href="/admin/remarketing/config">Configurações</Link>
    </div>
    <nav aria-label="Navegação do CRM" className="flex gap-1 overflow-x-auto rounded-xl border border-white/[.07] bg-[#151a22] p-1">
      {items.map(({href,label,icon:Icon}) => {
        const active=path===href;
        return <Link key={href} href={href} aria-current={active?'page':undefined} className={`flex items-center gap-2 whitespace-nowrap px-3 py-2.5 text-xs rounded-lg ${active?'bg-emerald-400/10 text-emerald-300 font-semibold':'text-slate-400 hover:text-white hover:bg-white/5'}`}><Icon className="size-4"/>{label}</Link>
      })}
    </nav>
    {children}
  </div>
}
