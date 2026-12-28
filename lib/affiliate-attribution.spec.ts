import { pg } from '@/lib/postgres';
import { captureAffiliateReferral, confirmAffiliateCheckoutPaid, recordAffiliatePayment, recordAffiliateVisit, rememberAffiliateCheckout } from './affiliate-attribution';
jest.mock('@/lib/postgres', () => ({pg:{query:jest.fn()}}));
const query = jest.mocked(pg.query);
const visit = '4a3d9f56-202c-4bc8-991b-eb89380c5e96';
const token = 'c7211e1b-9b1d-4f3e-9794-0dd207c2f61e';
beforeEach(() => {jest.clearAllMocks(); query.mockResolvedValue({rows:[{id:visit}],rowCount:1} as never);});
test('links inválidos não consultam banco nem aceitam redirecionamento arbitrário', async () => {
  expect(await recordAffiliateVisit('../../https://malicious.invalid')).toBeNull();
  expect(query).not.toHaveBeenCalled();
  expect(await recordAffiliateVisit('chef-qa',visit)).toBe(visit);
  expect(query).toHaveBeenCalledWith(expect.stringContaining('active = true'),['chef-qa',visit,expect.any(String)]);
});
test('checkout conserva origem por chave opaca e nunca salva token bruto', async () => {
  await rememberAffiliateCheckout(visit,token);
  expect(query).toHaveBeenCalledWith(expect.stringContaining('ON CONFLICT (signup_key) DO NOTHING'),[expect.stringMatching(/^[0-9a-f]{64}$/),visit]);
  expect(JSON.stringify(query.mock.calls)).not.toContain(token);
  await confirmAffiliateCheckoutPaid(token);
  expect(query.mock.calls[0][1]?.[0]).toBe(query.mock.calls[1][1]?.[0]);
});
test('atribuição só em novo cadastro e não altera origem já cadastrada', async () => {
  await captureAffiliateReferral({empresaId:1,kind:'trial',visit});
  expect(query).toHaveBeenCalledWith(expect.stringContaining('ON CONFLICT (empresa_id) DO NOTHING'),[1,'trial',null,visit]);
  await captureAffiliateReferral({empresaId:2,kind:'paid_checkout',token});
  expect(query).toHaveBeenLastCalledWith(expect.stringContaining('c.confirmed_paid_at'),[2,'paid_checkout',expect.stringMatching(/^[0-9a-f]{64}$/),null]);
});
test('pagamento zero, não confirmado ou id inválido não vira conversão; retry não duplica', async () => {
  await recordAffiliatePayment(1,'pix',0);
  await recordAffiliatePayment(1,'card',null);
  await recordAffiliatePayment(-1,'card',29.9);
  expect(query).not.toHaveBeenCalled();
  await recordAffiliatePayment(1,'pix',29.9);
  expect(query).toHaveBeenCalledWith(expect.stringContaining('first_paid_at IS NULL'),[1,'pix']);
});
