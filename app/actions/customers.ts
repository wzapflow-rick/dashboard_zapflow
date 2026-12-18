'use server';

import { revalidatePath } from 'next/cache';
import { getMe, requireRole } from '@/lib/session-server';
import { CustomerUpsertSchema } from '@/lib/validations';
import { logAction } from '@/lib/audit';
import { pg } from '@/lib/postgres';
import { CLIENTES_TABLE, PEDIDOS_TABLE, LOYALTY_POINTS_TABLE } from '@/lib/tables';
import type { ClienteRow, Id, LoyaltyPointsRow, PedidoRow } from '@/lib/types/domain';
import { customerPhoneIdentity } from '@/lib/customer-phone';
import { customerPhoneCondition, customerPhoneParams, findCustomerByPhone, readSavedBotMode, saveCustomerByPhone } from '@/lib/customer-records';
import { ORDER_DAY_IN_BRASILIA } from '@/lib/order-date-sql';
import { getErrorMessage } from '@/lib/errors';

export interface CustomerWithStats {
    id: number;
    nome: string;
    telefone: string;
    bairro_entrega: string;
    endereco_completo: string;
    qtd_pedidos: number;
    valor_total_gasto: number;
    pontos_fidelidade: number;
    empresa_id: Id;
    criado_em: string | null;
    /** Data (Brasília) do pedido concluído mais recente, não a data do cadastro. */
    ultima_compra: string | null;
    /** Preferência por ficha. Ausente se o banco não expõe a coluna. */
    modo_robo?: boolean | null;
}

const customerUpsertAttempts = new Map<string, { count: number; lastAttempt: number }>();
const MAX_CUSTOMER_ATTEMPTS = 10;
const CUSTOMER_WINDOW_MS = 60 * 1000;

// Busca mínima para preencher o pedido manual, restrita à loja da sessão.
export async function findCustomerForManualOrder(telefone: string): Promise<{ nome: string | null } | null> {
    const user = await requireRole(['admin', 'gerente', 'atendente', 'cozinheiro']);
    const customer = await findCustomerByPhone(user.empresaId, telefone);
    return customer ? { nome: customer.nome } : null;
}

export async function getCustomers() {
    try {
        const user = await getMe();
        if (!user?.empresaId) throw new Error('Não autorizado');

        const [clientsData, ordersData, pointsData, recentPurchases] = await Promise.all([
            pg.list<ClienteRow>(CLIENTES_TABLE, {
                where: { empresa_id: user.empresaId },
                sort: '-id',
                limit: 1000,
            }),
            pg.list<PedidoRow>(PEDIDOS_TABLE, {
                where: { empresa_id: user.empresaId },
                limit: 1000,
            }),
            pg.list<LoyaltyPointsRow>(LOYALTY_POINTS_TABLE, {
                where: { empresa_id: user.empresaId },
                limit: 1000,
            }),
            // Separado do limite de 1.000 pedidos da listagem operacional.
            // Uma atualização posterior do pedido não muda a data da compra.
            pg.raw<{ telefone_cliente: string | null; cliente_id: string | null; dia: string | null }>(`
                SELECT telefone_cliente, cliente_id, to_char(${ORDER_DAY_IN_BRASILIA}, 'YYYY-MM-DD') AS dia
                  FROM (
                    SELECT p.telefone_cliente,
                           CASE WHEN NULLIF(BTRIM(p.telefone_cliente), '') IS NULL THEN to_jsonb(p)->>'cliente_id' END AS cliente_id,
                           MAX(p.criado_em) AS criado_em
                      FROM "${PEDIDOS_TABLE}" p
                     WHERE p.empresa_id = $1 AND p.status = 'finalizado' AND p.criado_em IS NOT NULL
                     GROUP BY 1, 2
                  ) compras
            `, [user.empresaId]),
        ]);

        const clients = clientsData.list || [];
        const allOrders = ordersData.list || [];
        const pointsList = pointsData.list || [];

        const ordersByPhone = new Map<string, PedidoRow[]>();
        allOrders.forEach((order) => {
            const key = customerPhoneIdentity(order.telefone_cliente)?.key;
            if (!key) return;
            const orders = ordersByPhone.get(key) ?? [];
            orders.push(order);
            ordersByPhone.set(key, orders);
        });

        const latestPurchaseByPhone = new Map<string, string>();
        const latestPurchaseById = new Map<string, string>();
        for (const purchase of recentPurchases) {
            if (!purchase.dia) continue;
            const phone = customerPhoneIdentity(purchase.telefone_cliente)?.key;
            // Pedidos de integrações podem referenciar a ficha sem gravar o telefone.
            const key = phone || purchase.cliente_id;
            const purchases = phone ? latestPurchaseByPhone : latestPurchaseById;
            if (key && purchase.dia > (purchases.get(key) ?? '')) purchases.set(key, purchase.dia);
        }

        const pointsByPhone: Record<string, number> = {};
        pointsList.forEach((p) => {
            const pontos = Number(p.pontos_acumulados || 0) - Number(p.pontos_gastos || 0);
            pointsByPhone[String(p.cliente_telefone || '')] = pontos;
        });

        return clients.map((client): CustomerWithStats => {
            const phone = String(client.telefone || '');
            const key = customerPhoneIdentity(phone)?.key;
            const history = (key && ordersByPhone.get(key)) || [];
            const totalSpent = history.reduce((sum, o) => sum + Number(o.valor_total || 0), 0);
            const pontos = pointsByPhone[phone] || 0;
            const latestByPhone = key ? latestPurchaseByPhone.get(key) : undefined;
            const latestById = latestPurchaseById.get(String(client.id));
            const latest = (latestByPhone ?? '') > (latestById ?? '') ? latestByPhone : latestById;

            return {
                id: client.id,
                nome: client.nome || 'Sem Nome',
                telefone: phone || 'N/A',
                bairro_entrega: client.bairro_entrega || '',
                endereco_completo: client.endereco_completo || client.endereco || '',
                qtd_pedidos: history.length,
                valor_total_gasto: totalSpent,
                pontos_fidelidade: pontos,
                empresa_id: client.empresa_id,
                criado_em: client.criado_em ? new Date(client.criado_em).toISOString() : null,
                ultima_compra: latest ?? null,
                ...(client.modo_robo !== undefined ? { modo_robo: readSavedBotMode(client.modo_robo) } : {}),
            };
        });
    } catch (error) {
        console.error('API Error:', error);
        throw new Error('Failed to fetch customers with stats');
    }
}

