export function getRecoveryMailConfig() {
    const key = process.env.RESEND_API_KEY?.trim();
    const from = process.env.PASSWORD_RESET_FROM?.trim();
    const host = process.env.PASSWORD_RESET_ORIGIN?.trim();
    if (!key || !from || !host) return null;
    try {
        const url = new URL(host);
        if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
            return null;
        }
        return { key, from, origin: url.origin };
    } catch {
        return null;
    }
}

export async function sendCompanyPasswordReset(
    config: NonNullable<ReturnType<typeof getRecoveryMailConfig>>,
    email: string,
    token: string,
) {
    const link = new URL('/reset-password', config.origin);
    // Fragmentos não são enviados nos pedidos HTTP ao ZapFlash.
    link.hash = new URLSearchParams({ token }).toString();
    const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${config.key}`, 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(8_000),
        body: JSON.stringify({
            from: config.from,
            to: [email],
            subject: 'Redefina sua senha do ZapFlash',
            text: `Para criar uma nova senha da sua loja, abra este link em até 30 minutos:\n\n${link.href}\n\nSe você não pediu uma nova senha, ignore esta mensagem.`,
        }),
    });
    if (!response.ok) throw new Error('Falha no envio da recuperação');
}
