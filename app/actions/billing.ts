'use server';

import { pg } from '@/lib/postgres';
import { getPlatformMpAccessToken } from '@/lib/mercadopago-token';
import { SUBSCRIPTION_PLANS, isTrialPlan, normalizePlanName, type SubscriptionPlanId } from '@/lib/constants';
import { getAssinaturaByEmpresaId } from '@/lib/assinaturas';
import { isPartnershipTrial, resolveSubscriptionPrice } from '@/lib/subscription-pricing';
import { getMe } from '@/lib/session-server';
import { getQuotaMembership } from '@/lib/order-quota-enrollment';

const MP_ACCESS_TOKEN = getPlatformMpAccessToken();
const BASE_URL = process.env.NEXT_PUBLIC_APP_URL || 'https://cardapio.wzapflow.com.br';

async function isEmpresaDaSessao(empresaId: number): Promise<boolean> {
  const user = await getMe();
  return !!user?.empresaId && Number(user.empresaId) === Number(empresaId);
}

export interface BillingStatus {
  tipo_pagamento: 'cartao' | 'pix' | null;
  data_vencimento: string | null;
  dias_inadimplente: number;
  bloqueado: boolean;
  plano: string | null;
  /**
   * Plano real da assinatura (tabela `assinaturas`). Diferente de `plano`, este
   * campo NAO e sobrescrito quando a empresa e bloqueada (o bloqueio grava
   * `empresas.planos = 'iniciante'`). Use este para exibir o plano contratado.
   */
  plano_assinatura: string | null;
  /** Status da assinatura mais recente, usado para definir o plano ativo. */
  assinatura_status: string | null;
  /** Data da proxima cobranca (renovacao automatica no cartao), vinda da tabela assinaturas */
  data_proxima_cobranca: string | null;
  /** Valor da assinatura */
  valor: number | null;
  /** Ultimos 4 digitos do cartao usado na assinatura */
  cartao_ultimos_digitos: string | null;
}

/**
 * Busca status de cobranca de uma empresa.
 * Combina dados da tabela `empresas` (PIX/inadimplencia) com a tabela
 * `assinaturas` (renovacao automatica no cartao).
 */
export async function getBillingStatus(empresaId: number): Promise<BillingStatus | null> {
  if (!(await isEmpresaDaSessao(empresaId))) return null;
  try {
    const membership = await getQuotaMembership(empresaId);
    // Uma única query com LEFT JOIN LATERAL pega os dados da empresa + a
    // assinatura mais recente de uma vez (antes eram 2 round-trips).
    const rows = await pg.raw<any>(
      `SELECT e.tipo_pagamento,
              e.data_vencimento,
              e.dias_inadimplente,
              e.bloqueado,
              e.planos,
              a.plano                 AS assinatura_plano,
              a.status                AS assinatura_status,
              a.valor                 AS assinatura_valor,
              a.data_proxima_cobranca AS assinatura_data_proxima_cobranca,
              a.cartao_ultimos_digitos AS assinatura_cartao_ultimos_digitos
       FROM empresas e
       LEFT JOIN LATERAL (
         SELECT plano, status, valor, data_proxima_cobranca, cartao_ultimos_digitos
         FROM assinaturas
         WHERE empresa_id = e.id
         ORDER BY id DESC
         LIMIT 1
       ) a ON true
       WHERE e.id = $1
       LIMIT 1`,
      [empresaId]
    );

    const row = rows[0];
    if (!row) return null;

    return {
      tipo_pagamento: row.tipo_pagamento || null,
      data_vencimento: row.data_vencimento || null,
      dias_inadimplente: row.dias_inadimplente || 0,
      bloqueado: row.bloqueado || false,
      plano: membership?.plan || row.planos || row.assinatura_plano || null,
      plano_assinatura: membership?.plan || row.assinatura_plano || null,
      assinatura_status: membership ? null : (row.assinatura_status || null),
      data_proxima_cobranca: row.assinatura_data_proxima_cobranca || null,
      valor: row.assinatura_valor != null ? Number(row.assinatura_valor) : null,
      cartao_ultimos_digitos: row.assinatura_cartao_ultimos_digitos || null,
    };
  } catch (error) {
    console.error('[Billing] Erro ao buscar status');
    return null;
  }
}

/**
 * Gera cobranca PIX para uma empresa
 * Usa o valor personalizado da assinatura se existir, senao usa o valor padrao do plano
 */
