import type { PoolClient } from 'pg';
import { pg } from '@/lib/postgres';
import { EMPRESAS_TABLE } from '@/lib/tables';

function decodePublicMenuSlug(value: string): string {
    try {
        return decodeURIComponent(value);
    } catch {
        return value;
    }
}

export function normalizePublicMenuSlug(value: string): string {
    return decodePublicMenuSlug(value)
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
}

const normalizedCompanyFieldSql = (column: 'slug' | 'nome_fantasia' | 'instancia_evolution') =>
    `TRIM(BOTH '-' FROM REGEXP_REPLACE(
        TRANSLATE(LOWER(COALESCE(${column}, '')),
            'áàâãäåéèêëíìîïóòôõöúùûüçñýÿ',
            'aaaaaaeeeeiiiiooooouuuucnyy'),
        '[^a-z0-9]+', '-', 'g'
    ))`;

const MENU_ALIASES_TABLE = 'public_menu_slug_aliases';
export const PUBLIC_MENU_SLUG_LOCK = `LOCK TABLE "${EMPRESAS_TABLE}" IN SHARE ROW EXCLUSIVE MODE`;

export function isReservedPublicMenuSlug(slug: string) {
    return /^\d+$/.test(slug) || slug.startsWith('zapflow-');
}

export function isMenuAliasTableMissing(error: unknown) {
    return typeof error === 'object' && error !== null && 'code' in error && error.code === '42P01'
        && 'message' in error && String(error.message).includes(MENU_ALIASES_TABLE);
}

/** Deve ser chamado na mesma transação que grava o novo slug. */
export async function preservePreviousMenuSlug(client: PoolClient, empresaId: number, previous: string, next: string) {
    const alias = previous.toLowerCase();
    const normalized = normalizePublicMenuSlug(previous);
    if (alias && alias === next) return true;
    if (!/^[\p{L}\p{N}_-]+$/u.test(alias) || !normalized || isReservedPublicMenuSlug(normalized)) return false;

    // Não associe um endereço antigo ambíguo a uma loja no escuro.
    const { rows: [conflict] } = await client.query(
        `SELECT id FROM "${EMPRESAS_TABLE}"
          WHERE id <> $1 AND ${normalizedCompanyFieldSql('slug')} = $2
          UNION ALL
          SELECT empresa_id FROM "${MENU_ALIASES_TABLE}"
          WHERE empresa_id <> $1 AND ${normalizedCompanyFieldSql('slug')} = $2
          LIMIT 1`,
        [empresaId, normalized],
    );
    if (conflict) return false;

    const { rows: [owner] } = await client.query<{ empresa_id: number }>(
        `INSERT INTO "${MENU_ALIASES_TABLE}" (slug, empresa_id) VALUES ($1, $2)
          ON CONFLICT (slug) DO UPDATE SET slug = EXCLUDED.slug
          WHERE "${MENU_ALIASES_TABLE}".empresa_id = EXCLUDED.empresa_id RETURNING empresa_id`,
        [alias, empresaId],
    );
    return String(owner?.empresa_id) === String(empresaId);
}

export async function isPublicMenuSlugTaken(client: PoolClient, empresaId: number, slug: string) {
    // Inclui links legados pelo nome para não redirecionar clientes de outra loja.
    const { rows } = await client.query(
        `SELECT id FROM "${EMPRESAS_TABLE}" WHERE id <> $1 AND (
          ${normalizedCompanyFieldSql('slug')} = $2 OR
          ${normalizedCompanyFieldSql('nome_fantasia')} = $2 OR
          ${normalizedCompanyFieldSql('instancia_evolution')} = $2
        )
        UNION ALL
        SELECT empresa_id FROM "${MENU_ALIASES_TABLE}"
        WHERE ${normalizedCompanyFieldSql('slug')} = $2 AND empresa_id <> $1
        LIMIT 1`,
        [empresaId, slug],
    );
    return rows.length > 0;
}

