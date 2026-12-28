import Link from 'next/link';
import { Activity, ArrowUpRight, Building2, CalendarDays, CircleAlert, ClipboardCheck, Store, XCircle } from 'lucide-react';
import { getAdminNetworkOverview } from '@/app/actions/admin-network-orders';
import { NETWORK_PERIODS, networkPeriod, type NetworkDay } from '@/lib/admin-network-orders';
import { NetworkStores } from '@/components/admin/dashboard/network-stores';

export const dynamic = 'force-dynamic';

const number = new Intl.NumberFormat('pt-BR');
const shortDate = (date: string) => `${date.slice(8, 10)}/${date.slice(5, 7)}`;
const surface = 'rounded-2xl border border-white/10 bg-[#111113]';

export default async function AdminDashboardPage({ searchParams }: {
  searchParams: Promise<{ periodo?: string | string[]; lojas?: string | string[] }>;
}) {
  const params = await searchParams;
  const period = networkPeriod(params.periodo);
  const result = await getAdminNetworkOverview(period.value);

  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-6 pb-10">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="mb-2 text-xs font-semibold uppercase tracking-[0.22em] text-orange-400">ZapFlash / Operação</p>
          <h1 className="text-3xl font-semibold tracking-tight text-white sm:text-4xl">Visão geral</h1>
          <p className="mt-2 text-sm text-slate-300">Pedidos da rede e atividade das lojas, sem misturar com a receita das assinaturas.</p>
        </div>
        <Link href="/admin/comercial" className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-white/10 px-4 text-sm font-medium text-slate-200 hover:bg-white/5">
          Resumo comercial <ArrowUpRight className="size-4" aria-hidden="true" />
        </Link>
      </header>

      <nav aria-label="Período dos pedidos" className="flex flex-wrap gap-1.5">
        {NETWORK_PERIODS.map(item => (
          <Link key={item.value} prefetch={false} href={`?periodo=${item.value}`}
            aria-current={period.value === item.value ? 'true' : undefined}
            className={`inline-flex min-h-10 items-center rounded-lg border px-3 text-sm font-medium ${period.value === item.value
              ? 'border-orange-400/40 bg-orange-400/10 text-orange-200'
              : 'border-transparent text-slate-300 hover:bg-white/5'}`}>
            {item.label}
          </Link>
        ))}
        <span className="self-center px-2 text-xs text-slate-400">Horário de Brasília · Sem lojas de teste</span>
      </nav>

      {!result.success ? (
        <div role="alert" className="rounded-xl border border-red-400/30 bg-red-400/5 p-5 text-sm text-red-200">
          Não foi possível carregar os pedidos da rede. Nenhum total foi estimado.{' '}
          <a href={`?periodo=${period.value}`} className="font-semibold underline">Tentar novamente</a>
        </div>
      ) : (
        <>
          <section aria-label="Indicadores do período" className="grid gap-3 sm:grid-cols-3">
            <Metric title="Pedidos confirmados" value={result.overview.confirmed} note="Entraram na operação; não inclui Pix aguardando" icon={ClipboardCheck} primary />
            <Metric title="Lojas com pedidos" value={result.overview.storesWithOrders} note={`De ${number.format(result.overview.totalStores)} lojas cadastradas`} icon={Store} />
            <Metric title="Pedidos cancelados" value={result.overview.cancelled} note="Não somam aos pedidos confirmados" icon={XCircle} />
          </section>

          <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(18rem,22rem)]">
            <OrderChart days={result.overview.days} historical={period.value === 'todos'} />
            <aside className={`${surface} p-5`} aria-labelledby="priority-title">
              <h2 id="priority-title" className="mb-2 flex items-center gap-2 text-lg font-semibold text-white">
                <CircleAlert className="size-4 text-orange-400" aria-hidden="true" /> Precisa de atenção
              </h2>
              <p className="mb-3 text-xs text-slate-400">Situação atual, independente do período acima.</p>
              <PriorityLink href={`?periodo=${period.value}&lojas=testes-sem-pedido#lojas`} title="Testes sem primeiro pedido" subtitle="Veja quem precisa de ajuda para começar" count={result.overview.trialsWithoutOrders} icon={Building2} />
              <PriorityLink href="/admin/assinaturas" title="Assinaturas a vencer" subtitle="Assinaturas com valor e vencimento nos próximos 7 dias" count={result.overview.renewalsSoon} icon={CalendarDays} />
              <PriorityLink href="/admin/monitoramento" title="Monitoramento de cobrança" subtitle="Confira o histórico das rotinas e eventuais falhas" icon={Activity} />
            </aside>
          </div>

          <NetworkStores key={`${period.value}:${params.lojas ?? ''}`} stores={result.overview.stores}
            startWithoutOrders={params.lojas === 'testes-sem-pedido' ? 'testes' : params.lojas === 'sem-pedidos' ? 'todas' : undefined} />
        </>
      )}
    </div>
  );
}

