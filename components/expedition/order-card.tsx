'use client';

import React, { useState, useEffect } from 'react';
import { Phone, MapPin, Printer, CheckCircle2, UserPlus, CreditCard, Banknote, QrCode, Eye, Truck, ChevronDown, User, X, ExternalLink, Ban, Pencil, PlusCircle, Clock } from 'lucide-react';
import { motion } from 'motion/react';
import { cn } from '@/lib/utils';
import { getAvailableDrivers, assignDriverToOrder, Driver } from '@/app/actions/drivers';
import { AddExtraValueModal } from './add-extra-value-modal';
import { MorphingInfinity } from '@/components/ui/morphing-infinity';
import { PIX_AWAITING_PROVIDER_MESSAGE, pixCancellationError, type ExpeditionPixStatus } from '@/lib/integrated-pix';
import { getOrderFulfillment } from '@/lib/order-fulfillment';
import { formatarHorarioPedido } from '@/lib/horarios';
import { EARLY_SCHEDULE_MESSAGE, scheduledOrderMoveError } from '@/lib/scheduled-order-messages';

const PIX_STATUS_COPY: Record<ExpeditionPixStatus, { label: string; detail?: string }> = {
    nao_iniciado: { label: 'Pix ainda não gerado', detail: 'Oriente o cliente a gerar o Pix na página de pagamento do pedido.' },
    aguardando: { label: 'Pix aguardando pagamento', detail: PIX_AWAITING_PROVIDER_MESSAGE },
    verificando: { label: 'Pix em verificação', detail: 'Aguarde a verificação. Não peça outro pagamento agora.' },
    encerrado: { label: 'Cobrança Pix encerrada', detail: 'O pedido não foi cancelado. Oriente o cliente a gerar outro Pix na mesma página de pagamento.' },
    confirmado: { label: 'Pix confirmado' },
};

// Funcao para calcular tempo decorrido de forma legivel
function getTimeAgo(dateString: string): string {
    const now = new Date();
    const date = new Date(dateString);
    const diffMs = now.getTime() - date.getTime();
    const diffMins = Math.floor(diffMs / (1000 * 60));
    
    if (diffMins < 1) return 'agora';
    if (diffMins < 60) return `${diffMins}min`;
    
    const diffHours = Math.floor(diffMins / 60);
    if (diffHours < 24) {
        const mins = diffMins % 60;
        return mins > 0 ? `${diffHours}h ${mins}min` : `${diffHours}h`;
    }
    
    const diffDays = Math.floor(diffHours / 24);
    return `${diffDays}d`;
}

interface OrderCardProps {
    order: any;
    columnId: string;
    onOpenPrintModal: (order: any) => void;
    onMoveOrder: (orderId: number, currentStatus: string) => void;
    onDriverAssigned?: (orderId: number, driverId: number | null) => void;
    onRegisterCustomer: (order: any) => void;
    onOpenDetails?: (order: any) => void;
    onCheckPix?: (orderId: number) => Promise<void>;
    onCancelOrder?: (orderId: number) => void;
    onEditOrder?: (order: any) => void;
    isSelected?: boolean;
    onSelect?: () => void;
}

