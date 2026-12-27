'use server';

import { assertCanMoveOrderWithCard, isIntegratedCardApproved, isWaitingForCardConfirmation } from '@/lib/integrated-card';
import { customerPhoneIdentity } from '@/lib/customer-phone';
import { randomUUID } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { getMe, requireRole } from '@/lib/session-server';
import { OrderStatusSchema } from '@/lib/validations';
import { logAction } from '@/lib/audit';
import { getOrderFulfillment } from '@/lib/order-fulfillment';
import { moveOrderFulfillment } from '@/lib/order-fulfillment-server';
import { cancelDriverOrder, updateOpenOrderStatus } from '@/lib/driver-workload';
import { sendOrderStatusMessage } from '@/lib/whatsapp';
import { logger } from '@/lib/logger';
import {
    isUnpaidScheduledCard, moveReleasedScheduledOrder, needsScheduleGuard, SCHEDULE_ALLOWS_OPERATION,
} from '@/lib/scheduled-order-status';
import { pg } from '@/lib/postgres';
import { lockOrderForEdit, syncOrderComanda, withTableOrderTransaction } from '@/lib/table-order-totals';
import { findSubmittedOrder, insertSubmittedOrder, orderAttempt } from '@/lib/order-retry';
import {
  PEDIDOS_TABLE,
  CLIENTES_TABLE,
  ENTREGADORES_TABLE,
} from '@/lib/tables';
import { RATE_LIMIT } from '@/lib/constants';
import { getErrorMessage } from '@/lib/errors';
import { priceEditedOrder } from '@/lib/order-edit-pricing';
import { hasSameStockInputs } from '@/lib/order-edit-stock';
import {
    assertCanCancelOrderWithPix, assertCanMoveOrderWithPix, getExpeditionPixStatus,
    isIntegratedPix, isWaitingForPixConfirmation, PixCancellationBlocked, type ExpeditionPixStatus,
} from '@/lib/integrated-pix';
import {
  isControleEstoqueAtivo,
  type EmpresaEstoqueRow,
  type ClienteRow,
  type EntregadorRow,
  type PedidoItem,
  type PedidoRow,
  parsePedidoItens,
} from '@/lib/types/domain';
import { readReservedUsage, roundReservation, stockFreeForOrder } from '@/lib/order-stock-reservation';
import { CheckoutStockError, reservePublicOrderStock } from '@/lib/public-checkout-stock';
import type { PoolClient } from 'pg';
import { EARLY_SCHEDULE_MESSAGE, SCHEDULED_PAYMENT_PENDING_MESSAGE } from '@/lib/scheduled-order-messages';
import { collectOrderStock } from '@/lib/order-completion-effects';
import { normalizeNativeOrderStockItems } from '@/lib/native-order-stock-items';
import { EXPEDITION_ORDER_IS_OLD, ORDER_CREATED_INSTANT } from '@/lib/order-date-sql';
import { getExpeditionCacheScope } from '@/lib/expedition-cache';
import { isKitchenReadyForWork, nextKitchenStatus } from '@/lib/kitchen-orders';
import { MANUAL_ORDER_CHANNEL } from '@/lib/expedition-item-components';
import { getExpeditionOrderOrigin, type ExpeditionOrderOrigin } from '@/lib/expedition-order-origin';

