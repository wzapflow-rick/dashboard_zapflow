-- Adiciona regras de etiqueta sem alterar contatos, cadências ou filas existentes.
CREATE TABLE IF NOT EXISTS remarketing_crm_etiqueta_regras (
  etiqueta_id integer PRIMARY KEY REFERENCES remarketing_etiquetas(id) ON DELETE CASCADE,
  passos jsonb NOT NULL DEFAULT '[]'::jsonb,
  ativo boolean NOT NULL DEFAULT false
);
CREATE TABLE IF NOT EXISTS remarketing_crm_etiqueta_envios (
  fila_id integer PRIMARY KEY REFERENCES remarketing_fila(id) ON DELETE CASCADE,
  etiqueta_id integer NOT NULL,
  contato_id integer NOT NULL,
  mensagem_id integer NOT NULL,
  horas integer NOT NULL
);
CREATE INDEX IF NOT EXISTS crm_etiqueta_envios_contato ON remarketing_crm_etiqueta_envios(etiqueta_id, contato_id);
