BEGIN;

ALTER TABLE pedidos
    ADD COLUMN IF NOT EXISTS cupom_checkout_id bigint,
    ADD COLUMN IF NOT EXISTS cupom_checkout_estado text;

CREATE INDEX IF NOT EXISTS idx_pedidos_cupom_pix_reservado
    ON pedidos (empresa_id, cupom_checkout_id)
    WHERE cupom_checkout_estado = 'reservado';

CREATE OR REPLACE FUNCTION aplicar_cupom_checkout() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    c record;
    reservar boolean;
    consumir boolean;
    hoje date := (CURRENT_TIMESTAMP AT TIME ZONE 'America/Sao_Paulo')::date;
BEGIN
    IF NEW.cupom_checkout_id IS NULL THEN RETURN NEW; END IF;

    IF OLD.cupom_checkout_id IS NULL THEN
        reservar := NEW.status_pagamento = 'pix_nao_iniciado';
        consumir := NOT COALESCE(reservar, FALSE);
    ELSIF OLD.cupom_checkout_estado = 'reservado' THEN
        IF NEW.status_pagamento = 'aprovado' AND NEW.status IS DISTINCT FROM 'cancelado' THEN
            UPDATE cupons SET usos_atuais = COALESCE(usos_atuais, 0) + 1,
                ativo = CASE WHEN limite_uso > 0 AND COALESCE(usos_atuais, 0) + 1 >= limite_uso THEN FALSE ELSE ativo END
             WHERE id = NEW.cupom_checkout_id AND empresa_id = NEW.empresa_id;
            NEW.cupom_checkout_estado := 'consumido';
        ELSIF NEW.status_pagamento = 'pix_reserva_liberada'
            OR (NEW.status = 'cancelado' AND OLD.status_pagamento = 'pix_nao_iniciado') THEN
            NEW.cupom_checkout_estado := 'liberado';
        END IF;
        RETURN NEW;
    ELSIF OLD.cupom_checkout_estado = 'liberado' AND NEW.status_pagamento = 'pix_reserva_renovando' THEN
        reservar := TRUE;
        consumir := FALSE;
    ELSE
        RETURN NEW;
    END IF;

    -- Serializa a última vaga entre caixas e entre pedidos novos e renovados.
    SELECT id, ativo, data_inicio, data_fim, limite_uso, usos_atuais
      INTO c FROM cupons
      WHERE id = NEW.cupom_checkout_id AND empresa_id = NEW.empresa_id FOR UPDATE;
    IF NOT FOUND OR c.ativo IS NOT TRUE OR hoje < c.data_inicio OR hoje > c.data_fim
        OR (c.limite_uso > 0 AND COALESCE(c.usos_atuais, 0) + (
            SELECT COUNT(*) FROM pedidos
             WHERE empresa_id = NEW.empresa_id AND cupom_checkout_id = NEW.cupom_checkout_id
               AND cupom_checkout_estado = 'reservado'
        ) >= c.limite_uso) THEN
        RAISE EXCEPTION 'Cupom indisponível para este pedido.' USING ERRCODE = 'ZC001';
    END IF;

    IF consumir THEN
        UPDATE cupons SET usos_atuais = COALESCE(usos_atuais, 0) + 1,
                ativo = CASE WHEN limite_uso > 0 AND COALESCE(usos_atuais, 0) + 1 >= limite_uso THEN FALSE ELSE ativo END
         WHERE id = NEW.cupom_checkout_id AND empresa_id = NEW.empresa_id;
        NEW.cupom_checkout_estado := 'consumido';
    ELSE
        NEW.cupom_checkout_estado := 'reservado';
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_pedidos_cupom_checkout ON pedidos;
CREATE TRIGGER trg_pedidos_cupom_checkout
    BEFORE UPDATE OF cupom_checkout_id, status, status_pagamento ON pedidos
    FOR EACH ROW EXECUTE FUNCTION aplicar_cupom_checkout();

CREATE OR REPLACE FUNCTION proteger_cupom_reservado() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM pedidos WHERE empresa_id = OLD.empresa_id AND cupom_checkout_id = OLD.id
          AND cupom_checkout_estado = 'reservado'
    ) THEN
        RAISE EXCEPTION 'Há pedidos com este cupom reservado. Desative em vez de excluir.' USING ERRCODE = 'ZC001';
    END IF;
    RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS trg_cupons_proteger_reserva ON cupons;
CREATE TRIGGER trg_cupons_proteger_reserva
    BEFORE DELETE ON cupons FOR EACH ROW EXECUTE FUNCTION proteger_cupom_reservado();

COMMIT;
