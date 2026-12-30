'use server';

import { pg } from '@/lib/postgres';
import { getPlatformMpAccessToken } from '@/lib/mercadopago-token';
import db from '@/lib/db';
import { 
  SUBSCRIPTION_PLANS,
  type SubscriptionPlanId
} from '@/lib/constants';
import bcrypt from 'bcryptjs';
import { encrypt } from '@/lib/session';
import { cookies } from 'next/headers';
import { AFFILIATE_COOKIE, rememberAffiliateCheckout, captureAffiliateReferral, recordAffiliatePayment, collectedCardAmount } from '@/lib/affiliate-attribution';
import { v4 as uuidv4 } from 'uuid';
import { setupEvolutionInstance } from '@/lib/evolution';
import { createTrialAccount as createCanonicalTrialAccount } from '@/app/actions/signup-trial';
import { registrarLeadDoCadastro } from '@/lib/funil-leads';
import { getVerifiedSubscriptionCard, type VerifiedSubscriptionCard } from '@/lib/subscription-card-metadata';
import { getSignupPasswordHint } from '@/lib/signup-password-hint';
import { isQuotaDirectStartEnabled } from '@/lib/quota-start-acquisition';
import { matchesSignupCardReference, signupCardReference } from '@/lib/signup-card-reference';

// Helper para hash de senha
function hashPassword(password: string): string {
  return bcrypt.hashSync(password, 10);
}

const MP_ACCESS_TOKEN = getPlatformMpAccessToken();

// ============================================================
// TIPOS
// ============================================================

interface CheckoutData {
  email: string;
  nome: string;
  telefone: string;
  plano: SubscriptionPlanId;
}

interface PendingSignup {
  id: number;
  token: string;
  email: string;
  nome: string;
  telefone: string;
  plano: string;
  mp_payment_id?: string;
  mp_subscription_id?: string;
  paymentConfirmed?: boolean;
  status: 'pending' | 'completed' | 'expired';
  criado_em: string;
  expira_em: string;
}

// ============================================================
// CRIAR SESSAO DE CHECKOUT
// ============================================================

const CARD_CHECKOUT_UNAVAILABLE = 'Não foi possível abrir o checkout de cartão. Tente novamente ou escolha Pix.';

const PIX_CHECKOUT_UNAVAILABLE = 'Não foi possível abrir o pagamento por Pix. Tente novamente em instantes.';

function parseCheckoutUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

function parseCardCheckoutResponse(data: unknown): { id: string | null; checkoutUrl: string | null } {
  if (!data || typeof data !== 'object') return { id: null, checkoutUrl: null };
  const { id, init_point } = data as { id?: unknown; init_point?: unknown };
  const providerId = typeof id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(id) ? id : null;
  return { id: providerId, checkoutUrl: parseCheckoutUrl(init_point) };
}

