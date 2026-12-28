import { recordAffiliatePayment, collectedCardAmount, confirmAffiliateCheckoutPaid } from '@/lib/affiliate-attribution';
import { NextRequest, NextResponse } from 'next/server';
import { releaseVerifiedPixReservation } from '@/lib/pix-reservation';
import type { PedidoRow } from '@/lib/types/domain';
import { linkRecoveredPix, matchesOrderPix, pixSubmissionPending } from '@/lib/pix-attempt-recovery';
import { pg } from '@/lib/postgres';
import { getPlatformMpAccessToken, fetchPlatformPayment } from '@/lib/mercadopago-token';
import { applyApprovedQuotaStartPayment, isQuotaDirectStartEnabled, quotaStartSignupId } from '@/lib/quota-start-acquisition';
import { isOrderQuotaEnabled } from '@/lib/order-quota-enrollment';
import { applyPlatformQuotaPixPayment, quotaPaymentIntentId } from '@/lib/quota-cycle-billing';
import {
  getAssinaturaByMpSubscriptionId,
  getAssinaturaByEmpresaId,
  updateAssinaturaById,
  createAssinatura,
  updateAssinaturaByMpSubscriptionId,
} from '@/lib/assinaturas';
import { isPartnershipTrial } from '@/lib/subscription-pricing';
import { notifyPayment } from '@/lib/discord';
import { unblockCompany } from '@/lib/billing-admin';
import { validateMercadoPagoSignature } from '@/lib/mercadopago-signature';
import { logWebhook, type WebhookLogContext } from '@/lib/webhook-logger';

const MP_ACCESS_TOKEN_FALLBACK = getPlatformMpAccessToken();
const MP_WEBHOOK_SECRET = process.env.MP_WEBHOOK_SECRET || '';

function validateWebhookSignature(
  xSignature: string | null,
  xRequestId: string | null,
  dataId: string | null
) {
  return validateMercadoPagoSignature({
    secret: MP_WEBHOOK_SECRET,
    isProduction: process.env.NODE_ENV === 'production',
    xSignature,
    xRequestId,
    dataId,
  });
}

// ============================================================
// IDEMPOTENCIA
// ============================================================

/** Pagamento ja aplicado a assinatura da empresa (reentrega do mesmo evento). */
async function isSubscriptionPaymentProcessed(empresaId: number, paymentId: string): Promise<boolean> {
  try {
    const result = await pg.query(
      `SELECT 1 FROM assinaturas
        WHERE empresa_id = $1 AND mp_subscription_id = $2 AND status = 'authorized'
        LIMIT 1`,
      [empresaId, paymentId]
    );
    return result.rows.length > 0;
  } catch (error) {
    console.error('[Webhook] Falha na checagem de idempotencia (assinatura)');
    return false;
  }
}

/** Signup PIX ja registrado para este pagamento ou token. */
async function isSignupPaymentProcessed(paymentId: string, token: string): Promise<boolean> {
  try {
    const result = await pg.query(
      'SELECT 1 FROM pending_signups WHERE mp_payment_id = $1 OR token = $2 LIMIT 1',
      [paymentId, token]
    );
    return result.rows.length > 0;
  } catch (error) {
    console.error('[Webhook] Falha na checagem de idempotencia (signup)');
    return false;
  }
}

interface MPPaymentData {
  id: number;
  status: string;
  external_reference: string;
  payer?: {
    email?: string;
    identification?: {
      number?: string;
    };
  };
  transaction_amount: number;
  currency_id: string;
  date_approved?: string;
  payment_method_id?: string;
  status_detail?: string;
  metadata?: Record<string, unknown>;
}

interface OrderData {
  estoque_reservado?: PedidoRow['estoque_reservado'];
  chave_reenvio?: string | null;
  status_pagamento?: string | null;
  id: number;
  telefone_cliente: string;
  cliente_nome: string;
  empresa_id: number;
  valor_total: number;
  status: string;
  payment_id?: string | null;
  forma_pagamento?: string | null;
  tipo_pagamento?: string | null;
  origem?: string | null;
}

/**
 * Tenta buscar o token da empresa baseado no external_reference (pedidoId)
 */
