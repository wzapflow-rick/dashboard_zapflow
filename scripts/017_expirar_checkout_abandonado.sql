BEGIN;
SET LOCAL lock_timeout = '2s';

ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS pontos_checkout_resgatados integer;

-- Guardamos a quantidade no mesmo commit que desconta os pontos. Não inferimos
-- valores antigos pelo desconto (que pode misturar cupom e fidelidade).
CREATE OR REPLACE FUNCTION zapflash_restore_unsubmitted_checkout_points() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
BEGIN
    IF OLD.status = 'pagamento_pendente' AND NEW.status = 'cancelado'
       AND OLD.origem = 'cardapio_publico' AND OLD.payment_id IS NULL
       AND ((OLD.status_pagamento = 'pix_nao_iniciado' AND COALESCE(OLD.forma_pagamento, OLD.tipo_pagamento) = 'pix')
         OR (OLD.status_pagamento = 'cartao_nao_iniciado' AND COALESCE(OLD.forma_pagamento, OLD.tipo_pagamento) = 'cartao'))
       AND OLD.pontos_checkout_resgatados > 0 THEN
        UPDATE loyalty_points SET pontos_acumulados = COALESCE(pontos_acumulados, 0) + OLD.pontos_checkout_resgatados
          WHERE empresa_id = OLD.empresa_id AND cliente_telefone = OLD.telefone_cliente;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'Não foi possível devolver os pontos do checkout.' USING ERRCODE = 'ZL001';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_pedidos_restore_unsubmitted_points ON pedidos;
CREATE TRIGGER trg_pedidos_restore_unsubmitted_points
    BEFORE UPDATE OF status ON pedidos FOR EACH ROW
    EXECUTE FUNCTION zapflash_restore_unsubmitted_checkout_points();

CREATE OR REPLACE FUNCTION zapflash_expire_abandoned_checkout(store_id bigint) RETURNS integer
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE released integer;
BEGIN
    IF NOT pg_try_advisory_xact_lock(hashtextextended('zapflash:checkout-expiry:' || store_id, 0)) THEN
      RETURN 0;
    END IF;
    WITH candidates AS (
        SELECT p.id FROM pedidos p
        WHERE p.empresa_id = store_id AND p.origem = 'cardapio_publico'
          AND p.status = 'pagamento_pendente' AND p.payment_id IS NULL
          AND p.criado_em < CURRENT_TIMESTAMP - INTERVAL '30 minutes'
          AND ((p.status_pagamento = 'pix_nao_iniciado' AND COALESCE(p.forma_pagamento, p.tipo_pagamento) = 'pix')
            OR (p.status_pagamento = 'cartao_nao_iniciado' AND COALESCE(p.forma_pagamento, p.tipo_pagamento) = 'cartao'))
          AND (p.estoque_reservado IS NOT NULL OR p.cupom_checkout_id IS NOT NULL OR p.pontos_checkout_resgatados > 0)
          AND (p.pontos_checkout_resgatados IS NOT NULL OR p.desconto = 0)
          AND (COALESCE(p.pontos_checkout_resgatados, 0) = 0 OR EXISTS (
            SELECT 1 FROM loyalty_points l
            WHERE l.empresa_id = p.empresa_id AND l.cliente_telefone = p.telefone_cliente
          ))
        ORDER BY p.criado_em, p.id LIMIT 25 FOR UPDATE OF p SKIP LOCKED
    )
    UPDATE pedidos p SET status = 'cancelado', status_pagamento = 'checkout_expirado'
    FROM candidates c WHERE p.id = c.id AND p.empresa_id = store_id;
    GET DIAGNOSTICS released = ROW_COUNT;
    RETURN released;
END;
$$;

-- A reserva de cupom existente também vale para o novo cartão não iniciado.
CREATE OR REPLACE FUNCTION aplicar_cupom_checkout() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE
    c record;
    reservar boolean;
    consumir boolean;
    hoje date := (CURRENT_TIMESTAMP AT TIME ZONE 'America/Sao_Paulo')::date;
BEGIN
    IF NEW.cupom_checkout_id IS NULL THEN RETURN NEW; END IF;

    IF OLD.cupom_checkout_id IS NULL THEN
        reservar := NEW.status_pagamento IN ('pix_nao_iniciado', 'cartao_nao_iniciado');
        consumir := NOT COALESCE(reservar, FALSE);
    ELSIF OLD.cupom_checkout_estado = 'reservado' THEN
        IF NEW.status_pagamento = 'aprovado' AND NEW.status IS DISTINCT FROM 'cancelado' THEN
            UPDATE cupons SET usos_atuais = COALESCE(usos_atuais, 0) + 1,
                ativo = CASE WHEN limite_uso > 0 AND COALESCE(usos_atuais, 0) + 1 >= limite_uso THEN FALSE ELSE ativo END
             WHERE id = NEW.cupom_checkout_id AND empresa_id = NEW.empresa_id;
            NEW.cupom_checkout_estado := 'consumido';
        ELSIF NEW.status_pagamento = 'pix_reserva_liberada'
            OR (NEW.status = 'cancelado' AND OLD.status_pagamento IN ('pix_nao_iniciado', 'cartao_nao_iniciado')) THEN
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

COMMIT;
