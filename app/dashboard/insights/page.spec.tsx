import { redirect } from 'next/navigation';
import { getMe } from '@/lib/session-server';
import InsightsPage from './page';

jest.mock('next/navigation', () => ({
  redirect: jest.fn((path: string) => { throw new Error(path); }),
}));
jest.mock('@/lib/session-server', () => ({ getMe: jest.fn() }));
jest.mock('@/components/insights/zapflow-insights-client', () => ({ ZapflowInsightsClient: () => null }));

beforeEach(() => jest.clearAllMocks());

test.each(['admin', 'gerente'])('a página renderiza para %s autenticado', async role => {
  (getMe as jest.Mock).mockResolvedValue({ empresaId: 42, role });
  expect(await InsightsPage()).toBeTruthy();
  expect(redirect).not.toHaveBeenCalled();
});

test.each(['atendente', 'cozinheiro'])('a página redireciona o perfil %s', async role => {
  (getMe as jest.Mock).mockResolvedValue({ empresaId: 42, role });
  await expect(InsightsPage()).rejects.toThrow('/dashboard/expedition');
});

test('a página exige sessão vinculada à loja', async () => {
  (getMe as jest.Mock).mockResolvedValue({ role: 'admin' });
  await expect(InsightsPage()).rejects.toThrow('/login');
});
