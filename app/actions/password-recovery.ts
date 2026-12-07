'use server';

import { after } from 'next/server';
import { z } from 'zod';
import { checkRateLimit, getClientIp } from '@/lib/rate-limit';
import { issueCompanyPasswordReset, resetCompanyPassword } from '@/lib/password-recovery';
import { getRecoveryMailConfig, sendCompanyPasswordReset } from '@/lib/password-recovery-mail';

const emailSchema = z.string().trim().max(254).email();

export async function requestPasswordRecovery(input: unknown) {
    const email = emailSchema.safeParse(input);
    if (!email.success) return { state: 'invalid_email' } as const;
    const mail = getRecoveryMailConfig();
    if (!mail) return { state: 'unavailable' } as const;

    const ip = await getClientIp();
    // Respond the same way for known, unknown, and throttled addresses.
    after(async () => {
        try {
            const limit = await checkRateLimit(ip, 'password-recovery', {
                maxAttempts: 8, windowMs: 15 * 60_000, blockDurationMs: 15 * 60_000,
            });
            if (!limit.allowed) return;
            const reset = await issueCompanyPasswordReset(email.data.toLowerCase());
            if (reset) await sendCompanyPasswordReset(mail, reset.email, reset.token);
        } catch {
            // Nunca registrar e-mail, token ou a resposta do provedor.
            console.error('[PasswordRecovery] Não foi possível processar a solicitação.');
        }
    });
    return { state: 'requested' } as const;
}

export async function completePasswordRecovery(token: unknown, password: unknown) {
    try {
        const limit = await checkRateLimit(await getClientIp(), 'password-recovery-complete', {
            maxAttempts: 15, windowMs: 15 * 60_000, blockDurationMs: 15 * 60_000,
        });
        if (!limit.allowed) return { state: 'try_later' } as const;
        return { state: await resetCompanyPassword(token, password) };
    } catch {
        return { state: 'try_later' } as const;
    }
}
