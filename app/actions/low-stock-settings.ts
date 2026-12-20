'use server';

import { revalidatePath } from 'next/cache';
import { pg } from '@/lib/postgres';
import { requireAdmin } from '@/lib/session-server';
import { stockAlertOwnerPhone } from '@/lib/low-stock-alert';

export async function getLowStockWhatsApp() {
  try {
    const owner = await requireAdmin();
    if (owner.source !== 'empresa') return null;
    const { rows: [saved] } = await pg.query<{ telefone: string }>(
      'SELECT telefone FROM public.insumos_whatsapp_destinatarios WHERE empresa_id = $1', [owner.empresaId],
    );
    return { phone: saved?.telefone ?? '' };
  } catch {
    return null;
  }
}

export async function setLowStockWhatsApp(enabled: boolean, ownerPhone?: string) {
  const owner = await requireAdmin();
  if (owner.source !== 'empresa' || typeof enabled !== 'boolean') {
    throw new Error('Apenas o titular da loja pode alterar esse aviso.');
  }

  const phone = enabled && typeof ownerPhone === 'string' && ownerPhone.length < 32
    ? stockAlertOwnerPhone(ownerPhone) : null;
  if (enabled && !phone) throw new Error('Informe o WhatsApp do responsável pelo estoque, com DDD.');

  try {
    const { rows } = await pg.query(
      `WITH saved AS (
         UPDATE public.empresas SET notificar_insumo_whatsapp = $2
          WHERE id = $1 AND (NOT $2 OR controle_estoque)
          RETURNING id
       ), previous AS (
         SELECT d.telefone FROM public.insumos_whatsapp_destinatarios d WHERE d.empresa_id = $1
       ), contact AS (
         INSERT INTO public.insumos_whatsapp_destinatarios(empresa_id, telefone)
         SELECT id, $3 FROM saved WHERE $2
         ON CONFLICT (empresa_id) DO UPDATE SET telefone = EXCLUDED.telefone
       ), cleared AS (
         UPDATE public.insumos SET alerta_baixa_estado = 'desativado'
          WHERE empresa_id IN (SELECT id FROM saved)
            AND (NOT $2 OR (SELECT telefone FROM previous) IS DISTINCT FROM $3)
            AND alerta_baixa_estado IN ('pendente','tentando')
       )
       SELECT id FROM saved`,
      [owner.empresaId, enabled, phone],
    );
    if (!rows.length) throw new Error('Ative e salve o controle de estoque primeiro.');
  } catch (error) {
    if (['42703', '42P01'].includes((error as { code?: string }).code ?? '')) {
      throw new Error('O aviso de insumos ainda não está disponível.');
    }
    throw error;
  }
  revalidatePath('/dashboard/settings');
  return { enabled };
}
