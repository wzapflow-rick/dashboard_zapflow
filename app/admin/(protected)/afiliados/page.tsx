import { getAffiliateDashboard } from '@/app/actions/affiliates';
import AffiliatePanel from '@/components/admin/affiliate-panel';

export const dynamic = 'force-dynamic';

export default async function AfiliadosPage() {
  const data = await getAffiliateDashboard();
  return <AffiliatePanel data={data} />;
}
