import { redirect } from 'next/navigation';
import { getMe } from '@/lib/session-server';
import { getOrderQuotaNotice } from '@/lib/order-quota';
import { OrderQuotaBanner } from '@/components/dashboard/order-quota-banner';
import LegacySubscriptionPage from './legacy-subscription';

export default async function SubscriptionPage() {
  const user = await getMe();
  if (!user?.empresaId) redirect('/login');
  const notice = await getOrderQuotaNotice(user.empresaId, true);
  if (!notice) return <LegacySubscriptionPage />;
  const allowPix = user.source === 'empresa' && user.role === 'admin' && user.empresaId === user.userId
    && process.env.ZAPFLASH_QUOTA_PIX_ENABLED === 'true';
  return <main className="space-y-4 p-4">
    <h1 className="text-2xl font-semibold">Meu plano</h1>
    <OrderQuotaBanner key={notice.cycleId} notice={notice} allowPix={allowPix} />
  </main>;
}
