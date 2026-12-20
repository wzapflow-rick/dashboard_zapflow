'use server';

import { revalidatePath } from 'next/cache';
import { getMe, requireRole } from '@/lib/session-server';
import { pg } from '@/lib/postgres';
import type { PoolClient } from 'pg';
import { normalizeNativeOrderStockItems } from '@/lib/native-order-stock-items';
import { deductOrderStock } from '@/lib/order-completion-effects';
import { CheckoutStockError, extendOrderStockReservation, reservePublicOrderStock } from '@/lib/public-checkout-stock';
import { isControleEstoqueAtivo, type EmpresaEstoqueRow, type PedidoRow } from '@/lib/types/domain';
import { lockOpenComanda, lockOrderForEdit, syncComandaTotal, syncOrderComanda, withTableOrderTransaction } from '@/lib/table-order-totals';
import {
  MESA_STATUS,
  COMANDA_STATUS,
  ORDER_STATUS,
} from '@/lib/constants';

// ============================================================
// HELPERS
// ============================================================

function normalizeRecord<T extends { id?: number | null }>(record: T): T & { id: number } {
  if (record.id === null || record.id === undefined) {
    console.warn('[Tables] Record com ID null/undefined detectado:', record);
  }
  return { ...record, id: Number(record.id) || 0 };
}

function normalizeRecordList<T extends { id?: number | null }>(list: T[]): (T & { id: number })[] {
  return list.map(normalizeRecord);
}

// ============================================================
// TIPOS
// ============================================================

export interface Mesa {
  id: number;
  store_id: string;
  numero: number;
  nome?: string;
  capacidade?: number;
  status: 'livre' | 'ocupada' | 'reservada';
  qr_code?: string;
  taxa_entrega?: number;
  created_at?: string;
  updated_at?: string;
}

export interface Comanda {
  id: number;
  mesa_id: number;
  store_id: string;
  nome_cliente?: string;
  telefone_cliente?: string;
  endereco_entrega?: string;
  status: 'aberta' | 'fechada' | 'paga';
  total?: number;
  created_at?: string;
  closed_at?: string;
}

export interface MesaComDetalhes extends Mesa {
  comandas: ComandaComPedidos[];
  total_mesa: number;
}

export interface ComandaComPedidos extends Comanda {
  pedidos: any[];
}

// ============================================================
// MESAS - CRUD
// ============================================================

export async function getMesas(): Promise<Mesa[]> {
  try {
    const user = await getMe();
    if (!user?.empresaId || user.role === 'cozinheiro') throw new Error('Não autorizado');

    const data = await pg.list('mesas', {
      where: { store_id: user.empresaId },
      sort: 'numero',
      limit: 100,
    });

    return normalizeRecordList((data.list || []) as any[]) as Mesa[];
  } catch (error) {
    console.error('Erro ao buscar mesas:', error);
    return [];
  }
}

export async function getMesaById(id: number): Promise<Mesa | null> {
  try {
    const user = await getMe();
    if (!user?.empresaId || user.role === 'cozinheiro') throw new Error('Não autorizado');

    const mesa = await pg.findById('mesas', id) as any;
    if (!mesa) return null;

    if (String(mesa.store_id) !== String(user.empresaId)) {
      return null;
    }

    return normalizeRecord(mesa) as Mesa;
  } catch (error) {
    console.error('Erro ao buscar mesa:', error);
    return null;
  }
}

export async function createMesa(data: {
  numero: number;
  nome?: string;
  capacidade?: number;
}): Promise<Mesa> {
  const user = await requireRole(['admin', 'gerente', 'atendente']);

  const existente = await pg.findOne('mesas', {
    where: { store_id: user.empresaId, numero: data.numero },
  });

  if (existente) {
    throw new Error(`Já existe uma mesa com o número ${data.numero}`);
  }

  const payload = {
    store_id: String(user.empresaId),
    numero: data.numero,
    nome: data.nome || null,
    capacidade: data.capacidade || null,
    status: MESA_STATUS.LIVRE,
    qr_code: `mesa_${user.empresaId}_${data.numero}_${Date.now()}`,
  };

  const result = await pg.create('mesas', payload);

  revalidatePath('/dashboard/mesas');
  return normalizeRecord(result as any) as Mesa;
}

