'use server';

import { requireAdminSession } from '@/lib/admin-session';
import { v2 as cloudinary } from 'cloudinary';
import { isMenuAliasTableMissing, isPublicMenuSlugTaken, isReservedPublicMenuSlug, preservePreviousMenuSlug, PUBLIC_MENU_SLUG_LOCK } from '@/lib/public-menu-company';
import { CONFIGURACOES_LOJA_TABLE } from '@/lib/tables';

import db from '@/lib/db';
import { requireCompanyForAdminWrite, withAdminTransaction } from '@/lib/admin-transaction';
import { revalidatePath } from 'next/cache';

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});


// ==================== DASHBOARD ====================

export async function getAdminStats() {
  await requireAdminSession();
  try {
    console.log('[Admin] Buscando stats...');
    
    // Total de empresas
    const empresasResult = await db.query(
      'SELECT COUNT(*)::int as total FROM empresas WHERE NOT COALESCE(conta_teste, false)'
    );
    const totalEmpresas = empresasResult.rows[0]?.total || 0;
    console.log('[Admin] Total empresas:', totalEmpresas);

    // Total de assinaturas ativas
    const assinaturasResult = await db.query(`
      SELECT COUNT(*)::int as total FROM assinaturas a
      JOIN empresas e ON e.id = a.empresa_id
      WHERE a.status = 'authorized' AND NOT COALESCE(e.conta_teste, false)
    `);
    const assinaturasAtivas = assinaturasResult.rows[0]?.total || 0;
    console.log('[Admin] Assinaturas ativas:', assinaturasAtivas);

    // Assinaturas por plano
    const planoResult = await db.query(`
      SELECT LOWER(a.plano) as plano, COUNT(*)::int as total 
      FROM assinaturas a
      JOIN empresas e ON e.id = a.empresa_id
      WHERE a.status = 'authorized' AND NOT COALESCE(e.conta_teste, false)
      GROUP BY LOWER(a.plano)
    `);
    console.log('[Admin] Planos encontrados:', planoResult.rows);
    
    const assinaturasPorPlano: Record<string, number> = {
      start: 0,
      pro: 0,
      elite: 0
    };
    planoResult.rows.forEach((row: any) => {
      if (row.plano) {
        assinaturasPorPlano[row.plano] = row.total;
      }
    });

    // Assinaturas vencendo em 7 dias
    const vencendoResult = await db.query(`
      SELECT COUNT(*)::int as total 
      FROM assinaturas a
      JOIN empresas e ON e.id = a.empresa_id
      WHERE a.status = 'authorized'
      AND NOT COALESCE(e.conta_teste, false)
      AND a.data_proxima_cobranca <= NOW() + INTERVAL '7 days'
      AND a.data_proxima_cobranca > NOW()
    `);
    const vencendoEm7Dias = vencendoResult.rows[0]?.total || 0;

    // Empresas recentes (ultimos 7 dias)
    const recentesResult = await db.query(`
      SELECT COUNT(*)::int as total 
      FROM empresas 
      WHERE created_at >= NOW() - INTERVAL '7 days'
      AND NOT COALESCE(conta_teste, false)
    `);
    const empresasRecentes = recentesResult.rows[0]?.total || 0;

    console.log('[Admin] Stats finais:', {
      totalEmpresas,
      assinaturasAtivas,
      assinaturasPorPlano,
      vencendoEm7Dias,
      empresasRecentes
    });

    return {
      success: true,
      stats: {
        totalEmpresas,
        empresasAtivas: totalEmpresas,
        assinaturasAtivas,
        assinaturasPorPlano,
        vencendoEm7Dias,
        empresasRecentes,
      }
    };
  } catch (error) {
    console.error('[Admin] Erro ao buscar stats:', error);
    return { 
      success: false, 
      error: 'Erro ao buscar estatisticas',
      stats: {
        totalEmpresas: 0,
        empresasAtivas: 0,
        assinaturasAtivas: 0,
        assinaturasPorPlano: { start: 0, pro: 0, elite: 0 },
        vencendoEm7Dias: 0,
        empresasRecentes: 0,
      }
    };
  }
}

// ==================== EMPRESAS ====================

