'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { getKitchenOrders, moveKitchenOrder } from '@/app/actions/kitchen-orders';
import { KITCHEN_STATUSES, nextKitchenStatus, type KitchenOrder } from '@/lib/kitchen-orders';

const labels = { pendente: 'Novos pedidos', preparando: 'Em preparo', pronto: 'Prontos' };

export default function KitchenMonitor({ scope }: { scope: string }) {
  const router = useRouter();
  const [orders, setOrders] = useState<KitchenOrder[]>([]);
  const [state, setState] = useState<'loading' | 'live' | 'offline' | 'unavailable' | 'denied'>('loading');
  const [busy, setBusy] = useState<number | null>(null);
  const [message, setMessage] = useState('');
  const request = useRef(0);
  const moving = useRef(false);

  const refresh = useCallback(async () => {
    const version = ++request.current;
    if (!navigator.onLine) {
      setState('offline');
      return;
    }
    try {
      const next = await getKitchenOrders(scope);
      if (version !== request.current) return;
      if (next === null) {
        setOrders([]);
        setState('denied');
        router.refresh();
        return;
      }
      setOrders(next);
      setState('live');
    } catch {
      if (version === request.current) setState(navigator.onLine ? 'unavailable' : 'offline');
    }
  }, [router, scope]);

  useEffect(() => {
    void refresh();
    const interval = setInterval(() => { if (!document.hidden && !moving.current) void refresh(); }, 10000);
    const onVisibility = () => { if (!document.hidden) void refresh(); };
    window.addEventListener('online', refresh);
    window.addEventListener('offline', refresh);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      request.current++;
      clearInterval(interval);
      window.removeEventListener('online', refresh);
      window.removeEventListener('offline', refresh);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [refresh]);

  async function move(order: KitchenOrder) {
    const next = nextKitchenStatus(order.status);
    if (!next || state !== 'live' || !navigator.onLine || moving.current) return;
    moving.current = true;
    setBusy(order.id);
    setMessage('');
    try {
      const result = await moveKitchenOrder(scope, order.id, next);
      if (!result.ok && 'denied' in result) {
        setOrders([]);
        setState('denied');
        router.refresh();
      } else {
        setMessage(result.ok ? 'Preparo atualizado.' : result.message);
        await refresh();
      }
    } catch {
      setMessage('Não foi possível atualizar o preparo.');
      await refresh();
    } finally {
      moving.current = false;
      setBusy(null);
    }
  }

  return (
    <main className="space-y-5 p-4 sm:p-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div><h1 className="text-2xl font-bold">Cozinha</h1><p>Fila de preparo</p></div>
        <button type="button" className="rounded-lg border px-4 py-2" onClick={() => void refresh()}>Atualizar</button>
      </header>
      <div aria-live="polite">
        {state === 'loading' && <p>Carregando pedidos…</p>}
        {state === 'offline' && <p>Sem conexão. O quadro não aceita alterações até voltar online.</p>}
        {state === 'unavailable' && <p>Não foi possível atualizar a fila. Tente novamente.</p>}
        {state === 'denied' && <p>O acesso à cozinha mudou. Atualize o painel.</p>}
        {message && <p>{message}</p>}
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        {KITCHEN_STATUSES.map(status => (
          <section key={status} aria-label={labels[status]} className="space-y-3 rounded-xl border p-3">
            <h2 className="text-lg font-bold">{labels[status]}</h2>
            {orders.filter(order => order.status === status).map(order => (
              <article key={order.id} className="space-y-3 rounded-lg border p-3">
                <h3 className="text-base font-bold">Pedido #{order.id}</h3>
                <ul className="list-inside list-disc">
                  {order.items.map((item, index) => (
                    <li key={index}>
                      {item.quantity}× {item.name}
                      {item.options.length > 0 && <p>{item.options.join(', ')}</p>}
                      {item.notes.length > 0 && <p className="font-semibold">{item.notes.join('; ')}</p>}
                    </li>
                  ))}
                </ul>
                {order.notes.length > 0 && <p className="font-semibold">{order.notes.join('; ')}</p>}
                {order.hasNotesToConfirm && (
                  <p role="note" className="rounded-md border border-amber-600 p-2 font-semibold">
                    Há observações que precisam ser confirmadas com o atendimento antes de preparar.
                  </p>
                )}
                {nextKitchenStatus(status) && (
                  <button type="button" disabled={state !== 'live' || busy !== null}
                    className="rounded-lg bg-primary px-4 py-2 text-white disabled:opacity-50"
                    aria-label={(status === 'pendente' ? 'Começar preparo' : 'Finalizar preparo') + ' do pedido ' + order.id}
                    onClick={() => void move(order)}>
                    {status === 'pendente' ? 'Começar preparo' : 'Finalizar preparo'}
                  </button>
                )}
              </article>
            ))}
            {state === 'live' && !orders.some(order => order.status === status) && <p>Sem pedidos.</p>}
          </section>
        ))}
      </div>
    </main>
  );
}