export async function updateMesa(
  id: number,
  data: Partial<Pick<Mesa, 'numero' | 'nome' | 'capacidade' | 'status' | 'qr_code'>>
): Promise<Mesa> {
  const user = await requireRole(['admin', 'gerente', 'atendente']);

  const mesa = await pg.findById('mesas', id) as any;
  if (!mesa) throw new Error('Mesa não encontrada');
  
  if (String(mesa.store_id) !== String(user.empresaId)) {
    throw new Error('Mesa não encontrada');
  }

  const result = await pg.update('mesas', id, data);

  revalidatePath('/dashboard/mesas');
  return normalizeRecord(result as any) as Mesa;
}

export async function deleteMesa(id: number): Promise<void> {
  const user = await requireRole(['admin', 'gerente']);

  const mesa = await pg.findById('mesas', id) as any;
  if (!mesa) throw new Error('Mesa não encontrada');
  
  if (String(mesa.store_id) !== String(user.empresaId)) {
    throw new Error('Mesa não encontrada');
  }

  const comandasAbertas = await pg.query(
    `SELECT id FROM comandas WHERE mesa_id = $1 AND status = $2 LIMIT 1`,
    [id, COMANDA_STATUS.ABERTA]
  );

  if (comandasAbertas.rows?.length > 0) {
    throw new Error('Não é possível excluir mesa com comandas abertas');
  }

  await pg.delete('mesas', id);

  revalidatePath('/dashboard/mesas');
}

// ============================================================
// COMANDAS - CRUD
// ============================================================

export async function getComandasByMesa(mesaId: number): Promise<Comanda[]> {
  try {
    const user = await getMe();
    if (!user?.empresaId || user.role === 'cozinheiro') throw new Error('Não autorizado');

    const data = await pg.list('comandas', {
      where: { mesa_id: mesaId, store_id: user.empresaId },
      sort: '-id',
      limit: 100,
    });

    return normalizeRecordList((data.list || []) as any[]) as Comanda[];
  } catch (error) {
    console.error('Erro ao buscar comandas:', error);
    return [];
  }
}

export async function getComandasAbertas(): Promise<Comanda[]> {
  try {
    const user = await getMe();
    if (!user?.empresaId || user.role === 'cozinheiro') throw new Error('Não autorizado');

    const data = await pg.query(
      `SELECT * FROM comandas WHERE store_id = $1 AND status = $2 ORDER BY id DESC LIMIT 100`,
      [user.empresaId, COMANDA_STATUS.ABERTA]
    );

    return normalizeRecordList((data.rows || []) as any[]) as Comanda[];
  } catch (error) {
    console.error('Erro ao buscar comandas abertas:', error);
    return [];
  }
}

export async function createComanda(data: {
  mesa_id: number;
  nome_cliente?: string;
}): Promise<Comanda> {
  const user = await requireRole(['admin', 'gerente', 'atendente']);

  const result = await withTableOrderTransaction(async (client) => {
    const mesa = await lockMesa(client, data.mesa_id, user.empresaId);
    const { rows: [comanda] } = await client.query(
      'INSERT INTO comandas (mesa_id, store_id, nome_cliente, status, total) VALUES ($1, $2, $3, $4, 0) RETURNING *',
      [mesa.id, user.empresaId, data.nome_cliente || null, COMANDA_STATUS.ABERTA],
    );
    if (mesa.status === MESA_STATUS.LIVRE) {
      await client.query('UPDATE mesas SET status = $1 WHERE id = $2', [MESA_STATUS.OCUPADA, mesa.id]);
    }
    return comanda;
  });

  revalidatePath('/dashboard/mesas');
  return normalizeRecord(result as any) as Comanda;
}

