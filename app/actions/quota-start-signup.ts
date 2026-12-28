'use server';

import bcrypt from 'bcryptjs';
import { cookies } from 'next/headers';
import { AFFILIATE_COOKIE, rememberAffiliateCheckout } from '@/lib/affiliate-attribution';
import { getPlatformMpAccessToken, fetchPlatformPayment } from '@/lib/mercadopago-token';
import { checkRateLimit, getClientIp } from '@/lib/rate-limit';
import { exactQuotaPaymentAmount } from '@/lib/quota-cycle-billing';
import {
  applyApprovedQuotaStartPayment, bindQuotaStartPayment, findQuotaStartIntent,
  isQuotaDirectStartEnabled, quotaStartPaymentReference, quotaStartProviderId, reserveQuotaStartIntent,
} from '@/lib/quota-start-acquisition';

type StartState = {
  stage: 'pending' | 'completed' | 'cancelled' | 'review';
  qr?: string;
  qrImage?: string;
};
type StartResult = ({ success: true } & StartState) | { success: false; error: string };

function publicPixData(payment: any): StartState {
  const data = payment?.point_of_interaction?.transaction_data;
  const qr = typeof data?.qr_code === 'string' && data.qr_code.length <= 3000 ? data.qr_code : undefined;
  const qrImage = typeof data?.qr_code_base64 === 'string'
    && data.qr_code_base64.length <= 250_000 && /^[A-Za-z0-9+/]+={0,2}$/.test(data.qr_code_base64)
    ? data.qr_code_base64 : undefined;
  return {stage: 'pending', qr, qrImage};
}

export async function beginQuotaStartSignup(raw: {
  secret: string; email: string; nome: string; telefone: string; password: string;
}): Promise<StartResult> {
  if (process.env.VERCEL_ENV !== 'production' || !isQuotaDirectStartEnabled()) return { success: false, error: 'Cadastro Start indisponível neste momento.' };
  const mpAccessToken = getPlatformMpAccessToken();
  if (!mpAccessToken) return { success: false, error: 'O Pix está temporariamente indisponível.' };

  try {
    if (!raw || ![raw.secret, raw.email, raw.nome, raw.telefone, raw.password].every((v) => typeof v === 'string')) {
      return { success: false, error: 'Dados incompletos.' };
    }
    const email = raw.email.trim().toLowerCase();
    const name = raw.nome.trim();
    const phone = raw.telefone.replace(/\D/g, '');
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
      || name.length < 2 || name.length > 100 || !/^\d{10,11}$/.test(phone)
      || raw.password.length < 8 || Buffer.byteLength(raw.password) > 72) {
      return { success: false, error: 'Confira o nome, e-mail, telefone e a senha de pelo menos 8 caracteres.' };
    }
    const rate = await checkRateLimit(await getClientIp(), 'signup_quota_start_pix', { maxAttempts: 12 });
    if (!rate.allowed) return { success: false, error: 'Muitas tentativas. Aguarde alguns minutos.' };
    const intent = await reserveQuotaStartIntent(raw.secret, {email,name,phone,passwordHash:await bcrypt.hash(raw.password,10)});
    await rememberAffiliateCheckout((await cookies()).get?.(AFFILIATE_COOKIE)?.value, intent.id);
    if (intent.outcome) return {success:true,stage:intent.outcome};
    if (intent.payment_id) return getQuotaStartSignupStatus(raw.secret);
    const expiry = new Date(intent.expires_at);
    if (expiry.getTime() <= Date.now() + 30 * 60 * 1000) {
      // An ambiguous submission cannot be replaced by a second charge. An
      // approved or terminal webhook can still reconcile this known intent.
      return {success:false,error:'Este Pix precisa ser conferido pelo suporte. Não gere outro pagamento.'};
    }

    const baseUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://cardapio.wzapflow.com.br';
    const base = new URL(baseUrl);
    if (base.protocol !== 'https:' || base.username || base.password) return { success:false,error:'Pix indisponível neste endereço.' };
    const externalReference = quotaStartPaymentReference(intent.id);
    const response = await fetch('https://api.mercadopago.com/v1/payments', {
      method:'POST',
      headers:{Authorization:'Bearer ' + mpAccessToken,'Content-Type':'application/json','X-Idempotency-Key':intent.id},
      body:JSON.stringify({
        transaction_amount:79.90, description:'ZapFlash Start | ciclo de 30 dias',
        payment_method_id:'pix', payer:{email:intent.email},
        date_of_expiration:expiry.toISOString(), external_reference:externalReference,
        notification_url:new URL('/api/webhooks/mercadopago',base.origin).href,
      }),
      signal:AbortSignal.timeout(10_000),
    });
    const payment = await response.json().catch(() => null);
    const id = quotaStartProviderId(payment?.id);
    if (!response.ok || !id || payment?.external_reference !== externalReference
      || payment.currency_id !== 'BRL' || payment.payment_method_id !== 'pix'
      || !exactQuotaPaymentAmount(payment.transaction_amount,7990) || !(await bindQuotaStartPayment(intent.id,id))) {
      // Leave the same UUID open for a safe retry, even if the response was lost.
      return {success:false,error:'O Pix não pôde ser verificado. Tente de novo neste mesmo cadastro.'};
    }
    if (payment.status !== 'pending' && payment.status !== 'in_process') return getQuotaStartSignupStatus(raw.secret);
    return {success:true,...publicPixData(payment)};
  } catch {
    return {success:false,error:'Não foi possível iniciar o cadastro. Se já possui conta, faça login; se já gerou Pix, não pague outro.'};
  }
}

export async function getQuotaStartSignupStatus(secret: string): Promise<StartResult> {
  if (process.env.VERCEL_ENV !== 'production' || !isQuotaDirectStartEnabled()) return {success:false,error:'Consulta indisponível neste momento.'};
  try {
    const intent = await findQuotaStartIntent(secret);
    if (!intent) return {success:false,error:'Nenhum Pix encontrado neste cadastro.'};
    // A cancelled checkout may be revisited before the late webhook arrives.
    if (intent.outcome && intent.outcome !== 'cancelled') return {success:true,stage:intent.outcome};
    if (!intent.payment_id) return {success:true,stage:intent.outcome ?? 'pending'};
    const payment = await fetchPlatformPayment(intent.payment_id);
    if (!payment || quotaStartProviderId(payment.id) !== intent.payment_id
      || payment.external_reference !== quotaStartPaymentReference(intent.id)) return {success:true,stage:intent.outcome ?? 'pending'};
    const settled = await applyApprovedQuotaStartPayment(payment);
    if (settled === 'duplicate' || settled === 'completed') return {success:true,stage:'completed'};
    if (settled !== 'pending') return {success:true,stage:settled};
    return {success:true,...publicPixData(payment)};
  } catch {
    return {success:false,error:'Não foi possível conferir o Pix. Tente novamente, sem pagar outro código.'};
  }
}
