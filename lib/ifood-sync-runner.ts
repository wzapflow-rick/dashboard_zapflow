import { IFoodPollingError } from '@/lib/ifood';
import { getIFoodConnection } from '@/lib/ifood-connection';
import { importIFoodOrders } from '@/lib/ifood-order-sync';

type SyncResult =
  | { ok: true; result: Awaited<ReturnType<typeof importIFoodOrders>> }
  | { ok: false; error: string };

export async function syncConfiguredIFoodOrders(
  empresaId: number | string,
  onNewOrder?: Parameters<typeof importIFoodOrders>[3],
): Promise<SyncResult> {
  const connection = await getIFoodConnection(empresaId, true);
  if (!connection.ok) return connection;
  const { accessToken, merchantId } = connection;
  if (!merchantId) return { ok: false, error: 'Informe o ID da loja na integração do iFood.' };

  const run = (token: string) => onNewOrder
    ? importIFoodOrders(token, Number(empresaId), merchantId, onNewOrder)
    : importIFoodOrders(token, Number(empresaId), merchantId);
  try {
    return { ok: true, result: await run(accessToken) };
  } catch (error) {
    // Somente o 401 da consulta inicial pode acionar recuperação; nenhum evento foi gravado ainda.
    if (!(error instanceof IFoodPollingError) || error.status !== 401) throw error;
    const updated = await getIFoodConnection(empresaId, true, { accessToken, merchantId });
    if (!updated.ok) throw new IFoodPollingError(updated.error, 401);
    if (updated.merchantId !== merchantId || updated.accessToken === accessToken) throw error;
    return { ok: true, result: await run(updated.accessToken) };
  }
}
