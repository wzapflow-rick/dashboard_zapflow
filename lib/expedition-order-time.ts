import { formatarHorarioPedido } from '@/lib/horarios';
import type { PedidoRow } from '@/lib/types/domain';

const orderDateTime = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

export function formatExpeditionOrderCreatedAt(value?: PedidoRow['criado_em']): string | undefined {
  // Datas serializadas precisam carregar o fuso para não depender do aparelho.
  const instant = value instanceof Date ? value
    : typeof value === 'string' && /T.*(?:Z|[+-]\d{2}:?\d{2})$/i.test(value) ? new Date(value) : null;
  return instant && Number.isFinite(instant.getTime()) ? orderDateTime.format(instant) : undefined;
}

export function formatExpeditionScheduledAt(value?: PedidoRow['data_agendamento']): string | null {
  // A Expedição recebe o TIMESTAMP local de Brasília como texto, não um instante UTC.
  const wall = typeof value === 'string'
    ? /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})(?::[0-5]\d(?:\.\d{1,6})?)?$/.exec(value.trim())
    : null;
  return wall ? formatarHorarioPedido(`${wall[1]}T${wall[2]}:00`) : null;
}

export function formatExpeditionScheduleLabel(value?: PedidoRow['data_agendamento'], status?: string): string | undefined {
  if (value == null && status !== 'agendado') return undefined;
  const date = formatExpeditionScheduledAt(value);
  return date ? `Agendado: ${date}` : 'Agendamento indisponível';
}
