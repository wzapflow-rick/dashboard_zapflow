import { roundReservation } from '@/lib/order-stock-reservation';

test('não perde consumo quando a receita fracionada fica abaixo de um centésimo', () => {
  const tracked = roundReservation(new Map([[12, 0.01 / 3], [13, 0.014], [14, 0.1 + 0.2], [15, 0]]));
  expect(Object.fromEntries(tracked)).toEqual({ 12: 0.01, 13: 0.02, 14: 0.3 });
});

test('reaplicar o cálculo a uma reserva de centésimos preserva o total gravado', () => {
  const physicalHolds = roundReservation(new Map([[12, 0.01], [13, 12.82], [14, 0.8 + 0.14]]));
  expect(roundReservation(physicalHolds)).toEqual(physicalHolds);
});
