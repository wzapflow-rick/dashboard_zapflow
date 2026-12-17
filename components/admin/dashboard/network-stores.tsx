'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ArrowUpRight, Search } from 'lucide-react';
import type { NetworkStore } from '@/lib/admin-network-orders';

const number = new Intl.NumberFormat('pt-BR');
const date = new Intl.DateTimeFormat('pt-BR', { timeZone: 'UTC' });
const pageSize = 12;
const normalize = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

function planLabel(plan: string | null) {
  if (!plan) return 'Sem plano';
  return ({ parceria: 'Parceria', start: 'Start', pro: 'Pro', elite: 'Elite' } as Record<string, string>)[plan.toLowerCase()] ?? plan;
}

export function NetworkStores({ stores, startWithoutOrders }: {
  stores: NetworkStore[];
  startWithoutOrders?: 'testes' | 'todas';
}) {
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState(startWithoutOrders ?? 'qualquer');
  const [page, setPage] = useState(1);
  const term = normalize(q);
  const matched = stores.filter(store =>
    (filter === 'qualquer' || (!store.lastDay && (filter !== 'testes' || store.activeTrial))) &&
    (normalize(store.name).includes(term) || (term.startsWith('#') && `#${store.id}` === term)),
  );
  const totalPages = Math.max(1, Math.ceil(matched.length / pageSize));
  const currentPage = Math.min(page, totalPages);

  return (
    <section id="lojas" className="scroll-mt-24 rounded-2xl border border-white/10 bg-[#111113]" aria-labelledby="stores-title">
      <div className="flex flex-wrap items-end justify-between gap-4 p-5">
        <div>
          <h2 id="stores-title" className="text-lg font-semibold text-white">Atividade por loja</h2>
          <p className="mt-1 text-xs text-slate-400">Pedidos no período selecionado; último pedido em todo o histórico.</p>
        </div>
        <div className="flex w-full flex-wrap gap-2 sm:w-auto">
          <label className="relative min-w-44 flex-1">
            <span className="sr-only">Buscar loja</span>
            <Search className="pointer-events-none absolute left-3 top-3 size-4 text-slate-400" aria-hidden="true" />
            <input type="search" value={q} onChange={event => { setQ(event.target.value); setPage(1); }}
              placeholder="Nome ou #ID" className="h-10 w-full rounded-lg border border-white/10 bg-[#09090b] pl-9 pr-3 text-sm text-white placeholder:text-slate-400" />
          </label>
          <label className="min-w-44 flex-1">
            <span className="sr-only">Filtrar atividade</span>
            <select value={filter} onChange={event => {
              const value = event.target.value;
              if (value === 'qualquer' || value === 'todas' || value === 'testes') setFilter(value);
              setPage(1);
            }} className="h-10 w-full rounded-lg border border-white/10 bg-[#09090b] px-3 text-sm text-white">
              <option value="qualquer">Todas as lojas</option>
              <option value="todas">Sem primeiro pedido</option>
              <option value="testes">Em teste, sem primeiro pedido</option>
            </select>
          </label>
        </div>
      </div>
      {matched.length === 0 ? (
        <p className="border-t border-white/10 p-6 text-sm text-slate-300">Nenhuma loja corresponde a esse filtro.</p>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">Lojas ordenadas pela quantidade de pedidos confirmados no período</caption>
              <thead className="border-y border-white/10 bg-black/15 text-xs text-slate-300">
                <tr><th scope="col" className="px-5 py-3">Loja</th><th scope="col" className="hidden px-3 py-3 sm:table-cell">Plano</th>
                  <th scope="col" className="px-3 py-3 text-right">Pedidos</th><th scope="col" className="hidden px-5 py-3 sm:table-cell">Último pedido</th></tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {matched.slice((currentPage - 1) * pageSize, currentPage * pageSize).map(store => (
                  <tr key={store.id} className="hover:bg-white/[0.025]">
                    <th scope="row" className="px-5 py-3 font-medium">
                      <Link href={`/admin/empresas?loja=${store.id}`} className="inline-flex items-center gap-1.5 text-white hover:text-orange-300 hover:underline">
                        {store.name}<ArrowUpRight className="size-3 shrink-0 text-orange-300" aria-hidden="true" />
                      </Link>
                      <span className="mt-0.5 block text-xs font-normal text-slate-400 sm:hidden">
                        {planLabel(store.plan)}
                        {store.activeTrial ? ' · Em teste' : ''}
                        {' · '}{store.lastDay ? `Último: ${date.format(new Date(store.lastDay))}` : 'Sem primeiro pedido'}
                      </span>
                    </th>
                    <td className="hidden px-3 py-3 whitespace-nowrap text-slate-300 sm:table-cell">
                      {planLabel(store.plan)}{store.activeTrial && <span className="ml-2 text-xs text-orange-300">Em teste</span>}
                    </td>
                    <td className="px-3 py-3 text-right font-semibold tabular-nums text-white">{number.format(store.confirmed)}</td>
                    <td className="hidden px-5 py-3 whitespace-nowrap tabular-nums text-slate-300 sm:table-cell">
                      {store.lastDay ? <time dateTime={store.lastDay}>{date.format(new Date(store.lastDay))}</time> : 'Ainda não recebeu'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 px-5 py-3 text-xs text-slate-300">
            <span aria-live="polite">{number.format(matched.length)} {matched.length === 1 ? 'loja' : 'lojas'}</span>
            {totalPages > 1 && <div className="flex items-center gap-2">
              <button type="button" onClick={() => setPage(currentPage - 1)} disabled={currentPage === 1} className="rounded border border-white/10 px-3 py-2 disabled:opacity-40">Anterior</button>
              <span>{currentPage} / {totalPages}</span>
              <button type="button" onClick={() => setPage(currentPage + 1)} disabled={currentPage === totalPages} className="rounded border border-white/10 px-3 py-2 disabled:opacity-40">Próxima</button>
            </div>}
          </footer>
        </>
      )}
    </section>
  );
}
