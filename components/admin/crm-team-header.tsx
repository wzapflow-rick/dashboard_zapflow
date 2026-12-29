'use client';
import {useRouter} from 'next/navigation';
import {logoutOperadorCRM} from '@/app/actions/crm-team';
import {MessageCircle} from 'lucide-react';
import Link from 'next/link';
export function CrmTeamHeader({username}:{username:string}){const router=useRouter();return <header className="flex items-center justify-between flex-wrap gap-3 mb-4 text-slate-300"><h1 className="font-semibold text-lg text-white flex gap-2 items-center"><MessageCircle className="text-emerald-400 size-5"/> CRM ZapFlash</h1><div className="flex items-center gap-3 text-sm"><Link className="hover:text-white" href="/crm/atendimento">Conversas</Link><Link className="hover:text-white" href="/crm/aprendizados">Aprendizados</Link><span className="hidden sm:inline text-slate-500">{username}</span><button onClick={async()=>{await logoutOperadorCRM();router.replace('/crm')}} className="text-slate-400 hover:text-white">Sair</button></div></header>}
