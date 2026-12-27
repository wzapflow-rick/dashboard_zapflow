'use server';

import { CheckoutCouponError, isCouponReservationUnavailable, type CheckoutCouponPreview } from '@/lib/checkout-coupon';
import { getActivePublicMenuPlan } from '@/lib/public-menu-plan';
import { getPlanAccess } from '@/lib/plan-access';
import { isOrderQuotaUnavailable } from '@/lib/order-quota';
import { findCustomerByPhone, saveCustomerByPhone } from '@/lib/customer-records';
import { notifyNewOrder } from '@/lib/push';
import { revalidatePath } from 'next/cache';
import { after } from 'next/server';
import { sendOrderCreatedMessage, sendOrderStatusMessage, sendOwnerNewOrderMessage } from '@/lib/whatsapp';
import { cancelDriverOrder, updateOpenOrderStatus } from '@/lib/driver-workload';
import { pg } from '@/lib/postgres';
import { getStoreOnlinePaymentOptions, STORE_PAYMENT_UNAVAILABLE } from '@/lib/store-payment-credentials';
import { CheckoutLoyaltyUnavailable, hasCompanyLoyalty } from '@/lib/loyalty-access';
import { moveReleasedScheduledOrder, needsScheduleGuard } from '@/lib/scheduled-order-status';
import { findSubmittedOrder, insertSubmittedOrder, orderAttempt } from '@/lib/order-retry';
import { getMe } from '@/lib/session-server';
import { assertCanMoveOrderWithCard } from '@/lib/integrated-card';
import { assertCanMoveOrderWithPix, isPixPaymentApproved } from '@/lib/integrated-pix';
import { isPixCheckoutKey } from '@/lib/pix-checkout-session';
import { CARD_NOT_SUBMITTED } from '@/lib/abandoned-checkout-state';
import { releaseAbandonedCheckouts } from '@/lib/abandoned-checkout';
import { PIX_NOT_SUBMITTED } from '@/lib/pix-reservation-state';
import { formatarHorarioPedido } from '@/lib/horarios';
import { checkPublicOrderHours } from './public-order-hours';
import { calculatePublicDeliveryFee, calculatePublicOrderPricing } from './public-order-pricing';
import { isControleEstoqueAtivo, type PedidoRow } from '@/lib/types/domain';
import { CheckoutStockError, reservePublicOrderStock } from '@/lib/public-checkout-stock';
import { splitCheckoutAddress, validateCheckoutContact } from '@/lib/public-checkout-contact';
import { checkoutCents, checkoutQuoteMatches, type PublicCheckoutQuote } from '@/lib/public-checkout-quote';

interface OrderItem {
    id: number;
    nome: string;
    preco: number;
    quantidade: number;
    tamanho?: string;
    isComposite?: boolean;
    sabores?: number[];
    observacao?: string;
    complementos?: {
        grupoId: number;
        grupoNome: string;
        items: {
            id: number;
            nome: string;
            preco: number;
            fator_proporcao: number;
        }[];
    }[];
}

interface CreatePublicOrderData {
    empresaId: number;
    chaveReenvio?: string;
    clienteTelefone: string;
    clienteNome: string;
    clienteEndereco?: string;
    clienteBairro?: string;
    tipoEntrega: 'delivery' | 'retirada';
    taxaEntrega?: number;
    itens: OrderItem[];
    subtotal: number;
    desconto: number;
    total: number;
    cupomCodigo?: string;
    pontosGanhos: number;
    pontosUsados?: number;
    descontoPontos?: number;
    formaPagamento: 'pix' | 'dinheiro' | 'cartao';
    troco?: number;
    observacoes?: string;
    dataAgendamento?: string | null;
    pagamentoIntegrado?: boolean;
}

