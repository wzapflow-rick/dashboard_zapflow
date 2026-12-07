'use server';

import { pg } from '@/lib/postgres';
import { getMe } from '@/lib/session-server';
import { EMPRESAS_TABLE } from '@/lib/tables';
import { resolvePublicMenuCompany } from '@/lib/public-menu-company';

const PUBLIC_MENU_ORIGIN = 'https://cardapio.wzapflow.com.br';
const SAFE_SLUG = /^[\p{L}\p{N}_-]+$/u;

type ShareableCompany = {
    id: number;
    slug?: string | null;
    instancia_evolution?: string | null;
    nome_fantasia?: string | null;
    nome?: string | null;
};

export async function getMyPublicMenuLink(): Promise<{ url: string; nome: string } | null> {
    try {
        const me = await getMe();
        if (!me?.empresaId) return null;
        const company = await pg.findById<ShareableCompany>(EMPRESAS_TABLE, me.empresaId);
        if (!company || String(company.id) !== String(me.empresaId)) return null;

        // Slug oficial, ou alternativa que não depende de renomear a loja/usuário.
        const candidates = new Set([company.slug?.trim(), String(company.id), company.instancia_evolution?.trim()]);
        for (const candidate of candidates) {
            if (!candidate || !SAFE_SLUG.test(candidate)) continue;
            const slug = encodeURIComponent(candidate);
            const resolved = await resolvePublicMenuCompany(slug, true);
            if (resolved && String(resolved.id) === String(company.id)) {
                return {
                    url: `${PUBLIC_MENU_ORIGIN}/menu/${slug}`,
                    nome: company.nome_fantasia?.trim() || company.nome?.trim() || 'Minha loja',
                };
            }
        }
        return null;
    } catch (error) {
        console.error('[Divulgação] Não foi possível localizar o link do cardápio:', error);
        return null;
    }
}
