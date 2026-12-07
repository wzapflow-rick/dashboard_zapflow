/** @jest-environment node */

import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { cookies } from 'next/headers';
import { Client } from 'pg';
import { deleteUser, getUsers, updateUser } from '@/app/actions/users';
import { GET as sessionStatus } from '@/app/api/auth/session/route';
import { matchesCompanyPassword } from './company-password';
import { issueCompanyPasswordReset, resetCompanyPassword } from './password-recovery';
import { resolveDashboardSession } from './dashboard-session';
import { getPool, pg } from './postgres';
import { encrypt } from './session';
import { getMe, requireRole } from './session-server';

jest.unmock('@/lib/session-server');

// ts-jest usa CommonJS; isola só o codec ESM. O mesmo cookie de teste
// passa pela resolução de perfil e pelas ações reais em PostgreSQL.
jest.mock('./session', () => {
    const claims = new Map<string, unknown>();
    return {
        encrypt: async (value: unknown) => {
            const token = 'sessao-local-' + claims.size;
            claims.set(token, value);
            return token;
        },
        decrypt: async (token: string) => claims.get(token) ?? null,
    };
});
jest.mock('next/headers', () => ({ cookies: jest.fn() }));
jest.mock('next/server', () => ({
    NextResponse: { json: (body: unknown, init?: ResponseInit) => ({
        status: init?.status ?? 200, headers: new Headers(init?.headers), json: async () => body,
    }) },
}));

const testUrl = process.env.ZAPFLASH_TABLE_TEST_URL;
const suite = testUrl ? describe : describe.skip;

