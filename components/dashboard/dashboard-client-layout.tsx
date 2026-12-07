'use client';

import DashboardLayout, { SidebarProvider } from '@/components/dashboard-layout';
import { MotionProvider } from '@/components/providers/motion-provider';
import type { User } from '@/lib/validations';
import type { PlanAccess } from '@/lib/plan-access';

export default function DashboardClientLayout({
  children,
  planAccess,
  initialUser,
}: {
  children: React.ReactNode;
  planAccess: PlanAccess;
  initialUser: User;
}) {
  return (
    <MotionProvider>
      <SidebarProvider>
        <DashboardLayout planAccess={planAccess} initialUser={initialUser}>{children}</DashboardLayout>
      </SidebarProvider>
    </MotionProvider>
  );
}
