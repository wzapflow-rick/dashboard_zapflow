'use server';

import { SCHEDULE_ALLOWS_OPERATION } from '@/lib/scheduled-order-status';
import { DRIVER_WORK_STATUSES, lockDriverOrder, lockWorkDrivers, refreshDriverWorkload, withDriverWorkTransaction } from '@/lib/driver-workload';
import { getOrderFulfillment, isOrderOnRoute } from '@/lib/order-fulfillment';
import { EARLY_SCHEDULE_MESSAGE } from '@/lib/scheduled-order-messages';
import { revalidatePath } from 'next/cache';
import { getMe } from '@/lib/session-server';
import { sendWhatsAppMessageWithInstance } from '@/lib/whatsapp';
import { pg } from '@/lib/postgres';
import {
  ENTREGADORES_TABLE,
  PEDIDOS_TABLE,
  HISTORICO_ENTREGAS_TABLE,
} from '@/lib/tables';

export interface Driver {
    id?: number;
    nome: string;
    telefone: string;
    email?: string;
    veiculo: string;
    placa?: string;
    foto_url?: string;
    status: 'disponivel' | 'ocupado' | 'offline';
    comissao_por_entrega: number;
    entregas_hoje: number;
    entregas_total: number;
    avaliacao: number;
    ativo: boolean;
    empresa_id?: number;
}

export async function getDrivers() {
    try {
        const user = await getMe();
        if (!user?.empresaId || user.role === 'cozinheiro') throw new Error('Não autorizado');

        const data = await pg.list(ENTREGADORES_TABLE, {
            where: { empresa_id: user.empresaId },
            sort: '-id',
            limit: 1000,
        });
        return (data.list || []) as unknown as Driver[];
    } catch (error) {
        console.error('Erro ao buscar entregadores:', error);
        return [];
    }
}

export async function getAvailableDrivers() {
    try {
        const user = await getMe();
        if (!user?.empresaId || user.role === 'cozinheiro') throw new Error('Não autorizado');

        const data = await pg.list(ENTREGADORES_TABLE, {
            where: { empresa_id: user.empresaId },
            sort: '-id',
            limit: 1000,
        });
        const allDrivers = data.list || [];

        const available = allDrivers.filter((d: any) =>
            d.status !== 'offline' && d.status !== 'Offline' &&
            (d.ativo === true || d.ativo === 1 || d.ativo === 'true')
        );

        return available as unknown as Driver[];
    } catch (error) {
        return [];
    }
}

export async function createDriver(data: Omit<Driver, 'id' | 'empresa_id'>) {
    try {
        const user = await getMe();
        if (!user?.empresaId || user.role === 'cozinheiro') throw new Error('Não autorizado');

        const payload = {
            ...data,
            empresa_id: user.empresaId,
            status: data.status || 'offline',
            comissao_por_entrega: data.comissao_por_entrega || 0,
            entregas_hoje: 0,
            avaliacao: 5.0,
            ativo: true,
        };

        const result = await pg.create(ENTREGADORES_TABLE, payload);

        revalidatePath('/dashboard/settings');
        return result;
    } catch (error) {
        throw new Error('Erro ao criar entregador');
    }
}

export async function updateDriver(id: number, data: Partial<Driver>) {
    try {
        const user = await getMe();
        if (!user?.empresaId || user.role === 'cozinheiro') throw new Error('Não autorizado');

        const { id: _, empresa_id, ...updateData } = data as any;

        const result = await withDriverWorkTransaction(async client => {
            const { rowCount } = await client.query(
                `SELECT id FROM "${ENTREGADORES_TABLE}" WHERE id = $1 AND empresa_id = $2 FOR UPDATE`,
                [id, user.empresaId],
            );
            if (!rowCount) throw new Error('Entregador não encontrado');
            // Somente colunas do formulário de cadastro, sem aceitar identificadores enviados.
            const fields = ['nome', 'telefone', 'email', 'veiculo', 'placa', 'foto_url', 'status',
                'comissao_por_entrega', 'entregas_hoje', 'entregas_total', 'avaliacao', 'ativo']
                .filter(field => Object.hasOwn(updateData, field));
            if (!fields.length) throw new Error('Não há dados para atualizar');
            const set = fields.map((field, index) => `"${field}" = $${index + 3}`).join(', ');
            const { rows } = await client.query(
                `UPDATE "${ENTREGADORES_TABLE}" SET ${set} WHERE id = $1 AND empresa_id = $2 RETURNING *`,
                [id, user.empresaId, ...fields.map(field => updateData[field])],
            );
            return rows[0];
        });

        revalidatePath('/dashboard/settings');
        return result;
    } catch (error) {
        console.error('Erro ao atualizar entregador:', error);
        throw new Error('Erro ao atualizar entregador');
    }
}

