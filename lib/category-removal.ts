import { pg } from '@/lib/postgres';
import { CATEGORIAS_TABLE, PRODUTOS_TABLE } from '@/lib/tables';
import type { Id } from '@/lib/types/domain';

const CATEGORY_NOT_FOUND = 'Categoria não encontrada nesta loja.';
const FK_BLOCK = 'Esta categoria ainda tem produtos vinculados. Mova os produtos antes de excluir.';

export async function deleteEmptyCategory(empresaId: Id, id: number | string) {
    const categoryId = Number(id);
    if (!Number.isSafeInteger(categoryId) || categoryId <= 0) {
        return { success: false as const, message: CATEGORY_NOT_FOUND };
    }

    const client = await pg.getClient();
    try {
        await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
        // FOR UPDATE também serializa uma associação concorrente feita pela FK.
        const { rows: [category] } = await client.query(
            `SELECT id FROM "${CATEGORIAS_TABLE}" WHERE empresa_id = $1 AND id = $2 FOR UPDATE`,
            [empresaId, categoryId],
        );
        if (!category) {
            await client.query('ROLLBACK');
            return { success: false as const, message: CATEGORY_NOT_FOUND };
        }

        // Contar todos os produtos: indisponível hoje não significa desvinculado.
        // O campo legado é opcional em algumas instalações.
        const { rows: [result] } = await client.query<{ count: number }>(
            `SELECT COUNT(*)::int AS count FROM "${PRODUTOS_TABLE}" p
              WHERE p.empresa_id = $1
                AND (p.categoria_id = $2::integer OR to_jsonb(p)->>'categorias' = $2::text)`,
            [empresaId, categoryId],
        );
        const count = result.count;
        if (count > 0) {
            await client.query('ROLLBACK');
            const label = count === 1 ? '1 produto vinculado' : `${count} produtos vinculados`;
            return { success: false as const, count, message: `Esta categoria tem ${label}. Mova os produtos para outra categoria antes de excluir.` };
        }

        const { rowCount } = await client.query(
            `DELETE FROM "${CATEGORIAS_TABLE}" WHERE empresa_id = $1 AND id = $2`,
            [empresaId, categoryId],
        );
        if (rowCount !== 1) {
            await client.query('ROLLBACK');
            return { success: false as const, message: CATEGORY_NOT_FOUND };
        }
        await client.query('COMMIT');
        return { success: true as const };
    } catch (error) {
        await client.query('ROLLBACK');
        if (typeof error === 'object' && error !== null && 'code' in error && error.code === '23503') {
            return { success: false as const, message: FK_BLOCK };
        }
        throw error;
    } finally {
        client.release();
    }
}