async function getAccessTokenForOrder(orderId: number) {
    try {
        const order = await pg.findById('pedidos', orderId) as any;
        if (order?.empresa_id) {
            const config = await pg.findOne('pagamentos_config', {
                where: { empresa_id: order.empresa_id }
            }) as any;
            if (config?.mp_access_token) {
                return config.mp_access_token;
            }
        }
    } catch (e) {
        console.error('[Webhook] Erro ao buscar token da empresa');
    }
    return MP_ACCESS_TOKEN_FALLBACK;
}

// ============================================================
// HANDLERS DE SUBSCRIPTION/PREAPPROVAL
// ============================================================

async function handleSubscriptionEvent(subscriptionId: string) {
  console.log(`[Webhook] Processando evento de subscription: ${subscriptionId}`);
  
  try {
    // Busca detalhes da subscription no Mercado Pago
    const mpResponse = await fetch(`https://api.mercadopago.com/preapproval/${subscriptionId}`, {
      headers: {
        'Authorization': `Bearer ${MP_ACCESS_TOKEN_FALLBACK}`,
      },
    });

    if (!mpResponse.ok) {
      console.error('[Webhook] Erro ao buscar subscription:', mpResponse.status);
      return;
    }

    const subData = await mpResponse.json();

    // Extrai empresa_id do external_reference (formato: empresa_ID_plano)
    const externalRef = subData.external_reference || '';
    const match = externalRef.match(/empresa_(\d+)_/);
    const empresaId = match ? Number(match[1]) : null;

    if (!empresaId) {
      // Direct checkout references are opaque. Only an already-linked subscription can be attributed.
      const collected = collectedCardAmount(subData.summarized);
      if (collected > 0 && subData.id === subscriptionId) {
        const linked = await getAssinaturaByMpSubscriptionId(subscriptionId);
        if (linked?.empresa_id) await recordAffiliatePayment(linked.empresa_id, 'card', collected);
      }
      console.log('[Webhook] Nao foi possivel extrair empresa_id do external_reference');
      return;
    }

    // Busca ou cria a assinatura no PostgreSQL
    const existing = await getAssinaturaByMpSubscriptionId(subData.id);

    const subscriptionData = {
      empresa_id: empresaId,
      mp_subscription_id: subData.id,
      mp_preapproval_plan_id: subData.preapproval_plan_id || null,
      status: subData.status || 'pending',
      valor: subData.auto_recurring?.transaction_amount || 0,
      data_proxima_cobranca: subData.next_payment_date || null,
      cartao_ultimos_digitos: subData.last_four_digits || null,
      cartao_bandeira: subData.payment_method_id || null,
    };

    if (existing) {
      await updateAssinaturaByMpSubscriptionId(subData.id, subscriptionData);
      console.log(`[Webhook] Subscription ${subscriptionId} atualizada para empresa ${empresaId}`);
    } else {
      // Extrai plano do external_reference
      const planMatch = externalRef.match(/empresa_\d+_(\w+)/);
      const plano = planMatch ? planMatch[1] : 'pro';
      
      const current = await getAssinaturaByEmpresaId(empresaId, { failOnError: true });
      const data = {
        ...subscriptionData,
        plano,
        data_inicio: subData.date_created || new Date().toISOString(),
      };

      if (current && isPartnershipTrial(current)) {
        if (subData.status !== 'authorized') return;
        const released = await unblockCompany(empresaId, plano);
        if (!released.success) throw new Error(`Falha ao liberar empresa ${empresaId}: ${released.error}`);
        await updateAssinaturaById(current.id, data);
      } else {
        await createAssinatura(data);
      }
      console.log(`[Webhook] Nova subscription criada para empresa ${empresaId}`);
    }

    if (subData.id === subscriptionId) await recordAffiliatePayment(empresaId, 'card', collectedCardAmount(subData.summarized));

    // Se a assinatura foi autorizada, atualiza status da empresa
    if (subData.status === 'authorized') {
      try {
        await pg.update('empresas', {
          id: empresaId,
          assinatura_ativa: true,
        });
      } catch (e) {
        // Campo pode nao existir
        console.log('[Webhook] Nao foi possivel atualizar assinatura_ativa na empresa');
      }
    } else if (subData.status === 'cancelled' || subData.status === 'paused') {
      try {
        await pg.update('empresas', {
          id: empresaId,
          assinatura_ativa: false,
        });
      } catch (e) {
        console.log('[Webhook] Nao foi possivel atualizar assinatura_ativa na empresa');
      }
    }
  } catch (error) {
    console.error('[Webhook] Erro ao processar subscription');
  }
}
// ============================================================
// RENOVACAO MENSAL / ASSINATURA
// ============================================================