export interface OrderWithClient {
    id: number;
    empresa_nome: string | null;
    status: string;
    valor_total: PedidoRow['valor_total'];
    subtotal: PedidoRow['subtotal'];
    taxa_entrega: PedidoRow['taxa_entrega'];
    desconto: PedidoRow['desconto'];
    troco_necessario: PedidoRow['troco_necessario'];
    observacoes: string | null;
    valores_para_edicao: {
        taxa_entrega: PedidoRow['taxa_entrega'];
        desconto: PedidoRow['desconto'];
        total_vinculado_ao_pagamento: boolean;
    };
    criado_em: PedidoRow['criado_em'];
    telefone_cliente: string | null;
    endereco_entrega: string;
    bairro_entrega: string;
    tipo_entrega: string;
    numero_mesa: number | null;
    forma_pagamento: string | null;
    aguarda_confirmacao_pix: boolean;
    status_pix_expedicao: ExpeditionPixStatus | null;
    aguarda_cartao_agendado: boolean;
    aguarda_cartao_online?: boolean;
    cartao_online_aprovado?: boolean;
    data_agendamento: string | null;
    agendamento_liberado: boolean;
    antigo_expedicao?: boolean;
    entregador_id: PedidoRow['entregador_id'];
    itens: PedidoRow['itens'];
    cupom_id: PedidoRow['cupom_id'];
    canal: string;
    origem_expedicao: ExpeditionOrderOrigin | null;
    nome_cliente: string | null;
    is_recorrente: boolean;
    entregador_nome: string | null;
    entregador_telefone: string | null;
    entregador_veiculo: string | null;
    token_rastreio: string | null;
}

export interface FaltaInsumo {
    insumoId: number;
    nome: string;
    necessario: number;
    disponivel: number;
    faltando: number;
    unidade: string;
}

// Rate limiting para atualização de status
const orderUpdateAttempts = new Map<string, { count: number; lastAttempt: number }>();

/**
 * Retorna apenas os IDs dos pedidos pendentes da empresa. Query única e enxuta,
 * usada pelo polling do header (a cada 15s) para contar pendentes e detectar
 * novos pedidos. Antes o header chamava getOrders(), que trazia até 3 tabelas
 * inteiras (pedidos + clientes + entregadores, até 1000 linhas cada) só para
 * depois filtrar os pendentes em memória.
 */
export async function getPendingOrderIds(): Promise<number[] | null> {
    try {
        const user = await getMe();
        if (!user?.empresaId) return null;

        type PendingPayment = Pick<PedidoRow, 'id' | 'origem' | 'forma_pagamento' |
            'tipo_pagamento' | 'status' | 'status_pagamento' | 'payment_id'>;
        const rows = await pg.raw<PendingPayment>(
            `SELECT id, origem, forma_pagamento, tipo_pagamento, status, status_pagamento, payment_id
             FROM "${PEDIDOS_TABLE}"
             WHERE empresa_id = $1 AND status = 'pendente' AND ${SCHEDULE_ALLOWS_OPERATION} AND NOT ${EXPEDITION_ORDER_IS_OLD}
             ORDER BY id DESC`,
            [user.empresaId]
        );

        return rows.filter(order => !isWaitingForPixConfirmation(order) && !isWaitingForCardConfirmation(order))
            .map(order => Number(order.id));
    } catch (error) {
        console.error('[Orders] Erro ao buscar pedidos pendentes:', error);
        return null; // Não confundir uma falha com uma lista vazia bem-sucedida.
    }
}

