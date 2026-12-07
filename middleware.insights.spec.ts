/** @jest-environment node */
import type { NextRequest } from 'next/server';
import { resolveDashboardSession } from './lib/dashboard-session';
import { middleware } from './middleware';

jest.mock('next/server', () => ({
  NextResponse: {
    next: () => ({ headers: { get: (name: string) => name === 'x-middleware-next' ? '1' : null } }),
    redirect: (url: URL) => ({ headers: { get: (name: string) => name === 'location' ? url.href : null } }),
  },
}));
jest.mock('./lib/dashboard-session', () => ({ resolveDashboardSession: jest.fn() }));

const readSession = resolveDashboardSession as jest.Mock;
const route = (path = '/dashboard/insights') => ({ nextUrl: new URL(`https://teste.invalid${path}`), cookies: { get: () => ({ value: 'sessao-de-teste' }) } }) as unknown as NextRequest;

describe('autorização da rota Inteligência', () => {
  it.each(['admin', 'gerente'])('permite %s', async role => {
    readSession.mockResolvedValue({ role, empresaId: 42, onboarded: true });
    expect((await middleware(route())).headers.get('x-middleware-next')).toBe('1');
  });

  it.each(['atendente', 'cozinheiro', 'desconhecido'])('não permite %s', async role => {
    readSession.mockResolvedValue({ role, empresaId: 42, onboarded: true });
    for (const path of ['/dashboard/insights', '/dashboard/insights/']) {
      expect((await middleware(route(path))).headers.get('location')).toBe('https://teste.invalid/dashboard/expedition');
    }
  });

  it('mantém login e onboarding como condições de entrada', async () => {
    readSession.mockResolvedValueOnce(null).mockResolvedValueOnce({ role: 'admin', empresaId: 42, onboarded: false });
    expect(new URL((await middleware(route())).headers.get('location')!).pathname).toBe('/login');
    expect(new URL((await middleware(route())).headers.get('location')!).pathname).toBe('/onboarding');
  });
});
