import { fireEvent, render, screen } from '@testing-library/react';
import { useRouter } from 'next/navigation';
import { SetupChecklist } from './setup-checklist';
import { getPaymentSetupStatus } from '@/lib/payment-setup-status';

jest.mock('next/navigation', () => ({ useRouter: jest.fn() }));

const push = jest.fn();
const store = {
  hasCompanyData: true, hasProducts: true, hasHours: false,
  hasWhatsApp: false, whatsAppStatus: 'not_configured' as const,
  totalSteps: 4, companyName: 'Loja QA',
};

beforeEach(() => {
  localStorage.clear();
  push.mockClear();
  jest.mocked(useRouter).mockReturnValue({ push } as never);
});

test('mostra pagamento manual como concluído sem afirmar que a loja cobra online', () => {
  render(<SetupChecklist initialStatus={{
    ...store, completedSteps: 3, paymentSetup: getPaymentSetupStatus(false, true, null),
  }} />);
  expect(screen.getByRole('button', { name: /Formas de pagamento Pagamento combinado com a loja/ })).toBeDisabled();
  expect(screen.queryByText('Ativar pagamentos online')).not.toBeInTheDocument();
});

test('checklist não some com a marca antiga de conclusão quando a loja perde a última forma disponível', () => {
  localStorage.setItem('zapflow_checklist_completed_v2', 'true');
  render(<SetupChecklist initialStatus={{
    ...store, completedSteps: 3, hasHours: true,
    paymentSetup: getPaymentSetupStatus(true, false, { pix: false, cartao: false }),
  }} />);
  fireEvent.click(screen.getByRole('button', { name: /Formas de pagamento Nenhuma forma disponível/ }));
  expect(push).toHaveBeenCalledWith('/dashboard/settings?section=payments');
});
