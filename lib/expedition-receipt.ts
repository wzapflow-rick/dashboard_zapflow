import { readExpeditionAmount as amount, readExpeditionItemAmounts } from '@/lib/expedition-amounts';
import { getCompositeTicketNames, shouldShowCompositeTicketNames } from '@/lib/expedition-item-components';
import { getExpeditionPaymentStatus } from '@/lib/expedition-payment-display';
import { formatExpeditionScheduleLabel } from '@/lib/expedition-order-time';
import { getOrderFulfillment } from '@/lib/order-fulfillment';
import type { ExpeditionPixStatus } from '@/lib/integrated-pix';
import type { ReciboDados } from '@/lib/rawbt-print';
import { parsePedidoItens, type PedidoRow } from '@/lib/types/domain';

type ExpeditionReceiptOrder = Partial<Pick<PedidoRow,
    'id' | 'status' | 'itens' | 'subtotal' | 'taxa_entrega' | 'desconto' | 'valor_total' | 'troco_necessario' |
    'forma_pagamento' | 'tipo_pagamento' | 'tipo_entrega' | 'canal' | 'cliente_nome' | 'telefone_cliente' |
    'endereco_entrega' | 'bairro_entrega' | 'observacoes' | 'numero_mesa' | 'criado_em' | 'data_agendamento'>> & {
    nome_cliente?: string | null;
    empresa_nome?: string | null;
    nome_empresa?: string | null;
    total?: number | string | null;
    troco?: number | string | null;
    status_pix_expedicao?: ExpeditionPixStatus | null;
    aguarda_confirmacao_pix?: boolean;
    aguarda_cartao_agendado?: boolean;
    aguarda_cartao_online?: boolean;
    cartao_online_aprovado?: boolean;
};

const methods = new Map([['dinheiro', 'Dinheiro'], ['pix', 'Pix'], ['cartao', 'Cartão'], ['debito', 'Débito'], ['credito', 'Crédito']]);

export function buildExpeditionReceipt(order: ExpeditionReceiptOrder | null | undefined): ReciboDados {
    const data = order ?? {};
    const fulfillment = getOrderFulfillment(data);
    const showCompositeNames = shouldShowCompositeTicketNames(data);
    const mesa = data.numero_mesa;
    const rawMethod = data.forma_pagamento?.trim() || data.tipo_pagamento?.trim();
    const method = rawMethod?.toLowerCase();
    return {
        pedidoId: data.id,
        cancelado: data.status === 'cancelado',
        criadoEm: data.criado_em,
        agendamentoLabel: formatExpeditionScheduleLabel(data.data_agendamento, data.status),
        empresaNome: data.empresa_nome?.trim() || data.nome_empresa?.trim() || 'PEDIDO',
        fulfillment,
        mesaNumero: fulfillment === 'mesa' && typeof mesa === 'number' && Number.isInteger(mesa) && mesa > 0
            ? mesa : undefined,
        clienteNome: data.nome_cliente || data.cliente_nome || 'Cliente',
        clienteTelefone: data.telefone_cliente || '-',
        endereco: data.endereco_entrega ?? undefined,
        bairro: data.bairro_entrega ?? undefined,
        observacoes: data.observacoes ?? undefined,
        itens: parsePedidoItens(data.itens ?? null).filter(item => item && typeof item === 'object').map(item => {
            const { qtd, preco, subtotal } = readExpeditionItemAmounts(item);
            return {
                nome: String(item.produto || item.nome || 'Item'),
                qtd,
                preco: preco ?? 0,
                subtotal,
                componentes: showCompositeNames ? getCompositeTicketNames(item) : undefined,
                observacao: typeof item.observacao === 'string' ? item.observacao : undefined,
            };
        }),
        // Valores antigos sem subtotal mostram apenas o total armazenado, sem inventar composição.
        subtotal: amount(data.subtotal),
        taxaEntrega: amount(data.taxa_entrega),
        desconto: amount(data.desconto),
        total: amount(data.valor_total) ?? amount(data.total),
        formaPagamento: method ? methods.get(method) ?? rawMethod : undefined,
        statusPagamento: getExpeditionPaymentStatus(data),
        troco: method === 'dinheiro' ? amount(data.troco_necessario) ?? amount(data.troco) : undefined,
    };
}
