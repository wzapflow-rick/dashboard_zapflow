// Probe only the existing Payments API contract used by startQuotaPixRenewal.
// Never import app/.env or fall back to a production credential. Does not run by
// default, uses no dashboard or production callback, and never prints secrets/QR.
const MERCADO_PAGO = 'https://api.mercadopago.com/v1/payments';
const TEST_TOKEN = /^TEST-[A-Za-z0-9-]{20,200}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PAYMENT_ID = /^\d{1,20}$/;
const KNOWN_STATUS = new Set(['approved', 'pending', 'in_process', 'cancelled', 'rejected', 'refunded', 'charged_back']);

function idOf(value) {
  const id = typeof value === 'string' ? value :
    typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : '';
  return PAYMENT_ID.test(id) ? id : null;
}

function requireSandbox(info, paymentId, reference) {
  if (info?.live_mode !== false || idOf(info.id) !== paymentId ||
      info.payment_method_id !== 'pix' || info.currency_id !== 'BRL' ||
      info.transaction_amount !== 29.90 || info.external_reference !== reference) {
    throw new Error('Mercado Pago não confirmou live_mode=false ou os dados do Pix de teste não batem.');
  }
}

function summarize(payment) {
  return {
    ambiente: 'teste_confirmado',
    status: KNOWN_STATUS.has(payment.status) ? payment.status : 'outro',
    pixCopiaEColaPresente: typeof payment.point_of_interaction?.transaction_data?.qr_code === 'string'
      && /^000201/.test(payment.point_of_interaction.transaction_data.qr_code),
  };
}

export async function runProbe(env, request = fetch) {
  if (env.ZF_RUN_MP_PIX_SANDBOX !== '1') return { ambiente: 'sem_requisição' };
  const token = env.MP_PIX_SANDBOX_TOKEN || '';
  if (!TEST_TOKEN.test(token)) {
    throw new Error('Teste bloqueado: use uma credencial TEST- explicitamente obtida da seção Teste. APP_USR não distingue Teste de Produção.');
  }

  const key = env.MP_PIX_SANDBOX_REQUEST_ID || '';
  if (!UUID.test(key)) throw new Error('Informe um UUID v4 estável para o teste, reutilizado em todas as tentativas.');
  const mode = env.MP_PIX_SANDBOX_MODE || 'create';
  if (mode !== 'create' && mode !== 'read') throw new Error('Modo inválido.');
  const baseHeaders = { Authorization: 'Bearer ' + token };
  const reference = 'zfquota_sandbox_' + key;
  const send = (url, options) => request(url, { ...options, signal: AbortSignal.timeout(8_000), redirect: 'error' });

  async function read(payId) {
    const result = await send(MERCADO_PAGO + '/' + payId, { headers: baseHeaders });
    if (!result.ok) return { http: result.status, etapa: 'consulta_api' };
    const payment = await result.json();
    requireSandbox(payment, payId, reference);
    return summarize(payment);
  }

  if (mode === 'read') {
    const payId = idOf(env.MP_PIX_SANDBOX_PAYMENT_ID);
    if (!payId) throw new Error('Informe apenas o ID numérico do pagamento de teste.');
    return read(payId);
  }

  const result = await send(MERCADO_PAGO, {
    method: 'POST',
    headers: { ...baseHeaders, 'Content-Type': 'application/json', 'X-Idempotency-Key': key },
    body: JSON.stringify({
      transaction_amount: 29.90,
      description: 'ZapFlash - teste isolado Pix avulso (sem dinheiro real)',
      payment_method_id: 'pix',
      external_reference: reference,
      payer: { email: 'test_payer@example.com' },
    }),
  });
  if (!result.ok) {
    const error = await result.json().catch(() => null);
    const safeCode = value => typeof value === 'string' && /^[a-z0-9_.-]{1,48}$/i.test(value) &&
      !/^(TEST-|APP_USR-)/i.test(value) ? value : undefined;
    return { http: result.status, etapa: 'criação_api', categoria: safeCode(error?.error),
      causas: Array.isArray(error?.cause) ? error.cause.slice(0, 5).map(e => safeCode(String(e?.code ?? ''))).filter(Boolean) : [] };
  }
  const payment = await result.json();
  const payId = idOf(payment?.id);
  if (!payId) throw new Error('A resposta do Mercado Pago não incluiu um ID válido.');
  requireSandbox(payment, payId, reference);
  return { criacao: summarize(payment), consulta: await read(payId) };
}

if (process.argv[1] && new URL(import.meta.url).pathname === process.argv[1]) {
  try {
    console.log(JSON.stringify(await runProbe(process.env)));
  } catch (error) {
    // Do not print arbitrary network/SDK errors: they can contain request headers.
    const msg = error instanceof Error ? error.message : '';
    console.error(/^(Teste bloqueado:|Informe |Modo inválido\.|Mercado Pago não confirmou|A resposta do Mercado Pago)/.test(msg)
      ? msg : 'Não foi possível concluir a verificação isolada.');
    process.exitCode = 1;
  }
}
