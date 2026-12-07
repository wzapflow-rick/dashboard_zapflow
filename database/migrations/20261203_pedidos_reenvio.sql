-- Aplicar antes de publicar o código que protege contra reenvio de pedidos.
-- Os pedidos existentes não são modificados.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

ALTER TABLE public.pedidos
    ADD COLUMN IF NOT EXISTS chave_reenvio uuid,
    ADD COLUMN IF NOT EXISTS hash_reenvio text;

CREATE UNIQUE INDEX IF NOT EXISTS pedidos_empresa_chave_reenvio_uidx
    ON public.pedidos (empresa_id, chave_reenvio)
    WHERE chave_reenvio IS NOT NULL;

COMMIT;
