import { createHash } from 'node:crypto';

export function signupCardReference(token: string): string {
    // Separa a referência de conciliação do token que abre o cadastro.
    return `signup_${createHash('sha256').update(token).digest('hex').slice(0, 32)}`;
}

export function matchesSignupCardReference(
    reference: unknown,
    signup: { token: string; email: string; plano: string },
): boolean {
    if (typeof reference !== 'string') return false;
    if (reference === signupCardReference(signup.token)) return true;

    // Links existentes continuam válidos até expirar: antes era um JSON.
    if (!reference.startsWith('{')) return false;
    try {
        const legacy = JSON.parse(reference) as { token?: unknown; email?: unknown; plano?: unknown } | null;
        return legacy?.token === signup.token && typeof legacy.email === 'string'
            && legacy.email.toLowerCase() === signup.email.toLowerCase() && legacy.plano === signup.plano;
    } catch {
        return false;
    }
}
