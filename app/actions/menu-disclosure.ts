'use server';

import { pg } from '@/lib/postgres';
import { getMe } from '@/lib/session-server';
import { EMPRESAS_TABLE } from '@/lib/tables';
import { findPublicMenuUrl, type ShareableCompany } from '@/lib/public-menu-link';

export async function getMyPublicMenuLink(): Promise<{ url: string; nome: string } | null> {
    try {
        const me = await getMe();
        if (!me?.empresaId) return null;
        const company = await pg.findById<ShareableCompany>(EMPRESAS_TABLE, me.empresaId);
        if (!company || String(company.id) !== String(me.empresaId)) return null;

        const url = await findPublicMenuUrl(company);
        return url ? {
            url,
            nome: company.nome_fantasia?.trim() || company.nome?.trim() || 'Minha loja',
        } : null;
    } catch (error) {
        console.error('[Divulgação] Não foi possível localizar o link do cardápio:', error);
        return null;
    }
}
