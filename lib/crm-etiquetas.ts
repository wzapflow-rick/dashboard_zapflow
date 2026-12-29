import { pg } from '@/lib/postgres';
import { aplicarRodapeOptOut, motivoBloqueioEnvio, DESCRICAO_MOTIVO_BLOQUEIO, type ContatoElegibilidade } from '@/lib/crm-consentimento';

export type PassoEtiqueta = { mensagem_id: number; horas: number; modo: 'auto' | 'aprovacao' };
export type RegraEtiqueta = { etiqueta_id: number; passos: PassoEtiqueta[]; ativo: boolean };
type Client = Awaited<ReturnType<typeof pg.getClient>>;
type Contato = ContatoElegibilidade & { id: number; nome: string | null; telefone: string };

export const SCHEMA_ETIQUETAS_CRM = `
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
`;

export async function esquemaDisponivel(client: Pick<Client, 'query'>) {
  const { rows } = await client.query<{ ok: boolean }>(
    "SELECT to_regclass('remarketing_crm_etiqueta_regras') IS NOT NULL AND to_regclass('remarketing_crm_etiqueta_envios') IS NOT NULL AS ok"
  );
  return rows[0]?.ok === true;
}

export async function transacaoCRM<T>(fn: (client: Client) => Promise<T>): Promise<T> {
  const client = await pg.getClient();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally { client.release(); }
}

export function validarPassos(passos: PassoEtiqueta[]) {
  if (!Array.isArray(passos) || passos.length > 10) throw new Error('Use até 10 mensagens por etiqueta.');
  const seen = new Set<string>();
  for (const p of passos) {
    if (!Number.isSafeInteger(p.mensagem_id) || p.mensagem_id < 1 ||
        !Number.isSafeInteger(p.horas) || p.horas < 0 || p.horas > 8760 ||
        !['auto', 'aprovacao'].includes(p.modo)) throw new Error('Configure uma mensagem, prazo e modo válidos.');
    const key = `${p.mensagem_id}:${p.horas}`;
    if (seen.has(key)) throw new Error('Não repita a mesma mensagem no mesmo horário.');
    seen.add(key);
  }
}

export function renderizarEtiqueta(texto: string, contato: Contato) {
  const mensagem = texto.replace(/\{\{\s*nome\s*\}\}/gi, () => contato.nome || 'tudo bem')
    .replace(/\{\{\s*telefone\s*\}\}/gi, () => contato.telefone || '');
  if (/\{\{[^}]+\}\}/.test(mensagem)) throw new Error('O modelo contém uma variável incompatível com etiquetas.');
  return aplicarRodapeOptOut(mensagem, contato.estagio);
}

export async function cancelarEnviosEtiqueta(client: Client, etiquetaId: number, contatoId?: number) {
  if (!await esquemaDisponivel(client)) return;
  await client.query(`
    UPDATE remarketing_fila f SET status='cancelado', erro='Automação da etiqueta cancelada'
      FROM remarketing_crm_etiqueta_envios e
      WHERE f.id=e.fila_id AND e.etiqueta_id=$1
        AND ($2::integer IS NULL OR e.contato_id=$2)
        AND (f.status IN ('pendente','aguardando_aprovacao') OR (f.status='erro' AND f.erro LIKE 'Não enviada: %')) AND f.enviado_em IS NULL
  `, [etiquetaId, contatoId ?? null]);
}

/** Etiquetar é atômico com o agendamento; apenas uma nova associação dispara a regra.
 * Nenhuma execução retroativa e nenhuma chamada direta ao WhatsApp. */