export async function getOrders(expeditionCacheScope?: string): Promise<OrderWithClient[]> {
    try {
        const user = await getMe();
        if (!user?.empresaId || user.role === 'cozinheiro' || (expeditionCacheScope !== undefined &&
            expeditionCacheScope !== getExpeditionCacheScope(user))) throw new Error('Não autorizado');

        const { rows: orders } = await pg.query<PedidoRow & {
            horario_agendado: string | null; agendamento_liberado: boolean; antigo_expedicao: boolean; criado_instante: Date | null; ticket_empresa_nome: string | null;
        }>(
            `SELECT p.*, p.data_agendamento::text AS horario_agendado,
               ${SCHEDULE_ALLOWS_OPERATION} AS agendamento_liberado,
               ${ORDER_CREATED_INSTANT} AS criado_instante,
               ${EXPEDITION_ORDER_IS_OLD} AS antigo_expedicao,
               (SELECT NULLIF(BTRIM(e.nome_fantasia), '') FROM empresas e WHERE e.id = $1) AS ticket_empresa_nome
             FROM pedidos p WHERE p.empresa_id = $1 ORDER BY antigo_expedicao ASC, p.id DESC LIMIT 1000`,
            [user.empresaId],
        );

        if (orders.length === 0) return [];

        const clientsData = await pg.list<ClienteRow>(CLIENTES_TABLE, {
            where: { empresa_id: user.empresaId },
            limit: 1000,
        });
        const clients = clientsData.list || [];

        let drivers: EntregadorRow[] = [];
        try {
            const driversData = await pg.list<EntregadorRow>(ENTREGADORES_TABLE, {
                where: { empresa_id: user.empresaId },
                limit: 1000,
            });
            drivers = driversData.list || [];
        } catch {
            drivers = [];
        }

        const clientsByPhone = new Map<string, ClienteRow>();
        clients.forEach(client => {
            const key = customerPhoneIdentity(client.telefone)?.key;
            if (key && (!clientsByPhone.has(key) || clientsByPhone.get(key)!.id < client.id)) {
                clientsByPhone.set(key, client);
            }
        });

        const driversById: Record<string, EntregadorRow> = {};
        drivers.forEach((d) => {
            if (d.id) driversById[String(d.id)] = d;
        });

        return orders.map((order): OrderWithClient => {
            const phoneKey = customerPhoneIdentity(order.telefone_cliente)?.key;
            const client = phoneKey ? clientsByPhone.get(phoneKey) ?? null : null;
            const driverId = order.entregador_id ? String(order.entregador_id) : '';
            const driver = driversById[driverId] || null;

            return {
                id: order.id,
                empresa_nome: order.ticket_empresa_nome,
                status: order.status === 'pendente' && order.horario_agendado && !order.agendamento_liberado
                    ? 'agendado' : order.status,
                data_agendamento: order.horario_agendado,
                agendamento_liberado: order.agendamento_liberado,
                antigo_expedicao: order.antigo_expedicao,
                aguarda_cartao_agendado: isUnpaidScheduledCard(order),
                aguarda_cartao_online: isWaitingForCardConfirmation(order),
                cartao_online_aprovado: isIntegratedCardApproved(order),
                valor_total: order.valor_total,
                subtotal: order.subtotal ?? null,
                taxa_entrega: order.taxa_entrega ?? null,
                desconto: order.desconto ?? null,
                troco_necessario: order.troco_necessario ?? null,
                observacoes: order.observacoes ?? null,
                valores_para_edicao: {
                    taxa_entrega: order.taxa_entrega ?? null,
                    desconto: order.desconto ?? null,
                    total_vinculado_ao_pagamento: hasFixedPaymentAmount(order),
                },
                criado_em: order.criado_instante,
                telefone_cliente: order.telefone_cliente,
                endereco_entrega: order.endereco_entrega || '',
                bairro_entrega: order.bairro_entrega || '',
                tipo_entrega: order.tipo_entrega || '',
                numero_mesa: order.tipo_entrega === 'mesa' ? order.numero_mesa ?? null : null,
                forma_pagamento: order.forma_pagamento || order.tipo_pagamento || null,
                aguarda_confirmacao_pix: isWaitingForPixConfirmation(order),
                status_pix_expedicao: getExpeditionPixStatus(order),
                entregador_id: order.entregador_id || null,
                itens: order.itens,
                cupom_id: order.cupom_id || null,
                canal: order.canal || '',
                origem_expedicao: getExpeditionOrderOrigin(order),
                nome_cliente: client?.nome || order.cliente_nome || null,
                is_recorrente: !!client,
                entregador_nome: driver?.nome || null,
                entregador_telefone: driver?.telefone || null,
                entregador_veiculo: driver?.veiculo || null,
                token_rastreio: order.token_rastreio || null,
            };
        });
    } catch (error) {
        console.error('API Error:', error);
        throw new Error('Failed to fetch orders with client data');
    }
}

