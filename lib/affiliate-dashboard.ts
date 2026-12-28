export type ReferralStatus = 'trial' | 'trial_expired' | 'paid_active' | 'paid_inactive' | 'awaiting_payment' | 'removed' | 'review';

export type ReferralRow = {
  empresa_id: number;
  visit_id: string;
  affiliate_id: string;
  registered_at: string;
  signup_kind: 'trial' | 'paid_checkout';
  name: string | null;
  exists: boolean;
  active: boolean | null;
  blocked: boolean | null;
  subscription_status: string | null;
  subscription_value: number | string | null;
  expiry: string | null;
  first_paid_at: string | null;
  quota_paid: boolean;
  quota_trial: boolean;
};

export function referralStatus(row: ReferralRow, now = Date.now()): ReferralStatus {
  if (!row.exists) return 'removed';
  const expiry = row.expiry ? Date.parse(row.expiry) : NaN;
  const stopped = row.active === false || row.blocked === true ||
    ['cancelled', 'canceled', 'paused', 'expired'].includes(row.subscription_status || '') ||
    (Number.isFinite(expiry) && expiry <= now);
  const paid = Boolean(row.first_paid_at) || row.quota_paid;
  if (paid) return stopped ? 'paid_inactive' : Number.isFinite(expiry) ? 'paid_active' : 'review';
  const isTrial = row.quota_trial || (row.signup_kind === 'trial' && row.subscription_value !== null && Number(row.subscription_value) === 0);
  if (isTrial) return stopped ? 'trial_expired' : Number.isFinite(expiry) ? 'trial' : 'review';
  if (stopped) return row.signup_kind === 'trial' ? 'trial_expired' : 'awaiting_payment';
  return row.subscription_status || row.signup_kind === 'paid_checkout' ? 'awaiting_payment' : 'review';
}

export type Affiliate = {
  id: string; code: string; name: string; phone: string; active: boolean;
  created_at: string; clicks: number; visits: number;
};
export type AffiliateReferral = {
  empresaId: number; affiliateId: string; visitId: string; name: string;
  registeredAt: string; firstPaidAt: string | null; paid: boolean; status: ReferralStatus;
};

export function affiliateStats(affiliate: Affiliate, refs: AffiliateReferral[]) {
  const matched = refs.filter(r => r.affiliateId === affiliate.id);
  const paid = matched.filter(r => r.paid).length;
  return {
    registrations: matched.length,
    paid,
    paidActive: matched.filter(r => r.status === 'paid_active').length,
    trials: matched.filter(r => r.status === 'trial').length,
    inactive: matched.filter(r => ['trial_expired', 'paid_inactive', 'removed'].includes(r.status)).length,
    noSignup: Math.max(0, affiliate.visits - new Set(matched.map(r => r.visitId)).size),
  };
}