export async function aplicarEtiquetaCRM(contatoId: number, etiquetaId: number, confirmarAutomacao = true) {
  return transacaoCRM(async client => {
    const { rows: [contato] } = await client.query<Contato>(
      'SELECT * FROM remarketing_contatos WHERE id=$1 FOR UPDATE', [contatoId]);
    if (!contato) throw new Error('Contato não encontrado.');
    const { rows: [etiqueta] } = await client.query<{id: number; ativo: boolean}>(
      'SELECT id, ativo FROM remarketing_etiquetas WHERE id=$1 FOR UPDATE', [etiquetaId]);
    if (!etiqueta?.ativo) throw new Error('Etiqueta não disponível.');
    const inserida = await client.query(
      `INSERT INTO remarketing_contatos_etiquetas (contato_id, etiqueta_id, adicionado_em, origem)
       VALUES ($1,$2,NOW(),'manual') ON CONFLICT(contato_id,etiqueta_id) DO NOTHING RETURNING contato_id`,
      [contatoId, etiquetaId]);
    if (!inserida.rowCount || !await esquemaDisponivel(client)) return { agendados: 0 };
    const { rows: [regra] } = await client.query<RegraEtiqueta>(
      'SELECT * FROM remarketing_crm_etiqueta_regras WHERE etiqueta_id=$1 AND ativo=true', [etiquetaId]);
    if (!regra?.passos.length) return { agendados: 0 };
    if (!confirmarAutomacao) throw new Error('Esta etiqueta tem uma automação ativa. Confirme antes de aplicar.');
    const motivo = motivoBloqueioEnvio(contato);
    // Um contato pode ser organizado mesmo quando não pode receber disparos.
    if (motivo) return { agendados: 0, aviso: DESCRICAO_MOTIVO_BLOQUEIO[motivo] };
    let agendados = 0;
    for (const p of regra.passos) {
      const { rows: [msg] } = await client.query<{id: number; conteudo: string; tipo_midia: string; midia_url: string | null}>(
        'SELECT id, conteudo, tipo_midia, midia_url FROM remarketing_mensagens WHERE id=$1 AND ativo=true', [p.mensagem_id]);
      if (!msg?.conteudo) continue;
      const conteudo = renderizarEtiqueta(msg.conteudo, contato);
      // Never repeat a previous sent/uncertain step; don't duplicate another pending template.
      const novo = await client.query<{id: number}>(`
        INSERT INTO remarketing_fila
          (contato_id,mensagem_id,categoria_id,tipo_dor_id,prioridade,conteudo_final,tipo_midia,midia_url,agendado_para,status,tentativas,max_tentativas,created_at)
        SELECT $1,$2,NULL,NULL,3,$3,$4,$5,NOW()+($6::integer*interval '1 hour'),$7,0,3,NOW()
        WHERE NOT EXISTS (
          SELECT 1 FROM remarketing_crm_etiqueta_envios e JOIN remarketing_fila f ON f.id=e.fila_id
          WHERE e.contato_id=$1 AND e.etiqueta_id=$8 AND e.mensagem_id=$2 AND e.horas=$6 AND f.status <> 'cancelado')
        AND NOT EXISTS (
          SELECT 1 FROM remarketing_fila f
          LEFT JOIN remarketing_crm_etiqueta_envios e ON e.fila_id=f.id
          WHERE f.contato_id=$1 AND f.mensagem_id=$2
            AND f.status IN ('pendente','aguardando_aprovacao','enviando')
            AND (e.etiqueta_id IS DISTINCT FROM $8 OR e.horas=$6)
          )
        RETURNING id`, [contatoId,p.mensagem_id,conteudo,msg.tipo_midia || 'texto',msg.midia_url,p.horas,
          p.modo === 'auto' && contato.consentimento_status === 'concedido' ? 'pendente' : 'aguardando_aprovacao',etiquetaId]);
      if (!novo.rows[0]) continue;
      await client.query('INSERT INTO remarketing_crm_etiqueta_envios (fila_id,etiqueta_id,contato_id,mensagem_id,horas) VALUES($1,$2,$3,$4,$5)',
        [novo.rows[0].id, etiquetaId, contatoId, p.mensagem_id, p.horas]);
      agendados++;
    }
    return { agendados };
  });
}
