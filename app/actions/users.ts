'use server';

import bcrypt from 'bcryptjs';
import { requireAdmin } from '@/lib/session-server';
import { revalidatePath } from 'next/cache';
import { pg } from '@/lib/postgres';

export async function getUsers() {
    try {
        const user = await requireAdmin();

        const data = await pg.list('usuarios', {
            where: { empresa_id: user.empresaId },
            sort: '-id',
        });

        return (data.list || []).map((u: any) => ({
            id: u.id,
            nome: u.nome,
            email: u.email,
            role: u.role || 'atendente',
            ativo: u.ativo !== false,
        }));
    } catch (error: any) {
        console.error('[getUsers] ERROR:', error);
        return [];
    }
}

export async function createUser(data: { nome: string; email: string; senha: string; role: string }) {
    try {
        const me = await requireAdmin();

        const hashedPassword = bcrypt.hashSync(data.senha, 10);

        const result = await pg.create('usuarios', {
            empresa_id: me.empresaId,
            nome: data.nome,
            email: data.email,
            senha_hash: hashedPassword,
            role: data.role || 'atendente',
            ativo: true,
        });

        revalidatePath('/dashboard/users');
        return result;
    } catch (error: any) {
        throw new Error(error.message || 'Erro ao criar usuário');
    }
}

export async function updateUser(id: number, data: { nome?: string; email?: string; senha?: string; role?: string; ativo?: boolean }) {
    try {
        const me = await requireAdmin();
        if (!Number.isSafeInteger(id) || id <= 0) throw new Error('ID inválido');
        if (data.role !== undefined && !['gerente', 'atendente', 'cozinheiro'].includes(data.role)) {
            throw new Error('Perfil inválido');
        }

        const body: Record<string, unknown> = {};
        if (data.nome !== undefined) body.nome = data.nome;
        if (data.email !== undefined) body.email = data.email;
        if (data.role !== undefined) body.role = data.role;
        if (data.ativo !== undefined) body.ativo = data.ativo;
        if (data.senha) body.senha_hash = bcrypt.hashSync(data.senha, 10);

        const entries = Object.entries(body);
        if (!entries.length) throw new Error('Nenhuma alteração informada');
        const set = entries.map(([field], index) => `${field} = $${index + 3}`).join(', ');
        const [result] = await pg.raw(
            `UPDATE usuarios SET ${set} WHERE id = $1 AND empresa_id = $2
             RETURNING id, nome, email, role, ativo`,
            [id, me.empresaId, ...entries.map(([, value]) => value)],
        );
        if (!result) throw new Error('Usuário não encontrado');
        revalidatePath('/dashboard/users');
        return result;
    } catch (error: any) {
        throw new Error(error.message || 'Erro ao atualizar usuário');
    }
}

export async function deleteUser(id: number | string) {
    try {
        const me = await requireAdmin();

        const numericId = Number(id);
        if (!Number.isSafeInteger(numericId) || numericId <= 0) throw new Error('ID inválido');

        const [deleted] = await pg.raw(
            'DELETE FROM usuarios WHERE id = $1 AND empresa_id = $2 RETURNING id',
            [numericId, me.empresaId],
        );
        if (!deleted) throw new Error('Usuário não encontrado');

        revalidatePath('/dashboard/users');
        return { success: true };
    } catch (error: any) {
        console.error('deleteUser Error:', error);
        throw new Error(error.message || 'Erro ao deletar usuário');
    }
}

export async function findUserByEmail(email: string) {
    try {
        const result = await pg.findOne('usuarios', {
            where: { email },
        });
        return result || null;
    } catch {
        return null;
    }
}
