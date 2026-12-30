'use server';

import { after } from 'next/server';
import { PARTNERSHIP_TRIAL_DAYS } from '@/lib/constants';
import { pg } from '@/lib/postgres';
import { createQuotaTrialCompany, isOrderQuotaEnabled } from '@/lib/order-quota-enrollment';
import bcrypt from 'bcryptjs';
import { encrypt } from '@/lib/session';
import { cookies } from 'next/headers';
import { AFFILIATE_COOKIE, captureAffiliateReferral } from '@/lib/affiliate-attribution';
import { createAssinatura } from '@/lib/assinaturas';
import { notifyNewCompany, notifyError } from '@/lib/discord';

async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 10);
}

interface TrialAccountData {
  email: string;
  nome: string;
  telefone: string;
  password: string;
}

/**
 * Cria conta gratuita do plano Parceria.
 */
export async function createTrialAccount(data: TrialAccountData) {
  try {
    const { email, nome, telefone, password } = data;
    
    if (!email || !nome || !telefone || !password) {
      return { success: false, error: 'Todos os campos sao obrigatorios' };
    }
    
    if (password.length < 6) {
      return { success: false, error: 'Senha deve ter no minimo 6 caracteres' };
    }
    
    const existingCompany = await pg.list('empresas', {
      where: { email },
      limit: 1,
    });
    
    if (existingCompany?.list?.length > 0) {
      return { success: false, error: 'Este email ja esta cadastrado. Faca login.' };
    }
    
    const hashedPassword = await hashPassword(password);
    
    const quotaTrial = isOrderQuotaEnabled() && process.env.ZAPFLASH_QUOTA_PIX_ENABLED === 'true';
    // Cria loja e ciclo juntos só na nova modalidade. O trial legado usa a nova duração apenas no cadastro.
    const empresa = quotaTrial
      ? await createQuotaTrialCompany({ email, hashedPassword, nome, telefone })
      : await pg.create<{ id: number }>('empresas', {
      email: email,
      senha_hash: hashedPassword,
      login: email,
      nome_admin: nome,
      nome_fantasia: nome,
      telefone_loja: telefone,
      nincho: 'Outros',
      instancia_evolution: '',
      planos: 'parceria',
      ativo: true,
    });
    
    if (!empresa?.id) {
      return { success: false, error: 'Erro ao criar conta' };
    }
    
    const empresaId = empresa.id;
    
    if (!quotaTrial) try {
      const hoje = new Date();
      const fimTrial = new Date(hoje);
      fimTrial.setDate(fimTrial.getDate() + PARTNERSHIP_TRIAL_DAYS);
      
      console.log('[TrialSignup] Criando assinatura para empresa_id:', empresaId);
      
      await createAssinatura({
        empresa_id: empresaId,
        plano: 'start',
        status: 'authorized',
        valor: 0,
        mp_subscription_id: `trial_${empresaId}_${Date.now()}`,
        mp_preapproval_plan_id: 'start',
        data_inicio: hoje.toISOString(),
        data_proxima_cobranca: fimTrial.toISOString(),
        cartao_ultimos_digitos: 'TRIA',
        cartao_bandeira: 'TRIA',
      });
      
      console.log('[TrialSignup] Assinatura trial criada com sucesso');
    } catch (subError: any) {
      console.error('[TrialSignup] ERRO ao criar assinatura');
      console.log('[TrialSignup] Continuando sem assinatura - usuario pode assinar depois');
    }
    
    const session = await encrypt({
      userId: empresaId,
      email: email,
      empresaId,
      nome: nome,
      onboarded: false,
      controle_estoque: false,
      role: 'admin',
      source: 'empresa',
      bloqueado: false,
      plano: 'parceria',
    });
    
    const cookieStore = await cookies();
    await captureAffiliateReferral({ empresaId, kind: 'trial', visit: cookieStore.get?.(AFFILIATE_COOKIE)?.value });
    const isProduction = process.env.NODE_ENV === 'production';
    cookieStore.set('session', session, {
      httpOnly: true,
      secure: isProduction,
      sameSite: 'lax',
      maxAge: 60 * 60 * 24,
      path: '/',
    });
    
    // Notificações externas não devem atrasar a entrada do cliente no tutorial.
    // A senha nunca é enviada por WhatsApp; o usuário acabou de defini-la no cadastro.
    after(async () => {
      const welcomeTask = import('@/lib/whatsapp')
        .then(({ sendTrialWelcomeMessage }) => sendTrialWelcomeMessage(telefone, nome, email, quotaTrial, empresaId))
        .catch((waError) => {
          console.error('[TrialSignup] Erro ao enviar WhatsApp de boas-vindas');
        });

      const discordTask = notifyNewCompany({
        empresaId,
        nomeFantasia: nome,
        email,
        telefone,
        plano: 'Trial - Parceria',
      }).catch((discordError) => {
        console.error('[TrialSignup] Erro ao notificar Discord');
      });

      await Promise.all([welcomeTask, discordTask]);
    });
    
    return {
      success: true,
      empresaId,
      email,
      nome,
      plano: 'parceria',
    };
    
  } catch (error: any) {
    console.error('[TrialSignup] Erro');
    
    // Notificar erro no Discord
    await notifyError({
      titulo: 'Erro ao Criar Conta Trial',
      erro: 'Falha ao criar conta trial',
      local: 'createTrialAccount (signup-trial.ts)',
    });
    
    return { success: false, error: 'Erro ao criar conta' };
  }
}
