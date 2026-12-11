import { getIFoodAccessToken, hasUsableIFoodToken, normalizeIFoodMerchantId } from '@/lib/ifood';
import { pg } from '@/lib/postgres';
import { EMPRESAS_TABLE } from '@/lib/tables';

type ConnectionRow = {
  ifood_client_id: string | null;
  ifood_client_secret: string | null;
  ifood_access_token: string | null;
  ifood_refresh_token: string | null;
  ifood_token_expires_at: Date | string | null;
  ifood_merchant_id: string | null;
};
type ConnectionResult =
  | { ok: true; accessToken: string; merchantId: string | null }
  | { ok: false; error: string };

async function readConnection(empresaId: number | string) {
  const { rows: [row] } = await pg.query<ConnectionRow>(
    `SELECT ifood_client_id, ifood_client_secret, ifood_access_token,
            ifood_refresh_token, ifood_token_expires_at, ifood_merchant_id
     FROM ${EMPRESAS_TABLE} WHERE id = $1 AND ifood_ativo = true`,
    [empresaId],
  );
  return row;
}

export async function getIFoodConnection(
  empresaId: number | string,
  requireMerchant = false,
  rejected?: { accessToken: string; merchantId: string },
): Promise<ConnectionResult> {
  const row = await readConnection(empresaId);
  if (!row) return { ok: false, error: 'Integração do iFood não está ativa.' };
  const merchantId = normalizeIFoodMerchantId(row.ifood_merchant_id);
  if (requireMerchant && !merchantId) {
    return { ok: false, error: 'Informe o ID da loja na integração do iFood.' };
  }
  if (rejected && merchantId !== rejected.merchantId) {
    return { ok: false, error: 'A loja configurada mudou. Sincronize novamente.' };
  }
  if (hasUsableIFoodToken(row.ifood_access_token, row.ifood_token_expires_at) &&
      row.ifood_access_token !== rejected?.accessToken) {
    return { ok: true, accessToken: row.ifood_access_token, merchantId };
  }
  if (!row.ifood_client_id?.trim() || !row.ifood_client_secret?.trim()) {
    return { ok: false, error: 'Confira as credenciais da integração do iFood.' };
  }

  const refreshToken = row.ifood_refresh_token?.trim();
  const token = await getIFoodAccessToken({
    clientId: row.ifood_client_id,
    clientSecret: row.ifood_client_secret,
    ...(refreshToken ? { grantType: 'refresh_token', refreshToken } : { grantType: 'client_credentials' }),
  });
  if (token && token.accessToken !== rejected?.accessToken) {
    // Não sobrescreve uma integração alterada/desativada ou um token atualizado durante a chamada.
    const updated = await pg.query(
      `UPDATE ${EMPRESAS_TABLE}
       SET ifood_access_token = $1, ifood_refresh_token = COALESCE($2, ifood_refresh_token),
           ifood_token_expires_at = $3
       WHERE id = $4 AND ifood_ativo = true
         AND ifood_client_id IS NOT DISTINCT FROM $5 AND ifood_client_secret IS NOT DISTINCT FROM $6
         AND ifood_merchant_id IS NOT DISTINCT FROM $7 AND ifood_refresh_token IS NOT DISTINCT FROM $8
         AND ifood_access_token IS NOT DISTINCT FROM $9
       RETURNING id`,
      [token.accessToken, token.refreshToken ?? null, new Date(Date.now() + token.expiresIn * 1000),
        empresaId, row.ifood_client_id, row.ifood_client_secret, row.ifood_merchant_id,
        row.ifood_refresh_token, row.ifood_access_token],
    );
    if (updated.rows.length) return { ok: true, accessToken: token.accessToken, merchantId };
  }

  // Se outra sincronização já renovou, usa a conexão atualmente registrada.
  const current = await readConnection(empresaId);
  const currentMerchant = normalizeIFoodMerchantId(current?.ifood_merchant_id);
  if (current && (!requireMerchant || currentMerchant) &&
      (!rejected || (currentMerchant === rejected.merchantId && current.ifood_access_token !== rejected.accessToken)) &&
      hasUsableIFoodToken(current.ifood_access_token, current.ifood_token_expires_at)) {
    return { ok: true, accessToken: current.ifood_access_token, merchantId: currentMerchant };
  }
  return { ok: false, error: 'Falha ao renovar token' };
}
