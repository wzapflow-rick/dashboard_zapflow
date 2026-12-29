'use client';
import {useState,useEffect} from 'react';
import {useRouter} from 'next/navigation';
import {MessageCircle} from 'lucide-react';
import {loginOperadorCRM} from '@/app/actions/crm-team';
export default function CRMLogin(){
 const [username,setUsername]=useState(''),[password,setPassword]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const router=useRouter();
 const [ready,setReady]=useState(false);useEffect(()=>setReady(true),[]);
 async function submit(e:React.FormEvent){e.preventDefault();setBusy(true);setError('');try{const r=await loginOperadorCRM(username,password);if(r.success)router.replace('/crm/atendimento');else setError(r.error)}catch{setError('Não foi possível entrar.')}finally{setBusy(false)}}
 return <div className="min-h-screen bg-[#101713] text-white flex items-center justify-center p-4"><div className="w-full max-w-sm"><div className="text-center mb-7"><MessageCircle className="size-12 mx-auto text-emerald-400 mb-3"/><h1 className="text-2xl font-bold">CRM ZapFlash</h1><p className="text-slate-400 text-sm mt-1">Acesso da equipe de atendimento</p></div><form onSubmit={submit} className="rounded-xl border border-[#343d35] bg-[#1c241d] p-5 space-y-4"><label className="block text-sm text-slate-400">Usuário<input required value={username} onChange={e=>setUsername(e.target.value)} autoComplete="username" className="mt-1 w-full p-3 text-white bg-[#2a352c] rounded-lg"/></label><label className="block text-sm text-slate-400">Senha<input required type="password" value={password} onChange={e=>setPassword(e.target.value)} autoComplete="current-password" className="mt-1 w-full p-3 text-white bg-[#2a352c] rounded-lg"/></label>{error&&<p role="alert" className="text-sm text-red-300">{error}</p>}<button disabled={busy||!ready} className="bg-emerald-600 rounded-lg text-white w-full p-3 font-semibold disabled:opacity-40">{busy?'Entrando…':'Entrar'}</button></form></div></div>
}