/** Resolva exatamente como a rota pública antes de divulgar um link. */
export async function resolvePublicMenuCompany(slug: string, requireUnambiguous = false) {
    const limit = requireUnambiguous ? 2 : 1;
    let empresa: any = null;

    const requestedSlug = decodePublicMenuSlug(slug);
    const normalizedSlug = normalizePublicMenuSlug(requestedSlug);
    const possibleNameLower = requestedSlug.replace(/-/g, ' ');


    // TENTATIVA 1: Busca slug original ou normalizado (sem acentos).
    const empresaBySlug = await pg.raw<any>(
        `SELECT * FROM "${EMPRESAS_TABLE}"
         WHERE LOWER(COALESCE(slug, '')) IN (LOWER($1), LOWER($2))
         LIMIT ${limit}`,
        [requestedSlug, normalizedSlug]
    );
    if (requireUnambiguous && empresaBySlug.length > 1) return null;
    if (empresaBySlug.length > 0) {
        empresa = empresaBySlug[0];
    }

    // O histórico aponta diretamente para a loja, não para outro slug.
    // Assim não há cadeias, e o link antigo abre o cardápio atual.
    if (normalizedSlug) {
        const aliases = await pg.raw<any>(
            `SELECT e.* FROM "${MENU_ALIASES_TABLE}" a
              JOIN "${EMPRESAS_TABLE}" e ON e.id = a.empresa_id
              WHERE a.slug IN (LOWER($1), $2)
              ORDER BY (a.slug = LOWER($1)) DESC LIMIT 2`,
            [requestedSlug, normalizedSlug],
        ).catch((error) => {
            // Uma publicação antes do SQL não derruba os links atuais.
            if (isMenuAliasTableMissing(error)) return [];
            throw error;
        });
        if (aliases[0]) {
            if (aliases[1] && String(aliases[0].id) !== String(aliases[1].id)) return null;
            if (empresa && String(empresa.id) !== String(aliases[0].id)) return null;
            return aliases[0];
        }
    }

    // TENTATIVA 2: Busca exata por instancia_evolution (zapflow_ID).
    if (!empresa && requestedSlug.startsWith('zapflow_')) {
        const empresaByInstance = await pg.raw<any>(
            `SELECT * FROM "${EMPRESAS_TABLE}" WHERE instancia_evolution = $1 LIMIT ${limit}`,
            [requestedSlug]
        );
        if (requireUnambiguous && empresaByInstance.length > 1) return null;
        if (empresaByInstance.length > 0) {
            empresa = empresaByInstance[0];
        }
    }

    // TENTATIVA 3: Compara o slug sem acentos com o nome fantasia normalizado.
    // Não depende da extensão PostgreSQL unaccent.
    if (!empresa && normalizedSlug) {
        const empresasByFantasia = await pg.raw<any>(
            `SELECT * FROM "${EMPRESAS_TABLE}"
             WHERE ${normalizedCompanyFieldSql('nome_fantasia')} = $1
             LIMIT ${limit}`,
            [normalizedSlug]
        );

        if (requireUnambiguous && empresasByFantasia.length > 1) return null;
        if (empresasByFantasia.length > 0) {
            empresa = empresasByFantasia[0];
        }
    }

    // TENTATIVA 4: Busca parcial por nome_fantasia
    if (!empresa) {
        const empresasByFantasiaLike = await pg.raw<any>(
            `SELECT * FROM "${EMPRESAS_TABLE}" WHERE LOWER(nome_fantasia) LIKE LOWER($1) ORDER BY LENGTH(nome_fantasia) ASC LIMIT ${limit}`,
            [`%${possibleNameLower}%`]
        );

        if (requireUnambiguous && empresasByFantasiaLike.length > 1) return null;
        if (empresasByFantasiaLike.length > 0) {
            empresa = empresasByFantasiaLike[0];
        }
    }

    // TENTATIVA 5: Fallback para ID numerico (se slug for numero)
    if (!empresa && /^\d+$/.test(requestedSlug)) {
        empresa = await pg.findById(EMPRESAS_TABLE, parseInt(requestedSlug));
    }

    // TENTATIVA 6: Fallback final - pegar a primeira se for a unica empresa
    if (!empresa) {
        const todas = await pg.list(EMPRESAS_TABLE, { limit: 2 });
        if (todas.list.length === 1) {
            empresa = todas.list[0];
        }
    }

    return empresa;
}

/**
 * Must run on the same transaction as the demo creation. The caller must
 * acquire PUBLIC_MENU_SLUG_LOCK BEFORE inserting the company, so two new
 * demos cannot deadlock by upgrading their INSERT table locks.
 */
export async function assignDemoMenuSlugInTransaction(client: PoolClient, empresaId: number, displayName: string) {
    const key = normalizePublicMenuSlug(displayName).slice(0, 40).replace(/-+$/, '');
    const base = !key || isReservedPublicMenuSlug(key) ? `demo-${empresaId}` : key;
    // The alias-table migration may not yet exist on an older database. A
    // savepoint keeps the surrounding transaction usable after that SQL error.
    await client.query('SAVEPOINT demo_public_slug');
    try {
        let slug = base;
        for (let suffix = 2; await isPublicMenuSlugTaken(client, empresaId, slug); suffix++) {
            if (suffix > 1000) throw new Error('Não foi possível reservar um endereço para a demonstração.');
            slug = `${base}-${suffix}`;
        }
        const { rowCount } = await client.query(
            `UPDATE "${EMPRESAS_TABLE}" SET slug = $1 WHERE id = $2`,
            [slug, empresaId],
        );
        if (rowCount !== 1) throw new Error('Empresa da demonstração não encontrada.');
        await client.query('RELEASE SAVEPOINT demo_public_slug');
        return slug;
    } catch (error) {
        if (!isMenuAliasTableMissing(error)) throw error;
        await client.query('ROLLBACK TO SAVEPOINT demo_public_slug');
        await client.query('RELEASE SAVEPOINT demo_public_slug');
        return `zapflow_${empresaId}`;
    }
}

/** A demo também escreve slugs; não pode ocupar um endereço histórico. */
export async function assignDemoMenuSlug(empresaId: number, displayName: string) {
    const client = await pg.getClient();
    try {
        await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
        await client.query(PUBLIC_MENU_SLUG_LOCK);
        const slug = await assignDemoMenuSlugInTransaction(client, empresaId, displayName);
        await client.query('COMMIT');
        return slug;
    } catch (error) {
        await client.query('ROLLBACK');
        throw error;
    } finally {
        client.release();
    }
}
