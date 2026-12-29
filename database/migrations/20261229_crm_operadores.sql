-- Acesso de equipe limitado ao CRM. Não cria usuário por padrão.
CREATE TABLE IF NOT EXISTS remarketing_crm_operadores (
 id uuid PRIMARY KEY, username text NOT NULL UNIQUE, password_hash text NOT NULL,
 active boolean NOT NULL DEFAULT true, version integer NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS remarketing_crm_login_attempts (
 key text NOT NULL, bucket bigint NOT NULL, attempts integer NOT NULL DEFAULT 1, PRIMARY KEY(key,bucket)
);
