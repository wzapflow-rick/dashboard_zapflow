'use server';

import { pg } from '@/lib/postgres';
import { getQuotaMembership } from '@/lib/order-quota-enrollment';
import { getPlatformMpAccessToken } from '@/lib/mercadopago-token';
import { unblockCompany } from '@/lib/billing-admin';
import { canUpdateSubscriptionCard, hasRecurringPreapproval, isPartnershipTrial, resolveSubscriptionPrice } from '@/lib/subscription-pricing';
import { 
  SUBSCRIPTION_PLANS,
  isTrialPlan,
  type SubscriptionPlanId 
} from '@/lib/constants';
import {
  getAssinaturaByEmpresaId,
  createAssinatura,
  updateAssinaturaByEmpresaId,
} from '@/lib/assinaturas';

import { getVerifiedSubscriptionCard } from '@/lib/subscription-card-metadata';

const MP_ACCESS_TOKEN = getPlatformMpAccessToken();
const MP_PUBLIC_KEY = process.env.MP_PUBLIC_KEY || '';

// ============================================================
// TIPOS
// ============================================================

export interface Subscription {
  id: number;
  empresa_id: number;
  mp_subscription_id: string | null;
  mp_preapproval_plan_id: string | null;
  plano: SubscriptionPlanId;
  status: 'authorized' | 'pending' | 'paused' | 'cancelled';
  valor: number;
  data_inicio: string | null;
  data_proxima_cobranca: string | null;
  cartao_ultimos_digitos: string | null;
  cartao_bandeira: string | null;
}

export interface Invoice {
  id: number;
  assinatura_id: number;
  empresa_id: number;
  mp_payment_id: string | null;
  valor: number;
  status: 'approved' | 'pending' | 'rejected';
  data_vencimento: string;
  data_pagamento: string | null;
}

// ============================================================
// FUNCOES AUXILIARES
// ============================================================

async function getCurrentUser() {
  const { getMe } = await import('./auth');
  const me = await getMe();
  if (!me || !me.empresaId) {
    throw new Error('Nao autorizado');
  }
  return me;
}

// ============================================================
// BUSCAR ASSINATURA ATUAL
// ============================================================

export async function getSubscription(): Promise<Subscription | null> {
  const me = await getCurrentUser();

  try {
    console.log('[Subscription] Buscando assinatura PostgreSQL para empresa_id:', me.empresaId);
    
    const subscription = await getAssinaturaByEmpresaId(me.empresaId);

    if (!subscription) {
      console.log('[Subscription] Nenhuma assinatura encontrada');
      return null;
    }

    console.log('[Subscription] Assinatura encontrada:', subscription.plano, subscription.status);

    return {
      id: subscription.id,
      empresa_id: subscription.empresa_id,
      mp_subscription_id: subscription.mp_subscription_id || null,
      mp_preapproval_plan_id: subscription.mp_preapproval_plan_id || null,
      plano: (subscription.plano || 'start') as SubscriptionPlanId,
      status: (subscription.status || 'pending') as Subscription['status'],
      valor: Number(subscription.valor || 0),
      data_inicio: subscription.data_inicio || null,
      data_proxima_cobranca: subscription.data_proxima_cobranca || null,
      cartao_ultimos_digitos: subscription.cartao_ultimos_digitos || null,
      cartao_bandeira: subscription.cartao_bandeira || null,
    };
  } catch (error) {
    console.error('[Subscription] Erro ao buscar assinatura');
    return null;
  }
}

// ============================================================
// BUSCAR FATURAS
// ============================================================

export async function getInvoices(): Promise<Invoice[]> {
  return [];
}

// ============================================================
// CRIAR ASSINATURA NO MERCADO PAGO
// ============================================================

