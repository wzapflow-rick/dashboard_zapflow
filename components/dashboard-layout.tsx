'use client';

import React, { createContext, useContext, useState, useCallback } from 'react';
import type { User } from '@/lib/validations';
import { useTeamSessionMonitor } from '@/hooks/use-team-session-monitor';
import type { PlanAccess } from '@/lib/plan-access';
import { getPlanAccess } from '@/lib/plan-access';
import { AppSidebar } from './layout/app-sidebar';
import { cn } from '@/lib/utils';
import { Header } from './layout/header';
import { DashboardDock } from './layout/dashboard-dock';
import { PaymentAlert } from './dashboard/payment-alert';
import { TrialWarningBanner } from './dashboard/trial-warning-banner';
import { OfflineIndicator } from './offline-indicator';
import { InstallPrompt } from './install-prompt';
import { RefreshCw, AlertTriangle } from 'lucide-react';
import { Component, ReactNode, ErrorInfo } from 'react';

// Error Boundary para capturar erros nos componentes filhos
interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

class DashboardErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('[v0] Dashboard Error Boundary caught error:', error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex items-center justify-center p-8 min-h-[400px]">
          <div className="text-center max-w-md">
            <AlertTriangle className="size-12 text-amber-500 mx-auto mb-4" />
            <h3 className="text-lg font-bold text-slate-900 dark:text-white mb-2">
              Erro ao carregar conteudo
            </h3>
            <p className="text-slate-600 dark:text-slate-400 mb-4 text-sm">
              {this.state.error?.message || 'Ocorreu um erro inesperado'}
            </p>
            <button
              onClick={() => window.location.reload()}
              className="px-4 py-2 bg-primary text-white rounded-lg text-sm font-medium hover:bg-primary/90 transition-colors flex items-center gap-2 mx-auto"
            >
              <RefreshCw className="size-4" />
              Recarregar
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

interface SidebarContextType {
  isOpen: boolean;
  setIsOpen: (open: boolean) => void;
}

const SidebarContext = createContext<SidebarContextType | undefined>(undefined);
const PlanAccessContext = createContext<PlanAccess>(getPlanAccess('iniciante'));

export function usePlanAccess() {
  return useContext(PlanAccessContext);
}

export function SidebarProvider({ children }: { children: React.ReactNode }) {
  const [isOpen, setIsOpen] = useState(true);
  return (
    <SidebarContext.Provider value={{ isOpen, setIsOpen }}>
      {children}
    </SidebarContext.Provider>
  );
}

export function useSidebar() {
  const context = useContext(SidebarContext);
  if (!context) throw new Error('useSidebar must be used within SidebarProvider');
  return context;
}

export default function DashboardLayout({
  children,
  planAccess,
  initialUser,
}: {
  children: React.ReactNode;
  planAccess: PlanAccess;
  initialUser: User & { dataInicio?: string; created_at?: string };
}) {
  const { isOpen, setIsOpen } = useSidebar();
  const [checkingNewSession, setCheckingNewSession] = useState(false);
  const user = {
    ...initialUser,
    plan: planAccess.plan,
    isTestAccount: planAccess.isTestAccount,
    planFeatures: planAccess.features,
  };

  const handleSessionChange = useCallback((state: 'ended' | 'role_changed') => {
    setCheckingNewSession(true);
    if (state === 'ended') window.location.replace('/login');
    else window.location.reload();
  }, []);
  useTeamSessionMonitor(initialUser, handleSessionChange);

  if (checkingNewSession) {
    return <p role="status" className="p-6">Atualizando seu acesso ao painel…</p>;
  }

  const isCozinheiro = user.role === 'cozinheiro';

  return (
    <PlanAccessContext.Provider value={planAccess}>
    <div className="flex min-h-screen bg-background-light dark:bg-[#09090b]">
      {!isCozinheiro && (
        <AppSidebar user={user} collapsed={!isOpen} onToggle={() => setIsOpen(!isOpen)} />
      )}

      <main className="flex min-h-screen min-w-0 flex-1 flex-col">
        <Header />
        <div className="min-w-0 flex-1 p-4 pb-32 sm:p-6 sm:pb-36 lg:p-8 dark:bg-[#09090b]">
          {user?.empresaId && <PaymentAlert empresaId={user.empresaId} />}
          {user && (
            <TrialWarningBanner 
              plano={planAccess.plan} 
              dataInicio={user.dataInicio || user.created_at} 
              empresaId={user.empresaId} 
            />
          )}
          <DashboardErrorBoundary>
            {children}
          </DashboardErrorBoundary>
        </div>
      </main>

      <div className={cn(!isCozinheiro && 'lg:hidden')}>
        <DashboardDock user={user} />
      </div>

      {/* Indicador global de status offline */}
      <OfflineIndicator className="bottom-28 lg:bottom-4" />

      {/* Banner de instalacao do PWA - so aparece apos login */}
      <InstallPrompt />
    </div>
  </PlanAccessContext.Provider>
  );
}
