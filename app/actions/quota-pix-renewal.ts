'use server';

import { getMe } from '@/lib/session-server';
import { fetchPlatformPayment, getPlatformMpAccessToken } from '@/lib/mercadopago-token';
import { applyPlatformQuotaPixPayment, exactQuotaPaymentAmount, reserveQuotaPixIntent } from '@/lib/quota-cycle-billing';

type QuotaPlan = 'parceria' | 'start' | 'pro';
type QuotaPixResult =
  | { ok: true; status: 'pending'; copyPaste: string; expiresAt: string | null; amountCents: number }
  | { ok: true; status: 'paid'; message: string }
  | { ok: false; message: string };

const PAYMENT_ID = /^\d{1,20}$/;
const PLANS = new Set<QuotaPlan>(['parceria', 'start', 'pro']);

function paymentId(value: unknown): string | null {
  const id = typeof value === 'string' ? value
    : typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : '';
  return PAYMENT_ID.test(id) ? id : null;
}

function webhookUrl(): string | null {
  try {
    const url = new URL(process.env.NEXT_PUBLIC_APP_URL || 'https://cardapio.wzapflow.com.br');
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    return new URL('/api/webhooks/mercadopago', url.origin).href;
  } catch {
    return null;
  }
}

// Call only from the owner's explicit payment button after showing the plan and
// price. This issues a one-time Pix; it doesn't authorize a recurring payment.
// The cycle ID shown to the owner prevents refreshing or double-clicking from
// charging the subsequent cycle after confirmation.
export async function startQuotaPixRenewal(cycleId: string, plan: QuotaPlan): Promise<QuotaPixResult> {
  const owner = await getMe();
  if (owner?.source !== 'empresa' || owner.role !== 'admin' || owner.userId !== owner.empresaId ||
      !Number.isSafeInteger(owner.empresaId) || owner.empresaId <= 0) {
    return { ok: false, message: 'Só o titular da loja pode gerar o Pix da assinatura.' };
  }
  if (process.env.VERCEL_ENV !== 'production' || process.env.ZAPFLASH_QUOTA_PIX_ENABLED !== 'true') {
    return { ok: false, message: 'A renovação por Pix ainda não está disponível.' };
  }
  if (typeof cycleId !== 'string' || !PAYMENT_ID.test(cycleId) || !PLANS.has(plan)) {
    return { ok: false, message: 'Atualize o painel e confira o plano escolhido.' };
  }

  const token = getPlatformMpAccessToken();
  const notificationUrl = webhookUrl();
  if (!token || !notificationUrl) {
    return { ok: false, message: 'Não foi possível abrir o Pix agora. Tente novamente mais tarde.' };
  }

  try {
    const intent = await reserveQuotaPixIntent(owner.empresaId, cycleId, plan);
    let id = intent.existingPaymentId;
    if (!id) {
      const response = await fetch('https://api.mercadopago.com/v1/payments', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          'X-Idempotency-Key': intent.idempotencyKey,
        },
        body: JSON.stringify({
          transaction_amount: intent.amountCents / 100,
          description: `ZapFlash - renovação do plano ${plan}`,
          payment_method_id: 'pix',
          external_reference: intent.externalReference,
          payer: { email: intent.payerEmail },
          notification_url: notificationUrl,
        }),
        cache: 'no-store',
        signal: AbortSignal.timeout(8_000),
      });
      if (!response.ok) {
        return { ok: false, message: 'Não foi possível obter o Pix. Tente novamente pelo mesmo botão.' };
      }
      id = paymentId((await response.json())?.id);
    }
    if (!id || !PAYMENT_ID.test(id)) {
      return { ok: false, message: 'O Pix ainda não apareceu. Tente novamente pelo mesmo botão.' };
    }

    const payment = await fetchPlatformPayment(id);
    if (!payment || paymentId(payment.id) !== id || payment.external_reference !== intent.externalReference ||
        payment.payment_method_id !== 'pix' || payment.currency_id !== 'BRL' ||
        !exactQuotaPaymentAmount(payment.transaction_amount, intent.amountCents)) {
      return { ok: false, message: 'Não foi possível conferir o Pix. Tente novamente pelo mesmo botão.' };
    }

    const result = await applyPlatformQuotaPixPayment(payment);
    if (result === 'applied' || result === 'duplicate') {
      return {
        ok: true,
        status: 'paid',
        message: 'Pagamento confirmado. Se ainda houver saldo no ciclo atual, a renovação fica agendada para o encerramento dele.',
      };
    }
    if (result === 'terminal') {
      return { ok: false, message: 'Este Pix não está mais disponível. Você pode gerar outro pelo botão de renovação.' };
    }
    if (result !== 'pending' || !['pending', 'in_process'].includes(payment.status)) {
      return { ok: false, message: 'Não foi possível confirmar o estado deste Pix. Consulte a assinatura antes de tentar de novo.' };
    }
    const copyPaste: unknown = payment.point_of_interaction?.transaction_data?.qr_code;
    if (typeof copyPaste !== 'string' || copyPaste.length < 30 || copyPaste.length > 2048 ||
        !/^000201/.test(copyPaste)) {
      return { ok: false, message: 'O código Pix ainda não está disponível. Tente novamente pelo mesmo botão.' };
    }
    const expiresAt = typeof payment.date_of_expiration === 'string'
      && Number.isFinite(Date.parse(payment.date_of_expiration)) ? payment.date_of_expiration : null;
    if (expiresAt && Date.parse(expiresAt) <= Date.now()) {
      return { ok: false, message: 'O Pix venceu. Aguarde a confirmação do cancelamento antes de gerar outro.' };
    }
    return { ok: true, status: 'pending', copyPaste, expiresAt, amountCents: intent.amountCents };
  } catch {
    console.error('[QuotaPix] Falha ao preparar o pagamento da renovação');
    return { ok: false, message: 'Não foi possível preparar a renovação. Confira o ciclo no painel antes de tentar novamente.' };
  }
}
