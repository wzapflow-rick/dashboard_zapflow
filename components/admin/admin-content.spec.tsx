import {render,screen} from '@testing-library/react';
import {usePathname} from 'next/navigation';
import AdminContent from './admin-content';

jest.mock('next/navigation',()=>({usePathname:jest.fn()}));

test('CRM inbox owns the available mobile viewport instead of inheriting large Admin padding',()=>{
  (usePathname as jest.Mock).mockReturnValue('/admin/remarketing');
  render(<AdminContent><div>CRM</div></AdminContent>);
  const main=screen.getByRole('main');
  expect(main).toHaveClass('pt-12','max-lg:h-dvh','max-lg:overflow-hidden');
  expect(main).not.toHaveClass('px-4','pt-20');
});
test.each(['/admin/dashboard','/admin/remarketing/etiquetas'])('other Admin pages keep their usual scroll and spacing: %s',(path)=>{
  (usePathname as jest.Mock).mockReturnValue(path);
  render(<AdminContent><div>Admin</div></AdminContent>);
  const main=screen.getByRole('main');
  expect(main).toHaveClass('px-4','pt-20');
  expect(main).not.toHaveClass('max-lg:overflow-hidden');
});
