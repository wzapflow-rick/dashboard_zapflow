import { redirect } from 'next/navigation';
import ExpeditionMonitor from '@/components/expedition/expedition-monitor';
import KitchenMonitor from '@/components/expedition/kitchen-monitor';
import { getMe } from '@/lib/session-server';
import { getExpeditionCacheScope } from '@/lib/expedition-cache';

export default async function ExpeditionPage() {
  const user = await getMe();
  if (!user?.empresaId) redirect('/login');
  const scope = getExpeditionCacheScope(user);
  if (user.role === 'cozinheiro') return <KitchenMonitor key={scope} scope={scope} />;
  return <ExpeditionMonitor key={scope} cacheScope={scope} />;
}
