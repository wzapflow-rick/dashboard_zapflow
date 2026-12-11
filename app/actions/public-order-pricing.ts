import type { ComplementoPedido } from '@/lib/types/domain';
import { getCouponForSubtotal } from '@/lib/checkout-coupon';
import { pg } from '@/lib/postgres';
import { CheckoutLoyaltyUnavailable, hasCompanyLoyalty } from '@/lib/loyalty-access';
import { calculateDeliveryFee, geocodeAddress } from './delivery';
import {
  COMPLEMENTOS_TABLE,
  GRUPOS_COMPLEMENTOS_TABLE,
  ITENS_BASE_TABLE,
  LOYALTY_CONFIG_TABLE,
  LOYALTY_POINTS_TABLE,
  PRODUTOS_METADADOS_TABLE,
  PRODUTOS_TABLE,
  PRODUTO_GRUPOS_COMPLEMENTOS_TABLE,
  TAXAS_ENTREGA_TABLE,
} from '@/lib/tables';

type SelectedOption = { id: number; nome?: string; preco?: number };
type SelectedGroup = { grupoId: number; grupoNome?: string; items: SelectedOption[] };
type InputItem = {
  id: number | string;
  nome?: string;
  preco?: number;
  quantidade: number;
  tamanho?: string;
  isComposite?: boolean;
  sabores?: Array<number | string>;
  complementos?: SelectedGroup[];
  observacao?: string;
};

type CanonicalGroup = { grupoId: number; grupoNome: string; items: (SelectedOption & { fator_proporcao: number })[] };
export type CanonicalCheckoutItem = {
  id: number; nome: string; preco: number; quantidade: number; tamanho: string;
  isComposite: boolean; sabores: string[]; saboresIds: number[]; complementos: CanonicalGroup[];
  receitaComplementos: ComplementoPedido[]; observacao: string;
};

const asNumber = (value: unknown, fallback = 0) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};
const isAvailable = (row: any) =>
  row?.disponivel !== false && row?.disponivel !== 0 &&
  row?.disponivel !== 'f' && row?.disponivel !== 'false';
const parseIds = (raw: unknown): number[] => {
  if (Array.isArray(raw)) return raw.map(Number).filter(Number.isFinite);
  if (typeof raw === 'string') {
    const parsed = parseJson(raw);
    return (Array.isArray(parsed) ? parsed : raw.split(',')).map(Number).filter(Number.isFinite);
  }
  return [];
};
const parseJson = (raw: unknown) => {
  if (typeof raw !== 'string') return raw;
  try { return JSON.parse(raw); } catch { return null; }
};
const roundMoney = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;

