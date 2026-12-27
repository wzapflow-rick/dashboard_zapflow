'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { Search, Printer, RefreshCw, CloudOff, Cloud, Keyboard } from 'lucide-react';
import dynamic from 'next/dynamic';
import { KanbanColumn } from '@/components/expedition/kanban-column';
import { DRIVER_INVALID_MESSAGE, ORDER_COMPLETION_MESSAGE, ORDER_CHANGED_MESSAGE, ORDER_NOT_READY_MESSAGE, getOrderFulfillment, isOrderOnRoute, nextExpeditionStatus } from '@/lib/order-fulfillment';
import { cancelOrderFromExpedition, getOrders, prepareOrderFromExpedition, updateOrderStatus, verificarEstoqueDoPedido, type FaltaInsumo } from '@/app/actions/orders';
import { checkExpeditionPix } from '@/app/actions/mercadopago';
// O ticket precisa estar carregado junto com o painel para abrir mesmo sem rede.
import PrintModal from '@/components/expedition/print-modal';
import RegisterCustomerModal from '@/components/expedition/register-customer-modal';
import StockWarningModal from '@/components/expedition/stock-warning-modal';
import OrderDetailsModal from '@/components/expedition/order-details-modal';
import EditOrderModal from '@/components/expedition/edit-order-modal';
import { toast } from 'sonner';
import { Plus } from 'lucide-react';
import OrderCreatorModal from '@/components/modals/order-creator-modal';
import { toCachedExpeditionOrder } from '@/lib/expedition-cache';
import { EXPEDITION_ORDERS_TTL_MS } from '@/lib/offline-store';
import { useOffline } from '@/hooks/use-offline';
import { useActionFeedback } from '@/components/ui/action-feedback';
import { ContextualBanner } from '@/components/ui/contextual-banner';
import { getOnboardingStatus, type OnboardingStatus } from '@/app/actions/onboarding-status';
import { PAYMENT_SETTINGS_URL } from '@/lib/payment-setup-status';
import { CARD_AWAITING_PROVIDER_MESSAGE } from '@/lib/integrated-card';
import { PIX_AWAITING_PROVIDER_MESSAGE } from '@/lib/integrated-pix';
import { EARLY_SCHEDULE_MESSAGE, scheduledOrderMoveError, SCHEDULED_PAYMENT_PENDING_MESSAGE } from '@/lib/scheduled-order-messages';

const CancelOrderModal = dynamic(() => import('@/components/expedition/cancel-order-modal'), {
  ssr: false,
});

const columns = [
  { id: 'agendado', title: 'Agendados', color: 'violet' },
  { id: 'pagamento_pendente', title: 'Aguardando Pagamento', color: 'orange' },
  { id: 'pendente', title: 'Novos Pedidos', color: 'red' },
  { id: 'preparando', title: 'Preparando', color: 'amber' },
  { id: 'pronto', title: 'Prontos', color: 'green' },
  { id: 'entrega', title: 'Saiu para Entrega', color: 'blue' },
  { id: 'finalizado', title: 'Concluídos', color: 'green' },
  { id: 'cancelado', title: 'Cancelados', color: 'gray' },
];

const belongsToColumn = (status: string, column: string) =>
  column === 'entrega' ? isOrderOnRoute(status) : status === column;

function playNotificationSound() {
  try {
    const audioContext = new (window.AudioContext || (window as any).webkitAudioContext)();
    const oscillator = audioContext.createOscillator();
    const gainNode = audioContext.createGain();
    oscillator.connect(gainNode);
    gainNode.connect(audioContext.destination);
    oscillator.frequency.value = 800;
    oscillator.type = 'sine';
    gainNode.gain.value = 0.3;
    oscillator.onended = () => { void audioContext.close().catch(() => {}); };
    oscillator.start();
    setTimeout(() => {
      oscillator.frequency.value = 1000;
    }, 100);
    setTimeout(() => {
      oscillator.stop();
    }, 200);
  } catch (e) {
    // ignore
  }
}

type BoardLoadState = 'loading' | 'live' | 'saved' | 'unavailable';

