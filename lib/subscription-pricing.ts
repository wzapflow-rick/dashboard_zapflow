import { isTrialPlan, normalizePlanName, SUBSCRIPTION_PLANS } from '@/lib/constants';

interface SubscriptionPriceContext {
  plano?: string | null;
  valor?: number | string | null;
  mp_subscription_id?: string | null;
  cartao_bandeira?: string | null;
  cartao_ultimos_digitos?: string | null;
}

export function isPartnershipTrial(subscription: SubscriptionPriceContext | null | undefined): boolean {
  if (!subscription) return false;
  if (subscription.mp_subscription_id?.startsWith('trial_')) return true;
  // Registros antigos também marcavam o teste no plano ou nos campos do cartão.
  // Um Pix já pago pode ter herdado a marca TRIA; não é mais um teste.
  return Number(subscription.valor ?? 0) === 0 &&
    (isTrialPlan(subscription.plano) ||
      subscription.cartao_bandeira === 'TRIA' || subscription.cartao_ultimos_digitos === 'TRIA');
}

export function hasRecurringPreapproval(subscription: SubscriptionPriceContext | null | undefined): boolean {
  const id = subscription?.mp_subscription_id?.trim();
  // O Pix mensal grava o ID numérico do pagamento na mesma coluna da recorrência.
  return !!id && !id.startsWith('trial_') && !id.startsWith('pix_') && !/^\d+$/.test(id) && !isPartnershipTrial(subscription);
}

export function canUpdateSubscriptionCard(
  subscription: (SubscriptionPriceContext & { status?: string | null }) | null | undefined,
): boolean {
  return (subscription?.status === 'authorized' || subscription?.status === 'active')
    && hasRecurringPreapproval(subscription);
}

export function resolveSubscriptionPrice(planId: string, subscription?: SubscriptionPriceContext | null): number | null {
  const target = normalizePlanName(planId);
  if (target !== 'start' && target !== 'pro' && target !== 'elite') return null;
  if (target === 'start' && isPartnershipTrial(subscription)) return SUBSCRIPTION_PLANS.START.promoPrice;
  const savedValue = Number(subscription?.valor);
  if (target === normalizePlanName(subscription?.plano) && Number.isFinite(savedValue) && savedValue > 0) {
    return savedValue;
  }
  return SUBSCRIPTION_PLANS[target.toUpperCase() as 'START' | 'PRO' | 'ELITE'].price;
}
