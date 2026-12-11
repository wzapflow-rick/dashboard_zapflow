'use server';

import { getIFoodConnection } from '@/lib/ifood-connection';
import { syncConfiguredIFoodOrders } from '@/lib/ifood-sync-runner';
import { pg } from '@/lib/postgres';
import { EMPRESAS_TABLE, PEDIDOS_TABLE } from '@/lib/tables';
import { requireAdmin } from '@/lib/session-server';
import { 
  getIFoodAccessToken,
  normalizeIFoodMerchantId,
  IFoodPollingError,
  confirmIFoodOrder,
  startPreparationIFood,
  readyToPickupIFood,
  dispatchIFoodOrder
} from '@/lib/ifood';

/**
 * Salvar credenciais iFood da empresa
 */
export async function saveIFoodCredentials(data: {
  clientId: string;
  clientSecret: string;
  merchantId: string;
}): Promise<{ success: boolean; error?: string }> {
  try {
    const user = await requireAdmin();

    const merchantId = normalizeIFoodMerchantId(data.merchantId);
    if (!merchantId) {
      return { success: false, error: 'Informe um único ID válido da loja do iFood.' };
    }

    // Validar credenciais testando autenticacao
    const tokenResult = await getIFoodAccessToken({
      clientId: data.clientId,
      clientSecret: data.clientSecret,
    });

    if (!tokenResult) {
      return { success: false, error: 'Credenciais invalidas. Verifique o Client ID e Secret.' };
    }

    // Salvar credenciais e token
    const expiresAt = new Date(Date.now() + tokenResult.expiresIn * 1000);

    await pg.query(
      `UPDATE ${EMPRESAS_TABLE} SET 
        ifood_client_id = $1,
        ifood_client_secret = $2,
        ifood_merchant_id = $3,
        ifood_access_token = $4,
        ifood_refresh_token = $5,
        ifood_token_expires_at = $6,
        ifood_ativo = true
       WHERE id = $7`,
      [
        data.clientId,
        data.clientSecret,
        merchantId,
        tokenResult.accessToken,
        tokenResult.refreshToken || null,
        expiresAt,
        user.empresaId
      ]
    );

    return { success: true };
  } catch (error) {
    console.error('[iFood] Erro ao salvar credenciais:', error);
    return { success: false, error: 'Erro ao salvar credenciais' };
  }
}

/**
 * Obter status da integracao iFood
 */
export async function getIFoodStatus(): Promise<{
  ativo: boolean;
  merchantId?: string;
  tokenValido: boolean;
}> {
  try {
    const user = await requireAdmin();

    const result: any = await pg.query(
      `SELECT ifood_ativo, ifood_merchant_id, ifood_token_expires_at 
       FROM ${EMPRESAS_TABLE} WHERE id = $1`,
      [user.empresaId]
    );

    const empresa = result.rows?.[0] || result?.[0];

    if (!empresa || !empresa.ifood_ativo) {
      return { ativo: false, tokenValido: false };
    }

    const tokenValido = empresa.ifood_token_expires_at 
      ? new Date(empresa.ifood_token_expires_at) > new Date()
      : false;

    return {
      ativo: true,
      merchantId: empresa.ifood_merchant_id,
      tokenValido,
    };
  } catch (error) {
    console.error('[iFood] Erro ao obter status:', error);
    return { ativo: false, tokenValido: false };
  }
}

/**
 * Desativar integracao iFood
 */
export async function disableIFoodIntegration(): Promise<{ success: boolean }> {
  try {
    const user = await requireAdmin();

    await pg.query(
      `UPDATE ${EMPRESAS_TABLE} SET 
        ifood_ativo = false,
        ifood_access_token = NULL,
        ifood_refresh_token = NULL
       WHERE id = $1`,
      [user.empresaId]
    );

    return { success: true };
  } catch (error) {
    console.error('[iFood] Erro ao desativar:', error);
    return { success: false };
  }
}

/**
 * Sincronizar pedidos do iFood (polling)
 * Deve ser chamado periodicamente (ex: a cada 30 segundos)
 */
export async function syncIFoodOrders(): Promise<{
  success: boolean;
  newOrders: number;
  pendingEvents?: number;
  error?: string;
}> {
  try {
    const user = await requireAdmin();

    const sync = await syncConfiguredIFoodOrders(user.empresaId);
    if (!sync.ok) return { success: false, newOrders: 0, error: sync.error };
    const { result } = sync;
    if (result.pendingEvents > 0) {
      return {
        success: false,
        newOrders: result.newOrders,
        pendingEvents: result.pendingEvents,
        error: 'Alguns eventos do iFood ficaram pendentes para a próxima sincronização.',
      };
    }
    return { success: true, newOrders: result.newOrders };
  } catch (error) {
    if (error instanceof IFoodPollingError) {
      return { success: false, newOrders: 0, error: error.message };
    }
    console.error('[iFood] Erro ao sincronizar pedidos:', error);
    return { success: false, newOrders: 0, error: 'Erro ao sincronizar' };
  }
}

/**
 * Atualizar status do pedido no iFood
 */
export async function updateIFoodOrderStatus(
  pedidoExternoId: string,
  novoStatus: 'confirmar' | 'preparando' | 'pronto' | 'despachado'
): Promise<{ success: boolean; error?: string }> {
  try {
    const user = await requireAdmin();

    const orderId = typeof pedidoExternoId === 'string' ? pedidoExternoId.trim() : '';
    // O ID é obrigatório e segue como um único segmento nas rotas de pedidos do iFood.
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(orderId)) {
      return { success: false, error: 'Pedido do iFood não encontrado para esta loja.' };
    }
    const { rows } = await pg.query(
      `SELECT 1 FROM ${PEDIDOS_TABLE}
       WHERE empresa_id = $1 AND origem = 'ifood' AND pedido_externo_id = $2 LIMIT 1`,
      [user.empresaId, orderId],
    );
    if (!rows.length) {
      return { success: false, error: 'Pedido do iFood não encontrado para esta loja.' };
    }

    const connection = await getIFoodConnection(user.empresaId);
    if (!connection.ok) {
      return { success: false, error: 'Token invalido' };
    }

    const { accessToken } = connection;
    let result = false;

    switch (novoStatus) {
      case 'confirmar':
        result = await confirmIFoodOrder(accessToken, orderId);
        break;
      case 'preparando':
        result = await startPreparationIFood(accessToken, orderId);
        break;
      case 'pronto':
        result = await readyToPickupIFood(accessToken, orderId);
        break;
      case 'despachado':
        result = await dispatchIFoodOrder(accessToken, orderId);
        break;
    }

    if (!result) {
      return { success: false, error: 'Falha ao atualizar status no iFood' };
    }

    return { success: true };
  } catch (error) {
    console.error('[iFood] Erro ao atualizar status:', error);
    return { success: false, error: 'Erro ao atualizar status' };
  }
}
