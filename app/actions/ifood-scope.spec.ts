import { saveIFoodCredentials, syncIFoodOrders } from './ifood';
import { GET as syncScheduled } from '@/app/api/cron/ifood-sync/route';
import { importIFoodOrders } from '@/lib/ifood-order-sync';
import { getIFoodAccessToken, IFoodPollingError } from '@/lib/ifood';
import { pg } from '@/lib/postgres';

jest.mock('@/lib/postgres', () => ({ pg: { query: jest.fn() } }));
jest.mock('@/lib/session-server', () => ({ requireAdmin: jest.fn(async () => ({ empresaId: 42 })) }));
jest.mock('@/lib/ifood-order-sync', () => ({ importIFoodOrders: jest.fn() }));
jest.mock('@/lib/ifood', () => ({ ...jest.requireActual('@/lib/ifood'), getIFoodAccessToken: jest.fn() }));
jest.mock('@/lib/push', () => ({ notifyNewOrder: jest.fn() }));
jest.mock('next/server', () => ({ NextResponse: { json: (body: unknown, init?: ResponseInit) => ({
  status: init?.status ?? 200, json: async () => body,
}) } }));

const config = {
  id: 42, ifood_merchant_id: 'loja-qa', ifood_access_token: 'token-ficticio',
  ifood_token_expires_at: '2099-01-01T00:00:00.000Z',
  ifood_client_id: 'id-qa', ifood_client_secret: 'segredo-qa', ifood_refresh_token: null as string | null,
};
type Fixture = Omit<typeof config, 'ifood_merchant_id' | 'ifood_access_token' | 'ifood_token_expires_at'> & {
  ifood_merchant_id: string | null;
  ifood_access_token: string | null;
  ifood_token_expires_at: string | null;
};
const query = jest.mocked(pg.query);
const requestToken = jest.mocked(getIFoodAccessToken);
const importer = jest.mocked(importIFoodOrders);
function useCompanies(...companies: Fixture[]) {
  query.mockImplementation(async (sql, params) => {
    if (sql.startsWith('SELECT id FROM')) return { rows: companies.map(({ id }) => ({ id })) };
    if (sql.startsWith('UPDATE')) return { rows: [{ id: params?.[3] }] };
    return { rows: companies.filter(({ id }) => id === params?.[0]) };
  });
}
const runCron = () => syncScheduled(new Request('https://example.invalid', {
  headers: { 'x-cron-key': 'cron-ficticio' },
}));
let restoreEnv: () => void;
beforeEach(() => {
  query.mockReset();
  requestToken.mockReset();
  importer.mockReset();
  const env = jest.replaceProperty(process, 'env', { ...process.env, CRON_SECRET: 'cron-ficticio' });
  restoreEnv = () => env.restore();
  importer.mockResolvedValue({ newOrders: 0, eventsProcessed: 0, pendingEvents: 0 });
  useCompanies(config);
});
afterEach(() => restoreEnv());

test('sincronização manual usa o ID salvo junto das credenciais da sessão', async () => {
  expect(await syncIFoodOrders()).toMatchObject({ success: true });
  expect(query).toHaveBeenCalledWith(expect.stringContaining('ifood_merchant_id'), [42]);
  expect(importer).toHaveBeenCalledWith('token-ficticio', 42, 'loja-qa');
});

test('cron delimita a loja e pula configuração incompleta sem renovar', async () => {
  useCompanies(config, { ...config, id: 43, ifood_merchant_id: null, ifood_token_expires_at: null });
  const result = await runCron();
  expect(await result.json()).toMatchObject({ results: [
    { empresaId: 42, status: 'complete', newOrders: 0 },
    { empresaId: 43, status: 'failed', error: expect.stringMatching(/ID da loja/) },
  ] });
  expect(importer).toHaveBeenCalledTimes(1);
  expect(importer).toHaveBeenCalledWith('token-ficticio', 42, 'loja-qa', expect.any(Function));
  expect(requestToken).not.toHaveBeenCalled();
});

test('manual orienta configurar a loja sem renovar token ou consultar pedidos', async () => {
  useCompanies({ ...config, ifood_merchant_id: '', ifood_token_expires_at: null });
  expect(await syncIFoodOrders()).toMatchObject({ success: false, error: expect.stringMatching(/ID da loja/) });
  expect(importer).not.toHaveBeenCalled();
  expect(requestToken).not.toHaveBeenCalled();
});

test.each([
  { ifood_access_token: null },
  { ifood_access_token: ' ' },
  { ifood_token_expires_at: 'data-corrompida' },
  { ifood_token_expires_at: null },
])('cron renova antes de consultar com configuração vencida ou incompleta: %p', async patch => {
  useCompanies({ ...config, ...patch });
  requestToken.mockResolvedValueOnce({ accessToken: 'token-novo', expiresIn: 7200 });
  const result = await runCron();
  expect(await result.json()).toMatchObject({ success: true, failedCompanies: 0 });
  expect(requestToken).toHaveBeenCalledWith(expect.objectContaining({ grantType: 'client_credentials' }));
  expect(query).toHaveBeenLastCalledWith(expect.stringContaining('UPDATE'), [
    'token-novo', null, expect.any(Date), 42, 'id-qa', 'segredo-qa', 'loja-qa', null,
    patch.ifood_access_token === undefined ? 'token-ficticio' : patch.ifood_access_token,
  ]);
  expect(importer).toHaveBeenCalledWith('token-novo', 42, 'loja-qa', expect.any(Function));
});