export async function getCustomerHistory(phone: string) {
    try {
        const user = await getMe();
        if (!user?.empresaId) throw new Error('Não autorizado');

        const identity = customerPhoneIdentity(phone);
        if (!identity) return [];
        return await pg.raw<PedidoRow & { data_pedido: string | null }>(
            `SELECT *, to_char(${ORDER_DAY_IN_BRASILIA}, 'YYYY-MM-DD') AS data_pedido
                 FROM "${PEDIDOS_TABLE}" WHERE empresa_id = $1
               AND ${customerPhoneCondition('telefone_cliente')}
               ORDER BY id DESC LIMIT 100`,
            customerPhoneParams(user.empresaId, identity),
        );
    } catch (error) {
        console.error('API Error:', error);
        throw new Error('Failed to fetch customer history');
    }
}

export async function upsertCustomer(customerData: unknown) {
    try {
        const user = await getMe();
        if (!user?.empresaId) throw new Error('Não autorizado');

        const validated = CustomerUpsertSchema.safeParse(customerData);
        if (!validated.success) {
            const errorMsg = validated.error.issues.map((issue) => issue.message).join(', ');
            return { success: false as const, message: errorMsg };
        }

        const { telefone, nome, bairro_entrega, endereco_completo } = validated.data;

        const identity = customerPhoneIdentity(telefone);
        if (!identity) return { success: false as const, message: 'Informe um telefone válido com DDD.' };
        const now = Date.now();
        const attemptKey = `${user.empresaId}:${identity.key}`;
        const attempt = customerUpsertAttempts.get(attemptKey);

        if (attempt && attempt.count >= MAX_CUSTOMER_ATTEMPTS) {
            const timeSinceLast = now - attempt.lastAttempt;
            if (timeSinceLast < CUSTOMER_WINDOW_MS) {
                throw new Error('Muitas tentativas. Aguarde um momento.');
            } else {
                customerUpsertAttempts.delete(attemptKey);
            }
        }

        const saved = await saveCustomerByPhone(user.empresaId, telefone, {
            nome, bairro_entrega, endereco: endereco_completo,
        }, true);
        if (!saved) return { success: false as const, message: 'Informe um telefone válido com DDD.' };
        await logAction(saved.created ? 'CREATE_CUSTOMER' : 'UPDATE_CUSTOMER',
            `Ficha ${saved.id} ${saved.created ? 'criada' : 'atualizada'}`);

        const currentAttempt = customerUpsertAttempts.get(attemptKey) || { count: 0, lastAttempt: now };
        currentAttempt.count += 1;
        currentAttempt.lastAttempt = now;
        customerUpsertAttempts.set(attemptKey, currentAttempt);

        revalidatePath('/dashboard/customers');
        revalidatePath('/dashboard/expedition');

        return { success: true as const };
    } catch (error) {
        console.error('API Error (upsertCustomer):', error);
        throw new Error(getErrorMessage(error, 'Falha ao processar registro do cliente'));
    }
}
