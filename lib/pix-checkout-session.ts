export function isPixCheckoutKey(value: unknown): value is string {
    return typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value);
}

// Same tab, same company. Keep only the existing random checkout capability;
// phone, address, payment IDs and QR codes never enter browser storage here.
export function pixCheckoutSessionKey(companyId: number): string {
    return `zapflash:checkout-pix:v1:${companyId}`;
}

export function readPixCheckoutKey(companyId: number): string | null {
    try {
        const key = window.sessionStorage.getItem(pixCheckoutSessionKey(companyId));
        return isPixCheckoutKey(key) ? key : null;
    } catch {
        return null;
    }
}

export function storePixCheckoutKey(companyId: number, key: string): void {
    try {
        window.sessionStorage.setItem(pixCheckoutSessionKey(companyId), key);
    } catch {
        // Storage can be unavailable; the checkout still works in memory.
    }
}

export function forgetPixCheckoutKey(companyId: number, expectedKey: string): void {
    try {
        const slot = pixCheckoutSessionKey(companyId);
        if (window.sessionStorage.getItem(slot) === expectedKey) window.sessionStorage.removeItem(slot);
    } catch {
        // See storePixCheckoutKey.
    }
}
