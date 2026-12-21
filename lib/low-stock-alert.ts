import { pg } from '@/lib/postgres';
import { normalizeBrazilPhone, sendWhatsAppMessageDetailed } from '@/lib/whatsapp';

interface StockAlert {
  id: number;
  empresa_id: number;
  alerta_baixa_geracao: string;
  nome: string;
  unidade_medida: string;
  quantidade_atual: string;
  estoque_minimo: string;
  telefone_responsavel: string;
}

const quantity = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 4 });
const plain = (value: string) => value.replace(/[\u0000-\u001f\u007f*_~`]+/g, ' ').trim();

export function stockAlertOwnerPhone(value: string | null): string | null {
  const formatted = normalizeBrazilPhone(value ?? '');
  return formatted && /^55[1-9]\d{9,10}$/.test(formatted) ? formatted : null;
}

export function lowStockMessage(alert: Pick<StockAlert, 'nome' | 'unidade_medida' | 'quantidade_atual' | 'estoque_minimo'>): string {
  const unit = plain(alert.unidade_medida);
  return [
    '⚠️ *ZapFlash | Estoque baixo*',
    '',
    `📦 *Insumo:* ${plain(alert.nome)}`,
    `📉 *Saldo físico:* ${quantity.format(Number(alert.quantidade_atual))} ${unit}`,
    `🎯 *Mínimo configurado:* ${quantity.format(Number(alert.estoque_minimo))} ${unit}`,
    '',
    'Pra evitar falta no próximo pedido, confira a reposição no painel, em *Insumos*.',
  ].join('\n');
}

const claim = `
WITH next AS (
  SELECT i.id, i.empresa_id
    FROM public.insumos i
    JOIN public.empresas e ON e.id = i.empresa_id
   WHERE i.alerta_baixa_estado = 'pendente'
     AND i.alerta_baixa_em > now() - interval '24 hours'
     AND COALESCE(i.ativo, true) AND i.estoque_minimo > 0 AND i.quantidade_atual <= i.estoque_minimo
     AND e.notificar_insumo_whatsapp AND e.controle_estoque
     AND COALESCE(e.ativo, true)
     AND COALESCE(to_jsonb(e)->>'bloqueado', 'false') <> 'true'
     AND COALESCE(to_jsonb(e)->>'conta_teste', 'false') <> 'true'
     AND EXISTS (SELECT 1 FROM public.insumos_whatsapp_destinatarios d WHERE d.empresa_id = i.empresa_id)
   ORDER BY i.alerta_baixa_em, i.id
   FOR UPDATE OF i SKIP LOCKED LIMIT 1
)
UPDATE public.insumos i SET alerta_baixa_estado = 'tentando'
  FROM next, public.insumos_whatsapp_destinatarios d
 WHERE i.id = next.id AND i.empresa_id = next.empresa_id AND d.empresa_id = next.empresa_id
 RETURNING i.id, i.empresa_id, i.alerta_baixa_geracao, i.nome, i.unidade_medida,
   i.quantidade_atual, i.estoque_minimo, d.telefone AS telefone_responsavel
`;

export async function runLowStockAlerts(now = () => Date.now()) {
  const started = now();
  const result = { migrationPending: false, accepted: 0, unconfirmed: 0 };
  const { rows: [schema] } = await pg.query<{ ready: boolean }>(
    `SELECT to_regclass('public.idx_insumos_alerta_baixa_pendente') IS NOT NULL
      AND to_regclass('public.insumos_whatsapp_destinatarios') IS NOT NULL AS ready`,
  );
  if (!schema?.ready) return { ...result, migrationPending: true };
  for (let i = 0; i < 15 && now() - started < 35_000; i++) {
    let row: StockAlert | undefined;
    try {
      const { rows } = await pg.query<StockAlert>(claim);
      row = rows[0];
    } catch (error) {
      if ((error as { code?: string }).code === '42703') {
        return { ...result, migrationPending: true };
      }
      throw error;
    }
    if (!row) break;

    let accepted = false;
    const phone = stockAlertOwnerPhone(row.telefone_responsavel);
    try {
      if (phone) {
        // Confirme o mesmo episódio e telefone pouco antes da chamada externa:
        // entre reivindicar a linha e enviar, a loja pode repor ou desligar o aviso.
        const { rows: [stillEligible] } = await pg.query(
          `SELECT 1 FROM public.insumos i JOIN public.empresas e ON e.id = i.empresa_id
             WHERE i.id = $1 AND i.empresa_id = $2 AND i.alerta_baixa_geracao = $3
               AND i.alerta_baixa_estado = 'tentando' AND i.quantidade_atual <= i.estoque_minimo
               AND COALESCE(i.ativo, true) AND e.notificar_insumo_whatsapp AND e.controle_estoque
               AND COALESCE(e.ativo, true)
               AND EXISTS (SELECT 1 FROM public.insumos_whatsapp_destinatarios d WHERE d.empresa_id = e.id AND d.telefone = $4)
               AND COALESCE(to_jsonb(e)->>'bloqueado', 'false') <> 'true'
               AND COALESCE(to_jsonb(e)->>'conta_teste', 'false') <> 'true'`,
          [row.id, row.empresa_id, row.alerta_baixa_geracao, row.telefone_responsavel],
        );
        if (stillEligible) {
            // Sem repetir após falha ambígua: o provedor pode já ter aceitado a mensagem.
          accepted = (await sendWhatsAppMessageDetailed(phone, lowStockMessage(row), { singleAttempt: true })).success;
        }
      }
    } catch {
      // Sem dados do destinatário ou texto no log.
    }
    await pg.query(
      `UPDATE public.insumos SET alerta_baixa_estado = $4
        WHERE id = $1 AND empresa_id = $2 AND alerta_baixa_geracao = $3
          AND alerta_baixa_estado = 'tentando'`,
      [row.id, row.empresa_id, row.alerta_baixa_geracao, accepted ? 'aceito' : 'nao_confirmado'],
    );
    if (accepted) result.accepted++;
    else result.unconfirmed++;
  }
  return result;
}