test('quando a renovação falha, o cron não consulta e reporta a falha', async () => {
  useCompanies({ ...config, ifood_access_token: null });
  requestToken.mockResolvedValueOnce(null);
  const result = await runCron();
  expect(await result.json()).toMatchObject({ success: false, failedCompanies: 1, results: [
    { empresaId: 42, error: 'Falha ao renovar token' },
  ] });
  expect(importer).not.toHaveBeenCalled();
});

test.each(['manual', 'cron'] as const)('%s usa refresh_token quando a integração tem token de renovação', async mode => {
  useCompanies({ ...config, ifood_access_token: null, ifood_refresh_token: 'refresh-antigo' });
  requestToken.mockResolvedValueOnce({ accessToken: 'token-novo', refreshToken: 'refresh-novo', expiresIn: 7200 });
  if (mode === 'manual') expect(await syncIFoodOrders()).toMatchObject({ success: true });
  else expect(await (await runCron()).json()).toMatchObject({ success: true });
  expect(requestToken).toHaveBeenCalledWith({
    clientId: 'id-qa', clientSecret: 'segredo-qa', grantType: 'refresh_token', refreshToken: 'refresh-antigo',
  });
  expect(query).toHaveBeenLastCalledWith(expect.stringContaining('ifood_refresh_token = COALESCE'), [
    'token-novo', 'refresh-novo', expect.any(Date), 42, 'id-qa', 'segredo-qa', 'loja-qa', 'refresh-antigo', null,
  ]);
  expect(importer.mock.calls[0]?.slice(0, 3)).toEqual(['token-novo', 42, 'loja-qa']);
});

test('renovação ultrapassada não sobrescreve a configuração atual', async () => {
  useCompanies(config);
  query.mockResolvedValueOnce({ rows: [{ ...config, ifood_access_token: null }] })
    .mockResolvedValueOnce({ rows: [] })
    .mockResolvedValueOnce({ rows: [{ ...config, ifood_access_token: 'token-vencedor' }] });
  requestToken.mockResolvedValueOnce({ accessToken: 'token-que-perdeu', expiresIn: 7200 });
  expect(await syncIFoodOrders()).toMatchObject({ success: true });
  expect(importer).toHaveBeenCalledWith('token-vencedor', 42, 'loja-qa');
});

test('a reconfiguração ou desativação durante a renovação não reativa a integração', async () => {
  query.mockResolvedValueOnce({ rows: [{ ...config, ifood_access_token: null }] })
    .mockResolvedValueOnce({ rows: [] })
    .mockResolvedValueOnce({ rows: [] });
  requestToken.mockResolvedValueOnce({ accessToken: 'token-antigo', expiresIn: 7200 });
  expect(await syncIFoodOrders()).toMatchObject({ success: false });
  expect(importer).not.toHaveBeenCalled();
});

test('falha de polling manual não vira sucesso com zero pedidos', async () => {
  importer.mockRejectedValueOnce(new IFoodPollingError('Confira as credenciais e a autorização.', 403));
  expect(await syncIFoodOrders()).toEqual({ success: false, newOrders: 0, error: 'Confira as credenciais e a autorização.' });
});

test('cron continua depois de falha e separa estados completo, parcial e falho', async () => {
  useCompanies(config, { ...config, id: 43 }, { ...config, id: 44 });
  importer.mockRejectedValueOnce(new IFoodPollingError('Aguarde antes de tentar novamente.', 429))
    .mockResolvedValueOnce({ newOrders: 2, eventsProcessed: 1, pendingEvents: 3 });
  const result = await runCron();
  expect(await result.json()).toMatchObject({
    success: false, failedCompanies: 1, partialCompanies: 1, totalNewOrders: 2, totalPendingEvents: 3, results: [
      { empresaId: 42, status: 'failed', providerStatus: 429 },
      { empresaId: 43, status: 'partial', newOrders: 2, eventsProcessed: 1, pendingEvents: 3 },
      { empresaId: 44, status: 'complete', newOrders: 0, eventsProcessed: 0, pendingEvents: 0 },
    ],
  });
  expect(importer).toHaveBeenCalledTimes(3);
});

test('somente pendência também impede o cron de marcar sucesso total', async () => {
  importer.mockResolvedValueOnce({ newOrders: 1, eventsProcessed: 0, pendingEvents: 1 });
  expect(await (await runCron()).json()).toMatchObject({
    success: false, failedCompanies: 0, partialCompanies: 1, totalNewOrders: 1, totalPendingEvents: 1,
  });
});

test('manual informa pendência sem perder a conta de pedidos já gravados', async () => {
  importer.mockResolvedValueOnce({ newOrders: 2, eventsProcessed: 0, pendingEvents: 2 });
  expect(await syncIFoodOrders()).toMatchObject({ success: false, newOrders: 2, pendingEvents: 2, error: expect.stringContaining('pendentes') });
});

