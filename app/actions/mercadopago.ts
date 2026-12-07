'use server';

import { isCouponReservationUnavailable } from '@/lib/checkout-coupon';
import { holdReservationsForPixReplacement, releaseVerifiedPixReservation } from '@/lib/pix-reservation';
import { pixAttemptCannotApprove, PIX_RESERVATION_RENEWING } from '@/lib/pix-reservation-state';
import {
    checkoutPixAttemptTag, linkRecoveredPix, markPixSubmission, matchesOrderPix, matchesUnlinkedPix, pixSubmissionPending,
    type PixProviderRecord,
} from '@/lib/pix-attempt-recovery';
import { pg } from '@/lib/postgres';
import { CheckoutStockError, requirePublicCheckoutStock } from '@/lib/public-checkout-stock';
import type { PedidoRow } from '@/lib/types/domain';
import { getPlatformMpAccessToken } from '@/lib/mercadopago-token';
import { getExpeditionPixStatus, isIntegratedPix, PIX_AWAITING_PROVIDER } from '@/lib/integrated-pix';
import { classifyCheckoutPix, canReplaceCheckoutPix, type PixCheckoutStatus } from '@/lib/pix-checkout-state';
import { isPixCheckoutKey } from '@/lib/pix-checkout-session';
import { confirmPublicOrderPayment } from '@/lib/order-payment-confirmation';
import { requireRole } from '@/lib/session-server';

const EXPEDITION_PIX_CHECK_COOLDOWN_MS = 20_000;
const EXPEDITION_PIX_CHECK_MAX_KEYS = 2048;
const expeditionPixChecks = new Map<string, number>();

function claimExpeditionPixCheck(key: string) {
    const now = Date.now();
    for (const [id, retryAt] of expeditionPixChecks) {
        if (retryAt <= now) expeditionPixChecks.delete(id);
    }
    if (expeditionPixChecks.has(key) || expeditionPixChecks.size >= EXPEDITION_PIX_CHECK_MAX_KEYS) return false;
    expeditionPixChecks.set(key, now + EXPEDITION_PIX_CHECK_COOLDOWN_MS);
    return true;
}

const MP_ACCESS_TOKEN_FALLBACK = getPlatformMpAccessToken();
const MP_PUBLIC_KEY_FALLBACK = process.env.MP_PUBLIC_KEY || '';

interface PedidoData {
    id: number;
    valor_total: number;
    cliente_nome: string;
    telefone_cliente: string;
    itens: PedidoRow['itens'];
    estoque_reservado?: PedidoRow['estoque_reservado'];
    cupom_checkout_id?: PedidoRow['cupom_checkout_id'];
    empresa_id: number;
    payment_id?: string | null;
    status?: string | null;
    status_pagamento?: string | null;
    origem?: string | null;
    forma_pagamento?: string | null;
    tipo_pagamento?: string | null;
    chave_reenvio?: string | null;
}

interface MPPaymentResponse extends PixProviderRecord {
    status_detail: string;
    external_reference?: string;
    currency_id?: string;
    date_of_expiration?: string;
    payment_method_id?: string;
    transaction_details?: {
        total_paid_amount: number;
    };
    point_of_interaction?: {
        transaction_data?: {
            qr_code?: string;
            qr_code_base64?: string;
            ticket_url?: string;
        };
    };
}

/**
 * Busca as credenciais do Mercado Pago para uma empresa específica.
 * Se não encontrar, retorna as credenciais de fallback do ZapFlash.
 */
async function getCompanyMPCredentials(empresaId: number) {
    try {
        const config = await pg.findOne('pagamentos_config', {
            where: { empresa_id: empresaId }
        }) as any;

        if (config) {
            if (!config.mp_access_token) {
                throw new Error(`Credenciais do Mercado Pago incompletas para empresa #${empresaId}`);
            }

            console.log(`[MercadoPago] Usando credenciais próprias da empresa #${empresaId}`);
            return {
                accessToken: config.mp_access_token,
                publicKey: config.mp_public_key || MP_PUBLIC_KEY_FALLBACK
            };
        }
    } catch (error) {
        console.error(`[MercadoPago] Erro ao buscar config para empresa #${empresaId}:`, error);
        throw new Error('Não foi possível confirmar as credenciais do Mercado Pago da empresa.');
    }

    console.log(`[MercadoPago] Usando credenciais de fallback para empresa #${empresaId}`);
    return {
        accessToken: MP_ACCESS_TOKEN_FALLBACK,
        publicKey: MP_PUBLIC_KEY_FALLBACK
    };
}

