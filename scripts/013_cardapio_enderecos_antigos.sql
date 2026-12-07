BEGIN;

CREATE TABLE IF NOT EXISTS public_menu_slug_aliases (
    slug TEXT PRIMARY KEY,
    empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
    criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT public_menu_slug_aliases_formato
        CHECK (slug <> '' AND slug = LOWER(slug))
);

CREATE INDEX IF NOT EXISTS idx_public_menu_slug_aliases_empresa
    ON public_menu_slug_aliases (empresa_id);

COMMIT;
