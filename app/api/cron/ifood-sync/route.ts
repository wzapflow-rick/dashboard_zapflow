import { notifyNewOrder } from '@/lib/push';
import { NextResponse } from 'next/server';
import { syncConfiguredIFoodOrders } from '@/lib/ifood-sync-runner';
import { pg } from '@/lib/postgres';
import { EMPRESAS_TABLE } from '@/lib/tables';
import { IFoodPollingError } from '@/lib/ifood';

/**
 * Endpoint para sincronizar pedidos do iFood de todas as empresas ativas
 * Deve ser chamado por um cron job a cada 30-60 segundos
 * 
 * GET /api/cron/ifood-sync?secret=CRON_SECRET
 */
export async function GET(request: Request) {
  try {
    // Verificar secret do cron
    const { searchParams } = new URL(request.url);
    const cronSecret = process.env.CRON_SECRET;
    const provided =
      searchParams.get('secret') ||
      request.headers.get('x-cron-key') ||
      request.headers.get('authorization')?.replace(/^Bearer\s+/i, '');

    if (!cronSecret || !provided || provided !== cronSecret) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    // Buscar todas as empresas com iFood ativo
    const { rows: empresas } = await pg.query<{ id: number | string }>(
      `SELECT id FROM ${EMPRESAS_TABLE} WHERE ifood_ativo = true AND ifood_client_id IS NOT NULL`,
    );

    if (empresas.length === 0) {
      return NextResponse.json({ message: 'Nenhuma empresa com iFood ativo', processed: 0 });
    }

    let totalNewOrders = 0;
    let totalPendingEvents = 0;
    let partialCompanies = 0;
    const results: Array<{
      empresaId: number | string;
      status: 'complete' | 'partial' | 'failed';
      newOrders?: number;
      eventsProcessed?: number;
      pendingEvents?: number;
      error?: string;
      providerStatus?: number;
    }> = [];

    for (const empresa of empresas) {
      try {
        const sync = await syncConfiguredIFoodOrders(empresa.id, (order) =>
          notifyNewOrder(Number(empresa.id), { ...order, origem: 'iFood' }),
        );
        if (!sync.ok) {
          results.push({ empresaId: empresa.id, status: 'failed', error: sync.error });
          continue;
        }
        const { result } = sync;
        totalNewOrders += result.newOrders;
        totalPendingEvents += result.pendingEvents;
        const partial = result.pendingEvents > 0;
        if (partial) partialCompanies++;
        results.push({ empresaId: empresa.id, status: partial ? 'partial' : 'complete', ...result });

      } catch (error) {
        if (error instanceof IFoodPollingError) {
          results.push({ empresaId: empresa.id, status: 'failed', error: error.message, providerStatus: error.status });
          continue;
        }
        console.error(`[iFood Cron] Erro na empresa ${empresa.id}:`, error);
        results.push({ empresaId: empresa.id, status: 'failed', error: 'Erro no processamento' });
      }
    }

    const failedCompanies = results.filter(result => result.status === 'failed').length;
    return NextResponse.json({
      success: failedCompanies === 0 && partialCompanies === 0,
      failedCompanies,
      partialCompanies,
      totalPendingEvents,
      totalNewOrders,
      empresasProcessadas: empresas.length,
      results,
    });

  } catch (error) {
    console.error('[iFood Cron] Erro geral:', error);
    return NextResponse.json({ error: 'Erro interno' }, { status: 500 });
  }
}