export async function updateComanda(
  id: number,
  data: Partial<Pick<Comanda, 'nome_cliente' | 'telefone_cliente' | 'endereco_entrega' | 'status'>>
): Promise<Comanda> {
  const user = await requireRole(['admin', 'gerente', 'atendente']);

  const { rows: [link] } = await pg.query<Comanda>(
    'SELECT * FROM comandas WHERE id = $1 AND store_id = $2',
    [id, user.empresaId],
  );
  if (!link) throw new Error('Comanda não encontrada');

  const result = await withTableOrderTransaction(async (client) => {
    await lockMesa(client, link.mesa_id, user.empresaId);
    const comanda = await lockOpenComanda(client, id, user.empresaId);
    const updates: Partial<Comanda> = {};
    for (const field of ['nome_cliente', 'telefone_cliente', 'endereco_entrega', 'status'] as const) {
      if (data[field] !== undefined) Object.assign(updates, { [field]: data[field] });
    }
    if (data.status && data.status !== COMANDA_STATUS.ABERTA) updates.closed_at = new Date().toISOString();
    if (data.status === COMANDA_STATUS.PAGA) {
      const pedidos = await lockPedidosDoFechamento(client, [id], user.empresaId);
      await pagarComanda(client, id, user.empresaId, pedidos.get(id) ?? []);
    }
    const fields = Object.keys(updates);
    if (!fields.length) return comanda;
    const { rows: [saved] } = await client.query(
      `UPDATE comandas SET ${fields.map((field, index) => `${field} = $${index + 3}`).join(', ')}
       WHERE id = $1 AND store_id = $2 RETURNING *`,
      [id, user.empresaId, ...Object.values(updates)],
    );
    if (data.status === COMANDA_STATUS.PAGA) {
      await client.query(
        `UPDATE mesas SET status = $1 WHERE id = $2 AND store_id = $3
         AND NOT EXISTS (SELECT 1 FROM comandas WHERE mesa_id = $5 AND store_id = $6 AND status = $4)`,
        [MESA_STATUS.LIVRE, link.mesa_id, user.empresaId, COMANDA_STATUS.ABERTA, link.mesa_id, user.empresaId],
      );
    }
    return saved;
  });

  revalidatePath('/dashboard/mesas');
  revalidatePath('/dashboard/expedition');
  revalidatePath('/dashboard');
  revalidatePath('/dashboard/reports');
  if (data.status === COMANDA_STATUS.PAGA) revalidatePath('/dashboard/insumos');
  return normalizeRecord(result) as Comanda;
}

async function lockMesa(client: PoolClient, mesaId: number, empresaId: string | number) {
  const { rows: [mesa] } = await client.query(
    'SELECT * FROM mesas WHERE id = $1 AND store_id = $2 FOR UPDATE',
    [mesaId, empresaId],
  );
  if (!mesa) throw new Error('Mesa não encontrada');
  return mesa;
}

async function lockPedidosDoFechamento(
  client: PoolClient, comandaIds: number[], empresaId: string | number,
) {
  const porComanda = new Map<number, PedidoRow[]>();
  if (!comandaIds.length) return porComanda;

  // As comandas a fechar já estão travadas. Trave todos os pedidos em
  // ordem global de ID antes de travar qualquer insumo.
  const { rows: pedidos } = await client.query<PedidoRow>(
    `SELECT * FROM pedidos
      WHERE comanda_id = ANY($1::int[]) AND empresa_id = $2 AND tipo_entrega = 'mesa'
        AND status NOT IN ($3, $4) ORDER BY id FOR UPDATE`,
    [comandaIds, empresaId, ORDER_STATUS.FINALIZADO, ORDER_STATUS.CANCELADO],
  );
  const insumos = new Set<number>();
  for (const pedido of pedidos) {
    const comandaId = Number(pedido.comanda_id);
    const grupo = porComanda.get(comandaId) ?? [];
    grupo.push(pedido);
    porComanda.set(comandaId, grupo);
    for (const id of Object.keys(pedido.estoque_reservado ?? {})) insumos.add(Number(id));
  }

  // Ordenar só os insumos de um pedido permite duas mesas travarem
  // ingredientes em ordens inversas ao baixar pedidos sucessivos.
  if (insumos.size) {
    await client.query(
      'SELECT id FROM insumos WHERE empresa_id = $1 AND id = ANY($2::int[]) ORDER BY id FOR UPDATE',
      [empresaId, [...insumos]],
    );
  }
  return porComanda;
}

