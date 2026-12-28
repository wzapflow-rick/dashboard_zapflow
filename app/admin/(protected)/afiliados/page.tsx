import { redirect } from 'next/navigation';
import { readAdminSession } from '@/lib/admin-session';
import { getAffiliateDashboard } from '@/app/actions/affiliates';
import AffiliatePanel from '@/components/admin/affiliate-panel';

export const dynamic = 'force-dynamic';

export default async function AfiliadosPage() {
  if (!(await readAdminSession())) redirect('/admin');
  const data = await getAffiliateDashboard();
  return <AffiliatePanel data={data} />;
}