export async function getEmpresas(page = 1, limit = 20, search = '') {
  await requireAdminSession();
  try {
    const offset = (page - 1) * limit;
    
    let query = `
      SELECT e.*, config.logo AS config_logo, config.banner AS config_banner,
             a.plano as assinatura_plano, a.status as assinatura_status,
             a.valor as assinatura_valor, a.data_proxima_cobranca
      FROM empresas e
      LEFT JOIN LATERAL (
        SELECT logo, banner
        FROM ${CONFIGURACOES_LOJA_TABLE}
        WHERE empresa_id = e.id
        ORDER BY id DESC
        LIMIT 1
      ) config ON true
      LEFT JOIN LATERAL (
        SELECT plano, status, valor, data_proxima_cobranca
        FROM assinaturas
        WHERE empresa_id = e.id
        ORDER BY id DESC
        LIMIT 1
      ) a ON true
    `;
    
    const params: any[] = [];
    
    const exactId = /^#([1-9][0-9]{0,9})$/.exec(search)?.[1];
    if (exactId) {
      query += ' WHERE e.id = $1::bigint';
      params.push(exactId);
    } else if (search) {
      query += ` WHERE e.nome_fantasia ILIKE $1 OR e.email ILIKE $1`;
      params.push(`%${search}%`);
    }
    
    query += ` ORDER BY e.created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
    params.push(limit, offset);

    const result = await db.query(query, params);

    // Total count
    let countQuery = 'SELECT COUNT(*) as total FROM empresas';
    const countParams: any[] = [];
    
    if (exactId) {
      countQuery += ' WHERE id = $1::bigint';
      countParams.push(exactId);
    } else if (search) {
      countQuery += ` WHERE nome_fantasia ILIKE $1 OR email ILIKE $1`;
      countParams.push(`%${search}%`);
    }
    
    const countResult = await db.query(countQuery, countParams);
    const total = parseInt(countResult.rows[0]?.total || '0');

    return {
      success: true,
      empresas: result.rows,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      }
    };
  } catch (error) {
    console.error('Erro ao buscar empresas:', error);
    return { success: false, error: 'Erro ao buscar empresas' };
  }
}

export async function getEmpresaById(id: number) {
  await requireAdminSession();
  try {
    const result = await db.query(`
      SELECT e.*, a.id as assinatura_id, a.plano, a.status as assinatura_status, 
             a.data_proxima_cobranca, a.data_inicio, a.valor
      FROM empresas e
      LEFT JOIN assinaturas a ON e.id = a.empresa_id
      WHERE e.id = $1
    `, [id]);

    if (result.rows.length === 0) {
      return { success: false, error: 'Empresa nao encontrada' };
    }

    return { success: true, empresa: result.rows[0] };
  } catch (error) {
    console.error('Erro ao buscar empresa:', error);
    return { success: false, error: 'Erro ao buscar empresa' };
  }
}

export async function createEmpresa(data: {
  nome: string;
  nome_fantasia?: string;
  email?: string;
  telefone?: string;
  plano?: string;
  dias_trial?: number;
  senha?: string;
  enviar_link_ativacao?: boolean;
}) {
  await requireAdminSession();
  try {
    // Hash the password and prepare an optional activation token before opening
    // the transaction, so the database connection is not held while hashing.
    const hashedPassword = data.email && data.senha
      ? await (await import('bcryptjs')).hash(data.senha, 10)
      : undefined;
    const token = data.email && !hashedPassword && data.enviar_link_ativacao && data.telefone
      ? (await import('crypto')).randomBytes(32).toString('hex')
      : undefined;

    const creation = await withAdminTransaction(async (client) => {
      if (data.email) {
        const existingEmail = await client.query(
          'SELECT email FROM empresas WHERE LOWER(TRIM(email)) = LOWER(TRIM($1))',
          [data.email]
        );
        if (existingEmail.rows.length > 0) {
          return { success: false, error: 'Email ja cadastrado' } as const;
        }
      }

      // Preserve the existing signup fields and free access duration.
      const empresaResult = await client.query(`
        INSERT INTO empresas (nome_fantasia, email, telefone_loja, nome_admin, created_at, updated_at)
        VALUES ($1, $2, $3, $4, NOW(), NOW())
        RETURNING id
      `, [data.nome_fantasia || data.nome, data.email, data.telefone, data.nome]);
      const empresaId: number = empresaResult.rows[0].id;

      await client.query(
        'UPDATE empresas SET instancia_evolution = $1 WHERE id = $2',
        [`zapflow_${empresaId}`, empresaId]
      );

      if (data.plano) {
        const diasTrial = data.dias_trial || 30;
        const dataProxima = new Date();
        dataProxima.setDate(dataProxima.getDate() + diasTrial);
        await client.query(`
          INSERT INTO assinaturas (
            empresa_id, plano, status, valor,
            data_inicio, data_proxima_cobranca, created_at, updated_at
          ) VALUES ($1, $2, 'authorized', 0, NOW(), $3, NOW(), NOW())
        `, [empresaId, data.plano, dataProxima.toISOString()]);
      }

      if (hashedPassword) {
        await client.query(
          'UPDATE empresas SET senha_hash = $1, login = $2 WHERE id = $3',
          [hashedPassword, data.email, empresaId]
        );
      } else if (token) {
        await client.query('UPDATE empresas SET login = $1 WHERE id = $2', [data.email, empresaId]);
        await client.query(`
          INSERT INTO pending_signups (token, email, nome, telefone, plano, status, criado_em, expira_em)
          VALUES ($1, $2, $3, $4, $5, 'pending', NOW(), NOW() + INTERVAL '7 days')
        `, [token, data.email, data.nome, data.telefone, data.plano || 'parceria']);
      }

      return { success: true, empresaId } as const;
    });

    if (!creation.success) return creation;

    revalidatePath('/admin/empresas');
    // External delivery cannot be rolled back. Only send once the company and
    // its activation link are committed, and report failed delivery honestly.
    if (token && data.telefone) {
      let sent = false;
      try {
        const { sendWelcomeSignupMessage } = await import('@/lib/whatsapp');
        sent = await sendWelcomeSignupMessage(data.telefone, data.nome, token);
      } catch {
        console.error('[Admin] Falha ao solicitar entrega do link de ativação');
      }
      if (!sent) {
        return {
          success: false,
          empresaId: creation.empresaId,
          error: 'Empresa criada, mas o envio do link de ativação não foi confirmado. Não crie a empresa novamente.',
        };
      }
    }
    return creation;
  } catch (error) {
    console.error('[Admin] Erro ao criar empresa');
    return { success: false, error: 'Erro ao criar empresa' };
  }
}

export async function uploadCompanyBrandAssetForAdmin(empresaId: number, formData: FormData) {
  await requireAdminSession();
  if (!Number.isInteger(empresaId) || empresaId <= 0) throw new Error('Empresa inválida.');
  const company = await db.query('SELECT id FROM empresas WHERE id = $1 LIMIT 1', [empresaId]);
  if (!company.rows.length) throw new Error('Empresa não encontrada.');

  const file = formData.get('image');
  if (!(file instanceof File) || file.size === 0) throw new Error('Selecione uma imagem.');
  if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(file.type)) {
    throw new Error('Use uma imagem JPG, PNG, WebP ou GIF.');
  }
  if (file.size > 10 * 1024 * 1024) throw new Error('A imagem deve ter até 10 MB.');

  const buffer = Buffer.from(await file.arrayBuffer());
  const dataUrl = `data:${file.type};base64,${buffer.toString('base64')}`;
  const uploaded = await cloudinary.uploader.upload(dataUrl, {
    folder: `zapflow_company_${empresaId}/branding`,
  });
  return uploaded.secure_url;
}

export async function updateEmpresa(id: number, data: {
  nome_fantasia?: string;
  slug?: string;
  email?: string;
  telefone?: string;
  ativo?: boolean;
  planos?: string;
  logo?: string | null;
  banner?: string | null;
}) {
  await requireAdminSession();
  if (!Number.isSafeInteger(id) || id <= 0) return { success: false, error: 'Empresa não encontrada.' };

  try {
    const client = await db.connect();
    try {
      await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
      let newSlug: string | undefined;
      if (data.slug !== undefined) {
        if (typeof data.slug !== 'string') {
          await client.query('ROLLBACK');
          return { success: false, error: 'Informe um endereço de cardápio válido.' };
        }
        // Duas edições de endereço não podem passar pela checagem juntas.
        // Guarda o endereço anterior nesta transação, sem janela de troca.
        await client.query(PUBLIC_MENU_SLUG_LOCK);
        const { rows: [current] } = await client.query<{ slug: string | null }>(
          'SELECT slug FROM empresas WHERE id = $1', [id],
        );
        if (!current) {
          await client.query('ROLLBACK');
          return { success: false, error: 'Empresa não encontrada.' };
        }
        const supplied = data.slug.trim();
        const previous = current.slug?.trim() || '';
        if (supplied !== previous) {
          const candidate = supplied.toLowerCase();
          if (!candidate || candidate.length > 80 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(candidate)
              || isReservedPublicMenuSlug(candidate)) {
            await client.query('ROLLBACK');
            return { success: false, error: 'Use letras sem acentos, números e hífens. O endereço não pode ficar vazio nem ser só números.' };
          }
          if (await isPublicMenuSlugTaken(client, id, candidate)) {
            await client.query('ROLLBACK');
            return { success: false, error: 'Esse endereço já pertence a outra loja. Escolha outro.' };
          }
          if (previous && !await preservePreviousMenuSlug(client, id, previous, candidate)) {
            await client.query('ROLLBACK');
            return { success: false, error: 'O endereço anterior está em conflito. A troca não foi feita para proteger os links existentes.' };
          }
          newSlug = candidate;
        }
      } else {
        const { rowCount } = await client.query('SELECT id FROM empresas WHERE id = $1 FOR NO KEY UPDATE', [id]);
        if (!rowCount) {
          await client.query('ROLLBACK');
          return { success: false, error: 'Empresa não encontrada.' };
        }
      }

      const updates: string[] = [];
      const params: any[] = [];
      let paramIndex = 1;

      if (data.nome_fantasia !== undefined) {
        updates.push(`nome_fantasia = $${paramIndex++}`);
        params.push(data.nome_fantasia);
      }
      if (newSlug !== undefined) {
        updates.push(`slug = $${paramIndex++}`);
        params.push(newSlug);
      }
      if (data.email !== undefined) {
        updates.push(`email = $${paramIndex++}`);
        params.push(data.email);
      }
      if (data.telefone !== undefined) {
        updates.push(`telefone_loja = $${paramIndex++}`);
        params.push(data.telefone);
      }
      if (data.ativo !== undefined) {
        updates.push(`ativo = $${paramIndex++}`);
        params.push(data.ativo);
      }
      if (data.planos !== undefined) {
        updates.push(`planos = $${paramIndex++}`);
        params.push(data.planos);
      }

      if (updates.length > 0) {
        updates.push('updated_at = NOW()');
        params.push(id);
        const { rows: [saved] } = await client.query<{ id: number; slug?: string }>(
          `UPDATE empresas SET ${updates.join(', ')} WHERE id = $${paramIndex}
           RETURNING id${newSlug === undefined ? '' : ', slug'}`,
          params,
        );
        if (!saved || (newSlug !== undefined && saved.slug !== newSlug)) {
          await client.query('ROLLBACK');
          return { success: false, error: 'Não foi possível confirmar a gravação da empresa.' };
        }
      }

      if (data.logo !== undefined || data.banner !== undefined) {
        const existingConfig = await client.query(
          `SELECT id FROM ${CONFIGURACOES_LOJA_TABLE} WHERE empresa_id = $1 ORDER BY id DESC LIMIT 1`,
          [id],
        );
        const brandFields: string[] = [];
        const brandValues: any[] = [];
        if (data.logo !== undefined) {
          brandFields.push('logo');
          brandValues.push(data.logo);
        }
        if (data.banner !== undefined) {
          brandFields.push('banner');
          brandValues.push(data.banner);
        }

        if (existingConfig.rows[0]?.id) {
          const assignments = brandFields.map((field, index) => `${field} = $${index + 1}`);
          brandValues.push(existingConfig.rows[0].id);
          await client.query(
            `UPDATE ${CONFIGURACOES_LOJA_TABLE} SET ${assignments.join(', ')} WHERE id = $${brandValues.length}`,
            brandValues,
          );
        } else {
          const maxIdResult = await client.query(
            `SELECT COALESCE(MAX(id), 0) + 1 AS max_id FROM ${CONFIGURACOES_LOJA_TABLE}`,
          );
          const newId = Number(maxIdResult.rows[0]?.max_id || 1);
          const columns = ['id', 'empresa_id', ...brandFields];
          const values = [newId, id, ...brandValues];
          const placeholders = values.map((_, index) => `$${index + 1}`);
          await client.query(
            `INSERT INTO ${CONFIGURACOES_LOJA_TABLE} (${columns.join(', ')}) VALUES (${placeholders.join(', ')})`,
            values,
          );
        }
      }

      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }

    revalidatePath('/admin/empresas');
    return { success: true };
  } catch (error) {
    if (isMenuAliasTableMissing(error)) {
      return { success: false, error: 'O histórico de endereços precisa ser instalado antes de trocar o link.' };
    }
    console.error('Erro ao atualizar empresa:', error);
    return { success: false, error: 'Erro ao atualizar empresa' };
  }
}

export async function deleteEmpresa(id: number) {
  await requireAdminSession();
  try {
    console.log('[Admin] Deletando empresa:', id);
    
    await withAdminTransaction(async (client) => {
      await requireCompanyForAdminWrite(client, id);
      await client.query('DELETE FROM assinaturas WHERE empresa_id = $1', [id]);
      await client.query('DELETE FROM usuarios WHERE empresa_id = $1', [id]);
      const deleted = await client.query('DELETE FROM empresas WHERE id = $1', [id]);
      if (deleted.rowCount !== 1) throw new Error('Empresa não excluída.');
    });

    revalidatePath('/admin/empresas');
    revalidatePath('/admin/dashboard');
    return { success: true };
  } catch (error) {
    console.error('Erro ao deletar empresa:', error);
    return { success: false, error: 'Erro ao deletar empresa' };
  }
}

// ==================== ASSINATURAS ====================

export async function getAssinaturas(page = 1, limit = 20, search = '') {
  await requireAdminSession();
  try {
    console.log('[Admin] Buscando assinaturas...');
    const offset = (page - 1) * limit;
    
    let query = `
      SELECT a.*, e.nome_fantasia as empresa_nome, e.nome_fantasia, e.email
      FROM assinaturas a
      LEFT JOIN empresas e ON a.empresa_id = e.id
    `;
    
    const params: any[] = [];
    
    if (search) {
      query += ` WHERE e.nome_fantasia ILIKE $1 OR e.email ILIKE $1`;
      params.push(`%${search}%`);
    }
    
    query += ` ORDER BY a.created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
    params.push(limit, offset);

    const result = await db.query(query, params);
    console.log('[Admin] Assinaturas encontradas:', result.rows.length);

    // Total count
    let countQuery = `
      SELECT COUNT(*)::int as total 
      FROM assinaturas a
      LEFT JOIN empresas e ON a.empresa_id = e.id
    `;
    const countParams: any[] = [];
    
    if (search) {
      countQuery += ` WHERE e.nome_fantasia ILIKE $1 OR e.email ILIKE $1`;
      countParams.push(`%${search}%`);
    }
    
    const countResult = await db.query(countQuery, countParams);
    const total = countResult.rows[0]?.total || 0;
    console.log('[Admin] Total assinaturas:', total);

    return {
      success: true,
      assinaturas: result.rows,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      }
    };
  } catch (error) {
    console.error('[Admin] Erro ao buscar assinaturas:', error);
    return { success: false, error: 'Erro ao buscar assinaturas', assinaturas: [], pagination: { page: 1, limit: 20, total: 0, totalPages: 0 } };
  }
}

