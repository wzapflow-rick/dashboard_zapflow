import { fireEvent, render, screen } from '@testing-library/react';
import ResetPasswordPage from './page';
import { completePasswordRecovery } from '@/app/actions/password-recovery';

jest.mock('@/app/actions/password-recovery', () => ({ completePasswordRecovery: jest.fn() }));

afterEach(() => {
    window.history.replaceState(null, '', '/');
    jest.clearAllMocks();
});

test('retira o token da barra e só envia com as duas senhas iguais', async () => {
    const token = 'a'.repeat(43);
    window.history.replaceState(null, '', '/reset-password#token=' + token);
    (completePasswordRecovery as jest.Mock).mockResolvedValue({ state: 'updated' });
    render(<ResetPasswordPage />);
    expect(window.location.hash).toBe('');
    const password = screen.getByLabelText('Nova senha', { exact: true });
    const confirmation = screen.getByLabelText('Confirme a nova senha');
    fireEvent.change(password, { target: { value: 'Senha fictícia A' } });
    fireEvent.change(confirmation, { target: { value: 'Senha fictícia B' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar nova senha' }));
    expect(screen.getByText('As senhas não coincidem.')).toBeVisible();
    expect(completePasswordRecovery).not.toHaveBeenCalled();
    fireEvent.change(confirmation, { target: { value: 'Senha fictícia A' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar nova senha' }));
    expect(await screen.findByText(/Senha atualizada/)).toBeVisible();
    expect(completePasswordRecovery).toHaveBeenCalledWith(token, 'Senha fictícia A');
});

test('oferece solicitar novo link se a URL não tem token', async () => {
    render(<ResetPasswordPage />);
    expect(await screen.findByRole('link', { name: 'Peça um novo link.' })).toHaveAttribute('href', '/forgot-password');
});
