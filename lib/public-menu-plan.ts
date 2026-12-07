import { getAssinaturaByEmpresaId } from '@/lib/assinaturas';
import { isPaidPlan, normalizePlanName } from '@/lib/constants';

// Compartilhado entre a página do cardápio e as ações que aceitam um cupom.
export async function getActivePublicMenuPlan(
    empresa: { id: number; planos?: string | null; plano?: string | null },
): Promise<string | null> {
    const normalized = (plan: string | null | undefined) => normalizePlanName(plan?.trim().toLowerCase());
    try {
        const subscription = await getAssinaturaByEmpresaId(empresa.id);
        if (subscription?.status !== 'authorized') return null;
        const plan = normalized(subscription.plano);
        const renewsAt = subscription.data_proxima_cobranca ? new Date(subscription.data_proxima_cobranca) : null;
        return isPaidPlan(plan) && (!renewsAt || renewsAt > new Date()) ? plan : null;
    } catch (error) {
        console.error('[Menu] Erro ao verificar a assinatura:', error);
        const plan = normalized(empresa.planos || empresa.plano);
        return isPaidPlan(plan) ? plan : null;
    }
}
