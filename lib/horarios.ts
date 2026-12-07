/**
 * Helper compartilhado de horarios de funcionamento.
 *
 * Funcoes PURAS (sem 'use server') que podem ser usadas tanto no servidor
 * (actions, webhook) quanto no cliente (cardapio). Toda a logica de "loja
 * aberta/fechada" deve passar por aqui para garantir consistencia.
 *
 * Modelo de dados (tabela `horarios`):
 *   dia_semana: 0=Domingo, 1=Segunda, ... 6=Sabado
 *   hora_abertura / hora_fechamento: "HH:MM"
 *   fechado_o_dia_todo: boolean
 *
 * Suporta janelas que cruzam a meia-noite (ex.: 17:00 -> 00:00 ou 18:00 -> 02:00).
 */

export interface Horario {
  dia_semana: number;
  hora_abertura: string;
  hora_fechamento: string;
  fechado_o_dia_todo?: boolean;
}

const DIAS_SEMANA = [
  'domingo',
  'segunda-feira',
  'terça-feira',
  'quarta-feira',
  'quinta-feira',
  'sexta-feira',
  'sábado',
];

/** Sentinela do fechamento manual sem hora de reabertura. */
export const SEM_REABERTURA = '2999-12-31T00:00:00';

const relogioBrasilia = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

function toMinutes(value: string | null | undefined, allowEndOfDay = false): number | null {
  if (allowEndOfDay && (value === '24:00' || value === '24:00:00')) return 24 * 60;
  if (!value || !/^([01]\d|2[0-3]):[0-5]\d(?::00)?$/.test(value)) return null;
  const [hour, minute] = value.split(':').map(Number);
  return hour * 60 + minute;
}

// Datas de parede são representadas pelos campos UTC para não depender do
// fuso da máquina que calculou a disponibilidade (servidor ou navegador).
function nowBrasilia(now = new Date()): Date {
  const parts = Object.fromEntries(relogioBrasilia.formatToParts(now).map(p => [p.type, Number(p.value)]));
  return new Date(Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute));
}

function localIso(date: Date): string {
  return date.toISOString().slice(0, 19);
}

function parseLocalIso(value: string): Date | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00$/.test(value)) return null;
  const date = new Date(`${value}Z`);
  return Number.isFinite(date.getTime()) && localIso(date) === value ? date : null;
}

function findDia(horarios: Horario[], dia: number): Horario | undefined {
  return horarios.find((h) => Number(h.dia_semana) === dia);
}

/**
 * Indica se a loja esta aberta no momento (fuso de Brasilia).
 *
 * Regras:
 * - Sem horarios configurados => considera ABERTA (nao bloqueia quem nao configurou).
 * - Janela normal (fechamento > abertura): aberto se abertura <= agora < fechamento.
 * - Janela que cruza a meia-noite (fechamento <= abertura): aberto da abertura ate o
 *   fim do dia E, no dia seguinte, da meia-noite ate o fechamento.
 * - Fechamento "00:00" e tratado como fim do dia (24:00), sem transbordar para o dia seguinte.
 */
export function isAbertoAgora(horarios: Horario[] | null | undefined, now?: Date): boolean {
  return abertoNoRelogio(horarios ?? [], nowBrasilia(now));
}

function abertoNoRelogio(horarios: Horario[], b: Date): boolean {
  if (horarios.length === 0) return true;
  const dia = b.getUTCDay();
  const minutosAgora = b.getUTCHours() * 60 + b.getUTCMinutes();

  // 1) Janela do proprio dia
  const hoje = findDia(horarios, dia);
  if (hoje && !hoje.fechado_o_dia_todo) {
    const abertura = toMinutes(hoje.hora_abertura);
    const fecha = toMinutes(hoje.hora_fechamento, true);
    if (abertura !== null && fecha !== null) {
      const fechamento = fecha === 0 ? 24 * 60 : fecha;
      if (fechamento > abertura) {
        if (minutosAgora >= abertura && minutosAgora < fechamento) return true;
      } else if (minutosAgora >= abertura) {
        return true;
      }
    }
  }

  const ontem = findDia(horarios, (dia + 6) % 7);
  if (ontem && !ontem.fechado_o_dia_todo) {
    const abertura = toMinutes(ontem.hora_abertura);
    const fechamento = toMinutes(ontem.hora_fechamento, true);
    if (abertura !== null && fechamento !== null && fechamento > 0 && fechamento <= abertura) {
      if (minutosAgora < fechamento) return true;
    }
  }

  return false;
}

/** Gera o ISO local de Brasília "YYYY-MM-DDTHH:MM:00" para um dado momento. */
export function nowBrasiliaIso(now?: Date): string {
  return localIso(nowBrasilia(now));
}

export function horarioAgendavel(horarios: Horario[], iso: string, now?: Date): boolean {
  const wall = parseLocalIso(iso);
  return horarios.length > 0 && !!wall && iso > nowBrasiliaIso(now) && abertoNoRelogio(horarios, wall);
}

export function formatarHorarioPedido(iso: string): string | null {
  const wall = parseLocalIso(iso);
  if (!wall) return null;
  const [date, time] = localIso(wall).split('T');
  const [year, month, day] = date.split('-');
  return `${day}/${month}/${year} às ${time.slice(0, 5)}`;
}

/**
 * Indica se a loja esta sob fechamento manual ativo.
 *
 * `fechadoManualAte` e um ISO local "YYYY-MM-DDTHH:MM:00" que representa o
 * momento em que o fechamento manual deixa de valer (normalmente a proxima
 * abertura programada). Enquanto agora < esse valor, a loja esta fechada
 * manualmente. Como o formato e fixo e zero-padded, a comparacao de strings
 * equivale a comparacao cronologica.
 */
