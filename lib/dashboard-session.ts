import { pg } from '@/lib/postgres';
import { decrypt } from '@/lib/session';
import type { User } from '@/lib/validations';
import { matchesStaffPasswordBinding } from '@/lib/staff-password-session';

type DashboardClaims = User & { staffPasswordTag?: unknown };

const TEAM_ROLES = ['admin', 'gerente', 'atendente', 'cozinheiro'];
const validId = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

export async function resolveDashboardSession(token?: string): Promise<User | null> {
    if (!token) return null;
    const claims = await decrypt(token) as DashboardClaims | null;
    if (!claims || !validId(claims.userId) || !validId(claims.empresaId)) return null;

    if (claims.source === 'usuario') {
        // Consulta por identidade e loja; nunca herda o cargo escrito no JWT.
        const [current] = await pg.raw<{ nome: string; email: string; role: string; current_hash: string | null }>(
            `SELECT u.nome, u.email, u.role,
                    COALESCE(NULLIF(u.senha_hash, ''), NULLIF(to_jsonb(u)->>'senha', ''),
                             NULLIF(to_jsonb(u)->>'password_hash', '')) AS current_hash
               FROM usuarios u
              WHERE u.id = $1 AND u.empresa_id = $2 AND u.ativo IS TRUE`,
            [claims.userId, claims.empresaId],
        );
        // Sessions issued before this claim was introduced must sign in again.
        if (!current || !matchesStaffPasswordBinding(claims.staffPasswordTag, claims.userId, claims.empresaId, current.current_hash)) return null;
        const role = current.role || 'atendente';
        if (!TEAM_ROLES.includes(role)) return null;
        const { staffPasswordTag: _sessionBinding, ...staff } = claims;
        return { ...staff, nome: current.nome, email: current.email, role };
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
