-- Apply only after order-quota.sql, in a maintenance window. If existing normalized
-- emails collide, stop: unique-index creation will roll back this entire migration.
-- Never delete or combine existing accounts automatically.
BEGIN;
SET LOCAL lock_timeout = '3s';
CREATE UNIQUE INDEX IF NOT EXISTS zapflash_quota_empresa_email_identity
  ON public.empresas ((lower(btrim(email)))) WHERE email IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.zapflash_quota_start_signups (
  id uuid PRIMARY KEY,
  secret_hash text NOT NULL UNIQUE CHECK (length(secret_hash) = 64),
  email text NOT NULL CHECK (email = lower(btrim(email))),
  name text NOT NULL,
  phone text NOT NULL,
  password_hash text,
  amount_cents integer NOT NULL DEFAULT 7990 CHECK (amount_cents = 7990),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '1 hour',
  payment_id text UNIQUE,
  outcome text CHECK (outcome IN ('completed','cancelled','review')),
  company_id bigint REFERENCES public.empresas(id),
  CHECK ((outcome IS NULL AND password_hash IS NOT NULL) OR
         (outcome IS NOT NULL AND password_hash IS NULL)),
  CHECK (company_id IS NULL OR (outcome IS NOT NULL AND outcome = 'completed' AND payment_id IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS zapflash_quota_start_one_open_email
  ON public.zapflash_quota_start_signups(email)
  WHERE outcome IS NULL OR outcome = 'review';
-- Preserve a terminal outcome independently of later reconciliation.
ALTER TABLE public.zapflash_quota_start_signups
  ADD COLUMN IF NOT EXISTS late_approved_at timestamptz,
  ADD COLUMN IF NOT EXISTS late_reconciled_at timestamptz;
CREATE INDEX IF NOT EXISTS zapflash_quota_start_late_review_email
  ON public.zapflash_quota_start_signups(email)
  WHERE late_approved_at IS NOT NULL AND late_reconciled_at IS NULL;
COMMIT;
