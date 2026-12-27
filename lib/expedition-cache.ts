import type { OrderWithClient } from '@/app/actions/orders';
import type { CachedOrder } from '@/lib/offline-store';
import { getCompositeTicketNames, MANUAL_ORDER_CHANNEL, shouldShowCompositeTicketNames } from '@/lib/expedition-item-components';
import { parsePedidoItens } from '@/lib/types/domain';
import type { User } from '@/lib/validations';

export function getExpeditionCacheScope(user: User): string {
  return JSON.stringify([user.empresaId, user.source ?? null, user.userId, user.role, user.versaoSenha ?? null]);
}

export function toCachedExpeditionOrder(order: OrderWithClient): CachedOrder {
  const showCompositeNames = shouldShowCompositeTicketNames(order);
  return {
    id: order.id,
    empresa_nome: order.empresa_nome,
    status: order.status,
    tipo_entrega: order.tipo_entrega,
    origem_expedicao: order.origem_expedicao,
    ...(order.canal === MANUAL_ORDER_CHANNEL ? { canal: MANUAL_ORDER_CHANNEL } : {}),
    numero_mesa: order.numero_mesa,
    endereco_entrega: order.endereco_entrega,
    bairro_entrega: order.bairro_entrega,
    entregador_id: order.entregador_id,
    data_agendamento: order.data_agendamento,
    agendamento_liberado: order.agendamento_liberado,
    antigo_expedicao: order.antigo_expedicao,
    aguarda_confirmacao_pix: order.aguarda_confirmacao_pix,
    status_pix_expedicao: order.status_pix_expedicao,
    aguarda_cartao_agendado: order.aguarda_cartao_agendado,
    aguarda_cartao_online: order.aguarda_cartao_online,
    cartao_online_aprovado: order.cartao_online_aprovado,
    nome_cliente: order.nome_cliente,
    telefone_cliente: order.telefone_cliente,
    criado_em: order.criado_em,
    observacoes: order.observacoes,
    valor_total: order.valor_total,
    subtotal: order.subtotal,
    taxa_entrega: order.taxa_entrega,
    desconto: order.desconto,
    forma_pagamento: order.forma_pagamento,
    troco_necessario: order.troco_necessario,
    itens: parsePedidoItens(order.itens).filter(item => item && typeof item === 'object').map(item => ({
      produto: item.produto,
      nome: item.nome,
      quantidade: item.quantidade,
      qtd: item.qtd,
      preco: item.preco,
      preco_unitario: item.preco_unitario,
      valor_unitario: item.valor_unitario,
      valor: item.valor,
      subtotal: item.subtotal,
      tamanho: item.tamanho,
      observacao: item.observacao,
      ...(showCompositeNames && item.isComposite === true ? {
        isComposite: true,
        complements: getCompositeTicketNames(item).map(nome => ({ nome })),
      } : {}),
    })),
  };
}
