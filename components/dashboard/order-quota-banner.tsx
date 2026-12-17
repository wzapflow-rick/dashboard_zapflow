'use client';

import { useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { startQuotaPixRenewal } from '@/app/actions/quota-pix-renewal';
import type { OrderQuotaNotice, OrderQuotaPlan } from '@/lib/order-quota';

const PLAN_LABEL = { parceria: 'Parceria · R$ 29,90 por ciclo', start: 'Start · R$ 79,90 por 30 dias', pro: 'Pro · R$ 149,90 por 30 dias' } as const;

export function OrderQuotaBanner({ notice, allowPix, hideOnSubscription = false }: { notice: OrderQuotaNotice; allowPix: boolean; hideOnSubscription?: boolean }) {
  const router = useRouter();
  const pathname = usePathname();
  const [plan, setPlan] = useState<OrderQuotaPlan>(notice.plan);
  const [pending, setPending] = useState(false);
  const [code, setCode] = useState('');
  const [message, setMessage] = useState('');
  const plans: OrderQuotaPlan[] = notice.plan === 'parceria' ? ['parceria', 'start', 'pro']
    : notice.plan === 'start' ? ['start', 'pro'] : ['pro'];

  async function createOrCheckPix() {
    setPending(true);
    setMessage('');
    try {
      const result = await startQuotaPixRenewal(notice.cycleId, plan);
      if (!result.ok) { setCode(''); setMessage(result.message); return; }
      if (result.status === 'paid') {
        setCode('');
        setMessage(result.message);
        router.refresh();
        return;
      }
      setCode(result.copyPaste);
      setMessage('Pix aguardando pagamento. Nada será cobrado automaticamente.');
    } catch {
      setMessage('Não foi possível consultar o Pix. Tente novamente para recuperar o mesmo pagamento.');
    } finally {
      setPending(false);
    }
  }

  if (hideOnSubscription && pathname === '/dashboard/subscription') return null;

  return <section aria-label="Ciclo de pedidos" className="mx-4 mt-4 space-y-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm">
    <p role="status">{notice.message}</p>
    {notice.canRenew && allowPix && <>
      <p>O próximo ciclo começa quando o atual terminar. A cobrança é única, por Pix.</p>
      <label className="block">Próximo plano
        <select className="ml-2 rounded border bg-background p-2" value={plan}
          disabled={pending || !!code} onChange={event => setPlan(event.target.value as OrderQuotaPlan)}>
          {plans.map(option => <option key={option} value={option}>{PLAN_LABEL[option]}</option>)}
        </select>
      </label>
      <button className="rounded border px-3 py-2 font-medium" type="button" disabled={pending}
        onClick={createOrCheckPix}>
        {pending ? 'Consultando…' : code ? 'Verificar pagamento' : 'Gerar Pix para o próximo ciclo'}
      </button>
      {code && <label className="block">Pix copia e cola
        <input className="mt-1 block w-full rounded border bg-background p-2" readOnly value={code}
          onFocus={event => event.currentTarget.select()} />
      </label>}
      {message && <p role="status">{message}</p>}
    </>}
  </section>;
}
