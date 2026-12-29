import {redirect} from 'next/navigation';
import {readCrmAccess} from '@/lib/crm-operator-session';
import {CrmTeamHeader,CrmTeamBottomNav} from '@/components/admin/crm-team-header';
import Aprendizados from '@/app/admin/(protected)/remarketing/aprendizados/page';
export default async function AprendizadosEquipe(){const s=await readCrmAccess();if(!s)redirect('/crm');return <div className="min-h-dvh flex flex-col gap-3 bg-[#0e1813] px-3 pt-[max(.5rem,env(safe-area-inset-top))] pb-[max(.5rem,env(safe-area-inset-bottom))] sm:p-6"><CrmTeamHeader username={s.username}/><div className="flex-1"><Aprendizados/></div><div className="sticky bottom-2 z-10"><CrmTeamBottomNav/></div></div>}
