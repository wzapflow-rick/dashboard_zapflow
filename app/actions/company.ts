'use server';

import { revalidatePath } from 'next/cache';
import { cookies } from 'next/headers';
import { encrypt, decrypt } from '@/lib/session';
import { getMe, requireAdmin } from '@/lib/session-server';
import { CompanyUpdateSchema } from '@/lib/validations';
import { pg } from '@/lib/postgres';
import { updateStorePaymentSettings } from '@/lib/store-payment-settings';
import { EMPRESAS_TABLE, CONFIGURACOES_LOJA_TABLE } from '@/lib/tables';

/**
 * Busca detalhes da empresa, incluindo a logo da tabela de configurações extras.
 */
export async function getCompanyDetails() {
    try {
        const user = await getMe();
        console.log('[v0] getCompanyDetails - user:', user?.empresaId);
        if (!user?.empresaId) throw new Error('Não autorizado');

        const [company, extraConfig] = await Promise.all([
            pg.findById(EMPRESAS_TABLE, user.empresaId) as Promise<any>,
            pg.findOne(CONFIGURACOES_LOJA_TABLE, {
                where: { empresa_id: user.empresaId }
            }) as Promise<any>
        ]);

        console.log('[v0] getCompanyDetails - company:', company?.id, company?.nome_fantasia);
        console.log('[v0] getCompanyDetails - extraConfig:', extraConfig);

        if (company) {
            company.logo = extraConfig?.logo || company.logo || null;
            company.banner = extraConfig?.banner || company.banner || null;
        }

        return company;
    } catch (error) {
        console.error('[v0] API Error (getCompanyDetails):', error);
        return null;
    }
}

/**
 * Carrega apenas os campos necessários para iniciar a jornada de configuração.
 * Mantém dados internos da empresa fora da resposta serializada para o navegador.
 */
export async function getOnboardingCompany() {
    try {
        const user = await getMe();
        if (!user?.empresaId) return null;

        const company = await pg.findById(EMPRESAS_TABLE, user.empresaId) as any;
        if (!company?.id) return null;

        return {
            id: company.id,
            nome_fantasia: company.nome_fantasia || '',
            nincho: company.nincho || '',
            planos: company.planos || company.plano || 'start',
        };
    } catch (error) {
        console.error('[Onboarding] Erro ao carregar dados básicos da loja:', error);
        return null;
    }
}

/**
 * Atualiza os dados da empresa e a logo.
 * Também atualiza a sessão JWT para refletir mudanças no nome da unidade.
 */
export async function updateCompany(data: any) {
    try {
        const user = await requireAdmin();

        const fields = Object.keys(data);
        const paymentFields = ['pagamento_integrado', 'aceita_dinheiro'];
        if (fields.some(field => paymentFields.includes(field))) {
            if (fields.some(field => !paymentFields.includes(field) || typeof data[field] !== 'boolean')) {
                return { success: false, error: 'Altere as opções de pagamento separadamente e selecione valores válidos.' };
            }

            const saved = await updateStorePaymentSettings(user.empresaId, data);
            if (saved.success) {
                revalidatePath('/dashboard/settings');
                revalidatePath('/menu/[slug]', 'page');
            }
            return saved;
        }

        // 1. Separar dados da logo e banner para a nova tabela
        const { logo, banner, ...companyData } = data;

        // 2. Atualizar dados principais da empresa
        const payload = {
            id: user.empresaId,
            ...companyData
        };

        const updatedData = await pg.update(EMPRESAS_TABLE, payload) as any;

        // 3. Persistir a logo e banner na tabela dedicada
        if (logo !== undefined || banner !== undefined) {
            const extraConfig = await pg.findOne(CONFIGURACOES_LOJA_TABLE, {
                where: { empresa_id: user.empresaId }
            }) as any;

            const updatePayload: any = {};
            if (logo !== undefined) updatePayload.logo = logo;
            if (banner !== undefined) updatePayload.banner = banner;

            if (extraConfig) {
                await pg.update(CONFIGURACOES_LOJA_TABLE, {
                    id: extraConfig.id,
                    ...updatePayload
                });
            } else {
                // Gerar ID manualmente (tabela nao usa SERIAL)
                const maxIdResult: any = await pg.query(
                    `SELECT COALESCE(MAX(id), 0) + 1 as max_id FROM ${CONFIGURACOES_LOJA_TABLE}`
                );
                const newId = maxIdResult?.rows?.[0]?.max_id || maxIdResult?.[0]?.max_id || 1;
                
                await pg.create(CONFIGURACOES_LOJA_TABLE, {
                    id: newId,
                    empresa_id: user.empresaId,
                    ...updatePayload
                });
            }
            
            // Garante que o retorno tenha os dados atualizados
            if (logo !== undefined) updatedData.logo = logo;
            if (banner !== undefined) updatedData.banner = banner;
        }

        // 4. Atualizar a sessão se o nome fantasia mudou
        if (companyData.nome_fantasia) {
            const sessionCookie = (await cookies()).get('session')?.value;
            if (sessionCookie) {
                const payloadSession = await decrypt(sessionCookie);
                if (payloadSession) {
                    const newSession = await encrypt({
                        ...payloadSession,
                        nome: companyData.nome_fantasia
                    });
                    
                    const isProduction = process.env.NODE_ENV === 'production';
                    (await cookies()).set('session', newSession, {
                        expires: new Date(Date.now() + 24 * 60 * 60 * 1000),
                        httpOnly: true,
                        secure: isProduction,
                        sameSite: 'lax',
                        path: '/',
                    });
                }
            }
        }

        revalidatePath('/dashboard/settings');
        revalidatePath('/dashboard/marketing');
        
        return updatedData;
    } catch (error: any) {
        console.error('API Error (updateCompany):', error);
        throw new Error(error.message || 'Erro ao atualizar dados da empresa');
    }
}