export async function generatePixPayment(empresaId: number, plano: SubscriptionPlanId) {
  if (!(await isEmpresaDaSessao(empresaId))) return { success: false, error: 'Não autorizado' };
  try {
    if (await getQuotaMembership(empresaId)) return { success: false, error: 'Renove pelo painel de pedidos.' };
    const plan = SUBSCRIPTION_PLANS[plano.toUpperCase() as keyof typeof SUBSCRIPTION_PLANS];
    if (!plan) {
      return { success: false, error: 'Plano invalido' };
    }

    const empresa = await pg.findById('empresas', empresaId) as any;
    if (!empresa) {
      return { success: false, error: 'Empresa nao encontrada' };
    }

    const assinatura = await getAssinaturaByEmpresaId(empresaId, { failOnError: true });
    if (!assinatura && isTrialPlan(empresa.planos)) {
      return { success: false, error: 'Não foi possível confirmar a promoção desta conta.' };
    }
    const valorCobranca = resolveSubscriptionPrice(plano, assinatura);
    if (valorCobranca === null) return { success: false, error: 'Plano inválido para cobrança' };

    const preference = {
      items: [
        {
          title: `ZapFlash - Plano ${plan.name}`,
          quantity: 1,
          unit_price: valorCobranca,
          currency_id: 'BRL',
        },
      ],
      payer: {
        email: empresa.email,
        first_name: empresa.nome_admin || empresa.nome_fantasia,
      },
      payment_methods: {
        excluded_payment_types: [
          { id: 'credit_card' },
          { id: 'debit_card' },
          { id: 'ticket' },
        ],
        default_payment_method_id: 'pix',
      },
      external_reference: JSON.stringify({
        empresaId,
        plano: plano.toLowerCase(),
        tipo: 'pix_mensal',
        valorPersonalizado: valorCobranca,
      }),
      back_urls: {
        success: `${BASE_URL}/dashboard?payment=success`,
        failure: `${BASE_URL}/dashboard/subscription?payment=failure`,
        pending: `${BASE_URL}/dashboard/subscription?payment=pending`,
      },
      auto_return: 'approved',
      notification_url: `${BASE_URL}/api/webhooks/mercadopago`,
    };

    const response = await fetch('https://api.mercadopago.com/checkout/preferences', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${MP_ACCESS_TOKEN}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(preference),
    });

    if (!response.ok) {
      console.error('[Billing] Erro MP PIX:', response.status);
      return { success: false, error: 'Erro ao gerar PIX' };
    }

    const data = await response.json();

    return {
      success: true,
      initPoint: data.init_point,
      preferenceId: data.id,
      valor: valorCobranca,
    };
  } catch (error: any) {
    console.error('[Billing] Erro ao gerar PIX');
    return { success: false, error: error.message };
  }
}

/**
 * Gera um checkout do Mercado Pago com TODOS os metodos de pagamento habilitados
 * (PIX, cartao de credito/debito e boleto). Diferente de generatePixPayment, aqui
 * nao excluimos nenhum tipo — o cliente escolhe como pagar na tela do Mercado Pago.
 * Usado pelo botao "Pagar agora" do banner de cobranca.
 */
export async function generateCheckoutLink(empresaId: number) {
  if (!(await isEmpresaDaSessao(empresaId))) return { success: false, error: 'Não autorizado' };
  try {
    if (await getQuotaMembership(empresaId)) return { success: false, error: 'Renove pelo painel de pedidos.' };
    const empresa = await pg.findById('empresas', empresaId) as any;
    if (!empresa) {
      return { success: false, error: 'Empresa nao encontrada' };
    }

    const assinatura = await getAssinaturaByEmpresaId(empresaId, { failOnError: true });
    if (!assinatura && isTrialPlan(empresa.planos)) {
      return { success: false, error: 'Não foi possível confirmar a promoção desta conta.' };
    }
    const planoId = isPartnershipTrial(assinatura)
      ? 'start'
      : normalizePlanName(assinatura?.plano || empresa.planos || 'start');
    const plan = SUBSCRIPTION_PLANS[planoId.toUpperCase() as keyof typeof SUBSCRIPTION_PLANS];
    const valorCobranca = resolveSubscriptionPrice(planoId, assinatura);

    if (!valorCobranca || valorCobranca <= 0) {
      return { success: false, error: 'Valor da assinatura invalido' };
    }

    const preference = {
      items: [
        {
          title: `ZapFlash - Plano ${plan?.name || planoId}`,
          quantity: 1,
          unit_price: valorCobranca,
          currency_id: 'BRL',
        },
      ],
      payer: {
        email: empresa.email,
        first_name: empresa.nome_admin || empresa.nome_fantasia,
      },
      // Sem excluded_payment_types: habilita PIX, cartao e boleto
      external_reference: JSON.stringify({
        empresaId,
        plano: String(planoId).toLowerCase(),
        tipo: 'checkout_mensal',
        valorPersonalizado: valorCobranca,
      }),
      back_urls: {
        success: `${BASE_URL}/dashboard?payment=success`,
        failure: `${BASE_URL}/dashboard/subscription?payment=failure`,
        pending: `${BASE_URL}/dashboard/subscription?payment=pending`,
      },
      auto_return: 'approved',
      notification_url: `${BASE_URL}/api/webhooks/mercadopago`,
    };

    const response = await fetch('https://api.mercadopago.com/checkout/preferences', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${MP_ACCESS_TOKEN}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(preference),
    });

    if (!response.ok) {
      console.error('[Billing] Erro MP checkout:', response.status);
      return { success: false, error: 'Erro ao gerar checkout' };
    }

    const data = await response.json();

    return {
      success: true,
      initPoint: data.init_point as string,
      preferenceId: data.id as string,
      valor: valorCobranca,
    };
  } catch (error: any) {
    console.error('[Billing] Erro ao gerar checkout');
    return { success: false, error: error.message };
  }
}

