import { cache } from 'react';
import { pg } from '@/lib/postgres';
import { 
    PRODUTOS_TABLE, 
    CATEGORIAS_TABLE, 
    GRUPOS_COMPLEMENTOS_TABLE, 
    COMPLEMENTOS_TABLE, 
    CONFIGURACOES_LOJA_TABLE, 
    LOYALTY_CONFIG_TABLE,
    PRODUTOS_METADADOS_TABLE,
    PRODUTO_GRUPOS_COMPLEMENTOS_TABLE,
} from '@/lib/tables';
import { resolvePublicMenuCompany } from '@/lib/public-menu-company';
import { getPlanAccess } from '@/lib/plan-access';
import { getActivePublicMenuPlan } from '@/lib/public-menu-plan';
import { HORARIOS_TABLE } from '@/lib/tables';
import { getStatusLoja, type Horario } from '@/lib/horarios';
import { isControleEstoqueAtivo } from '@/lib/types/domain';
import { releaseAbandonedCheckouts } from '@/lib/abandoned-checkout';
import { readPublicMenuStockAvailability } from '@/lib/public-menu-stock';

// React cache: generateMetadata e a pagina chamam getPublicMenu na mesma
// requisicao; sem isso todas as queries rodavam 2x por acesso ao cardapio.
export const getPublicMenu = cache(loadPublicMenu);

