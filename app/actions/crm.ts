'use server';
import { requireAdminSession } from '@/lib/admin-session';
import { pg } from '@/lib/postgres';
import { esquemaDisponivel, SCHEMA_ETIQUETAS_CRM, transacaoCRM, validarPassos, cancelarEnviosEtiqueta, type RegraEtiqueta, type PassoEtiqueta } from '@/lib/crm-etiquetas';

export async function getRegrasEtiqueta(): Promise<{ success: boolean; regras?: RegraEtiqueta[]; error?: string }> {
  await requireAdminSession();
  try {
    const client = await pg.getClient();
    try {
      if (!await esquemaDisponivel(client)) return { success: true, regras: [] };
      const { rows } = await client.query<RegraEtiqueta>('SELECT * FROM remarketing_crm_etiqueta_regras');
      return { success: true, regras: rows };
    } finally { client.release(); }
  } catch (e) { console.error('[CRM] regras', e); return { success: false, error: 'Não foi possível carregar as automações.' }; }
}

export async function salvarEtiquetaCRM(input: { id?: number; nome: string; cor: string; ativo: boolean; passos: PassoEtiqueta[]; automacaoAtiva: boolean }): Promise<{success: boolean; id?: number; error?: string}> {
  await requireAdminSession();
  try {
    const nome = input.nome.trim();
    if (!nome || nome.length > 80 || !/^#[a-f\d]{6}$/i.test(input.cor)) return { success: false, error: 'Informe um nome e uma cor válidos.' };
    validarPassos(input.passos);
    if (input.automacaoAtiva && !input.passos.length) return { success: false, error: 'Adicione pelo menos uma mensagem.' };
    return await transacaoCRM(async client => {
      const { rows: [tag] } = input.id
        ? await client.query<{id: number}>('UPDATE remarketing_etiquetas SET nome=$2,cor=$3,ativo=$4 WHERE id=$1 RETURNING id', [input.id,nome,input.cor,input.ativo])
        : await client.query<{id: number}>('INSERT INTO remarketing_etiquetas(nome,cor,ativo,ordem) VALUES($1,$2,$3,0) RETURNING id', [nome,input.cor,input.ativo]);
      if (!tag) throw new Error('Etiqueta não encontrada.');
      let disponivel = await esquemaDisponivel(client);
      if (input.passos.length && !disponivel) {
        // Same additive migration, explicitly on configuration save (never on page read).
        await client.query(SCHEMA_ETIQUETAS_CRM);
        disponivel = true;
      }
      if (disponivel) {
        const ids = [...new Set(input.passos.map(x=>x.mensagem_id))];
        if (ids.length) {
          const {rows} = await client.query<{id: number; conteudo: string}>('SELECT id,conteudo FROM remarketing_mensagens WHERE id=ANY($1::integer[]) AND ativo=true', [ids]);
          if (rows.length !== ids.length || rows.some(x => !x.conteudo || /\{\{(?!(?:\s*(?:nome|telefone)\s*\}\}))/i.test(x.conteudo))) throw new Error('Selecione mensagens ativas com variáveis nome/telefone.');
        }
        await client.query(`INSERT INTO remarketing_crm_etiqueta_regras(etiqueta_id,passos,ativo) VALUES($1,$2::jsonb,$3)
          ON CONFLICT(etiqueta_id) DO UPDATE SET passos=EXCLUDED.passos,ativo=EXCLUDED.ativo`,
          [tag.id,JSON.stringify(input.passos),input.ativo && input.automacaoAtiva]);
        if (!input.ativo || !input.automacaoAtiva) await cancelarEnviosEtiqueta(client,tag.id);
      }
      return { success: true, id: tag.id };
    });
  } catch (e) { console.error('[CRM] salvar etiqueta', e); return {success: false, error: e instanceof Error && !('code' in e) ? e.message : 'Não foi possível salvar a etiqueta. Verifique a migração do CRM.'}; }
}
