import React from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import { getPendingOrderIds } from '@/app/actions/orders';
import { toast } from 'sonner';
import { Header } from './header';

jest.mock('@/app/actions/orders', () => ({ getPendingOrderIds: jest.fn() }));
jest.mock('@/app/actions/auth', () => ({
  getMe: jest.fn(async () => ({ role: 'cozinheiro' })),
  getEmpresaData: jest.fn(async () => ({})),
}));
jest.mock('@/app/actions/notifications', () => ({
  getNotifications: jest.fn(async () => ({ notifications: [] })),
}));
jest.mock('./loja-toggle', () => ({ LojaToggle: () => null }));
jest.mock('./whatsapp-status-badge', () => ({ WhatsappStatusBadge: () => null }));
jest.mock('@/components/ui/morphing-infinity', () => ({ MorphingInfinity: () => null }));
jest.mock('next-themes', () => ({ useTheme: () => ({ theme: 'light' }) }));
jest.mock('sonner', () => ({ toast: { success: jest.fn() } }));

const pending = jest.mocked(getPendingOrderIds);
const sw = new EventTarget();
const push = () => sw.dispatchEvent(new MessageEvent('message', {
  data: { type: 'PUSH_RECEIVED', payload: { tag: 'pedido-10', title: 'Novo pedido #10' } },
}));
const poll = () => act(async () => { await jest.advanceTimersByTimeAsync(15000); });

beforeEach(() => {
  jest.useFakeTimers();
  jest.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: sw });
  pending.mockReset().mockResolvedValue([]);
  jest.mocked(toast.success).mockClear();
});

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(navigator, 'serviceWorker');
  jest.restoreAllMocks();
  jest.useRealTimers();
});

test('avisa uma vez quando chega o primeiro pedido com o painel vazio, mesmo com push e polling', async () => {
  await act(async () => { render(<Header />); });
  expect(toast.success).not.toHaveBeenCalled();

  pending.mockResolvedValue([10]);
  await act(async () => { push(); push(); });
  await poll();
  expect(screen.getByText('1 pendente')).toBeInTheDocument();
  expect(toast.success).toHaveBeenCalledTimes(1);
  expect(toast.success).toHaveBeenCalledWith('Chegou um novo pedido!');
});

test('recarregar com pedidos antigos não avisa; falhas não reiniciam a leitura', async () => {
  pending.mockResolvedValue([10]);
  await act(async () => { render(<Header />); });
  expect(screen.getByText('1 pendente')).toBeInTheDocument();
  expect(toast.success).not.toHaveBeenCalled();

  pending.mockResolvedValueOnce(null);
  await poll();
  expect(screen.getByText('1 pendente')).toBeInTheDocument();

  pending.mockResolvedValue([12, 11, 10]);
  await poll();
  expect(screen.getByText('3 pendentes')).toBeInTheDocument();
  expect(toast.success).toHaveBeenCalledTimes(1);
  expect(toast.success).toHaveBeenCalledWith('Chegaram 2 novos pedidos!');
});

test('a primeira leitura com erro não é considerada um painel vazio', async () => {
  pending.mockRejectedValueOnce(new Error('Rede indisponível'));
  await act(async () => { render(<Header />); });
  pending.mockResolvedValue([10]);
  await poll();
  expect(screen.getByText('1 pendente')).toBeInTheDocument();
  expect(toast.success).not.toHaveBeenCalled();
});

test('offline não consulta nem avisa; ao reconectar usa o resultado do servidor', async () => {
  const online = jest.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  await act(async () => { render(<Header />); });
  await poll();
  expect(pending).not.toHaveBeenCalled();
  expect(toast.success).not.toHaveBeenCalled();

  online.mockReturnValue(true);
  await act(async () => { window.dispatchEvent(new Event('online')); });
  pending.mockResolvedValue([10]);
  await poll();
  expect(toast.success).toHaveBeenCalledTimes(1);
});
