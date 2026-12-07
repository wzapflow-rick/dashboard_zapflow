export const DASHBOARD_INSIGHTS_PATH = '/dashboard/insights';
export const DASHBOARD_INSIGHTS_ROLES: readonly string[] = ['admin', 'gerente'];

export function canAccessDashboardInsights(role?: string | null): boolean {
  return typeof role === 'string' && DASHBOARD_INSIGHTS_ROLES.includes(role);
}

export function isDashboardInsightsPath(pathname: string): boolean {
  return pathname === DASHBOARD_INSIGHTS_PATH || pathname.startsWith(`${DASHBOARD_INSIGHTS_PATH}/`);
}
