import { findPublicMenuUrl, type ShareableCompany } from '@/lib/public-menu-link';

const MENU_PLACEHOLDER = '{LINK_CARDAPIO}';

export async function renderBotGreetingMessages(templates: string[], company: ShareableCompany) {
    const needsLink = templates.some((text) => text.includes(MENU_PLACEHOLDER));
    const url = needsLink ? await findPublicMenuUrl(company) : null;
    const missingMenuLink = needsLink && !url;
    const messages = templates.flatMap((text) => {
        if (missingMenuLink && text.includes(MENU_PLACEHOLDER)) return [];
        const legacyCompatible = text.replace(/\/loja\//g, '/menu/');
        return [url ? legacyCompatible.replaceAll(MENU_PLACEHOLDER, url) : legacyCompatible];
    });
    return { messages, missingMenuLink };
}
