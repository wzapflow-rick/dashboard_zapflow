import { fireEvent, render, screen } from '@testing-library/react';
import OnboardingTutorial from './onboarding-tutorial';
import { usePlanAccess } from '@/components/dashboard-layout';
import { getPlanAccess } from '@/lib/plan-access';

jest.mock('@/components/dashboard-layout', () => ({ usePlanAccess: jest.fn() }));
const mockPlan = jest.mocked(usePlanAccess);

const key = 'zapflow_onboarding_seen';

beforeEach(() => {
  window.localStorage.clear();
  mockPlan.mockReturnValue(getPlanAccess('start'));
});
afterEach(() => jest.restoreAllMocks());

test('primeira visita tem convite visível sem abrir o tutorial sozinha', () => {
  render(<OnboardingTutorial />);
  const button = screen.getByRole('button', { name: 'Ver tutorial' });
  expect(button).toHaveTextContent('Ver tutorial');
  expect(screen.queryByRole('heading', { name: 'Bem-vindo ao ZapFlash!' })).not.toBeInTheDocument();
  fireEvent.click(button);
  expect(screen.getByRole('heading', { name: 'Bem-vindo ao ZapFlash!' })).toBeInTheDocument();
});

test('sair do tutorial grava a visita e o botão de revisão recomeça na primeira etapa', () => {
  const view = render(<OnboardingTutorial />);
  fireEvent.click(screen.getByRole('button', { name: 'Ver tutorial' }));
  fireEvent.click(screen.getByRole('button', { name: 'Próximo' }));
  fireEvent.click(screen.getByRole('button', { name: 'Fechar tutorial' }));
  expect(window.localStorage.getItem(key)).toBe('true');

  fireEvent.click(screen.getByRole('button', { name: 'Ver tutorial novamente' }));
  expect(screen.getByRole('heading', { name: 'Bem-vindo ao ZapFlash!' })).toBeInTheDocument();
  expect(window.localStorage.getItem(key)).toBe('true');

  view.unmount();
  render(<OnboardingTutorial />);
  expect(screen.getByRole('button', { name: 'Ver tutorial novamente' })).toBeInTheDocument();
});

test('terminar o tutorial mantém o botão para rever', () => {
  render(<OnboardingTutorial />);
  fireEvent.click(screen.getByRole('button', { name: 'Ver tutorial' }));
  let next = screen.queryByRole('button', { name: 'Próximo' });
  for (let i = 0; i < 30 && next; i++) {
    fireEvent.click(next);
    next = screen.queryByRole('button', { name: 'Próximo' });
  }
  fireEvent.click(screen.getByRole('button', { name: 'Começar a usar!' }));
  expect(screen.getByRole('button', { name: 'Ver tutorial novamente' })).toBeInTheDocument();
  expect(window.localStorage.getItem(key)).toBe('true');
});

test('a pessoa consegue abrir e fechar mesmo sem acesso ao armazenamento', () => {
  for (const method of ['getItem', 'setItem'] as const) {
    jest.spyOn(Storage.prototype, method).mockImplementation(() => { throw new Error('blocked'); });
  }
  render(<OnboardingTutorial />);
  fireEvent.click(screen.getByRole('button', { name: 'Ver tutorial' }));
  fireEvent.click(screen.getByRole('button', { name: 'Pular tutorial' }));
  expect(screen.getByRole('button', { name: 'Ver tutorial novamente' })).toBeInTheDocument();
});


function walkGuide() {
  fireEvent.click(screen.getByRole('button', { name: 'Ver tutorial' }));
  const titles: string[] = [];
  const copy: string[] = [];
  for (let i = 0; i < 20; i++) {
    const heading = screen.getByRole('heading', { level: 2 });
    titles.push(heading.textContent ?? '');
    copy.push(heading.parentElement?.parentElement?.textContent ?? '');
    const next = screen.queryByRole('button', { name: 'Próximo' });
    if (!next) break;
    fireEvent.click(next);
  }
  expect(screen.getByRole('button', { name: 'Começar a usar!' })).toBeInTheDocument();
  return { titles, text: copy.join(' ') };
}

test.each(['start', 'parceria', 'pro'])('tutorial do plano %s tem cupons sem prometer fidelidade', plan => {
  mockPlan.mockReturnValue(getPlanAccess(plan));
  render(<OnboardingTutorial />);
  const { titles, text } = walkGuide();
  expect(titles).toContain('Cupons de Desconto');
  expect(titles).toContain('Configurações');
  expect(text).toMatch(/Aplicação de cupons/);
  expect(text).toMatch(/Opção de delivery ou retirada/);
  expect(text).not.toMatch(/fidelidade|pontos/i);
  fireEvent.click(screen.getByRole('button', { name: 'Anterior' }));
  expect(screen.getByRole('heading', { name: 'Base de Clientes' })).toBeInTheDocument();
});

test('tutorial do Elite preserva a etapa e as instruções de fidelidade', () => {
  mockPlan.mockReturnValue(getPlanAccess('elite'));
  render(<OnboardingTutorial />);
  const { titles, text } = walkGuide();
  expect(titles).toContain('Programa de Fidelidade');
  expect(titles).toContain('Cupons de Desconto');
  expect(text).toMatch(/Resgate de pontos de fidelidade/);
  expect(text).toMatch(/Configuração do programa de fidelidade/);
});