/**
 * Verifica, em tempo real, se a conta do Mercado Pago do lojista logado
 * consegue gerar cobrancas PIX (QR Code).
 *
 * Faz isso criando um pagamento PIX de teste de valor minimo e cancelando-o
 * em seguida. Se o MP retornar o erro 13253 / "Collector user without key
 * enabled for QR render", significa que a conta nao tem uma chave PIX
 * habilitada e o PIX nao funcionara no cardapio.
 */
export async function checkPixAvailability(): Promise<{ available: boolean; reason?: string }> {
    const { getMe } = await import('./auth');
    const me = await getMe();

    if (!me || !me.empresaId) {
        return { available: false, reason: 'Nao autorizado' };
    }

    let accessToken: string;
    try {
        ({ accessToken } = await getCompanyMPCredentials(me.empresaId));
    } catch (error) {
        console.error('[MercadoPago] Nao foi possivel confirmar credenciais para verificacao PIX:', error);
        return {
            available: false,
            reason: 'Não foi possível confirmar a conexão com o Mercado Pago. Tente novamente.'
        };
    }

    if (!accessToken) {
        return { available: false, reason: 'Conta do Mercado Pago nao conectada' };
    }

    try {
        const mpResponse = await fetch('https://api.mercadopago.com/v1/payments', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${accessToken}`,
                'X-Idempotency-Key': `pix-check-${me.empresaId}-${Date.now()}`
            },
            body: JSON.stringify({
                transaction_amount: 1,
                description: 'Verificacao de chave PIX (ZapFlash)',
                payment_method_id: 'pix',
                payer: { email: 'verificacao-pix@zapflow.com.br' }
            })
        });

        const data = await mpResponse.json();

        if (mpResponse.ok) {
            // Cancela imediatamente o pagamento de teste para nao deixar pendencia.
            if (data?.id) {
                try {
                    await fetch(`https://api.mercadopago.com/v1/payments/${data.id}`, {
                        method: 'PUT',
                        headers: {
                            'Content-Type': 'application/json',
                            'Authorization': `Bearer ${accessToken}`
                        },
                        body: JSON.stringify({ status: 'cancelled' })
                    });
                } catch (cancelErr) {
                    console.error('[MercadoPago] Falha ao cancelar pagamento de teste PIX:', cancelErr);
                }
            }
            return { available: true };
        }

        const rawMessage = `${data.message || ''} ${data.error || ''}`.toLowerCase();
        const causes = Array.isArray(data.cause) ? data.cause : [];
        const isPixKeyError =
            causes.some((c: any) => Number(c?.code) === 13253) ||
            rawMessage.includes('key enabled for qr') ||
            rawMessage.includes('financial identity');

        if (isPixKeyError) {
            return {
                available: false,
                reason: 'A conta do Mercado Pago nao tem uma chave PIX habilitada para gerar QR Code.'
            };
        }

        console.error('[MercadoPago] checkPixAvailability erro inesperado:', JSON.stringify(data));
        return {
            available: false,
            reason: data.message || 'Nao foi possivel verificar o PIX agora. Tente novamente.'
        };
    } catch (error: any) {
        console.error('[MercadoPago] checkPixAvailability falhou:', error);
        return { available: false, reason: 'Erro de conexao ao verificar o PIX.' };
    }
}

export async function getMPPublicKey(empresaId?: number): Promise<string> {
    if (empresaId) {
        const creds = await getCompanyMPCredentials(empresaId);
        return creds.publicKey;
    }
    return MP_PUBLIC_KEY_FALLBACK;
}

export async function getOrderPaymentId(orderId: number): Promise<string | null> {
    try {
        const order = await pg.findById('pedidos', orderId) as any;
        return order?.payment_id ? String(order.payment_id) : null;
    } catch (error) {
        console.error('[MercadoPago] Erro ao buscar payment_id do pedido:', error);
        return null;
    }
}

export interface CreatePaymentInput {
    pedidoId: number;
    paymentMethodId: string;
    token?: string;
    issuerId?: string;
    installationTerms?: number;
    payerDocNumber?: string;
    deviceId?: string;
    checkoutKey?: string;
    replacePixId?: string;
}

export interface CreatePaymentResult {
    success: boolean;
    paymentId?: number;
    status?: string;
    statusDetail?: string;
    qrCode?: string;
    qrCodeBase64?: string;
    ticketUrl?: string;
    error?: string;
    pix?: PixCheckoutStatus;
}

function ownsCheckoutPix(order: PedidoData, key: unknown): boolean {
    return order.origem === 'cardapio_publico' &&
        (order.forma_pagamento || order.tipo_pagamento) === 'pix' && isIntegratedPix(order) &&
        isPixCheckoutKey(key) && order.chave_reenvio === key;
}

