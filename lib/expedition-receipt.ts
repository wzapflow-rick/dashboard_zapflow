import { getOrderFulfillment } from '@/lib/order-fulfillment';
import type { ExpeditionPixStatus } from '@/lib/integrated-pix';
import type { ReciboDados } from '@/lib/rawbt-print';
import { parsePedidoItens, type PedidoRow } from '@/lib/types/domain';

type ExpeditionReceiptOrder = Partial<Pick<PedidoRow,
    'id' | 'status' | 'itens' | 'subtotal' | 'taxa_entrega' | 'desconto' | 'valor_total' | 'troco_necessario' |
    'forma_pagamento' | 'tipo_pagamento' | 'tipo_entrega' | 'cliente_nome' | 'telefone_cliente' |
    'endereco_entrega' | 'bairro_entrega' | 'observacoes'>> & {
    nome_cliente?: string | null;
    empresa_nome?: string;
    nome_empresa?: string;
    total?: number | string | null;
    troco?: number | string | null;
    status_pix_expedicao?: ExpeditionPixStatus | null;
    aguarda_confirmacao_pix?: boolean;
};

function amount(value: unknown): number | undefined {
    if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return undefined;
    const n = Number(value);
    return Number.isFinite(n) && n >= 0 ? n : undefined;
}

const methods = new Map([['dinheiro', 'Dinheiro'], ['pix', 'Pix'], ['cartao', 'Cartão'], ['debito', 'Débito'], ['credito', 'Crédito']]);
const pixStates: Record<ExpeditionPixStatus, string> = {
    confirmado: 'Pix confirmado',
    aguardando: 'Pix aguardando confirmação',
    verificando: 'Pix em verificação',
    encerrado: 'Cobrança Pix encerrada',
    nao_iniciado: 'Cobrança Pix não iniciada',
};

export function buildExpeditionReceipt(order: ExpeditionReceiptOrder | null | undefined): ReciboDados {
    const data = order ?? {};
    const rawMethod = data.forma_pagamento?.trim() || data.tipo_pagamento?.trim();
    const method = rawMethod?.toLowerCase();
    const pixStatus = data.status_pix_expedicao;
    const statusPagamento = method === 'pix' && data.status !== 'cancelado'
        ? (pixStatus ? pixStates[pixStatus] : data.aguarda_confirmacao_pix ? pixStates.aguardando : undefined)
        : undefined;

    return {
        pedidoId: data.id,
        empresaNome: data.empresa_nome || data.nome_empresa || 'PEDIDO',
        isDelivery: getOrderFulfillment(data) === 'delivery',
        clienteNome: data.nome_cliente || data.cliente_nome || 'Cliente',
        clienteTelefone: data.telefone_cliente || '-',
        endereco: data.endereco_entrega ?? undefined,
        bairro: data.bairro_entrega ?? undefined,
        observacoes: data.observacoes ?? undefined,
        itens: parsePedidoItens(data.itens ?? null).filter(item => item && typeof item === 'object').map(item => ({
            nome: String(item.produto || item.nome || 'Item'),
            qtd: amount(item.quantidade ?? item.qtd) || 1,
            preco: amount(item.preco ?? item.preco_unitario ?? item.valor_unitario ?? item.valor) ?? 0,
            subtotal: amount(item.subtotal),
            observacao: typeof item.observacao === 'string' ? item.observacao : undefined,
        })),
        // Valores antigos sem subtotal mostram apenas o total armazenado, sem inventar composição.
        subtotal: amount(data.subtotal),
        taxaEntrega: amount(data.taxa_entrega),
        desconto: amount(data.desconto),
        total: amount(data.valor_total) ?? amount(data.total),
        formaPagamento: method ? methods.get(method) ?? rawMethod : undefined,
        statusPagamento,
        troco: method === 'dinheiro' ? amount(data.troco_necessario) ?? amount(data.troco) : undefined,
    };
}
