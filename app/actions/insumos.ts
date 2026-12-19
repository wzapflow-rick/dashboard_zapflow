'use server';

import { revalidatePath } from 'next/cache';
import { getMe, requireAdmin, requireRole } from '@/lib/session-server';
import { InsumoSchema } from '@/lib/validations';
import { pg } from '@/lib/postgres';
import { releaseAbandonedCheckouts } from '@/lib/abandoned-checkout';
import { stockFreeForOrder } from '@/lib/order-stock-reservation';
import { INSUMOS_TABLE } from '@/lib/tables';
import type { PoolClient } from 'pg';

export interface Insumo {
    id: number;
    nome: string;
    quantidade_atual: number;
    unidade_medida: string;
    estoque_minimo: number;
    custo_por_unidade: number;
    empresa_id: number | string;
}

export interface ProdutoInsumo {
    id: number;
    produto_id: number | string;
    insumo_id: number | string;
    quantidade_necessaria: number;
}

function positiveId(id: number | string): number {
    const value = Number(id);
    if (!Number.isSafeInteger(value) || value < 1 || value > 2147483647) {
        throw new Error('Identificador inválido.');
    }
    return value;
}

function parseQuantity(amount: number): number {
    if (typeof amount !== 'number' || !Number.isFinite(amount)) throw new Error('Quantidade inválida.');
    return amount;
}

function parseStockQuantity(amount: number): number {
    const value = parseQuantity(amount);
    if (Math.abs(value * 100 - Math.round(value * 100)) > 1e-6) {
        throw new Error('Use até duas casas decimais. Para quantidades menores, use gramas ou mililitros.');
    }
    return value;
}

function stockChanged() {
    revalidatePath('/dashboard/insumos');
    revalidatePath('/dashboard/menu');
}

async function transaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await pg.getClient();
    try {
        await client.query('BEGIN');
        const result = await work(client);
        await client.query('COMMIT');
        return result;
    } catch (error) {
        await client.query('ROLLBACK');
        throw error;
    } finally {
        client.release();
    }
}

export async function getInsumos(): Promise<Insumo[]> {
    const user = await getMe();
    if (!user?.empresaId) throw new Error('Não autorizado.');
    return pg.listAll<Insumo>(INSUMOS_TABLE, {
        where: { empresa_id: user.empresaId },
        sort: '-id',
    });
}

export async function getInsumosForManagement(): Promise<Array<Insumo & {
    quantidade_disponivel?: number;
    quantidade_reservada?: number;
}>> {
    const { empresaId } = await requireAdmin();
    const rows = await pg.listAll<Insumo>(INSUMOS_TABLE, { where: { empresa_id: empresaId }, sort: '-id' });
    if (rows.length) await releaseAbandonedCheckouts(Number(empresaId));
    const ids = rows.map(row => Number(row.id)).filter(id => Number.isSafeInteger(id) && id > 0 && id <= 2147483647);
    try {
        const balances = await stockFreeForOrder({ empresa_id: empresaId }, ids);
        return rows.map(row => {
            const b = balances.get(Number(row.id));
            if (!b || !Number.isFinite(b.physical) || !Number.isFinite(b.reservedByOthers)) return row;
            return {
                ...row, quantidade_atual: b.physical, quantidade_reservada: b.reservedByOthers,
                quantidade_disponivel: Math.max(0, Math.round((b.physical - b.reservedByOthers) * 1e6) / 1e6),
            };
        });
    } catch {
        // O saldo cadastrado ainda é útil; não mostre saldo disponível inventado.
        console.error('[INSUMOS] Não foi possível detalhar as reservas de estoque');
        return rows;
    }
}

