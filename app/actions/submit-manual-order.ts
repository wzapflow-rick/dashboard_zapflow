'use server';

import { createManualOrder } from './orders';
import { CheckoutStockError } from '@/lib/public-checkout-stock';

export async function submitManualOrder(data: Parameters<typeof createManualOrder>[0]): Promise<
  { success: true } | { success: false; reason: 'stock_insufficient' | 'stock_unavailable'; error: string }
> {
  try {
    await createManualOrder(data);
    return { success: true };
  } catch (error) {
    if (error instanceof CheckoutStockError) return { success: false, reason: error.reason, error: error.message };
    throw error;
  }
}
