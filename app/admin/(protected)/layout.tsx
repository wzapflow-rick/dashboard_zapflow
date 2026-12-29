import { redirect } from 'next/navigation';
import { getAdminSession } from '@/app/actions/admin-auth';
import AdminSidebar from '@/components/admin/admin-sidebar';
import AdminContent from '@/components/admin/admin-content';

export default async function AdminProtectedLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await getAdminSession();

  if (!session) {
    redirect('/admin');
  }

  return (
    <div className="min-h-dvh bg-[#09090b]">
      <AdminSidebar username={session.username} />
      <AdminContent>
        {children}
      </AdminContent>
    </div>
  );
}
