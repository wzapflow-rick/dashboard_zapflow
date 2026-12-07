'use server';

import { lockWorkDrivers, refreshDriverWorkload, withDriverWorkTransaction } from '@/lib/driver-workload';
import { SCHEDULE_ALLOWS_OPERATION } from '@/lib/scheduled-order-status';
import { getOrderFulfillment } from '@/lib/order-fulfillment';
import { moveOrderFulfillment } from '@/lib/order-fulfillment-server';
import { sendOrderStatusMessage } from '@/lib/whatsapp';
import type { PedidoRow } from '@/lib/types/domain';
import { revalidatePath } from 'next/cache';
import { cookies } from 'next/headers';
import { encrypt, decrypt } from '@/lib/session';
import { pg } from '@/lib/postgres';
import { checkRateLimit, clearRateLimitAttempts, getClientIp } from '@/lib/rate-limit';

const DRIVER_LOGIN_ACTION = 'driver_login';
const CREDENCIAIS_INVALIDAS = 'Email ou senha inválidos';

export async function driverLogin(email: string, password: string) {
    try {
        const emailKey = `driver:${String(email || '').trim().toLowerCase()}`;
        const ip = await getClientIp();
        const ipKey = `driver-ip:${ip}`;

        const [porEmail, porIp] = await Promise.all([
            checkRateLimit(emailKey, DRIVER_LOGIN_ACTION, { maxAttempts: 5 }),
            ip !== 'unknown'
                ? checkRateLimit(ipKey, DRIVER_LOGIN_ACTION, { maxAttempts: 20, blockDurationMs: 60 * 60 * 1000 })
                : Promise.resolve({ allowed: true, remaining: 0 }),
        ]);
        if (!porEmail.allowed || !porIp.allowed) {
            return { success: false, error: 'Muitas tentativas. Tente novamente mais tarde.' };
        }

        const data = await pg.query(
            `SELECT * FROM entregadores WHERE email = $1 AND ativo = true LIMIT 1`,
            [email]
        );
        const driver = data.rows?.[0] as any;

        if (!driver) {
            return { success: false, error: CREDENCIAIS_INVALIDAS };
        }

        const cleanPassword = password.replace(/\D/g, '');
        const cleanPhone = (driver.telefone || '').replace(/\D/g, '');

        if (!cleanPhone || cleanPassword !== cleanPhone) {
            return { success: false, error: CREDENCIAIS_INVALIDAS };
        }

        await clearRateLimitAttempts(emailKey, DRIVER_LOGIN_ACTION);

        const session = await encrypt({
            driverId: driver.id,
            driverName: driver.nome,
            driverEmail: driver.email,
            type: 'driver'
        });

        const isProduction = process.env.NODE_ENV === 'production';
        (await cookies()).set('driver_session', session, {
            httpOnly: true,
            secure: isProduction,
            sameSite: 'strict',
            path: '/',
            maxAge: 60 * 60 * 8,
        });

        await withDriverWorkTransaction(async client => {
            const drivers = await lockWorkDrivers(client, driver.empresa_id, [driver.id]);
            await refreshDriverWorkload(client, driver.empresa_id, drivers.map(d => d.id), true);
        });

        return {
            success: true,
            driver: {
                id: driver.id,
                nome: driver.nome,
                email: driver.email,
                veiculo: driver.veiculo
            }
        };
    } catch (error) {
        console.error('Erro no login do entregador:', error);
        return { success: false, error: 'Erro interno' };
    }
}

export async function getDriverSession() {
    try {
        const cookie = (await cookies()).get('driver_session');
        if (!cookie?.value) return null;

        const session = await decrypt(cookie.value);
        if (!session || session.type !== 'driver') return null;

        return {
            driverId: session.driverId,
            driverName: session.driverName,
            driverEmail: session.driverEmail
        };
    } catch (error) {
        return null;
    }
}

export async function driverLogout() {
    const session = await getDriverSession();

    (await cookies()).delete('driver_session');

    if (session?.driverId) {
        await pg.update('entregadores', session.driverId, {
            status: 'offline'
        }).catch(() => {});
    }

    return { success: true };
}

export async function getDriverOrders(driverId: number) {
    try {
        const session = await getDriverSession();
        if (!session?.driverId || session.driverId !== driverId) {
            throw new Error('Acesso negado: Sessão inválida');
        }

        const data = await pg.query(
            `SELECT pedidos.* FROM pedidos WHERE entregador_id = $1
             AND status IN ('preparando', 'pronto', 'entrega', 'saiu_entrega')
             AND ${SCHEDULE_ALLOWS_OPERATION}
             AND EXISTS (SELECT 1 FROM entregadores d
               WHERE d.id = $1 AND d.empresa_id = pedidos.empresa_id)
             ORDER BY id DESC`,
            [driverId]
        );

        return (data.rows || []).filter(order => getOrderFulfillment(order) === 'delivery').map((order: any) => ({
            id: order.id,
            cliente_nome: order.cliente_nome,
            telefone_cliente: order.telefone_cliente,
            endereco_entrega: order.endereco_entrega,
            bairro_entrega: order.bairro_entrega,
            valor_total: order.valor_total,
            taxa_entrega: order.taxa_entrega,
            status: order.status,
            tipo_entrega: order.tipo_entrega,
            criado_em: order.criado_em,
            itens: order.itens,
            observacoes: order.observacoes
        }));
    } catch (error) {
        console.error('Erro ao buscar pedidos do entregador:', error);
        return [];
    }
}

export async function updateOrderStatusByDriver(orderId: number, newStatus: string) {
    try {
        const session = await getDriverSession();
        if (!session?.driverId) {
            throw new Error('Não autorizado');
        }

        if (newStatus !== 'entrega' && newStatus !== 'finalizado') throw new Error('Status não permitido.');

        const order = await pg.findById<PedidoRow>('pedidos', orderId);

        if (!order || Number(order.entregador_id) !== Number(session.driverId) ||
            getOrderFulfillment(order) !== 'delivery') {
            throw new Error('Acesso negado: Pedido não pertence a este entregador');
        }

        const saved = await moveOrderFulfillment(order, newStatus, Number(session.driverId));

        if (newStatus === 'entrega' && saved.telefone_cliente) {
            sendOrderStatusMessage(saved.telefone_cliente, saved.id, newStatus, Number(saved.empresa_id), 'delivery')
                .catch(err => console.error('Falha ao enviar WhatsApp:', err));
        }

        if (newStatus === 'finalizado') {
            revalidatePath('/dashboard/expedition');
            revalidatePath('/dashboard/insumos');
            revalidatePath('/dashboard/customers');
        }

        return { success: true };
    } catch (error: any) {
        console.error('Erro ao atualizar pedido:', error);
        return { success: false, error: error.message || 'Erro ao atualizar' };
    }
}
