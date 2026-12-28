'use client';

import { useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Copy, Link2, MousePointerClick, Users, UserPlus, CreditCard, RefreshCw, Search, ChevronDown } from 'lucide-react';
import { createAffiliate, initializeAffiliates, setAffiliateActive, type getAffiliateDashboard } from '@/app/actions/affiliates';
import { affiliateStats, type ReferralStatus } from '@/lib/affiliate-dashboard';

const linkBase = 'https://cardapio.wzapflow.com.br/r/';
const inputStyle = 'w-full rounded-xl border border-zinc-700 bg-[#111113] px-3 py-2.5 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-orange-500';
const cardStyle = 'rounded-2xl border border-zinc-800 bg-[#111113] p-4 sm:p-5';
const labels: Record<ReferralStatus, string> = {
  trial: 'Em teste', trial_expired: 'Teste encerrado', paid_active: 'Pagante ativo',
  paid_inactive: 'Já pagou · inativo', awaiting_payment: 'Sem pagamento confirmado',
  removed: 'Empresa removida', review: 'Conferir situação',
};
const formatDate = (date: string | null) => date ? new Date(date).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : '—';

export default function AffiliatePanel({ data }: { data: Awaited<ReturnType<typeof getAffiliateDashboard>> }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [search, setSearch] = useState('');
  const [expanded, setExpanded] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<ReferralStatus | 'all'>('all');
  const affiliates = data.success ? data.affiliates : [];
  const referrals = data.success ? data.referrals : [];
  const preview = data.success && data.preview === true;
  const totals = useMemo(() => ({
    clicks: affiliates.reduce((n, a) => n + a.clicks, 0),
    registered: referrals.length, trial: referrals.filter(r => r.status === 'trial').length,
    paid: referrals.filter(r => r.paid).length,
  }), [affiliates, referrals]);

  const run = (action: () => Promise<void>) => startTransition(async () => {
    setMessage('');
    try { await action(); } catch { setMessage('Não foi possível concluir a operação. Tente novamente.'); }
  });

  async function copy(link: string) {
    try { await navigator.clipboard.writeText(link); setMessage('Link copiado!'); }
    catch { setMessage('Selecione e copie o endereço exibido.'); }
  }

  const visible = affiliates.filter(a => (a.name + ' ' + a.phone + ' ' + a.code).toLowerCase().includes(search.toLowerCase()));
  return (
    <div className="mx-auto max-w-7xl space-y-5 text-white">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div><div className="flex items-center gap-2 text-sm text-orange-400"><Link2 className="size-4" /> Comercial</div>
          <h1 className="mt-1 text-3xl font-bold">Afiliados</h1>
          <p className="mt-1 text-sm text-zinc-400">Links individuais, novos lojistas e conversão em assinaturas.</p></div>
        <button type="button" onClick={() => startTransition(() => router.refresh())} disabled={pending} aria-busy={pending} className="flex items-center gap-2 rounded-xl border border-zinc-700 px-4 py-2 text-sm hover:bg-zinc-800"><RefreshCw className="size-4" /> {pending ? 'Atualizando…' : 'Atualizar'}</button>
      </header>
      {preview && <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-200">Prévia visual · dados ilustrativos. Ações de cadastro e edição estão desativadas nesta versão. Nenhum resultado real é mostrado.</div>}
      {message && <div role="status" className="rounded-xl border border-orange-500/30 bg-orange-500/10 p-3 text-sm text-orange-200">{message}</div>}
      {!data.success ? <div className={cardStyle} role="alert">{data.error}</div> :
        !data.ready ? <section className={cardStyle}><h2 className="font-semibold">Preparar área de afiliados</h2><p className="my-3 text-sm text-zinc-400">Crie as tabelas próprias de acompanhamento, sem alterar contas ou assinaturas existentes.</p>
          <button disabled={pending} className="rounded-xl bg-orange-500 px-4 py-2 font-semibold text-zinc-950 disabled:opacity-50" onClick={() => run(async () => { const result = await initializeAffiliates(); if (!result.success) setMessage(result.error || 'Falha'); else router.refresh(); })}>{pending ? 'Preparando…' : 'Preparar estrutura'}</button></section> :
        <>
          <section className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="Indicadores">
            {[
              ['Aberturas de link', totals.clicks, MousePointerClick],
              ['Cadastros indicados', totals.registered, UserPlus],
              ['Em teste', totals.trial, Users],
              ['Já pagaram', totals.paid, CreditCard],
            ].map(([label, number, Icon]) => {
              const StatIcon = Icon as typeof MousePointerClick;
              return <div key={String(label)} className={cardStyle}><StatIcon className="mb-3 size-5 text-orange-400" /><div className="text-2xl font-bold tabular-nums">{String(number)}</div><p className="text-xs text-zinc-400">{String(label)}</p></div>;
            })}
          </section>
          <section className={cardStyle}>
            <h2 className="mb-4 flex items-center gap-2 font-semibold"><UserPlus className="size-5 text-orange-400" /> Novo afiliado</h2>
            <form className="grid gap-3 lg:grid-cols-[1fr_1fr_1fr_auto] lg:items-end" onSubmit={e => { e.preventDefault(); run(async () => {
              const result = await createAffiliate({ name, phone, code });
              if (!result.success) { setMessage(result.error || 'Falha'); return; }
              setName(''); setPhone(''); setCode(''); setMessage('Afiliado cadastrado. O link individual está disponível abaixo.'); router.refresh();
            }); }}>
              <label className="text-sm text-zinc-300">Nome<input required maxLength={120} minLength={2} value={name} onChange={e => setName(e.target.value)} className={inputStyle} placeholder="Nome do criador" /></label>
              <label className="text-sm text-zinc-300">Telefone / WhatsApp<input required maxLength={24} type="tel" value={phone} onChange={e => setPhone(e.target.value)} className={inputStyle} placeholder="(11) 99999-9999" /></label>
              <label className="text-sm text-zinc-300">Código do link (opcional)<input maxLength={48} value={code} onChange={e => setCode(e.target.value)} className={inputStyle} placeholder="ex: chef-do-delivery" /></label>
              <button disabled={pending || preview} className="rounded-xl bg-orange-500 px-5 py-2.5 font-semibold text-zinc-950 disabled:opacity-50">{pending ? 'Salvando…' : 'Cadastrar'}</button>
            </form>
            <p className="mt-3 text-xs text-zinc-500">Se deixar o código vazio, geramos um link exclusivo automaticamente.</p>
          </section>
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-semibold">Seus afiliados ({affiliates.length})</h2>
              <label className="relative w-full sm:w-72"><Search className="absolute left-3 top-3 size-4 text-zinc-500"/><input aria-label="Pesquisar afiliados" value={search} onChange={e => setSearch(e.target.value)} className={inputStyle + ' pl-9'} placeholder="Pesquisar nome ou código" /></label></div>
            {!visible.length && <div className={cardStyle + ' text-center text-sm text-zinc-400'}>{affiliates.length ? 'Nenhum afiliado corresponde à pesquisa.' : 'Nenhum afiliado cadastrado ainda. Crie o primeiro acima.'}</div>}
            {visible.map(a => {
              const stats = affiliateStats(a, referrals);
              const list = referrals.filter(r => r.affiliateId === a.id && (statusFilter === 'all' || r.status === statusFilter));
              const link = linkBase + a.code;
              return <article key={a.id} className={cardStyle}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div><div className="flex items-center gap-2"><h3 className="font-bold">{a.name}</h3><span className={'rounded-full px-2 py-1 text-xs '+(a.active ? 'bg-emerald-500/10 text-emerald-400' : 'bg-zinc-800 text-zinc-400')}>{a.active ? 'Ativo' : 'Pausado'}</span></div><p className="text-sm text-zinc-400">{a.phone}</p></div>
                  <button type="button" disabled={pending || preview} onClick={() => run(async () => { const result = await setAffiliateActive(a.id, !a.active); if (!result.success) setMessage(result.error || 'Falha'); else router.refresh(); })} className="rounded-lg border border-zinc-700 px-3 py-1.5 text-sm disabled:opacity-50">{a.active ? 'Pausar link' : 'Reativar link'}</button>
                </div>
                <div className="mt-3 flex gap-2"><input readOnly aria-label={'Link de '+a.name} value={link} className={inputStyle + ' text-orange-300'} onFocus={e => e.target.select()} /><button type="button" disabled={preview} onClick={() => copy(link)} className="flex shrink-0 items-center gap-1 rounded-xl border border-orange-500/50 px-3 text-sm font-semibold text-orange-300"><Copy className="size-4" />Copiar</button></div>
                <div className="my-4 grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-7">
                  {[
                    ['Aberturas', a.clicks], ['Visitas estimadas', a.visits], ['Sem cadastro identificado', stats.noSignup], ['Cadastros', stats.registrations], ['Em teste', stats.trials], ['Já pagaram', stats.paid], ['Encerrados/inativos', stats.inactive],
                  ].map(([label, value]) => <div key={String(label)} className="border-l border-zinc-700 pl-3"><p className="text-lg font-bold tabular-nums">{value}</p><p className="text-xs text-zinc-400">{label}</p></div>)}
                </div>
                <button type="button" aria-expanded={expanded === a.id} onClick={() => { setExpanded(expanded === a.id ? null : a.id); setStatusFilter('all'); }} className="flex items-center gap-2 text-sm font-semibold text-orange-400"><ChevronDown className={'size-4 transition-transform '+(expanded === a.id ? 'rotate-180':'')} /> Ver lojistas indicados ({stats.registrations}) · {stats.paidActive} pagantes ativos</button>
                {expanded === a.id && <div className="mt-4 space-y-3 border-t border-zinc-800 pt-3">
                  <label className="block max-w-xs text-xs text-zinc-400">Situação<select className={inputStyle} value={statusFilter} onChange={e => setStatusFilter(e.target.value as ReferralStatus | 'all')}><option value="all">Todas</option>{Object.entries(labels).map(([k,v]) => <option key={k} value={k}>{v}</option>)}</select></label>
                  {!list.length ? <p className="py-3 text-sm text-zinc-400">Nenhum cadastro nesta situação.</p> : list.map(r => <div key={r.empresaId} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-zinc-900 p-3">
                    <div><div className="font-medium">{r.name}</div><p className="text-xs text-zinc-400">#{r.empresaId} · Cadastro {formatDate(r.registeredAt)} · Pagamento {r.paid ? (r.firstPaidAt ? formatDate(r.firstPaidAt) : 'confirmado') : 'não confirmado'}</p></div>
                    <span className={'rounded-full px-2.5 py-1 text-xs '+(r.status === 'paid_active' ? 'bg-emerald-500/15 text-emerald-300' : r.status === 'trial' ? 'bg-blue-500/15 text-blue-300' : 'bg-zinc-800 text-zinc-300')}>{labels[r.status]}</span>
                  </div>)}
                </div>}
              </article>;
            })}
          </section>
          <footer className="rounded-xl border border-zinc-800 p-3 text-xs text-zinc-400">Atribuição: último link válido aberto no mesmo navegador, por até 30 dias. Aberturas não representam pessoas únicas; quem não cria uma conta permanece anônimo. Planos autorizados no cartão não contam como pagos até haver confirmação de cobrança. Nenhuma comissão é calculada ou transferida automaticamente.</footer>
        </>}
    </div>
  );
}
