import { getTrialDaysRemaining, shouldShowTrialWarning } from './constants';
beforeEach(() => jest.useFakeTimers().setSystemTime(new Date('2026-12-27T23:00:00Z')));
afterEach(() => jest.useRealTimers());
test('trial antigo usa vencimento individual, não um novo período de 30 dias', () => {
  expect(getTrialDaysRemaining('2026-12-28T19:00:00Z')).toBe(1);
  expect(shouldShowTrialWarning('2026-12-28T19:00:00Z')).toBe(true);
  expect(getTrialDaysRemaining('2027-01-26T23:00:00Z')).toBe(30);
  expect(shouldShowTrialWarning('2027-01-26T23:00:00Z')).toBe(false);
  expect(getTrialDaysRemaining('2026-12-26T23:00:00Z')).toBe(0);
  expect(shouldShowTrialWarning(null)).toBe(false);
  expect(shouldShowTrialWarning('invalid')).toBe(false);
});
