import { render, screen, fireEvent, within, waitFor } from '@testing-library/react';
import AffiliatePanel from './affiliate-panel';
import { createAffiliate, setAffiliateActive } from '@/app/actions/affiliates';
jest.mock('next/navigation', () => ({useRouter:()=>({refresh:jest.fn()})}));
jest.mock('@/app/actions/affiliates', () => ({createAffiliate:jest.fn(),setAffiliateActive:jest.fn(),initializeAffiliates:jest.fn()}));
const a = {id:'a',code:'chef-qa',name:'Chef QA',phone:'11999999999',active:true,created_at:'2026-12-28',clicks:12,visits:8};
test('lista as origens, abre lojistas e permite filtrar teste e pagante', () => {
  render(<AffiliatePanel data={{success:true,ready:true,affiliates:[a],referrals:[
    {empresaId:1,affiliateId:'a',visitId:'v',name:'Loja A',registeredAt:'2026-12-28',firstPaidAt:null,paid:false,status:'trial'},
    {empresaId:2,affiliateId:'a',visitId:'w',name:'Loja B',registeredAt:'2026-12-28',firstPaidAt:'2026-12-28',paid:true,status:'paid_active'}
  ]}}/>);
  expect(screen.getByLabelText('Link de Chef QA')).toHaveValue('https://cardapio.wzapflow.com.br/r/chef-qa');
  fireEvent.click(screen.getByRole('button',{name:/Ver lojistas indicados/}));
  expect(screen.getByText('Loja A')).toBeVisible();expect(screen.getByText('Loja B')).toBeVisible();
  fireEvent.change(screen.getByLabelText('Situação'),{target:{value:'paid_active'}});
  expect(screen.queryByText('Loja A')).not.toBeInTheDocument();expect(screen.getByText('Loja B')).toBeVisible();
});
test('cadastro envia apenas nome, telefone e código; pausar não exclui histórico',async()=>{
  jest.mocked(createAffiliate).mockResolvedValue({success:true,code:'teste'});
  jest.mocked(setAffiliateActive).mockResolvedValue({success:true});
  render(<AffiliatePanel data={{success:true,ready:true,affiliates:[a],referrals:[]}}/>);
  fireEvent.change(screen.getByLabelText('Nome'),{target:{value:'Novo QA'}});
  fireEvent.change(screen.getByLabelText('Telefone / WhatsApp'),{target:{value:'11912345678'}});
  fireEvent.change(screen.getByLabelText('Código do link (opcional)'),{target:{value:'novo-qa'}});
  fireEvent.click(screen.getByRole('button',{name:'Cadastrar'}));
  await waitFor(()=>expect(createAffiliate).toHaveBeenCalledWith({name:'Novo QA',phone:'11912345678',code:'novo-qa'}));
  await waitFor(()=>expect(screen.getByRole('button',{name:'Pausar link'})).toBeEnabled());
  fireEvent.click(screen.getByRole('button',{name:'Pausar link'}));
  await waitFor(()=>expect(setAffiliateActive).toHaveBeenCalledWith('a',false));
});
