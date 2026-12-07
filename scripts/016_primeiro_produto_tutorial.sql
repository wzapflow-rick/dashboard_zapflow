BEGIN;

-- Vincula somente os produtos que o tutorial salvar daqui em diante.
CREATE TABLE IF NOT EXISTS onboarding_primeiros_produtos (
    empresa_id INTEGER PRIMARY KEY REFERENCES empresas(id) ON DELETE CASCADE,
    produto_id INTEGER NOT NULL UNIQUE REFERENCES produtos(id) ON DELETE CASCADE
);

COMMIT;
