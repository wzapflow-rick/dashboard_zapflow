import { formatarHorarioPedido, getStatusLoja, horarioAgendavel, SEM_REABERTURA, type Horario } from './horarios';

/**
 * Horario base: aberto apenas na SEGUNDA-feira (dia 1) das 09:00 as 18:00.
 * Todos os testes usam datas fixas no fuso de Brasilia para serem deterministicos.
 */
const horarios: Horario[] = [
  { dia_semana: 1, hora_abertura: '09:00', hora_fechamento: '18:00' },
];

// Segunda-feira 2024-01-01, 12:00 (dentro do horario) — America/Sao_Paulo (UTC-3).
const segNoHorario = new Date('2024-01-01T15:00:00Z');
// Terca-feira 2024-01-02, 12:00 (nenhum horario configurado nesse dia = fechado).
const terFechado = new Date('2024-01-02T15:00:00Z');

describe('getStatusLoja - abertura manual (feriado / fora do horario)', () => {
  it('segue o horario quando nao ha override', () => {
    expect(getStatusLoja(horarios, null, null, segNoHorario).aberto).toBe(true);
    expect(getStatusLoja(horarios, null, null, terFechado).aberto).toBe(false);
  });

  it('abertura manual forca ABERTO num dia fechado pelo horario', () => {
    // Override valido ate o fim do dia de terca.
    const status = getStatusLoja(horarios, null, '2024-01-03T00:00:00', terFechado);
    expect(status.aberto).toBe(true);
    expect(status.abertoManual).toBe(true);
  });

  it('abertura manual expira sozinha (agora >= abertoManualAte)', () => {
    // Override expirou ontem: volta a valer o horario (terca = fechado).
    const status = getStatusLoja(horarios, null, '2024-01-02T00:00:00', terFechado);
    expect(status.aberto).toBe(false);
    expect(status.abertoManual).toBe(false);
  });

  it('fechamento manual tem precedencia sobre abertura manual', () => {
    const status = getStatusLoja(
      horarios,
      '2024-01-03T00:00:00', // fechado manual ativo
      '2024-01-03T00:00:00', // abertura manual tambem ativa
      terFechado,
    );
    expect(status.aberto).toBe(false);
    expect(status.fechadoManual).toBe(true);
    expect(status.abertoManual).toBe(false);
  });

  it('fechamento manual fecha a loja mesmo dentro do horario', () => {
    const status = getStatusLoja(horarios, '2024-01-02T00:00:00', null, segNoHorario);
    expect(status.aberto).toBe(false);
    expect(status.fechadoManual).toBe(true);
  });
});

describe('próxima abertura real da loja', () => {
  const agora = new Date('2026-12-04T11:00:00Z');
  const sexta: Horario = { dia_semana: 5, hora_abertura: '09:00', hora_fechamento: '18:00' };

  test('não tem próxima abertura com todos os dias fechados, inválidos ou fechamento indefinido', () => {
    for (const [rows, override] of [
      [[{ ...sexta, fechado_o_dia_todo: true }], null],
      [[{ ...sexta, hora_abertura: '' }], null],
      [[sexta], SEM_REABERTURA],
      [[], SEM_REABERTURA],
    ] as Array<[Horario[], string | null]>) {
      expect(getStatusLoja(rows, override, null, agora)).toMatchObject({ aberto: false, proximaAbertura: null });
    }
  });

  test('mantém aberta por padrão se não há horários nem fechamento manual', () => {
    expect(getStatusLoja([], null, null, agora).aberto).toBe(true);
  });

  test('respeita o fim do fechamento manual, inclusive no meio de uma janela', () => {
    expect(getStatusLoja([sexta], '2026-12-04T11:00:00', null, agora).proximaAbertura).toEqual({
      iso: '2026-12-04T11:00:00', label: 'hoje às 11:00', hora: '11:00',
    });
    expect(getStatusLoja([sexta], '2026-12-06T00:00:00', null, agora).proximaAbertura?.iso)
      .toBe('2026-12-11T09:00:00');
  });

  test('normaliza horários com segundos zerados no fechamento ou na abertura', () => {
    expect(getStatusLoja([{ ...sexta, hora_abertura: '09:00:00' }], null, null, agora).proximaAbertura?.iso)
      .toBe('2026-12-04T09:00:00');
  });

  test('mantém janelas que atravessam meia-noite e exibe a hora de Brasília', () => {
    const noturno = { ...sexta, hora_abertura: '18:00', hora_fechamento: '02:00' };
    expect(getStatusLoja([noturno], null, null, new Date('2026-12-05T04:00:00Z')).aberto).toBe(true);
    expect(horarioAgendavel([noturno], '2026-12-05T01:00:00', agora)).toBe(true);
    expect(horarioAgendavel([noturno], '2026-12-05T03:00:00', agora)).toBe(false);
    expect(formatarHorarioPedido('2026-12-05T01:00:00')).toBe('05/12/2026 às 01:00');
  });
});
