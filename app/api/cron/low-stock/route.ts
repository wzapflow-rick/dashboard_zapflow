import { NextResponse } from 'next/server';
import { cronKeyMatches } from '@/lib/cron-auth';
import { runLowStockAlerts } from '@/lib/low-stock-alert';

export const maxDuration = 60;

export async function POST(request: Request) {
  const bearer = request.headers.get('authorization');
  const token = bearer?.startsWith('Bearer ') ? bearer.slice(7) : null;
  if (!cronKeyMatches(request.headers.get('x-cron-key'), process.env.CRON_SECRET)
    && !cronKeyMatches(token, process.env.CRON_SECRET)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!process.env.EVOLUTION_API_KEY) {
    return NextResponse.json({ error: 'Envio de WhatsApp indisponível.' }, { status: 503 });
  }
  try {
    return NextResponse.json(await runLowStockAlerts());
  } catch {
    console.error('[Low stock alerts] Não foi possível processar a fila.');
    return NextResponse.json({ error: 'Não foi possível processar os alertas.' }, { status: 500 });
  }
}
