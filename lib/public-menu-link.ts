import { resolvePublicMenuCompany } from '@/lib/public-menu-company';

const PUBLIC_MENU_ORIGIN = 'https://cardapio.wzapflow.com.br';
const SAFE_SLUG = /^[\p{L}\p{N}_-]+$/u;

export type ShareableCompany = {
    id: number;
    slug?: string | null;
    instancia_evolution?: string | null;
    nome_fantasia?: string | null;
    nome?: string | null;
};

/** Divulga apenas um endereço que a rota pública resolve para a própria loja. */
export async function findPublicMenuUrl(company: ShareableCompany): Promise<string | null> {
    const candidates = new Set([company.slug?.trim(), String(company.id), company.instancia_evolution?.trim()]);
    for (const candidate of candidates) {
        if (!candidate || !SAFE_SLUG.test(candidate)) continue;
        const slug = encodeURIComponent(candidate);
        const resolved = await resolvePublicMenuCompany(slug, true);
        if (resolved && String(resolved.id) === String(company.id)) {
            return `${PUBLIC_MENU_ORIGIN}/menu/${slug}`;
        }
    }
    return null;
}
