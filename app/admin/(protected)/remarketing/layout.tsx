'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { MessageCircle, MessagesSquare, Clock3, History, Tag, Workflow } from 'lucide-react';
const items = [
  { href: '/admin/remarketing', label: 'Contatos', icon: MessageCircle },
  { href: '/admin/remarketing/etiquetas', label: 'Etiquetas', icon: Tag },
  { href: '/admin/remarketing/mensagens', label: 'Mensagens', icon: MessagesSquare },
  { href: '/admin/remarketing/fila', label: 'Fila', icon: Clock3 },
  { href: '/admin/remarketing/historico', label: 'Histórico', icon: History },
  { href: '/admin/remarketing/cadencias', label: 'Automações de status', icon: Workflow },
];
export default function CRMLayout({children}: {children: React.ReactNode}) {
  const path = usePathname();
  if (path.endsWith('/config') || path.endsWith('/ajuda')) return children;
  return <div className="min-w-0 space-y-5">
    <div className="flex items-center justify-between gap-3">
      <div><div className="flex items-center gap-2 text-emerald-400 text-xs font-semibold uppercase tracking-widest"><MessageCircle className="size-4"/> ZapFlash CRM</div>
      <h1 className="text-2xl font-bold text-white mt-1">Relacionamento</h1></div>
      <Link className="text-sm text-slate-400 hover:text-white" href="/admin/remarketing/config">Configurações</Link>
    </div>
    <nav aria-label="Navegação do CRM" className="flex gap-1 overflow-x-auto border-b border-[#27272a]">
      {items.map(({href,label,icon:Icon}) => {
        const active=path===href || (href==='/admin/remarketing' && path.endsWith('/contatos'));
        return <Link key={href} href={href} aria-current={active?'page':undefined} className={`flex items-center gap-2 whitespace-nowrap px-3 py-3 text-sm border-b-2 ${active?'border-emerald-500 text-emerald-400 font-semibold':'border-transparent text-slate-400 hover:text-white'}`}><Icon className="size-4"/>{label}</Link>
      })}
    </nav>
    {children}
  </div>
}
