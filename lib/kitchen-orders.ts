import { getCompositeTicketNames, shouldShowCompositeTicketNames } from '@/lib/expedition-item-components';
import { isWaitingForCardConfirmation } from '@/lib/integrated-card';
import { isWaitingForPixConfirmation } from '@/lib/integrated-pix';
import { parsePedidoItens, type PedidoRow } from '@/lib/types/domain';

export const KITCHEN_STATUSES = ['pendente', 'preparando', 'pronto'] as const;
export type KitchenStatus = (typeof KITCHEN_STATUSES)[number];
export type KitchenAction = 'preparando' | 'pronto';

type KitchenSource = Pick<PedidoRow, 'id' | 'status' | 'itens' | 'observacoes' |
  'cliente_nome' | 'endereco_entrega' | 'bairro_entrega' |
  'tipo_entrega' | 'canal' | 'origem' | 'forma_pagamento' | 'tipo_pagamento' |
  'payment_id' | 'status_pagamento'>;

export type KitchenOrder = {
  id: number;
  status: KitchenStatus;
  items: { name: string; quantity: number; notes: string[]; options: string[] }[];
  notes: string[];
  hasNotesToConfirm: boolean;
};

export function nextKitchenStatus(status: string): KitchenAction | null {
  return status === 'pendente' ? 'preparando' : status === 'preparando' ? 'pronto' : null;
}

export function isKitchenReadyForWork(order: KitchenSource) {
  return !isWaitingForCardConfirmation(order) && !isWaitingForPixConfirmation(order);
}

const form = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
const foods = [
  'abacaxi', 'acucar', 'alho', 'alface', 'amendoim', 'amendoins', 'amendoa', 'amendoas',
  'aveia', 'avela', 'avelas', 'azeitona', 'bacon', 'banana', 'batata', 'caju', 'carne',
  'camarao', 'camaroes', 'caranguejo', 'castanha', 'castanhas', 'castanha do para', 'castanha de caju',
  'cebola', 'centeio', 'cevada', 'cheddar', 'chocolate', 'coentro', 'crustaceos', 'frango',
  'frutos do mar', 'gelatina', 'gelo', 'gergelim', 'gluten', 'iogurte', 'lacteos', 'lactose', 'leite',
  'maionese', 'manteiga', 'mel', 'molho', 'moluscos', 'mostarda', 'noz', 'nozes', 'oregano', 'ovo',
  'ovos', 'pao', 'peixe', 'peixes', 'picles', 'pimenta', 'pistache', 'presunto', 'queijo', 'sal',
  'soja', 'sulfitos', 'tomate', 'trigo',
].join('|');
const portion = 'sem|com|pouco|pouca|extra de';
const allergy = 'alergia (?:a|ao|aos|as)|alergic[oa] (?:a|ao|aos|as)|intolerancia (?:a|ao)|intolerante (?:a|ao)';
const cooking = 'ao ponto|bem passad[oa]|mal passad[oa]|pouco passad[oa]|bem assad[oa]|cortar ao meio|cortar em quatro|separar os itens|embalar separado|molho a parte|gelo a parte|nao misturar|sem talheres';
const allowedPrep = new RegExp('^(?:' + cooking + '|(?:' + portion + '|' + allergy + ') (?:' + foods +
  ')(?: e (?:(?:' + portion + ') )?(?:' + foods + '))*)[!.]*$', 'i');

function isStandardOrderMetadata(line: string, order?: KitchenSource) {
  if (order?.origem !== 'cardapio_publico') return false;
  const addressPrefix = '📍 Endereço: ';
  if (line.startsWith(addressPrefix)) {
    return line.slice(addressPrefix.length) === order.endereco_entrega?.trim();
  }
  // A rotina de checkout acrescenta exatamente uma linha com este rótulo + data/hora.
  return /^📅 Agendado para: \d{2}\/\d{2}\/\d{4} às \d{2}:\d{2}$/u.test(line);
}