export function OrderCard({ order, columnId, onOpenPrintModal, onMoveOrder, onRegisterCustomer, onOpenDetails, onDriverAssigned, onCheckPix, onCancelOrder, onEditOrder, isSelected, onSelect }: OrderCardProps) {
    const [checkingPix, setCheckingPix] = useState(false);
    const [drivers, setDrivers] = useState<Driver[]>([]);
    const [selectedDriver, setSelectedDriver] = useState<number | null>(order.entregador_id || null);
    const [assigning, setAssigning] = useState(false);
    const [assignmentError, setAssignmentError] = useState<string | null>(null);
    useEffect(() => { setSelectedDriver(order.entregador_id ? Number(order.entregador_id) : null); }, [order.entregador_id]);
    const [showDriverDropdown, setShowDriverDropdown] = useState(false);
    const [showAddValueModal, setShowAddValueModal] = useState(false);
    const persistedTotal = Number(order.valor_total ?? order.total ?? 0);
    const [displayTotal, setDisplayTotal] = useState(persistedTotal);
    useEffect(() => { setDisplayTotal(persistedTotal); }, [persistedTotal]);

    const loadDrivers = async () => {
        try {
            const data = await getAvailableDrivers();
            setDrivers(data);
        } catch (error) {
            console.error('Erro ao carregar entregadores:', error);
        }
    };

    const fulfillment = getOrderFulfillment(order);
    const isMesa = fulfillment === 'mesa';
    const isDelivery = fulfillment === 'delivery';
    const canAssign = isDelivery && ['pendente', 'preparando', 'pronto', 'entrega'].includes(columnId);

    // Carregar entregadores quando for delivery
    useEffect(() => {
        if (canAssign) queueMicrotask(loadDrivers);
    }, [canAssign, order.id]);

    const handleAssignDriver = async (driverId: number | null) => {
        setAssigning(true);
        setAssignmentError(null);
        try {
            await assignDriverToOrder(order.id, driverId);
            setSelectedDriver(driverId);
            onDriverAssigned?.(order.id, driverId);
            setShowDriverDropdown(false);
        } catch (error) {
            console.error('Erro ao atribuir entregador:', error);
            setAssignmentError('Não foi possível atualizar o entregador.');
        } finally {
            setAssigning(false);
        }
    };

    // Formatar itens do JSON
    const formattedItems = Array.isArray(order.itens)
        ? order.itens.map((item: any) => {
            let nome = item.produto || item.nome || 'Item';
            const qtd = item.quantidade || 1;
            const tamanho = item.tamanho || '';
            const observacao = item.observacao || '';
            
            // Se o tamanho existir e não estiver no nome, adiciona
            if (tamanho && !nome.toLowerCase().includes(tamanho.toLowerCase())) {
                nome = `${nome} (${tamanho})`;
            }
            
            return { texto: `${qtd}x ${nome}`, observacao };
        })
        : [];

    // ✅ Formatar tempo - criado_em já vem como ISO string do servidor
    // Não usar new Date() em Client Component!
    const orderTime = order.criado_em
        ? new Date(order.criado_em).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
        : '--:--';

    const dataAgendamento = order.data_agendamento || order.dataAgendamento;
    const isAgendado = !!dataAgendamento;
    const horarioAgendado = typeof dataAgendamento === 'string'
        ? formatarHorarioPedido(dataAgendamento.replace(' ', 'T').slice(0, 16) + ':00') : null;
    const blockedMove = scheduledOrderMoveError({ ...order, status: columnId });
    const pixStatus: ExpeditionPixStatus | null | undefined = order.status_pix_expedicao;
    const pixCopy = pixStatus ? PIX_STATUS_COPY[pixStatus] : undefined;
    const showCheckPix = Boolean(onCheckPix && (pixStatus === 'aguardando' || pixStatus === 'verificando')
        && !['finalizado', 'cancelado'].includes(columnId));
    const cancelBlock = pixCancellationError(pixStatus);
    const canCancel = Boolean(onCancelOrder && !cancelBlock && !['finalizado', 'cancelado'].includes(columnId));
    const dispatchBlocked = columnId === 'pronto' && isDelivery && assigning;
    const podeLiberar = columnId === 'agendado' && !blockedMove;

    // Calcular tempo decorrido desde a criacao do pedido
    const tempoDecorrido = order.criado_em ? getTimeAgo(order.criado_em) : null;

    // Configuracao de glow e animacao baseado no status
    const statusGlowConfig: Record<string, { glow: string; pulse: boolean; ring: string }> = {
        agendado: { glow: 'shadow-violet-500/20', pulse: false, ring: 'ring-violet-500/30' },
        pagamento_pendente: { glow: 'shadow-orange-500/30', pulse: true, ring: 'ring-orange-500/40' },
        pendente: { glow: 'shadow-red-500/30', pulse: true, ring: 'ring-red-500/40' },
        preparando: { glow: 'shadow-amber-500/25', pulse: false, ring: 'ring-amber-500/30' },
        pronto: { glow: 'shadow-green-500/20', pulse: false, ring: 'ring-green-500/30' },
        entrega: { glow: 'shadow-blue-500/25', pulse: false, ring: 'ring-blue-500/30' },
        finalizado: { glow: 'shadow-green-500/20', pulse: false, ring: 'ring-green-500/30' },
    };
    const glowConfig = statusGlowConfig[columnId] || statusGlowConfig.pendente;

    return (
        <motion.div
            data-order-id={order.id}
            onClick={onSelect}
            initial={{ opacity: 0, y: 20, scale: 0.95 }}
            animate={{ 
                opacity: 1, 
                y: 0, 
                scale: 1,
                boxShadow: glowConfig.pulse 
                    ? ['0 4px 20px rgba(0,0,0,0.1)', '0 4px 30px rgba(239,68,68,0.2)', '0 4px 20px rgba(0,0,0,0.1)']
                    : '0 4px 20px rgba(0,0,0,0.1)'
            }}
            transition={{ 
                duration: 0.3,
                boxShadow: glowConfig.pulse ? { duration: 2, repeat: Infinity, ease: 'easeInOut' } : { duration: 0.2 }
            }}
            whileHover={{ scale: 1.02, y: -2 }}
            whileTap={{ scale: 0.98 }}
            className={cn(
                "bg-white dark:bg-zinc-900 rounded-lg border-l-4 p-4 space-y-3 border border-slate-200 dark:border-zinc-800/60 cursor-pointer",
                "shadow-lg transition-colors duration-300",
                glowConfig.glow,
                columnId === 'agendado' ? "border-l-violet-500" :
                    columnId === 'pagamento_pendente' ? "border-l-orange-500" :
                        columnId === 'pendente' ? "border-l-red-500" :
                            columnId === 'preparando' ? "border-l-amber-500" :
                                columnId === 'entrega' ? "border-l-blue-500" :
                                    "border-l-green-500",
                isSelected && `ring-2 ${glowConfig.ring} ring-offset-2 dark:ring-offset-slate-900`
            )}
        >
            <div className="flex justify-between items-start">
                <div className="flex-1">
                    <div className="flex items-center gap-2 mb-1">
                        <span className="text-xs font-bold text-slate-400 uppercase tracking-tighter">#{order.id}</span>
                        {order.is_recorrente && (
                            <span className="text-[9px] bg-amber-100 text-amber-700 px-1.5 py-0.5 rounded font-bold uppercase">
                                VIP / Recorrente
                            </span>
                        )}
                        {isAgendado && (
                            <span className="text-[9px] bg-violet-100 text-violet-700 dark:bg-violet-900/50 dark:text-violet-300 px-1.5 py-0.5 rounded font-bold uppercase flex items-center gap-1">
                                📅 {horarioAgendado}
                            </span>
                        )}
                    </div>
                    <div className="flex items-center gap-2">
                        <h4 className="font-bold text-base leading-tight text-slate-900 dark:text-slate-200">
                            {order.nome_cliente || order.cliente_nome || order.telefone_cliente || 'Cliente'}
                        </h4>
                        {!order.is_recorrente && (
                            <button
                                onClick={() => onRegisterCustomer(order)}
                                className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-primary/10 text-primary hover:bg-primary/20 transition-colors dark:bg-primary/20 dark:text-primary-foreground dark:hover:bg-primary/30"
                                title="Registrar Cliente"
                            >
                                <UserPlus className="size-3" />
                                <span className="text-[9px] font-bold uppercase">Registrar</span>
                            </button>
                        )}
                    </div>
                </div>
                <div className="flex flex-col items-end gap-1">
                    <span className={cn(
                        "text-xs font-bold px-2 py-1 rounded",
                        columnId === 'agendado' ? "text-violet-600 bg-violet-50 dark:bg-violet-900/30" :
                            columnId === 'pagamento_pendente' ? "text-orange-600 bg-orange-50" :
                                columnId === 'pendente' ? "text-red-600 bg-red-50" :
                                    columnId === 'preparando' ? "text-amber-600 bg-amber-50" :
                                        columnId === 'entrega' ? "text-blue-600 bg-blue-50" :
                                            "text-green-600 bg-green-50"
                    )}>
                        {orderTime}
                    </span>
                    {tempoDecorrido && columnId !== 'finalizado' && columnId !== 'cancelado' && (
                        <span className={cn(
                            "text-[10px] font-medium px-1.5 py-0.5 rounded flex items-center gap-1",
                            // Cores baseadas no tempo de espera
                            tempoDecorrido.includes('d') || (tempoDecorrido.includes('h') && parseInt(tempoDecorrido) >= 1)
                                ? "text-red-600 bg-red-50 dark:bg-red-900/30 dark:text-red-400"
                                : parseInt(tempoDecorrido) >= 30
                                    ? "text-amber-600 bg-amber-50 dark:bg-amber-900/30 dark:text-amber-400"
                                    : "text-slate-500 bg-slate-100 dark:bg-zinc-800 dark:text-slate-400"
                        )}>
                            <Clock className="size-3" />
                            {tempoDecorrido}
                        </span>
                    )}
                </div>
            </div>

            <div className="text-sm space-y-1">
                <p className="text-slate-500 dark:text-slate-400 flex items-center gap-1.5 line-clamp-1">
                    <Phone className="size-3.5" /> {order.telefone_cliente || order.telefone || 'N/A'}
                </p>
                <div className="flex items-center justify-between">
                    <p className="text-slate-600 dark:text-slate-300 flex items-center gap-1.5 line-clamp-1 flex-1">
                        <MapPin className="size-3.5 shrink-0" />
                        <span className="truncate">
                            {!isDelivery
                                ? 'Retirada no balcão'
                                : order.endereco_entrega && order.endereco_entrega !== 'Retirada no balcão'
                                    ? `${order.endereco_entrega}${order.bairro_entrega ? ' - ' + order.bairro_entrega : ''}`
                                    : order.bairro_entrega || order.bairro || 'Endereço não informado'}
                        </span>
                    </p>
                    <span className={cn(
                        "text-[10px] font-bold px-2 py-0.5 rounded uppercase shrink-0 ml-2",
                        isMesa ? "bg-violet-100 dark:bg-violet-900/50 text-violet-700 dark:text-violet-300" :
                        isDelivery ? "bg-blue-100 dark:bg-blue-900/50 text-blue-700 dark:text-blue-300" : "bg-purple-100 dark:bg-purple-900/50 text-purple-700 dark:text-purple-300"
                    )}>
                        {isMesa ? `Mesa ${order.numero_mesa || order.mesa_id || ''}` : isDelivery ? "Delivery" : "Retirada"}
                    </span>
                </div>
            </div>

            <div className="py-2 border-y border-slate-100 dark:border-zinc-800/60">
                <ul className="text-sm font-medium space-y-1.5 text-slate-700 dark:text-slate-300">
                    {formattedItems.map((item: { texto: string; observacao: string }, idx: number) => (
                        <li key={idx} className="space-y-0.5">
                            <span className="line-clamp-1">• {item.texto}</span>
                            {item.observacao && (
                                <p className="text-xs text-amber-600 dark:text-amber-400 font-medium ml-3 italic">
                                    OBS: {item.observacao}
                                </p>
                            )}
                        </li>
                    ))}
                </ul>
                {order.observacoes && (
                    <div className="mt-2 p-2 bg-red-50 dark:bg-red-900/30 rounded border border-red-100 dark:border-red-800">
                        <p className="text-xs font-bold text-red-600 dark:text-red-400 uppercase">OBS GERAL: {order.observacoes}</p>
                    </div>
                )}
            </div>

            <div className="flex flex-col gap-1 pt-2">
                <div className="flex items-center justify-between">
	                    <span className={cn(
	                        "text-[10px] font-bold uppercase py-1.5 px-2.5 rounded flex items-center gap-1",
	                        (order.forma_pagamento === 'pix' || order.tipo_pagamento === 'pix') ? "bg-purple-100 dark:bg-purple-900/50 text-purple-700 dark:text-purple-300" :
	                            (order.forma_pagamento === 'dinheiro' || order.tipo_pagamento === 'dinheiro') ? "bg-green-100 dark:bg-green-900/50 text-green-700 dark:text-green-300" :
	                                "bg-slate-100 dark:bg-zinc-800 text-slate-700 dark:text-slate-300"
	                    )}>
	                        {order.forma_pagamento || order.tipo_pagamento || 'Pagar na Entrega'}
	                    </span>
                    <div className="flex items-center gap-2">
                        {columnId !== 'finalizado' && columnId !== 'cancelado' && (
                            <button
                                onClick={() => setShowAddValueModal(true)}
                                className="size-7 flex items-center justify-center rounded-full bg-primary/10 text-primary hover:bg-primary/20 transition-colors"
                                title="Adicionar valor extra"
                            >
                                <PlusCircle className="size-4" />
                            </button>
                        )}
                        <span className="text-base font-bold text-slate-900 dark:text-white">
                            R$ {displayTotal.toFixed(2).replace('.', ',')}
                        </span>
                    </div>
                </div>
                
                {/* Linha com taxa de entrega, desconto e troco */}
                <div className="flex flex-wrap items-center gap-2 text-xs">
                    {Number(order.taxa_entrega) > 0 && (
                        <span className="text-slate-500 dark:text-slate-400">
                            Entrega: R$ {Number(order.taxa_entrega).toFixed(2).replace('.', ',')}
                        </span>
                    )}
                    {Number(order.desconto) > 0 && (
                        <span className="text-green-600 dark:text-green-400 font-medium">
                            Desconto: -R$ {Number(order.desconto).toFixed(2).replace('.', ',')}
                        </span>
                    )}
                    {order.forma_pagamento === 'dinheiro' && Number(order.troco_necessario) > 0 && (
                        <span className="text-amber-600 dark:text-amber-400 font-medium">
                            Troco: R$ {Number(order.troco_necessario).toFixed(2).replace('.', ',')}
                        </span>
                    )}
                    {order.cupom_codigo && (
                        <span className="text-violet-600 dark:text-violet-400 font-medium">
                            Cupom: {order.cupom_codigo}
                        </span>
                    )}
                    {Number(order.pontos_ganhos) > 0 && (
                        <span className="text-blue-600 dark:text-blue-400 font-medium">
                            +{order.pontos_ganhos} pontos
                        </span>
                    )}
                </div>
            </div>

            {order.cartao_online_aprovado && (
                <p className="rounded-lg bg-green-50 px-3 py-2 text-sm font-semibold text-green-800 dark:bg-green-950 dark:text-green-200">
                    Cartão online: aprovado pelo Mercado Pago
                </p>
            )}

            {pixCopy && (
                <div className={cn(
                    'rounded-md px-2.5 py-1.5 text-xs',
                    pixStatus === 'confirmado'
                        ? 'bg-green-50 text-green-800 dark:bg-green-900/30 dark:text-green-300'
                        : 'bg-orange-50 text-orange-800 dark:bg-orange-900/30 dark:text-orange-300',
                )}>
                    <p className="font-semibold">{pixCopy.label}</p>
                    {pixCopy.detail && <p className="mt-0.5">{pixCopy.detail}</p>}
                    {onCancelOrder && cancelBlock && columnId !== 'finalizado' && (
                        <p className="mt-0.5">{cancelBlock}</p>
                    )}
                    {showCheckPix && (
                        <button
                            type="button"
                            disabled={checkingPix}
                            aria-busy={checkingPix}
                            className="mt-2 rounded border border-current px-2 py-1 font-semibold disabled:opacity-60"
                            onClick={async event => {
                                event.stopPropagation();
                                if (checkingPix) return;
                                setCheckingPix(true);
                                try {
                                    await onCheckPix?.(order.id);
                                } finally {
                                    setCheckingPix(false);
                                }
                            }}
                        >
                            {checkingPix ? 'Consultando Pix…' : 'Consultar Pix'}
                        </button>
                    )}
                </div>
            )}

            {/* Seleção de Entregador - apenas para delivery (não mesa) */}
            {canAssign && (
                <div className="pt-2 border-t border-slate-100 dark:border-zinc-800/60">
                    {assignmentError && <p role="alert" className="mb-2 text-sm text-red-600">{assignmentError}</p>}
                    <div className="relative">
                        <button
                            onClick={() => setShowDriverDropdown(!showDriverDropdown)}
                            disabled={assigning}
                            aria-busy={assigning}
                            className={cn(
                                "w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-sm transition-colors",
                                selectedDriver
                                    ? "bg-green-50 dark:bg-green-900/30 border border-green-200 dark:border-green-800 text-green-700 dark:text-green-400"
                                    : "bg-slate-100 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 text-slate-700 dark:text-slate-300"
                            )}
                        >
                            <span className="flex items-center gap-2">
                                {assigning ? (
                                    <MorphingInfinity className="size-4" aria-hidden="true" />
                                ) : (
                                    <Truck className="size-4" aria-hidden="true" />
                                )}
                                {assigning
                                    ? 'Atribuindo...'
                                    : selectedDriver
                                        ? drivers.find(d => d.id === selectedDriver)?.nome || order.entregador_nome || 'Entregador atribuído'
                                        : 'Atribuir entregador (opcional)'}
                            </span>
                            <ChevronDown className={cn("size-4 transition-transform", showDriverDropdown && "rotate-180")} />
                        </button>

                        {showDriverDropdown && (
                            <div className="absolute top-full left-0 right-0 mt-1 bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800/60 rounded-lg shadow-lg z-10 max-h-48 overflow-y-auto">
                                {selectedDriver && (
                                    <button
                                        onClick={() => handleAssignDriver(null)}
                                        className="w-full flex items-center gap-2 px-3 py-2 text-sm text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/30 transition-colors"
                                    >
                                        <X className="size-4" />
                                        Remover entregador
                                    </button>
                                )}
                                {drivers.length === 0 ? (
                                    <div className="px-3 py-4 text-center text-sm text-slate-400 dark:text-slate-500">
                                        Nenhum entregador disponível
                                    </div>
                                ) : (
                                    drivers.map((driver) => (
                                        <button
                                            key={driver.id}
                                            onClick={() => handleAssignDriver(driver.id!)}
                                            className={cn(
                                                "w-full flex items-center gap-2 px-3 py-2 text-sm hover:bg-slate-50 dark:hover:bg-zinc-800 transition-colors",
                                                selectedDriver === driver.id && "bg-primary/10 dark:bg-primary/20"
                                            )}
                                        >
                                            <User className="size-4 text-slate-400 dark:text-slate-500" />
                                            <span className="flex-1 text-left dark:text-white">{driver.veiculo} - {driver.nome}</span>
                                            <span className="text-xs text-slate-400 dark:text-slate-500">{driver.telefone}</span>
                                        </button>
                                    ))
                                )}
                            </div>
                        )}
                    </div>
                </div>
            )}

            {/* Mostrar entregador atribuído em pedidos finalizados */}
            {order.entregador_id && columnId === 'finalizado' && (
                <div className="pt-2 border-t border-slate-100 dark:border-zinc-800/60">
                    <div className="flex items-center gap-2 text-sm text-green-600 dark:text-green-400">
                        <Truck className="size-4" />
                        <span>Entregue por: {order.entregador_nome || 'Entregador'}</span>
                    </div>
                </div>
            )}

            {/* Link de rastreamento para delivery (não mesa) */}
            {isDelivery && !isMesa && (['entrega', 'preparando', 'pronto'].includes(columnId)) && (
                <div className="pt-2 border-t border-slate-100 dark:border-zinc-800/60">
                    <a
                        href={`/track/${order.token_rastreio || order.id}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="w-full flex items-center justify-center gap-2 px-3 py-2 bg-purple-50 dark:bg-purple-900/30 border border-purple-200 dark:border-purple-800 rounded-lg text-purple-700 dark:text-purple-300 text-sm font-medium hover:bg-purple-100 dark:hover:bg-purple-900/50 transition-colors"
                    >
                        <ExternalLink className="size-4" />
                        Link de Rastreamento
                    </a>
                </div>
            )}

            {columnId === 'pagamento_pendente' && (
                <div className="grid grid-cols-6 gap-2 pt-1">
                    <button
                        onClick={() => onOpenDetails?.(order)}
                        className="col-span-1 h-11 flex items-center justify-center rounded bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-zinc-700 transition-colors"
                        title="Ver Detalhes"
                    >
                        <Eye className="size-5" />
                    </button>
                    <button
                        onClick={() => onOpenPrintModal(order)}
                        className="col-span-1 h-11 flex items-center justify-center rounded bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-zinc-700 transition-colors"
                    >
                        <Printer className="size-5" />
                    </button>
                    {canCancel && (pixStatus === 'nao_iniciado' || pixStatus === 'encerrado') && (
                        <button
                            onClick={() => onCancelOrder?.(order.id)}
                            className="col-span-1 h-11 flex items-center justify-center rounded bg-red-100 dark:bg-red-900/30 text-red-600 dark:text-red-400 hover:bg-red-200 dark:hover:bg-red-900/50 transition-colors"
                            title="Cancelar Pedido"
                        >
                            <Ban className="size-5" />
                        </button>
                    )}
                    {order.aguarda_confirmacao_pix || blockedMove || pixStatus === 'confirmado' ? (
                        !pixCopy && blockedMove && (
                            <p className="col-span-4 self-center text-sm font-medium text-orange-700 dark:text-orange-300">
                                {blockedMove}
                            </p>
                        )
                    ) : (
                        <button
                            onClick={() => onMoveOrder(order.id, order.status)}
                            className="col-span-3 h-11 bg-orange-500 text-white text-sm font-bold rounded uppercase tracking-wider hover:bg-orange-600 transition-all shadow-sm hover:shadow-orange-500/25 active:scale-95"
                        >
                            Confirmar Pagamento
                        </button>
                    )}
                </div>
            )}

            {columnId === 'agendado' && (
                <div className="grid grid-cols-6 gap-2 pt-1">
                    {!podeLiberar && (
                        <p className="col-span-6 text-center py-2 text-violet-600 text-[10px] font-bold uppercase">
                            {blockedMove === EARLY_SCHEDULE_MESSAGE && horarioAgendado
                                ? `Aguardando até ${horarioAgendado}`
                                : order.aguarda_confirmacao_pix && pixCopy ? 'Preparo bloqueado até confirmar o Pix'
                                    : blockedMove || 'Horário não disponível'}
                        </p>
                    )}
                    <button
                        type="button"
                        onClick={() => onOpenDetails?.(order)}
                        className={`${podeLiberar ? 'col-span-1' : 'col-span-6 gap-2'} h-11 flex items-center justify-center rounded bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-zinc-700 transition-colors`}
                        title="Ver detalhes"
                        aria-label="Ver detalhes"
                    >
                        <Eye aria-hidden="true" className="size-5" />
                        {!podeLiberar && <span className="text-sm font-semibold">Ver detalhes</span>}
                    </button>
                    {podeLiberar && (
                        <>
                            <button
                                onClick={() => onOpenPrintModal(order)}
                                className="col-span-1 h-11 flex items-center justify-center rounded bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-zinc-700 transition-colors"
                            >
                                <Printer className="size-5" />
                            </button>
                            <button
                                onClick={() => onMoveOrder(order.id, order.status)}
                                className="col-span-4 h-11 bg-violet-500 text-white text-sm font-bold rounded uppercase tracking-wider hover:bg-violet-600 transition-all shadow-sm hover:shadow-violet-500/25 active:scale-95"
                            >
                                Liberar para preparo
                            </button>
                        </>
                    )}
                </div>
            )}

            {columnId !== 'finalizado' && columnId !== 'pagamento_pendente' && columnId !== 'agendado' && (
                <div className="grid grid-cols-7 gap-2 pt-1">
                    <button
                        onClick={() => onOpenDetails?.(order)}
                        className="col-span-1 h-11 flex items-center justify-center rounded bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-zinc-700 transition-colors"
                        title="Ver Detalhes"
                    >
                        <Eye className="size-5" />
                    </button>
                    {onEditOrder && (columnId === 'pendente' || columnId === 'preparando') && (
                        <button
                            onClick={() => onEditOrder(order)}
                            className="col-span-1 h-11 flex items-center justify-center rounded bg-amber-100 dark:bg-amber-900/30 text-amber-600 dark:text-amber-400 hover:bg-amber-200 dark:hover:bg-amber-900/50 transition-colors"
                            title="Editar Pedido"
                        >
                            <Pencil className="size-5" />
                        </button>
                    )}
                    <button
                        onClick={() => onOpenPrintModal(order)}
                        className="col-span-1 h-11 flex items-center justify-center rounded bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-zinc-700 transition-colors"
                    >
                        <Printer className="size-5" />
                    </button>
                    {canCancel && (
                        <button
                            onClick={() => onCancelOrder?.(order.id)}
                            className="col-span-1 h-11 flex items-center justify-center rounded bg-red-100 dark:bg-red-900/30 text-red-600 dark:text-red-400 hover:bg-red-200 dark:hover:bg-red-900/50 transition-colors"
                            title="Cancelar Pedido"
                        >
                            <Ban className="size-5" />
                        </button>
                    )}
                    {isMesa && ['entrega', 'pronto'].includes(columnId) ? (
                        <p className="col-span-4 self-center text-sm text-slate-600 dark:text-slate-300">Feche a comanda em Mesas.</p>
                    ) : columnId !== 'cancelado' && (
                        <button
                            onClick={() => onMoveOrder(order.id, order.status)}
                            disabled={!!blockedMove || dispatchBlocked}
                            title={blockedMove || (dispatchBlocked ? 'Salvando entregador...' : undefined)}
                            className={`${canCancel && onEditOrder && (columnId === 'pendente' || columnId === 'preparando') ? 'col-span-3' : canCancel || (onEditOrder && (columnId === 'pendente' || columnId === 'preparando')) ? 'col-span-4' : 'col-span-5'} h-11 bg-primary text-white text-sm font-bold rounded uppercase tracking-wider hover:opacity-90 transition-all shadow-sm hover:shadow-primary/25 active:scale-95 disabled:cursor-not-allowed disabled:opacity-50`}
                        >
                            {columnId === 'pendente' ? 'Mover para Preparando' :
                                columnId === 'preparando' ? 'Finalizar Preparo' :
                                columnId === 'pronto' && isDelivery ? 'Saiu para Entrega' :
                                fulfillment === 'retirada' ? 'Confirmar Retirada' : 'Confirmar Entrega'}
                        </button>
                    )}
                </div>
            )}

            {columnId === 'finalizado' && (
                <div className="space-y-2 pt-2">
                    <p className="flex items-center gap-1 text-green-600 text-[10px] font-bold uppercase">
                        <CheckCircle2 aria-hidden="true" className="size-3" />
                        Concluído com Sucesso
                    </p>
                    {onOpenDetails && (
                        <button
                            type="button"
                            onClick={(event) => {
                                event.stopPropagation();
                                onOpenDetails(order);
                            }}
                            className="w-full h-11 flex items-center justify-center gap-2 rounded bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-zinc-700 transition-colors"
                        >
                            <Eye aria-hidden="true" className="size-5" />
                            <span className="text-sm font-semibold">Ver detalhes</span>
                        </button>
                    )}
                </div>
            )}

            {/* Modal para adicionar valor extra */}
            <AddExtraValueModal
                isOpen={showAddValueModal}
                onClose={() => setShowAddValueModal(false)}
                orderId={order.id}
                orderNumber={order.id}
                onSuccess={(novoTotal) => {
                    setDisplayTotal(novoTotal);
                }}
            />
        </motion.div>
    );
}