export async function updateAssinatura(empresaId: number, data: {
  plano?: string;
  status?: string;
  data_proxima_cobranca?: string;
  valor?: number;
}) {
  await requireAdminSession();
  try {
    await withAdminTransaction(async (client) => {
      await requireCompanyForAdminWrite(client, empresaId);
      // Verificar se existe assinatura
      const existing = await client.query(
        'SELECT id FROM assinaturas WHERE empresa_id = $1',
        [empresaId]
      );

      if (existing.rows.length === 0) {
        // Criar nova assinatura
        await client.query(`
          INSERT INTO assinaturas (
            empresa_id, plano, status, valor,
            data_inicio, data_proxima_cobranca,
            cartao_ultimos_digitos, cartao_bandeira,
            created_at, updated_at
          ) VALUES ($1, $2, $3, $4, NOW(), $5, NULL, NULL, NOW(), NOW())
        `, [
          empresaId,
          data.plano || 'start',
          data.status || 'authorized',
          data.valor || 0,
          data.data_proxima_cobranca || new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString()
        ]);
      } else {
        // Atualizar existente
        const updates: string[] = [];
        const params: any[] = [];
        let paramIndex = 1;

        if (data.plano !== undefined) {
          updates.push(`plano = $${paramIndex++}`);
          params.push(data.plano);
        }
        if (data.status !== undefined) {
          updates.push(`status = $${paramIndex++}`);
          params.push(data.status);
        }
        if (data.data_proxima_cobranca !== undefined) {
          updates.push(`data_proxima_cobranca = $${paramIndex++}`);
          params.push(data.data_proxima_cobranca);
        }
        if (data.valor !== undefined) {
          updates.push(`valor = $${paramIndex++}`);
          params.push(data.valor);
        }

        if (updates.length > 0) {
          updates.push(`updated_at = NOW()`);
          params.push(empresaId);

          await client.query(
            `UPDATE assinaturas SET ${updates.join(', ')} WHERE empresa_id = $${paramIndex}`,
            params
          );
        }
      }

      // Renovar/estender a assinatura pelo admin tambem deve liberar o bloqueio
      // do dashboard (campo `empresas.bloqueado`), senao o cliente continua preso
      // na tela de cobranca mesmo com a data de cobranca atualizada.
      // So liberamos quando NAO estamos cancelando/pausando a assinatura.
      if (data.status !== 'cancelled' && data.status !== 'paused') {
        const empresaUpdates: string[] = [
          'bloqueado = false',
          'dias_inadimplente = 0',
          'ultimo_aviso_enviado = 0',
        ];
        const empresaParams: any[] = [];
        let idx = 1;

        if (data.data_proxima_cobranca !== undefined) {
          empresaUpdates.push(`data_vencimento = $${idx++}`);
          empresaParams.push(data.data_proxima_cobranca);
        }
        if (data.plano !== undefined) {
          empresaUpdates.push(`planos = $${idx++}`);
          empresaParams.push(data.plano);
        }

        empresaUpdates.push('updated_at = NOW()');
        empresaParams.push(empresaId);

        const unlocked = await client.query(
          `UPDATE empresas SET ${empresaUpdates.join(', ')} WHERE id = $${idx}`,
          empresaParams
        );
        if (unlocked.rowCount !== 1) throw new Error('Empresa não desbloqueada.');
      }
    });

    revalidatePath('/admin/assinaturas');
    revalidatePath('/admin/empresas');
    return { success: true };
  } catch (error) {
    console.error('Erro ao atualizar assinatura:', error);
    return { success: false, error: 'Erro ao atualizar assinatura' };
  }
}

