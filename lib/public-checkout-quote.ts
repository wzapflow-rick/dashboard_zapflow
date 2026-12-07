export interface PublicCheckoutQuote {
  subtotal: number;
  desconto: number;
  taxaEntrega: number;
  total: number;
  taxaEntregaFallback: boolean;
}

export function checkoutCents(value: unknown): number | null {
  if (typeof value !== 'number' || value < 0) return null;
  const cents = Math.round(value * 100);
  return Number.isSafeInteger(cents) ? cents : null;
}

export function checkoutQuoteMatches(
  shown: Omit<PublicCheckoutQuote, 'taxaEntrega' | 'taxaEntregaFallback'> & { taxaEntrega?: number },
  current: PublicCheckoutQuote,
): boolean {
  return checkoutCents(shown.taxaEntrega ?? 0) === checkoutCents(current.taxaEntrega)
    && checkoutCents(shown.subtotal) === checkoutCents(current.subtotal)
    && checkoutCents(shown.desconto) === checkoutCents(current.desconto)
    && checkoutCents(shown.total) === checkoutCents(current.total);
}