async function fetchOrderPayment(paymentId: string, accessToken: string): Promise<MPPaymentResponse> {
    const response = await fetch(`https://api.mercadopago.com/v1/payments/${encodeURIComponent(paymentId)}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
        cache: 'no-store',
        signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error('Não foi possível verificar o pagamento anterior.');
    return await response.json() as MPPaymentResponse;
}

async function findSubmittedPix(order: PedidoData, accessToken: string): Promise<
    { kind: 'missing' | 'uncertain' } | { kind: 'found'; payment: MPPaymentResponse }
> {
    const url = new URL('https://api.mercadopago.com/v1/payments/search');
    url.search = new URLSearchParams({
        external_reference: String(order.id), sort: 'date_created', criteria: 'desc',
        range: 'date_created', begin_date: 'NOW-30DAYS', end_date: 'NOW', limit: '30',
    }).toString();
    const response = await fetch(url.toString(), {
        method: 'GET', headers: { Authorization: `Bearer ${accessToken}` },
        cache: 'no-store', signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return { kind: 'uncertain' };
    type Results = { results?: MPPaymentResponse[]; paging?: { total?: number } };
    const body = await response.json() as Results | Results[] | null;
    const search = Array.isArray(body) && body.length === 1 ? body[0] : body;
    if (!search || Array.isArray(search) || !Array.isArray(search.results) ||
        search.paging?.total !== search.results.length) return { kind: 'uncertain' };
    const marked = search.results.filter(row => row?.metadata?.zapflash_pix_attempt === checkoutPixAttemptTag(order));
    if (marked.length === 0) return { kind: 'missing' };
    if (marked.length !== 1 || !matchesUnlinkedPix(order, marked[0])) return { kind: 'uncertain' };
    // A listagem não precisa trazer o QR. Consulte o ID exato e valide de novo.
    const payment = await fetchOrderPayment(String(marked[0].id), accessToken);
    return matchesUnlinkedPix(order, payment) && payment.id === marked[0].id
        ? { kind: 'found', payment } : { kind: 'uncertain' };
}

function checkoutPixReceipt(payment: MPPaymentResponse, pix: PixCheckoutStatus): CreatePaymentResult {
    const qr = pix.state === 'waiting' ? payment.point_of_interaction?.transaction_data : undefined;
    return {
        success: true, pix, paymentId: payment.id, status: payment.status, statusDetail: payment.status_detail,
        qrCode: qr?.qr_code, qrCodeBase64: qr?.qr_code_base64,
    };
}

interface PixSnapshot {
    pix: PixCheckoutStatus;
    qr?: { code: string; base64?: string };
}

async function readExistingCheckoutPix(order: PedidoData, includeQr = false): Promise<PixSnapshot> {
    try {
        if (order.status === 'cancelado') return { pix: { state: 'order_cancelled' } };
        if (order.status_pagamento === 'aprovado') return { pix: { state: 'approved' } };
        if (!order.payment_id && !pixSubmissionPending(order)) return { pix: { state: 'not_started' } };

        const { accessToken } = await getCompanyMPCredentials(order.empresa_id);
        let payment: MPPaymentResponse;
        if (pixSubmissionPending(order)) {
            const recovery = await findSubmittedPix(order, accessToken);
            if (recovery.kind !== 'found') {
                return { pix: { state: 'verifying', ...(recovery.kind === 'missing' && {
                    retrySameAttempt: true, attemptId: order.payment_id ?? undefined,
                }) } };
            }
            payment = recovery.payment;
            if (!await linkRecoveredPix(order, payment)) {
                const current = await pg.findById<PedidoData>('pedidos', order.id);
                if (current?.status === 'cancelado') return { pix: { state: 'order_cancelled' } };
                if (current?.payment_id !== String(payment.id)) return { pix: { state: 'verifying' } };
            }
        } else {
            payment = await fetchOrderPayment(order.payment_id!, accessToken);
            if (!matchesOrderPix(order, payment, order.payment_id!)) return { pix: { state: 'verifying' } };
        }
        const pix = classifyCheckoutPix(payment);
        if (pix.state === 'approved') {
            await confirmPublicOrderPayment(order.id, String(payment.id));
        } else if (canReplaceCheckoutPix(pix)) {
            await releaseVerifiedPixReservation(order, String(payment.id));
        }
        // Never apply a result from a charge that has just been superseded.
        const current = await pg.findById<PedidoData>('pedidos', order.id);
        if (current?.status === 'cancelado') return { pix: { state: 'order_cancelled' } };
        if (current?.status_pagamento === 'aprovado' && current.payment_id === String(payment.id)) {
            return { pix: { state: 'approved' } };
        }
        if (!current || current.payment_id !== String(payment.id) || pix.state === 'approved' ||
            (pixAttemptCannotApprove(current.status_pagamento) && !canReplaceCheckoutPix(pix))) {
            return { pix: { state: 'verifying' } };
        }
        const qr = includeQr && pix.state === 'waiting' ? payment.point_of_interaction?.transaction_data : undefined;
        if (qr?.qr_code) return { pix, qr: { code: qr.qr_code, base64: qr.qr_code_base64 } };
        return { pix };
    } catch {
        return { pix: { state: 'verifying' } };
    }
}

export async function getCheckoutPixStatus(orderId: number, checkoutKey: string): Promise<PixCheckoutStatus & { qr?: PixSnapshot['qr'] }> {
    try {
        if (!Number.isSafeInteger(orderId) || orderId <= 0 || !isPixCheckoutKey(checkoutKey)) return { state: 'verifying' };
        const order = await pg.findById<PedidoData>('pedidos', orderId);
        if (!order || !ownsCheckoutPix(order, checkoutKey)) return { state: 'verifying' };
        const snapshot = await readExistingCheckoutPix(order, true);
        return { ...snapshot.pix, ...(snapshot.qr && { qr: snapshot.qr }) };
    } catch {
        return { state: 'verifying' };
    }
}

type ExpeditionPixCheckResult = {
    state: 'unavailable' | 'cooldown' | 'not_started' | 'waiting' | 'awaiting_expiry'
        | 'verifying' | 'approved' | 'closed' | 'order_cancelled';
};

// The operator gets a status, never the checkout secret, QR or provider ID.
// Both checkout and Expedition reconcile the same charge using GET only.
export async function checkExpeditionPix(orderId: number): Promise<ExpeditionPixCheckResult> {
    try {
        const { empresaId } = await requireRole(['admin', 'gerente', 'atendente', 'cozinheiro']);
        if (!empresaId || !Number.isSafeInteger(orderId) || orderId <= 0) return { state: 'unavailable' };
        const readOrder = async () => {
            const { rows: [order] } = await pg.query<PedidoData>(
                `SELECT id, empresa_id, valor_total, status, status_pagamento, origem, forma_pagamento,
                        tipo_pagamento, payment_id, chave_reenvio
                   FROM pedidos
                  WHERE id = $1 AND empresa_id = $2 AND origem = 'cardapio_publico'
                    AND COALESCE(NULLIF(forma_pagamento, ''), tipo_pagamento) = 'pix'`,
                [orderId, empresaId],
            );
            return order;
        };
        const order = await readOrder();
        if (!order || !isIntegratedPix(order)) return { state: 'unavailable' };
        if (order.status === 'cancelado') return { state: 'order_cancelled' };

        const initial = getExpeditionPixStatus(order);
        if (initial === 'confirmado') return { state: 'approved' };
        if (initial === 'encerrado') return { state: 'closed' };
        if (initial === 'nao_iniciado') return { state: 'not_started' };
        if (!order.payment_id && !pixSubmissionPending(order)) return { state: 'verifying' };
        if (!claimExpeditionPixCheck(`${empresaId}:${orderId}`)) return { state: 'cooldown' };

        const { pix } = await readExistingCheckoutPix(order);
        const current = await readOrder();
        if (!current || !isIntegratedPix(current)) return { state: 'unavailable' };
        if (current.status === 'cancelado') return { state: 'order_cancelled' };
        // Honor only the current saved attempt, never a definitive response
        // for the previous charge if the customer is already replacing it.
        const savedStatus = getExpeditionPixStatus(current);
        if (savedStatus === 'confirmado') return { state: 'approved' };
        if (savedStatus === 'encerrado') return { state: 'closed' };
        if (savedStatus === 'aguardando' && current.payment_id === pix.attemptId
            && (pix.state === 'waiting' || pix.state === 'awaiting_expiry')) {
            return { state: pix.state };
        }
        return { state: 'verifying' };
    } catch {
        return { state: 'unavailable' };
    }
}

async function recoverCheckoutReceipt(orderId: number, checkoutKey: string): Promise<CreatePaymentResult> {
    const { qr, ...pix } = await getCheckoutPixStatus(orderId, checkoutKey);
    return { success: true, pix, ...(qr && { qrCode: qr.code, qrCodeBase64: qr.base64 }) };
}

type ResumedPixCheckout =
    | { state: 'missing' }
    | { state: 'unavailable' }
    | ({ state: 'restored'; orderId: number; total: number | null; scheduledFor: string | null } & PixSnapshot);

// Reconcile and display a checkout already submitted in this tab. Never
// call createPublicOrder or POST a payment as part of a page reload.
export async function resumeCheckoutPix(empresaId: number, checkoutKey: string): Promise<ResumedPixCheckout> {
    if (!Number.isSafeInteger(empresaId) || empresaId <= 0 || !isPixCheckoutKey(checkoutKey)) {
        return { state: 'missing' };
    }
    try {
        const { rows: [order] } = await pg.query<PedidoData & { scheduled_for: string | null }>(
            `SELECT id, empresa_id, chave_reenvio, valor_total, status, status_pagamento,
                    origem, forma_pagamento, tipo_pagamento, payment_id, estoque_reservado,
                    to_char(data_agendamento, 'YYYY-MM-DD"T"HH24:MI:SS') AS scheduled_for
             FROM pedidos WHERE empresa_id = $1 AND chave_reenvio = $2 AND origem = 'cardapio_publico'
             LIMIT 1`,
            [empresaId, checkoutKey],
        );
        if (!order || !ownsCheckoutPix(order, checkoutKey)) return { state: 'missing' };
        const total = Number(order.valor_total);
        return {
            state: 'restored', orderId: order.id, total: Number.isFinite(total) ? total : null,
            scheduledFor: order.scheduled_for,
            ...await readExistingCheckoutPix(order, true),
        };
    } catch {
        return { state: 'unavailable' };
    }
}

export async function createPayment(input: CreatePaymentInput): Promise<CreatePaymentResult> {
    try {
        const { pedidoId, paymentMethodId, token, issuerId, installationTerms, payerDocNumber, deviceId } = input;

        const pedido = await pg.findById('pedidos', pedidoId) as PedidoData;

        if (!pedido) {
            return { success: false, error: paymentMethodId === 'pix'
                ? 'Não foi possível confirmar esta tentativa de checkout.' : 'Pedido não encontrado' };
        }

        const isPix = paymentMethodId === 'pix';
        if ((isPix && !ownsCheckoutPix(pedido, input.checkoutKey)) ||
            (!isPix && pedido.origem === 'cardapio_publico' && (pedido.forma_pagamento || pedido.tipo_pagamento) === 'pix')) {
            return { success: false, error: 'Não foi possível confirmar esta tentativa de checkout.' };
        }
        if (isPix && pedido.status === 'cancelado') return { success: true, pix: { state: 'order_cancelled' } };
        if (isPix && pedido.status_pagamento === 'aprovado') return { success: true, pix: { state: 'approved' }, status: 'approved' };

        // Busca credenciais dinâmicas da empresa
        const { accessToken } = await getCompanyMPCredentials(pedido.empresa_id);

        let previousPixState: PixCheckoutStatus | undefined = isPix ? { state: 'not_started' } : undefined;

        // Se uma tentativa anterior chegou ao Mercado Pago, consulte-a antes
        // de criar outra cobrança para o mesmo pedido.
        if (pedido.payment_id) {
            let existingPayment: MPPaymentResponse;
            try {
                existingPayment = await fetchOrderPayment(pedido.payment_id, accessToken);
            } catch (error) {
                console.error('[MercadoPago] Falha ao consultar pagamento existente:', error);
                return {
                    success: false,
                    error: 'Não foi possível confirmar a tentativa de pagamento anterior. Aguarde alguns instantes antes de tentar novamente.'
                };
            }

            if (isPix) {
                if (!matchesOrderPix(pedido, existingPayment, pedido.payment_id)) {
                    return { success: false, pix: { state: 'verifying' }, error: 'Não foi possível confirmar o Pix anterior.' };
                }
                const pix = classifyCheckoutPix(existingPayment);
                previousPixState = pix;
                if (canReplaceCheckoutPix(pix)) {
                    await releaseVerifiedPixReservation(pedido, String(existingPayment.id));
                }
                if (!canReplaceCheckoutPix(pix) || input.replacePixId !== pedido.payment_id) {
                    if (pix.state === 'approved') {
                        await confirmPublicOrderPayment(pedidoId, pix.attemptId);
                        return recoverCheckoutReceipt(pedidoId, input.checkoutKey!);
                    }
                    const current = await pg.findById<PedidoData>('pedidos', pedidoId);
                    if (current?.status === 'cancelado') return { success: true, pix: { state: 'order_cancelled' } };
                    if (current?.payment_id !== pedido.payment_id) {
                        return { success: true, pix: { state: 'verifying' } };
                    }
                    if (current.status_pagamento === 'aprovado') return { success: true, pix: { state: 'approved' } };
                    if (pixAttemptCannotApprove(current.status_pagamento) && !canReplaceCheckoutPix(pix)) {
                        return { success: true, pix: { state: 'verifying' } };
                    }
                    return checkoutPixReceipt(existingPayment, pix);
                }
            } else if (existingPayment.status === 'rejected' || existingPayment.status === 'cancelled') {
                // Tentativa encerrada sem aprovação: permite uma nova cobrança.
            } else if (['approved', 'pending', 'in_process', 'authorized', 'in_mediation'].includes(existingPayment.status)) {
                if (existingPayment.payment_method_id && existingPayment.payment_method_id !== paymentMethodId) {
                    return {
                        success: false,
                        error: 'Já existe um pagamento aguardando confirmação nesta forma de pagamento. Aguarde a resposta antes de escolher outra.'
                    };
                }

                if (existingPayment.status === 'approved') {
                    await confirmPublicOrderPayment(pedidoId);
                }

                return {
                    success: true,
                    paymentId: existingPayment.id,
                    status: existingPayment.status,
                    statusDetail: existingPayment.status_detail,
                    qrCode: existingPayment.point_of_interaction?.transaction_data?.qr_code,
                    qrCodeBase64: existingPayment.point_of_interaction?.transaction_data?.qr_code_base64,
                    ticketUrl: existingPayment.point_of_interaction?.transaction_data?.ticket_url,
                };
            } else {
                return {
                    success: false,
                    error: 'O Mercado Pago já registrou uma tentativa para este pedido. Confira o status antes de tentar outro pagamento.'
                };
            }
        }

        if (isPix && input.replacePixId && !pedido.payment_id) {
            return { success: false, pix: { state: 'verifying' }, error: 'Verifique o Pix anterior antes de gerar outro.' };
        }

        const amount = Number(pedido.valor_total);

        if (!amount || amount <= 0 || isNaN(amount)) {
            return { success: false, error: 'Valor do pedido inválido' };
        }

        const validAmount = Math.round(amount * 100) / 100;

        const nomePartes = (pedido.cliente_nome || 'Cliente Desconhecido').trim().split(' ');
        const firstName = nomePartes[0] || 'Cliente';
        const lastName = nomePartes.slice(1).join(' ') || 'Cardapio';

        const baseUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://cardapio.wzapflow.com.br';
        const notificationUrl = `${baseUrl}/api/webhooks/mercadopago`;
        console.log(`[MercadoPago] Notification URL configurada: ${notificationUrl}`);

        const paymentPayload: Record<string, unknown> = {
            transaction_amount: validAmount,
            description: `Pedido #${pedidoId} - ${pedido.cliente_nome || 'Cliente'}`,
            external_reference: String(pedidoId),
            notification_url: notificationUrl,
            payer: {
                email: pedido.telefone_cliente
                    ? `${pedido.telefone_cliente.replace(/\D/g, '')}@cliente.zapflow.com`
                    : 'cliente@zapflow.com',
                first_name: firstName,
                last_name: lastName,
            },
        };

        const telefoneDigits = (pedido.telefone_cliente || '').replace(/\D/g, '');
        const telefoneLimpo = telefoneDigits.length > 11 && telefoneDigits.startsWith('55') ? telefoneDigits.slice(2) : telefoneDigits;
        paymentPayload.statement_descriptor = 'ZAPFLOW';
        paymentPayload.additional_info = {
            payer: {
                first_name: firstName,
                last_name: lastName,
                ...(telefoneLimpo.length >= 10 && {
                    phone: { area_code: telefoneLimpo.slice(0, 2), number: telefoneLimpo.slice(2) },
                }),
            },
        };

        if (paymentMethodId === 'pix') {
            paymentPayload.metadata = { zapflash_pix_attempt: checkoutPixAttemptTag(pedido) };
            paymentPayload.notification_url = `${notificationUrl}?zf_order=${pedidoId}`;
            paymentPayload.payment_method_id = 'pix';
            paymentPayload.installments = 1;
        } else if (token) {
            paymentPayload.payment_method_id = paymentMethodId === 'credit_card' ? 'master' : paymentMethodId;
            paymentPayload.token = token;
            paymentPayload.installments = installationTerms || 1;
            if (issuerId) {
                paymentPayload.issuer_id = issuerId;
            }
            const doc = (payerDocNumber || '').replace(/\D/g, '');
            if (doc.length === 11) {
                (paymentPayload.payer as Record<string, unknown>).identification = { type: 'CPF', number: doc };
            }
        } else {
            paymentPayload.payment_method_id = paymentMethodId;
            paymentPayload.installments = 1;
        }

        // Mantenha a mesma chave ao repetir a tentativa enquanto o ID ainda não foi salvo.
        // Assim, se o MP criar a cobrança e a gravação no banco falhar, repetir a
        // chamada recupera o pagamento original em vez de criar outra cobrança.
        // Um pagamento anterior encerrado diferencia a próxima tentativa.
        const previousPaymentId = pedido.payment_id || 'initial';
        const idempotencyKey = `zapflow-${pedidoId}-${paymentMethodId}-${previousPaymentId}`;

        const reservedReplacement = isPix && Boolean(pedido.payment_id) &&
            (pedido.estoque_reservado != null || pedido.cupom_checkout_id != null);
        if (pedido.origem === 'cardapio_publico') {
            try {
                if (reservedReplacement) {
                    if (!await holdReservationsForPixReplacement(pedido, pedido.payment_id!)) {
                        return recoverCheckoutReceipt(pedidoId, input.checkoutKey!);
                    }
                } else {
                    await requirePublicCheckoutStock(pedido);
                }
            } catch (error) {
                if (isCouponReservationUnavailable(error)) {
                    return {
                        success: false, pix: previousPixState,
                        error: 'O cupom não está mais disponível para renovar este Pix. Fale com a loja antes de pagar.',
                    };
                }
                if (!(error instanceof CheckoutStockError)) throw error;
                return { success: false, error: error.message, pix: previousPixState };
            }
        }

        if (isPix && !reservedReplacement && !await markPixSubmission(pedido)) {
            return recoverCheckoutReceipt(pedidoId, input.checkoutKey!);
        }

        const mpResponse = await fetch('https://api.mercadopago.com/v1/payments', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${accessToken}`,
                'X-Idempotency-Key': idempotencyKey,
                ...(deviceId && { 'X-meli-session-id': deviceId }),
            },
            body: JSON.stringify(paymentPayload),
            ...(isPix && { signal: AbortSignal.timeout(12_000) }),
        });

        if (!mpResponse.ok) {
            const errorData = await mpResponse.json();
            console.error('[MercadoPago] Erro ao criar payment:', JSON.stringify({
                status: mpResponse.status,
                error: errorData,
                amount: amount,
                empresaId: pedido.empresa_id
            }, null, 2));

            // Mensagem amigavel quando a conta do recebedor (lojista) nao tem
            // chave PIX habilitada para gerar o QR Code. O Mercado Pago retorna
            // o codigo 13253 / "Collector user without key enabled for QR render".
            const rawMessage = `${errorData.message || ''} ${errorData.error || ''}`.toLowerCase();
            const causes = Array.isArray(errorData.cause) ? errorData.cause : [];
            const isPixKeyError =
                causes.some((c: any) => Number(c?.code) === 13253) ||
                rawMessage.includes('key enabled for qr') ||
                rawMessage.includes('financial identity');

            if (isPixKeyError || (isPix && mpResponse.status === 400)) {
                return {
                    success: false,
                    error: 'Pix indisponível no momento. Tente mais tarde ou fale com a loja.'
                };
            }

            return {
                success: false,
                error: errorData.message || errorData.error || 'Erro ao processar pagamento'
            };
        }

        const mpPayment = await mpResponse.json() as MPPaymentResponse;

        if (isPix) {
            if (!matchesOrderPix(pedido, mpPayment)) {
                return { success: false, pix: { state: 'verifying' }, error: 'Não foi possível confirmar o Pix gerado.' };
            }

            const { rows } = await pg.query(
                `UPDATE pedidos SET payment_id = $2, status_pagamento = $3
                  WHERE id = $1 AND payment_id::text IS NOT DISTINCT FROM $4::text
                    AND status IS DISTINCT FROM 'cancelado' AND status_pagamento IS DISTINCT FROM 'aprovado'
                    AND ($5::boolean IS FALSE OR status_pagamento = $6)
                  RETURNING id`,
                [pedidoId, String(mpPayment.id), PIX_AWAITING_PROVIDER, pedido.payment_id ?? null,
                    reservedReplacement, PIX_RESERVATION_RENEWING],
            );
            if (!rows.length) {
                return recoverCheckoutReceipt(pedidoId, input.checkoutKey!);
            }
            const pix = classifyCheckoutPix(mpPayment);
            if (pix.state === 'approved') {
                await confirmPublicOrderPayment(pedidoId, pix.attemptId);
                return recoverCheckoutReceipt(pedidoId, input.checkoutKey!);
            }
            if (canReplaceCheckoutPix(pix)) await releaseVerifiedPixReservation(pedido, String(mpPayment.id));
            return checkoutPixReceipt(mpPayment, pix);
        }

        await pg.query(
            `UPDATE pedidos SET payment_id = $2,
                status_pagamento = CASE
                    WHEN $3 OR status_pagamento = 'aprovado' THEN status_pagamento
                    ELSE 'pendente'
                END
              WHERE id = $1`,
            [pedidoId, String(mpPayment.id), mpPayment.status === 'approved' || paymentMethodId === 'pix'],
        );
        if (mpPayment.status === 'approved') {
            await confirmPublicOrderPayment(pedidoId);
        }

        return {
            success: true,
            paymentId: mpPayment.id,
            status: mpPayment.status,
            statusDetail: mpPayment.status_detail,
            qrCode: mpPayment.point_of_interaction?.transaction_data?.qr_code,
            qrCodeBase64: mpPayment.point_of_interaction?.transaction_data?.qr_code_base64,
            ticketUrl: mpPayment.point_of_interaction?.transaction_data?.ticket_url,
        };
    } catch (error: any) {
        console.error('[MercadoPago] Erro:', error);
        return { success: false, error: error.message || 'Erro interno' };
    }
}

export async function getPaymentStatus(paymentId: number): Promise<{
    success: boolean;
    status?: string;
    statusDetail?: string;
    error?: string;
}> {
    try {
        // Para o status, precisamos saber de qual empresa é o pagamento para usar o token correto
        // Buscamos o pedido pelo payment_id
        const order = await pg.findOne('pedidos', {
            where: { payment_id: String(paymentId) }
        }) as any;

        let accessToken = MP_ACCESS_TOKEN_FALLBACK;
        if (order?.empresa_id) {
            const creds = await getCompanyMPCredentials(order.empresa_id);
            accessToken = creds.accessToken;
        }

        const mpResponse = await fetch(`https://api.mercadopago.com/v1/payments/${paymentId}`, {
            headers: {
                'Authorization': `Bearer ${accessToken}`,
            },
        });

        if (!mpResponse.ok) {
            return { success: false, error: 'Erro ao buscar pagamento' };
        }

        const payment = await mpResponse.json() as MPPaymentResponse;
        if (payment.status === 'approved' && order?.id && payment.payment_method_id !== 'pix') {
            await confirmPublicOrderPayment(Number(order.id), String(payment.id));
        }

        return {
            success: true,
            status: payment.status,
            statusDetail: payment.status_detail,
        };
    } catch (error: any) {
        return { success: false, error: error.message };
    }
}