export async function upsertInsumo(insumoData: unknown): Promise<Insumo> {
    const { empresaId } = await requireAdmin();
    const existingId = insumoData && typeof insumoData === 'object' && 'id' in insumoData
        ? insumoData.id
        : undefined;
    const updating = existingId !== undefined && existingId !== null;
    // Never reinterpret an existing balance and its recipes in another unit.
    const requestedUnit = insumoData && typeof insumoData === 'object' && 'unidade_medida' in insumoData
        ? insumoData.unidade_medida
        : undefined;
    const validated = InsumoSchema.safeParse(updating
        ? { ...(insumoData as object), quantidade_atual: 0, unidade_medida: requestedUnit ?? 'un' }
        : insumoData);
    if (!validated.success) throw new Error(validated.error.issues.map(issue => issue.message).join(', '));

    const { nome, unidade_medida, estoque_minimo, custo_por_unidade, quantidade_atual } = validated.data;
    if (!updating) parseStockQuantity(quantidade_atual);
    const unit = updating && requestedUnit == null ? null : unidade_medida.trim();
    const values = [empresaId, nome.trim(), unit, estoque_minimo, custo_por_unidade];
    if (!values[1] || unit === '') throw new Error('Informe o nome e a unidade do insumo.');
    const { rows: [result] } = updating
        ? await pg.query<Insumo>(
            `UPDATE insumos SET nome = $2, estoque_minimo = $4, custo_por_unidade = $5
              WHERE empresa_id = $1 AND id = $6
                AND ($3::text IS NULL OR LOWER(BTRIM(unidade_medida)) = LOWER($3::text))
              RETURNING *`,
            [...values, positiveId(validated.data.id!)],
        )
        : await pg.query<Insumo>(
            `INSERT INTO insumos (empresa_id, nome, unidade_medida, estoque_minimo, custo_por_unidade, quantidade_atual)
              VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
            [...values, quantidade_atual],
        );
    if (!result) throw new Error('Insumo não encontrado ou a unidade mudou. Cadastre um novo insumo para usar outra unidade.');
    stockChanged();
    return result;
}

export async function deleteInsumo(id: number | string) {
    const { empresaId } = await requireAdmin();
    const numericId = positiveId(id);
    await transaction(async client => {
        const balances = await stockFreeForOrder({ empresa_id: empresaId }, [numericId], client);
        const balance = balances.get(numericId);
        if (!balance) throw new Error('Insumo não encontrado.');
        if (balance.reservedByOthers > 0) throw new Error('Este insumo está reservado em pedidos em andamento.');

        const { rows: [links] } = await client.query<{ linked: boolean }>(
            'SELECT EXISTS (SELECT 1 FROM produto_insumos WHERE insumo_id = $1) AS linked',
            [numericId],
        );
        if (links?.linked) throw new Error('Remova este insumo das fichas técnicas antes de excluí-lo.');

        const { rows: [tables] } = await client.query<{ item_base: string | null }>(
            "SELECT to_regclass('item_base_insumo')::text AS item_base",
        );
        if (tables?.item_base) {
            const { rows: [baseLinks] } = await client.query<{ linked: boolean }>(
                'SELECT EXISTS (SELECT 1 FROM item_base_insumo WHERE insumo_id = $1) AS linked',
                [numericId],
            );
            if (baseLinks?.linked) throw new Error('Remova este insumo dos itens vinculados antes de excluí-lo.');
        }

        await client.query('DELETE FROM insumos WHERE empresa_id = $1 AND id = $2', [empresaId, numericId]);
    });
    stockChanged();
    return { success: true };
}

export async function getReceitaDoProduto(produtoId: number | string): Promise<ProdutoInsumo[]> {
    const { empresaId } = await requireRole(['admin', 'gerente']);
    const { rows } = await pg.query<ProdutoInsumo>(
        `SELECT r.id, r.produto_id, r.insumo_id,
                COALESCE(to_jsonb(r)->>'quantidade_necessaria', to_jsonb(r)->>'quantidade_usada')::numeric AS quantidade_necessaria
           FROM produto_insumos r
           JOIN produtos p ON p.id = r.produto_id AND p.empresa_id = $1
           JOIN insumos i ON i.id = r.insumo_id AND i.empresa_id = $1
          WHERE p.id = $2 ORDER BY r.id`,
        [empresaId, positiveId(produtoId)],
    );
    return rows;
}

export async function getTodasReceitas(): Promise<ProdutoInsumo[]> {
    const { empresaId } = await requireRole(['admin', 'gerente']);
    const { rows } = await pg.query<ProdutoInsumo>(
        `SELECT r.id, r.produto_id, r.insumo_id,
                COALESCE(to_jsonb(r)->>'quantidade_necessaria', to_jsonb(r)->>'quantidade_usada')::numeric AS quantidade_necessaria
           FROM produto_insumos r
           JOIN produtos p ON p.id = r.produto_id AND p.empresa_id = $1
           JOIN insumos i ON i.id = r.insumo_id AND i.empresa_id = $1
          ORDER BY r.id`,
        [empresaId],
    );
    return rows;
}

export async function saveReceitaDoProduto(
    produtoId: number | string,
    insumosList: { insumo_id: number | string; quantidade_necessaria: number }[],
) {
    const { empresaId } = await requireRole(['admin', 'gerente']);
    const product = positiveId(produtoId);
    if (!Array.isArray(insumosList) || insumosList.length > 1000) throw new Error('Ficha técnica inválida.');
    const recipe = insumosList.map(item => {
        const id = positiveId(item.insumo_id);
        const amount = parseStockQuantity(Number(item.quantidade_necessaria));
        if (amount < 0.01) throw new Error('A quantidade de cada insumo deve ser de pelo menos 0,01 na unidade cadastrada.');
        return { id, amount };
    });
    if (new Set(recipe.map(row => row.id)).size !== recipe.length) {
        throw new Error('Use cada insumo apenas uma vez na ficha técnica.');
    }

    await transaction(async client => {
        const owner = await client.query('SELECT id FROM produtos WHERE empresa_id = $1 AND id = $2 FOR UPDATE',
            [empresaId, product]);
        if (!owner.rows.length) throw new Error('Produto não encontrado.');

        if (recipe.length) {
            const found = await client.query(
                'SELECT id FROM insumos WHERE empresa_id = $1 AND id = ANY($2::int[]) ORDER BY id FOR UPDATE',
                [empresaId, recipe.map(row => row.id)],
            );
            if (found.rows.length !== recipe.length) throw new Error('Um ou mais insumos não estão disponíveis.');

            // Algumas instalações ainda têm colunas de vínculo duplicadas do esquema anterior.
            const { rows: fields } = await client.query<{ attname: string }>(
                `SELECT attname FROM pg_attribute
                  WHERE attrelid = 'produto_insumos'::regclass AND attnum > 0 AND NOT attisdropped
                    AND attname IN ('quantidade_necessaria', 'quantidade_usada', 'produtos', 'insumos', 'empresa_id')`,
            );
            const names = new Set(fields.map(row => row.attname));
            const columns = ['produto_id', 'insumo_id'];
            const values = ['$1', 'r.id'];
            for (const field of ['quantidade_necessaria', 'quantidade_usada']) {
                if (names.has(field)) { columns.push(field); values.push('r.amount'); }
            }
            if (columns.length === 2) throw new Error('A quantidade da ficha técnica não está disponível neste banco.');
            if (names.has('produtos')) { columns.push('produtos'); values.push('$1'); }
            if (names.has('insumos')) { columns.push('insumos'); values.push('r.id'); }
            if (names.has('empresa_id')) { columns.push('empresa_id'); values.push('$4'); }

            await client.query('DELETE FROM produto_insumos WHERE produto_id = $1', [product]);
            const params: unknown[] = [product, recipe.map(row => row.id), recipe.map(row => row.amount)];
            if (names.has('empresa_id')) params.push(empresaId);
            await client.query(
                `INSERT INTO produto_insumos (${columns.join(', ')})
                 SELECT ${values.join(', ')} FROM unnest($2::int[], $3::numeric[]) r(id, amount)`,
                params,
            );
        } else {
            await client.query('DELETE FROM produto_insumos WHERE produto_id = $1', [product]);
        }
    });
    stockChanged();
    return { success: true };
}

type AdjustmentMode = 'entrada' | 'ajuste';

async function applyAdjustment(
    id: number,
    amount: number,
    mode: AdjustmentMode | 'variacao',
    expectedCurrent?: number,
): Promise<Insumo> {
    const { empresaId } = await requireAdmin();
    const numericId = positiveId(id);
    const numericQty = parseStockQuantity(amount);
    if (mode === 'entrada' && numericQty <= 0) throw new Error('Informe uma entrada maior que zero.');
    if (mode === 'ajuste' && numericQty < 0) throw new Error('O saldo não pode ser negativo.');
    if (expectedCurrent !== undefined) parseQuantity(expectedCurrent);

    const result = await transaction(async client => {
        const stock = await stockFreeForOrder({ empresa_id: empresaId }, [numericId], client);
        const balance = stock.get(numericId);
        if (!balance) throw new Error('Insumo não encontrado.');
        if (mode === 'ajuste' && expectedCurrent !== undefined && balance.physical !== expectedCurrent) {
            throw new Error('O estoque mudou. Atualize a tela antes de corrigir o saldo.');
        }

        // Numeric in the database retains decimal precision and respects the
        // same row locks used for pending reservations and completed orders.
        const { rows: [updated] } = await client.query<Insumo>(
            `UPDATE insumos
                SET quantidade_atual = CASE WHEN $4 THEN $3::numeric ELSE COALESCE(quantidade_atual, 0) + $3::numeric END
              WHERE empresa_id = $1 AND id = $2
                AND (CASE WHEN $4 THEN $3::numeric ELSE COALESCE(quantidade_atual, 0) + $3::numeric END) >= $5::numeric
              RETURNING *`,
            [empresaId, numericId, numericQty, mode === 'ajuste', Math.max(0, balance.reservedByOthers)],
        );
        if (!updated) throw new Error('O saldo informado não cobre a quantidade reservada em pedidos.');
        return updated;
    });
    stockChanged();
    return result;
}

export async function adjustInsumo(
    id: number,
    amount: number,
    mode: AdjustmentMode,
    expectedCurrent?: number,
): Promise<Insumo> {
    if (mode !== 'entrada' && mode !== 'ajuste') throw new Error('Tipo de ajuste inválido.');
    if (mode === 'ajuste' && expectedCurrent === undefined) throw new Error('Atualize o saldo antes de corrigir o estoque.');
    return applyAdjustment(id, amount, mode, expectedCurrent);
}

export async function atualizarEstoqueInsumo(id: number, quantidade_alterada: number) {
    const updated = await applyAdjustment(id, quantidade_alterada, 'variacao');
    return { success: true, newQuantity: Number(updated.quantidade_atual) };
}

export async function setNovoEstoqueInsumo(id: number, nova_quantidade: number) {
    const updated = await applyAdjustment(id, nova_quantidade, 'ajuste');
    return { success: true, newQuantity: Number(updated.quantidade_atual) };
}
