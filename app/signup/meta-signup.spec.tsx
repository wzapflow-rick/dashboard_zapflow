import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import SignupPageContent from './signup-content';
import { createTrialAccount } from '@/app/actions/signup-trial';
import { MetaEvents } from '@/components/meta-pixel';
import { beginQuotaStartSignup, getQuotaStartSignupStatus } from '@/app/actions/quota-start-signup';

const push = jest.fn();
let plan = 'parceria';
jest.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams({ plano: plan }),
  useRouter: () => ({ push }),
}));
jest.mock('@/app/actions/signup', () => ({ createCheckoutSession: jest.fn(), createPixCheckoutSession: jest.fn() }));
jest.mock('@/app/actions/signup-trial', () => ({ createTrialAccount: jest.fn() }));
jest.mock('@/app/actions/quota-start-signup', () => ({ beginQuotaStartSignup: jest.fn(), getQuotaStartSignupStatus: jest.fn() }));
jest.mock('@/components/meta-pixel', () => ({ MetaEvents: { completedTrial: jest.fn(), completeRegistration: jest.fn() } }));
jest.mock('@/components/ui/morphing-infinity', () => ({ MorphingInfinity: () => null }));
beforeEach(() => {
  jest.clearAllMocks();
  sessionStorage.clear();
  plan = 'parceria';
});
function fill() {
  fireEvent.change(screen.getByPlaceholderText('Seu nome'), { target: { value: 'Loja teste' } });
  fireEvent.change(screen.getByPlaceholderText('seu@email.com'), { target: { value: 'teste@example.invalid' } });
  fireEvent.change(screen.getByPlaceholderText('(11) 99999-9999'), { target: { value: '11999999999' } });
  fireEvent.change(screen.getByLabelText('Crie sua senha'), { target: { value: 'somente-teste' } });
}
it('emits conversion only after successful free-account creation', async () => {
  let resolve!: (value: any) => void;
  jest.mocked(createTrialAccount).mockImplementationOnce(() => new Promise(r => {resolve = r}));
  render(<SignupPageContent quotaTrial={false} quotaStart={false} />);
  fill();
  fireEvent.click(screen.getByRole('button', { name: 'Comecar meu teste gratis' }));
  await waitFor(() => expect(createTrialAccount).toHaveBeenCalledTimes(1));
  expect(MetaEvents.completedTrial).not.toHaveBeenCalled();
  resolve({ success: true, empresaId: 123, email: 'teste@example.invalid', nome: 'Loja teste', plano: 'parceria' });
  await waitFor(() => expect(MetaEvents.completedTrial).toHaveBeenCalledWith('trial:123'));
  expect(push).toHaveBeenCalledWith('/onboarding');
});
it('does not emit registration on failed account creation', async () => {
  jest.mocked(createTrialAccount).mockResolvedValueOnce({ success: false, error: 'Já cadastrado' });
  render(<SignupPageContent quotaTrial={false} quotaStart={false} />);
  fill();
  fireEvent.click(screen.getByRole('button', { name: 'Comecar meu teste gratis' }));
  expect(await screen.findByText('Já cadastrado')).toBeInTheDocument();
  expect(MetaEvents.completedTrial).not.toHaveBeenCalled();
  expect(push).not.toHaveBeenCalled();
});
it('does not mark a pending Pix as a completed registration', async () => {
  plan = 'start';
  jest.mocked(beginQuotaStartSignup).mockResolvedValueOnce({success: true, stage: 'pending', qr: 'pix-ficticio'});
  jest.mocked(getQuotaStartSignupStatus).mockResolvedValueOnce({success: true, stage: 'completed'});
  Object.defineProperty(crypto, 'randomUUID', {configurable:true, value: () => '11111111-1111-4111-8111-111111111111'});
  render(<SignupPageContent quotaTrial={false} quotaStart={true} />);
  fill();
  fireEvent.click(screen.getByRole('button', {name:'Gerar Pix de R$ 79,90'}));
  await waitFor(() => expect(beginQuotaStartSignup).toHaveBeenCalledTimes(1));
  expect(MetaEvents.completeRegistration).not.toHaveBeenCalled();
  fireEvent.click(await screen.findByRole('button', {name:/Conferir pagamento/i}));
  await waitFor(() => expect(MetaEvents.completeRegistration).toHaveBeenCalledTimes(1));
});
