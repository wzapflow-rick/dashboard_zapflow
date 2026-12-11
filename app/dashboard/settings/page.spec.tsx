import { act, fireEvent, render, screen } from '@testing-library/react';
import { usePlanAccess } from '@/components/dashboard-layout';
import { saveBotConfig } from '@/app/actions/bot';
import { updateCompany } from '@/app/actions/company';
import { toast } from 'sonner';
import { getPlanAccess } from '@/lib/plan-access';
import SettingsPage from './page';

jest.mock('@/components/dashboard-layout', () => ({ usePlanAccess: jest.fn() }));
jest.mock('@/app/actions/auth', () => ({}));
jest.mock('@/app/actions/company', () => ({
  getCompanyDetails: jest.fn(async () => ({ id: 1, nome_fantasia: 'Loja QA' })),
  updateCompany: jest.fn(),
}));
jest.mock('@/app/actions/delivery', () => ({ getDeliveryRates: jest.fn(async () => []) }));
jest.mock('@/app/actions/security', () => ({}));
jest.mock('@/app/actions/horarios', () => ({ getHorariosFuncionamento: jest.fn(async () => ({ horarios: [] })) }));
jest.mock('@/app/actions/products', () => ({}));
jest.mock('@/app/actions/bot', () => ({
  getBotConfig: jest.fn(async () => ({ empresa_id: 1, bot_ativo: false })),
  saveBotConfig: jest.fn(),
  getCardapioLink: jest.fn(async () => 'https://qa.invalid/menu/loja-qa'),
}));
jest.mock('@/app/actions/evolution', () => ({ getInstanceStatus: jest.fn(async () => ({ state: 'close' })) }));
jest.mock('@/components/management/coupons-management', () => () => null);
jest.mock('@/components/management/loyalty-management', () => () => null);
jest.mock('@/components/management/drivers-management', () => () => null);
jest.mock('@/components/delivery/delivery-history', () => () => null);
jest.mock('@/components/management/mercadopago-connection', () => ({
  __esModule: true,
  default: ({ acceptsCash }: { acceptsCash: boolean }) => acceptsCash ? 'Dinheiro visível' : 'Dinheiro oculto',
}));
jest.mock('@/components/push-notifications-card', () => ({ PushNotificationsCard: () => null }));

test('Start abre a saudação e chega à conexão sem liberar os avisos de pedidos', async () => {
  jest.mocked(usePlanAccess).mockReturnValue(getPlanAccess('start'));
  render(<SettingsPage />);
  fireEvent.click(await screen.findByRole('button', { name: 'Bot' }));
  expect(screen.getByRole('heading', { name: 'Bot de saudação do WhatsApp' })).toBeInTheDocument();
  expect(screen.getByText(/Não conversa com o cliente/)).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Ver conexão do WhatsApp' }));
  expect(await screen.findByRole('button', { name: 'Gerar QR Code' })).toBeInTheDocument();
  expect(screen.queryByText('Receber pedidos no meu WhatsApp')).not.toBeInTheDocument();
});

test('loja nova só aparece com bot ativo depois da confirmação de que foi salvo', async () => {
  jest.mocked(usePlanAccess).mockReturnValue(getPlanAccess('start'));
  let finishSave!: (result: Awaited<ReturnType<typeof saveBotConfig>>) => void;
  jest.mocked(saveBotConfig).mockReturnValueOnce(new Promise(resolve => { finishSave = resolve; }));
  render(<SettingsPage />);
  fireEvent.click(await screen.findByRole('button', { name: 'Bot' }));
  expect(await screen.findByText('Não configurado')).toBeInTheDocument();

  const toggle = screen.getByRole('checkbox', { name: 'Ativar bot de saudação' });
  expect(toggle).not.toBeChecked();
  expect(screen.getByRole('button', { name: 'Testar saudação' })).toBeDisabled();

  fireEvent.click(toggle);
  expect(toggle).not.toBeChecked();
  expect(toggle).toBeDisabled();
  expect(saveBotConfig).toHaveBeenCalledWith(expect.objectContaining({ bot_ativo: true }));

  await act(async () => { finishSave({ success: true, id: 2 }); });
  expect(toggle).toBeChecked();
  expect(screen.getByText('Ativo')).toBeInTheDocument();
});


test('o resumo do cardápio só muda depois que a opção de dinheiro é salva', async () => {
  jest.mocked(usePlanAccess).mockReturnValue(getPlanAccess('start'));
  let finishSave!: (saved: { aceita_dinheiro: boolean }) => void;
  jest.mocked(updateCompany).mockReturnValueOnce(new Promise(resolve => { finishSave = resolve; }));
  render(<SettingsPage />);
  fireEvent.click(await screen.findByRole('button', { name: 'Pagamentos' }));
  expect(await screen.findByText('Dinheiro visível')).toBeInTheDocument();
  const toggle = screen.getByRole('checkbox', { name: 'Aceitar pagamento em dinheiro' });
  fireEvent.click(toggle);
  expect(toggle).toBeChecked();
  expect(screen.getByText('Dinheiro visível')).toBeInTheDocument();
  await act(async () => { finishSave({ aceita_dinheiro: false }); });
  expect(toggle).not.toBeChecked();
  expect(screen.getByText('Dinheiro oculto')).toBeInTheDocument();
});


test('mantém a configuração anterior e mostra a orientação quando a última opção seria removida', async () => {
  jest.mocked(usePlanAccess).mockReturnValue(getPlanAccess('start'));
  const showError = jest.spyOn(toast, 'error').mockImplementation(() => '');
  const error = 'Mantenha pelo menos uma forma de pagamento no cardápio.';
  jest.mocked(updateCompany).mockResolvedValueOnce({ success: false, error });
  try {
    render(<SettingsPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Pagamentos' }));
    const toggle = await screen.findByRole('checkbox', { name: 'Aceitar pagamento em dinheiro' });
    await act(async () => { fireEvent.click(toggle); });
    expect(toggle).toBeChecked();
    expect(screen.getByText('Dinheiro visível')).toBeInTheDocument();
    expect(showError).toHaveBeenCalledWith(error);
  } finally {
    showError.mockRestore();
  }
});
