import { redirect } from 'next/navigation';
import DashboardClientLayout from '@/components/dashboard/dashboard-client-layout';
import { BlockScreen } from '@/components/dashboard/block-screen';
import { getMe } from '@/lib/session-server';
import { getBillingStatus } from '@/app/actions/billing';
import { EMPRESAS_TABLE } from '@/lib/tables';
import { pg } from '@/lib/postgres';
import { getOrderQuotaNotice } from '@/lib/order-quota';
import { OrderQuotaBanner } from '@/components/dashboard/order-quota-banner';
import { getPlanAccess, isTestCompanyRecord } from '@/lib/plan-access';

// Sempre renderiza dinamicamente: precisamos checar o bloqueio e o plano no banco
// a cada requisicao, inclusive para quem ja esta logado.
export const dynamic = 'force-dynamic';

export default async function DashboardSegmentLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await getMe();
  if (!user) redirect('/login');
  // A sessão não carrega plano; usamos os dados atuais da empresa no banco.
  let planAccess = getPlanAccess('iniciante');

  // Checagem FRESCA no banco: o bloqueio e os recursos do plano refletem
  // imediatamente o estado atual da empresa, sem depender de um JWT antigo.
  if (user?.empresaId) {
    const [billing, company] = await Promise.all([
      getBillingStatus(user.empresaId),
      pg.findById(EMPRESAS_TABLE, user.empresaId) as Promise<Record<string, unknown> | null>,
    ]);

    if (billing?.bloqueado) {
      return <BlockScreen empresaId={user.empresaId} nome={user.nome} />;
    }

    const companyPlan =
      typeof company?.planos === 'string' ? company.planos : null;
    const activePlan =
      billing?.assinatura_status === 'authorized'
        ? billing.plano_assinatura
        : billing?.plano || companyPlan || 'iniciante';

    planAccess = getPlanAccess(activePlan, isTestCompanyRecord(company));
  }

  const quotaNotice = user.empresaId ? await getOrderQuotaNotice(Number(user.empresaId)).catch(() => null) : null;
  return <DashboardClientLayout planAccess={planAccess} initialUser={user}>
    {quotaNotice && <OrderQuotaBanner key={quotaNotice.cycleId} notice={quotaNotice} hideOnSubscription allowPix={user.source === 'empresa' && user.role === 'admin' && user.empresaId === user.userId && process.env.ZAPFLASH_QUOTA_PIX_ENABLED === 'true'} />}
    {children}
  </DashboardClientLayout>;
}
