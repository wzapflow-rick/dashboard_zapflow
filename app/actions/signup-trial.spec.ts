import { createTrialAccount } from './signup-trial';
import { pg } from '@/lib/postgres';
import { createAssinatura } from '@/lib/assinaturas';
import { createQuotaTrialCompany, isOrderQuotaEnabled } from '@/lib/order-quota-enrollment';
import { after } from 'next/server';
import { sendTrialWelcomeMessage } from '@/lib/whatsapp';

jest.mock('@/lib/whatsapp', () => ({ sendTrialWelcomeMessage: jest.fn() }));
jest.mock('next/server', () => ({ after: jest.fn() }));
jest.mock('next/headers', () => ({ cookies: jest.fn(async () => ({ set: jest.fn() })) }));
jest.mock('@/lib/postgres', () => ({ pg: { list: jest.fn(), create: jest.fn() } }));
jest.mock('@/lib/assinaturas', () => ({ createAssinatura: jest.fn() }));
jest.mock('@/lib/order-quota-enrollment', () => ({ createQuotaTrialCompany: jest.fn(), isOrderQuotaEnabled: jest.fn() }));
jest.mock('@/lib/session', () => ({ encrypt: jest.fn(async () => 'session-qa') }));
jest.mock('@/lib/discord', () => ({ notifyNewCompany: jest.fn(async () => {}), notifyError: jest.fn() }));
jest.mock('bcryptjs', () => ({ __esModule: true, default: { hash: jest.fn(async () => 'hash-qa') } }));

const input = { nome: 'Loja QA', email: 'loja@example.invalid', telefone: '00123456789', password: 'teste-qa' };
beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers().setSystemTime(new Date('2026-12-27T23:00:00Z'));
  jest.mocked(pg.list).mockResolvedValue({ list: [], pageInfo: { totalRows: 0, page: 1, pageSize: 1, isFirstPage: true, isLastPage: true } });
  jest.mocked(pg.create).mockResolvedValue({ id: 71 });
  jest.mocked(isOrderQuotaEnabled).mockReturnValue(false);
});
afterEach(() => jest.useRealTimers());

test('novo cadastro legado ganha 30 dias sem cartão, sem valor e sem alterar assinatura existente', async () => {
  expect(await createTrialAccount(input)).toMatchObject({ success: true, empresaId: 71 });
  expect(createAssinatura).toHaveBeenCalledTimes(1);
  expect(createAssinatura).toHaveBeenCalledWith(expect.objectContaining({
    empresa_id: 71, valor: 0, status: 'authorized', data_inicio: '2026-12-27T23:00:00.000Z',
    data_proxima_cobranca: '2027-01-26T23:00:00.000Z', cartao_bandeira: 'TRIA',
  }));
  expect(after).toHaveBeenCalledTimes(1);
});

test('cadastro já existente não é alterado nem recebe novo trial', async () => {
  jest.mocked(pg.list).mockResolvedValueOnce({ list: [{ id: 9 }], pageInfo: { totalRows: 1, page: 1, pageSize: 1, isFirstPage: true, isLastPage: true } });
  expect(await createTrialAccount(input)).toMatchObject({ success: false });
  expect(pg.create).not.toHaveBeenCalled();
  expect(createAssinatura).not.toHaveBeenCalled();
  expect(createQuotaTrialCompany).not.toHaveBeenCalled();
});

test('modo de cotas permanece separado e não fabrica assinatura legada', async () => {
  const previous = process.env.ZAPFLASH_QUOTA_PIX_ENABLED;
  process.env.ZAPFLASH_QUOTA_PIX_ENABLED = 'true';
  try {
    jest.mocked(isOrderQuotaEnabled).mockReturnValue(true);
    jest.mocked(createQuotaTrialCompany).mockResolvedValue({ id: 72 } as never);
    expect(await createTrialAccount(input)).toMatchObject({ success: true, empresaId: 72 });
    expect(createAssinatura).not.toHaveBeenCalled();
    expect(createQuotaTrialCompany).toHaveBeenCalledTimes(1);
  } finally {
    if (previous === undefined) delete process.env.ZAPFLASH_QUOTA_PIX_ENABLED;
    else process.env.ZAPFLASH_QUOTA_PIX_ENABLED = previous;
  }
});

test('envio de boas-vindas rejeitado não invalida cadastro nem gera outra assinatura', async () => {
  jest.mocked(sendTrialWelcomeMessage).mockResolvedValue(false);
  expect(await createTrialAccount(input)).toMatchObject({ success: true, empresaId: 71 });
  const callback = jest.mocked(after).mock.calls[0][0];
  expect(typeof callback).toBe('function');
  await (callback as () => Promise<void>)();
  expect(sendTrialWelcomeMessage).toHaveBeenCalledWith(input.telefone, input.nome, input.email, false, 71);
  expect(createAssinatura).toHaveBeenCalledTimes(1);
});
