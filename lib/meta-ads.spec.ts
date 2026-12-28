import { disableMetaPixel, enableMetaPixel, META_PIXEL_ID, saveMarketingConsent, trackMetaCustom, trackMetaEvent, trackMetaPageView } from './meta-ads';

const fbq = jest.fn();
beforeEach(() => {
  window.history.replaceState({}, '', '/signup');
  (window as any).fbq = fbq;
  saveMarketingConsent('denied');
  sessionStorage.clear();
  fbq.mockClear();
});
afterEach(() => disableMetaPixel());

it('does not send data before marketing approval and uses only the requested pixel', () => {
  expect(enableMetaPixel()).toBe(false);
  trackMetaPageView('/signup');
  trackMetaEvent('CompleteRegistration', 'example');
  expect(fbq).not.toHaveBeenCalled();
  saveMarketingConsent('granted');
  trackMetaPageView('/signup');
  trackMetaPageView('/signup');
  expect(fbq.mock.calls.filter(a => a[0] === 'trackSingle')).toEqual([['trackSingle', META_PIXEL_ID, 'PageView']]);
});
it('sends completed registration/trial once, with no email, phone or name', () => {
  saveMarketingConsent('granted');
  trackMetaEvent('CompleteRegistration', 'trial-1');
  trackMetaEvent('CompleteRegistration', 'trial-1');
  trackMetaEvent('StartTrial', 'trial-1');
  expect(fbq.mock.calls.filter(a => a[0] === 'trackSingle')).toEqual([
    ['trackSingle', META_PIXEL_ID, 'CompleteRegistration', {}],
    ['trackSingle', META_PIXEL_ID, 'StartTrial', {}],
  ]);
});
it('never sends on private/token routes or after revocation', () => {
  saveMarketingConsent('granted');
  window.history.replaceState({}, '', '/ativar/private-token');
  trackMetaPageView('/ativar/private-token');
  trackMetaEvent('CompleteRegistration', 'not-public');
  expect(fbq).not.toHaveBeenCalled();
  window.history.replaceState({}, '', '/signup');
  trackMetaPageView('/signup');
  saveMarketingConsent('denied');
  trackMetaEvent('CompleteRegistration', 'revoked');
  expect(fbq.mock.calls.filter(a => a[0] === 'trackSingle')).toEqual([['trackSingle', META_PIXEL_ID, 'PageView']]);
});
it('does not mislabel a demonstration as a registration', () => {
  saveMarketingConsent('granted');
  trackMetaCustom('DemoCompleted');
  expect(fbq.mock.calls.filter(a => a[0] === 'trackSingleCustom')).toEqual([['trackSingleCustom', META_PIXEL_ID, 'DemoCompleted', {}]]);
  expect(fbq.mock.calls.some(a => a[2] === 'CompleteRegistration')).toBe(false);
});