export async function createSubscription(planId: SubscriptionPlanId, cardToken?: string): Promise<{
  success: boolean;
  subscriptionId?: string;
  initPoint?: string;
  qrCode?: string;
  qrCodeBase64?: string;
  error?: string;
}> {
  const me = await getCurrentUser();
  const plan = SUBSCRIPTION_PLANS[planId.toUpperCase() as keyof typeof SUBSCRIPTION_PLANS];

  if (!plan) {
    return { success: false, error: 'Plano invalido' };
  }

  try {
    if (await getQuotaMembership(me.empresaId)) return { success: false, error: 'Gerencie o ciclo no painel de pedidos.' };
    // Busca dados da empresa
    const empresa = await pg.findById('empresas', me.empresaId) as any;
    
    // Buscar valor personalizado da assinatura existente
    const assinaturaExistente = await getAssinaturaByEmpresaId(me.empresaId, { failOnError: true });
    if (!assinaturaExistente && isTrialPlan(empresa?.planos)) {
      return { success: false, error: 'Não foi possível confirmar a promoção desta conta.' };
    }
    
    const valorCobranca = resolveSubscriptionPrice(planId, assinaturaExistente);
    if (valorCobranca === null) return { success: false, error: 'Plano inválido para cobrança' };
    
    const baseUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://cardapio.wzapflow.com.br';
    
    // Cria a assinatura no Mercado Pago
    const preapprovalPayload: Record<string, any> = {
      reason: `Assinatura ZapFlash - Plano ${plan.name}`,
      auto_recurring: {
        frequency: 1,
        frequency_type: 'months',
        transaction_amount: valorCobranca,
        currency_id: 'BRL',
      },
      payer_email: empresa?.email || `empresa${me.empresaId}@zapflow.com.br`,
      back_url: `${baseUrl}/dashboard/subscription`,
      external_reference: `empresa_${me.empresaId}_${planId}`,
      notification_url: `${baseUrl}/api/webhooks/mercadopago`,
    };

    if (cardToken) {
      preapprovalPayload.card_token_id = cardToken;
    }

    const mpResponse = await fetch('https://api.mercadopago.com/preapproval', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${MP_ACCESS_TOKEN}`,
      },
      body: JSON.stringify(preapprovalPayload),
    });

    const mpData = await mpResponse.json();

    if (!mpResponse.ok) {
      console.error('[Subscription] Erro MP:', mpResponse.status);
      return { 
        success: false, 
        error: mpData.message || 'Erro ao criar assinatura no Mercado Pago' 
      };
    }

    const convertingTrial = isPartnershipTrial(assinaturaExistente);
    if (convertingTrial && mpData.status !== 'authorized') {
      // Abrir o checkout não encerra o teste. A conversão só é gravada
      // quando o Mercado Pago autorizar a assinatura.
      return {
        success: true,
        subscriptionId: mpData.id,
        initPoint: mpData.init_point,
      };
    }

    // Salva a assinatura no PostgreSQL
    const subscriptionData = {
      empresa_id: me.empresaId,
      mp_subscription_id: mpData.id,
      mp_preapproval_plan_id: mpData.preapproval_plan_id || null,
      plano: planId,
      status: mpData.status || 'pending',
      valor: valorCobranca,
      data_inicio: mpData.date_created || new Date().toISOString(),
      data_proxima_cobranca: mpData.next_payment_date || null,
      cartao_ultimos_digitos: mpData.payment_method_id ? mpData.last_four_digits : null,
      cartao_bandeira: mpData.payment_method_id || null,
    };

    if (assinaturaExistente) {
      await updateAssinaturaByEmpresaId(me.empresaId, subscriptionData);
    } else {
      await createAssinatura(subscriptionData);
    }
    
    if (convertingTrial) {
      const released = await unblockCompany(me.empresaId, planId);
      if (!released.success) throw new Error('O pagamento foi autorizado, mas não foi possível liberar o acesso.');
    } else {
      await pg.update('empresas', me.empresaId, { planos: planId });
    }

    return {
      success: true,
      subscriptionId: mpData.id,
      initPoint: mpData.init_point,
    };
  } catch (error: any) {
    console.error('[Subscription] Erro ao criar assinatura');
    return { success: false, error: error.message || 'Erro interno' };
  }
}

// ============================================================
// TROCAR PLANO
// ============================================================

export async function changePlan(newPlanId: SubscriptionPlanId): Promise<{
  success: boolean;
  initPoint?: string;
  error?: string;
}> {
  const me = await getCurrentUser();
  const plan = SUBSCRIPTION_PLANS[newPlanId.toUpperCase() as keyof typeof SUBSCRIPTION_PLANS];

  if (!plan) {
    return { success: false, error: 'Plano invalido' };
  }

  try {
    if (await getQuotaMembership(me.empresaId)) return { success: false, error: 'Gerencie o ciclo no painel de pedidos.' };
    const subscription = await getAssinaturaByEmpresaId(me.empresaId, { failOnError: true });
    
    if (!hasRecurringPreapproval(subscription)) {
      return createSubscription(newPlanId);
    }

    const valorCobranca = resolveSubscriptionPrice(newPlanId, subscription);
    if (valorCobranca === null) return { success: false, error: 'Plano inválido para cobrança' };

    const mpResponse = await fetch(`https://api.mercadopago.com/preapproval/${subscription?.mp_subscription_id}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${MP_ACCESS_TOKEN}`,
      },
      body: JSON.stringify({
        auto_recurring: {
          transaction_amount: valorCobranca,
        },
        reason: `Assinatura ZapFlash - Plano ${plan.name}`,
      }),
    });

    if (!mpResponse.ok) {
      console.error('[Subscription] Erro ao alterar plano:', mpResponse.status);
      return { success: false, error: 'Erro ao alterar plano no Mercado Pago' };
    }

    await updateAssinaturaByEmpresaId(me.empresaId, {
      plano: newPlanId,
      valor: valorCobranca,
    });
    
    await pg.update('empresas', me.empresaId, {
      planos: newPlanId,
    });

    return { success: true };
  } catch (error: any) {
    console.error('[Subscription] Erro ao trocar plano');
    return { success: false, error: error.message || 'Erro interno' };
  }
}

