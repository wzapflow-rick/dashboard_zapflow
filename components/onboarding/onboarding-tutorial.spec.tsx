import { fireEvent, render, screen } from '@testing-library/react';
import OnboardingTutorial from './onboarding-tutorial';

const key = 'zapflow_onboarding_seen';

beforeEach(() => window.localStorage.clear());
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
