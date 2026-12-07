'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { pg } from '@/lib/postgres';
import { getMe, requireAdmin } from '@/lib/session-server';
import { sanitizeString } from '@/lib/validations';

const DRAFT_TABLE = 'onboarding_primeiros_produtos';
const savedText = { '&amp;': '&', '&quot;': '"', '&#x27;': "'", '&#x2F;': '/' } as const;
const editableText = (value: string) => value.replace(
    /&(?:amp|quot|#x27|#x2F);/g,
    entity => savedText[entity as keyof typeof savedText],
);

const form = z.object({
    nome: z.string().trim().min(2).max(100).transform(sanitizeString).pipe(z.string().min(2).max(255)),
    categoria: z.string().trim().min(2).max(50).transform(sanitizeString).pipe(z.string().min(2).max(100)),
    preco: z.number().finite().nonnegative().max(99_999_999.99),
    descricao: z.string().trim().max(240).transform(sanitizeString),
});

interface FirstProduct {
    nome: string;
    preco: string | number;
    descricao: string | null;
    categoria: string | null;
}

function isDraftTableMissing(error: unknown) {
    return typeof error === 'object' && error !== null && 'code' in error && error.code === '42P01'
        && 'message' in error && String(error.message).includes(DRAFT_TABLE);
}

export async function getOnboardingFirstProduct() {
    const user = await getMe();
    if (!user?.empresaId || user.role !== 'admin') return null;
    try {
        const [product] = await pg.raw<FirstProduct>(
            `SELECT p.nome, p.preco, p.descricao, c.nome AS categoria
               FROM "${DRAFT_TABLE}" draft
               JOIN produtos p ON p.id = draft.produto_id AND p.empresa_id = draft.empresa_id
               LEFT JOIN categorias c ON c.id = p.categoria_id AND c.empresa_id = p.empresa_id
              WHERE draft.empresa_id = $1`,
            [user.empresaId],
        );
        return product ? {
            nome: editableText(product.nome),
            preco: Number(product.preco).toFixed(2).replace('.', ','),
            descricao: editableText(product.descricao ?? ''),
            categoria: product.categoria ? editableText(product.categoria) : null,
        } : null;
    } catch (error) {
        if (!isDraftTableMissing(error)) console.error('Erro ao carregar primeiro produto:', error);
        return null;
    }
}

export async function saveOnboardingFirstProduct(input: unknown) {
    const user = await requireAdmin();
    const validated = form.safeParse(input);
    if (!validated.success) {
        return { success: false as const, message: 'Revise o nome, a categoria, a descrição e o preço antes de salvar.' };
    }

    const { nome, categoria, preco, descricao } = validated.data;
    try {
        const client = await pg.getClient();
        let productId: number;
        let created: boolean;
        try {
            await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
            // Uma única gravação do tutorial por loja de cada vez, inclusive em abas diferentes.
            const { rowCount } = await client.query('SELECT id FROM empresas WHERE id = $1 FOR UPDATE', [user.empresaId]);
            if (!rowCount) throw new Error('Loja do tutorial não encontrada');
            const { rows: [draft] } = await client.query<{ id: number; categoria_id: number | null; has_legacy_category: boolean }>(
                `SELECT p.id, p.categoria_id, (to_jsonb(p) ? 'categorias') AS has_legacy_category
                   FROM "${DRAFT_TABLE}" draft
                  JOIN produtos p ON p.id = draft.produto_id AND p.empresa_id = draft.empresa_id
                  WHERE draft.empresa_id = $1 FOR UPDATE OF p`,
                [user.empresaId],
            );

            const { rows: [existingCategory] } = await client.query<{ id: number }>(
                `SELECT id FROM categorias
                  WHERE empresa_id = $1 AND LOWER(BTRIM(nome)) = LOWER($2)
                  ORDER BY (id = $3::int) DESC NULLS LAST, id LIMIT 1 FOR KEY SHARE`,
                [user.empresaId, categoria, draft?.categoria_id ?? null],
            );
            let categoryId = existingCategory?.id;
            if (categoryId == null) {
                const { rows: [category] } = await client.query<{ id: number }>(
                    'INSERT INTO categorias (empresa_id, nome, ordem, disponivel) VALUES ($1, $2, 0, true) RETURNING id',
                    [user.empresaId, categoria],
                );
                categoryId = category.id;
            }

            created = !draft;
            if (draft) {
                // Não regrave fotos, disponibilidade, metadados ou outros produtos do catálogo.
                const legacyUpdate = draft.has_legacy_category && String(draft.categoria_id) !== String(categoryId)
                    ? ', categorias = $6' : '';
                const { rowCount: updated } = await client.query(
                    `UPDATE produtos SET nome = $3, preco = $4, descricao = $5, categoria_id = $6${legacyUpdate}
                       WHERE empresa_id = $1 AND id = $2`,
                    [user.empresaId, draft.id, nome, preco, descricao, categoryId],
                );
                if (updated !== 1) throw new Error('Produto do tutorial não encontrado');
                productId = draft.id;
            } else {
                const { rows: [product] } = await client.query<{ id: number }>(
                    `INSERT INTO produtos (empresa_id, nome, preco, descricao, categoria_id, disponivel)
                       VALUES ($1, $2, $3, $4, $5, true) RETURNING id`,
                    [user.empresaId, nome, preco, descricao, categoryId],
                );
                productId = product.id;
                await client.query(
                    `INSERT INTO "${DRAFT_TABLE}" (empresa_id, produto_id) VALUES ($1, $2)`,
                    [user.empresaId, productId],
                );
            }
            await client.query('COMMIT');
        } catch (error) {
            await client.query('ROLLBACK');
            throw error;
        } finally {
            client.release();
        }

        revalidatePath('/dashboard/menu');
        revalidatePath('/dashboard/categories');
        return { success: true as const, id: productId, created };
    } catch (error) {
        if (isDraftTableMissing(error)) {
            return { success: false as const, message: 'A atualização do tutorial ainda não está disponível. Você pode adicionar o produto depois.' };
        }
        console.error('Erro ao salvar primeiro produto:', error);
        return { success: false as const, message: 'Não foi possível salvar o produto. Revise os dados e tente de novo.' };
    }
}
