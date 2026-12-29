import {redirect} from 'next/navigation';
import {readCrmAccess} from '@/lib/crm-operator-session';
import InboxPage from '@/components/admin/crm-inbox';
import {CrmTeamHeader,CrmTeamBottomNav} from '@/components/admin/crm-team-header';
export default async function Atendimento(){const s=await readCrmAccess();if(!s)redirect('/crm');return <div className="flex flex-col gap-2.5 h-dvh min-h-0 overflow-hidden lg:h-auto lg:min-h-screen lg:overflow-visible bg-[#0e1813] px-2.5 sm:p-5 pt-[max(.5rem,env(safe-area-inset-top))] pb-[max(.5rem,env(safe-area-inset-bottom))]"><CrmTeamHeader username={s.username}/><InboxPage operator={s.role==='operator'}/><CrmTeamBottomNav/></div>}
