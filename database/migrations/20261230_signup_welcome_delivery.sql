-- A welcome is attempted once per company. No phone, text or provider payload
-- is stored. Reconcile processing/uncertain rows before any manual resend.
CREATE TABLE IF NOT EXISTS signup_welcome_delivery (
    empresa_id bigint PRIMARY KEY,
    kind text NOT NULL CHECK (kind IN ('trial', 'paid')),
    status text NOT NULL CHECK (status IN ('processing', 'accepted', 'failed', 'uncertain')),
    reason text NOT NULL,
    http_status integer,
    created_at timestamptz NOT NULL DEFAULT NOW(),
    updated_at timestamptz NOT NULL DEFAULT NOW()
);