async function pagarComanda(
  client: PoolClient, comandaId: number, empresaId: string | number, pedidos: PedidoRow[],
) {
  const comanda = await syncComandaTotal(client, comandaId, empresaId);
  for (const pedido of pedidos) {
    // Pedidos novos já reservaram a própria ficha. A baixa e a finalização
    // pertencem à mesma transação. Pedidos antigos sem reserva não ganham
    // retroativamente uma baixa ao fechar a mesa.
    if (pedido.estoque_reservado != null) await deductOrderStock(client, pedido);
    await client.query(
      'UPDATE pedidos SET status = $2 WHERE id = $1 AND empresa_id = $3',
      [pedido.id, ORDER_STATUS.FINALIZADO, empresaId],
    );
  }
  return comanda;
}

function centavos(valor: unknown) {
  return Math.round((Number(valor) || 0) * 100);
}

// ============================================================
// MESAS COM DETALHES
// ============================================================

export async function getMesasComDetalhes(): Promise<MesaComDetalhes[]> {
  try {
    const user = await getMe();
    if (!user?.empresaId || user.role === 'cozinheiro') throw new Error('Não autorizado');

    const mesasData = await pg.query(
      `SELECT * FROM mesas WHERE store_id = $1 ORDER BY numero ASC LIMIT 100`,
      [user.empresaId]
    );
    const mesas = normalizeRecordList((mesasData.rows || []) as any[]) as Mesa[];

    if (mesas.length === 0) return [];

    try {
      const [comandasData, pedidosData] = await Promise.all([
        pg.query(
          `SELECT * FROM comandas WHERE store_id = $1 AND status = $2 LIMIT 500`,
          [user.empresaId, COMANDA_STATUS.ABERTA]
        ),
        // IMPORTANTE: `$1` é comparado com store_id (TEXT) e empresa_id (INTEGER).
        // O Postgres infere UM único tipo para cada placeholder no Parse, então
        // sem os casts abaixo ele fixa `$1` como TEXT (pelo store_id) e o
        // `empresa_id = $1` vira `integer = text` -> erro 42883. Casamos as duas
        // colunas para ::text para que `$1` seja sempre texto e a comparação feche.
        pg.query(
          `SELECT p.*
             FROM pedidos p
             INNER JOIN comandas c
               ON c.id::text = p.comanda_id::text
              AND c.store_id::text = $1
              AND c.status = $2
            WHERE p.empresa_id::text = $1
              AND p.tipo_entrega = 'mesa'
              AND p.status != 'cancelado'`,
          [user.empresaId, COMANDA_STATUS.ABERTA]
        ),
      ]);

      const comandas = normalizeRecordList((comandasData.rows || []) as any[]) as Comanda[];
      const pedidos = normalizeRecordList((pedidosData.rows || []) as any[]);

      const pedidosPorComanda = new Map<string, any[]>();
      for (const pedido of pedidos as any[]) {
        const key = String(pedido.comanda_id);
        const arr = pedidosPorComanda.get(key);
        if (arr) arr.push(pedido);
        else pedidosPorComanda.set(key, [pedido]);
      }

      const comandasPorMesa = new Map<string, ComandaComPedidos[]>();
      for (const comanda of comandas) {
        const pedidosDaComanda = pedidosPorComanda.get(String(comanda.id)) || [];
        const comandaComPedidos: ComandaComPedidos = {
          ...comanda,
          total: pedidosDaComanda.reduce((sum, pedido) => sum + centavos(pedido.valor_total), 0) / 100,
          pedidos: pedidosDaComanda,
        };
        const key = String(comanda.mesa_id);
        const arr = comandasPorMesa.get(key);
        if (arr) arr.push(comandaComPedidos);
        else comandasPorMesa.set(key, [comandaComPedidos]);
      }

      return mesas.map((mesa) => {
        const comandasComPedidos = comandasPorMesa.get(String(mesa.id)) || [];
        const totalItens = comandasComPedidos.reduce((sum, comanda) => sum + centavos(comanda.total), 0);

        return {
          ...mesa,
          comandas: comandasComPedidos,
          total_mesa: (totalItens + centavos(mesa.taxa_entrega)) / 100,
        };
      });
    } catch (error) {
      console.error('Erro ao buscar detalhes das mesas:', error);
      return mesas.map((mesa) => ({
        ...mesa,
        comandas: [],
        total_mesa: Number(mesa.taxa_entrega) || 0,
      }));
    }
  } catch (error) {
    console.error('Erro ao buscar mesas com detalhes:', error);
    return [];
  }
}

