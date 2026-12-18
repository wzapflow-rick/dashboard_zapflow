/** @jest-environment node */
import { resolveDashboardSession } from '@/lib/dashboard-session';
import { pg } from '@/lib/postgres';
import { decrypt } from '@/lib/session';
import { staffPasswordBinding } from '@/lib/staff-password-session';

jest.mock('@/lib/postgres', () => ({ pg: { raw: jest.fn() } }));
jest.mock('@/lib/session', () => ({ decrypt: jest.fn() }));
jest.mock('@/lib/jwt-secret', () => ({ getJWTSecret: () => 'synthetic-test-key-only-not-used-in-production' }));

const raw = jest.mocked(pg.raw);
const decode = jest.mocked(decrypt);
const before = 'synthetic-staff-password-hash-before';
const after = 'synthetic-staff-password-hash-after';
const staff = { source: 'usuario', userId: 7, empresaId: 38, role: 'gerente', email: 'staff@example.test' };
const row = (current_hash: string) => ({ nome: 'Equipe', email: staff.email, role: 'atendente', current_hash });
const tag = (hash: string) => staffPasswordBinding(staff.userId, staff.empresaId, hash);

beforeEach(() => jest.resetAllMocks());

test('staff uses the current database role and does not return the credential tag', async () => {
    decode.mockResolvedValue({ ...staff, staffPasswordTag: tag(before) });
    raw.mockResolvedValue([row(before)]);
    const session = await resolveDashboardSession('staff-session');
    expect(session).toMatchObject({ userId: 7, empresaId: 38, role: 'atendente' });
    expect(session).not.toHaveProperty('staffPasswordTag');
    expect(raw).toHaveBeenCalledWith(expect.stringContaining('u.ativo IS TRUE'), [7, 38]);
});

test('staff must sign in again after its stored password changes', async () => {
    decode.mockResolvedValue({ ...staff, staffPasswordTag: tag(before) });
    raw.mockResolvedValue([row(after)]);
    expect(await resolveDashboardSession('pre-update-session')).toBeNull();
    decode.mockResolvedValue({ ...staff, staffPasswordTag: tag(after) });
    expect(await resolveDashboardSession('fresh-session')).toMatchObject({ userId: 7, empresaId: 38 });
});

test('legacy staff sessions without the credential tag must sign in again', async () => {
    decode.mockResolvedValue(staff);
    raw.mockResolvedValue([row(after)]);
    expect(await resolveDashboardSession('legacy-staff-session')).toBeNull();
});

test('disabled or removed staff never resolves to a dashboard session', async () => {
    decode.mockResolvedValue({ ...staff, staffPasswordTag: tag(before) });
    raw.mockResolvedValue([]);
    expect(await resolveDashboardSession('disabled-staff-session')).toBeNull();
});

test('owner version check keeps its existing behavior', async () => {
    const owner = { source: 'empresa', userId: 38, empresaId: 38, role: 'admin', email: 'owner@example.test' };
    decode.mockResolvedValue({ ...owner, versaoSenha: 5 });
    raw.mockResolvedValue([{ versao_senha: 5 }]);
    expect(await resolveDashboardSession('current-owner-session')).toMatchObject(owner);
    raw.mockResolvedValue([{ versao_senha: 6 }]);
    expect(await resolveDashboardSession('old-owner-session')).toBeNull();
});