export default function ExpeditionMonitor({ cacheScope }: { cacheScope: string }) {
  const [orders, setOrders] = useState<any[]>([]);
  const [boardState, setBoardState] = useState<BoardLoadState>('loading');
  const [refreshing, setRefreshing] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [showOldOrders, setShowOldOrders] = useState(false);
  const [selectedOrderId, setSelectedOrderId] = useState<number | null>(null);
  const [printOrderId, setPrintOrderId] = useState<number | null>(null);
  const isPrintModalOpen = printOrderId != null;
  const [isRegisterModalOpen, setIsRegisterModalOpen] = useState(false);
  const [selectedOrderForRegister, setSelectedOrderForRegister] = useState<any>(null);
  const [isStockModalOpen, setIsStockModalOpen] = useState(false);
  const [stockShortages, setStockShortages] = useState<FaltaInsumo[]>([]);
  const [stockClient, setStockClient] = useState<{ nome: string, telefone: string } | null>(null);
  const [stockOrderId, setStockOrderId] = useState<number | null>(null);
  const [stockPermissions, setStockPermissions] = useState({ canReplenish: false, canEdit: false });
  const [isOrderCreatorOpen, setIsOrderCreatorOpen] = useState(false);
  const [isDetailsOpen, setIsDetailsOpen] = useState(false);
  const [selectedOrderForDetails, setSelectedOrderForDetails] = useState<any>(null);
  const [isCancelModalOpen, setIsCancelModalOpen] = useState(false);
  const [orderToCancel, setOrderToCancel] = useState<number | null>(null);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [selectedOrderForEdit, setSelectedOrderForEdit] = useState<any>(null);
  const [onboardingStatus, setOnboardingStatus] = useState<OnboardingStatus | null>(null);

  // Hook de offline
  const { 
    isOnline, 
    isOfflineReady, 
    pendingCount, 
    getCachedExpeditionSnapshot,
    cacheExpeditionSnapshot,
    forceSync,
  } = useOffline();

  // Hook de feedback flutuante
  const { success: showSuccess, error: showError, FeedbackComponent } = useActionFeedback();

  // Buscar status do onboarding para banners contextuais
  useEffect(() => {
    getOnboardingStatus().then(setOnboardingStatus);
  }, []);

  const requestNumber = React.useRef(0);
  const latestServerSnapshot = React.useRef<{
    requestedAt: number;
    orders: Awaited<ReturnType<typeof getOrders>>;
  } | null>(null);
  const previousOnlineSchedules = React.useRef<Map<number, boolean> | null>(null);

  const loadOrders = useCallback(async () => {
    const request = ++requestNumber.current;
    const requestedAt = performance.timeOrigin + performance.now();
    setRefreshing(true);
    try {
      // Tenta buscar do servidor
      if (navigator.onLine === false) throw new Error('Painel offline');
      const data = await getOrders(cacheScope);
      if (request !== requestNumber.current) return;
      latestServerSnapshot.current = { requestedAt, orders: data };
      setOrders(data);
      setBoardState('live');

      // Novos pedidos são avisados pelo cabeçalho, inclusive nesta tela.
      // Aqui avisamos só a liberação de agendamentos entre duas leituras do servidor.
      const previous = previousOnlineSchedules.current;
      const schedules = new Map(data.filter(order => order.status === 'agendado' && !order.antigo_expedicao)
        .map(order => [order.id, !scheduledOrderMoveError(order)]));
      previousOnlineSchedules.current = schedules;
      const dueCount = [...schedules].filter(([id, due]) => due && previous?.get(id) === false).length;
      if (dueCount) {
        playNotificationSound();
        toast.info(dueCount === 1 ? 'Um pedido agendado já pode ser liberado.' : 'Há pedidos agendados prontos para liberar.');
      }
      
      // Uma resposta vazia também é um retrato válido e substitui os pedidos antigos.
      if (isOfflineReady) {
        await cacheExpeditionSnapshot(cacheScope, {
          requestedAt, orders: data.map(toCachedExpeditionOrder),
        }).catch(error => {
          console.error('Erro ao salvar pedidos offline:', error);
        });
      }
    } catch (err) {
      if (request !== requestNumber.current) return;
      console.error('Erro ao carregar pedidos:', err);
      
      const persisted = isOfflineReady ? await getCachedExpeditionSnapshot(cacheScope).catch(cacheErr => {
        console.error('Erro ao buscar cache:', cacheErr);
        return null;
      }) : null;
      if (request !== requestNumber.current) return;
      const latest = latestServerSnapshot.current;
      const local = latest && requestedAt - latest.requestedAt <= EXPEDITION_ORDERS_TTL_MS ? latest : null;
      const fallback = local && (!persisted || local.requestedAt >= persisted.requestedAt) ? local : persisted;
      setOrders(fallback?.orders ?? []);
      setBoardState(fallback ? 'saved' : 'unavailable');
    } finally {
      if (request === requestNumber.current) setRefreshing(false);
    }
  }, [isOfflineReady, getCachedExpeditionSnapshot, cacheExpeditionSnapshot, cacheScope]);

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => { if (!cancelled) void loadOrders(); });

    // Polling para novos pedidos a cada 10 segundos.
    // Pausa quando a aba esta em segundo plano para economizar CPU/rede em maquinas fracas.
    const interval = setInterval(() => {
      if (isOnline && !document.hidden) {
        loadOrders();
      }
    }, 10000);

    // Ao voltar para a aba, atualiza imediatamente (sem esperar o proximo ciclo).
    const handleVisibility = () => {
      if (!document.hidden && isOnline) {
        loadOrders();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      cancelled = true;
      requestNumber.current++;
      clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [loadOrders, isOnline]);

  // Tenta sincronizar quando voltar online
  useEffect(() => {
    if (isOnline && pendingCount > 0) {
      toast.info(`Sincronizando ${pendingCount} operacao(oes) pendente(s)...`);
      forceSync().then((result) => {
        if (result.processed > 0) {
          toast.success(`${result.processed} operacao(oes) sincronizada(s)!`);
          loadOrders(); // Recarrega para pegar dados atualizados
        }
      });
    }
  }, [isOnline, pendingCount, forceSync, loadOrders]);

  // Separar apenas a visualização, sem finalizar/cancelar ou apagar pedidos.
  const oldOrders = orders.filter(order => order.antigo_expedicao === true);
  const unresolvedOldCount = oldOrders.filter(order => !['cancelado', 'finalizado'].includes(order.status)).length;

  // Filtra pedidos pela busca
  const filteredOrders = React.useMemo(() => {
    const query = searchQuery.toLowerCase().trim();
    return orders.filter(order => {
      if (!columns.some(column => belongsToColumn(order.status, column.id))) return false;
      if ((order.antigo_expedicao === true) !== showOldOrders) return false;
      if (!query) return true;
      const clienteName = (order.nome_cliente || order.cliente_nome || '').toLowerCase();
      const clientePhone = (order.telefone_cliente || order.cliente_telefone || '').toLowerCase();
      const orderId = String(order.id || '');
      const codigo = String(order.codigo || '').toLowerCase();
      const mesa = order.numero_mesa ? `mesa ${order.numero_mesa}` : '';
      
      return (
        clienteName.includes(query) ||
        clientePhone.includes(query) ||
        orderId.includes(query) ||
        codigo.includes(query) ||
        mesa.includes(query)
      );
    });
  }, [orders, searchQuery, showOldOrders]);

  const visibleSelection = filteredOrders.find(order => order.id === selectedOrderId);

  // Auto-scroll para o card selecionado quando navegar com teclado
  useEffect(() => {
    if (selectedOrderId) {
      const cardElement = document.querySelector(`[data-order-id="${selectedOrderId}"]`);
      if (cardElement) {
        cardElement.scrollIntoView({
          behavior: 'smooth',
          block: 'nearest',
          inline: 'nearest'
        });
      }
    }
  }, [selectedOrderId]);

  const handleMoveOrder = async (orderId: number, currentStatus: string) => {
    const currentOrder = orders.find(order => order.id === orderId && order.status === currentStatus);
    if (!currentOrder) return;
    const nextStatus = nextExpeditionStatus(currentStatus, getOrderFulfillment(currentOrder));
    if (!nextStatus) return;
    const blocked = scheduledOrderMoveError(currentOrder);
    if (blocked) {
      showError(blocked);
      return;
    }

    // Tocar som ao confirmar pagamento
    if (currentStatus === 'pagamento_pendente') {
      playNotificationSound();
    }

    if (nextStatus === 'preparando' && !(await checkPreparationStock(orderId))) return;

    await executeMove(orderId, nextStatus, currentStatus === 'agendado');
  };

  const checkPreparationStock = async (orderId: number) => {
    try {
      const validation = await verificarEstoqueDoPedido(orderId);
      if (validation.ok && validation.hasEnough) return true;
      if (validation.ok) {
        setStockShortages(validation.shortages);
        setStockClient(validation.cliente ? { nome: validation.cliente.nome ?? '', telefone: validation.cliente.telefone ?? '' } : null);
        setStockPermissions({ canReplenish: validation.canReplenish, canEdit: validation.canEdit });
        setStockOrderId(orderId);
        setIsStockModalOpen(true);
        return false;
      }
    } catch (err) {
      console.error('Erro ao validar estoque:', err);
    }
    showError('Não foi possível conferir os insumos. Tente novamente antes de preparar.');
    return false;
  };

  const executeMove = async (orderId: number, nextStatus: string, releasingSchedule = false) => {
    const statusMessages: { [key: string]: string } = {
      'pagamento_pendente': 'Pedido liberado para pagamento',
      'pendente': 'Pagamento confirmado',
      'preparando': 'Pedido em preparo',
      'pronto': 'Preparo finalizado',
      'entrega': 'Pedido saiu para entrega',
      'finalizado': 'Pedido finalizado',
    };

    try {
      // Só mostra o pedido na próxima coluna após a confirmação do servidor.
      if (nextStatus === 'preparando') {
        const result = await prepareOrderFromExpedition(orderId);
        if (!result.ok) {
          if (result.reason === 'stock_unavailable') {
            showError('Não foi possível conferir os insumos. Tente novamente antes de preparar.');
          } else if (await checkPreparationStock(orderId)) {
            showError('O estoque mudou durante a atualização. Tente novamente.');
          }
          void loadOrders();
          return;
        }
      } else {
        await updateOrderStatus(orderId, nextStatus);
      }
      setOrders(prev => prev.map(o => o.id === orderId ? { ...o, status: nextStatus } : o));

      // Feedback visual flutuante
      showSuccess(releasingSchedule ? 'Pedido agendado liberado' : statusMessages[nextStatus] || 'Status atualizado');
    } catch (err) {
      console.error('Erro ao mover pedido:', err);
      showError(err instanceof Error && [PIX_AWAITING_PROVIDER_MESSAGE, CARD_AWAITING_PROVIDER_MESSAGE, EARLY_SCHEDULE_MESSAGE, SCHEDULED_PAYMENT_PENDING_MESSAGE,
        DRIVER_INVALID_MESSAGE, ORDER_COMPLETION_MESSAGE, ORDER_NOT_READY_MESSAGE, ORDER_CHANGED_MESSAGE].some(message => err.message.startsWith(message))
        ? err.message
        : 'Erro ao mover pedido');
      loadOrders();
    }
  };

  const openPrintModal = useCallback((order: { id: number }) => {
    setPrintOrderId(order.id);
  }, []);

  const openSelectedOrderPrint = useCallback(() => {
    if (!visibleSelection) {
      toast.info('Selecione um pedido visível no quadro para abrir a prévia.');
      return;
    }
    openPrintModal(visibleSelection);
  }, [visibleSelection, openPrintModal]);

  const openRegisterModal = (order: any) => {
    setSelectedOrderForRegister(JSON.parse(JSON.stringify(order)));
    setIsRegisterModalOpen(true);
  };

  const openDetailsModal = (order: any) => {
    setSelectedOrderForDetails(JSON.parse(JSON.stringify(order)));
    setIsDetailsOpen(true);
  };

  const openEditModal = (order: any) => {
    setSelectedOrderForEdit(JSON.parse(JSON.stringify(order)));
    setIsEditModalOpen(true);
  };

  const handleCheckPix = async (orderId: number) => {
    try {
      const result = await checkExpeditionPix(orderId);
      switch (result.state) {
        case 'approved':
          toast.success('Pix confirmado pelo Mercado Pago.');
          await loadOrders();
          break;
        case 'closed':
          toast.info('O Mercado Pago confirmou o encerramento da cobrança Pix.');
          await loadOrders();
          break;
        case 'order_cancelled':
          toast.info('Este pedido foi cancelado.');
          await loadOrders();
          break;
        case 'not_started':
          toast.info('O cliente ainda não gerou o Pix.');
          await loadOrders();
          break;
        case 'waiting':
          toast.info('O Mercado Pago ainda aguarda o pagamento.');
          await loadOrders();
          break;
        case 'awaiting_expiry':
          toast.info('O horário do Pix passou, mas o Mercado Pago ainda não confirmou o encerramento.');
          await loadOrders();
          break;
        case 'verifying':
          toast.info('Ainda não foi possível confirmar o Pix. Aguarde antes de orientar outro pagamento.');
          break;
        case 'cooldown':
          toast.info('Aguarde alguns segundos antes de consultar este Pix novamente.');
          break;
        default:
          toast.error('Não foi possível consultar o Pix deste pedido.');
      }
    } catch {
      toast.error('Não foi possível consultar o Pix deste pedido.');
    }
  };

  const handleCancelOrder = (orderId: number) => {
    setOrderToCancel(orderId);
    setIsCancelModalOpen(true);
  };

  const handleConfirmCancel = async (motivo: string) => {
    if (!orderToCancel) return;

    try {
      const result = await cancelOrderFromExpedition(orderToCancel, motivo);
      if (!result.ok) {
        toast.error(result.message);
        void loadOrders();
        return false;
      }
      toast.success('Pedido cancelado!');

      loadOrders();
      setIsCancelModalOpen(false);
      setOrderToCancel(null);
      return true;
    } catch (err) {
      console.error('Erro ao cancelar pedido:', err);
      toast.error('Erro ao cancelar pedido');
      return false;
    }
  };

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
      if (event.target instanceof HTMLElement && event.target.closest('input, textarea, button, a, select, [contenteditable]')) return;
      if (isPrintModalOpen || isRegisterModalOpen || isStockModalOpen || isOrderCreatorOpen || isDetailsOpen || isCancelModalOpen || isEditModalOpen) return;

      const key = event.key.toLowerCase();
      if (key === 'escape' && selectedOrderId != null) {
        event.preventDefault();
        setSelectedOrderId(null);
        return;
      }
      if (!event.repeat && selectedOrderId != null) {
        if (key === 'p') {
          event.preventDefault();
          openSelectedOrderPrint();
          return;
        }
        if (key === 'd' && visibleSelection) {
          event.preventDefault();
          openDetailsModal(visibleSelection);
          return;
        }
        if (key === 'e' && visibleSelection && ['pendente', 'preparando'].includes(visibleSelection.status)) {
          event.preventDefault();
          openEditModal(visibleSelection);
          return;
        }
      }

      const activeOrders = filteredOrders.filter(order => order.status !== 'finalizado' && order.status !== 'cancelado');
      if (activeOrders.length === 0) return;
      const currentIndex = activeOrders.findIndex(order => order.id === selectedOrderId);

      if (key === 'arrowdown' || key === 'j') {
        event.preventDefault();
        const nextIndex = currentIndex === -1 ? 0 : Math.min(currentIndex + 1, activeOrders.length - 1);
        setSelectedOrderId(activeOrders[nextIndex]?.id ?? null);
      } else if (key === 'arrowup' || key === 'k') {
        event.preventDefault();
        const nextIndex = currentIndex === -1 ? activeOrders.length - 1 : Math.max(currentIndex - 1, 0);
        setSelectedOrderId(activeOrders[nextIndex]?.id ?? null);
      } else if (key === 'enter' && !event.repeat && currentIndex !== -1) {
        event.preventDefault();
        const order = activeOrders[currentIndex];
        void handleMoveOrder(order.id, order.status);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [filteredOrders, visibleSelection, selectedOrderId, openSelectedOrderPrint, isPrintModalOpen, isRegisterModalOpen, isStockModalOpen, isOrderCreatorOpen, isDetailsOpen, isCancelModalOpen, isEditModalOpen]);

  const live = isOnline && boardState === 'live';
  const usingSavedOrders = boardState === 'saved' || (!isOnline && boardState === 'live');
  // A ficha fica aberta, mas não usa o pagamento antigo se o pedido sumir do quadro.
  const currentDetailsOrder = isDetailsOpen && selectedOrderForDetails
    ? orders.find(order => order.id === selectedOrderForDetails.id)
    : undefined;
  const hasBoard = boardState === 'live' || boardState === 'saved';
  const availabilityLabel = live ? 'Live' : usingSavedOrders ? 'Dados salvos' : !isOnline
    ? 'Offline' : boardState === 'loading' ? 'Carregando' : 'Sem atualização';

  return (
    <>
      <FeedbackComponent />
      <div className="flex h-[calc(100dvh-6rem)] min-h-[48rem] min-w-0 flex-col overflow-hidden rounded-xl bg-white dark:bg-zinc-950">
      <header className="h-auto min-h-16 border-b border-slate-200 dark:border-zinc-800/50 bg-white dark:bg-gradient-to-r dark:from-zinc-950 dark:via-zinc-950 dark:to-zinc-950 px-4 sm:px-8 py-3 flex flex-col sm:flex-row items-center justify-between gap-4 shrink-0 rounded-t-xl shadow-sm dark:shadow-2xl dark:shadow-black/30">
        <div className="flex items-center gap-4 w-full sm:w-auto justify-between sm:justify-start">
          <div className="flex items-center gap-4">
            <h2 className="text-lg sm:text-xl font-bold text-slate-950 dark:text-white dark:font-extrabold">
              Monitor de Expedição
            </h2>
            <span role="status" className={`flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[10px] font-bold uppercase tracking-wide sm:text-xs ${
              live ? 'border-slate-200 bg-slate-100 text-slate-700 dark:border-emerald-500/50 dark:bg-emerald-900/75 dark:text-emerald-300'
                : usingSavedOrders ? 'border-blue-200 bg-blue-100 text-blue-700 dark:border-blue-800 dark:bg-blue-900/50 dark:text-blue-300'
                : 'border-amber-200 bg-amber-100 text-amber-800 dark:border-amber-500/50 dark:bg-amber-900/75 dark:text-amber-300'
            }`}>
              {live ? <Cloud className="size-3" aria-hidden="true" /> : <CloudOff className="size-3" aria-hidden="true" />}
              {availabilityLabel}
            </span>
            {pendingCount > 0 && (
              <span className="px-2 py-1 rounded-full bg-orange-100 dark:bg-orange-900/50 text-[10px] font-medium text-orange-700 dark:text-orange-300 border border-orange-200 dark:border-orange-500/50 flex items-center gap-1">
                <RefreshCw className="size-3" aria-hidden="true" />
                {pendingCount} pendente{pendingCount > 1 ? 's' : ''}
              </span>
            )}
          </div>
          <button type="button" aria-label="Prévia de impressão do pedido selecionado"
            onClick={openSelectedOrderPrint}
            className="sm:hidden size-9 flex items-center justify-center rounded-lg bg-slate-100 dark:bg-zinc-900/80 text-slate-600 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-zinc-800 transition-all duration-200 hover:shadow-lg">
            <Printer className="size-5" />
          </button>
        </div>
        <div className="flex items-center gap-3 w-full sm:w-auto">
          <div className="relative flex-1 sm:flex-none">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-500 size-4 pointer-events-none" />
            <input
              className="pl-9 pr-3 h-9 w-full sm:w-64 bg-slate-100 dark:bg-zinc-900/60 border border-slate-200 dark:border-zinc-800/50 rounded-lg text-sm text-slate-900 dark:text-slate-100 placeholder-slate-500 dark:placeholder-slate-400 focus:ring-2 focus:ring-blue-500/50 focus:border-blue-500/50 dark:focus:ring-blue-500/40 dark:focus:border-blue-500/50 outline-none transition-all duration-200 hover:border-slate-300 dark:hover:border-zinc-700/50"
              placeholder="Buscar pedido..."
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
          <button
            onClick={() => setIsOrderCreatorOpen(true)}
            className="h-9 px-4 bg-gradient-to-r from-blue-600 to-blue-700 hover:from-blue-700 hover:to-blue-800 dark:from-blue-600 dark:to-blue-700 dark:hover:from-blue-500 dark:hover:to-blue-600 text-white text-xs font-bold rounded-lg flex items-center gap-2 shadow-lg shadow-blue-500/30 dark:shadow-blue-500/20 uppercase tracking-wider transition-all duration-300 hover:shadow-xl hover:shadow-blue-500/40 dark:hover:shadow-blue-500/30 active:scale-95"
          >
            <Plus className="size-4" />
            Novo Pedido
          </button>
          <div className="hidden lg:flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-100 dark:bg-zinc-900/60 border border-slate-200 dark:border-zinc-800/50 text-[10px] text-slate-500 dark:text-slate-400" title="Atalhos de teclado: ↑↓ navegar, Enter mover, P imprimir, E editar, D detalhes, Esc limpar">
            <Keyboard className="size-3.5" />
            <span className="font-medium">↑↓</span>
            <span className="text-slate-300 dark:text-slate-600">|</span>
            <span className="font-medium">Enter</span>
            <span className="text-slate-300 dark:text-slate-600">|</span>
            <span className="font-medium">P E D</span>
          </div>
          <button type="button" aria-label="Prévia de impressão do pedido selecionado"
            onClick={openSelectedOrderPrint}
            className="hidden sm:flex size-9 items-center justify-center rounded-lg bg-slate-100 dark:bg-zinc-900/80 text-slate-600 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-zinc-800 transition-all duration-200 hover:shadow-lg">
            <Printer className="size-5" />
          </button>
        </div>
      </header>

      {/* Banners contextuais */}
      <div className="flex shrink-0 flex-col gap-2 px-4 pt-4 sm:px-8">
        {onboardingStatus?.paymentSetup.notice && (
          <ContextualBanner
            type="custom"
            title={onboardingStatus.paymentSetup.notice.title}
            description={onboardingStatus.paymentSetup.notice.description}
            actionLabel="Revisar pagamentos"
            actionUrl={PAYMENT_SETTINGS_URL}
            dismissKey={`expedition_payment_${onboardingStatus.paymentSetup.notice.kind}`}
          />
        )}
        {onboardingStatus && !onboardingStatus.hasWhatsApp && (
          <ContextualBanner 
            type="whatsapp" 
            dismissKey="expedition_wa_banner"
          />
        )}
      </div>

      {(usingSavedOrders || boardState === 'unavailable') && (
        <div className="mx-4 mb-2 flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300/60 bg-amber-50 p-3 text-sm text-amber-950 sm:mx-8 dark:border-amber-500/40 dark:bg-amber-950/50 dark:text-amber-100">
          <p role="status">
            {usingSavedOrders
              ? orders.length === 0
                ? 'A última lista salva estava vazia. Pode haver pedidos novos.'
                : 'Mostrando a última lista salva. Os pedidos podem ter mudado.'
              : 'Não foi possível carregar os pedidos. Não há uma lista recente salva.'}
          </p>
          <button type="button" onClick={() => void loadOrders()} disabled={refreshing}
            className="rounded-md bg-amber-200 px-3 py-1 font-medium text-amber-950 disabled:opacity-60">
            {refreshing ? 'Atualizando…' : 'Tentar novamente'}
          </button>
        </div>
      )}
      {hasBoard && (oldOrders.length > 0 || showOldOrders) && (
        <div className="mx-4 my-2 flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700 dark:border-zinc-800 dark:bg-zinc-900 dark:text-slate-200 sm:mx-8">
          <p role="status">
            {showOldOrders ? 'Pedidos antigos: a situação original é mantida.' : 'Pedidos com pelo menos 4 dias ficam fora do quadro atual.'}
            {unresolvedOldCount > 0 && <span className="ml-1 font-semibold text-amber-800 dark:text-amber-300">{unresolvedOldCount} antigo(s) ainda precisa(m) de conferência.</span>}
          </p>
          <button type="button" aria-pressed={showOldOrders}
            onClick={() => { setShowOldOrders(!showOldOrders); setSelectedOrderId(null); }}
            className="rounded-md bg-slate-200 px-3 py-1.5 font-semibold text-slate-900 dark:bg-zinc-700 dark:text-white">
            {showOldOrders ? 'Voltar à expedição' : `Ver antigos (${oldOrders.length})`}
          </button>
        </div>
      )}
      {boardState === 'loading' && (
        <p role="status" className="px-4 py-4 text-sm text-slate-600 sm:px-8 dark:text-slate-300">Carregando pedidos…</p>
      )}
      {live && orders.length === 0 && (
        <p role="status" className="px-4 py-4 text-sm text-slate-600 sm:px-8 dark:text-slate-300">Nenhum pedido no quadro.</p>
      )}
      {hasBoard && orders.length > 0 && filteredOrders.length === 0 && (
        <p role="status" className="px-4 py-4 text-sm text-slate-600 sm:px-8 dark:text-slate-300">{searchQuery.trim() ? 'Nenhum pedido corresponde à busca.' : showOldOrders ? 'Nenhum pedido antigo.' : 'Nenhum pedido no quadro atual.'}</p>
      )}

      {hasBoard && <div
        className="custom-scrollbar flex min-h-0 min-w-0 flex-1 items-stretch gap-4 overflow-x-auto overflow-y-hidden rounded-b-xl border-x border-b border-slate-200 bg-gradient-to-br from-slate-50 via-slate-50 to-slate-100 p-4 dark:border-zinc-800/50 dark:from-zinc-950 dark:via-zinc-950 dark:to-zinc-950 sm:gap-6 sm:p-6"
        aria-label="Quadro Kanban de pedidos"
      >
        {columns.map((col) => {
          const columnOrders = filteredOrders.filter(o => belongsToColumn(o.status, col.id));
          return (
            <KanbanColumn
              key={col.id}
              col={col}
              columnOrders={columnOrders}
              onOpenPrintModal={openPrintModal}
              onMoveOrder={handleMoveOrder}
              onDriverAssigned={(id, driverId) => {
                setOrders(prev => prev.map(o => o.id === id ? { ...o, entregador_id: driverId } : o));
                void loadOrders();
              }}
              onRegisterCustomer={openRegisterModal}
              onOpenDetails={openDetailsModal}
              onCheckPix={live ? handleCheckPix : undefined}
              onCancelOrder={handleCancelOrder}
              onEditOrder={openEditModal}
              selectedOrderId={selectedOrderId}
              onSelectOrder={setSelectedOrderId}
            />
          );
        })}
      </div>}

      {isPrintModalOpen && (
        <PrintModal
          isOpen={isPrintModalOpen}
          onClose={() => setPrintOrderId(null)}
          order={orders.find(order => order.id === printOrderId) ?? null}
          usingSavedOrders={usingSavedOrders}
        />
      )}

      {isRegisterModalOpen && (
        <RegisterCustomerModal
          isOpen={isRegisterModalOpen}
          onClose={() => {
            setIsRegisterModalOpen(false);
            setSelectedOrderForRegister(null);
          }}
          order={selectedOrderForRegister}
          onSuccess={loadOrders}
        />
      )}

      {isStockModalOpen && stockOrderId != null && (
        <StockWarningModal
          isOpen={isStockModalOpen}
          onClose={() => {
            setIsStockModalOpen(false);
            setStockOrderId(null);
          }}
          canReplenish={stockPermissions.canReplenish}
          onEdit={stockPermissions.canEdit ? () => {
            const order = orders.find(o => o.id === stockOrderId);
            setIsStockModalOpen(false);
            setStockOrderId(null);
            if (order && ['pendente', 'preparando'].includes(order.status)) openEditModal(order);
            else showError('O pedido mudou. Recarregue o quadro e tente novamente.');
          } : undefined}
          shortages={stockShortages}
          orderId={stockOrderId}
          cliente={stockClient}
        />
      )}

      <OrderCreatorModal
        isOpen={isOrderCreatorOpen}
        onClose={() => setIsOrderCreatorOpen(false)}
        onSuccess={loadOrders}
      />

      {isDetailsOpen && (
        <OrderDetailsModal
          isOpen={isDetailsOpen}
          onClose={() => {
            setIsDetailsOpen(false);
            setSelectedOrderForDetails(null);
          }}
          order={currentDetailsOrder ?? selectedOrderForDetails}
          usingSavedOrders={usingSavedOrders}
          showingOpeningSnapshot={!currentDetailsOrder}
        />
      )}

      {isCancelModalOpen && (
        <CancelOrderModal
          isOpen={isCancelModalOpen}
          onClose={() => {
            setIsCancelModalOpen(false);
            setOrderToCancel(null);
          }}
          onConfirm={handleConfirmCancel}
          orderId={orderToCancel || 0}
        />
      )}

      {isEditModalOpen && (
        <EditOrderModal
          isOpen={isEditModalOpen}
          onClose={() => {
            setIsEditModalOpen(false);
            setSelectedOrderForEdit(null);
          }}
          order={selectedOrderForEdit}
          onSuccess={loadOrders}
        />
      )}
    </div>
    </>
  );
}