export async function createManualOrder(data: {
    chaveReenvio?: string;
    cliente_nome: string;
    telefone_cliente: string;
    itens: string;
    valor_total: number;
}) {
    try {
        const user = await requireRole(['admin', 'gerente', 'atendente']);

        const attempt = orderAttempt(Number(user.empresaId), data.chaveReenvio, {
            canal: MANUAL_ORDER_CHANNEL,
            nome: data.cliente_nome,
            telefone: data.telefone_cliente,
            itens: data.itens,
            total: data.valor_total,
        });
        const previous = await findSubmittedOrder(attempt);
        if (previous) return previous;

        const payload = {
            cliente_nome: data.cliente_nome || 'Cliente Manual',
            telefone_cliente: data.telefone_cliente || '00000000000',
            itens: data.itens,
            valor_total: data.valor_total,
            status: 'pendente',
            canal: MANUAL_ORDER_CHANNEL,
            tipo_entrega: 'retirada',
            empresa_id: user.empresaId,
            criado_em: new Date().toISOString(),
        };

        const { rows: [empresa] } = await pg.query<EmpresaEstoqueRow>('SELECT * FROM empresas WHERE id = $1', [user.empresaId]);
        const { order } = await insertSubmittedOrder(payload, attempt,
            isControleEstoqueAtivo(empresa ?? null) ? async (client, saved) => {
                const incoming = parsePedidoItens(data.itens);
                if (!incoming.length) throw new Error('Adicione ao menos um produto ao pedido.');
                const items = await normalizeNativeOrderStockItems(client, user.empresaId, incoming);
                const encoded = JSON.stringify(items);
                saved.estoque_reservado = await reservePublicOrderStock({
                    id: saved.id, empresa_id: user.empresaId, itens: items, estoque_reservado: {},
                }, client);
                await client.query('UPDATE pedidos SET itens = $3 WHERE empresa_id = $1 AND id = $2',
                    [user.empresaId, saved.id, encoded]);
                saved.itens = encoded;
            } : undefined,
        );

        revalidatePath('/dashboard/expedition');
        return order;
    } catch (error) {
        if (error instanceof CheckoutStockError) throw error;
        console.error('Erro ao criar pedido manual:', error);
        throw new Error(getErrorMessage(error, 'Failed to create manual order'));
    }
}