export async function concederTrialGratuito(empresaId: number, dias: number, plano: string) {
  await requireAdminSession();
  try {
    const dataProxima = new Date();
    dataProxima.setDate(dataProxima.getDate() + dias);

    await withAdminTransaction(async (client) => {
      await requireCompanyForAdminWrite(client, empresaId);
      // Verificar se existe assinatura
      const existing = await client.query(
        'SELECT id FROM assinaturas WHERE empresa_id = $1',
        [empresaId]
      );

      if (existing.rows.length === 0) {
        // Criar nova assinatura - usar '0000' para trial (4 chars max)
        await client.query(`
          INSERT INTO assinaturas (
            empresa_id, plano, status, valor,
            data_inicio, data_proxima_cobranca,
            cartao_ultimos_digitos, cartao_bandeira,
            created_at, updated_at
          ) VALUES ($1, $2, 'authorized', 0, NOW(), $3, '0000', 'Trial', NOW(), NOW())
        `, [empresaId, plano, dataProxima.toISOString()]);
      } else {
        // Atualizar existente
        await client.query(`
          UPDATE assinaturas
          SET plano = $1, status = 'authorized', data_proxima_cobranca = $2,
              valor = 0, cartao_ultimos_digitos = '0000', cartao_bandeira = 'Trial',
              updated_at = NOW()
          WHERE empresa_id = $3
        `, [plano, dataProxima.toISOString(), empresaId]);
      }

      // IMPORTANTE: liberar o bloqueio na tabela `empresas`. A tela de cobranca
      // do dashboard depende exclusivamente de `empresas.bloqueado`; sem zerar
      // esse campo (e a inadimplencia) o cliente continua vendo a tela mesmo
      // apos o admin conceder acesso.
      const unlocked = await client.query(
        `UPDATE empresas
         SET bloqueado = false,
             dias_inadimplente = 0,
             ultimo_aviso_enviado = 0,
             data_vencimento = $1,
             planos = $2,
             updated_at = NOW()
         WHERE id = $3`,
        [dataProxima.toISOString(), plano, empresaId]
      );
      if (unlocked.rowCount !== 1) throw new Error('Empresa não desbloqueada.');
    });

    revalidatePath('/admin/assinaturas');
    revalidatePath('/admin/empresas');
    return { success: true };
  } catch (error) {
    console.error('Erro ao conceder trial:', error);
    return { success: false, error: 'Erro ao conceder trial' };
  }
}
