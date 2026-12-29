import type {Viewport} from 'next';
export const viewport:Viewport={themeColor:'#111715'};
import {redirect} from 'next/navigation';
import {readCrmAccess} from '@/lib/crm-operator-session';
import InboxPage from '@/components/admin/crm-inbox';
import {CrmTeamHeader,CrmTeamBottomNav} from '@/components/admin/crm-team-header';
export default async function Atendimento(){const s=await readCrmAccess();if(!s)redirect('/crm');return <div className="flex flex-col gap-0 lg:gap-2.5 h-dvh min-h-0 overflow-hidden lg:h-auto lg:min-h-screen lg:overflow-visible bg-[#0e1813] lg:p-5 pt-[env(safe-area-inset-top)]"><CrmTeamHeader username={s.username}/><InboxPage operator={s.role==='operator'}/><CrmTeamBottomNav/></div>}
