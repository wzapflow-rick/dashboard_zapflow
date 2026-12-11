import { updateIFoodOrderStatus } from './ifood';
import { pg } from '@/lib/postgres';
import { getIFoodConnection } from '@/lib/ifood-connection';
import { confirmIFoodOrder, dispatchIFoodOrder, readyToPickupIFood, startPreparationIFood } from '@/lib/ifood';

jest.mock('@/lib/postgres', () => ({ pg: { query: jest.fn() } }));
jest.mock('@/lib/session-server', () => ({ requireAdmin: jest.fn(async () => ({ empresaId: 42 })) }));
jest.mock('@/lib/ifood-connection', () => ({ getIFoodConnection: jest.fn() }));
jest.mock('@/lib/ifood-sync-runner', () => ({ syncConfiguredIFoodOrders: jest.fn() }));
jest.mock('@/lib/ifood', () => ({
  ...jest.requireActual('@/lib/ifood'),
  confirmIFoodOrder: jest.fn(),
  dispatchIFoodOrder: jest.fn(),
  readyToPickupIFood: jest.fn(),
  startPreparationIFood: jest.fn(),
}));

const mutations = [
  ['confirmar', confirmIFoodOrder],
  ['preparando', startPreparationIFood],
  ['pronto', readyToPickupIFood],
  ['despachado', dispatchIFoodOrder],
] as const;

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(pg.query).mockResolvedValue({ rows: [] });
  jest.mocked(getIFoodConnection).mockResolvedValue({ ok: true, accessToken: 'token-qa-ficticio', merchantId: 'loja-qa' });
  for (const [, mutate] of mutations) jest.mocked(mutate).mockResolvedValue(true);
});

test('um pedido sem vínculo local não aciona a conexão ou o iFood', async () => {
  expect(await updateIFoodOrderStatus('pedido-qa', 'confirmar')).toEqual({
    success: false, error: 'Pedido do iFood não encontrado para esta loja.',
  });
  expect(pg.query).toHaveBeenCalledWith(
    expect.stringMatching(/empresa_id = \$1 AND origem = 'ifood' AND pedido_externo_id = \$2/),
    [42, 'pedido-qa'],
  );
  expect(getIFoodConnection).not.toHaveBeenCalled();
  for (const [, mutate] of mutations) expect(mutate).not.toHaveBeenCalled();
});

test.each(mutations)('%s usa o fluxo existente apenas após confirmar o vínculo', async (status, mutate) => {
  jest.mocked(pg.query).mockResolvedValue({ rows: [{ linked: 1 }] });
  expect(await updateIFoodOrderStatus('pedido-qa', status)).toEqual({ success: true });
  expect(pg.query).toHaveBeenCalledTimes(1);
  expect(getIFoodConnection).toHaveBeenCalledWith(42);
  expect(jest.mocked(pg.query).mock.invocationCallOrder[0]).toBeLessThan(
    jest.mocked(getIFoodConnection).mock.invocationCallOrder[0],
  );
  expect(mutate).toHaveBeenCalledWith('token-qa-ficticio', 'pedido-qa');
  for (const [, other] of mutations) if (other !== mutate) expect(other).not.toHaveBeenCalled();
});

test('sem ID válido, não consulta banco ou serviço externo', async () => {
  expect(await updateIFoodOrderStatus('   ', 'confirmar')).toMatchObject({ success: false });
  expect(pg.query).not.toHaveBeenCalled();
  expect(getIFoodConnection).not.toHaveBeenCalled();
});
