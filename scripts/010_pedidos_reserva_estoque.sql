BEGIN;

ALTER TABLE pedidos
    ADD COLUMN IF NOT EXISTS estoque_reservado jsonb;

CREATE INDEX IF NOT EXISTS idx_pedidos_estoque_reservado_ativo
    ON pedidos (empresa_id)
    WHERE estoque_reservado IS NOT NULL
      AND status NOT IN ('cancelado', 'finalizado');

COMMIT;