async function loadPublicMenu(slug: string) {
    try {
        const empresa = await resolvePublicMenuCompany(slug);
        if (!empresa) {
            console.error(`[MENU_DEBUG] Nenhuma empresa encontrada para slug: ${slug}`);
            return null;
        }

        const empresaId = empresa.id;
        empresa.nome = empresa.nome_fantasia || empresa.nome || 'ZapFlash';
        
        
        const planoAtivo = await getActivePublicMenuPlan(empresa);
        if (!planoAtivo) {
            return {
                blocked: true,
                reason: 'no_subscription',
                empresa: {
                    id: empresaId,
                    nome: empresa.nome,
                    logo: empresa.logo || null,
                }
            };
        }

        // 2. BUSCA DE DADOS EM PARALELO
        const [configData, categorias, todosProdutos, todosGrupos, todosItens, loyaltyConfig, produtosMetadados, horariosData, vinculosGrupos] = await Promise.all([
            pg.list(CONFIGURACOES_LOJA_TABLE, { 
                where: { empresa_id: empresaId } 
            }).catch(() => ({ list: [] })),
            pg.listAll(CATEGORIAS_TABLE, { where: { empresa_id: empresaId } }).catch(() => []),
            pg.listAll(PRODUTOS_TABLE, { where: { empresa_id: empresaId } }).catch(() => []),
            pg.listAll(GRUPOS_COMPLEMENTOS_TABLE, { where: { empresa_id: empresaId } }).catch(() => []),
            pg.listAll(COMPLEMENTOS_TABLE, { where: { empresa_id: empresaId } }).catch(() => []),
            getPlanAccess(planoAtivo).features.loyalty
                ? pg.findOne(LOYALTY_CONFIG_TABLE, { where: { empresa_id: empresaId } }).catch(() => null)
                : Promise.resolve(null),
            // Antes carregava os metadados de TODAS as empresas a cada acesso.
            pg.raw<any>(
                `SELECT * FROM "${PRODUTOS_METADADOS_TABLE}"
                 WHERE produto_id::text IN (SELECT id::text FROM "${PRODUTOS_TABLE}" WHERE empresa_id = $1)`,
                [empresaId]
            ).catch(() => []),
            pg.listAll(HORARIOS_TABLE, { where: { empresa_id: empresaId } }).catch(() => []),
            pg.listAll(PRODUTO_GRUPOS_COMPLEMENTOS_TABLE, { where: { empresa_id: empresaId } }).catch(() => []),
        ]);

        const config = configData.list && configData.list.length > 0 ? configData.list[0] : null;

        const parseIds = (raw: unknown): number[] =>
            raw ? (typeof raw === 'string' ? raw.split(',').map(Number) : (raw as number[])) : [];
        const metadataByProduto = new Map<number, any>();
        for (const m of produtosMetadados || []) metadataByProduto.set(Number(m.produto_id), m);
        const grupoById = new Map<number, any>();
        for (const g of todosGrupos || []) grupoById.set(Number(g.id), g);
        const itensByGrupo = new Map<number, { id: any; nome: any; preco: number }[]>();
        for (const i of todosItens || []) {
            if (i.disponivel === false || i.disponivel === 'f' || i.disponivel === 0) continue;
            const item = { id: i.id, nome: i.nome, preco: Number(i.preco ?? 0) };
            const gids = i.grupo_id != null ? [Number(i.grupo_id)] : parseIds(i.grupos_ids);
            for (const gid of gids) {
                const list = itensByGrupo.get(gid);
                if (list) list.push(item);
                else itensByGrupo.set(gid, [item]);
            }
        }
        const gruposByProduto = new Map<number, number[]>();
        for (const v of [...(vinculosGrupos || [])].sort((a: any, b: any) => (Number(a.ordem) || 0) - (Number(b.ordem) || 0))) {
            const pid = Number(v.produto_id);
            const list = gruposByProduto.get(pid);
            if (list) list.push(Number(v.grupo_complemento_id));
            else gruposByProduto.set(pid, [Number(v.grupo_complemento_id)]);
        }

        // Status de funcionamento: respeita os horarios E os overrides manuais do
        // lojista - fechamento manual ("Fechar a Loja", expira na proxima abertura)
        // e abertura manual ("Abrir a Loja", forca aberto fora do horario ate o fim
        // do dia, ex.: feriado).
        const horarios = (horariosData || []) as Horario[];
        const { aberto: lojaAberta, proximaAbertura } = getStatusLoja(
            horarios,
            (config?.fechado_manual_ate as string | null | undefined) ?? null,
            (config?.aberto_manual_ate as string | null | undefined) ?? null,
        );

        if (config) {
            if (config.logo) empresa.logo = config.logo;
            if (config.banner) empresa.banner = config.banner;
        }

        // 3. ORGANIZAÇÃO DOS PRODUTOS (ordenar categorias pela ordem)
        // Produto indisponivel (toggle "Disponibilidade" desligado no admin) NUNCA
        // pode aparecer no cardapio publico. O flag vem do Postgres podendo ser
        // boolean false, 0 ou 'f'/'false'; qualquer um desses conta como esgotado.
        // null/undefined = disponivel (mesmo default usado no admin).
        const isDisponivel = (p: any) =>
            p.disponivel !== false &&
            p.disponivel !== 0 &&
            p.disponivel !== 'f' &&
            p.disponivel !== 'false';

        const visibleProducts = todosProdutos.filter(isDisponivel);
        if (isControleEstoqueAtivo(empresa)) await releaseAbandonedCheckouts(Number(empresaId));
        const outOfStock = new Set(
            isControleEstoqueAtivo(empresa)
                ? await readPublicMenuStockAvailability(Number(empresaId), visibleProducts.map(product => Number(product.id)))
                    .catch(() => {
                        // Estoque indisponível não derruba a navegação; o checkout
                        // ainda exige a validação transacional antes de aceitar.
                        console.error('[MENU_STOCK] Não foi possível conferir o estoque do cardápio');
                        return [];
                    })
                : [],
        );

        const categoriasOrdenadas = [...(categorias || [])].sort((a: any, b: any) => (a.ordem || 0) - (b.ordem || 0));
        
        const grouped = categoriasOrdenadas.map((cat: any) => {
            // Ordena os produtos pela coluna "ordem" (menor primeiro) e, como
            // criterio de desempate, pelo id. Lojas que nao definiram "ordem"
            // (todos os produtos com ordem = 0) mantem a ordem atual.
            const ordenarPorOrdem = (a: any, b: any) => {
                const diff = (Number(a.ordem) || 0) - (Number(b.ordem) || 0);
                return diff !== 0 ? diff : (Number(a.id) || 0) - (Number(b.id) || 0);
            };

            const productsInCategory = (todosProdutos || []).filter((p: any) => 
                (p.categoria_id === cat.id) && p.tipo !== 'composto' && isDisponivel(p)
            ).sort(ordenarPorOrdem);
            const compositeInCategory = (todosProdutos || []).filter((p: any) => 
                (p.categoria_id === cat.id) && p.tipo === 'composto' && isDisponivel(p)
            ).sort(ordenarPorOrdem);

            return {
                id: cat.id,
                nome: cat.nome,
                products: productsInCategory.map((p: any) => {
                    const saborGroups: any[] = [];
                    const additionalGroups: any[] = [];
                    const groupIds = gruposByProduto.get(Number(p.id)) ?? parseIds(p.complementos_ids);
                    
                    groupIds.forEach((gid: number) => {
                        const grupo = grupoById.get(Number(gid));
                        if (grupo) {
                            const compGroup = {
                                ...grupo,
                                items: itensByGrupo.get(Number(gid)) ?? []
                            };
                            if (grupo.tipo === 'sabor') saborGroups.push(compGroup);
                            else additionalGroups.push({ ...compGroup, maximo: grupo.maximo ?? grupo.max_opcoes });
                        }
                    });

                    const metadata = metadataByProduto.get(Number(p.id));
                    
                    let recomendacoes = null;
                    let tamanhos = null;

                    const rawRecom = metadata?.recomendacoes;
                    const rawTamanhos = metadata?.tamanhos;

                    try {
                        if (rawRecom && typeof rawRecom === 'string') {
                            recomendacoes = JSON.parse(rawRecom);
                        } else if (rawRecom && typeof rawRecom === 'object') {
                            recomendacoes = rawRecom;
                        }
                        
                        if (rawTamanhos && typeof rawTamanhos === 'string') {
                            tamanhos = JSON.parse(rawTamanhos);
                        } else if (rawTamanhos && typeof rawTamanhos === 'object') {
                            tamanhos = rawTamanhos;
                        }
                    } catch (e) {
                        console.error('Error parsing metadata JSON', e);
                    }

                    return {
                        id: p.id,
                        nome: String(p.nome || ""),
                        descricao: p.descricao || "",
                        preco: Number(p.preco ?? 0),
                        imagem: p.imagem || null,
                        disponivel: p.disponivel !== false && p.disponivel !== 0,
                        sem_estoque: outOfStock.has(Number(p.id)),
                        destaque: p.destaque === true || p.destaque === 1,
                        tag: p.tag || null,
                        ordem: Number(p.ordem ?? 0),
                        tamanhos: tamanhos || null,
                        recomendacoes: recomendacoes || null,
                        saborGroups,
                        additionalGroups
                    };
                }),
                compositeProducts: compositeInCategory.map((p: any) => {
                    const metadata = metadataByProduto.get(Number(p.id));
                    
                    let recomendacoes = null;
                    let tamanhos = null;

                    const rawRecom = metadata?.recomendacoes;
                    const rawTamanhos = metadata?.tamanhos;

                    try {
                        if (rawRecom && typeof rawRecom === 'string') {
                            recomendacoes = JSON.parse(rawRecom);
                        } else if (rawRecom && typeof rawRecom === 'object') {
                            recomendacoes = rawRecom;
                        }
                        
                        if (rawTamanhos && typeof rawTamanhos === 'string') {
                            tamanhos = JSON.parse(rawTamanhos);
                        } else if (rawTamanhos && typeof rawTamanhos === 'object') {
                            tamanhos = rawTamanhos;
                        }
                    } catch (e) {
                        console.error('Error parsing metadata JSON', e);
                    }

                    return {
                        id: p.id,
                        nome: String(p.nome || ""),
                        descricao: p.descricao || "",
                        preco: Number(p.preco ?? 0),
                        imagem: p.imagem || null,
                        tag: p.tag || null,
                        tamanhos: tamanhos || null,
                        recomendacoes: recomendacoes || null,
                        tipo: 'composto',
                        sem_estoque: outOfStock.has(Number(p.id))
                    };
                })
            };
        });

        return {
            empresa,
            aceitaCupom: getPlanAccess(planoAtivo).features.coupons,
            lojaAberta,
            proximaAbertura,
            grouped,
            compositeProducts: visibleProducts.filter(p => p.tipo === 'composto').map(p => ({
                ...p, sem_estoque: outOfStock.has(Number(p.id)),
            })),
            upsellProducts: visibleProducts.filter(p => !outOfStock.has(Number(p.id))).map((p: any) => ({
                id: p.id,
                nome: String(p.nome || ''),
                preco: Number(p.preco ?? 0),
                imagem: p.imagem || null,
                descricao: p.descricao || '',
                tag: p.tag || null
            })),
            loyaltyConfig,
            allGroups: (todosGrupos || []).map((g: any) => ({
                ...g,
                items: itensByGrupo.get(Number(g.id)) ?? []
            }))
        };
    } catch (error) {
        console.error('[MENU_DEBUG] Erro Crítico:', error);
        return null;
    }
}
