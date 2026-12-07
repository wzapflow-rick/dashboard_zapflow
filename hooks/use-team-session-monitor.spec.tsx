import { act, renderHook } from '@testing-library/react';
import { useTeamSessionMonitor } from './use-team-session-monitor';
import type { User } from '@/lib/validations';

const initial: User = {
    userId: 40, empresaId: 1, role: 'gerente', source: 'usuario', onboarded: true,
    email: 'equipe@teste.invalid', nome: 'Equipe', controle_estoque: false,
};
const getStatus = global.fetch as jest.Mock;
const focus = () => act(async () => { window.dispatchEvent(new Event('focus')); });

beforeEach(() => {
    getStatus.mockReset();
    jest.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    jest.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
});

afterEach(() => jest.restoreAllMocks());

test('uma aba em uso detecta troca de cargo na verificação periódica', async () => {
    jest.useFakeTimers();
    const change = jest.fn();
    try {
        getStatus.mockResolvedValue({ ok: true, json: async () => ({ ...initial, role: 'cozinheiro' }) });
        const view = renderHook(() => useTeamSessionMonitor(initial, change));
        await act(async () => { jest.advanceTimersByTime(30_000); });
        expect(getStatus).toHaveBeenCalledWith('/api/auth/session', { cache: 'no-store', credentials: 'same-origin' });
        expect(change).toHaveBeenCalledWith('role_changed');
        view.unmount();
    } finally { jest.useRealTimers(); }
});

test('falha temporária não encerra a sessão; ao voltar e receber 401, encerra', async () => {
    const change = jest.fn();
    getStatus.mockResolvedValueOnce({ ok: false, status: 503 }).mockResolvedValueOnce({ ok: false, status: 401 });
    renderHook(() => useTeamSessionMonitor(initial, change));
    await focus();
    expect(change).not.toHaveBeenCalled();
    await focus();
    expect(change).toHaveBeenCalledWith('ended');
});

test('conta da loja não faz a verificação periódica da equipe', async () => {
    const change = jest.fn();
    renderHook(() => useTeamSessionMonitor({ ...initial, source: 'empresa' }, change));
    await focus();
    expect(getStatus).not.toHaveBeenCalled();
});
