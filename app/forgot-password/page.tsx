'use client';

import { useState, type FormEvent } from 'react';
import { requestPasswordRecovery } from '@/app/actions/password-recovery';
import { RecoveryShell } from '@/components/auth/recovery-shell';

export default function ForgotPasswordPage() {
    const [pending, setPending] = useState(false);
    const [outcome, setOutcome] = useState('');
    async function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        const email = new FormData(event.currentTarget).get('email');
        setPending(true);
        setOutcome('');
        try {
            const result = await requestPasswordRecovery(email);
            setOutcome(result.state === 'requested'
                ? 'Se o e-mail estiver cadastrado como conta da loja, você receberá um link. Confira também o spam.'
                : result.state === 'invalid_email' ? 'Confira o e-mail informado.'
                : 'A recuperação por e-mail está indisponível no momento. Tente mais tarde.');
        } catch {
            setOutcome('Não foi possível enviar o pedido agora. Tente novamente.');
        } finally { setPending(false); }
    }

    return (
        <RecoveryShell title="Recuperar senha">
            <p className="text-stone-300">Informe o e-mail da conta da loja. Se você faz parte da equipe, peça ao administrador da loja para redefinir sua senha.</p>
            <form onSubmit={submit} className="space-y-3">
                <label htmlFor="recovery-email" className="block text-sm">E-mail da loja</label>
                <input id="recovery-email" name="email" type="email" autoComplete="email" maxLength={254} required
                    className="w-full rounded-lg border border-stone-500 bg-stone-950 px-3 py-2" />
                <button type="submit" disabled={pending} className="w-full rounded-lg bg-amber-400 px-3 py-2 font-bold text-stone-950 disabled:opacity-60">
                    {pending ? 'Solicitando…' : 'Enviar link de recuperação'}
                </button>
            </form>
            {outcome && <p role="status" className="text-sm text-amber-200">{outcome}</p>}
        </RecoveryShell>
    );
}