export async function calculatePublicOrderPricing(input: {
  empresaId: number;
  telefone: string;
  itens: InputItem[];
  cupomCodigo?: string;
  pontosUsados?: number;
  includeLoyalty?: boolean;
}) {
  const empresaId = Number(input.empresaId);
  const [products, groups, options, links, metadata, savedLoyaltyConfig, baseItems] = await Promise.all([
    pg.listAll(PRODUTOS_TABLE, { where: { empresa_id: empresaId } }),
    pg.listAll(GRUPOS_COMPLEMENTOS_TABLE, { where: { empresa_id: empresaId } }).catch(() => []),
    pg.listAll(COMPLEMENTOS_TABLE, { where: { empresa_id: empresaId } }).catch(() => []),
    pg.listAll(PRODUTO_GRUPOS_COMPLEMENTOS_TABLE, { where: { empresa_id: empresaId } }).catch(() => []),
    pg.raw<any>(
      `SELECT * FROM "${PRODUTOS_METADADOS_TABLE}" WHERE produto_id::text IN (SELECT id::text FROM "${PRODUTOS_TABLE}" WHERE empresa_id = $1)`,
      [empresaId]
    ).catch(() => []),
    input.includeLoyalty === false
      ? Promise.resolve(null)
      : pg.findOne(LOYALTY_CONFIG_TABLE, { where: { empresa_id: empresaId } }).catch(() => null),
    input.itens.some(item => Array.isArray(item.sabores) && item.sabores.length > 0)
      ? pg.listAll(ITENS_BASE_TABLE, { where: { empresa_id: empresaId } }).catch(() => [])
      : Promise.resolve([]),
  ]);

  const productById = new Map<number, any>((products || []).map((p: any) => [Number(p.id), p]));
  const groupById = new Map<number, any>((groups || []).map((g: any) => [Number(g.id), g]));
  const optionById = new Map<number, any>((options || []).map((o: any) => [Number(o.id), o]));
  const metadataByProduct = new Map<number, any>((metadata || []).map((m: any) => [Number(m.produto_id), m]));
  const linkedGroups = new Map<number, number[]>();
  for (const link of links || []) {
    const productId = Number(link.produto_id);
    const list = linkedGroups.get(productId) || [];
    list.push(Number(link.grupo_complemento_id));
    linkedGroups.set(productId, list);
  }

  const baseItemIds = new Set((baseItems || []).map(row => Number(row.id)));
  const canonicalItems: CanonicalCheckoutItem[] = [];
  let subtotal = 0;

  for (const item of input.itens || []) {
    const productId = Number(item.id);
    const product = productById.get(productId);
    if (!product || !isAvailable(product)) throw new Error('Um produto do pedido não está mais disponível.');
    const quantity = Number(item.quantidade);
    if (!Number.isInteger(quantity) || quantity <= 0 || quantity > 999) throw new Error('Quantidade inválida no pedido.');

    const isComposite = product.tipo === 'composto';
    const allowedGroupIds = new Set(
      linkedGroups.get(productId) || parseIds(isComposite ? (product.completamentos_ids ?? product.complementos_ids) : product.complementos_ids)
    );
    const metadata = metadataByProduct.get(productId);
    let sizes: any = parseJson(metadata?.tamanhos);
    if (!sizes && String(product.descricao || '').includes('[[SIZES:')) {
      const match = String(product.descricao).match(/\[\[SIZES:(.*)\]\]/);
      if (match?.[1]) sizes = parseJson(match[1]);
    }

    let price = asNumber(product.preco);
    let productName = String(product.nome || 'Produto');
    let flavorNames: string[] = [];
    let flavorIds: number[] = [];
    const recipeOptions: ComplementoPedido[] = [];

    if (isComposite) {
      const rawFlavors = Array.isArray(item.sabores) ? item.sabores.map(Number) : [];
      const compositeItems = Array.isArray(product.items) ? product.items : parseJson(product.items);
      const flavorRows = Array.isArray(compositeItems) ? compositeItems : [];
      if (rawFlavors.length) {
        const selected = rawFlavors.map(id => flavorRows.find((f: any) => Number(f.id) === id));
        if (selected.some((f: any) => !f || !isAvailable(f))) throw new Error('Um sabor selecionado não está mais disponível.');
        const minimum = Number(product.minimo || 1);
        const maximum = Number(product.maximo || 1);
        if (rawFlavors.length < minimum || rawFlavors.length > maximum || new Set(rawFlavors).size !== rawFlavors.length) {
          throw new Error('A seleção de sabores do pedido é inválida.');
        }
        price = Math.max(...selected.map((f: any) => asNumber(f.preco)));
        flavorNames = selected.map((f: any) => String(f.nome || ''));
        flavorIds = rawFlavors;
        const fractional = product.cobrar_mais_caro === true || ['media', 'maior_valor'].includes(product.tipo_calculo);
        selected.forEach((flavor: any) => {
          const id = Number(flavor.id);
          // O ID do sabor no catálogo pode não corresponder a um item-base com ficha própria.
          if (!baseItemIds.has(id)) return;
          const configured = Number(flavor.fator_proporcao);
          recipeOptions.push({
            id, nome: String(flavor.nome || ''), receita_tipo: 'item_base',
            fator_proporcao: configured > 0 && configured <= 1 ? configured : fractional ? 1 / selected.length : 1,
          });
        });
      }
      productName = flavorNames.length
        ? `${productName} (${flavorNames.join(' / ')})`
        : productName;
      // Compatibilidade com carrinhos antigos: sem ids de sabor, cobrar o valor
      // base cadastrado no produto em vez de confiar no preço salvo no navegador.
    } else if (item.tamanho) {
      const selectedSize = Array.isArray(sizes)
        ? sizes.find((size: any) => String(size.nome) === String(item.tamanho))
        : null;
      if (!selectedSize) throw new Error(`O tamanho de "${productName}" mudou. Atualize o carrinho.`);
      price = asNumber(selectedSize.preco);
      productName += ` (${String(selectedSize.nome)})`;
    }

    const canonicalGroups: CanonicalGroup[] = [];
    const seenGroups = new Set<number>();
    for (const selectedGroup of item.complementos || []) {
      const groupId = Number(selectedGroup.grupoId);
      if (seenGroups.has(groupId)) throw new Error('Há grupos de adicionais duplicados no pedido.');
      seenGroups.add(groupId);
      if (!allowedGroupIds.has(groupId)) throw new Error('Um adicional não pertence mais a este produto.');
      const group = groupById.get(groupId);
      if (!group) throw new Error('Um grupo de adicionais não está mais disponível.');
      const selectedOptions = (selectedGroup.items || []).map(selected => {
        const option = optionById.get(Number(selected.id));
        if (!option || !isAvailable(option)) throw new Error('Um adicional selecionado não está mais disponível.');
        const optionGroupIds = option.grupo_id != null ? [Number(option.grupo_id)] : parseIds(option.grupos_ids);
        if (!optionGroupIds.includes(groupId)) throw new Error('Um adicional selecionado não pertence ao grupo.');
        return option;
      });
      if (new Set(selectedOptions.map((o: any) => Number(o.id))).size !== selectedOptions.length) {
        throw new Error('Há adicionais duplicados no pedido.');
      }
      if (!selectedOptions.length) continue;
      const slots = Number(group.total_slots || group.maximo || 1);
      const fractional = !isComposite && Number.isSafeInteger(slots) && slots > 1
        && (group.cobrar_mais_caro === true || ['maior_valor', 'media'].includes(group.tipo_calculo));
      const max = Number(group.maximo);
      if ((fractional && selectedOptions.length > slots) ||
          (Number.isSafeInteger(max) && max > 0 && selectedOptions.length > max)) {
        throw new Error('Confira o limite de adicionais selecionados.');
      }
      const factor = fractional ? 1 / slots : 1;

      const prices = selectedOptions.map((o: any) => asNumber(o.preco));
      if (isComposite) {
        price += prices.reduce((sum: number, value: number) => sum + value, 0);
      } else if (group.tipo_calculo === 'fixo') {
        price += asNumber(group.preco_fixo);
      } else if (group.cobrar_mais_caro || group.tipo_calculo === 'maior_valor') {
        price = Math.max(price, ...prices);
      } else if (group.tipo_calculo === 'media') {
        price = Math.max(price, prices.reduce((sum: number, p: number) => sum + p, 0) / prices.length);
      } else {
        price += prices.reduce((sum: number, p: number) => sum + p, 0);
      }

      const items = selectedOptions.map((option: any) => ({
        id: Number(option.id), nome: String(option.nome || ''), preco: asNumber(option.preco), fator_proporcao: factor,
      }));
      canonicalGroups.push({ grupoId: groupId, grupoNome: String(group.nome || ''), items });
      recipeOptions.push(...items.map(option => ({ ...option, grupo_id: groupId, receita_tipo: 'complemento' as const })));
    }

    price = roundMoney(price);
    if (!Number.isFinite(price) || price < 0) throw new Error('Preço inválido no cardápio.');
    if ((!isComposite || (Array.isArray(item.sabores) && item.sabores.length > 0)) &&
        Math.abs(asNumber(item.preco) - price) > 0.01) {
      throw new Error(`O preço de "${productName}" mudou. Atualize o carrinho para continuar.`);
    }
    subtotal += price * quantity;
    canonicalItems.push({
      id: productId,
      nome: productName,
      preco: price,
      quantidade: quantity,
      tamanho: item.tamanho || '',
      isComposite,
      sabores: flavorNames,
      saboresIds: flavorIds,
      complementos: canonicalGroups,
      receitaComplementos: recipeOptions,
      observacao: String(item.observacao || ''),
    });
  }
  subtotal = roundMoney(subtotal);

  const coupon = input.cupomCodigo?.trim()
    ? await getCouponForSubtotal(empresaId, input.cupomCodigo, subtotal)
    : null;
  const couponDiscount = coupon?.desconto ?? 0;

  const loyaltyConfig = savedLoyaltyConfig?.ativo === true && await hasCompanyLoyalty(empresaId)
    ? savedLoyaltyConfig
    : null;
  const requestedPoints = Math.floor(Number(input.pontosUsados || 0));
  let pointsUsed = 0;
  let pointsDiscount = 0;
  if (requestedPoints > 0) {
    if (!loyaltyConfig) throw new CheckoutLoyaltyUnavailable();
    const config = loyaltyConfig as any;
    const points = await pg.findOne(LOYALTY_POINTS_TABLE, {
      where: { cliente_telefone: String(input.telefone).replace(/\D/g, ''), empresa_id: empresaId },
    });
    const accumulated = asNumber((points as any)?.pontos_acumulados);
    const spent = asNumber((points as any)?.pontos_gastos);
    const available = Math.max(0, accumulated - spent);
    const blockSize = Math.max(1, Math.floor(asNumber(config?.pontos_para_desconto, 100)));
    const blockDiscount = asNumber(config?.desconto_valor);
    if (config?.ativo !== true || !points || requestedPoints > available || requestedPoints % blockSize !== 0 || blockDiscount <= 0) {
      throw new Error('Os pontos não estão mais disponíveis. Atualize o carrinho.');
    }
    const desiredDiscount = (requestedPoints / blockSize) * blockDiscount;
    const remainingDiscount = Math.max(0, subtotal - couponDiscount);
    const redeemableBlocks = Math.min(requestedPoints / blockSize, Math.floor(remainingDiscount / blockDiscount));
    pointsUsed = redeemableBlocks * blockSize;
    pointsDiscount = roundMoney(redeemableBlocks * blockDiscount);
    if (pointsUsed <= 0 || roundMoney(desiredDiscount) !== pointsDiscount) {
      throw new Error('O desconto por pontos mudou. Atualize o carrinho.');
    }
  }

  return {
    itens: canonicalItems,
    subtotal,
    couponDiscount,
    couponId: coupon?.id,
    couponCode: coupon?.codigo,
    pointsUsed,
    pointsDiscount,
    pointsEarned: loyaltyConfig && (loyaltyConfig as any).ativo === true
      ? Math.max(0, Math.floor(subtotal * asNumber((loyaltyConfig as any).pontos_por_real, 1)))
      : 0,
    discount: roundMoney(couponDiscount + pointsDiscount),
  };
}