type JsonReference = Record<string, any>;
type MonthlyReference = JsonReference & { empresaId: unknown; plano: unknown; tipo: string };
type SignupReference = JsonReference & { token: unknown; email: unknown; tipo: 'pix' };

function parseJsonReference(externalRef: string): JsonReference | null {
  if (!externalRef.startsWith('{')) return null;
  try {
    const parsed = JSON.parse(externalRef);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    console.error('[Webhook] external_reference JSON inválido');
    return null;
  }
}

function isMonthlyReference(ref: JsonReference | null): ref is MonthlyReference {
  return Boolean(
    ref?.empresaId && ref?.plano && (ref.tipo === 'pix_mensal' || ref.tipo === 'checkout_mensal')
  );
}

function isSignupReference(ref: JsonReference | null): ref is SignupReference {
  return Boolean(ref?.token && ref?.email && ref?.tipo === 'pix');
}

/**
 * Aplica um pagamento aprovado de mensalidade: libera a empresa e grava a assinatura.
 * Lanca excecao em qualquer falha para o webhook responder 500 e o Mercado Pago reenviar.
 * A empresa e liberada antes de gravar a assinatura porque a gravacao e o que marca o
 * pagamento como processado; assim uma falha no meio nunca impede o reprocessamento.
 */
async function applyMonthlyPayment(params: {
  empresaId: number;
  plano: string;
  paymentId: string;
  amount: number;
  metodo: string;
}): Promise<'applied' | 'duplicate'> {
  const { empresaId, plano, paymentId, amount, metodo } = params;

  if (await isSubscriptionPaymentProcessed(empresaId, paymentId)) {
    await recordAffiliatePayment(empresaId, ['credit_card', 'debit_card'].includes(metodo) ? 'card' : 'pix', amount);
    console.log(`[Webhook] Pagamento ${paymentId} ja processado para empresa ${empresaId} — ignorado`);
    return 'duplicate';
  }

  const unblock = await unblockCompany(empresaId, plano);
  if (!unblock.success) {
    throw new Error(`Falha ao liberar empresa ${empresaId}: ${unblock.error}`);
  }

  const hoje = new Date();
  const proximaCobranca = new Date(hoje);
  proximaCobranca.setMonth(proximaCobranca.getMonth() + 1);

  const existingResult = await pg.query(
    'SELECT id FROM assinaturas WHERE empresa_id = $1 LIMIT 1',
    [empresaId]
  );

  if (existingResult.rows.length > 0) {
    // $5::numeric: sem o cast o Postgres infere integer pelo "0" e rejeita valores com centavos (ex.: 29.9).
    await pg.query(
      `UPDATE assinaturas
          SET status = 'authorized',
              plano = $1,
              mp_subscription_id = $2,
              data_proxima_cobranca = $3,
              valor = COALESCE(NULLIF($5::numeric, 0), valor),
              cartao_ultimos_digitos = CASE WHEN cartao_ultimos_digitos = 'TRIA' THEN NULL ELSE cartao_ultimos_digitos END,
              cartao_bandeira = CASE WHEN cartao_bandeira = 'TRIA' THEN NULL ELSE cartao_bandeira END,
              ultimo_aviso_renovacao = NULL,
              updated_at = NOW()
        WHERE empresa_id = $4`,
      [plano, paymentId, proximaCobranca.toISOString(), empresaId, amount || 0]
    );
    console.log(`[Webhook] Assinatura atualizada para empresa ${empresaId}`);
  } else {
    await pg.query(
      `INSERT INTO assinaturas (
         empresa_id, plano, status, valor,
         mp_subscription_id, mp_preapproval_plan_id,
         data_inicio, data_proxima_cobranca,
         cartao_ultimos_digitos, cartao_bandeira,
         created_at, updated_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, NOW(), NOW())`,
      [
        empresaId,
        plano,
        'authorized',
        amount || 0,
        paymentId,
        plano,
        hoje.toISOString(),
        proximaCobranca.toISOString(),
        'PIX',
        'PIX',
      ]
    );
    console.log(`[Webhook] Nova assinatura criada para empresa ${empresaId}`);
  }

  await recordAffiliatePayment(empresaId, ['credit_card', 'debit_card'].includes(metodo) ? 'card' : 'pix', amount);

  try {
    const empresaResult: any = await pg.query(
      'SELECT nome_fantasia, nome FROM empresas WHERE id = $1',
      [empresaId]
    );
    const empresa = empresaResult?.rows?.[0] || empresaResult?.[0];
    const nomeEmpresa = String(empresa?.nome_fantasia || empresa?.nome || `Empresa ${empresaId}`);
    await notifyPayment({
      empresaId,
      nomeFantasia: nomeEmpresa,
      plano,
      valor: amount || 0,
      metodoPagamento: metodo,
    });
  } catch (discordError) {
    console.error('[Webhook] Erro ao notificar Discord');
  }

  return 'applied';
}

