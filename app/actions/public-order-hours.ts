import { pg } from '@/lib/postgres';
import { getStatusLoja, horarioAgendavel, type Horario } from '@/lib/horarios';
import { CONFIGURACOES_LOJA_TABLE, HORARIOS_TABLE } from '@/lib/tables';

interface HorarioConfig {
  fechado_manual_ate?: string | null;
  aberto_manual_ate?: string | null;
}

export async function checkPublicOrderHours(empresaId: number, requested: string | null | undefined) {
  const [config, horarios] = await Promise.all([
    pg.findOne<HorarioConfig>(CONFIGURACOES_LOJA_TABLE, { where: { empresa_id: empresaId } }),
    pg.listAll<Horario>(HORARIOS_TABLE, { where: { empresa_id: empresaId } }),
  ]);

  const now = new Date();
  const status = getStatusLoja(horarios, config?.fechado_manual_ate, config?.aberto_manual_ate, now);
  const availability = { aberto: status.aberto, proximaAbertura: status.proximaAbertura };
  if (!status.aberto) {
    if (!status.proximaAbertura) {
      return { accepted: false as const, availability };
    }
    if (requested !== status.proximaAbertura.iso) {
      return { accepted: false as const, availability };
    }
    return { accepted: true as const, scheduledFor: status.proximaAbertura.iso };
  }
  if (requested && !horarioAgendavel(horarios, requested, now)) {
    return { accepted: false as const, availability };
  }
  return { accepted: true as const, scheduledFor: requested || null };
}
