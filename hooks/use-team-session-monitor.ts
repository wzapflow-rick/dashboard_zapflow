'use client';

import { useEffect } from 'react';
import type { User } from '@/lib/validations';

const TEAM_SESSION_CHECK_MS = 30_000;

export function useTeamSessionMonitor(
    user: User,
    onChange: (state: 'ended' | 'role_changed') => void,
) {
    const { source, role, userId, empresaId } = user;
    useEffect(() => {
        if (source !== 'usuario') return;
        let stopped = false;
        let pending = false;

        const check = async () => {
            if (stopped || pending || document.visibilityState !== 'visible' || !navigator.onLine) return;
            pending = true;
            try {
                // A rota é independente da página que o usuário perdeu o direito de abrir.
                const response = await fetch('/api/auth/session', { cache: 'no-store', credentials: 'same-origin' });
                if (!response.ok && response.status !== 401) return;
                const current: Pick<User, 'userId' | 'empresaId' | 'role' | 'source'> | null =
                    response.ok ? await response.json() : null;
                if (stopped) return;
                if (!current || current.userId !== userId || current.empresaId !== empresaId || current.source !== source) {
                    stopped = true;
                    onChange('ended');
                } else if (current.role !== role) {
                    stopped = true;
                    onChange('role_changed');
                }
            } catch {
                // Falha de rede não é desativação; a próxima verificação repete.
                // As ações do servidor não usam o cargo armazenado neste painel.
            } finally {
                pending = false;
            }
        };

        const timer = window.setInterval(check, TEAM_SESSION_CHECK_MS);
        window.addEventListener('focus', check);
        window.addEventListener('online', check);
        document.addEventListener('visibilitychange', check);
        return () => {
            stopped = true;
            window.clearInterval(timer);
            window.removeEventListener('focus', check);
            window.removeEventListener('online', check);
            document.removeEventListener('visibilitychange', check);
        };
    }, [source, role, userId, empresaId, onChange]);
}