async function applySignupPayment(ref: JsonReference, paymentId: string): Promise<'applied' | 'duplicate'> {
  // This handler is reached only after a verified, approved provider payment.
  await confirmAffiliateCheckoutPaid(ref.token);
  if (await isSignupPaymentProcessed(paymentId, String(ref.token))) {
    console.log(`[Webhook] Signup PIX do pagamento ${paymentId} ja processado — ignorado`);
    return 'duplicate';
  }
  const { createPendingSignup } = await import('@/app/actions/signup');
  const { sendWelcomeSignupMessage } = await import('@/lib/whatsapp');

  await createPendingSignup({
    token: ref.token,
    email: ref.email,
    nome: ref.nome,
    telefone: ref.telefone,
    plano: ref.plano,
    mp_payment_id: paymentId,
  });
  await sendWelcomeSignupMessage(ref.telefone, ref.nome, ref.token);

  console.log(`[Webhook] Signup PIX processado (pagamento ${paymentId})`);
  return 'applied';
}

/** Pagamentos de assinatura com external_reference no formato texto (sub_ID_plano_ / empresa_ID_). */
async function handleSubscriptionPayment(paymentData: any): Promise<boolean> {
  const externalRef: string = paymentData.external_reference || '';
  if (!externalRef.startsWith('sub_') && !externalRef.startsWith('empresa_')) {
    return false;
  }

  const match = externalRef.startsWith('sub_')
    ? externalRef.match(/sub_(\d+)_/)
    : externalRef.match(/empresa_(\d+)_/);
  const empresaId = match ? Number(match[1]) : null;

  if (!empresaId) {
    console.log('[Webhook] empresa_id nao encontrado no external_reference');
    return true;
  }

  if (paymentData.status === 'approved' && externalRef.startsWith('sub_')) {
    const planMatch = externalRef.match(/sub_\d+_(\w+)_/);
    const plano = planMatch ? planMatch[1] : 'start';
    await applyMonthlyPayment({
      empresaId,
      plano,
      paymentId: String(paymentData.id),
      amount: paymentData.transaction_amount || 0,
      metodo: paymentData.payment_type_id || 'PIX',
    });
  }

  return true;
}

// ============================================================
// HANDLER PRINCIPAL
// ============================================================