export async function checkCustomerByPhone(empresaId: number, telefone: string) {
    try {
        if (!Number.isSafeInteger(Number(empresaId)) || Number(empresaId) <= 0) return null;
        return await findCustomerByPhone(Number(empresaId), telefone);
    } catch (error) {
        console.error('Erro ao verificar cliente:', error);
        return null;
    }
}

async function ensureCliente(empresaId: number, telefone: string, nome: string, endereco?: string, bairro?: string) {
    try {
        const customer = await saveCustomerByPhone(empresaId, telefone, {
            nome, endereco, bairro_entrega: bairro,
        }, true);
        return customer?.id ?? null;
    } catch (error) {
        console.error('Erro ao garantir cliente:', error);
        return null;
    }
}

function recoveredPublicOrder(
    order: { id: number; taxa_entrega?: string | number | null; valor_total?: unknown },
    dataAgendamento?: string | null,
) {
    return {
        success: true as const,
        orderId: order.id,
        total: order.valor_total == null ? null : Number(order.valor_total),
        taxaEntrega: Number(order.taxa_entrega || 0),
        taxaEntregaFallback: false,
        recuperado: true,
        dataAgendamento: dataAgendamento || null,
        message: 'O pedido já estava salvo.',
    };
}

async function verifyCheckoutHours(data: CreatePublicOrderData) {
    try {
        const hours = await checkPublicOrderHours(Number(data.empresaId), data.dataAgendamento);
        if (hours.accepted) return { success: true as const, scheduledFor: hours.scheduledFor };
        return { success: false as const, reason: 'store_schedule_changed' as const, availability: hours.availability };
    } catch (error) {
        console.error('[PublicOrder] Não foi possível verificar os horários da loja:', error);
        return {
            success: false as const,
            reason: 'store_hours_unavailable' as const,
            message: 'Não foi possível confirmar o horário da loja. Tente novamente em instantes.',
        };
    }
}

async function assertPublicCouponEnabled(empresa: { id: number; planos?: string; plano?: string }) {
    const plan = await getActivePublicMenuPlan(empresa);
    if (!plan || !getPlanAccess(plan).features.coupons) {
        throw new CheckoutCouponError('Esta loja não está aceitando cupons no cardápio.');
    }
}

export async function previewPublicCheckoutCoupon(input: {
    empresaId: number;
    codigo: string;
    itens: OrderItem[];
}): Promise<{ ok: true; cupom: CheckoutCouponPreview } | { ok: false; message: string }> {
    try {
        if (!Number.isSafeInteger(input?.empresaId) || input.empresaId <= 0 || !Array.isArray(input.itens) ||
            input.itens.length === 0 || typeof input.codigo !== 'string' ||
            input.codigo.trim().length < 3 || input.codigo.trim().length > 20) {
            return { ok: false, message: 'Confira o código e os itens do carrinho.' };
        }
        const empresa = await pg.findById('empresas', input.empresaId);
        if (!empresa) return { ok: false, message: 'Loja indisponível.' };
        // Somente leitura. O valor dos itens vem do catálogo da própria loja.
        await assertPublicCouponEnabled({ ...empresa, id: input.empresaId });
        const pricing = await calculatePublicOrderPricing({
            empresaId: input.empresaId, telefone: '', itens: input.itens, cupomCodigo: input.codigo, includeLoyalty: false,
        });
        if (!pricing.couponCode || pricing.couponDiscount <= 0) {
            return { ok: false, message: 'Este cupom não gera desconto para os itens do carrinho.' };
        }
        return { ok: true, cupom: {
            codigo: pricing.couponCode, subtotal: pricing.subtotal, desconto: pricing.couponDiscount,
        } };
    } catch (error) {
        if (error instanceof CheckoutCouponError) return { ok: false, message: error.message };
        console.error('[Checkout] Erro ao conferir cupom:', error);
        return { ok: false, message: 'Não foi possível conferir o cupom. Confira os itens e tente novamente.' };
    }
}

