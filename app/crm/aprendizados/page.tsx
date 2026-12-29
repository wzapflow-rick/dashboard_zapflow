import {redirect} from 'next/navigation';
import {readCrmAccess} from '@/lib/crm-operator-session';
import {CrmTeamHeader} from '@/components/admin/crm-team-header';
import Aprendizados from '@/app/admin/(protected)/remarketing/aprendizados/page';
export default async function AprendizadosEquipe(){const s=await readCrmAccess();if(!s)redirect('/crm');return <div className="min-h-screen bg-[#101713] p-4 sm:p-6"><CrmTeamHeader username={s.username}/><Aprendizados/></div>}