// ============================================================
// CANCELAR ASSINATURA
// ============================================================

export async function cancelSubscription(): Promise<{
  success: boolean;
  error?: string;
}> {
  const me = await getCurrentUser();

  try {
    if (await getQuotaMembership(me.empresaId)) return { success: false, error: 'Gerencie o ciclo no painel de pedidos.' };
    const subscription = await getSubscription();
    
    if (!subscription || !subscription.mp_subscription_id) {
      return { success: false, error: 'Nenhuma assinatura ativa encontrada' };
    }

    const mpResponse = await fetch(`https://api.mercadopago.com/preapproval/${subscription.mp_subscription_id}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${MP_ACCESS_TOKEN}`,
      },
      body: JSON.stringify({
        status: 'cancelled',
      }),
    });

    if (!mpResponse.ok) {
      console.error('[Subscription] Erro ao cancelar:', mpResponse.status);
      return { success: false, error: 'Erro ao cancelar assinatura' };
    }

    await updateAssinaturaByEmpresaId(me.empresaId, {
      status: 'cancelled',
    });
    
    await pg.update('empresas', me.empresaId, {
      planos: 'iniciante',
    });

    return { success: true };
  } catch (error: any) {
    console.error('[Subscription] Erro ao cancelar');
    return { success: false, error: error.message || 'Erro interno' };
  }
}

// ============================================================
// ATUALIZAR CARTAO
// ============================================================

export async function updatePaymentCard(cardToken: string): Promise<{
  success: boolean;
  error?: string;
  warning?: string;
}> {
  try {
    if (await getQuotaMembership(me.empresaId)) return { success: false, error: 'Gerencie o ciclo no painel de pedidos.' };
    const me = await getCurrentUser();
    if (me.role !== 'admin') return { success: false, error: 'Só um administrador pode alterar o cartão.' };
    if (typeof cardToken !== 'string' || !/^[a-zA-Z0-9_-]{24,128}$/.test(cardToken)) {
      return { success: false, error: 'Não foi possível validar o cartão. Confira os dados e tente novamente.' };
    }

    const subscription = await getAssinaturaByEmpresaId(me.empresaId, { failOnError: true });
    if (!subscription?.mp_subscription_id || !canUpdateSubscriptionCard(subscription)) {
      return { success: false, error: 'Não há uma assinatura recorrente ativa para alterar o cartão.' };
    }
    const preapprovalId = subscription.mp_subscription_id.trim();
    const mpResponse = await fetch(`https://api.mercadopago.com/preapproval/${encodeURIComponent(preapprovalId)}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${MP_ACCESS_TOKEN}`,
      },
      body: JSON.stringify({ card_token_id: cardToken }),
    });

    if (!mpResponse.ok) {
      console.error('[Subscription] Erro ao atualizar cartão:', mpResponse.status);
      return { success: false, error: 'O Mercado Pago não aceitou a atualização. Confira os dados ou tente outro cartão.' };
    }

    const body = await mpResponse.json().catch(() => null);
    const card = body ? getVerifiedSubscriptionCard(body) : null;
    try {
      const saved = await pg.query(
        `UPDATE assinaturas
            SET cartao_ultimos_digitos = $1, cartao_bandeira = $2, updated_at = NOW()
          WHERE id = $3 AND empresa_id = $4 AND mp_subscription_id = $5
          RETURNING id`,
        [card?.lastFour ?? null, card?.brand ?? null, subscription.id, me.empresaId, subscription.mp_subscription_id],
      );
      if (saved.rows.length) return { success: true };
    } catch {
      console.warn('[Subscription] Cartão atualizado, mas painel não sincronizado');
    }
    return { success: true, warning: 'O Mercado Pago confirmou a troca, mas o painel ainda não atualizou os dados do cartão.' };
  } catch {
    console.error('[Subscription] Não foi possível confirmar a troca do cartão');
    return { success: false, error: 'Não foi possível confirmar a troca. Verifique sua assinatura antes de tentar novamente.' };
  }
}

