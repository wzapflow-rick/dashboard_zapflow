// Additive, deliberately independent from subscription/account creation.
export const AFFILIATE_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS public.zapflash_affiliates (
  id uuid PRIMARY KEY,
  code text NOT NULL UNIQUE CHECK (code ~ '^[a-z0-9][a-z0-9-]{2,47}$'),
  name text NOT NULL CHECK (char_length(name) BETWEEN 2 AND 120),
  phone text NOT NULL CHECK (phone ~ '^[0-9]{10,15}$'),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.zapflash_affiliate_visits (
  id uuid PRIMARY KEY,
  affiliate_id uuid NOT NULL REFERENCES public.zapflash_affiliates(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  clicks integer NOT NULL DEFAULT 1 CHECK (clicks >= 1)
);
CREATE INDEX IF NOT EXISTS zapflash_affiliate_visits_affiliate ON public.zapflash_affiliate_visits(affiliate_id);
CREATE TABLE IF NOT EXISTS public.zapflash_affiliate_checkout_refs (
  signup_key text PRIMARY KEY CHECK (signup_key ~ '^[0-9a-f]{64}$'),
  visit_id uuid NOT NULL REFERENCES public.zapflash_affiliate_visits(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  confirmed_paid_at timestamptz
);
CREATE TABLE IF NOT EXISTS public.zapflash_affiliate_referrals (
  empresa_id integer PRIMARY KEY,
  visit_id uuid NOT NULL REFERENCES public.zapflash_affiliate_visits(id),
  signup_kind text NOT NULL CHECK (signup_kind IN ('trial', 'paid_checkout')),
  registered_at timestamptz NOT NULL DEFAULT now(),
  first_paid_at timestamptz,
  first_payment_kind text CHECK (first_payment_kind IN ('pix', 'card', 'quota'))
);
CREATE INDEX IF NOT EXISTS zapflash_affiliate_referrals_visit ON public.zapflash_affiliate_referrals(visit_id);
`;