test.each(['', '   ', 'loja-a,loja-b', 'loja-a loja-b'])('não autentica nem grava se o ID da loja for inválido (%p)', async merchantId => {
  const result = await saveIFoodCredentials({ clientId: 'id-qa', clientSecret: 'segredo-qa', merchantId });
  expect(result).toMatchObject({ success: false, error: expect.stringMatching(/ID válido da loja/) });
  expect(requestToken).not.toHaveBeenCalled();
  expect(query).not.toHaveBeenCalled();
});

test('grava o ID da loja sem espaços nas bordas', async () => {
  requestToken.mockResolvedValueOnce({ accessToken: 'token-novo', expiresIn: 7200 });
  expect(await saveIFoodCredentials({ clientId: 'id-qa', clientSecret: 'segredo-qa', merchantId: ' loja-qa ' }))
    .toEqual({ success: true });
  expect(query).toHaveBeenCalledWith(expect.stringContaining('ifood_merchant_id'), [
    'id-qa', 'segredo-qa', 'loja-qa', 'token-novo', null, expect.any(Date), 42,
  ]);
});

test.each(['manual', 'cron'] as const)('%s renova e repete uma vez se a primeira consulta retorna 401', async mode => {
  importer.mockRejectedValueOnce(new IFoodPollingError('Token recusado', 401))
    .mockResolvedValueOnce({ newOrders: 1, eventsProcessed: 1, pendingEvents: 0 });
  requestToken.mockResolvedValueOnce({ accessToken: 'token-novo', expiresIn: 7200 });
  if (mode === 'manual') expect(await syncIFoodOrders()).toMatchObject({ success: true, newOrders: 1 });
  else expect(await (await runCron()).json()).toMatchObject({ success: true, totalNewOrders: 1 });
  expect(requestToken).toHaveBeenCalledTimes(1);
  expect(importer.mock.calls.map(args => args.slice(0, 3))).toEqual([
    ['token-ficticio', 42, 'loja-qa'], ['token-novo', 42, 'loja-qa'],
  ]);
});

test('um segundo 401 termina a tentativa, sem renovar de novo', async () => {
  importer.mockRejectedValue(new IFoodPollingError('Token recusado', 401));
  requestToken.mockResolvedValueOnce({ accessToken: 'token-novo', expiresIn: 7200 });
  expect(await syncIFoodOrders()).toEqual({ success: false, newOrders: 0, error: 'Token recusado' });
  expect(requestToken).toHaveBeenCalledTimes(1);
  expect(importer).toHaveBeenCalledTimes(2);
});

test('falha na renovação não reconsulta com o token rejeitado', async () => {
  importer.mockRejectedValueOnce(new IFoodPollingError('Token recusado', 401));
  requestToken.mockResolvedValueOnce(null);
  expect(await syncIFoodOrders()).toMatchObject({ success: false, error: 'Falha ao renovar token' });
  expect(requestToken).toHaveBeenCalledTimes(1);
  expect(importer).toHaveBeenCalledTimes(1);
});

test('outro sincronizador já pode ter renovado, sem segunda chamada ao token', async () => {
  importer.mockRejectedValueOnce(new IFoodPollingError('Token recusado', 401));
  query.mockResolvedValueOnce({ rows: [config] })
    .mockResolvedValueOnce({ rows: [{ ...config, ifood_access_token: 'token-novo-concorrente' }] });
  expect(await syncIFoodOrders()).toMatchObject({ success: true });
  expect(requestToken).not.toHaveBeenCalled();
  expect(importer).toHaveBeenLastCalledWith('token-novo-concorrente', 42, 'loja-qa');
});

test('não troca de loja no meio da recuperação', async () => {
  importer.mockRejectedValueOnce(new IFoodPollingError('Token recusado', 401));
  query.mockResolvedValueOnce({ rows: [config] })
    .mockResolvedValueOnce({ rows: [{ ...config, ifood_merchant_id: 'outra-loja' }] });
  expect(await syncIFoodOrders()).toMatchObject({ success: false, error: expect.stringContaining('loja configurada mudou') });
  expect(requestToken).not.toHaveBeenCalled();
  expect(importer).toHaveBeenCalledTimes(1);
});

test.each([403, 429, 500])('erro %d não aciona renovação automática', async status => {
  importer.mockRejectedValueOnce(new IFoodPollingError('Falha no polling', status));
  expect(await syncIFoodOrders()).toMatchObject({ success: false, error: 'Falha no polling' });
  expect(requestToken).not.toHaveBeenCalled();
  expect(importer).toHaveBeenCalledTimes(1);
});

test('eventos que ficaram pendentes não acionam uma segunda consulta', async () => {
  importer.mockResolvedValueOnce({ newOrders: 1, eventsProcessed: 0, pendingEvents: 1 });
  expect(await syncIFoodOrders()).toMatchObject({ success: false, newOrders: 1, pendingEvents: 1 });
  expect(requestToken).not.toHaveBeenCalled();
  expect(importer).toHaveBeenCalledTimes(1);
});