// ============================================================
// GERAR PIX PARA PAGAMENTO
// ============================================================

export async function generatePixPayment(planId: SubscriptionPlanId): Promise<{
  success: boolean;
  qrCode?: string;
  qrCodeBase64?: string;
  copyPaste?: string;
  expirationDate?: string;
  valor?: number;
  error?: string;
}> {
  const me = await getCurrentUser();
  const plan = SUBSCRIPTION_PLANS[planId.toUpperCase() as keyof typeof SUBSCRIPTION_PLANS];

  if (!plan) {
    return { success: false, error: 'Plano invalido' };
  }

  try {
    if (await getQuotaMembership(me.empresaId)) return { success: false, error: 'Gerencie o ciclo no painel de pedidos.' };
    const empresa = await pg.findById('empresas', me.empresaId) as any;
    const baseUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://cardapio.wzapflow.com.br';

    // Buscar valor personalizado da assinatura
    const assinaturaExistente = await getAssinaturaByEmpresaId(me.empresaId, { failOnError: true });
    if (!assinaturaExistente && isTrialPlan(empresa?.planos)) {
      return { success: false, error: 'Não foi possível confirmar a promoção desta conta.' };
    }
    
    const valorCobranca = resolveSubscriptionPrice(planId, assinaturaExistente);
    if (valorCobranca === null) return { success: false, error: 'Plano inválido para cobrança' };

    const paymentPayload = {
      transaction_amount: valorCobranca,
      description: `Assinatura ZapFlash - Plano ${plan.name}`,
      payment_method_id: 'pix',
      payer: {
        email: empresa?.email || `empresa${me.empresaId}@zapflow.com.br`,
      },
      external_reference: `sub_${me.empresaId}_${planId}_${Date.now()}`,
      notification_url: `${baseUrl}/api/webhooks/mercadopago`,
    };

    const mpResponse = await fetch('https://api.mercadopago.com/v1/payments', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${MP_ACCESS_TOKEN}`,
        'X-Idempotency-Key': `pix_sub_${me.empresaId}_${Date.now()}`,
      },
      body: JSON.stringify(paymentPayload),
    });

    const mpData = await mpResponse.json();

    if (!mpResponse.ok) {
      console.error('[Subscription] Erro ao gerar PIX:', mpResponse.status);
      return { success: false, error: 'Erro ao gerar QR Code PIX' };
    }

    const txData = mpData.point_of_interaction?.transaction_data;

    return {
      success: true,
      qrCode: txData?.qr_code,
      qrCodeBase64: txData?.qr_code_base64,
      copyPaste: txData?.qr_code,
      expirationDate: mpData.date_of_expiration,
      valor: valorCobranca,
    };
  } catch (error: any) {
    console.error('[Subscription] Erro ao gerar PIX');
    return { success: false, error: error.message || 'Erro interno' };
  }
}

// ============================================================
// OBTER PUBLIC KEY DO MERCADO PAGO
// ============================================================

export async function getMPPublicKeyForSubscription(): Promise<string> {
  return MP_PUBLIC_KEY;
}

// ============================================================
// OBTER PLANOS DISPONIVEIS
// ============================================================

export async function getAvailablePlans() {
  return Object.values(SUBSCRIPTION_PLANS).filter(plan => plan.id !== 'iniciante');
}
