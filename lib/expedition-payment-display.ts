import type { ExpeditionPixStatus } from '@/lib/integrated-pix';
import type { PedidoRow } from '@/lib/types/domain';

type ExpeditionPaymentOrder = Partial<Pick<PedidoRow, 'status' | 'forma_pagamento' | 'tipo_pagamento'>> & {
  status_pix_expedicao?: ExpeditionPixStatus | null;
  aguarda_confirmacao_pix?: boolean;
  aguarda_cartao_agendado?: boolean;
  aguarda_cartao_online?: boolean;
  cartao_online_aprovado?: boolean;
};

const pixStates: Record<ExpeditionPixStatus, string> = {
  confirmado: 'Pix confirmado',
  aguardando: 'Pix aguardando confirmação',
  verificando: 'Pix em verificação',
  encerrado: 'Cobrança Pix encerrada',
  nao_iniciado: 'Cobrança Pix não iniciada',
};

export function getExpeditionPaymentStatus(order: ExpeditionPaymentOrder): string | undefined {
  if (order.status === 'cancelado') return undefined;
  const method = (order.forma_pagamento?.trim() || order.tipo_pagamento?.trim())?.toLowerCase();
  if (method === 'pix') {
    if (order.status_pix_expedicao) return pixStates[order.status_pix_expedicao];
    if (order.aguarda_confirmacao_pix) return pixStates.aguardando;
  }
  if (method === 'cartao') {
    if (order.cartao_online_aprovado) return 'Cartão online: aprovado pelo Mercado Pago';
    if (order.aguarda_cartao_online || (order.status === 'pagamento_pendente' && order.aguarda_cartao_agendado)) {
      return 'Cartão online: aguardando confirmação';
    }
  }
  return undefined;
}