export async function updateOrderStatus(id: number, status: string, motivo?: string) {
    try {
        const user = await requireRole(['admin', 'gerente', 'atendente', 'cozinheiro']);

        const validated = OrderStatusSchema.safeParse({ orderId: id, status });
        if (!validated.success) {
            const errorMsg = validated.error.issues.map((issue) => issue.message).join(', ');
            throw new Error(`Dados inválidos: ${errorMsg}`);
        }

        if (user.role === 'cozinheiro' && status !== 'preparando' && status !== 'pronto') {
            throw new Error('Ação indisponível para a cozinha.');
        }

        const now = Date.now();
        const attemptKey = `${user.empresaId}:order_update`;
        const attempt = orderUpdateAttempts.get(attemptKey);

        if (attempt && attempt.count >= RATE_LIMIT.ORDER_UPDATE_MAX) {
            const timeSinceLast = now - attempt.lastAttempt;
            if (timeSinceLast < RATE_LIMIT.ORDER_UPDATE_WINDOW_MS) {
                throw new Error('Muitas atualizações. Aguarde um momento.');
            } else {
                orderUpdateAttempts.delete(attemptKey);
            }
        }

        const orderData = await pg.findById<PedidoRow>(PEDIDOS_TABLE, id);

        if (!orderData || Number(orderData.empresa_id) !== Number(user.empresaId)) {
            logger.securityAccessDenied(user.empresaId, `order:${id}`, 'UPDATE_STATUS');
            throw new Error('Acesso negado: Pedido não pertence a esta empresa');
        }

        if (user.role === 'cozinheiro' &&
            (!isKitchenReadyForWork(orderData) || nextKitchenStatus(orderData.status) !== status)) {
            throw new Error('Ação indisponível para a cozinha.');
        }
        assertCanMoveOrderWithPix(orderData, status);
        if (!needsScheduleGuard(orderData, status)) assertCanMoveOrderWithCard(orderData, status);

        const stockGuardEnabled = status === 'preparando' &&
            isControleEstoqueAtivo(await pg.findById<EmpresaEstoqueRow>('empresas', user.empresaId) ?? null);
        const result = stockGuardEnabled
            ? await prepareWithStock(orderData, user.empresaId)
            : (status === 'pronto' || status === 'entrega' || status === 'finalizado')
            ? await moveOrderFulfillment(orderData, status)
            : orderData.tipo_entrega === 'mesa' && orderData.comanda_id != null
            ? await withTableOrderTransaction(async (client) => {
                const order = await lockOrderForEdit(client, id, user.empresaId);
                if (['cancelado', 'finalizado'].includes(order.status) && status !== order.status) {
                    throw new Error('Pedido encerrado não pode mudar de status');
                }
                if (status === 'cancelado') assertCanCancelOrderWithPix(order);
                const obs = status === 'cancelado' && motivo
                    ? [order.observacoes, `❌ CANCELADO (${new Date().toLocaleString('pt-BR')}): ${motivo}`].filter(Boolean).join('\n')
                    : order.observacoes;
                const { rows: [saved] } = await client.query<PedidoRow>(
                    'UPDATE pedidos SET status = $1, observacoes = $2 WHERE id = $3 AND empresa_id = $4 RETURNING *',
                    [status, obs ?? null, id, user.empresaId],
                );
                await syncOrderComanda(client, saved);
                return saved;
            })
            : status === 'cancelado'
              ? await cancelDriverOrder(id, user.empresaId, motivo)
              : needsScheduleGuard(orderData, status)
                ? await moveReleasedScheduledOrder(orderData, status)
                : await updateOpenOrderStatus(orderData, status);


        if (status !== 'finalizado' && orderData.telefone_cliente && !(status === 'pendente' && orderData.status === 'agendado') &&
            !(status === 'pronto' && getOrderFulfillment(orderData) === 'mesa')) {
            sendOrderStatusMessage(orderData.telefone_cliente, id, status, user.empresaId, getOrderFulfillment(orderData))
                .catch(err => console.error('Falha ao enviar WhatsApp:', err));
        }

        await logAction('UPDATE_ORDER_STATUS', `Pedido #${id} atualizado para: ${status}`);

        const currentAttempt = orderUpdateAttempts.get(attemptKey) || { count: 0, lastAttempt: now };
        currentAttempt.count += 1;
        currentAttempt.lastAttempt = now;
        orderUpdateAttempts.set(attemptKey, currentAttempt);

        revalidatePath('/dashboard/expedition');
        revalidatePath('/dashboard/customers');
        if (status === 'finalizado') revalidatePath('/dashboard/insumos');
        if (orderData.tipo_entrega === 'mesa') revalidatePath('/dashboard/mesas');
        return user.role === 'cozinheiro' ? { id, status } : result;
    } catch (error) {
        if (error instanceof PixCancellationBlocked || error instanceof CheckoutStockError) throw error;
        console.error('API Error:', error);
        throw new Error(getErrorMessage(error, 'Failed to update order status'));
    }
}

export async function prepareOrderFromExpedition(id: number) {
    try {
        await updateOrderStatus(id, 'preparando');
        return { ok: true } as const;
    } catch (error) {
        if (error instanceof CheckoutStockError) return { ok: false, reason: error.reason } as const;
        throw error;
    }
}

export async function cancelOrderFromExpedition(id: number, motivo: string) {
    try {
        await updateOrderStatus(id, 'cancelado', motivo);
        return { ok: true } as const;
    } catch (error) {
        if (error instanceof PixCancellationBlocked) return { ok: false, message: error.message } as const;
        throw error;
    }
}

