'use server';

import { cache } from 'react';
import { cookies } from 'next/headers';
import { resolveDashboardSession } from './dashboard-session';
import type { User } from './validations';

// Cache só durante a renderização, nunca entre solicitações ou abas.
const readSession = cache(async (): Promise<User | null> => {
    const cookieStore = await cookies();
    return resolveDashboardSession(cookieStore.get('session')?.value);
});

export async function getMe(): Promise<User | null> {
    return readSession();
}

export async function requireAdmin() {
    const user = await getMe();
    if (!user?.empresaId) throw new Error('Não autorizado');
    if (user.role !== 'admin') throw new Error('Acesso negado: apenas administradores');
    return user;
}

export async function requireOnboardingDone() {
    const user = await getMe();
    if (!user?.empresaId) throw new Error('Não autorizado');
    if (!user.onboarded) throw new Error('Complete o onboarding primeiro');
    return user;
}

export async function requireRole(allowedRoles: string[]) {
    const user = await getMe();
    if (!user?.empresaId) throw new Error('Não autorizado');
    if (!allowedRoles.includes(user.role)) {
        throw new Error(`Acesso negado: necessário um dos perfis: ${allowedRoles.join(', ')}`);
    }
    return user;
}

export async function logout() {
    (await cookies()).set('session', '', { expires: new Date(0) });
}
