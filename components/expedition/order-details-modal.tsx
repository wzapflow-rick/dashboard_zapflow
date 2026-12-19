'use client';

import React from 'react';
import { X, User, Phone, MapPin, CreditCard, Clock, Package, Star } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { OrderInsumos } from './order-insumos';
import { getOrderFulfillment } from '@/lib/order-fulfillment';
import { expeditionOrderOriginLabel, getExpeditionOrderOrigin } from '@/lib/expedition-order-origin';
import { getCompositeTicketNames, shouldShowCompositeTicketNames } from '@/lib/expedition-item-components';
import { parsePedidoItens } from '@/lib/types/domain';
import { readExpeditionAmount, readExpeditionItemAmounts } from '@/lib/expedition-amounts';
import { formatExpeditionOrderCreatedAt, formatExpeditionScheduleLabel } from '@/lib/expedition-order-time';
import { describeScheduledPrep } from '@/lib/scheduled-order-messages';
import { getExpeditionPaymentStatus } from '@/lib/expedition-payment-display';
import { CANCELLED_TICKET_NOTE, CANCELLED_TICKET_TITLE, formatReceiptPaymentStatus } from '@/lib/rawbt-print';

interface OrderDetailsModalProps {
  isOpen: boolean;
  onClose: () => void;
  order: any;
  usingSavedOrders?: boolean;
  showingOpeningSnapshot?: boolean;
}

const formatPrice = (price: number) => `R$ ${Number(price || 0).toFixed(2).replace('.', ',')}`;

