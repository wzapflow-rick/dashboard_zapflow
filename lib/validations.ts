import { z } from 'zod';
import { isReportDate } from '@/lib/report-dates';

const DANGEROUS_PATTERNS = [
    /<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi,
    /javascript:/gi,
    /on\w+\s*=/gi,
    /data:\s*text\/html/gi,
    /<iframe/gi,
    /<object/gi,
    /<embed/gi,
];

export function sanitizeString(str: string): string {
    if (typeof str !== 'string') return '';

    let sanitized = str
        .replace(/<[^>]*>/g, '')
        .replace(/[<>]/g, '')
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#x27;')
        .replace(/\//g, '&#x2F;')
        .trim();

    for (const pattern of DANGEROUS_PATTERNS) {
        sanitized = sanitized.replace(pattern, '');
    }

    return sanitized;
}

export function sanitizeHtml(str: string): string {
    if (typeof str !== 'string') return '';

    return str
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#x27;');
}

// Interfaces de Usuário
export interface User {
    userId: number;
    email: string;
    empresaId: number;
    nome: string;
    onboarded: boolean;
    controle_estoque: boolean;
    role: string;
    bloqueado?: boolean;
    source?: string;
    versaoSenha?: number;
}

// Auth
export const LoginSchema = z.object({
    email: z.string().email('E-mail inválido').min(3, 'E-mail deve ter pelo menos 3 caracteres'),
    password: z.string().min(6, 'Senha deve ter pelo menos 6 caracteres'),
});

// Products
export const ProductSchema = z.object({
    id: z.number().optional().or(z.string().optional()),
    nome: z.string().min(2, 'Nome muito curto').transform(sanitizeString),
    preco: z.coerce.number().min(0, 'Preço não pode ser negativo').default(0),
    categoria_id: z.any().optional().nullable(),
    categorias: z.any().optional().nullable(),
    descricao: z.string().optional(),
    disponivel: z.boolean().default(true),
    imagem_url: z.string().url().optional().or(z.literal('')).optional(),
    imagem: z.string().optional().or(z.literal('')),
    tamanhos: z.string().optional().nullable(),
}).passthrough();

// Categories
export const CategorySchema = z.object({
    id: z.number().optional().or(z.string().optional()),
    nome: z.string().min(2, 'Nome da categoria muito curto').transform(sanitizeString),
    ordem: z.coerce.number().int().default(0),
});

// Company Update
export const CompanyUpdateSchema = z.object({
    nome_fantasia: z.any().optional(),
    email: z.any().optional(),
    chave_pix: z.any().optional(),
    nome_recebedor_pix: z.any().optional(),
    nome_admin: z.any().optional(),
    telefone_loja: z.any().optional(),
    cnpj: z.any().optional(),
    endereco: z.any().optional(),
    cidade: z.any().optional(),
    estado: z.any().optional(),
    instancia_evolution: z.any().optional(),
    nincho: z.any().optional(),
    aceita_delivery: z.boolean().optional(),
    aceita_dinheiro: z.boolean().optional(),
    raio_entrega_automatico: z.any().optional(),
    valor_por_km: z.any().optional(),
    taxa_entrega_fixa: z.any().optional(),
    lat_loja: z.any().optional(),
    lng_loja: z.any().optional(),
    cobra_embalagem: z.any().optional(),
    valor_embalagem: z.any().optional(),
    controle_estoque: z.any().optional(),
    notificar_pedido_whatsapp: z.any().optional(),
}).passthrough();

// Orders (Admin update)
export const OrderStatusSchema = z.object({
    orderId: z.coerce.number().int(),
    status: z.enum(['pagamento_pendente', 'pendente', 'preparando', 'pronto', 'entrega', 'finalizado', 'cancelado']),
});

// Customers
export const CustomerSchema = z.object({
    nome: z.string().min(2, 'Nome obrigatório').transform(sanitizeString),
    telefone: z.string().min(10, 'Telefone inválido').transform(sanitizeString),
    endereco: z.string().optional().transform(val => val ? sanitizeString(val) : val),
    bairro: z.string().optional().transform(val => val ? sanitizeString(val) : val),
});

// Insumos
export const InsumoSchema = z.object({
    id: z.number().optional().or(z.string().optional()),
    nome: z.string().min(2, 'Nome muito curto').transform(sanitizeString),
    quantidade_atual: z.coerce.number().min(0, 'Quantidade não pode ser negativa'),
    unidade_medida: z.string().min(1, 'Unidade é obrigatória'),
    estoque_minimo: z.coerce.number().min(0, 'Estoque mínimo não pode ser negativo'),
    custo_por_unidade: z.coerce.number().min(0, 'Custo não pode ser negativo'),
});

// Grupos de Complementos
export const GrupoComplementoSchema = z.object({
    id: z.number().optional().or(z.string().optional()),
    nome: z.string().min(2, 'Nome muito curto').transform(sanitizeString),
    descricao: z.string().optional().transform(val => val ? sanitizeString(val) : val),
    tipo: z.enum(['unico', 'multipla']),
    max_opcoes: z.coerce.number().int().min(1, 'Mínimo 1 opção'),
    preco: z.coerce.number().min(0).optional(),
    produto_composto: z.boolean().default(false),
    obrigatorio: z.boolean().default(false),
});

// Itens de Complemento (sabores, etc)
export const ComplementoItemSchema = z.object({
    id: z.number().optional().or(z.string().optional()),
    nome: z.string().min(2, 'Nome muito curto').transform(sanitizeString),
    grupo_id: z.coerce.number().int().positive('Grupo é obrigatório'),
    preco: z.coerce.number().min(0, 'Preço não pode ser negativo'),
    disponivel: z.boolean().default(true),
});

// Grupos de Slots (opcionais)
export const GrupoSlotSchema = z.object({
    id: z.number().optional().or(z.string().optional()),
    nome: z.string().min(2, 'Nome muito curto').transform(sanitizeString),
    descricao: z.string().optional().transform(val => val ? sanitizeString(val) : val),
    tipo: z.enum(['fracionado', 'adicional']),
    qtd_slots: z.coerce.number().int().min(1, 'Mínimo 1 slot'),
    regra_preco: z.enum(['mais_caro', 'media', 'soma']),
    min_slots: z.coerce.number().int().min(0),
    max_slots: z.coerce.number().int().min(1),
    modo_preco: z.enum(['por_item', 'fixo']).default('por_item'),
    preco_fixo: z.coerce.number().min(0).default(0),
    completamentos_ids: z.array(z.number()).default([]),
    categoria_id: z.any().optional().nullable(),
});

// Itens Base (sabores para slots)
export const ItemBaseSchema = z.object({
    id: z.number().optional().or(z.string().optional()),
    nome: z.string().min(2, 'Nome muito curto').transform(sanitizeString),
    preco_sugerido: z.coerce.number().min(0, 'Preço não pode ser negativo'),
    preco_custo: z.coerce.number().min(0, 'Custo não pode ser negativo'),
});

// Horários de Funcionamento
export const HorarioSchema = z.object({
    dia_semana: z.coerce.number().int().min(0).max(6),
    hora_abertura: z.string().regex(/^\d{2}:\d{2}$/, 'Formato HH:MM'),
    hora_fechamento: z.string().regex(/^\d{2}:\d{2}$/, 'Formato HH:MM'),
    fechado_o_dia_todo: z.boolean().default(false),
});

// Customer Update (com telefone obrigatório para upsert)
export const CustomerUpsertSchema = z.object({
    telefone: z.string().min(10, 'Informe um telefone válido com DDD.').transform(sanitizeString),
    nome: z.string().trim().transform((nome, ctx) => {
        if (!nome) return undefined;
        const sanitized = sanitizeString(nome).trim();
        if (sanitized.length < 2) {
            ctx.addIssue({ code: 'custom', message: 'Se informar o nome, use pelo menos 2 caracteres.' });
            return z.NEVER;
        }
        return sanitized;
    }).optional(),
    bairro_entrega: z.string().optional().transform(val => val ? sanitizeString(val) : val),
    endereco_completo: z.string().optional().transform(val => val ? sanitizeString(val) : val),
});

// Cupons de Desconto
const optionalCouponDate = z.preprocess(
    value => typeof value === 'string' ? value.trim() || null : value,
    z.string().refine(isReportDate, 'Informe uma data válida.').nullish(),
).optional().transform(value => value ?? null);

export const CouponSchema = z.object({
    id: z.number().optional().or(z.string().optional()),
    codigo: z.string().min(3, 'Código muito curto').max(20, 'Código muito longo').transform(v => v.toUpperCase().trim()),
    tipo: z.enum(['percentual', 'valor_fixo']),
    valor: z.coerce.number().positive('Valor deve ser positivo'),
    valor_minimo_pedido: z.coerce.number().min(0).default(0),
    limite_uso: z.preprocess(
        value => value === null || (typeof value === 'string' && !value.trim()) ? undefined : value,
        z.coerce.number().int().min(1).optional(),
    ).optional(),
    usos_atuais: z.coerce.number().int().min(0).default(0),
    data_inicio: optionalCouponDate,
    data_fim: optionalCouponDate,
    ativo: z.boolean().default(true),
}).superRefine(({ tipo, valor, data_inicio, data_fim }, ctx) => {
    if (tipo === 'percentual' && valor > 100) {
        ctx.addIssue({ code: 'custom', path: ['valor'], message: 'O desconto percentual não pode passar de 100%.' });
    }
    if (data_inicio && data_fim && isReportDate(data_inicio) && isReportDate(data_fim) && data_fim < data_inicio) {
        ctx.addIssue({ code: 'custom', path: ['data_fim'], message: 'A data de fim não pode ser anterior à data de início.' });
    }
});

// Programa de Fidelidade - Configuração
export const LoyaltyConfigSchema = z.object({
    pontos_por_real: z.coerce.number().min(0.01, 'Mínimo 0.01 ponto por real').default(1),
    valor_ponto: z.coerce.number().min(0.01, 'Mínimo R$ 0.01 por ponto').default(0.10),
    pontos_para_desconto: z.coerce.number().int().min(1, 'Mínimo 1 ponto').default(100),
    desconto_tipo: z.enum(['percentual', 'valor_fixo']).default('valor_fixo'),
    desconto_valor: z.coerce.number().min(0).default(10),
    pontos_para_item_gratis: z.coerce.number().int().min(1).optional(),
    ativo: z.boolean().default(true),
});

// Resgate de Pontos
export const LoyaltyRedeemSchema = z.object({
    cliente_telefone: z.string().min(10, 'Telefone inválido'),
    pontos_resgatar: z.coerce.number().int().min(1, 'Mínimo 1 ponto'),
});
