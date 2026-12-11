import { getMenuPaymentMethods, type StoreOnlinePaymentOptions } from '@/lib/menu-payment-options';

export const PAYMENT_SETTINGS_URL = '/dashboard/settings?section=payments';

export interface PaymentSetupStatus {
    completed: boolean;
    description: string;
    notice?: {
        kind: 'cash_only' | 'no_methods';
        title: string;
        description: string;
    };
}

export function getPaymentSetupStatus(
    integrated: boolean,
    acceptsCash: boolean,
    online: StoreOnlinePaymentOptions | null,
): PaymentSetupStatus {
    if (!integrated) {
        return { completed: true, description: 'Pagamento combinado com a loja' };
    }

    if (!online) {
        return {
            completed: acceptsCash,
            description: acceptsCash
                ? 'Dinheiro disponível; online não verificado'
                : 'Não foi possível verificar as opções',
        };
    }

    const methods = getMenuPaymentMethods(integrated, acceptsCash, online);
    if (methods.includes('pix') || methods.includes('cartao')) {
        return {
            completed: true,
            description: methods.includes('cartao') ? 'Pix e cartão online configurados' : 'Pix online configurado',
        };
    }

    if (methods.includes('dinheiro')) {
        return {
            completed: true,
            description: 'Somente dinheiro no cardápio',
            notice: {
                kind: 'cash_only',
                title: 'Cardápio aceita apenas dinheiro',
                description: 'Para oferecer Pix ou cartão online, configure o Mercado Pago em Pagamentos.',
            },
        };
    }

    return {
        completed: false,
        description: 'Nenhuma forma disponível no cardápio',
        notice: {
            kind: 'no_methods',
            title: 'Cardápio sem forma de pagamento',
            description: 'Revise as formas de pagamento para que os clientes possam concluir os pedidos.',
        },
    };
}
