import { canAccessDashboardInsights, DASHBOARD_INSIGHTS_PATH, DASHBOARD_INSIGHTS_ROLES } from '@/lib/insights-access';
import type { LucideIcon } from 'lucide-react';
import type { PlanFeatureAccess } from '@/lib/plan-access';
import {
  CreditCard,
  DollarSign,
  Home,
  LayoutDashboard,
  LayoutGrid,
  Megaphone,
  Menu,
  PackageOpen,
  Settings,
  Sparkles,
  Star,
  Truck,
  Users,
  UtensilsCrossed,
} from 'lucide-react';

export interface DashboardNavigationItem {
  name: string;
  href: string;
  icon: LucideIcon;
  roles: readonly string[];
  feature?: keyof PlanFeatureAccess;
}

export interface DashboardNavigationUser {
  role?: string | null;
  controle_estoque?: boolean | null;
  planFeatures?: PlanFeatureAccess;
}

export const dashboardNavigationItems: DashboardNavigationItem[] = [
  { name: 'Visão Geral', href: '/dashboard', icon: LayoutDashboard, roles: ['admin', 'gerente'] },
  { name: 'Cardápio', href: '/dashboard/menu', icon: UtensilsCrossed, roles: ['admin'] },
  { name: 'Expedição', href: '/dashboard/expedition', icon: Truck, roles: ['admin', 'gerente', 'atendente', 'cozinheiro'] },
  { name: 'Mesas', href: '/dashboard/mesas', icon: LayoutGrid, roles: ['admin', 'gerente', 'atendente'] },
  { name: 'Inteligência', href: DASHBOARD_INSIGHTS_PATH, icon: Sparkles, roles: DASHBOARD_INSIGHTS_ROLES },
  { name: 'Clientes', href: '/dashboard/customers', icon: Users, roles: ['admin', 'gerente', 'atendente'] },
  { name: 'Marketing', href: '/dashboard/marketing?tab=divulgacao', icon: Megaphone, roles: ['admin'] },
  { name: 'Insumos', href: '/dashboard/insumos', icon: PackageOpen, roles: ['admin'] },
];

export const dashboardManagementItems: DashboardNavigationItem[] = [
  { name: 'Avaliações', href: '/dashboard/ratings', icon: Star, roles: ['admin', 'gerente'] },
  { name: 'Usuários', href: '/dashboard/users', icon: Users, roles: ['admin'] },
  { name: 'Acertos', href: '/dashboard/acertos', icon: DollarSign, roles: ['admin', 'gerente'] },
  { name: 'Relatórios', href: '/dashboard/reports', icon: DollarSign, roles: ['admin', 'gerente'], feature: 'performanceReports' },
  { name: 'Configurações', href: '/dashboard/settings', icon: Settings, roles: ['admin'] },
  { name: 'Assinatura', href: '/dashboard/subscription', icon: CreditCard, roles: ['admin'] },
];

const dashboardMobileNavigationItems = [
  { name: 'Início', href: '/dashboard', icon: Home },
  { name: 'Cardápio', href: '/dashboard/menu', icon: UtensilsCrossed },
  { name: 'Expedição', href: '/dashboard/expedition', icon: Truck },
  { name: 'Inteligência', href: DASHBOARD_INSIGHTS_PATH, icon: Sparkles },
  { name: 'Mais', href: '#menu', icon: Menu },
];

function canAccessItem(item: DashboardNavigationItem, user?: DashboardNavigationUser | null) {
  if (item.href === DASHBOARD_INSIGHTS_PATH && !canAccessDashboardInsights(user?.role)) return false;
  if (item.href === '/dashboard/insumos' && user?.role !== 'admin') return false;
  if (item.feature && !user?.planFeatures?.[item.feature]) return false;
  if (user?.role && user.role !== 'admin') return item.roles.includes(user.role);
  return true;
}

export function getDashboardNavigation(user?: DashboardNavigationUser | null) {
  return {
    main: dashboardNavigationItems.filter((item) => canAccessItem(item, user)),
    management: dashboardManagementItems.filter((item) => canAccessItem(item, user)),
  };
}

export function getDashboardMobileNavigation(user?: DashboardNavigationUser | null) {
  return dashboardMobileNavigationItems.filter(item =>
    item.href !== DASHBOARD_INSIGHTS_PATH || canAccessDashboardInsights(user?.role));
}

export function isDashboardRouteActive(pathname: string, href: string) {
  const hrefPathname = href.split('?')[0];

  return pathname === hrefPathname || (hrefPathname !== '/dashboard' && pathname.startsWith(`${hrefPathname}/`));
}