export async function deleteDriver(id: number) {
    try {
        const user = await getMe();
        if (!user?.empresaId || user.role === 'cozinheiro') throw new Error('Não autorizado');
        const { rows } = await pg.query(
            `DELETE FROM "${ENTREGADORES_TABLE}" WHERE id = $1 AND empresa_id = $2 RETURNING id`, [id, user.empresaId],
        );
        if (!rows.length) throw new Error('Entregador não encontrado');

        revalidatePath('/dashboard/settings');
        return { success: true };
    } catch (error) {
        console.error('Erro ao deletar entregador:', error);
        throw new Error('Erro ao deletar entregador');
    }
}

export async function updateDriverStatus(id: number, status: Driver['status']) {
    try {
        await updateDriver(id, { status });
        revalidatePath('/dashboard/expedition');
        return { success: true };
    } catch (error) {
        console.error('Erro ao atualizar status:', error);
        throw new Error('Erro ao atualizar status');
    }
}

export async function assignDriverToOrder(orderId: number, driverId: number | null) {
    try {
        const user = await getMe();
        if (!user?.empresaId || user.role === 'cozinheiro') throw new Error('Não autorizado');

        const changed = await withDriverWorkTransaction(async client => {
            const order = await lockDriverOrder(client, orderId, user.empresaId);
            if (getOrderFulfillment(order) !== 'delivery') throw new Error('Pedido de entrega não encontrado');

            const drivers = await lockWorkDrivers(client, user.empresaId, [order.entregador_id, driverId]);
            if (driverId !== null && !drivers.some(d => d.id === driverId && d.ativo && d.status?.toLowerCase() !== 'offline')) {
                throw new Error('Entregador indisponível');
            }
            const { rows } = await client.query(
                `UPDATE pedidos SET entregador_id = $1 WHERE id = $2 AND empresa_id = $3
                 AND status IN ${DRIVER_WORK_STATUSES} AND ${SCHEDULE_ALLOWS_OPERATION}
                 RETURNING id`,
                [driverId, orderId, user.empresaId],
            );
            if (!rows.length) throw new Error(EARLY_SCHEDULE_MESSAGE);
            await refreshDriverWorkload(client, user.empresaId, drivers.map(d => d.id));
            return (order.entregador_id == null ? null : Number(order.entregador_id)) !== driverId;
        });

        if (driverId && changed) {
            sendDriverNotification(driverId, orderId).catch(err =>
                console.error('Erro ao notificar entregador:', err)
            );
        }

        revalidatePath('/dashboard/expedition');
        return { success: true };
    } catch (error) {
        console.error('Erro ao atribuir entregador:', error);
        throw new Error('Erro ao atribuir entregador');
    }
}

export async function getDriverDeliveryHistory(driverId: number, limit = 50) {
    try {
        const user = await getMe();
        if (!user?.empresaId || user.role === 'cozinheiro') throw new Error('Não autorizado');
        const data = await pg.list(HISTORICO_ENTREGAS_TABLE, {
            where: { entregador_id: driverId, empresa_id: user.empresaId },
            sort: '-entregue_em',
            limit,
        });
        return data.list || [];
    } catch (error) {
        console.error('Erro ao buscar histórico:', error);
        return [];
    }
}

