import { normalizeCheckoutPhone } from '@/lib/public-checkout-contact';

export function customerPhoneIdentity(value: unknown) {
    if (typeof value !== 'string') return null;
    const input = value.trim();
    if (!/^\+?[\d().\s-]+$/.test(input)) return null;
    const digits = input.replace(/\D/g, '');
    if (digits.length < 10 || digits.length > 15 || /^([0-9])\1+$/.test(digits)) return null;

    const brazilian = normalizeCheckoutPhone(input);
    if (brazilian) {
        return { key: brazilian, stored: brazilian, digits: brazilian, explicitCountry: false, alternate: `55${brazilian}` };
    }

    // Números não brasileiros só variam pela máscara. Não inferir país pelo sufixo.
    const explicitCountry = input.startsWith('+');
    const exact = explicitCountry ? `+${digits}` : digits;
    return { key: exact, stored: exact, digits, explicitCountry, alternate: null };
}

export type CustomerPhoneIdentity = NonNullable<ReturnType<typeof customerPhoneIdentity>>;