// ============================================================
// CRIAR PEDIDO DE MESA
// ============================================================

interface TableOrderInput {
  comanda_id: number;
  mesa_id: number;
  numero_mesa: number;
  cliente_nome?: string;
  itens: string;
  valor_total: number;
}

export async function submitTableOrder(data: TableOrderInput): Promise<
  { success: true } | { success: false; error: string }
> {
  try {
    await createTableOrder(data);
    return { success: true };
  } catch (error) {
    // O Next pode ocultar mensagens de exceções de servidor em produção.
    if (error instanceof CheckoutStockError) return { success: false, error: error.message };
    throw error;
  }
}

export async function createTableOrder(data: TableOrderInput): Promise<any> {
  const user = await requireRole(['admin', 'gerente', 'atendente']);

  const itensEnviados: unknown = JSON.parse(data.itens);
  if (!Array.isArray(itensEnviados) || itensEnviados.length === 0 ||
      !Number.isFinite(data.valor_total) || data.valor_total < 0) {
    throw new Error('Itens ou total inválidos');
  }

  const result = await withTableOrderTransaction(async (client) => {
    const comanda = await lockOpenComanda(client, data.comanda_id, user.empresaId);
    if (Number(comanda.mesa_id) !== Number(data.mesa_id)) throw new Error('Comanda não encontrada nesta mesa');
    const { rows: [empresa] } = await client.query<EmpresaEstoqueRow & { mesa_pedido_direto?: boolean }>(
      'SELECT * FROM empresas WHERE id = $1', [user.empresaId],
    );
    const usaEstoque = isControleEstoqueAtivo(empresa ?? null);
    const novosItens = usaEstoque
      ? await normalizeNativeOrderStockItems(client, user.empresaId, itensEnviados)
      : itensEnviados;
    const statusNovoPedido = empresa?.mesa_pedido_direto ? ORDER_STATUS.PRONTO : ORDER_STATUS.PENDENTE;
    const { rows: [existente] } = await client.query<PedidoRow>(
      `SELECT * FROM pedidos WHERE comanda_id = $1 AND status = $2 AND empresa_id = $3
        AND tipo_entrega = 'mesa' ORDER BY id DESC LIMIT 1 FOR UPDATE`,
      [comanda.id, ORDER_STATUS.PENDENTE, user.empresaId],
    );

    let pedido;
    // Não misture linhas acompanhadas e sem reserva no mesmo pedido,
    // inclusive quando a loja desativa o controle com a comanda aberta.
    if (existente && usaEstoque === (existente.estoque_reservado != null)) {
      const itensExistentes = typeof existente.itens === 'string' ? JSON.parse(existente.itens) : existente.itens;
      if (!Array.isArray(itensExistentes)) throw new Error('Não foi possível ler os itens do pedido');
      const reserva = usaEstoque ? await extendOrderStockReservation(existente, novosItens, client) : null;
      const updated = await client.query(
        `UPDATE pedidos SET itens = $1, valor_total = COALESCE(valor_total, 0) + ROUND($2::numeric, 2)
         WHERE id = $3 RETURNING *`,
        [JSON.stringify([...itensExistentes, ...novosItens]), data.valor_total, existente.id],
      );
      pedido = updated.rows[0];
      if (reserva !== null) pedido.estoque_reservado = reserva;
    } else {
      const inserted = await client.query(
        `INSERT INTO pedidos (cliente_nome, telefone_cliente, itens, valor_total, status, canal,
          tipo_entrega, mesa_id, numero_mesa, comanda_id, empresa_id, criado_em)
         VALUES ($1, '', $2, ROUND($3::numeric, 2), $4, 'Mesa', 'mesa', $5, $6, $7, $8, NOW())
         RETURNING *`,
        [data.cliente_nome || comanda.nome_cliente || `Mesa ${data.numero_mesa}`,
          JSON.stringify(novosItens), data.valor_total, statusNovoPedido,
          comanda.mesa_id, data.numero_mesa, comanda.id, user.empresaId],
      );
      pedido = inserted.rows[0];
      if (usaEstoque) {
        pedido.estoque_reservado = await reservePublicOrderStock({
          // A configuração já foi lida nesta operação; não reavalie o modo
          // no meio de uma gravação que começou com o estoque ativo.
          id: pedido.id, empresa_id: user.empresaId, itens: novosItens, estoque_reservado: {},
        }, client);
      }
    }
    await syncComandaTotal(client, comanda.id, user.empresaId);
    return pedido;
  });

  revalidatePath('/dashboard/expedition');
  revalidatePath('/dashboard/mesas');
  return result;
}

