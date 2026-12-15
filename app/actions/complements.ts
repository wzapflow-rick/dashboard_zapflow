'use server';

import type { ProdutoInsumo } from './insumos';

import { getMe } from '@/lib/session-server';
import { getReceitaDoProduto } from './insumos';
import { pg } from '@/lib/postgres';
import {
  GRUPOS_COMPLEMENTOS_TABLE,
  COMPLEMENTOS_TABLE,
  PRODUTO_GRUPOS_COMPLEMENTOS_TABLE,
  PRODUTO_INSUMOS_TABLE,
  PRODUTOS_TABLE,
} from '@/lib/tables';

// --- GRUPOS DE COMPLEMENTOS ---

export async function getGruposComplementos() {
    try {
        const user = await getMe();
        if (!user?.empresaId) return [];

        const data = await pg.list(GRUPOS_COMPLEMENTOS_TABLE, {
            where: { empresa_id: user.empresaId },
        });
        return (data.list || []).map((g: any) => ({ ...g, id: g.id }));
    } catch (e) {
        console.error('getGruposComplementos error:', e);
        return [];
    }
}

export async function upsertGrupoComplemento(grupo: any) {
    try {
        const user = await getMe();
        if (!user?.empresaId) throw new Error('Não autorizado');

        const payload: any = {
            ...grupo,
            empresa_id: user.empresaId
        };

        delete payload.Id;

        let data;
        if (payload.id) {
            const existing = await pg.findOne<any>(GRUPOS_COMPLEMENTOS_TABLE, {
                where: { id: Number(payload.id), empresa_id: user.empresaId },
            });
            if (!existing) throw new Error('Grupo não encontrado');
            data = await pg.update(GRUPOS_COMPLEMENTOS_TABLE, payload);
        } else {
            delete payload.id;
            data = await pg.create(GRUPOS_COMPLEMENTOS_TABLE, payload);
        }

        return { ...payload, ...data, id: (data as any).id };
    } catch (e: any) {
        throw new Error(e.message || 'Erro ao salvar grupo');
    }
}

export async function deleteGrupoComplemento(id: number) {
    try {
        await pg.delete(GRUPOS_COMPLEMENTOS_TABLE, id);
        return { success: true };
    } catch (e: any) {
        throw new Error(e.message || 'Erro ao deletar grupo');
    }
}

// Criação rápida no editor do produto: o grupo e as opções são gravados juntos.
export async function createQuickComplementGroup(
    name: string,
    maxOptions: number,
    options: { nome: string; preco: number }[],
): Promise<{ id: number } | { error: string }> {
    const user = await getMe();
    if (!user?.empresaId) return { error: 'Não autorizado.' };

    const groupName = typeof name === 'string' ? name.trim() : '';
    if (!groupName || !Array.isArray(options) || options.length === 0) {
        return { error: 'Informe o nome do grupo e pelo menos uma opção.' };
    }
    if (![1, 2, 3, 5, 10, 20].includes(maxOptions)) {
        return { error: 'Escolha uma quantidade máxima válida.' };
    }
    if (options.some((option) => !option || typeof option.nome !== 'string' ||
        !option.nome.trim() || !Number.isFinite(option.preco) || option.preco < 0)) {
        return { error: 'Informe um nome e um preço válido para cada opção.' };
    }

    try {
        const client = await pg.getClient();
        try {
            const { rows } = await client.query<{ grupo_id: number }>(
                `WITH novo_grupo AS (
                    INSERT INTO "${GRUPOS_COMPLEMENTOS_TABLE}"
                        (empresa_id, nome, tipo, max_opcoes, obrigatorio, produto_composto)
                    VALUES ($1, $2, 'multipla', $3, false, false)
                    RETURNING id, empresa_id
                )
                INSERT INTO "${COMPLEMENTOS_TABLE}"
                    (empresa_id, grupo_id, nome, preco, disponivel)
                SELECT g.empresa_id, g.id, opcao.nome, opcao.preco, true
                FROM novo_grupo g
                CROSS JOIN jsonb_to_recordset($4::jsonb) AS opcao(nome text, preco numeric)
                RETURNING grupo_id`,
                [user.empresaId, groupName, maxOptions, JSON.stringify(options.map(
                    ({ nome, preco }) => ({ nome: nome.trim(), preco }),
                ))],
            );
            if (!rows[0]?.grupo_id) return { error: 'Não foi possível criar o grupo.' };
            return { id: rows[0].grupo_id };
        } finally {
            client.release();
        }
    } catch (error) {
        console.error('Erro ao criar grupo rápido de adicionais:', error);
        return { error: 'Não foi possível criar o grupo de adicionais.' };
    }
}

