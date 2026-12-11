export type VerifiedSubscriptionCard = { brand: string; lastFour: string | null };
const SUBSCRIPTION_CARD_METHODS = new Set([
  'visa', 'master', 'mastercard', 'amex', 'elo', 'hipercard',
  'diners', 'discover', 'jcb', 'cabal', 'maestro', 'debvisa', 'debmaster', 'debelo',
]);

export function getVerifiedSubscriptionCard(subscription: { payment_method_id?: unknown; last_four_digits?: unknown }): VerifiedSubscriptionCard | null {
  const method = typeof subscription.payment_method_id === 'string' ? subscription.payment_method_id.toLowerCase() : '';
  if (!SUBSCRIPTION_CARD_METHODS.has(method)) return null;
  const digits = typeof subscription.last_four_digits === 'string' && /^\d{4}$/.test(subscription.last_four_digits)
    ? subscription.last_four_digits : null;
  return { brand: method, lastFour: digits };
}