export async function getAllDeliveries(limit = 200) {
    try {
        const user = await getMe();
        if (!user?.empresaId || user.role === 'cozinheiro') throw new Error('Não autorizado');

        console.log('[getAllDeliveries] Buscando pedidos com entregador...');

        const ordersData = await pg.list(PEDIDOS_TABLE, {
            where: { empresa_id: user.empresaId },
            sort: '-id',
            limit,
        });
        const allOrders = ordersData.list || [];

        console.log(`[getAllDeliveries] Total de pedidos: ${allOrders.length}`);

        const orders = allOrders.filter((o: any) => o.entregador_id && o.entregador_id > 0);

        console.log(`[getAllDeliveries] Pedidos com entregador: ${orders.length}`);

        const driversData = await pg.list(ENTREGADORES_TABLE, {
            where: { empresa_id: user.empresaId },
            limit: 1000,
        });
        const driversList: any[] = driversData.list || [];
        const driversMap = new Map<number, any>(driversList.map((d: any) => [d.id, d]));

        return orders.map((o: any) => {
            const driver = driversMap.get(o.entregador_id);
            const comissaoConfig = Number(driver?.comissao_por_entrega) || 0;
            const taxaEntrega = Number(o.taxa_entrega) || 0;
            const comissao = comissaoConfig > 0 ? comissaoConfig : (taxaEntrega > 0 ? taxaEntrega * 0.5 : 0);

            return {
                id: o.id,
                pedido_id: o.id,
                entregador_id: o.entregador_id,
                entregador_nome: driver?.nome || 'Não atribuído',
                entregador_veiculo: driver?.veiculo || '-',
                endereco: o.endereco_entrega || '',
                bairro: o.bairro_entrega || '',
                valor_pedido: o.valor_total || 0,
                taxa_entrega: taxaEntrega,
                comissao: comissao,
                status: o.status,
                atribuida_em: o.criado_em,
                entregue_em: o.updated_at || o.criado_em,
            };
        });
    } catch (error) {
        console.error('[getAllDeliveries] Erro:', error);
        return [];
    }
}

async function sendDriverNotification(driverId: number, orderId: number) {
    try {
        const user = await getMe();
        if (!user?.empresaId) return;
        const driver = await pg.findById(ENTREGADORES_TABLE, driverId) as any;

        if (!driver?.telefone) {
            console.log('[Driver Notification] Entregador sem telefone');
            return;
        }

        const order = await pg.findById(PEDIDOS_TABLE, orderId) as any;

        if (!order || Number(order.entregador_id) !== driverId ||
            Number(order.empresa_id) !== Number(user.empresaId) ||
            Number(driver.empresa_id) !== Number(user.empresaId)) return;

        const instruction = isOrderOnRoute(order.status)
            ? 'Este pedido já está em rota. Confira os dados no painel.'
            : order.status === 'pronto'
                ? 'O pedido está pronto. Retire na loja antes de iniciar a entrega.'
                : 'Aguarde o preparo. Inicie a entrega somente após retirar o pedido na loja.';
        const mensagem = `*Nova entrega atribuída!*

Pedido #${orderId}
Cliente: ${order?.cliente_nome || 'Cliente'}
Endereço: ${order?.endereco_entrega || order?.bairro_entrega || 'Não informado'}
Total: R$ ${Number(order?.valor_total || 0).toFixed(2)}

${instruction}`;

        const result = await sendWhatsAppMessageWithInstance(driver.telefone, mensagem, user.empresaId);
        if (result.success) {
            console.log(`[Driver Notification] Notificacao enviada para ${driver.nome}`);
        } else {
            console.error(`[Driver Notification] Falha ao enviar para ${driver.nome}: ${result.error}`);
        }
    } catch (error) {
        console.error('[Driver Notification] Erro:', error);
    }
}

export async function getDriverStats(driverId: number) {
    try {
        const user = await getMe();
        if (!user?.empresaId || user.role === 'cozinheiro') throw new Error('Não autorizado');

        // Query para filtro complexo
        const orders = await pg.raw(`
            SELECT * FROM pedidos 
            WHERE empresa_id = $1 AND entregador_id = $2 AND status IN ('entrega', 'saiu_entrega')
            LIMIT 1000
        `, [user.empresaId, driverId]);

        const totalEntregas = orders.length;
        const valorTotal = orders.reduce((sum: number, o: any) => sum + Number(o.valor_total || 0), 0);
        const taxaEntregaTotal = orders.reduce((sum: number, o: any) => sum + Number(o.taxa_entrega || 0), 0);

        return { totalEntregas, valorTotal, taxaEntregaTotal, comissaoTotal: 0 };
    } catch (error) {
        console.error('Erro ao buscar estatísticas:', error);
        return { totalEntregas: 0, valorTotal: 0, taxaEntregaTotal: 0, comissaoTotal: 0 };
    }
}

export async function resetDailyDeliveries() {
    try {
        const user = await getMe();
        if (!user?.empresaId || user.role === 'cozinheiro') throw new Error('Não autorizado');

        const data = await pg.list(ENTREGADORES_TABLE, {
            where: { empresa_id: user.empresaId },
            limit: 1000,
        });
        const drivers = data.list || [];

        for (const driver of drivers) {
            await updateDriver((driver as any).id, { entregas_hoje: 0 });
        }

        return { success: true, reseted: drivers.length };
    } catch (error) {
        console.error('Erro ao resetar entregas diárias:', error);
        throw new Error('Erro ao resetar entregas diárias');
    }
}