export default function OrderDetailsModal({
  isOpen, onClose, order, usingSavedOrders = false, showingOpeningSnapshot = false,
}: OrderDetailsModalProps) {
  if (!order) return null;

  const fulfillment = getOrderFulfillment(order);
  const createdAt = formatExpeditionOrderCreatedAt(order.criado_em);
  const schedule = formatExpeditionScheduleLabel(order.data_agendamento, order.status);
  const isCancelled = order.status === 'cancelado';
  const historicalDetails = usingSavedOrders || showingOpeningSnapshot;
  const prepNotice = describeScheduledPrep(order, historicalDetails);
  const paymentStatus = showingOpeningSnapshot ? 'Status do pagamento indisponível' : formatReceiptPaymentStatus({
    dadosSalvos: usingSavedOrders,
    statusPagamento: getExpeditionPaymentStatus(order),
  });
  // Cópias anteriores à projeção podem ter o canal manual, mas não a origem.
  const origin = order.origem_expedicao === undefined ? getExpeditionOrderOrigin(order) : order.origem_expedicao;
  const mesa = typeof order.numero_mesa === 'number' && Number.isInteger(order.numero_mesa) && order.numero_mesa > 0
    ? order.numero_mesa : null;

  // Não deduzir o subtotal: pedidos antigos podem guardar só o total.
  const subtotalPedido = readExpeditionAmount(order.subtotal);
  const showCompositeNames = shouldShowCompositeTicketNames(order);
  const items = parsePedidoItens(order.itens).filter(item => item && typeof item === 'object').map(item => {
    const { qtd, preco, subtotal } = readExpeditionItemAmounts(item);
    return {
      nome: item.produto || item.nome || 'Item',
      quantidade: qtd,
      observacao: typeof item.observacao === 'string' ? item.observacao : undefined,
      componentes: showCompositeNames ? getCompositeTicketNames(item) : [],
      valor: subtotal ?? (preco === undefined ? undefined : readExpeditionAmount(preco * qtd)),
    };
  });

  const formaPagamento: { [key: string]: string } = {
	    'pix': 'PIX',
	    'dinheiro': 'Dinheiro',
	    'cartao': 'Cartão',
	    'PIX': 'PIX',
	    'Dinheiro': 'Dinheiro',
	    'Cartão': 'Cartão',
	  };

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="absolute inset-0 bg-slate-900/50 backdrop-blur-sm"
          />
          
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="relative w-full max-w-md bg-white dark:bg-zinc-900 rounded-2xl shadow-2xl overflow-hidden border border-slate-200 dark:border-zinc-800/60"
            >
            {/* Header */}
            <div className="p-4 border-b border-slate-100 dark:border-zinc-800/60 flex items-center justify-between bg-gradient-to-r from-primary/5 to-transparent">
              <div className="flex items-center gap-3">
                <div className="size-10 bg-primary/10 rounded-lg flex items-center justify-center">
                  <Package className="size-5 text-primary" />
                </div>
                <div>
                  <h2 className="font-bold text-slate-900 dark:text-white">Pedido #{order.id}</h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {createdAt ? `Pedido feito em: ${createdAt}` : 'Horário do pedido indisponível'}
                  </p>
                </div>
              </div>
              <button
                onClick={onClose}
                className="p-2 hover:bg-slate-100 dark:hover:bg-zinc-800 rounded-lg transition-colors"
              >
                <X className="size-5 text-slate-400 dark:text-slate-500" />
              </button>
            </div>

            {(usingSavedOrders || showingOpeningSnapshot) && (
              <div role="status" className="mx-4 mt-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-100">
                <p className="text-sm font-bold">
                  {showingOpeningSnapshot ? 'Pedido sem atualização' : 'Cópia de dados salvos'}
                </p>
                <p className="text-xs">
                  {showingOpeningSnapshot
                    ? 'Esta ficha mostra os dados de quando foi aberta. Confira o pedido no quadro antes de preparar.'
                    : 'Esta ficha não está atualizada em tempo real. Confira o status antes de preparar.'}
                </p>
              </div>
            )}

            {isCancelled && (
              <div role="alert" className="mx-4 mt-3 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-red-800 dark:border-red-800 dark:bg-red-950/50 dark:text-red-200">
                {historicalDetails && <p className="text-xs">Último registro:</p>}
                <p className="text-sm font-bold">{CANCELLED_TICKET_TITLE}</p>
                <p className="text-xs">{CANCELLED_TICKET_NOTE}</p>
              </div>
            )}

            {schedule && (
              <div className="mx-4 mt-3 flex items-center gap-2 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-sm font-semibold text-blue-900 dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-100">
                <Clock aria-hidden="true" className="size-4 shrink-0" />
                <div className="min-w-0">
                  <p>{schedule}</p>
                  {prepNotice && <p className="mt-0.5 text-xs font-medium">{prepNotice}</p>}
                </div>
              </div>
            )}

            {/* Content */}
            <div className="p-4 space-y-4 max-h-[60vh] overflow-y-auto">
              {/* Cliente */}
              <div className="bg-slate-50 dark:bg-zinc-800 rounded-xl p-4">
                <h3 className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase mb-3 flex items-center gap-2">
                  <User className="size-3" />
                  Cliente
                </h3>
                <p className="font-bold text-slate-900 dark:text-white">{order.cliente_nome || order.nome_cliente || 'Cliente'}</p>
                <p className="text-sm text-slate-600 dark:text-slate-300 flex items-center gap-2 mt-1">
                  <Phone className="size-3" />
                  {order.telefone_cliente || 'N/A'}
                </p>
              </div>

              {/* Atendimento no local, retirada ou entrega */}
              <div className="bg-slate-50 dark:bg-zinc-800 rounded-xl p-4">
                <h3 className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase mb-3 flex items-center gap-2">
                  <MapPin className="size-3" />
                  {fulfillment === 'mesa' ? 'Consumo no local' : fulfillment === 'retirada' ? 'Retirada' : 'Endereço de Entrega'}
                </h3>
                {fulfillment === 'mesa' ? (
                  <p className="text-sm text-slate-600 dark:text-slate-300 font-medium">
                    {mesa != null ? `Mesa ${mesa}` : 'Pedido de mesa'}
                  </p>
                ) : fulfillment === 'retirada' ? (
                  <p className="text-sm text-slate-600 dark:text-slate-300 font-medium">Retirada no balcão</p>
                ) : (
                  <div className="space-y-1">
                    {order.endereco_entrega && order.endereco_entrega !== 'Retirada no balcão' ? (
                      <>
                        <p className="text-sm text-slate-900 dark:text-white font-medium">{order.endereco_entrega}</p>
                        {order.bairro_entrega && (
                          <p className="text-sm text-slate-600 dark:text-slate-400">Bairro: {order.bairro_entrega}</p>
                        )}
                      </>
                    ) : order.bairro_entrega ? (
                      <p className="text-sm text-slate-900 dark:text-white font-medium">{order.bairro_entrega}</p>
                    ) : (
                      <p className="text-sm text-slate-500 dark:text-slate-400 italic">Endereço não informado</p>
                    )}
                  </div>
                )}
              </div>

              {/* Itens */}
              <div className="bg-slate-50 dark:bg-zinc-800 rounded-xl p-4">
                <h3 className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase mb-3">Itens do Pedido</h3>
                <div className="space-y-2">
                  {items.length > 0 ? (
                    items.map((item, idx) => (
                      <div key={idx} className="flex justify-between items-start py-2 border-b border-slate-200 dark:border-zinc-700 last:border-0">
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-medium text-slate-900 dark:text-white">
                            {item.quantidade}x {item.nome}
                          </p>
                          {item.componentes.length > 0 && (
                            <ul className="mt-0.5 text-xs text-slate-600 dark:text-slate-400 break-words">
                              {item.componentes.map((nome, index) => <li key={index}>+ {nome}</li>)}
                            </ul>
                          )}
                          {item.observacao && (
                            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Obs: {item.observacao}</p>
                          )}
                        </div>
                        <p className="text-sm font-bold text-slate-900 dark:text-white">
                          {item.valor === undefined ? 'Não disponível' : formatPrice(item.valor)}
                        </p>
                      </div>
                    ))
                  ) : (
                    <p className="text-sm text-slate-500 dark:text-slate-400">Nenhum item encontrado</p>
                  )}
                </div>
              </div>

              {!historicalDetails && Number.isSafeInteger(Number(order.id)) && Number(order.id) > 0 && (
                <OrderInsumos key={order.id + ":" + order.status + ":" + JSON.stringify(order.itens)} orderId={Number(order.id)} />
              )}

              {/* Observações */}
              {order.observacoes && (
                <div className="bg-amber-50 dark:bg-amber-900/30 border border-amber-100 dark:border-amber-700 rounded-xl p-4">
                  <h3 className="text-xs font-bold text-amber-700 dark:text-amber-400 uppercase mb-1">Observações</h3>
                  <p className="text-sm text-amber-800 dark:text-amber-200">{order.observacoes}</p>
                </div>
              )}

              {/* Resumo Financeiro */}
              <div className="bg-slate-50 dark:bg-zinc-800 rounded-xl p-4">
                <h3 className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase mb-3">Resumo</h3>
                <div className="space-y-2 text-sm">
                  <div className="flex justify-between">
                    <span className="text-slate-500 dark:text-slate-400">Subtotal</span>
                    <span className="font-medium dark:text-white">{subtotalPedido === undefined ? 'Não registrado' : formatPrice(subtotalPedido)}</span>
                  </div>
                  {order.desconto > 0 && (
                    <div className="flex justify-between text-green-600 dark:text-green-400">
                      <span>Desconto {order.cupom_aplicado ? '(Cupom)' : order.pontos_usados > 0 ? '(Pontos)' : ''}</span>
                      <span>-{formatPrice(order.desconto)}</span>
                    </div>
                  )}
                  {order.taxa_entrega > 0 && (
                    <div className="flex justify-between text-slate-600 dark:text-slate-300">
                      <span>Taxa de Entrega</span>
                      <span>{formatPrice(order.taxa_entrega)}</span>
                    </div>
                  )}
                  <div className="flex justify-between font-bold text-base pt-2 border-t border-slate-200 dark:border-zinc-700">
                    <span className="dark:text-white">Total</span>
                    <span className="text-primary">{formatPrice(order.valor_total)}</span>
                  </div>
                </div>
              </div>

              {/* Pagamento e Pontos */}
              <div className="grid grid-cols-2 gap-3">
                <div className="bg-slate-50 dark:bg-zinc-800 rounded-xl p-3">
                  <h3 className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase mb-1 flex items-center gap-1">
                    <CreditCard className="size-3" />
                    Pagamento
                  </h3>
	                  <p className="text-sm font-bold text-slate-900 dark:text-white">
	                    {formaPagamento[order.forma_pagamento] || 
	                     formaPagamento[order.tipo_pagamento] || 
	                     order.forma_pagamento || 
	                     order.tipo_pagamento || 
	                     'N/A'}
	                  </p>
                  {paymentStatus && (
                    <p className="mt-1 text-xs font-medium text-slate-700 dark:text-slate-200" aria-live="polite">
                      {paymentStatus}
                    </p>
                  )}
                  {order.forma_pagamento === 'dinheiro' && order.troco_necessario > 0 && (
                    <p className="text-xs text-slate-500 dark:text-slate-400">Troco para: {formatPrice(order.troco_necessario)}</p>
                  )}
                </div>
                <div className="bg-slate-50 dark:bg-zinc-800 rounded-xl p-3">
                  <h3 className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase mb-1 flex items-center gap-1">
                    <Star className="size-3" />
                    Pontos
                  </h3>
                  <p className="text-sm font-bold text-amber-600 dark:text-amber-400">
                    +{order.pontos_ganhos || 0} pontos
                  </p>
                  {order.pontos_usados > 0 && (
                    <p className="text-xs text-slate-500 dark:text-slate-400">Usou: {order.pontos_usados} pontos</p>
                  )}
                </div>
              </div>
            </div>

            {/* Footer */}
            <div className="p-4 border-t border-slate-100 dark:border-zinc-800/60 bg-slate-50 dark:bg-zinc-800">
              <p className="text-xs text-center text-slate-400 dark:text-slate-500">
                Origem: {expeditionOrderOriginLabel(origin)}
              </p>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