export function isFechadoManualmente(
  fechadoManualAte: string | null | undefined,
  now?: Date,
): boolean {
  if (!fechadoManualAte) return false;
  return nowBrasiliaIso(now) < fechadoManualAte;
}

/**
 * ISO local de Brasilia do INICIO do proximo dia ("amanha 00:00").
 * Usado como validade padrao da abertura manual: forca a loja aberta ate o
 * fim do dia de hoje (feriado sem horario configurado, evento pontual, etc.).
 */
export function fimDoDiaBrasiliaIso(now?: Date): string {
  const b = nowBrasilia(now);
  b.setUTCDate(b.getUTCDate() + 1);
  b.setUTCHours(0, 0, 0, 0);
  return localIso(b);
}

/**
 * Indica se ha uma ABERTURA manual ativa (botao "Abrir a Loja" acionado fora do
 * horario). Espelha `isFechadoManualmente`: enquanto agora < `abertoManualAte`,
 * a loja esta forcada aberta mesmo que o horario diga o contrario.
 */
export function isAbertoManualmente(
  abertoManualAte: string | null | undefined,
  now?: Date,
): boolean {
  if (!abertoManualAte) return false;
  return nowBrasiliaIso(now) < abertoManualAte;
}

export interface ProximaAbertura {
  /** Data/hora local no formato "YYYY-MM-DDTHH:MM:00" (compativel com o agendamento do carrinho). */
  iso: string;
  /** Texto amigavel, ex.: "hoje às 17:00", "amanhã às 09:00", "sábado às 17:00". */
  label: string;
  /** Hora de abertura "HH:MM". */
  hora: string;
}

/**
 * Calcula a proxima abertura da loja a partir de agora.
 * Retorna null se nao houver horarios configurados ou nenhum dia aberto.
 */
export function getProximaAbertura(
  horarios: Horario[] | null | undefined,
  now?: Date,
  naoAntes?: string | null,
): ProximaAbertura | null {
  if (!horarios?.length || naoAntes === SEM_REABERTURA) return null;

  const b = nowBrasilia(now);
  const limite = naoAntes ? parseLocalIso(naoAntes) : null;
  if (naoAntes && !limite) return null;
  const inicioHoje = new Date(b);
  inicioHoje.setUTCHours(0, 0, 0, 0);
  const diaMs = 24 * 60 * 60 * 1000;
  const primeiroOffset = limite ? Math.max(0, Math.floor((limite.getTime() - inicioHoje.getTime()) / diaMs)) : 0;

  function apresentar(target: Date, offset: number): ProximaAbertura {
    const iso = localIso(target);
    const hora = iso.slice(11, 16);
    const label = offset === 0 ? `hoje às ${hora}`
      : offset === 1 ? `amanhã às ${hora}`
        : offset < 7 ? `${DIAS_SEMANA[target.getUTCDay()]} às ${hora}`
          : (formatarHorarioPedido(iso) ?? iso);
    return { iso, label, hora };
  }

  if (limite && limite > b && abertoNoRelogio(horarios, limite)) {
    return apresentar(limite, primeiroOffset);
  }

  for (let offset = primeiroOffset; offset < primeiroOffset + 8; offset++) {
    const d = (b.getUTCDay() + offset) % 7;
    const h = findDia(horarios, d);
    if (!h || h.fechado_o_dia_todo) continue;

    const abertura = toMinutes(h.hora_abertura);
    if (abertura === null || toMinutes(h.hora_fechamento, true) === null) continue;
    const target = new Date(inicioHoje.getTime() + offset * diaMs + abertura * 60_000);
    if (target <= b || (limite && target < limite)) continue;

    return apresentar(target, offset);
  }

  return null;
}

export interface StatusLoja {
  /** True se a loja esta efetivamente aberta. */
  aberto: boolean;
  /** True se ha um fechamento manual ativo no momento. */
  fechadoManual: boolean;
  /** True se ha uma abertura manual ativa (loja forcada aberta fora do horario). */
  abertoManual: boolean;
  /** Proxima abertura quando a loja esta fechada; null se aberta ou sem horarios. */
  proximaAbertura: ProximaAbertura | null;
}

/**
 * Status consolidado da loja, combinando os horarios configurados com dois
 * overrides manuais mutuamente exclusivos:
 *  - Fechamento manual ("Fechar a Loja"): forca FECHADO dentro do horario.
 *  - Abertura manual ("Abrir a Loja"): forca ABERTO fora do horario (feriado,
 *    evento pontual). Expira sozinha ao fim do dia (ver `fimDoDiaBrasiliaIso`).
 *
 * Precedencia: o fechamento manual sempre vence (estado seguro = fechado).
 * Na ausencia dele, a abertura manual abre a loja; sem nenhum override,
 * vale exclusivamente o horario configurado.
 */
export function getStatusLoja(
  horarios: Horario[] | null | undefined,
  fechadoManualAte?: string | null,
  abertoManualAte?: string | null,
  now?: Date,
): StatusLoja {
  const instante = now ?? new Date();
  const fechadoManual = isFechadoManualmente(fechadoManualAte, instante);
  const abertoManual = !fechadoManual && isAbertoManualmente(abertoManualAte, instante);

  const aberto = fechadoManual
    ? false
    : abertoManual
      ? true
      : isAbertoAgora(horarios, instante);

  const proximaAbertura = aberto ? null : getProximaAbertura(horarios, instante, fechadoManual ? fechadoManualAte : null);
  return { aberto, fechadoManual, abertoManual, proximaAbertura };
}