// ============================================================
// ABRIR/FECHAR MESA RAPIDAMENTE
// ============================================================

export async function abrirMesa(mesaId: number, nomeCliente?: string): Promise<Comanda> {
  const user = await requireRole(['admin', 'gerente', 'atendente']);

  const mesa = await pg.findById('mesas', mesaId) as any;
  if (!mesa) throw new Error('Mesa não encontrada');
  
  if (String(mesa.store_id) !== String(user.empresaId)) {
    throw new Error('Mesa não encontrada');
  }

  const comanda = await createComanda({
    mesa_id: mesaId,
    nome_cliente: nomeCliente,
  });

  return comanda;
}

// Define/atualiza a taxa de entrega da mesa. Ela entra no total e sai na conta.
// Passe 0 para remover a taxa.
export async function salvarTaxaEntregaMesa(
  mesaId: number,
  taxa: number
): Promise<{ ok: true }> {
  const user = await requireRole(['admin', 'gerente', 'atendente']);

  const mesa = await pg.findById('mesas', mesaId) as any;
  if (!mesa || String(mesa.store_id) !== String(user.empresaId)) {
    throw new Error('Mesa não encontrada');
  }

  const valor = Math.max(0, Number(taxa) || 0);
  await pg.update('mesas', mesaId, { taxa_entrega: valor });

  revalidatePath('/dashboard/mesas');
  return { ok: true };
}