// --- ITENS DE COMPLEMENTOS ---

export async function getItensDoGrupo(grupoId: number) {
    try {
        const data = await pg.list(COMPLEMENTOS_TABLE, {
            where: { grupo_id: grupoId },
        });
        return (data.list || []).map((i: any) => ({ ...i, id: i.id }));
    } catch (e) {
        console.error('getItensDoGrupo error:', e);
        return [];
    }
}

export async function upsertItemComplemento(item: any) {
    try {
        const user = await getMe();
        if (!user?.empresaId) throw new Error('Não autorizado');

        const payload: any = { ...item };
        const grupoId = Number(payload.grupo_id);
        if (!Number.isInteger(grupoId) || grupoId <= 0) throw new Error('Grupo inválido');

        const grupo = await pg.findOne<any>(GRUPOS_COMPLEMENTOS_TABLE, {
            where: { id: grupoId, empresa_id: user.empresaId },
        });
        if (!grupo) throw new Error('Grupo de adicionais não encontrado');

        delete payload.Id;

        let data;
        if (payload.id) {
            const existing = await pg.findOne<any>(COMPLEMENTOS_TABLE, {
                where: { id: Number(payload.id), grupo_id: grupoId },
            });
            if (!existing) throw new Error('Opção não encontrada neste grupo');
            data = await pg.update(COMPLEMENTOS_TABLE, payload);
        } else {
            delete payload.id;
            data = await pg.create(COMPLEMENTOS_TABLE, payload);
        }

        return { ...payload, ...data, id: (data as any).id };
    } catch (e: any) {
        throw new Error(e.message || 'Erro ao salvar item do complemento');
    }
}

export async function deleteItemComplemento(id: number) {
    try {
        await pg.delete(COMPLEMENTOS_TABLE, id);
        return { success: true };
    } catch (e: any) {
        throw new Error(e.message || 'Erro ao deletar item do complemento');
    }
}

// --- VINCULAÇÃO DE GRUPOS A PRODUTOS ---

export async function getGruposDoProduto(produtoId: number): Promise<number[]> {
    try {
        const user = await getMe();
        if (!user?.empresaId) return [];

        const rows = await pg.listAll<any>(PRODUTO_GRUPOS_COMPLEMENTOS_TABLE, {
            where: { produto_id: produtoId, empresa_id: user.empresaId },
        });
        return [...rows]
            .sort((a, b) => (Number(a.ordem) || 0) - (Number(b.ordem) || 0))
            .map((r) => Number(r.grupo_complemento_id))
            .filter((id) => Number.isFinite(id));
    } catch (e) {
        console.error('getGruposDoProduto error:', e);
        return [];
    }
}

export async function updateGruposDoProduto(produtoId: number, grupoIds: number[]) {
    const user = await getMe();
    if (!user?.empresaId) throw new Error('Não autorizado');
    const empresaId = user.empresaId;

    const produto = await pg.findOne<any>(PRODUTOS_TABLE, {
        where: { id: produtoId, empresa_id: empresaId },
    });
    if (!produto) throw new Error('Produto não encontrado');

    const uniqueIds = [...new Set(grupoIds.map(Number).filter((id) => Number.isInteger(id) && id > 0))];

    // Só aceita grupos da própria empresa.
    const gruposEmpresa = await pg.listAll<any>(GRUPOS_COMPLEMENTOS_TABLE, {
        where: { empresa_id: empresaId },
    });
    const gruposValidos = new Set(gruposEmpresa.map((g) => Number(g.id)));
    const novos = uniqueIds.filter((id) => gruposValidos.has(id));

    try {
        await pg.raw(
            `DELETE FROM "${PRODUTO_GRUPOS_COMPLEMENTOS_TABLE}" WHERE produto_id = $1 AND empresa_id = $2`,
            [produtoId, empresaId]
        );
        for (const [ordem, grupoId] of novos.entries()) {
            await pg.create(PRODUTO_GRUPOS_COMPLEMENTOS_TABLE, {
                produto_id: produtoId,
                grupo_complemento_id: grupoId,
                empresa_id: empresaId,
                ordem,
            });
        }
        return { success: true };
    } catch (e) {
        console.error('updateGruposDoProduto error:', e);
        throw new Error('Erro ao atualizar adicionais do produto');
    }
}

