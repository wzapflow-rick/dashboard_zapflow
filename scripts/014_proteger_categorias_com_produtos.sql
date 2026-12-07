BEGIN;

-- A chave composta garante que a categoria pertence à loja do produto.
CREATE UNIQUE INDEX IF NOT EXISTS idx_categorias_empresa_id_id
    ON categorias (empresa_id, id);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'produtos'::regclass
          AND conname = 'produtos_categoria_loja_fkey'
    ) THEN
        ALTER TABLE produtos
            ADD CONSTRAINT produtos_categoria_loja_fkey
            FOREIGN KEY (empresa_id, categoria_id)
            REFERENCES categorias (empresa_id, id)
            ON DELETE RESTRICT NOT VALID;
    END IF;
END
$$;

COMMIT;
