import { createHmac, timingSafeEqual } from 'node:crypto';
import { getJWTSecret } from './jwt-secret';

// This JWT claim is an opaque tag, never a password hash. The domain and
// account identifiers keep the tag scoped to this purpose and this staff account.
export function staffPasswordBinding(userId: number, empresaId: number, passwordHash: string): string {
    return createHmac('sha256', getJWTSecret())
        .update(JSON.stringify(['zapflash:staff-password-binding:v1', userId, empresaId, passwordHash]))
        .digest('hex');
}

export function matchesStaffPasswordBinding(
    claim: unknown,
    userId: number,
    empresaId: number,
    passwordHash: unknown,
): boolean {
    if (typeof claim !== 'string' || !/^[a-f0-9]{64}$/.test(claim)
        || typeof passwordHash !== 'string' || !passwordHash) return false;
    const expected = staffPasswordBinding(userId, empresaId, passwordHash);
    return timingSafeEqual(Buffer.from(claim, 'hex'), Buffer.from(expected, 'hex'));
}