async function preparationStock(order: PedidoRow, client?: PoolClient) {
    const required = readReservedUsage(order.estoque_reservado)
        ?? roundReservation(await collectOrderStock(order, client, true));
    const shortages: FaltaInsumo[] = [];
    if (required.size) {
        const ids = [...required.keys()];
        const available = await stockFreeForOrder(order, ids, client);
        const query = 'SELECT id, nome, unidade_medida FROM insumos WHERE empresa_id = $1 AND id = ANY($2::int[]) ORDER BY id';
        type Ingredient = { id: number; nome: string; unidade_medida: string };
        const params = [order.empresa_id, ids];
        const { rows } = client ? await client.query<Ingredient>(query, params) : await pg.query<Ingredient>(query, params);
        const ingredients = new Map(rows.map(row => [Number(row.id), row]));
        for (const [insumoId, necessario] of required) {
            const balance = available.get(insumoId);
            const disponivel = balance ? Math.max(0, balance.physical - balance.reservedByOthers) : 0;
            const ingredient = ingredients.get(insumoId);
            if (necessario - disponivel > 1e-8 || !ingredient) {
                shortages.push({ insumoId, nome: ingredient?.nome ?? 'Insumo indisponível',
                    necessario, disponivel, faltando: Math.max(0, necessario - disponivel),
                    unidade: ingredient?.unidade_medida ?? '' });
            }
        }
    }
    return { required, shortages };
}

async function prepareWithStock(previous: PedidoRow, empresaId: PedidoRow['empresa_id']) {
    return withTableOrderTransaction(async (client) => {
        const order = await lockOrderForEdit(client, previous.id, empresaId);
        if (order.status !== previous.status || order.status_pagamento !== previous.status_pagamento
            || ['cancelado', 'finalizado'].includes(order.status)) {
            throw new Error('O pedido mudou. Confira o status e tente novamente.');
        }
        assertCanMoveOrderWithPix(order, 'preparando');
        if (isUnpaidScheduledCard(order)) throw new Error(SCHEDULED_PAYMENT_PENDING_MESSAGE);
        assertCanMoveOrderWithCard(order, 'preparando');
        const { required, shortages } = await preparationStock(order, client);
        if (shortages.length) throw new CheckoutStockError('stock_insufficient');

        // Insumos e pedido ficam travados até gravar a reserva e a etapa juntos.
        const snapshot = order.estoque_reservado ?? (required.size ? Object.fromEntries(required) : null);
        const guard = needsScheduleGuard(order, 'preparando') ? ` AND ${SCHEDULE_ALLOWS_OPERATION}` : '';
        const { rows: [saved] } = await client.query<PedidoRow>(
            `UPDATE pedidos SET status = 'preparando', estoque_reservado = $3::jsonb
             WHERE id = $1 AND empresa_id = $2${guard} RETURNING *`,
            [order.id, empresaId, snapshot == null ? null : JSON.stringify(snapshot)],
        );
        if (!saved) throw new Error(EARLY_SCHEDULE_MESSAGE);
        await syncOrderComanda(client, saved);
        return saved;
    });
}

export async function verificarEstoqueDoPedido(orderId: number) {
    try {
        const user = await requireRole(['admin', 'gerente', 'atendente', 'cozinheiro']);
        const order = await pg.findById<PedidoRow>(PEDIDOS_TABLE, orderId);
        if (!order || Number(order.empresa_id) !== Number(user.empresaId)) {
            throw new Error('Pedido não encontrado ou acesso negado');
        }
        const enabled = isControleEstoqueAtivo(await pg.findById<EmpresaEstoqueRow>('empresas', user.empresaId) ?? null);
        const { shortages } = enabled ? await preparationStock(order) : { shortages: [] };
        return {
            ok: true, hasEnough: shortages.length === 0, shortages,
            canReplenish: user.role === 'admin',
            canEdit: user.role !== 'cozinheiro',
            cliente: user.role === 'cozinheiro' ? null : { nome: order.cliente_nome, telefone: order.telefone_cliente },
        } as const;
    } catch (error) {
        console.error('Erro ao verificar estoque do pedido:', error);
        return { ok: false, hasEnough: false } as const;
    }
}

