import { getDashboardMobileNavigation, getDashboardNavigation, isDashboardRouteActive } from './dashboard-navigation';

import { getPlanAccess } from './plan-access';

function itemNames(items: ReturnType<typeof getDashboardNavigation>['main']) {
  return items.map((item) => item.name);
}

describe('getDashboardNavigation', () => {
  it('shows inventory setup without requiring automatic stock control', () => {
    const { main, management } = getDashboardNavigation({ role: 'admin', controle_estoque: false, planFeatures: getPlanAccess('elite').features });

    expect(itemNames(main)).toEqual([
      'Visão Geral',
      'Cardápio',
      'Expedição',
      'Mesas',
      'Inteligência',
      'Clientes',
      'Marketing',
      'Insumos',
    ]);
    expect(itemNames(management)).toEqual([
      'Avaliações',
      'Usuários',
      'Acertos',
      'Relatórios',
      'Configurações',
      'Assinatura',
    ]);
  });

  it('shows inventory to an admin with inventory control enabled', () => {
    const { main } = getDashboardNavigation({ role: 'admin', controle_estoque: true });

    expect(itemNames(main)).toContain('Insumos');
  });

  it('keeps only manager routes for a manager', () => {
    const { main, management } = getDashboardNavigation({ role: 'gerente', controle_estoque: true, planFeatures: getPlanAccess('elite').features });

    expect(itemNames(main)).toEqual(['Visão Geral', 'Expedição', 'Mesas', 'Inteligência', 'Clientes']);
    expect(itemNames(management)).toEqual(['Avaliações', 'Acertos', 'Relatórios']);
  });

  it('keeps only service routes for an attendant', () => {
    const { main, management } = getDashboardNavigation({ role: 'atendente' });

    expect(itemNames(main)).toEqual(['Expedição', 'Mesas', 'Clientes']);
    expect(management).toEqual([]);
  });
  it.each([
    ['admin', true],
    ['gerente', true],
    ['atendente', false],
    ['cozinheiro', false],
    ['desconhecido', false],
    [undefined, false],
  ] as const)('alinha Inteligência no desktop, dock e atalho móvel legado para %s', (role, allowed) => {
    const user = { role, planFeatures: getPlanAccess('start').features };
    const main = getDashboardNavigation(user).main;
    const mobile = getDashboardMobileNavigation(user);
    expect(main.some(item => item.href === '/dashboard/insights')).toBe(allowed);
    expect(mobile.some(item => item.href === '/dashboard/insights')).toBe(allowed);
  });

  it('mantém a regra separada de Relatórios conforme o plano', () => {
    const { main, management } = getDashboardNavigation({
      role: 'admin', planFeatures: getPlanAccess('start').features,
    });
    expect(itemNames(main)).toContain('Inteligência');
    expect(itemNames(management)).not.toContain('Relatórios');
  });

});

describe('isDashboardRouteActive', () => {
  it('matches exact routes, nested routes, and links with query strings', () => {
    expect(isDashboardRouteActive('/dashboard/menu', '/dashboard/menu')).toBe(true);
    expect(isDashboardRouteActive('/dashboard/menu/novo', '/dashboard/menu')).toBe(true);
    expect(isDashboardRouteActive('/dashboard/marketing', '/dashboard/marketing?tab=divulgacao')).toBe(true);
  });

  it('does not mark the dashboard root active on every dashboard route', () => {
    expect(isDashboardRouteActive('/dashboard/menu', '/dashboard')).toBe(false);
  });
});
