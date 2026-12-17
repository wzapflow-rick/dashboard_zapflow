import { redirect } from 'next/navigation';
import { getAdminSession } from '@/app/actions/admin-auth';
import AdminSidebar from '@/components/admin/admin-sidebar';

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
    <div className="min-h-screen bg-[#09090b]">
      <AdminSidebar username={session.username} />
      <main className="min-h-screen px-4 pb-4 pt-20 lg:ml-64 lg:p-8">
        {children}
      </main>
    </div>
  );
}
