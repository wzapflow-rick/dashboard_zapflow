import { getOnboardingStatus } from './onboarding-status';
import { getMe } from '@/lib/session-server';
import { pg } from '@/lib/postgres';

jest.mock('@/lib/postgres', () => ({
  pg: { query: jest.fn(), findOne: jest.fn() },
}));

const query = jest.mocked(pg.query);
const config = jest.mocked(pg.findOne);

function company(pagamento_integrado: boolean, aceita_dinheiro: boolean) {
  query.mockResolvedValueOnce({
    rows: [{ nome_fantasia: 'Loja QA', telefone_loja: '0000', pagamento_integrado, aceita_dinheiro }],
  } as never);
}

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(getMe).mockResolvedValue({ empresaId: 3 } as never);
  query.mockResolvedValue({ rows: [{ count: '1' }] } as never);
});

test('modo manual conclui a etapa sem credenciais nem aviso de integração', async () => {
  company(false, false);
  expect(await getOnboardingStatus()).toMatchObject({
    paymentSetup: { completed: true, description: 'Pagamento combinado com a loja' },
    completedSteps: 4,
  });
  expect(config).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

test.each([
  [{ mp_access_token: 'token-qa', mp_public_key: '   ' }, 'Pix online configurado'],
  [{ mp_access_token: 'token-qa', mp_public_key: 'chave-qa' }, 'Pix e cartão online configurados'],
])('identifica somente as opções online configuradas', async (record, description) => {
  company(true, false);
  config.mockResolvedValue(record);
  const status = await getOnboardingStatus();
  expect(status?.paymentSetup).toEqual({ completed: true, description });
  expect(JSON.stringify(status)).not.toMatch(/token-qa|chave-qa/);
  expect(fetch).not.toHaveBeenCalled();
});

test('credencial vazia deixa só dinheiro e o aviso não bloqueia o checklist', async () => {
  company(true, true);
  config.mockResolvedValue({ mp_access_token: '   ', mp_public_key: 'chave-qa' });
  expect(await getOnboardingStatus()).toMatchObject({
    paymentSetup: { completed: true, notice: { kind: 'cash_only' } },
    completedSteps: 4,
  });
});

test('sem dinheiro nem credencial, etapa pendente e aviso de checkout indisponível', async () => {
  company(true, false);
  config.mockResolvedValue(null);
  expect(await getOnboardingStatus()).toMatchObject({
    paymentSetup: { completed: false, notice: { kind: 'no_methods' } },
    completedSteps: 3,
  });
});

test.each([true, false])('erro de leitura preserva outras etapas e não dispara falso aviso (dinheiro=%s)', async cash => {
  company(true, cash);
  config.mockRejectedValue(new Error('query failed'));
  const status = await getOnboardingStatus();
  expect(status?.paymentSetup.completed).toBe(cash);
  expect(status?.paymentSetup.notice).toBeUndefined();
  expect(status?.completedSteps).toBe(cash ? 4 : 3);
});