async function cancelUnlinkedCardCheckout(subscriptionId: string) {
  try {
    const response = await fetch(`https://api.mercadopago.com/preapproval/${encodeURIComponent(subscriptionId)}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${MP_ACCESS_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'canceled' }),
    });
    if (!response.ok) console.warn('[Signup] Checkout sem vínculo não cancelado:', response.status);
  } catch {
    console.warn('[Signup] Não foi possível cancelar o checkout sem vínculo');
  }
}

export async function createCheckoutSession(data: CheckoutData) {
  if (typeof data?.plano === 'string' && data.plano.trim().toLowerCase() === 'start' && isQuotaDirectStartEnabled()) return {success:false,error:'Inicie o plano Start pelo Pix na página de cadastro.'};
  try {
    const { nome, telefone, plano } = data;
    const email = typeof data.email === 'string' ? data.email.trim() : '';

    if (!email || !nome || !telefone || !plano) {
      return { success: false, error: 'Todos os campos sao obrigatorios' };
    }
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return { success: false, error: 'Confira o e-mail informado e tente novamente.' };
    }

    const existingCompany = await pg.list('empresas', { where: { email }, limit: 1 });
    if (existingCompany?.list?.length > 0) {
      return { success: false, error: 'Este email ja esta cadastrado. Faca login.' };
    }

    const planKey = plano.toUpperCase() as keyof typeof SUBSCRIPTION_PLANS;
    const planData = SUBSCRIPTION_PLANS[planKey];
    if (!planData || planData.id === 'iniciante') {
      return { success: false, error: 'Plano invalido' };
    }

    const token = uuidv4();
    const baseUrl = process.env.NEXT_PUBLIC_BASE_URL || 'https://cardapio.wzapflow.com.br';
    const backUrl = new URL(`/ativar/${encodeURIComponent(token)}`, baseUrl);
    if (backUrl.protocol !== 'https:' || backUrl.username || backUrl.password) {
      console.error('[Signup] Origem inválida para retorno da assinatura');
      return { success: false, error: CARD_CHECKOUT_UNAVAILABLE };
    }

    const preference = {
      reason: `ZapFlash - Plano ${planData.name}`,
      auto_recurring: {
        frequency: 1,
        frequency_type: 'months',
        transaction_amount: planData.price,
        currency_id: 'BRL',
      },
      back_url: backUrl.href,
      external_reference: signupCardReference(token),
      payer_email: email,
      status: 'pending',
    };

    const response = await fetch('https://api.mercadopago.com/preapproval', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${MP_ACCESS_TOKEN}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(preference),
    });

    if (!response.ok) {
      const providerError = await response.json().catch(() => null);
      const code = providerError?.code === 'invalid_field_content' ? 'invalid_field_content' : 'rejected';
      console.error('[Signup] Mercado Pago recusou o checkout de cartão:', response.status, code);
      return { success: false, error: CARD_CHECKOUT_UNAVAILABLE };
    }

    const { id, checkoutUrl } = parseCardCheckoutResponse(await response.json().catch(() => null));
    if (!id || !checkoutUrl) {
      if (id) await cancelUnlinkedCardCheckout(id);
      console.error('[Signup] Checkout de cartão sem ID ou link válido');
      return { success: false, error: CARD_CHECKOUT_UNAVAILABLE };
    }

    // Salva o vínculo antes de devolver o checkout. A página de ativação
    // consulta o estado real desta assinatura já vinculada na API do Mercado Pago.
    const pendingSignup = await createPendingSignup({
      token, email, nome, telefone, plano, mp_subscription_id: id,
    });
    if (!pendingSignup) {
      await cancelUnlinkedCardCheckout(id);
      return { success: false, error: 'Não foi possível preparar sua ativação. Tente novamente.' };
    }

    await rememberAffiliateCheckout((await cookies()).get?.(AFFILIATE_COOKIE)?.value, token);
    return { success: true, initPoint: checkoutUrl, token, tipo: 'cartao' };
  } catch {
    console.error('[Signup] Erro ao iniciar checkout de cartão');
    return { success: false, error: CARD_CHECKOUT_UNAVAILABLE };
  }
}

// ============================================================
// CRIAR CHECKOUT PIX (PAGAMENTO UNICO MENSAL)
// ============================================================

export async function createPixCheckoutSession(data: CheckoutData) {
  if (typeof data?.plano === 'string' && data.plano.trim().toLowerCase() === 'start' && isQuotaDirectStartEnabled()) return {success:false,error:'Inicie o plano Start pelo Pix na página de cadastro.'};
  
  try {
    const { email, nome, telefone, plano } = data;
    
    if (!email || !nome || !telefone || !plano) {
      return { success: false, error: 'Todos os campos sao obrigatorios' };
    }
    
    const existingCompany = await pg.list('empresas', {
      where: { email },
      limit: 1,
    });
    
    if (existingCompany?.list?.length > 0) {
      return { success: false, error: 'Este email ja esta cadastrado. Faca login.' };
    }
    
    const planKey = plano.toUpperCase() as keyof typeof SUBSCRIPTION_PLANS;
    const planData = SUBSCRIPTION_PLANS[planKey];
    
    if (!planData || planData.id === 'iniciante') {
      return { success: false, error: 'Plano invalido' };
    }
    
    const token = uuidv4();
    
    const externalReference = JSON.stringify({
      token,
      email,
      nome,
      telefone,
      plano,
      tipo: 'pix',
    });
    
    const baseUrl = process.env.NEXT_PUBLIC_BASE_URL || 'https://cardapio.wzapflow.com.br';
    
    const preference = {
      items: [
        {
          title: `ZapFlash - Plano ${planData.name}`,
          quantity: 1,
          unit_price: planData.price,
          currency_id: 'BRL',
        },
      ],
      payer: {
        email: email,
        first_name: nome,
      },
      payment_methods: {
        excluded_payment_types: [
          { id: 'credit_card' },
          { id: 'debit_card' },
          { id: 'ticket' },
        ],
        default_payment_method_id: 'pix',
      },
      external_reference: externalReference,
      back_urls: {
        success: `${baseUrl}/ativar/${token}`,
        failure: `${baseUrl}/?payment=failure`,
        pending: `${baseUrl}/?payment=pending`,
      },
      auto_return: 'approved',
      notification_url: `${baseUrl}/api/webhooks/mercadopago`,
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
      console.error('[Signup] Mercado Pago recusou o checkout Pix:', response.status);
      return { success: false, error: PIX_CHECKOUT_UNAVAILABLE };
    }
    
    const mpData = await response.json().catch(() => null) as { init_point?: unknown } | null;
    const link = mpData?.init_point;
    const checkoutUrl = typeof link === 'string' && /^https:\/\/[^/\\\s]/i.test(link.trim())
      ? parseCheckoutUrl(link)
      : null;
    if (!checkoutUrl) {
      console.warn('[Signup] Mercado Pago não devolveu um link válido para o checkout Pix');
      return { success: false, error: PIX_CHECKOUT_UNAVAILABLE };
    }
    
    await rememberAffiliateCheckout((await cookies()).get?.(AFFILIATE_COOKIE)?.value, token);
    return {
      success: true,
      initPoint: checkoutUrl,
      token,
      tipo: 'pix',
    };
    
  } catch {
    console.error('[Signup] Erro PIX');
    return { success: false, error: PIX_CHECKOUT_UNAVAILABLE };
  }
}

// ============================================================
// COMPATIBILIDADE COM CHAMADAS LEGADAS DO CADASTRO TRIAL
// ============================================================

/**
 * Mantém a assinatura antiga (campo "senha") e encaminha para a ação oficial
 * usada pelo cadastro atual, evitando duas implementações divergentes.
 */
export async function createTrialAccount(data: {
  email: string;
  nome: string;
  telefone: string;
  senha: string;
}) {
  return createCanonicalTrialAccount({
    email: data.email,
    nome: data.nome,
    telefone: data.telefone,
    password: data.senha,
  });
}

// ============================================================
// CRIAR PENDING SIGNUP (chamado pelo webhook)
// ============================================================

export async function createPendingSignup(data: {
  token: string;
  email: string;
  nome: string;
  telefone: string;
  plano: string;
  mp_payment_id?: string;
  mp_subscription_id?: string;
}) {
  try {
    const expiraEm = new Date();
    expiraEm.setHours(expiraEm.getHours() + 24);
    
    const signup = await pg.create('pending_signups', {
      token: data.token,
      email: data.email,
      nome: data.nome,
      telefone: data.telefone,
      plano: data.plano,
      mp_payment_id: data.mp_payment_id || null,
      mp_subscription_id: data.mp_subscription_id || null,
      status: 'pending',
      expira_em: expiraEm.toISOString(),
    });
    
    await registrarLeadDoCadastro({ telefone: data.telefone, nome: data.nome });
    
    return signup;
  } catch (error) {
    console.error('[Signup] Erro ao criar pending signup');
    return null;
  }
}

// ============================================================
// BUSCAR PENDING SIGNUP
// ============================================================

async function readPendingSignup(token: string): Promise<{ signup: PendingSignup; card: VerifiedSubscriptionCard | null; collected?: number } | null> {
  try {
    if (!token) {
      return null;
    }

    const result = await pg.list('pending_signups', {
      where: { token },
      limit: 1,
    });

    const signup = result?.list?.[0] as unknown as PendingSignup | undefined;

    if (!signup) {
      return null;
    }

    const expiraEm = new Date(signup.expira_em as string);
    const signupId = signup.id as number;

    if (expiraEm < new Date()) {
      await pg.update('pending_signups', signupId, { status: 'expired' });
      return null;
    }

    if (signup.status === 'completed') {
      return null;
    }

    // PIX só cria esse registro depois do pagamento aprovado. Links internos
    // do painel também não têm assinatura MP; nesses casos a regra existente vale.
    // Para checkout por cartão, confirmamos pelo recurso oficial antes de liberar
    // a criação da conta.
    if (!signup.mp_subscription_id) {
      return { signup: { ...signup, paymentConfirmed: true }, card: null };
    }

    let paymentConfirmed = false;
    let card: VerifiedSubscriptionCard | null = null;
    let collected = 0;
    try {
      const response = await fetch(
        `https://api.mercadopago.com/preapproval/${encodeURIComponent(signup.mp_subscription_id)}`,
        {
          headers: { Authorization: `Bearer ${MP_ACCESS_TOKEN}` },
          cache: 'no-store',
        }
      );

      if (response.ok) {
        const subscription = await response.json();
        paymentConfirmed =
          subscription?.status === 'authorized' &&
          (typeof subscription.id !== 'string' || subscription.id === signup.mp_subscription_id) &&
          matchesSignupCardReference(subscription.external_reference, signup);
        if (paymentConfirmed) { card = getVerifiedSubscriptionCard(subscription); collected = collectedCardAmount(subscription.summarized); }
      } else {
        console.warn('[Signup] Mercado Pago ainda não confirmou a assinatura:', response.status);
      }
    } catch (paymentError) {
      // Falha temporária da API não invalida o link; a pessoa pode verificar de novo.
      console.error('[Signup] Erro ao verificar assinatura do Mercado Pago');
    }

    return { signup: { ...signup, paymentConfirmed }, card, collected };
  } catch (error) {
    console.error('[Signup] Erro ao buscar pending signup');
    return null;
  }
}

