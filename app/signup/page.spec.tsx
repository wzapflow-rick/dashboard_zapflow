import { fireEvent, render, screen } from '@testing-library/react';
import { useSearchParams } from 'next/navigation';
import SignupPage from './page';

jest.mock('next/navigation', () => ({
    useSearchParams: jest.fn(),
    useRouter: () => ({ push: jest.fn() }),
}));
jest.mock('@/app/actions/signup', () => ({
    createCheckoutSession: jest.fn(), createPixCheckoutSession: jest.fn(),
}));
jest.mock('@/app/actions/signup-trial', () => ({ createTrialAccount: jest.fn() }));
jest.mock('@/components/ui/morphing-infinity', () => ({ MorphingInfinity: () => null }));

function renderSignup(plan?: string) {
    const params = new URLSearchParams(plan ? { plano: plan } : {});
    jest.mocked(useSearchParams).mockReturnValue(params as ReturnType<typeof useSearchParams>);
    return render(<SignupPage />);
}

it('mostra cupons no plano Start selecionado por padrão', () => {
    renderSignup();
    expect(screen.getByRole('heading', { name: 'Start' })).toBeInTheDocument();
    expect(screen.getByText('Cupons de desconto')).toBeInTheDocument();
});

it('mostra cupons na oferta Parceria sem alterar o período grátis ou o preço', () => {
    renderSignup('parceria');
    expect(screen.getByText('Cupons de desconto')).toBeInTheDocument();
    expect(screen.getByText('por 30 dias')).toBeInTheDocument();
    expect(screen.getByText('Depois R$ 29,90/mes')).toBeInTheDocument();
});

it('mantém o agente de IA no Pro e apresenta os cupons como benefício herdado do Start', () => {
    renderSignup();
    fireEvent.click(screen.getByRole('button', { name: 'PRO' }));
    expect(screen.getByText('Tudo do Start +')).toBeInTheDocument();
    expect(screen.getByText('Agente de IA no WhatsApp')).toBeInTheDocument();
    expect(screen.queryByText('Cupons de desconto')).not.toBeInTheDocument();
});