/**
 * Gera a URL de autorização do Mercado Pago para o lojista
 */
export async function getMPAuthorizationUrl() {
    const { getMe } = await import('./auth');
    const { cookies } = await import('next/headers');
    const me = await getMe();
    
    if (!me || !me.empresaId) {
        throw new Error('Não autorizado');
    }

    const clientId = process.env.MP_CLIENT_ID;
    if (!clientId) {
        throw new Error('MP_CLIENT_ID não configurado no servidor');
    }

    // Em produção, a Vercel fornece a URL base
    const baseUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://cardapio.wzapflow.com.br';
    const redirectUri = encodeURIComponent(`${baseUrl}/api/auth/mercadopago/callback`);
    
    // O 'state' pode ser usado para passar o empresaId e validar no retorno
    const state = me.empresaId;

    // Cookie dedicado ao fluxo OAuth: guarda o empresaId de forma INDEPENDENTE do
    // cookie de sessao principal. Motivo: no retorno do Mercado Pago (site externo),
    // o cookie de sessao pode nao ser enviado (cookies antigos ficaram SameSite=Strict),
    // deixando o callback sem saber a empresa e jogando o lojista para o /login.
    // Este cookie e SameSite=Lax (enviado no retorno via GET de nivel superior) e
    // de curta duracao (10 min), usado so para concluir a conexao.
    const isProduction = process.env.NODE_ENV === 'production';
    (await cookies()).set('mp_oauth_empresa', String(me.empresaId), {
        httpOnly: true,
        secure: isProduction,
        sameSite: 'lax',
        path: '/',
        maxAge: 600,
    });

    return `https://auth.mercadopago.com/authorization?client_id=${clientId}&response_type=code&platform_id=mp&state=${state}&redirect_uri=${redirectUri}`;
}

