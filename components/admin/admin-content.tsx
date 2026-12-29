'use client';
import {usePathname} from 'next/navigation';

export default function AdminContent({children}:{children:React.ReactNode}){
  const inbox=usePathname()==='/admin/remarketing';
  return <main className={inbox?'min-h-dvh pt-12 max-lg:h-dvh max-lg:overflow-hidden lg:ml-64 lg:p-8 lg:min-h-screen':'min-h-screen px-4 pb-4 pt-20 lg:ml-64 lg:p-8'}>{children}</main>
}