export async function fecharMesa(mesaId: number): Promise<{ total: number; comandas: number }> {
  const user = await requireRole(['admin', 'gerente', 'atendente']);

  const result = await withTableOrderTransaction(async (client) => {
    const mesa = await lockMesa(client, mesaId, user.empresaId);
    const { rows: comandas } = await client.query<Comanda>(
      `SELECT * FROM comandas WHERE mesa_id = $1 AND store_id = $2 AND status = $3
       ORDER BY id FOR UPDATE`,
      [mesaId, user.empresaId, COMANDA_STATUS.ABERTA],
    );

    const pedidos = await lockPedidosDoFechamento(client, comandas.map((comanda) => comanda.id), user.empresaId);
    let total = centavos(mesa.taxa_entrega);
    for (const comanda of comandas) {
      const atualizada = await pagarComanda(client, comanda.id, user.empresaId, pedidos.get(comanda.id) ?? []);
      total += centavos(atualizada.total);
      await client.query(
        'UPDATE comandas SET status = $1, closed_at = NOW() WHERE id = $2 AND store_id = $3',
        [COMANDA_STATUS.PAGA, comanda.id, user.empresaId],
      );
    }

    await client.query('UPDATE mesas SET status = $1, taxa_entrega = 0 WHERE id = $2 AND store_id = $3',
      [MESA_STATUS.LIVRE, mesaId, user.empresaId]);
    return { total: total / 100, comandas: comandas.length };
  });

  revalidatePath('/dashboard/mesas');
  revalidatePath('/dashboard/expedition');
  revalidatePath('/dashboard');
  revalidatePath('/dashboard/reports');
  revalidatePath('/dashboard/insumos');
  return result;
}

// ============================================================
// CANCELAR PEDIDO DE MESA
// ============================================================

// Marca UM pedido da comanda como cancelado (o cliente desistiu do pedido).
// Diferente de "editar itens": o pedido inteiro sai da conta. O valor cancelado
// e subtraido do total da comanda e o pedido some da mesa (a query de mesas ja
// filtra status != 'cancelado') sem precisar fechar a mesa.
export async function cancelarPedidoDeMesa(pedidoId: number, motivo?: string): Promise<void> {
  const user = await requireRole(['admin', 'gerente', 'atendente']);

  await withTableOrderTransaction(async (client) => {
    const pedido = await lockOrderForEdit(client, pedidoId, user.empresaId);
    if (pedido.tipo_entrega !== 'mesa' || pedido.comanda_id == null) {
      throw new Error('Pedido de mesa não encontrado');
    }
    if (pedido.status === ORDER_STATUS.CANCELADO) return;
    const nowStr = new Date().toLocaleString('pt-BR');
    const nota = motivo?.trim()
      ? `❌ CANCELADO (${nowStr}): ${motivo.trim()}`
      : `❌ CANCELADO (${nowStr})`;
    await client.query(
      'UPDATE pedidos SET status = $1, observacoes = $2 WHERE id = $3 AND empresa_id = $4',
      [ORDER_STATUS.CANCELADO, [pedido.observacoes, nota].filter(Boolean).join('\n'), pedidoId, user.empresaId],
    );
    await syncOrderComanda(client, pedido);
  });

  revalidatePath('/dashboard/mesas');
  revalidatePath('/dashboard/expedition');
}

// ============================================================
// DADOS DE ENTREGA DA COMANDA
// ============================================================

// Cliente pediu na mesa e depois decidiu que quer levar/receber: em vez de mover
// o pedido para a expedicao, guardamos os dados de contato/entrega na propria
// comanda (nome, telefone e endereco). Esses dados saem impressos junto com a
// comanda e a mesa continua funcionando normalmente.
export async function salvarDadosEntregaComanda(
  comandaId: number,
  data: { nomeCliente?: string; telefone?: string; endereco?: string }
): Promise<void> {
  const user = await requireRole(['admin', 'gerente', 'atendente']);

  const comanda = await pg.findById('comandas', comandaId) as any;
  if (!comanda || String(comanda.store_id) !== String(user.empresaId)) {
    throw new Error('Comanda não encontrada');
  }

  await pg.update('comandas', comandaId, {
    nome_cliente: data.nomeCliente?.trim() || comanda.nome_cliente || null,
    telefone_cliente: data.telefone?.trim() || null,
    endereco_entrega: data.endereco?.trim() || null,
  });

  revalidatePath('/dashboard/mesas');
}
