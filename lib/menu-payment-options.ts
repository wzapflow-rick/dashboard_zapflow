export const MENU_PAYMENT_METHODS = ['pix', 'cartao', 'dinheiro'] as const;
export type MenuPaymentMethod = typeof MENU_PAYMENT_METHODS[number];
export type StoreOnlinePaymentOptions = Record<Exclude<MenuPaymentMethod, 'dinheiro'>, boolean>;

export function getMenuPaymentMethods(
    integrated: boolean,
    acceptsCash: boolean,
    online?: StoreOnlinePaymentOptions,
): MenuPaymentMethod[] {
    return MENU_PAYMENT_METHODS.filter(method =>
        method === 'dinheiro' ? acceptsCash : !integrated || (online?.[method] ?? true));
}