export async function calculatePublicDeliveryFee(input: {
  empresaId: number;
  empresa: any;
  tipoEntrega: 'delivery' | 'retirada';
  endereco?: string;
  bairro?: string;
}): Promise<{ taxa: number; fallback: boolean }> {
  if (input.tipoEntrega !== 'delivery') return { taxa: 0, fallback: false };

  const fixedFee = Math.max(0, asNumber(input.empresa?.taxa_entrega_fixa));
  const autoRadius = input.empresa?.raio_entrega_automatico === true ||
    input.empresa?.raio_entrega_automatico === 't' ||
    input.empresa?.raio_entrega_automatico === 1;

  if (!autoRadius) {
    try {
      const rates = await pg.list(TAXAS_ENTREGA_TABLE, {
        where: { empresa_id: Number(input.empresaId) },
        limit: 1000,
      });
      const availableRates = rates.list || [];
      if (availableRates.length > 0) {
        const normalizedNeighborhood = String(input.bairro || '').trim().toLowerCase();
        const match = availableRates.find((rate: any) =>
          String(rate.bairro || '').trim().toLowerCase() === normalizedNeighborhood
        ) || availableRates.find((rate: any) => {
          const rateNeighborhood = String(rate.bairro || '').trim().toLowerCase();
          return rateNeighborhood && normalizedNeighborhood &&
            (rateNeighborhood.includes(normalizedNeighborhood) || normalizedNeighborhood.includes(rateNeighborhood));
        });
        if (!match) throw new Error('Este bairro não está na área de entrega da loja.');
        return { taxa: Math.max(0, asNumber(match.taxa)), fallback: false };
      }
    } catch (error: any) {
      if (error?.message === 'Este bairro não está na área de entrega da loja.') throw error;
      console.error('[PublicOrder] Não foi possível ler as taxas por bairro; usando taxa fixa:', error);
      return { taxa: fixedFee, fallback: true };
    }
    return { taxa: fixedFee, fallback: false };
  }

  const fullAddress = [input.endereco, input.bairro].map(value => String(value || '').trim()).filter(Boolean).join(', ');
  if (!fullAddress) return { taxa: fixedFee, fallback: true };

  const geocode = await geocodeAddress(
    fullAddress,
    typeof input.empresa?.cidade === 'string' ? input.empresa.cidade : undefined,
    typeof input.empresa?.estado === 'string' ? input.empresa.estado : undefined,
  );
  if (!geocode) throw new Error('Não foi possível localizar o endereço. Confira os dados e tente novamente.');
  if ('error' in geocode) {
    // Billing/quota/provider failures must not block checkout; use the company's
    // configured fixed fee until the map service is healthy again.
    console.warn('[PublicOrder] Geocodificação indisponível; usando taxa fixa da loja.');
    return { taxa: fixedFee, fallback: true };
  }

  const calculated = await calculateDeliveryFee(geocode, Number(input.empresaId));
  if (calculated.success && calculated.taxa_entrega !== undefined) {
    return { taxa: Math.max(0, asNumber(calculated.taxa_entrega)), fallback: false };
  }

  const errorMessage = String(calculated.error || '');
  if (/fora da área|máx:|localização da loja não configurada|coordenadas inválidas|distância inválida/i.test(errorMessage)) {
    throw new Error(errorMessage || 'Endereço fora da área de entrega.');
  }

  console.warn('[PublicOrder] Distância indisponível; usando taxa fixa da loja.');
  return { taxa: fixedFee, fallback: true };
}
