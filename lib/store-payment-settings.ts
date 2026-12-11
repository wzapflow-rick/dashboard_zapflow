import { pg } from '@/lib/postgres';
import { getMenuPaymentMethods } from '@/lib/menu-payment-options';
import { readStorePaymentRecord, storeOnlinePaymentOptions, storePaymentCredentials } from '@/lib/store-payment-credentials';

type PaymentSettings = { pagamento_integrado: boolean | null; aceita_dinheiro: boolean | null };
export type PaymentSettingsChange = { pagamento_integrado?: boolean; aceita_dinheiro?: boolean };

export const MINIMUM_PAYMENT_OPTION = 'Mantenha pelo menos uma forma de pagamento no cardápio. Aceite dinheiro, conecte o Mercado Pago ou desative o pagamento integrado para combinar o pagamento com o cliente.';
const CHECK_UNAVAILABLE = 'Não foi possível confirmar as formas de pagamento. Nenhuma opção foi alterada. Tente novamente.';

export async function updateStorePaymentSettings(empresaId: number, changes: PaymentSettingsChange): Promise<
    (PaymentSettings & { success: true }) | { success: false; error: string }
> {
    try {
        const client = await pg.getClient();
        try {
            await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
            // Usa a mesma linha que a troca de conta e a pausa de cobranças.
            const { rows: [current] } = await client.query<PaymentSettings>(
                'SELECT pagamento_integrado, aceita_dinheiro FROM empresas WHERE id = $1 FOR UPDATE',
                [empresaId],
            );
            if (!current) throw new Error('Configuração da loja não encontrada');

            const integrated = (changes.pagamento_integrado ?? current.pagamento_integrado) !== false;
            const acceptsCash = (changes.aceita_dinheiro ?? current.aceita_dinheiro) !== false;
            const online = integrated && !acceptsCash
                ? storeOnlinePaymentOptions(storePaymentCredentials(await readStorePaymentRecord(empresaId, client)))
                : undefined;
            if (!getMenuPaymentMethods(integrated, acceptsCash, online).length) {
                await client.query('ROLLBACK');
                return { success: false, error: MINIMUM_PAYMENT_OPTION };
            }

            const { rows: [updated] } = await client.query<PaymentSettings>(
                `UPDATE empresas SET pagamento_integrado = COALESCE($2::boolean, pagamento_integrado),
                     aceita_dinheiro = COALESCE($3::boolean, aceita_dinheiro)
                 WHERE id = $1 RETURNING pagamento_integrado, aceita_dinheiro`,
                [empresaId, changes.pagamento_integrado ?? null, changes.aceita_dinheiro ?? null],
            );
            if (!updated) throw new Error('Alteração não confirmada');
            await client.query('COMMIT');
            return { success: true, ...updated };
        } catch (error) {
            await client.query('ROLLBACK');
            throw error;
        } finally {
            client.release();
        }
    } catch (error) {
        console.error('[Pagamentos] Não foi possível salvar as opções da loja:', error);
        return { success: false, error: CHECK_UNAVAILABLE };
    }
}