/**
 * Verifica se a empresa atual tem o Mercado Pago conectado
 */
export async function getMPConnectionStatus(): Promise<{ connected: boolean; userId: string | null; publicKey: string | null }> {
    const { getMe } = await import('./auth');
    const me = await getMe();
    
    if (!me || !me.empresaId) return { connected: false, userId: null, publicKey: null };

    try {
        const config = await pg.findOne('pagamentos_config', {
            where: { empresa_id: me.empresaId },
        }) as any;

        return { 
            connected: !!config,
            userId: config?.mp_user_id ? String(config.mp_user_id) : null,
            publicKey: config?.mp_public_key ? String(config.mp_public_key) : null
        };
    } catch (error) {
        return { connected: false, userId: null, publicKey: null };
    }
}

/**
 * Remove a conexão do Mercado Pago da empresa
 */
export async function disconnectMP() {
    const { getMe } = await import('./auth');
    const me = await getMe();
    
    if (!me || !me.empresaId) throw new Error('Não autorizado');

    try {
        const config = await pg.findOne('pagamentos_config', {
            where: { empresa_id: me.empresaId },
        }) as any;

        if (config) {
            await pg.delete('pagamentos_config', config.id);
        }

        return { success: true };
    } catch (error) {
        throw new Error('Erro ao desconectar Mercado Pago');
    }
}