export async function createPublicOrder(data: CreatePublicOrderData) {
    let attempt: ReturnType<typeof orderAttempt> = null;
    try {
        if (!data.empresaId || !data.itens?.length) {
            throw new Error('Dados incompletos para criar pedido');
        }

        attempt = orderAttempt(Number(data.empresaId), data.chaveReenvio, {
            canal: 'cardapio_publico',
            nome: data.clienteNome, telefone: data.clienteTelefone, endereco: data.clienteEndereco,
            bairro: data.clienteBairro, tipoEntrega: data.tipoEntrega, itens: data.itens,
            cupom: data.cupomCodigo, pontos: data.pontosUsados, pagamento: data.formaPagamento,
            agendamento: data.dataAgendamento, troco: data.troco, integrado: data.pagamentoIntegrado,
        });
        const previous = await findSubmittedOrder(attempt);
        if (previous) return recoveredPublicOrder(previous, data.dataAgendamento);

        if (data.tipoEntrega !== 'delivery' && data.tipoEntrega !== 'retirada') {
            throw new Error('Escolha entrega ou retirada para continuar.');
        }
        const contact = validateCheckoutContact(
            data.clienteTelefone, data.tipoEntrega, data.clienteBairro, splitCheckoutAddress(data.clienteEndereco),
        );
        if (!contact.ok) return { success: false as const, reason: 'invalid_contact' as const, issue: contact };

        const empresa = await pg.findById('empresas', data.empresaId) as any;
        if (!empresa) {
            throw new Error('Empresa não encontrada');
        }

        if (data.formaPagamento === 'dinheiro' && empresa.aceita_dinheiro === false) {
            throw new Error('Esta loja não aceita pagamento em dinheiro');
        }

        const pagamentoIntegrado = data.formaPagamento !== 'dinheiro' && empresa.pagamento_integrado !== false;
        const pixIntegrado = data.formaPagamento === 'pix' && pagamentoIntegrado;
        if (data.formaPagamento !== 'dinheiro' && typeof data.pagamentoIntegrado === 'boolean' &&
            data.pagamentoIntegrado !== pagamentoIntegrado) {
            throw new Error(data.formaPagamento === 'pix'
                ? 'A loja mudou a forma de receber Pix. Atualize o cardápio e tente novamente.'
                : 'A loja mudou a forma de receber cartão. Atualize o cardápio e tente novamente.');
        }

        if (pagamentoIntegrado) {
            const options = await getStoreOnlinePaymentOptions(Number(data.empresaId));
            const available = pixIntegrado ? options.pix : options.cartao;
            if (!available) {
                return { success: false as const, reason: 'payment_unavailable' as const, message: STORE_PAYMENT_UNAVAILABLE };
            }
        }

        if (data.tipoEntrega === 'delivery' && empresa.aceita_delivery === false) {
            return {
                success: false as const,
                reason: 'delivery_unavailable' as const,
                message: 'A loja não está mais aceitando entregas. Volte e escolha retirada para continuar.',
            };
        }

        // A instalação do SQL é separada. Sem ela, versões novas continuam
        // aceitando pagamentos normalmente, sem criar registros expiráveis incompletos.
        const expiryAvailable = (isControleEstoqueAtivo(empresa) || pagamentoIntegrado)
            && await releaseAbandonedCheckouts(Number(data.empresaId));
        const initialHours = await verifyCheckoutHours(data);
        if (!initialHours.success) return initialHours;

        if (data.cupomCodigo?.trim()) await assertPublicCouponEnabled({ ...empresa, id: Number(data.empresaId) });
        const pricing = await calculatePublicOrderPricing({
            empresaId: Number(data.empresaId),
            telefone: contact.telefone,
            itens: data.itens,
            cupomCodigo: data.cupomCodigo,
            pontosUsados: data.pontosUsados,
        });

        const tipoEntregaEfetivo = data.tipoEntrega;
        const deliveryPricing = await calculatePublicDeliveryFee({
            empresaId: Number(data.empresaId),
            empresa,
            tipoEntrega: tipoEntregaEfetivo,
            endereco: contact.endereco,
            bairro: contact.bairro,
        });
        const taxaCentavos = checkoutCents(deliveryPricing.taxa);
        const subtotalCentavos = checkoutCents(pricing.subtotal);
        const descontoCentavos = checkoutCents(pricing.discount);
        if (taxaCentavos === null || subtotalCentavos === null || descontoCentavos === null) {
            throw new Error('Não foi possível calcular o total do pedido. Tente novamente.');
        }
        const quote: PublicCheckoutQuote = {
            subtotal: subtotalCentavos / 100,
            desconto: descontoCentavos / 100,
            taxaEntrega: taxaCentavos / 100,
            total: Math.max(0, subtotalCentavos - descontoCentavos + taxaCentavos) / 100,
            taxaEntregaFallback: deliveryPricing.fallback,
        };

        // A different quote is read-only. Neither the order nor its payment
        // should exist before the person accepts the actual amount.
        if (!checkoutQuoteMatches(data, quote)) {
            return { success: false as const, reason: 'quote_changed' as const, quote };
        }

        // Pricing, including Maps, can outlast a change of opening status.
        // Verify again close to the write, without repricing an already saved retry.
        const finalHours = await verifyCheckoutHours(data);
        if (!finalHours.success) return finalHours;

        const telefonePontos = contact.telefone;
        const dadosEfetivos = {
            ...data,
            clienteTelefone: contact.telefone,
            itens: pricing.itens,
            cupomCodigo: pricing.couponCode,
            pontosUsados: pricing.pointsUsed,
            descontoPontos: pricing.pointsDiscount,
            pontosGanhos: pricing.pointsEarned,
            subtotal: quote.subtotal,
            desconto: quote.desconto,
            tipoEntrega: tipoEntregaEfetivo,
            taxaEntrega: quote.taxaEntrega,
            clienteEndereco: contact.endereco,
            clienteBairro: contact.bairro,
            total: quote.total,
            dataAgendamento: finalHours.scheduledFor,
        };

        const itensFormatados = dadosEfetivos.itens.map(item => {
            let produtoNome = item.nome || 'Produto';
            const tamanho = item.tamanho || '';

            if (tamanho && !produtoNome.toLowerCase().includes(tamanho.toLowerCase())) {
                produtoNome = `${produtoNome} (${tamanho})`;
            }

            if (item.complementos && item.complementos.length > 0) {
                const complementosStr = item.complementos
                    .map(c => c.items.map(i => i.nome).join(', '))
                    .join(' + ');
                if (complementosStr) {
                    produtoNome += ` (${complementosStr})`;
                }
            }

            return {
                id: item.id,
                isComposite: item.isComposite ?? false,
                sabores_ids: item.saboresIds ?? [],
                complements: item.receitaComplementos ?? [],
                produto: produtoNome,
                nome: produtoNome,
                quantidade: item.quantidade,
                preco: item.preco,
                subtotal: Number(item.preco) * Number(item.quantidade),
                observacao: item.observacao || '',
            };
        });

        const enderecoCompleto = dadosEfetivos.tipoEntrega === 'retirada'
            ? 'Retirada no balcão'
            : [dadosEfetivos.clienteEndereco, dadosEfetivos.clienteBairro].filter(Boolean).join(', ') || '';

        const orderPayload: any = {
            empresa_id: dadosEfetivos.empresaId,
            telefone_cliente: dadosEfetivos.clienteTelefone,
            cliente_nome: dadosEfetivos.clienteNome,
            tipo_entrega: dadosEfetivos.tipoEntrega,
            taxa_entrega: dadosEfetivos.taxaEntrega || 0,
            itens: JSON.stringify(itensFormatados),
            subtotal: dadosEfetivos.subtotal,
            desconto: dadosEfetivos.desconto || 0,
            valor_total: dadosEfetivos.total,
            cupom_codigo: dadosEfetivos.cupomCodigo || '',
            pontos_ganhos: dadosEfetivos.pontosGanhos || 0,
            forma_pagamento: dadosEfetivos.formaPagamento,
            tipo_pagamento: dadosEfetivos.formaPagamento,
            troco_necessario: dadosEfetivos.troco || 0,
            // Quando o pagamento integrado esta DESATIVADO, a loja recebe o pagamento por fora,
            // entao o pedido vai direto para o painel (Kanban) como 'pendente', sem etapa de cobranca online.
            // Quando ATIVADO, mantem o comportamento anterior: dinheiro vai direto, demais aguardam pagamento.
            status: pagamentoIntegrado
                ? 'pagamento_pendente'
                : (dadosEfetivos.dataAgendamento ? 'agendado' : 'pendente'),
            ...(pixIntegrado ? { status_pagamento: PIX_NOT_SUBMITTED } : {}),
            ...(pagamentoIntegrado && expiryAvailable ? {
                status_pagamento: pixIntegrado ? PIX_NOT_SUBMITTED : CARD_NOT_SUBMITTED,
                pontos_checkout_resgatados: pricing.pointsUsed,
            } : {}),
            origem: 'cardapio_publico',
            criado_em: new Date().toISOString(),
            endereco_entrega: enderecoCompleto,
            bairro_entrega: dadosEfetivos.tipoEntrega === 'retirada' ? '' : (dadosEfetivos.clienteBairro || ''),
        };

        const notes = [dadosEfetivos.observacoes];
        if (dadosEfetivos.dataAgendamento) {
            orderPayload.data_agendamento = dadosEfetivos.dataAgendamento;
            notes.push(`📅 Agendado para: ${formatarHorarioPedido(dadosEfetivos.dataAgendamento)}`);
        }
        if (dadosEfetivos.tipoEntrega === 'delivery' && enderecoCompleto && enderecoCompleto !== 'Retirada no balcão') {
            notes.push(`📍 Endereço: ${enderecoCompleto}`);
        }
        if (notes.some(Boolean)) orderPayload.observacoes = notes.filter(Boolean).join('\n');

        const verifyStock = isControleEstoqueAtivo(empresa);
        const { order, created } = await insertSubmittedOrder(orderPayload, attempt,
            verifyStock || pricing.pointsUsed > 0 || pricing.couponId != null ? async (client, saved) => {
                if (verifyStock) {
                    await reservePublicOrderStock({
                        id: saved.id, empresa_id: dadosEfetivos.empresaId, itens: itensFormatados,
                        // O pedido segue a decisão de controle tomada neste checkout.
                        estoque_reservado: {},
                    }, client);
                }
                if (pricing.couponId != null) {
                    // Só o vencedor da inserção idempotente reserva/consome o uso.
                    await client.query(
                        'UPDATE pedidos SET cupom_checkout_id = $3 WHERE id = $1 AND empresa_id = $2',
                        [saved.id, dadosEfetivos.empresaId, pricing.couponId],
                    );
                }
                if (!(pricing.pointsUsed > 0)) return;
                if (!(await hasCompanyLoyalty(Number(data.empresaId), client))) {
                    throw new CheckoutLoyaltyUnavailable();
                }
                const redemption = await client.query(
                    `UPDATE "loyalty_points"
                     SET pontos_acumulados = COALESCE(pontos_acumulados, 0) - $3
                     WHERE empresa_id = $1 AND cliente_telefone = $2
                       AND COALESCE(pontos_acumulados, 0) >= $3
                       AND COALESCE(pontos_acumulados, 0) - COALESCE(pontos_gastos, 0) >= $3
                     RETURNING id`,
                    [Number(data.empresaId), telefonePontos, pricing.pointsUsed],
                );
                if (!redemption.rows.length) throw new Error('Os pontos acabaram de ser utilizados. Atualize o carrinho.');
            } : undefined,
        );
        if (!created) return recoveredPublicOrder(order, finalHours.scheduledFor);

        await ensureCliente(
            dadosEfetivos.empresaId,
            dadosEfetivos.clienteTelefone,
            dadosEfetivos.clienteNome === 'Cliente Cardápio' ? '' : dadosEfetivos.clienteNome,
            dadosEfetivos.clienteEndereco,
            dadosEfetivos.clienteBairro
        );

        const aguardaPagamento = orderPayload.status === 'pagamento_pendente';
        const mensagemCliente = aguardaPagamento
            ? sendOrderStatusMessage(dadosEfetivos.clienteTelefone, order.id, 'pagamento_pendente', dadosEfetivos.empresaId, dadosEfetivos.tipoEntrega)
            : sendOrderCreatedMessage(dadosEfetivos.clienteTelefone, order.id, dadosEfetivos.total, dadosEfetivos.dataAgendamento, itensFormatados, dadosEfetivos.empresaId);
        mensagemCliente.catch(err => console.error('Erro ao enviar mensagem WhatsApp:', err));

        // Pedidos com pagamento integrado ficam visíveis em "Aguardando pagamento".
        // O lojista só é avisado depois que a confirmação do pagamento chegar.
        if (!aguardaPagamento) {
            const avisarDono = () => notifyOwnerNewOrder(dadosEfetivos, order.id, itensFormatados, enderecoCompleto)
                .catch(err => console.error('Erro ao notificar dono sobre novo pedido:', err));
            // Protege o envio agendado do encerramento da função serverless,
            // sem esperar a Evolution no checkout do cliente.
            if (orderPayload.status === 'agendado') after(avisarDono);
            else void avisarDono();

            if (orderPayload.status !== 'agendado') notifyNewOrder(Number(dadosEfetivos.empresaId), {
                id: order.id,
                clienteNome: dadosEfetivos.clienteNome,
                total: dadosEfetivos.total,
            });
        }

        revalidatePath('/dashboard/expedition');

        return {
            success: true as const,
            orderId: order.id,
            total: quote.total,
            taxaEntrega: quote.taxaEntrega,
            taxaEntregaFallback: deliveryPricing.fallback,
            recuperado: false,
            dataAgendamento: finalHours.scheduledFor,
            message: 'Pedido criado com sucesso!',
        };
    } catch (error: any) {
        if (error instanceof CheckoutCouponError || isCouponReservationUnavailable(error)) {
            const previous = await findSubmittedOrder(attempt);
            if (previous) return recoveredPublicOrder(previous, data.dataAgendamento);
            const message = error instanceof CheckoutCouponError ? error.message : 'O cupom acabou de ficar indisponível para este pedido.';
            return { success: false as const, reason: 'coupon_unavailable' as const, message };
        }
        if (error instanceof CheckoutLoyaltyUnavailable) {
            const previous = await findSubmittedOrder(attempt);
            if (previous) return recoveredPublicOrder(previous, data.dataAgendamento);
            return { success: false as const, reason: 'loyalty_unavailable' as const, message: error.message };
        }
        if (error instanceof CheckoutStockError) {
            return { success: false as const, reason: error.reason, message: error.message };
        }
        if (isOrderQuotaUnavailable(error)) {
            return { success: false as const, reason: 'store_quota_unavailable' as const,
                message: 'Esta loja não está aceitando novos pedidos agora.' };
        }
        console.error('Erro ao criar pedido público:', error);
        throw new Error(error.message || 'Erro ao criar pedido');
    }
}