export async function getOrderById(id: number) {
    try {
        const user = await getMe();
        if (!user?.empresaId || user.role === 'cozinheiro') throw new Error('Não autorizado');

        const order = await pg.findById<PedidoRow>(PEDIDOS_TABLE, id);

        if (!order || Number(order.empresa_id) !== Number(user.empresaId)) {
            throw new Error('Pedido não encontrado ou acesso negado');
        }

        return order;
    } catch (error) {
        console.error('Erro ao buscar pedido:', error);
        throw new Error(getErrorMessage(error, 'Falha ao buscar pedido'));
    }
}

export async function getOrdersForReport(startDate: string, endDate: string) {
    try {
        const user = await getMe();
        if (!user?.empresaId || user.role === 'cozinheiro') throw new Error('Não autorizado');

        // Para filtros de data complexos, usamos raw query
        const data = await pg.raw<PedidoRow>(`
            SELECT * FROM pedidos 
            WHERE empresa_id = $1 
            AND criado_em >= $2 
            AND criado_em <= $3 
            ORDER BY criado_em DESC
        `, [user.empresaId, startDate, endDate]);

        return data;
    } catch (error) {
        console.error('Erro ao buscar pedidos para relatório:', error);
        throw new Error(getErrorMessage(error, 'Falha ao buscar relatório'));
    }
}

function hasFixedPaymentAmount(order: PedidoRow): boolean {
    return isIntegratedPix(order) || order.status_pagamento === 'aprovado' ||
        (order.origem === 'cardapio_publico' && Boolean(order.payment_id));
}

const FIXED_PAYMENT_MESSAGE = 'O valor está vinculado ao pagamento online e não pode mudar por aqui.';

/**
 * Atualiza os itens de um pedido existente
 */
export async function updateOrderItems(
    orderId: number,
    newItems: PedidoItem[],
    totalPrevisto: number,
    observacao?: string,
    itensOriginais?: PedidoRow['itens'],
) {
    try {
        const user = await requireRole(['admin', 'gerente', 'atendente']);
        if (!Array.isArray(newItems) || !newItems.length || !Number.isFinite(totalPrevisto) || totalPrevisto < 0) {
            throw new Error('Itens ou total inválidos');
        }

        const { orderData, result } = await withTableOrderTransaction(async (client) => {
            const orderData = await lockOrderForEdit(client, orderId, user.empresaId);
            const statusEditaveis = ['pendente', 'preparando', 'pronto', 'aguardando_pagamento'];
            if (!statusEditaveis.includes(orderData.status)) {
                throw new Error(`Pedido com status "${orderData.status}" não pode ser editado`);
            }

            if (itensOriginais !== undefined &&
                JSON.stringify(parsePedidoItens(itensOriginais)) !== JSON.stringify(parsePedidoItens(orderData.itens))) {
                throw new Error('Os itens foram alterados por outra pessoa. Recarregue antes de editar.');
            }

            const precos = priceEditedOrder(orderData, newItems);
            if (!precos) throw new Error('Itens ou total inválidos');
            if (precos.discountExceedsItems) {
                throw new Error('O subtotal dos itens não pode ficar abaixo do desconto já aplicado.');
            }
            if (hasFixedPaymentAmount(orderData) && precos.total !== Number(orderData.valor_total)) {
                throw new Error(FIXED_PAYMENT_MESSAGE);
            }
            if (Math.round(totalPrevisto * 100) !== Math.round(precos.total * 100)) {
                throw new Error('O valor previsto mudou. Recarregue o pedido antes de salvar.');
            }

            const reserva = orderData.estoque_reservado == null
                ? null
                : hasSameStockInputs(orderData.itens, newItems)
                    ? orderData.estoque_reservado
                    : await reservePublicOrderStock({ ...orderData, itens: newItems }, client);

            const nota = observacao
                ? [orderData.observacoes, `✏️ EDITADO (${new Date().toLocaleString('pt-BR')}): ${observacao}`].filter(Boolean).join('\n')
                : orderData.observacoes;
            const parametros = [JSON.stringify(newItems), precos.total, nota ?? null, orderId, user.empresaId];
            const atualizarSubtotal = orderData.tipo_entrega !== 'mesa' && precos.subtotalChanged;
            const { rows: [result] } = await client.query<PedidoRow>(
                `UPDATE pedidos SET itens = $1, valor_total = $2, observacoes = $3${atualizarSubtotal ? ', subtotal = $6' : ''}
                 WHERE id = $4 AND empresa_id = $5 RETURNING *`,
                atualizarSubtotal ? [...parametros, precos.subtotal] : parametros,
            );
            if (reserva !== null) result.estoque_reservado = reserva;
            await syncOrderComanda(client, result);
            return { orderData, result };
        });

        await logAction(
            'UPDATE_ORDER_ITEMS',
            `Pedido #${orderId} editado. Valor: R$ ${Number(orderData.valor_total || 0).toFixed(2)} -> R$ ${Number(result.valor_total).toFixed(2)}. Itens: ${newItems.length}`
        );

        revalidatePath('/dashboard/expedition');
        if (result.tipo_entrega === 'mesa') revalidatePath('/dashboard/mesas');
        return { success: true, order: result };
    } catch (error) {
        console.error('Erro ao atualizar itens do pedido:', error);
        throw new Error(getErrorMessage(error, 'Falha ao atualizar pedido'));
    }
}

