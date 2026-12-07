import { createHash, randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { pg } from '@/lib/postgres';

const TOKEN_FORMAT = /^[\w-]{43}$/;
const tokenHash = (value: string) => createHash('sha256').update(value).digest('hex');

export async function issueCompanyPasswordReset(email: string) {
    const accounts = await pg.raw<{ id: number; email: string }>(
        'SELECT id, email FROM empresas WHERE LOWER(email) = $1 LIMIT 2',
        [email],
    );
    if (accounts.length !== 1) return null;
    const company = accounts[0];
    const token = randomBytes(32).toString('base64url');
    const [saved] = await pg.raw<{ email: string }>(
        `INSERT INTO recuperacao_senha (empresa_id, email, versao_senha, token_hash, expira_em)
           SELECT id, email, versao_senha, $3, NOW() + INTERVAL '30 minutes'
           FROM empresas WHERE id = $1 AND email = $2
         ON CONFLICT (empresa_id) DO UPDATE SET email = EXCLUDED.email,
           versao_senha = EXCLUDED.versao_senha, token_hash = EXCLUDED.token_hash,
           solicitado_em = NOW(), expira_em = EXCLUDED.expira_em
           WHERE recuperacao_senha.solicitado_em <= NOW() - INTERVAL '2 minutes'
         RETURNING email`,
        [company.id, company.email, tokenHash(token)],
    );
    return saved ? { email: saved.email, token } : null;
}

export type PasswordResetOutcome = 'updated' | 'invalid_link' | 'invalid_password';

export async function resetCompanyPassword(token: unknown, password: unknown): Promise<PasswordResetOutcome> {
    if (typeof token !== 'string' || !TOKEN_FORMAT.test(token)) return 'invalid_link';
    if (typeof password !== 'string' || password.length < 10 || Buffer.byteLength(password, 'utf8') > 72) {
        return 'invalid_password';
    }
    const digest = tokenHash(token);
    // Avoid running bcrypt for an unknown or expired link. The UPDATE below
    // still rechecks eligibility and consumes the link atomically.
    const [valid] = await pg.raw(
        'SELECT 1 FROM recuperacao_senha WHERE token_hash = $1 AND expira_em > NOW()',
        [digest],
    );
    if (!valid) return 'invalid_link';
    const passwordHash = await bcrypt.hash(password, 12);
    const [updated] = await pg.raw(
        `WITH consumido AS (
           DELETE FROM recuperacao_senha WHERE token_hash = $1 AND expira_em > NOW()
           RETURNING empresa_id, email, versao_senha
         )
         UPDATE empresas e SET senha_hash = $2, versao_senha = e.versao_senha + 1
         FROM consumido c
         WHERE e.id = c.empresa_id AND e.email = c.email AND e.versao_senha = c.versao_senha
         RETURNING e.id`,
        [digest, passwordHash],
    );
    return updated ? 'updated' : 'invalid_link';
}