/**
 * Notifica o dono da loja sobre um novo pedido do cardapio online.
 * - Opt-in: so envia se empresa.notificar_pedido_whatsapp = true
 * - Destino: telefone_loja da empresa
 * - Remetente: numero central da ZapFlash (zapflow_ativacao)
 */
async function notifyOwnerNewOrder(
    data: Pick<CreatePublicOrderData, 'empresaId' | 'clienteNome' | 'clienteTelefone' | 'tipoEntrega' | 'total' | 'formaPagamento' | 'observacoes' | 'dataAgendamento'>,
    orderId: number,
    itensFormatados: any[],
    enderecoCompleto: string,
) {
    try {
        const empresa = await pg.findById('empresas', data.empresaId) as any;
        if (!empresa) return;

        const ativado = empresa.notificar_pedido_whatsapp === true;
        const ownerPhone = (empresa.telefone_loja || '').toString().trim();
        if (!ativado || !ownerPhone) return;

        const pagamentoLabel: Record<string, string> = {
            pix: 'PIX',
            dinheiro: 'Dinheiro',
            cartao: 'Cartão',
        };

        await sendOwnerNewOrderMessage({
            ownerPhone,
            orderId,
            total: data.total,
            clienteNome: data.clienteNome,
            clienteTelefone: data.clienteTelefone,
            isDelivery: data.tipoEntrega === 'delivery',
            endereco: enderecoCompleto,
            itens: itensFormatados,
            pagamento: pagamentoLabel[data.formaPagamento] || data.formaPagamento,
            observacoes: data.observacoes,
            agendadoPara: data.dataAgendamento,
            pagamentoConfirmado: false,
        });
    } catch (err) {
        console.error('[notifyOwnerNewOrder] Falha:', err);
    }
}

