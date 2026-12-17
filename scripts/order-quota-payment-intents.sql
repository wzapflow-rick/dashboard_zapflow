-- Apply only after the order quota cycles migration. No backfill of existing shops.
CREATE TABLE IF NOT EXISTS public.zapflash_quota_payment_intents (
  id uuid PRIMARY KEY,
  empresa_id bigint NOT NULL REFERENCES public.empresas(id),
  source_cycle_id bigint NOT NULL REFERENCES public.zapflash_order_quota_cycles(id),
  plan text NOT NULL CHECK (plan IN ('parceria', 'start', 'pro')),
  amount_cents integer NOT NULL CHECK (
    (plan = 'parceria' AND amount_cents = 2990) OR
    (plan = 'start' AND amount_cents = 7990) OR
    (plan = 'pro' AND amount_cents = 14990)
  ),
  payer_email text NOT NULL,
  provider_payment_id text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  terminal_at timestamptz,
  CHECK (completed_at IS NULL OR (terminal_at IS NOT NULL AND provider_payment_id IS NOT NULL))
);

CREATE UNIQUE INDEX IF NOT EXISTS zapflash_quota_intents_one_open_per_cycle
  ON public.zapflash_quota_payment_intents (source_cycle_id)
  WHERE terminal_at IS NULL;

