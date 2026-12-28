import { affiliateStats, referralStatus, type ReferralRow } from './affiliate-dashboard';
import { affiliateCode, collectedCardAmount, codePattern } from './affiliate-attribution';

jest.mock('@/lib/postgres', () => ({ pg: { query: jest.fn() } }));
const base: ReferralRow = {
  empresa_id: 1, visit_id: 'v', affiliate_id: 'a', registered_at: '2026-12-28',
  signup_kind: 'trial', name: 'Loja QA', exists: true, active: true, blocked: false,
  subscription_status: 'authorized', subscription_value: 0, expiry: '2027-01-27T00:00:00Z',
  first_paid_at: null, quota_paid: false, quota_trial: false,
};
const now = Date.parse('2026-12-28T00:00:00Z');
test('trial autorizado gratuito não é pagamento', () => {
  expect(referralStatus(base, now)).toBe('trial');
  expect(referralStatus({...base, subscription_value: 29.9}, now)).toBe('awaiting_payment');
  expect(collectedCardAmount({charged_quantity:0,charged_amount:0})).toBe(0);
  expect(collectedCardAmount({charged_quantity:1,charged_amount:29.9})).toBe(29.9);
});
test('pagamento confirmado e situação atual são métricas distintas', () => {
  const paid = {...base, subscription_value:29.9, first_paid_at:'2026-12-28'};
  expect(referralStatus(paid, now)).toBe('paid_active');
  expect(referralStatus({...paid, subscription_status:'cancelled'}, now)).toBe('paid_inactive');
  expect(referralStatus({...base, expiry:'2026-12-27'}, now)).toBe('trial_expired');
  expect(referralStatus({...paid, exists:false}, now)).toBe('removed');
  expect(referralStatus({...base,quota_paid:true}, now)).toBe('paid_active');
});
test('aberturas, visitas, cadastros e pagamentos não se confundem', () => {
  expect(affiliateStats({id:'a',code:'nome',name:'Nome',phone:'11999999999',active:true,created_at:'',clicks:9,visits:4}, [
    {empresaId:1, affiliateId:'a', visitId:'v', name:'A', registeredAt:'', firstPaidAt:null, paid:false,status:'trial'},
    {empresaId:2, affiliateId:'a', visitId:'v', name:'B', registeredAt:'', firstPaidAt:'2026-12-28', paid:true,status:'paid_inactive'}
  ])).toEqual({registrations:2,paid:1,paidActive:0,trials:1,inactive:1,noSignup:3});
});
test('código gerado é único, válido e não contém telefone', () => {
  expect(affiliateCode('João da Cozinha')).toMatch(codePattern);
  expect(affiliateCode('João da Cozinha')).not.toBe(affiliateCode('João da Cozinha'));
});
