import { adminSubscriptionStatus } from './admin-subscription-metrics';

const now = Date.parse('2026-12-28T00:00:00Z');
const future = '2027-01-27T00:00:00Z';
const soon = '2026-12-30T00:00:00Z';
const past = '2026-12-27T00:00:00Z';

describe('Exibição administrativa de assinaturas', () => {
  test.each([
    ['authorized', '0', future, 'Em teste'],
    ['active', 0, soon, 'Teste vence em 2d'],
    ['trialing', 29.90, future, 'Em teste'],
    ['authorized', 0, past, 'Teste encerrado'],
    ['authorized', 0, null, 'Situação a conferir'],
    ['authorized', 0, '2026-12-28T00:00:00Z', 'Teste encerrado'],
    ['authorized', null, future, 'Situação a conferir'],
    ['authorized', '29.90', future, 'Autorizada'],
    ['authorized', 79.9, past, 'Vencida'],
    ['authorized', 79.9, soon, 'Vence em 2d'],
    ['active', 149.9, future, 'Autorizada'],
    ['pending', 79.9, future, 'Pendente'],
    ['paused', 79.9, future, 'Pausada'],
    ['cancelled', 79.9, future, 'Cancelada'],
    ['canceled', 79.9, future, 'Cancelada'],
    ['expired', 79.9, future, 'Vencida'],
    ['other', 79.9, future, 'Situação a conferir'],
    [null, null, null, 'Sem assinatura'],
  ] as const)('status %s · valor %s · vencimento %s', (status, amount, expiry, text) => {
    expect(adminSubscriptionStatus({ status, amount, expiry }, now).text).toBe(text);
  });
});
