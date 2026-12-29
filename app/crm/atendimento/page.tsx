import {redirect} from 'next/navigation';
import {readCrmAccess} from '@/lib/crm-operator-session';
import InboxPage from '@/components/admin/crm-inbox';
import {CrmTeamHeader} from '@/components/admin/crm-team-header';
export default async function Atendimento(){const s=await readCrmAccess();if(!s)redirect('/crm');return <div className="min-h-screen bg-[#101713] p-3 sm:p-5"><CrmTeamHeader username={s.username}/><InboxPage operator={s.role==='operator'}/></div>}
