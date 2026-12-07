import { pg } from '@/lib/postgres';
import { decrypt } from '@/lib/session';
import type { User } from '@/lib/validations';

const TEAM_ROLES = ['admin', 'gerente', 'atendente', 'cozinheiro'];
const validId = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

export async function resolveDashboardSession(token?: string): Promise<User | null> {
    if (!token) return null;
    const claims = await decrypt(token) as User | null;
    if (!claims || !validId(claims.userId) || !validId(claims.empresaId)) return null;

    if (claims.source === 'usuario') {
        // Consulta por identidade e loja; nunca herda o cargo escrito no JWT.
        const [current] = await pg.raw<{ nome: string; email: string; role: string }>(
            'SELECT nome, email, role FROM usuarios WHERE id = $1 AND empresa_id = $2 AND ativo IS TRUE',
            [claims.userId, claims.empresaId],
        );
        if (!current) return null;
        const role = current.role || 'atendente';
        if (!TEAM_ROLES.includes(role)) return null;
        return { ...claims, nome: current.nome, email: current.email, role };
    }

    if (claims.role !== 'admin' || claims.userId !== claims.empresaId) return null;
    const legacy = claims.source === undefined;
    if (legacy ? typeof claims.email !== 'string' || !claims.email : claims.source !== 'empresa') return null;

    // O cadastro antigo não escrevia "source"; para ele, confirme o e-mail.
    // Tokens sem versão continuam valendo apenas enquanto a conta estiver na versão zero.
    const [owner] = await pg.raw<{ versao_senha: number }>(
        legacy
            ? 'SELECT versao_senha FROM empresas WHERE id = $1 AND LOWER(email) = LOWER($2)'
            : 'SELECT versao_senha FROM empresas WHERE id = $1',
        legacy ? [claims.empresaId, claims.email] : [claims.empresaId],
    );
    return owner?.versao_senha === (claims.versaoSenha ?? 0) ? { ...claims, source: 'empresa' } : null;
}