suite('sessão de equipe no PostgreSQL local', () => {
    const schema = 'session_test_' + randomUUID().replaceAll('-', '');
    let admin: Client;
    let owner: string;
    let team: string;
    const savedUrl = process.env.DATABASE_URL;

    const useCookie = (value?: string) => (cookies as jest.Mock).mockResolvedValue({
        get: () => value === undefined ? undefined : { value },
    });

    beforeAll(async () => {
        const url = new URL(testUrl!);
        if (!['127.0.0.1', 'localhost'].includes(url.hostname)) throw new Error('Use PostgreSQL descartável local');
        admin = new Client({ connectionString: url.toString() });
        await admin.connect();
        await admin.query(`CREATE SCHEMA ${schema}`);
        url.searchParams.set('options', '-c search_path=' + schema);
        process.env.DATABASE_URL = url.toString();
        await pg.raw(`
            CREATE TABLE empresas (id INTEGER PRIMARY KEY, email TEXT NOT NULL, senha TEXT, senha_hash TEXT);
            CREATE TABLE usuarios (id INTEGER PRIMARY KEY, empresa_id INTEGER NOT NULL, nome TEXT,
                email TEXT, role TEXT, ativo BOOLEAN, senha_hash TEXT);
        `);
        const migration = readFileSync('scripts/011_recuperacao_senha.sql', 'utf8');
        await pg.raw(migration);
        await pg.raw(migration);
        owner = await encrypt({ empresaId: 1, userId: 1, email: 'dono@teste.invalid',
            role: 'admin', source: 'empresa', onboarded: true });
        team = await encrypt({ empresaId: 1, userId: 4, email: 'equipe@teste.invalid',
            role: 'gerente', source: 'usuario', onboarded: true });
    });

    beforeEach(async () => {
        useCookie();
        await pg.raw(`
            TRUNCATE usuarios, empresas, recuperacao_senha;
            INSERT INTO empresas (id, email) VALUES (1, 'dono@teste.invalid'), (2, 'outra-loja@teste.invalid');
            INSERT INTO usuarios (id, empresa_id, nome, email, role, ativo, senha_hash) VALUES
                (4, 1, 'Equipe', 'equipe@teste.invalid', 'gerente', TRUE, 'hash-ficticio'),
                (5, 2, 'Equipe da outra loja', 'outra-equipe@teste.invalid', 'gerente', TRUE, 'hash-ficticio');
        `);
    });

    afterAll(async () => {
        if (admin) {
            await getPool().end();
            await admin.query(`DROP SCHEMA ${schema} CASCADE`);
            await admin.end();
        }
        if (savedUrl === undefined) delete process.env.DATABASE_URL;
        else process.env.DATABASE_URL = savedUrl;
    });

    it('o mesmo cookie muda de cargo e perde a autorização anterior', async () => {
        useCookie(team);
        await expect(requireRole(['gerente'])).resolves.toMatchObject({ role: 'gerente' });
        useCookie(owner);
        expect(await updateUser(4, { role: 'cozinheiro', nome: 'Novo nome' })).toEqual({
            id: 4, nome: 'Novo nome', email: 'equipe@teste.invalid', role: 'cozinheiro', ativo: true,
        });
        useCookie(team);
        await expect(requireRole(['gerente'])).rejects.toThrow('Acesso negado');
        await expect(requireRole(['cozinheiro'])).resolves.toMatchObject({ role: 'cozinheiro', nome: 'Novo nome' });
        const status = await sessionStatus();
        expect(await status.json()).toEqual({ userId: 4, empresaId: 1, role: 'cozinheiro', source: 'usuario' });
        expect(status.headers.get('Cache-Control')).toContain('no-store');
    });

    it.each(['desativação', 'exclusão'])('%s encerra o acesso sem um novo login', async operation => {
        useCookie(owner);
        if (operation === 'desativação') await updateUser(4, { ativo: false });
        else await deleteUser(4);
        useCookie(team);
        expect(await getMe()).toBeNull();
        const status = await sessionStatus();
        expect(status.status).toBe(401);
        expect(await status.json()).toBeNull();
    });

    it('mantém o cadastro legado da empresa e não altera o onboarding', async () => {
        const legacy = await encrypt({ empresaId: 1, userId: 1, email: 'dono@teste.invalid',
            role: 'admin', onboarded: false });
        expect(await resolveDashboardSession(legacy)).toMatchObject({
            empresaId: 1, source: 'empresa', role: 'admin', onboarded: false,
        });
        expect(await resolveDashboardSession(owner)).toMatchObject({ source: 'empresa', onboarded: true });
        expect(await resolveDashboardSession()).toBeNull();
    });

    it('recuperação só consome o link uma vez e invalida a sessão e senha legadas da loja', async () => {
        await pg.raw('UPDATE empresas SET senha = $1 WHERE id = 1', ['senha-ficticia-antiga']);
        const reset = await issueCompanyPasswordReset('dono@teste.invalid');
        expect(reset?.email).toBe('dono@teste.invalid');
        const [stored] = await pg.raw('SELECT token_hash FROM recuperacao_senha');
        expect(stored.token_hash).toMatch(/^[a-f0-9]{64}$/);
        expect(stored.token_hash).not.toBe(reset?.token);
        expect(await issueCompanyPasswordReset('dono@teste.invalid')).toBeNull();
        expect(await issueCompanyPasswordReset('equipe@teste.invalid')).toBeNull();
        await expect(resolveDashboardSession(owner)).resolves.not.toBeNull();
        const password = 'Senha nova fictícia 535';
        const attempts = await Promise.all([
            resetCompanyPassword(reset!.token, password), resetCompanyPassword(reset!.token, password),
        ]);
        expect(attempts.sort()).toEqual(['invalid_link', 'updated']);
        await expect(resolveDashboardSession(owner)).resolves.toBeNull();
        await expect(resolveDashboardSession(team)).resolves.not.toBeNull();
        const [company] = await pg.raw<{ senha_hash: string; senha: string; versao_senha: number }>(
            'SELECT senha_hash, senha, versao_senha FROM empresas WHERE id = 1');
        expect(company.versao_senha).toBe(1);
        expect(matchesCompanyPassword(password, company)).toBe(true);
        expect(matchesCompanyPassword('senha-ficticia-antiga', company)).toBe(false);
        const newSession = await encrypt({ empresaId: 1, userId: 1, role: 'admin', source: 'empresa',
            onboarded: true, versaoSenha: 1 });
        await expect(resolveDashboardSession(newSession)).resolves.toMatchObject({ role: 'admin' });
    });

    it('expiração, troca de e-mail e endereços duplicados não redefinem senhas', async () => {
        const reset = await issueCompanyPasswordReset('dono@teste.invalid');
        const other = await issueCompanyPasswordReset('outra-loja@teste.invalid');
        await pg.raw("UPDATE recuperacao_senha SET expira_em = NOW() - INTERVAL '1 minute' WHERE empresa_id = 1");
        expect(await resetCompanyPassword(reset!.token, 'Senha de teste local')).toBe('invalid_link');
        expect(await resetCompanyPassword(other!.token, 'abc')).toBe('invalid_password');
        await pg.raw("UPDATE empresas SET email = 'dono@teste.invalid' WHERE id = 2");
        expect(await issueCompanyPasswordReset('dono@teste.invalid')).toBeNull();
        expect(await resetCompanyPassword(other!.token, 'Senha de teste local')).toBe('invalid_link');
        expect(await pg.raw('SELECT versao_senha FROM empresas ORDER BY id')).toEqual([{ versao_senha: 0 }, { versao_senha: 0 }]);
    });

    it('admin não administra a equipe de outra loja e membro operacional não lista a equipe', async () => {
        useCookie(owner);
        await expect(updateUser(5, { ativo: false })).rejects.toThrow('Usuário não encontrado');
        await expect(deleteUser(5)).rejects.toThrow('Usuário não encontrado');
        expect(await pg.raw('SELECT id, ativo FROM usuarios WHERE empresa_id = $1', [2])).toEqual([{ id: 5, ativo: true }]);
        useCookie(team);
        expect(await getUsers()).toEqual([]);
    });
});