/**
 * Adiciona um valor extra ao pedido
 */
export async function addExtraValueToOrder(orderId: number, nome: string, valor: number) {
    try {
        const user = await requireRole(['admin', 'gerente', 'atendente']);
        if (!nome?.trim()) throw new Error('Nome do item é obrigatório');
        const centavos = Math.round(valor * 100);
        if (!Number.isSafeInteger(centavos) || centavos <= 0) {
            throw new Error('Valor deve ser maior que zero');
        }

        const valorExtra = centavos / 100;
        const novoItem: PedidoItem = {
            id: `extra_${randomUUID()}`,
            produto: nome.trim(),
            nome: nome.trim(),
            quantidade: 1,
            preco_unitario: valorExtra,
            subtotal: valorExtra,
            isExtra: true,
        };

        const result = await withTableOrderTransaction(async (client) => {
            const order = await lockOrderForEdit(client, orderId, user.empresaId);
            if (order.status === 'cancelado') throw new Error('O pedido está cancelado');
            if (hasFixedPaymentAmount(order)) throw new Error(FIXED_PAYMENT_MESSAGE);
            const itens = [...parsePedidoItens(order.itens), novoItem];
            const novoSubtotal = priceEditedOrder(order, itens)?.subtotal;
            const salvarSubtotal = order.tipo_entrega !== 'mesa' && novoSubtotal != null;
            const parametros = [JSON.stringify(itens), valorExtra, orderId, user.empresaId];
            const { rows: [saved] } = await client.query<PedidoRow>(
                `UPDATE pedidos SET itens = $1, valor_total = COALESCE(valor_total, 0) + $2::numeric
                 ${salvarSubtotal ? ', subtotal = $5' : ''}
                 WHERE id = $3 AND empresa_id = $4 RETURNING *`,
                salvarSubtotal ? [...parametros, novoSubtotal] : parametros,
            );
            await syncOrderComanda(client, saved);
            return saved;
        });

        await logAction('ADD_EXTRA_VALUE', `Valor extra adicionado ao pedido #${orderId}: ${nome} - R$ ${valorExtra.toFixed(2)}`);

        revalidatePath('/dashboard/expedition');
        if (result.tipo_entrega === 'mesa') revalidatePath('/dashboard/mesas');
        return { success: true, novoTotal: Number(result.valor_total), itemAdicionado: novoItem };
    } catch (error) {
        console.error('Erro ao adicionar valor extra:', error);
        throw new Error(getErrorMessage(error, 'Falha ao adicionar valor extra'));
    }
}