export async function getPendingSignup(token: string): Promise<PendingSignup | null> {
  // A página só precisa do cadastro, não dos detalhes do meio de pagamento.
  return (await readPendingSignup(token))?.signup ?? null;
}

// ============================================================
// COMPLETAR SIGNUP (criar conta)
// ============================================================

export async function completeSignup(token: string, password: string) {
  try {
    const pending = await readPendingSignup(token);
    
    if (!pending) {
      return { success: false, error: 'Link invalido ou expirado' };
    }

    const { signup, card, collected } = pending;
    if (signup.mp_subscription_id && !signup.paymentConfirmed) {
      return {
        success: false,
        error: 'Pagamento ainda não confirmado. Aguarde alguns instantes e verifique novamente.',
      };
    }
    
    if (!password || password.length < 6) {
      return { success: false, error: 'Senha deve ter no minimo 6 caracteres' };
    }
    
    const hashedPassword = hashPassword(password);

    // Empresas criadas pelo painel admin com link de ativacao ja existem, so
    // falta a senha. Nesse caso apenas ativamos a conta, sem criar outra.
    const existente = await db.query(
      `SELECT id FROM empresas
       WHERE lower(email) = lower($1) AND senha_hash IS NULL
       ORDER BY id DESC LIMIT 1`,
      [signup.email]
    );
    const empresaExistenteId = existente.rows[0]?.id as number | undefined;

    if (empresaExistenteId) {
      await db.query(
        `UPDATE empresas SET senha_hash = $1, login = $2, updated_at = NOW() WHERE id = $3`,
        [hashedPassword, signup.email, empresaExistenteId]
      );
      await pg.update('pending_signups', signup.id, { status: 'completed' });

      const session = await encrypt({
        userId: empresaExistenteId,
        email: signup.email,
        empresaId: empresaExistenteId,
        nome: signup.nome,
        onboarded: false,
        controle_estoque: false,
        role: 'admin',
        source: 'empresa',
        bloqueado: false,
      });
      const cookieStore = await cookies();
      cookieStore.set('session', session, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        maxAge: 60 * 60 * 24,
        path: '/',
      });

      return {
        success: true,
        empresaId: empresaExistenteId,
        email: signup.email,
        nome: signup.nome,
        plano: signup.plano,
      };
    }
    
    const empresa = await pg.create('empresas', {
      email: signup.email,
      senha_hash: hashedPassword,
      login: signup.email,
      nome_admin: signup.nome,
      nome_fantasia: signup.nome,
      telefone_loja: signup.telefone,
      nincho: 'Outros',
      instancia_evolution: '',
      planos: signup.plano,
      ativo: true,
    }) as any;
    
    if (!empresa?.id) {
      return { success: false, error: 'Erro ao criar conta' };
    }
    
    const empresaId = empresa.id;
    await captureAffiliateReferral({ empresaId, kind: 'paid_checkout', token });
    if (collected) await recordAffiliatePayment(empresaId, 'card', collected);
    
    try {
        const planKey = signup.plano.toUpperCase() as keyof typeof SUBSCRIPTION_PLANS;
        const planData = SUBSCRIPTION_PLANS[planKey];
        
        const hoje = new Date();
        const proximaCobranca = new Date(hoje);
        proximaCobranca.setDate(proximaCobranca.getDate() + 30);
        
        console.log('[v0] Criando assinatura via SQL direto para empresa:', empresaId);
        
        const plano = signup.plano || 'start';
        const valor = planData?.price || 0;
        const paidByPix = !signup.mp_subscription_id && Boolean(signup.mp_payment_id);
        const mpSubscriptionId = signup.mp_subscription_id || signup.mp_payment_id || null;
        
        await db.query(`
          INSERT INTO assinaturas (
            empresa_id, plano, status, valor, 
            mp_subscription_id, mp_preapproval_plan_id,
            data_inicio, data_proxima_cobranca,
            cartao_ultimos_digitos, cartao_bandeira,
            created_at, updated_at
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, NOW(), NOW())
        `, [
          empresaId,
          plano,
          'authorized',
          valor,
          mpSubscriptionId,
          plano,
          hoje.toISOString(),
          proximaCobranca.toISOString(),
          paidByPix ? 'PIX' : card?.lastFour ?? null,
          paidByPix ? 'PIX' : card?.brand ?? null
        ]);
        
        console.log('[v0] Assinatura criada com sucesso via SQL');
    } catch (subError) {
      console.error('[Signup] Erro ao criar assinatura (não bloqueante)');
    }
    
    // Criar instancia Evolution automaticamente
    try {
      console.log('[Signup] Criando instancia Evolution para empresa:', empresaId);
      const evolutionResult = await setupEvolutionInstance(empresaId);
      
      if (evolutionResult.error) {
        console.error('[Signup] Erro ao criar instancia Evolution');
      } else {
        // Atualizar empresa com o nome da instancia
        await pg.update('empresas', empresaId, {
          instancia_evolution: evolutionResult.instanceName
        });
        console.log('[Signup] Instancia Evolution criada:', evolutionResult.instanceName, 
          'webhook:', evolutionResult.webhookConfigured ? 'configurado' : 'pendente');
      }
    } catch (evoError) {
      console.error('[Signup] Erro ao configurar Evolution');
      // Nao bloqueia o cadastro se falhar
    }
    
    await pg.update('pending_signups', signup.id, {
      status: 'completed',
    });
    
    const session = await encrypt({
      userId: empresaId,
      email: signup.email,
      empresaId,
      nome: signup.nome,
      onboarded: false,
      controle_estoque: false,
      role: 'admin',
      source: 'empresa',
      bloqueado: false,
    });
    
    const cookieStore = await cookies();
    const isProduction = process.env.NODE_ENV === 'production';
    cookieStore.set('session', session, {
      httpOnly: true,
      secure: isProduction,
      sameSite: 'lax',
      maxAge: 60 * 60 * 24,
      path: '/',
    });
    
    try {
      const { sendWelcomeMessage } = await import('@/lib/whatsapp');
      const passwordHint = getSignupPasswordHint(password);
      await sendWelcomeMessage(signup.telefone, signup.nome, signup.email, signup.plano, passwordHint, empresaId);
    } catch (waError) {
      console.error('[Signup] Erro ao enviar WhatsApp de boas-vindas');
    }
    
    return {
      success: true,
      empresaId,
      email: signup.email,
      nome: signup.nome,
      plano: signup.plano,
    };
    
  } catch (error: any) {
    console.error('[Signup] Erro ao completar');
    return { success: false, error: 'Erro ao criar conta' };
  }
}
