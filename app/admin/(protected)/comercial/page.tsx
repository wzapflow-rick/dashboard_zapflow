import { redirect } from 'next/navigation';
import { readAdminSession } from '@/lib/admin-session';
import { Building2, CreditCard, TrendingUp, AlertCircle, Clock } from 'lucide-react';
import { getAdminStats } from '@/app/actions/admin';
import { getComercialStats } from '@/app/actions/comercial';
import { ComercialOverview } from '@/components/admin/dashboard/comercial-overview';

export const dynamic = 'force-dynamic';

export default async function AdminCommercialPage() {
  if (!(await readAdminSession())) redirect('/admin');
  const [adminResult, comercialResult] = await Promise.all([getAdminStats(), getComercialStats()]);
  const stats = adminResult.success ? adminResult.stats : undefined;

  return (
    <div className="flex flex-col gap-10">
      <div>
        <h1 className="text-2xl font-bold text-white">Comercial</h1>
        <p className="text-slate-400 mt-1">Funil, leads e assinaturas do ZapFlash</p>
      </div>

      {comercialResult.success ? (
        <ComercialOverview stats={comercialResult.stats} />
      ) : (
        <p role="alert" className="rounded-xl border border-red-500/40 bg-red-500/5 p-4 text-sm text-red-300">
          {comercialResult.error}{' '}<a href="/admin/comercial" className="font-semibold underline">Tentar novamente</a>
        </p>
      )}

      <section aria-labelledby="sistema-titulo" className="flex flex-col gap-6">
        <h2 id="sistema-titulo" className="text-lg font-semibold text-white">
          Empresas e assinaturas
        </h2>
        {!stats ? (
          <p role="alert" className="rounded-xl border border-red-500/40 bg-red-500/5 p-4 text-sm text-red-300">
            Não foi possível carregar os números de empresas e assinaturas. Nenhum total foi estimado.{' '}
            <a href="/admin/comercial" className="font-semibold underline">Tentar novamente</a>
          </p>
        ) : (
          <>
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-4">
              <StatCard title="Total de Empresas" value={stats.totalEmpresas} icon={Building2} color="blue" />
              <StatCard title="Assinaturas vigentes com valor" value={stats.assinaturasAtivas} icon={CreditCard} color="green" />
              <StatCard title="Em teste" value={stats.trialsAtivos} icon={Clock} color="blue" />
              <StatCard title="Novas (7 dias)" value={stats.empresasRecentes} icon={TrendingUp} color="orange" />
              <StatCard title="Assinaturas a vencer (7 dias)" value={stats.vencendoEm7Dias} icon={AlertCircle} color="red" />
            </div>
            <p className="text-xs text-slate-400">Sem lojas de teste. Assinaturas com valor são autorizações vigentes, não confirmação de pagamento.</p>
            <div className="bg-[#111113] border border-[#27272a] rounded-xl p-6">
              <h3 className="text-base font-semibold text-white mb-4">Assinaturas e testes por plano</h3>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                {(['parceria', 'start', 'pro', 'elite'] as const).map((plano, i) => (
                  <PlanCard key={plano} plano={plano} total={stats.assinaturasPorPlano[plano] ?? 0}
                    trials={stats.trialsPorPlano[plano] ?? 0} color={(['green', 'blue', 'orange', 'purple'] as const)[i]} />
                ))}
              </div>
            </div>
          </>
        )}
      </section>
    </div>
  );
}

function StatCard({
  title,
  value,
  icon: Icon,
  color,
}: {
  title: string;
  value: number;
  icon: React.ComponentType<{ className?: string }>;
  color: 'blue' | 'green' | 'orange' | 'red';
}) {
  const colorClasses = {
    blue: 'bg-blue-500/10 text-blue-400',
    green: 'bg-green-500/10 text-green-400',
    orange: 'bg-orange-500/10 text-orange-400',
    red: 'bg-red-500/10 text-red-400',
  };

  return (
    <div className="bg-[#111113] border border-[#27272a] rounded-xl p-6">
      <div className="flex items-center justify-between">
        <div>
          <p className="text-slate-400 text-sm">{title}</p>
          <p className="text-3xl font-bold text-white mt-1">{value}</p>
        </div>
        <div className={`size-12 rounded-lg flex items-center justify-center ${colorClasses[color]}`}>
          <Icon className="size-6" />
        </div>
      </div>
    </div>
  );
}

function PlanCard({ plano, total, trials, color }: { plano: string; total: number; trials: number; color: string }) {
  const planNames: Record<string, string> = { parceria: 'Parceria', start: 'Start', pro: 'Pro', elite: 'Elite' };
  const colorClasses: Record<string, string> = {
    green: 'border-emerald-500/50 bg-emerald-500/5',
    blue: 'border-blue-500/50 bg-blue-500/5',
    orange: 'border-orange-500/50 bg-orange-500/5',
    purple: 'border-purple-500/50 bg-purple-500/5',
  };

  return (
    <div className={`border rounded-lg p-4 ${colorClasses[color]}`}>
      <p className="text-slate-400 text-sm">Plano {planNames[plano] || plano}</p>
      <p className="text-2xl font-bold text-white mt-1">{total}</p><p className="text-xs text-slate-400">Com valor · {trials} em teste</p>
    </div>
  );
}
