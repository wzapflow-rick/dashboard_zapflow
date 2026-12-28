import type { PoolClient } from 'pg';
import db from '@/lib/db';

/** All admin writes share one PostgreSQL connection; never retry individual writes. */
export async function withAdminTransaction<T>(operation: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await db.connect();
  let discard: Error | undefined;
  try {
    await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
    const result = await operation(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackError) {
      discard = rollbackError instanceof Error ? rollbackError : new Error('Rollback failed');
    }
    throw error;
  } finally {
    client.release(discard);
  }
}

/** Serializes admin writes for a company, and rejects absent companies before touching children. */
export async function requireCompanyForAdminWrite(client: PoolClient, empresaId: number) {
  if (!Number.isSafeInteger(empresaId) || empresaId <= 0) throw new Error('Empresa inválida.');
  const result = await client.query('SELECT id FROM empresas WHERE id = $1 FOR UPDATE', [empresaId]);
  if (result.rowCount !== 1) throw new Error('Empresa não encontrada.');
}
