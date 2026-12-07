export type CheckoutContactField = 'telefone' | 'bairro' | 'endereco' | 'numero';
type InvalidContact = { ok: false; field: CheckoutContactField; message: string };
type DeliveryParts = { logradouro: string; numero: string; complemento: string };

// DDDs in use, by UF: https://www.gov.br/mcom/pt-br/noticias/2026/agosto/saiba-a-importancia-da-discagem-direta-a-distancia-ddd
const areaCode = /^(1[1-9]|2[12478]|3[1-57-8]|4[1-9]|5[1345]|6[1-9]|7[134579]|8[1-9]|9[1-9])$/;
const numberPattern = /(?:\d{1,8}(?:[- ]?[a-z])?|s\s*\/?\s*n|sem n[uú]mero|km\s*\d+(?:[.,]\d+)?)/i;
const exactNumber = new RegExp(`^${numberPattern.source}$`, 'i');
const streetAndNumber = new RegExp(`^(.+?)\\s+(?:n(?:[.º°o]|ro)?\\s*)?(${numberPattern.source})$`, 'i');

function cleanText(value: unknown): string {
  return typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
}

function textKey(value: string): string {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\d ]/gu, '').trim();
}

export function normalizeCheckoutPhone(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const input = value.trim();
  if (!/^\+?[\d().\s-]+$/.test(input)) return null;
  let digits = input.replace(/\D/g, '');
  if (input.startsWith('+') || digits.length > 11) {
    if (!digits.startsWith('55') || (digits.length !== 12 && digits.length !== 13)) return null;
    digits = digits.slice(2);
  }
  if (!areaCode.test(digits.slice(0, 2))) return null;
  return /^(?:[2-5]\d{7}|9\d{8})$/.test(digits.slice(2)) ? digits : null;
}

function validLabel(label: string): boolean {
  return (label.match(/\p{L}/gu)?.length ?? 0) >= 2;
}

function validStreet(value: string): boolean {
  return validLabel(value) && !/^(rua|av|avenida|r|estrada|rodovia|alameda|travessa|bairro|praca|logradouro|quadra|s n|sn)$/.test(textKey(value));
}

function cleanNumber(value: string): string {
  const flat = value.replace(/^n[.º°o]\s*/i, '');
  if (/^(s\s*\/?\s*n|sem n[uú]mero)$/i.test(flat)) return 's/n';
  return /^km/i.test(flat) ? flat.replace(',', '.') : flat;
}

/** Read older saved addresses as well as the comma-delimited address used by the current checkout. */
export function splitCheckoutAddress(address: unknown): DeliveryParts {
  const raw = cleanText(address);
  const [first, second, ...rest] = raw.split(/,\s*/);
  const candidate = cleanNumber(second || '');
  if (validStreet(first) && exactNumber.test(candidate)) {
    return { logradouro: first, numero: candidate, complemento: rest.join(', ') };
  }
  const match = first.match(streetAndNumber);
  if (match && validStreet(match[1])) {
    return { logradouro: match[1], numero: cleanNumber(match[2]), complemento: [second, ...rest].filter(Boolean).join(', ') };
  }
  return { logradouro: raw, numero: '', complemento: '' };
}

export function validateCheckoutAddress(
  bairro: unknown,
  delivery: DeliveryParts
): InvalidContact | { ok: true; bairro: string; endereco: string } {
  const bairroLimpo = cleanText(bairro);
  if (!validLabel(bairroLimpo)) return { ok: false, field: 'bairro', message: 'Informe o bairro da entrega.' };
  const rua = cleanText(delivery.logradouro).replace(/,\s*/g, ' ');
  if (!validStreet(rua) || textKey(rua) === textKey(bairroLimpo)) {
    return { ok: false, field: 'endereco', message: 'Informe o nome da rua, avenida ou estrada da entrega.' };
  }
  const numero = cleanNumber(cleanText(delivery.numero));
  if (!exactNumber.test(numero)) {
    return { ok: false, field: 'numero', message: 'Informe o número do endereço ou digite s/n se não houver número.' };
  }

  return { ok: true, bairro: bairroLimpo, endereco: [rua, numero, cleanText(delivery.complemento)].filter(Boolean).join(', ') };
}

export function validateCheckoutContact(
  telefone: unknown, tipoEntrega: 'delivery' | 'retirada', bairro?: unknown, delivery?: DeliveryParts,
): InvalidContact | { ok: true; telefone: string; bairro?: string; endereco?: string } {
  const phone = normalizeCheckoutPhone(telefone);
  if (!phone) return { ok: false, field: 'telefone', message: 'Informe um telefone brasileiro válido com DDD.' };
  if (tipoEntrega !== 'delivery') return { ok: true, telefone: phone };
  const address = validateCheckoutAddress(bairro, delivery ?? { logradouro: '', numero: '', complemento: '' });
  return address.ok ? { ...address, telefone: phone } : address;
}
