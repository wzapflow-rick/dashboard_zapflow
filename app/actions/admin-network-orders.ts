'use server';

import { redirect } from 'next/navigation';
import { readAdminSession } from '@/lib/admin-session';
import db from '@/lib/db';
import { networkOverviewSql, networkPeriod, type NetworkOverview } from '@/lib/admin-network-orders';

export async function getAdminNetworkOverview(period: unknown) {
  if (!(await readAdminSession())) redirect('/admin');
  try {
    const { rows: [overview] } = await db.query<NetworkOverview>(networkOverviewSql, [
      networkPeriod(period).days, new Date().toISOString(),
    ]);
    return { success: true as const, overview };
  } catch (error) {
    console.error('[Admin] Não foi possível carregar a atividade da rede', error);
    return { success: false as const };
  }
}