async function readCheckoutPaymentState(orderId: number, checkoutKey: string, method: 'pix' | 'cartao') {
    if (!Number.isSafeInteger(orderId) || orderId <= 0 || !isPixCheckoutKey(checkoutKey)) return null;
    const result = await pg.query<{ status: string; status_pagamento: string | null }>(
        `SELECT status, status_pagamento
           FROM pedidos
          WHERE id = $1 AND origem = 'cardapio_publico' AND chave_reenvio = $2
            AND COALESCE(NULLIF(forma_pagamento, ''), tipo_pagamento) = $3`,
        [orderId, checkoutKey, method],
    );
    const order = result.rows[0];
    return order ? { status: order.status, approved: isPixPaymentApproved(order) } : null;
}

export async function hasPixPaymentConfirmation(orderId: number, checkoutKey: string): Promise<boolean> {
    return (await readCheckoutPaymentState(orderId, checkoutKey, 'pix'))?.approved ?? false;
}

export async function getCheckoutCardOrderState(orderId: number, checkoutKey: string) {
    return readCheckoutPaymentState(orderId, checkoutKey, 'cartao');
}

export async function updateOrderStatusPublic(orderId: number, status: string) {
    const user = await getMe();
    if (!user?.empresaId || user.role === 'cozinheiro') {
        throw new Error('Nao autorizado');
    }
    if (status !== 'pendente' && status !== 'cancelado') throw new Error('Status não permitido nesta ação');
    try {
        const order = await pg.findById<PedidoRow>('pedidos', orderId);
        if (!order || Number(order.empresa_id) !== Number(user.empresaId)) {
            throw new Error('Pedido nao encontrado');
        }
        assertCanMoveOrderWithPix(order, status);
        if (!needsScheduleGuard(order, status)) assertCanMoveOrderWithCard(order, status);
        if (status === 'cancelado') await cancelDriverOrder(orderId, user.empresaId);
        else if (needsScheduleGuard(order, status)) await moveReleasedScheduledOrder(order, status);
        else await updateOpenOrderStatus(order, status);
        revalidatePath('/dashboard/expedition');
        return { success: true };
    } catch (error) {
        console.error('Erro ao atualizar status:', error);
        throw error;
    }
}

export async function confirmPayment(orderId: number) {
    return updateOrderStatusPublic(orderId, 'pendente');
}

export async function cancelUnpaidOrder(orderId: number) {
    return updateOrderStatusPublic(orderId, 'cancelado');
}
