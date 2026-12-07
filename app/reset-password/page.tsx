'use client';

import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import { completePasswordRecovery } from '@/app/actions/password-recovery';
import { RecoveryShell } from '@/components/auth/recovery-shell';

export default function ResetPasswordPage() {
    const [token, setToken] = useState('');
    const [ready, setReady] = useState(false);
    const [pending, setPending] = useState(false);
    const [updated, setUpdated] = useState(false);
    const [message, setMessage] = useState('');
    useEffect(() => {
        const value = new URLSearchParams(window.location.hash.slice(1)).get('token');
        if (value) {
            setToken(value);
            window.history.replaceState(window.history.state, '', window.location.pathname);
        }
        setReady(true);
    }, []);

    async function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const password = form.get('password');
        if (password !== form.get('confirmation')) {
            setMessage('As senhas não coincidem.');
            return;
        }

        setPending(true);
        setMessage('');
        try {
            const result = await completePasswordRecovery(token, password);
            if (result.state === 'updated') {
                setToken('');
                setUpdated(true);
                setMessage('Senha atualizada. Volte ao login para entrar com a nova senha.');
            } else if (result.state === 'invalid_link') {
                setToken('');
                setMessage('');
            } else if (result.state === 'invalid_password') {
                setMessage('Use no mínimo 10 caracteres e evite uma senha muito longa.');
            } else {
                setMessage('Não foi possível redefinir a senha agora. Tente novamente em alguns minutos.');
            }
        } catch {
            setMessage('Não foi possível redefinir a senha agora. Tente novamente.');
        } finally { setPending(false); }
    }

    return (
        <RecoveryShell title="Criar nova senha">
            {!ready ? <p role="status">Abrindo link…</p> : !token && !updated ? (
                <p>Este link está inválido, expirou ou já foi usado.{' '}
                    <Link href="/forgot-password" className="text-amber-300 underline">Peça um novo link.</Link>
                </p>
            ) : !updated ? (
                <form onSubmit={submit} className="space-y-3">
                    <p className="text-sm text-stone-300">Use pelo menos 10 caracteres.</p>
                    <label htmlFor="new-password" className="block text-sm">Nova senha</label>
                    <input id="new-password" name="password" type="password" autoComplete="new-password" minLength={10} maxLength={72} required
                        className="w-full rounded-lg border border-stone-500 bg-stone-950 px-3 py-2" />
                    <label htmlFor="confirm-password" className="block text-sm">Confirme a nova senha</label>
                    <input id="confirm-password" name="confirmation" type="password" autoComplete="new-password" minLength={10} maxLength={72} required
                        className="w-full rounded-lg border border-stone-500 bg-stone-950 px-3 py-2" />
                    <button type="submit" disabled={pending} className="w-full rounded-lg bg-amber-400 px-3 py-2 font-bold text-stone-950 disabled:opacity-60">
                        {pending ? 'Salvando…' : 'Salvar nova senha'}
                    </button>
                </form>
            ) : null}
            {message && <p role="status" className="text-sm text-amber-200">{message}</p>}
        </RecoveryShell>
    );
}