// --- FICHA TÉCNICA DO COMPLEMENTO (COMPLEMENTO_INSUMO) ---

export async function getReceitaDoComplemento(complementoId: number): Promise<ProdutoInsumo[]> {
    try {
        const data = await pg.list<ProdutoInsumo>(PRODUTO_INSUMOS_TABLE, {
            where: { complemento_id: complementoId },
        });
        return data.list || [];
    } catch (e) {
        console.error('getReceitaDoComplemento error:', e);
        return [];
    }
}

export async function saveReceitaDoComplemento(complementoId: number, insumosList: { insumo_id: number, quantidade_necessaria: number }[]) {
    try {
        // Deletar receita atual
        const existingData = await pg.list(PRODUTO_INSUMOS_TABLE, {
            where: { complemento_id: complementoId },
        });
        if (existingData.list?.length > 0) {
            for (const r of existingData.list) {
                await pg.delete(PRODUTO_INSUMOS_TABLE, (r as any).id);
            }
        }

        // Inserir novos
        if (insumosList.length > 0) {
            for (const item of insumosList) {
                await pg.create(PRODUTO_INSUMOS_TABLE, {
                    complemento_id: complementoId,
                    insumo_id: item.insumo_id,
                    quantidade_necessaria: item.quantidade_necessaria
                });
            }
        }
        return { success: true };
    } catch (e) {
        console.error('saveReceitaDoComplemento error:', e);
        throw e;
    }
}

// --- CADASTRO EM MASSA (PRODUTOS -> COMPLEMENTOS) ---

export async function bulkCreateComplements(grupoId: number, products: any[], fator: number = 1) {
    try {
        for (const product of products) {
            const payload = {
                grupo_id: grupoId,
                nome: product.nome,
                preco: product.preco,
                descricao: product.descricao || '',
                fator_proporcao: fator,
                status: true
            };

            const compData = await pg.create(COMPLEMENTOS_TABLE, payload) as any;
            const compId = compData.id;

            const receitaProduto = await getReceitaDoProduto(product.id);
            if (receitaProduto && receitaProduto.length > 0) {
                await saveReceitaDoComplemento(compId, receitaProduto.map((r: any) => ({
                    insumo_id: r.insumo_id,
                    quantidade_necessaria: r.quantidade_necessaria
                })));
            }
        }
        return { success: true };
    } catch (e) {
        console.error('bulkCreateComplements error:', e);
        throw e;
    }
}

// --- INSUMOS FIXOS DO GRUPO ---

export async function getInsumosDoGrupo(grupoId: number): Promise<ProdutoInsumo[]> {
    try {
        const data = await pg.list<ProdutoInsumo>(PRODUTO_INSUMOS_TABLE, {
            where: { grupo_id: grupoId },
        });
        return data.list || [];
    } catch (e) {
        console.error('getInsumosDoGrupo error:', e);
        return [];
    }
}

export async function saveInsumosDoGrupo(grupoId: number, insumosList: { insumo_id: number, quantidade_necessaria: number }[]) {
    try {
        // Deletar registros atuais
        const existingData = await pg.list(PRODUTO_INSUMOS_TABLE, {
            where: { grupo_id: grupoId },
        });
        if (existingData.list?.length > 0) {
            for (const r of existingData.list) {
                await pg.delete(PRODUTO_INSUMOS_TABLE, (r as any).id);
            }
        }

        // Inserir novos
        if (insumosList.length > 0) {
            for (const item of insumosList) {
                await pg.create(PRODUTO_INSUMOS_TABLE, {
                    grupo_id: grupoId,
                    insumo_id: item.insumo_id,
                    quantidade_necessaria: item.quantidade_necessaria
                });
            }
        }
        return { success: true };
    } catch (e) {
        console.error('saveInsumosDoGrupo error:', e);
        throw e;
    }
}
