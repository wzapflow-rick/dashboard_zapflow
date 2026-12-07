BEGIN;

-- Sem retroagir: o histórico antigo não identifica quais pedidos foram quitados.
CREATE TABLE IF NOT EXISTS acertos_entregas_itens (
    empresa_id INTEGER NOT NULL,
    pedido_id INTEGER NOT NULL,
    entregador_id INTEGER NOT NULL,
    valor_comissao NUMERIC(10,2) NOT NULL CHECK (valor_comissao >= 0),
    pago_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (empresa_id, pedido_id)
);

CREATE INDEX IF NOT EXISTS idx_acertos_entregas_itens_entregador
    ON acertos_entregas_itens (empresa_id, entregador_id);

COMMIT;
