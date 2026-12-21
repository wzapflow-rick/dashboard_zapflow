BEGIN;
SET LOCAL lock_timeout = '3s';

ALTER TABLE public.empresas ADD COLUMN IF NOT EXISTS notificar_insumo_whatsapp boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS public.insumos_whatsapp_destinatarios (
  empresa_id integer PRIMARY KEY REFERENCES public.empresas(id) ON DELETE CASCADE,
  telefone text NOT NULL CHECK (telefone ~ '^55[1-9][0-9]{9,10}$')
);

ALTER TABLE public.insumos
  ADD COLUMN IF NOT EXISTS alerta_baixa_geracao bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS alerta_baixa_estado text,
  ADD COLUMN IF NOT EXISTS alerta_baixa_em timestamptz;

-- A mesma alteração que consome/repõe o saldo enfileira/rearma o aviso.
-- Não dispara retrospectivamente para todos os insumos que já estão abaixo do mínimo.
CREATE OR REPLACE FUNCTION public.zapflash_marcar_alerta_insumo()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $alerta$
DECLARE
  ja_estava_baixo boolean := false;
BEGIN
  IF NOT COALESCE(NEW.ativo, true) OR NEW.quantidade_atual IS NULL
    OR COALESCE(NEW.estoque_minimo, 0) <= 0 OR NEW.quantidade_atual > NEW.estoque_minimo THEN
    NEW.alerta_baixa_estado := NULL;
    NEW.alerta_baixa_em := NULL;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    ja_estava_baixo := COALESCE(OLD.ativo, true) AND COALESCE(OLD.estoque_minimo, 0) > 0
      AND COALESCE(OLD.quantidade_atual <= OLD.estoque_minimo, false);
  END IF;
  IF NOT ja_estava_baixo AND EXISTS (
    SELECT 1 FROM public.empresas e
    JOIN public.insumos_whatsapp_destinatarios d ON d.empresa_id = e.id
    WHERE e.id = NEW.empresa_id
      AND e.notificar_insumo_whatsapp AND e.controle_estoque
      AND COALESCE(e.ativo, true)
  ) THEN
    NEW.alerta_baixa_geracao := NEW.alerta_baixa_geracao + 1;
    NEW.alerta_baixa_estado := 'pendente';
    NEW.alerta_baixa_em := clock_timestamp();
  END IF;
  RETURN NEW;
END;
$alerta$;

DROP TRIGGER IF EXISTS trg_insumos_alerta_baixa ON public.insumos;
CREATE TRIGGER trg_insumos_alerta_baixa
BEFORE INSERT OR UPDATE OF quantidade_atual, estoque_minimo, ativo ON public.insumos
FOR EACH ROW EXECUTE FUNCTION public.zapflash_marcar_alerta_insumo();

CREATE INDEX IF NOT EXISTS idx_insumos_alerta_baixa_pendente
  ON public.insumos (alerta_baixa_em, id) WHERE alerta_baixa_estado = 'pendente';
COMMIT;