// Mostre instruções de preparo reconhecidas e não descarte silenciosamente
// anotações ambíguas: podem conter alergias ou outra informação essencial.
export function kitchenPrepNotes(value: unknown, order?: KitchenSource): { notes: string[]; needsConfirmation: boolean } {
  if (typeof value !== 'string') return { notes: [], needsConfirmation: false };
  const notes = new Set<string>();
  let needsConfirmation = value.length > 2000;
  for (const line of value.slice(0, 2000).split(/\r?\n/).map(line => line.trim()).filter(Boolean)) {
    if (isStandardOrderMetadata(line, order)) continue;
    for (const part of line.split(/[;,.]+/)) {
      const clause = part.trim().replace(/\s+/g, ' ');
      if (!clause) continue;
      if (allowedPrep.test(form(clause)) && notes.size < 12) notes.add(clause);
      else needsConfirmation = true;
    }
  }
  return { notes: [...notes], needsConfirmation };
}

const privateFormat = /@|r\s*\$|\$\s*\d|https?:|www\.|(?:\d[\s().+-]*){8,}|\b(?:whats(?:app)?|telefone|celular|rua|avenida|travessa|logradouro|endereco|bairro|cep|apto|apartamento|cpf|pix)\b/i;
function safeLabel(value: unknown, order: KitchenSource): string | null {
  if (typeof value !== 'string' || /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(value)) return null;
  const label = value.trim();
  if (label.length > 240) return null;
  const normalized = form(label);
  const privateValues = [order.cliente_nome, order.endereco_entrega, order.bairro_entrega]
    .filter((part): part is string => typeof part === 'string' && part.trim().length > 2);
  if (!label || privateFormat.test(normalized) || privateValues.some(part => {
    const tokens = (text: string) => ' ' + text.replace(/[^a-z0-9]+/g, ' ').trim() + ' ';
    return tokens(normalized).includes(tokens(form(part)));
  })) return null;
  return label;
}

export function toKitchenOrder(order: KitchenSource): KitchenOrder | null {
  if (!(KITCHEN_STATUSES as readonly string[]).includes(order.status) || !isKitchenReadyForWork(order)) return null;
  const orderNotes = kitchenPrepNotes(order.observacoes, order);
  let hasNotesToConfirm = orderNotes.needsConfirmation;

  const items = parsePedidoItens(order.itens).flatMap(item => {
    if (!item || typeof item !== 'object' || item.isExtra === true) return [];
    const quantity = Number(item.quantidade ?? item.qtd ?? 1);
    const verifiedName = safeLabel(item.produto ?? item.nome, order);
    const name = verifiedName ?? 'Item';
    const size = safeLabel(item.tamanho, order);
    const prep = kitchenPrepNotes(item.observacao);
    const options = new Set<string>();
    if (size && !form(name).includes(form(size))) options.add(size);
    if (shouldShowCompositeTicketNames(order)) {
      for (const option of getCompositeTicketNames(item)) {
        const clean = safeLabel(option, order);
        if (clean) options.add(clean);
        else hasNotesToConfirm = true;
      }
    }
    // Escolhas públicas já vêm no nome formatado. Para o painel/mesas,
    // preserve também as listas legadas estruturadas de acréscimos e remoções.
    for (const [list, prefix] of [[item.adicionais, '+ '], [item.remocoes, 'Sem ']] as const) {
      if (!Array.isArray(list)) continue;
      for (const option of list) {
        const label = typeof option === 'string' ? option : option?.nome;
        const clean = safeLabel(label, order);
        if (clean) options.add(prefix + clean);
        else hasNotesToConfirm = true;
      }
    }
    if (!verifiedName || (item.tamanho && !size) || prep.needsConfirmation) hasNotesToConfirm = true;
    return [{
      name,
      quantity: Number.isFinite(quantity) && quantity > 0 ? quantity : 1,
      notes: prep.notes,
      options: [...options],
    }];
  });
  return { id: Number(order.id), status: order.status as KitchenStatus, items,
    notes: orderNotes.notes, hasNotesToConfirm };
}
