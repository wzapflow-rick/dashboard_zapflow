import { getPlanAccess } from './plan-access';

test.each(['start', 'sta'])('o bot simples não libera outras automações no plano %s', plan => {
  expect(getPlanAccess(plan).features).toMatchObject({
    whatsappGreeting: true, whatsappAutomation: false, campaigns: false, coupons: true, loyalty: false,
  });
});

test.each(['parceria', 'pro', 'elite'])('preserva os recursos de WhatsApp no plano %s', plan => {
  expect(getPlanAccess(plan).features).toMatchObject({ whatsappGreeting: true, whatsappAutomation: true });
});

test('o plano iniciante segue sem bot', () => {
  expect(getPlanAccess('iniciante').features.whatsappGreeting).toBe(false);
});
