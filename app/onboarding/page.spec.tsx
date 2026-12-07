import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { getOnboardingCompany, updateCompany } from '@/app/actions/company';
import { getOnboardingFirstProduct, saveOnboardingFirstProduct } from '@/app/actions/onboarding-product';
import OnboardingPage from './page';

jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn() }), useSearchParams: () => ({ get: () => null }) }));
jest.mock('@/app/actions/auth', () => ({ updateOnboarding: jest.fn() }));
jest.mock('@/app/actions/horarios', () => ({ saveHorariosFuncionamento: jest.fn() }));
jest.mock('@/app/actions/company', () => ({ getOnboardingCompany: jest.fn(), updateCompany: jest.fn() }));
jest.mock('@/app/actions/onboarding-product', () => ({ getOnboardingFirstProduct: jest.fn(), saveOnboardingFirstProduct: jest.fn() }));
jest.mock('sonner', () => ({ toast: { error: jest.fn(), success: jest.fn() } }));
jest.mock('motion/react', () => ({
    AnimatePresence: ({ children }: React.PropsWithChildren) => children,
    motion: {
        div: ({ initial, animate, exit, transition, ...props }: Record<string, unknown>) => React.createElement('div', props),
        aside: ({ initial, animate, exit, transition, ...props }: Record<string, unknown>) => React.createElement('aside', props),
    },
}));

beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(getOnboardingCompany).mockResolvedValue({ id: 1, nome_fantasia: 'Loja QA', nincho: '', planos: 'start' });
    jest.mocked(updateCompany).mockResolvedValue({ success: true });
});

test('voltar após salvar preserva a categoria e permite editar o primeiro produto', async () => {
    jest.mocked(getOnboardingFirstProduct).mockResolvedValue(null);
    jest.mocked(saveOnboardingFirstProduct)
        .mockResolvedValueOnce({ success: true, id: 11, created: true })
        .mockResolvedValueOnce({ success: true, id: 11, created: false });
    render(<OnboardingPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Continuar' }));
    fireEvent.change(await screen.findByPlaceholderText('Ex.: X-Burger da casa'), { target: { value: 'Sanduíche QA' } });
    fireEvent.change(screen.getByPlaceholderText('29,90'), { target: { value: '12,50' } });
    fireEvent.click(screen.getByRole('button', { name: 'Adicionar produto' }));
    expect(await screen.findByText('Quando sua loja atende?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Voltar' }));
    fireEvent.change(screen.getByPlaceholderText('29,90'), { target: { value: '15,00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar produto' }));
    await waitFor(() => expect(saveOnboardingFirstProduct).toHaveBeenLastCalledWith({
        nome: 'Sanduíche QA', preco: 15, descricao: '', categoria: 'Mais pedidos',
    }));
});

test('depois de recarregar o tutorial mostra os dados já salvos e pular não grava', async () => {
    jest.mocked(getOnboardingFirstProduct).mockResolvedValue({
        nome: 'Sanduíche QA', preco: '15,00', descricao: 'Teste', categoria: 'Minha categoria',
    });
    render(<OnboardingPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Continuar' }));
    expect(await screen.findByDisplayValue('Sanduíche QA')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Minha categoria')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Adicionar depois' }));
    expect(await screen.findByText('Quando sua loja atende?')).toBeInTheDocument();
    expect(saveOnboardingFirstProduct).not.toHaveBeenCalled();
});
