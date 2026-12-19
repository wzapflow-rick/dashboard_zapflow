'use client';

import { useState } from 'react';
import { getOrderInsumos, type OrderInsumoReport } from '@/app/actions/order-insumos';

const quantity = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 6 });
const statusLabel = {
  'sem-registro': 'Não há insumos registrados neste pedido.',
  reservado: 'Reservados para este pedido',
  baixado: 'Baixados ao concluir o pedido',
  liberado: 'Reserva liberada',
};

export function OrderInsumos({ orderId }: { orderId: number }) {
  const [report, setReport] = useState<OrderInsumoReport>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  async function load() {
    if (busy) return;
    setBusy(true);
    setError(false);
    try { setReport(await getOrderInsumos(orderId)); }
    catch { setError(true); }
    finally { setBusy(false); }
  }

  return <section className="rounded-xl bg-slate-50 p-4 dark:bg-zinc-800" aria-label="Insumos do pedido">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Insumos do pedido</h3>
      {!report && <button type="button" onClick={() => void load()} disabled={busy}
        className="min-h-9 rounded-lg border border-slate-200 bg-white px-3 text-sm font-medium text-slate-800 disabled:opacity-60 dark:border-zinc-600 dark:bg-zinc-900 dark:text-white">
        {busy ? 'Buscando…' : error ? 'Tentar novamente' : 'Ver quantidades'}
      </button>}
    </div>
    {error && <p className="mt-2 text-sm text-red-700 dark:text-red-300" role="alert">Não foi possível consultar os insumos agora.</p>}
    {report && <div aria-live="polite">
      <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">{statusLabel[report.status]}</p>
      {report.items.length > 0 && <ul className="mt-2 divide-y divide-slate-200 dark:divide-zinc-700">
        {report.items.map(item => <li key={item.id} className="flex justify-between gap-3 py-2 text-sm text-slate-800 dark:text-slate-100">
          <span className="min-w-0 break-words">{item.nome}</span>
          <strong className="shrink-0">{quantity.format(item.quantidade)}{item.unidade ? ' ' + (item.unidade === 'L' ? 'L' : item.unidade.toLowerCase()) : ''}</strong>
        </li>)}
      </ul>}
    </div>}
  </section>;
}