function Metric({ title, value, note, icon: Icon, primary = false }: {
  title: string; value: number; note: string; icon: typeof Store; primary?: boolean;
}) {
  return (
    <article className={`${surface} p-5 ${primary ? 'border-t-orange-400/80 bg-gradient-to-br from-orange-500/10 to-transparent' : ''}`}>
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-medium text-slate-200">{title}</h2>
        <Icon className={`size-4 ${primary ? 'text-orange-400' : 'text-slate-400'}`} aria-hidden="true" />
      </div>
      <p className="my-2 text-4xl font-semibold tabular-nums tracking-tight text-white">{number.format(value)}</p>
      <p className="text-xs text-slate-400">{note}</p>
    </article>
  );
}

function OrderChart({ days, historical }: { days: NetworkDay[]; historical: boolean }) {
  const max = Math.max(1, ...days.map(day => day.count));
  return (
    <section className={`${surface} p-5`} aria-labelledby="chart-title">
      <h2 id="chart-title" className="text-lg font-semibold text-white">Pedidos por dia</h2>
      <p className="mt-1 text-xs text-slate-400">{historical ? 'O total é histórico; o gráfico mostra os últimos 30 dias.' : 'Pedidos confirmados pela data em que foram criados.'}</p>
      {!days.some(day => day.count > 0) ? (
        <p className="my-6 rounded-xl border border-dashed border-white/10 p-8 text-center text-sm text-slate-300">Nenhum pedido confirmado no intervalo do gráfico.</p>
      ) : (
        <>
          <div className="mt-5 flex h-36 items-end gap-1 border-b border-white/10 sm:gap-2" aria-hidden="true">
            {days.map(day => (
              <div key={day.date} className="flex h-full min-w-0 max-w-20 flex-1 items-end" title={`${shortDate(day.date)}: ${number.format(day.count)}`}>
                <div className={`w-full rounded-t-sm ${day.count ? 'bg-gradient-to-t from-orange-600/75 to-orange-300' : 'bg-white/10'}`}
                  style={{ height: day.count ? `${100 * day.count / max}%` : '2px' }} />
              </div>
            ))}
          </div>
          <div className="mt-2 flex justify-between text-xs tabular-nums text-slate-400" aria-hidden="true">
            <span>{shortDate(days[0].date)}</span>
            {days.length > 1 && <span>{shortDate(days[days.length - 1].date)}</span>}
          </div>
          <details className="mt-4 text-xs text-slate-300">
            <summary className="w-fit cursor-pointer font-medium">Ver números por dia</summary>
            <ul className="mt-2 grid grid-cols-2 gap-x-6 gap-y-1 sm:grid-cols-3">
              {days.map(day => <li key={day.date} className="flex gap-2 tabular-nums">
                <time dateTime={day.date}>{shortDate(day.date)}</time>
                <strong className="text-slate-100">{number.format(day.count)}</strong>
              </li>)}
            </ul>
          </details>
        </>
      )}
    </section>
  );
}

function PriorityLink({ href, title, subtitle, count, icon: Icon }: {
  href: string; title: string; subtitle: string; count?: number; icon: typeof Store;
}) {
  return (
    <Link href={href} prefetch={false} className="flex items-center gap-3 rounded-lg border-b border-white/5 px-2 py-3 hover:bg-white/5">
      <Icon className="size-4 shrink-0 text-slate-400" aria-hidden="true" />
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium text-white">{title}</span>
        <span className="block text-xs text-slate-400">{subtitle}</span>
      </span>
      {count !== undefined && <strong className={`tabular-nums ${count ? 'text-orange-300' : 'text-slate-400'}`}>{number.format(count)}</strong>}
      <ArrowUpRight className="size-4 shrink-0 text-slate-400" aria-hidden="true" />
    </Link>
  );
}