async function handleWebhook(req: NextRequest, ctx: WebhookLogContext): Promise<NextResponse> {
  const xSignature = req.headers.get('x-signature');
  const xRequestId = req.headers.get('x-request-id');

  // O MP envia o id de formas diferentes dependendo do tipo de notificacao: ?data.id=, ?id=, ?data_id=
  const url = new URL(req.url);
  const dataIdFromQuery =
    url.searchParams.get('data.id') ||
    url.searchParams.get('data_id') ||
    url.searchParams.get('id');

  const bodyText = await req.text();

  let body;
  try {
    body = JSON.parse(bodyText);
  } catch {
    console.error('[Webhook] Body invalido (JSON malformado)');
    ctx.error = 'invalid_json';
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  // O MP pode mandar o id em body.data.id ou (em alguns eventos) em body.id.
  const dataId =
    dataIdFromQuery ||
    body?.data?.id?.toString() ||
    body?.id?.toString() ||
    null;

  const topic = body.topic || body.action || body.type;
  ctx.topic = topic;
  ctx.resourceId = dataId ?? undefined;

  // Lojas com credenciais proprias recebem notificacoes assinadas com o secret da
  // aplicacao delas, entao a assinatura da plataforma nao confere. Nada aqui confia no
  // corpo da notificacao: todo status e reconsultado na API do Mercado Pago com o token
  // correspondente, por isso a notificacao segue mesmo sem assinatura valida.
  const signatureValidation = validateWebhookSignature(xSignature, xRequestId, dataId);
  if (!signatureValidation.valid) {
    ctx.error = `signature:${signatureValidation.reason}`;
    console.warn(
      '[Webhook] Assinatura nao confere (%s) — seguindo com verificacao pela API do MP',
      signatureValidation.reason
    );
  }

  // resourceId pode vir como URL completa ou como ID direto
  let resourceId = body.data?.id || body.resource || body.id;
  if (typeof resourceId === 'string' && resourceId.includes('/')) {
    const parts = resourceId.split('/');
    resourceId = parts[parts.length - 1];
  }

  if (!resourceId) {
    console.log('[Webhook] ID do recurso nao encontrado — notificacao ignorada');
    return NextResponse.json({ received: true, ignored: 'no_resource_id' });
  }
  ctx.resourceId = String(resourceId);

  console.log(`[Webhook] Evento recebido - topic: ${topic}, id: ${resourceId}`);

  // ============================================================
  // EVENTOS DE SUBSCRIPTION (preapproval)
  // ============================================================
  if (topic === 'subscription_preapproval' || topic === 'preapproval') {
    await handleSubscriptionEvent(String(resourceId));
    return NextResponse.json({ received: true });
  }

  // Confirmed recurring-card invoices are for affiliate attribution only.
  // This does not change billing, access, or renewal behavior.
  if (topic === 'subscription_authorized_payment') {
    const invoiceId = String(resourceId);
    if (!/^\d{1,20}$/.test(invoiceId)) return NextResponse.json({ received: true, ignored: 'invalid_invoice' });
    try {
      const invoiceResponse = await fetch(`https://api.mercadopago.com/authorized_payments/${invoiceId}`, {
        headers: { Authorization: `Bearer ${MP_ACCESS_TOKEN_FALLBACK}` }, cache: 'no-store',
      });
      if (!invoiceResponse.ok) return NextResponse.json({ received: true, ignored: 'invoice_unavailable' });
      const invoice = await invoiceResponse.json();
      const subscriptionId = invoice?.preapproval_id;
      const paymentId = String(invoice?.payment?.id || '');
      if (String(invoice?.id) !== invoiceId || typeof subscriptionId !== 'string' ||
          !/^[a-zA-Z0-9_-]{1,128}$/.test(subscriptionId) || invoice?.payment?.status !== 'approved' ||
          !/^\d{1,20}$/.test(paymentId)) return NextResponse.json({ received: true, ignored: 'invoice_unpaid' });
      const linked = await getAssinaturaByMpSubscriptionId(subscriptionId);
      if (!linked || linked.mp_subscription_id !== subscriptionId) return NextResponse.json({ received: true, ignored: 'invoice_unlinked' });
      const payment = await fetchPlatformPayment(paymentId);
      if (payment && String(payment.id) === paymentId && payment.status === 'approved' && payment.currency_id === 'BRL') {
        await recordAffiliatePayment(linked.empresa_id, 'card', payment.transaction_amount);
      }
      return NextResponse.json({ received: true });
    } catch { return NextResponse.json({ received: true, ignored: 'invoice_check_failed' }); }
  }

  // ============================================================
  // EVENTOS DE PAGAMENTO
  // ============================================================
  if (topic === 'payment' || topic === 'payment.created' || topic === 'payment.updated') {
    const paymentId = String(resourceId);
    const paymentCheck = await fetchPlatformPayment(paymentId);

    if (paymentCheck) {
      const externalRef: string = paymentCheck.external_reference || '';
      ctx.paymentStatus = paymentCheck.status;
      ctx.externalReference = externalRef;
      console.log(
        `[Webhook] Pagamento ${paymentId} status=${paymentCheck.status}`
      );

      if (quotaStartSignupId(externalRef)) {
        if (!isQuotaDirectStartEnabled()) return NextResponse.json({ received: true, ignored: 'quota_start_disabled' });
        if (!/^\d{1,20}$/.test(paymentId) || String(paymentCheck.id) !== paymentId) {
          return NextResponse.json({ received: true, ignored: 'quota_start_pix_id_mismatch' });
        }
        const result = await applyApprovedQuotaStartPayment(paymentCheck);
        if (result === 'review') console.warn('[Webhook] Pagamento Start precisa ser conciliado');
        return NextResponse.json({ received: true, processed: 'quota_start_pix_' + result });
      }

      if (quotaPaymentIntentId(externalRef)) {
        if (!isOrderQuotaEnabled() || process.env.ZAPFLASH_QUOTA_PIX_ENABLED !== 'true') {
          return NextResponse.json({ received: true, ignored: 'quota_pix_disabled' });
        }
        if (!/^\d{1,20}$/.test(paymentId) || String(paymentCheck.id) !== paymentId) {
          return NextResponse.json({ received: true, ignored: 'quota_pix_id_mismatch' });
        }
        const result = await applyPlatformQuotaPixPayment(paymentCheck);
        if (result === 'review') console.warn('[Webhook] Pagamento de cota precisa ser conciliado');
        return NextResponse.json({ received: true, processed: 'quota_pix_' + result });
      }

      const jsonRef = parseJsonReference(externalRef);

      if (jsonRef && paymentCheck.status === 'approved') {
        if (isSignupReference(jsonRef)) {
          const result = await applySignupPayment(jsonRef, String(paymentCheck.id));
          return NextResponse.json({
            received: true,
            processed: result === 'duplicate' ? 'pix_signup_duplicate' : 'pix_signup',
          });
        }

        if (isMonthlyReference(jsonRef)) {
          console.log(`[Webhook] Pagamento mensal (${jsonRef.tipo}) para empresa ${jsonRef.empresaId}`);
          const result = await applyMonthlyPayment({
            empresaId: Number(jsonRef.empresaId),
            plano: String(jsonRef.plano),
            paymentId: String(paymentCheck.id),
            amount: paymentCheck.transaction_amount || 0,
            metodo: paymentCheck.payment_type_id || 'PIX',
          });
          return NextResponse.json({
            received: true,
            processed: result === 'duplicate' ? `${jsonRef.tipo}_duplicate` : jsonRef.tipo,
          });
        }
      }

      if (isMonthlyReference(jsonRef)) {
        // Mensalidade ainda nao aprovada: o MP envia nova notificacao quando o status mudar.
        return NextResponse.json({ received: true, pending: paymentCheck.status });
      }

      if (await handleSubscriptionPayment(paymentCheck)) {
        return NextResponse.json({ received: true });
      }
    }

    const orderHint = url.searchParams.get('zf_order');
    return handleOrderPayment(paymentId, ctx, orderHint && /^\d{1,12}$/.test(orderHint) ? Number(orderHint) : undefined);
  }

  // ============================================================
  // EVENTOS DE MERCHANT ORDER (Preference API / Checkout Pro)
  // ============================================================
  if (topic === 'merchant_order' || topic === 'topic_merchant_order_wh') {
    const orderId = String(resourceId);
    console.log(`[Webhook] Webhook merchant_order recebido: orderId=${orderId}`);

    const moResponse = await fetch(`https://api.mercadopago.com/merchant_orders/${orderId}`, {
      headers: { Authorization: `Bearer ${MP_ACCESS_TOKEN_FALLBACK}` },
    });

    if (!moResponse.ok) {
      console.warn(`[Webhook] Merchant order ${orderId} nao consultada (status ${moResponse.status})`);
      return NextResponse.json({ received: true, ignored: `merchant_order_${moResponse.status}` });
    }

    const merchantOrder = await moResponse.json();
    ctx.paymentStatus = `merchant_order:${merchantOrder.status}`;
    ctx.externalReference = merchantOrder.external_reference || '';
    console.log(`[Webhook] Merchant order ${orderId}: status=${merchantOrder.status}`);

    const approvedPayment =
      merchantOrder.status === 'closed'
        ? merchantOrder.payments?.find((p: any) => p.status === 'approved')
        : null;

    const directStartPayment = quotaStartSignupId(merchantOrder.external_reference);
    if (directStartPayment || quotaPaymentIntentId(merchantOrder.external_reference)) {
      const enabled = directStartPayment
        ? isQuotaDirectStartEnabled()
        : isOrderQuotaEnabled() && process.env.ZAPFLASH_QUOTA_PIX_ENABLED === 'true';
      if (!enabled) return NextResponse.json({ received: true, ignored: 'quota_pix_disabled' });
      // Preferência/merchant order nunca confirma saldo: só o pagamento lido
      // com o token da plataforma valida valor, estado, referência e método.
      const paymentId = String(approvedPayment?.id || '');
      if (!/^\d{1,20}$/.test(paymentId)) return NextResponse.json({ received: true });
      const payment = await fetchPlatformPayment(paymentId);
      if (!payment) return NextResponse.json({ error: 'Payment unavailable' }, { status: 503 });
      if (payment.external_reference !== merchantOrder.external_reference || String(payment.id) !== paymentId) {
        return NextResponse.json({ received: true, ignored: 'quota_pix_reference_mismatch' });
      }
      const result = directStartPayment ? await applyApprovedQuotaStartPayment(payment) : await applyPlatformQuotaPixPayment(payment);
      if (result === 'review') console.warn('[Webhook] Pagamento de cota precisa ser conciliado');
      return NextResponse.json({ received: true, processed: (directStartPayment ? 'quota_start_pix_' : 'quota_pix_') + result });
    }

    if (approvedPayment) {
      const jsonRef = parseJsonReference(merchantOrder.external_reference || '');

      if (isMonthlyReference(jsonRef)) {
        console.log(`[Webhook] Pagamento mensal (${jsonRef.tipo}) via merchant_order para empresa:`, jsonRef.empresaId);
        const result = await applyMonthlyPayment({
          empresaId: Number(jsonRef.empresaId),
          plano: String(jsonRef.plano),
          paymentId: String(approvedPayment.id),
          amount: approvedPayment.transaction_amount || 0,
          metodo: jsonRef.tipo === 'pix_mensal' ? 'PIX' : 'Checkout',
        });
        return NextResponse.json({
          received: true,
          processed: result === 'duplicate' ? `${jsonRef.tipo}_duplicate` : `${jsonRef.tipo}_merchant_order`,
        });
      }

      if (isSignupReference(jsonRef)) {
        const result = await applySignupPayment(jsonRef, String(approvedPayment.id));
        return NextResponse.json({
          received: true,
          processed: result === 'duplicate' ? 'pix_signup_duplicate' : 'pix_signup_merchant_order',
        });
      }
    }

    return NextResponse.json({ received: true });
  }

  console.log(`[MercadoPago Webhook] Topic ignorado: ${topic}`);
  return NextResponse.json({ received: true, ignored: topic });
}

async function handleOrderPayment(paymentId: string, ctx: WebhookLogContext, orderHint?: number): Promise<NextResponse> {
  if (!/^\d{1,18}$/.test(paymentId)) return NextResponse.json({ received: true, ignored: 'invalid_payment_id' });
  let accessToken = MP_ACCESS_TOKEN_FALLBACK;
  let orderSearch: OrderData | null = null;

  // Buscar pedido pelo payment_id para descobrir a empresa e usar o token dela
  try {
    orderSearch = (await pg.findOne<OrderData>('pedidos', { where: { payment_id: paymentId } })) ?? null;
    if (!orderSearch && orderHint) {
      // A dica na URL serve apenas para escolher as credenciais. O vínculo
      // só é aceito depois de conferir a cobrança real, inclusive o marcador.
      const hint = await pg.findById<OrderData>('pedidos', orderHint);
      if (hint && pixSubmissionPending(hint)) orderSearch = hint;
    }
    if (orderSearch?.empresa_id) {
      const config = await pg.findOne('pagamentos_config', {
        where: { empresa_id: orderSearch.empresa_id }
      }) as any;
      if (config?.mp_access_token) {
        accessToken = config.mp_access_token;
      }
    }
  } catch {
    console.warn('[Webhook] Nao foi possivel determinar empresa pelo payment_id, usando fallback');
  }

  const mpResponse = await fetch(`https://api.mercadopago.com/v1/payments/${paymentId}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (!mpResponse.ok) {
    console.error('[MercadoPago Webhook] Erro ao buscar pagamento:', mpResponse.status);
    ctx.error = `payment_fetch_${mpResponse.status}`;
    return NextResponse.json({ error: 'Erro ao buscar pagamento' }, { status: 500 });
  }

  const paymentData = await mpResponse.json() as MPPaymentData;
  const externalRef = paymentData.external_reference || '';
  ctx.paymentStatus = paymentData.status;
  ctx.externalReference = externalRef;
  console.log(`[Webhook] Pagamento ${paymentId}: status=${paymentData.status}`);

  const jsonRef = parseJsonReference(externalRef);
  if (paymentData.status === 'approved' && isSignupReference(jsonRef)) {
    const result = await applySignupPayment(jsonRef, String(paymentData.id));
    return NextResponse.json({
      received: true,
      processed: result === 'duplicate' ? 'pix_signup_duplicate' : 'pix_signup',
    });
  }

  // ============================================================
  // FLUXO NORMAL: PAGAMENTO DE PEDIDO
  // ============================================================
  const orderId = Number(externalRef);

  if (!Number.isSafeInteger(orderId) || orderId <= 0 || (orderHint && orderHint !== orderId)) {
    console.log('[MercadoPago Webhook] external_reference nao encontrado ou nao e um orderId');
    return NextResponse.json({ received: true, ignored: 'no_order_reference' });
  }

  let order = await pg.findById<OrderData>('pedidos', orderId);

  if (!order) {
    console.log(`[MercadoPago Webhook] Pedido ${orderId} nao encontrado`);
    return NextResponse.json({ received: true, ignored: 'order_not_found' });
  }

  const confirmedPaymentId = String(paymentData.id);
  if (confirmedPaymentId !== paymentId || !orderSearch ||
      Number(orderSearch.id) !== orderId || Number(orderSearch.empresa_id) !== Number(order.empresa_id)) {
    return NextResponse.json({ received: true, ignored: 'order_payment_not_linked' });
  }

  const isCheckoutPix = order.origem === 'cardapio_publico'
    && (order.forma_pagamento || order.tipo_pagamento) === 'pix';
  if (isCheckoutPix) {
    if (!matchesOrderPix(order, paymentData, paymentId)) {
      return NextResponse.json({ received: true, ignored: 'not_current_checkout_pix' });
    }
    if (String(order.payment_id) !== String(paymentData.id)) {
      await linkRecoveredPix(order, paymentData);
      order = await pg.findById<OrderData>('pedidos', orderId);
      if (!order || Number(order.empresa_id) !== Number(orderSearch.empresa_id) ||
          String(order.payment_id) !== confirmedPaymentId) {
        return NextResponse.json({ received: true, ignored: 'not_current_checkout_pix' });
      }
    }
    if (paymentData.status === 'cancelled' || paymentData.status === 'rejected') {
      // Only the charge ended. Keep the order awaiting a replacement and retain
      // its payment_id so the next explicit attempt has a stable idempotency key.
      await releaseVerifiedPixReservation(order, String(paymentData.id));
      return NextResponse.json({ received: true, processed: 'pix_attempt_closed' });
    }
  } else if (String(order.payment_id) !== confirmedPaymentId) {
    return NextResponse.json({ received: true, ignored: 'order_payment_not_linked' });
  }

  if (paymentData.status === 'approved') {
    const { confirmPublicOrderPayment } = await import('@/lib/order-payment-confirmation');
    const applied = await confirmPublicOrderPayment(orderId, Number(order.empresa_id), confirmedPaymentId);
    if (applied) {
      console.log(`[MercadoPago Webhook] Pagamento aprovado registrado para pedido ${orderId}`);
    } else {
      console.log(`[Webhook] Pedido ${orderId} ja aprovado — notificacao duplicada ignorada`);
    }
    return NextResponse.json({ received: true, processed: applied ? 'order_approved' : 'order_duplicate' });
  } else if (paymentData.status === 'rejected' || paymentData.status === 'cancelled') {
    const result = await pg.query(
      `UPDATE pedidos SET status_pagamento = 'rejeitado', status = 'cancelado'
        WHERE id = $1 AND empresa_id = $2 AND payment_id::text = $3
          AND status_pagamento IS DISTINCT FROM 'aprovado'
        RETURNING id`,
      [orderId, Number(order.empresa_id), confirmedPaymentId],
    );
    if (!result.rows.length) {
      return NextResponse.json({ received: true, ignored: 'order_payment_unchanged' });
    }
    console.log(`[MercadoPago Webhook] Pagamento rejeitado/cancelado para pedido ${orderId}`);
  }

  return NextResponse.json({ received: true, processed: `order_${paymentData.status}` });
}

export async function POST(req: NextRequest) {
  const ctx: WebhookLogContext = {};
  let response: NextResponse;

  try {
    response = await handleWebhook(req, ctx);
  } catch (error: any) {
    console.error('[Webhook] Erro ao processar notificação');
    ctx.error = 'processing_failed';
    response = NextResponse.json({ error: 'Internal error' }, { status: 500 });
  }

  const resultado = await response.clone().json().catch(() => null);
  await logWebhook(ctx, response.status, resultado);
  return response;
}
