// Impressão térmica pelo CELULAR (Android) via app RawBT.
//
// Por que isso existe: no celular, window.print() NÃO fala com térmicas ESC/POS
// ligadas por cabo USB (o Chrome só enxerga impressoras Wi-Fi/nuvem). O padrão
// no Brasil é o app RawBT (grátis na Play Store), que instala como driver de
// impressão e conversa com a térmica pelo cabo/Bluetooth.
//
// Integração: o RawBT recebe conteúdo por um "URL scheme". O conteúdo precisa
// ir em BASE64 (não texto cru) — enviar texto puro url-encoded faz o app abrir
// mas NÃO imprimir. Enviamos o cupom em TEXTO PURO codificado em base64 UTF-8:
//
//   rawbt:data:text/plain;base64,{BASE64}
//
// Como fallback, também há a variante por intent (melhor p/ redirecionar à
// Play Store quando o app não está instalado):
//
//   intent:base64,{BASE64}#Intent;scheme=rawbt;package=ru.a402d.rawbtprinter;end;
//
// Referência: documentação do esquema rawbt: (a402d / RawBT).

import { formatExpeditionOrderCreatedAt } from '@/lib/expedition-order-time';
import type { getOrderFulfillment } from '@/lib/order-fulfillment';
import type { LarguraPapel } from '@/lib/thermal-print';

export const CANCELLED_TICKET_TITLE = 'PEDIDO CANCELADO';
export const CANCELLED_TICKET_NOTE = 'Não preparar este pedido';
export const SAVED_TICKET_TITLE = 'CÓPIA DE DADOS SALVOS';
export const SAVED_TICKET_NOTE = 'Confira o status antes de preparar.';

export const RAWBT_PACKAGE = 'ru.a402d.rawbtprinter';

// Largura em COLUNAS (caracteres monospace) por tipo de papel.
// 58mm ~ 32 colunas | 80mm ~ 48 colunas (fonte padrão).
function colunas(largura: LarguraPapel): number {
  return largura === '80mm' ? 48 : 32;
}

// ---- Helpers de layout em texto monospace ----

function normaliza(txt: string): string {
  // RawBT lida melhor sem acentos em algumas fontes/impressoras antigas.
  // Mantém legível e evita "?" ou caracteres quebrados no cupom.
  return (txt ?? '')
    .toString()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function centro(txt: string, largura: number): string {
  const s = normaliza(txt).slice(0, largura);
  const espacos = Math.max(0, Math.floor((largura - s.length) / 2));
  return ' '.repeat(espacos) + s;
}

function linha(largura: number, char = '-'): string {
  return char.repeat(largura);
}

// Duas colunas: rótulo à esquerda, valor à direita, preenchendo com espaços.
function duasColunas(esq: string, dir: string, largura: number): string {
  const e = normaliza(esq);
  const d = normaliza(dir);
  const espaco = Math.max(1, largura - e.length - d.length);
  if (e.length + d.length + 1 > largura) {
    // Não cabe em uma linha: quebra em duas.
    return `${e}\n${' '.repeat(Math.max(0, largura - d.length))}${d}`;
  }
  return e + ' '.repeat(espaco) + d;
}

// Quebra um texto longo em várias linhas respeitando a largura.
function quebra(txt: string, largura: number, prefixo = ''): string {
  const palavras = normaliza(txt).split(/\s+/);
  const linhas: string[] = [];
  let atual = prefixo;
  for (const p of palavras) {
    if ((atual + (atual === prefixo ? '' : ' ') + p).length > largura) {
      if (atual.trim()) linhas.push(atual);
      atual = prefixo + p;
    } else {
      atual += (atual === prefixo ? '' : ' ') + p;
    }
  }
  if (atual.trim()) linhas.push(atual);
  return linhas.join('\n');
}

const money = (v: number) => `R$ ${Number(v || 0).toFixed(2).replace('.', ',')}`;

export interface ReciboItem {
  nome: string;
  qtd: number;
  preco: number;
  subtotal?: number;
  componentes?: string[];
  observacao?: string;
}

export interface ReciboDados {
  empresaNome?: string;
  pedidoId?: string | number;
  cancelado?: boolean;
  dadosSalvos?: boolean;
  criadoEm?: string | Date | null;
  agendamentoLabel?: string;
  fulfillment?: ReturnType<typeof getOrderFulfillment>;
  mesaNumero?: number;
  isDelivery?: boolean; // Compatibilidade com recibos que só distinguem entrega e retirada.
  clienteNome?: string;
  clienteTelefone?: string;
  endereco?: string;
  bairro?: string;
  itens: ReciboItem[];
  observacoes?: string;
  subtotal?: number;
  taxaEntrega?: number;
  desconto?: number;
  total?: number;
  formaPagamento?: string;
  statusPagamento?: string;
  troco?: number;
}

export function describeReceiptFulfillment(dados: Pick<ReciboDados, 'fulfillment' | 'isDelivery' | 'mesaNumero'>) {
  const fulfillment = dados.fulfillment ?? (dados.isDelivery ? 'delivery' : 'retirada');
  switch (fulfillment) {
    case 'mesa':
      return {
        isDelivery: false,
        badge: 'MESA',
        location: dados.mesaNumero != null ? `Mesa ${dados.mesaNumero}: consumo no local` : 'Consumo no local',
      };
    case 'delivery':
      return { isDelivery: true, badge: 'DELIVERY', location: null };
    case 'retirada':
      return { isDelivery: false, badge: 'RETIRADA', location: 'Retirada no balcão' };
  }
}

export function formatReceiptOrderTime(value: ReciboDados['criadoEm']): string {
  const time = formatExpeditionOrderCreatedAt(value);
  return time ? `Pedido: ${time}` : 'Horário do pedido indisponível';
}

export function formatReceiptPaymentStatus(dados: Pick<ReciboDados, 'dadosSalvos' | 'statusPagamento'>): string | undefined {
  if (!dados.statusPagamento) return undefined;
  return dados.dadosSalvos ? `Último registro: ${dados.statusPagamento}` : dados.statusPagamento;
}

// Monta o cupom em texto puro, formatado por colunas para a largura do papel.
export function buildReceiptText(dados: ReciboDados, largura: LarguraPapel): string {
  const atendimento = describeReceiptFulfillment(dados);
  const W = colunas(largura);
  const out: string[] = [];

  // Cabeçalho
  // Nomes de loja longos não devem ser cortados no papel de 58 mm.
  const storeName = (dados.empresaNome?.trim() || 'PEDIDO').toUpperCase();
  const storeLines = quebra(storeName, W).split('\n');
  for (const line of storeLines) {
    for (let start = 0; start < line.length; start += W) out.push(centro(line.slice(start, start + W), W));
  }
  out.push(centro(formatReceiptOrderTime(dados.criadoEm), W));
  if (dados.agendamentoLabel) {
    out.push(...quebra(dados.agendamentoLabel, W).split('\n').map(line => centro(line, W)));
  }
  out.push('');
  out.push(centro(`* ${atendimento.badge} *`, W));
  out.push('');
  out.push(centro('PEDIDO', W));
  out.push(centro(`#${dados.pedidoId ?? ''}`, W));
  if (dados.dadosSalvos) {
    out.push(linha(W, '='));
    out.push(centro(SAVED_TICKET_TITLE, W));
    out.push(...quebra(SAVED_TICKET_NOTE, W).split('\n').map(line => centro(line, W)));
  }
  if (dados.cancelado) {
    out.push(linha(W, '='));
    out.push(centro(CANCELLED_TICKET_TITLE, W));
    out.push(centro(CANCELLED_TICKET_NOTE, W));
  }
  out.push(linha(W));

  // Cliente
  out.push(centro('CLIENTE', W));
  out.push(quebra(`Nome: ${dados.clienteNome || 'Cliente'}`, W));
  out.push(quebra(`Tel: ${dados.clienteTelefone || '-'}`, W));
  if (atendimento.isDelivery) {
    const end = `${dados.endereco || ''}${dados.bairro ? ` - ${dados.bairro}` : ''}`;
    out.push(quebra(`End: ${end}`, W));
  } else if (atendimento.location) {
    out.push(quebra(atendimento.location, W));
  }
  out.push(linha(W));

  // Itens
  out.push(centro('ITENS', W));
  for (const item of dados.itens) {
    const qtd = `${item.qtd}x `;
    const preco = money(item.subtotal ?? item.preco * item.qtd);
    // linha do item: "2x Nome do produto .... R$ 00,00"
    const nomeLargura = W - preco.length - 1;
    const nomeQuebrado = quebra(`${qtd}${item.nome}`, nomeLargura);
    const linhasNome = nomeQuebrado.split('\n');
    // coloca o preço à direita da primeira linha
    linhasNome[0] = duasColunas(linhasNome[0], preco, W);
    out.push(linhasNome.join('\n'));
    for (const componente of item.componentes ?? []) {
      out.push(quebra(`+ ${componente}`, W, '  '));
    }
    if (item.observacao) {
      out.push(quebra(`  > ${item.observacao}`, W, '  '));
    }
  }

  if (dados.observacoes) {
    out.push(linha(W));
    out.push(centro('OBSERVACOES', W));
    out.push(quebra(dados.observacoes, W));
  }

  out.push(linha(W));

  // Totais
  if (dados.subtotal != null) out.push(duasColunas('Subtotal', money(dados.subtotal), W));
  if (dados.taxaEntrega && dados.taxaEntrega > 0) {
    out.push(duasColunas('Entrega', money(dados.taxaEntrega), W));
  }
  if (dados.desconto && dados.desconto > 0) {
    out.push(duasColunas('Desconto', `-${money(dados.desconto)}`, W));
  }
  out.push(linha(W, '='));
  out.push(duasColunas('TOTAL', dados.total == null ? 'Nao disponivel' : money(dados.total), W));
  out.push(linha(W, '='));

  // Pagamento
  out.push(quebra(`Pagamento: ${dados.formaPagamento || 'Nao informado'}`, W));
  const paymentStatus = formatReceiptPaymentStatus(dados);
  if (paymentStatus) out.push(quebra(paymentStatus, W));
  if (dados.formaPagamento?.toLowerCase() === 'dinheiro' && dados.troco) {
    out.push(quebra(`Troco para: ${money(dados.troco)}`, W));
  }

  // Rodapé
  out.push('');
  out.push(centro('Obrigado pela preferencia!', W));
  out.push('');
  out.push(centro('powered by zapflash', W));
  // Avanço de papel para facilitar o corte.
  out.push('\n\n\n');

  return out.join('\n');
}

// ---- Conta de mesa / comanda ----

export interface ReciboComanda {
  nome: string;
  telefone?: string;
  endereco?: string;
  itens: ReciboItem[];
  subtotal: number;
}

export interface ReciboMesa {
  tipo: 'mesa' | 'comanda';
  mesaNumero?: string | number;
  mesaNome?: string;
  comandas: ReciboComanda[];
  taxaEntrega?: number;
  total: number;
}

// Comandos ESC/POS suportados pelo RawBT. Servem para deixar o cupom do celular
// mais parecido com o do PC (que imprime HTML): titulo grande centralizado,
// cabecalhos em negrito e TOTAL destacado. Todos os bytes sao < 0x80, entao o
// TextEncoder os envia como 1 byte cada (a impressora recebe a sequencia crua).
// Impressoras que nao suportam algum comando simplesmente o ignoram.
const ESC = {
  init: '\x1B\x40', // ESC @  -> reinicializa (estado limpo)
  left: '\x1B\x61\x00', // ESC a 0 -> alinha a esquerda
  center: '\x1B\x61\x01', // ESC a 1 -> centraliza
  boldOn: '\x1B\x45\x01', // ESC E 1 -> negrito on
  boldOff: '\x1B\x45\x00', // ESC E 0 -> negrito off
  normal: '\x1D\x21\x00', // GS ! 0  -> tamanho normal
  dbl: '\x1D\x21\x11', // GS ! 0x11 -> largura + altura dobradas
  tall: '\x1D\x21\x01', // GS ! 0x01 -> so altura dobrada (mantem alinhamento por colunas)
};

// Monta a conta de mesa/comanda em texto puro (mesmo layout do preview),
// com realces ESC/POS para aproximar do cupom impresso pelo PC.
export function buildTableReceiptText(dados: ReciboMesa, largura: LarguraPapel): string {
  const W = colunas(largura);
  const out: string[] = [];

  // Cabeçalho centralizado e destacado (aproxima do layout do PC).
  const titulo = dados.tipo === 'mesa' ? `MESA ${dados.mesaNumero ?? ''}`.trim() : 'COMANDA';
  out.push(ESC.init + ESC.center + ESC.dbl + ESC.boldOn + normaliza(titulo) + ESC.normal + ESC.boldOff);
  out.push(normaliza(new Date().toLocaleString('pt-BR')));
  out.push('');
  const badge = dados.tipo === 'mesa' ? '* CONTA DA MESA *' : '* CONTA INDIVIDUAL *';
  out.push(ESC.boldOn + normaliza(badge) + ESC.boldOff);
  if (dados.mesaNome && dados.tipo === 'mesa') {
    out.push(normaliza(dados.mesaNome));
  }
  // Volta a alinhar a esquerda para a tabela de itens.
  out.push(ESC.left + linha(W));

  // Itens agrupados por comanda
  const varias = dados.comandas.length > 1;
  dados.comandas.forEach((cmd, idx) => {
    out.push(ESC.boldOn + normaliza(cmd.nome) + ESC.boldOff);
    if (cmd.telefone) {
      out.push(quebra(`Tel: ${cmd.telefone}`, W));
    }
    if (cmd.endereco) {
      out.push(quebra(`> ENTREGA: ${cmd.endereco}`, W));
    }
    if (cmd.itens.length > 0) {
      // Cabecalho de colunas (mesmo do preview/notebook: Qtd | Itens | Preco).
      out.push(duasColunas('Qtd Itens', 'Preco', W));
      for (const item of cmd.itens) {
        const preco = money(item.preco * item.qtd);
        const nomeLargura = W - preco.length - 1;
        const linhasNome = quebra(`${item.qtd}x ${item.nome}`, nomeLargura).split('\n');
        linhasNome[0] = duasColunas(linhasNome[0], preco, W);
        out.push(linhasNome.join('\n'));
        for (const componente of item.componentes ?? []) {
          out.push(quebra(`+ ${componente}`, W, '  '));
        }
        if (item.observacao) {
          out.push(quebra(`  > ${item.observacao}`, W, '  '));
        }
      }
      out.push(ESC.boldOn + duasColunas('Subtotal', money(cmd.subtotal), W) + ESC.boldOff);
    } else {
      out.push('Nenhum item');
    }
    if (varias && idx < dados.comandas.length - 1) out.push(linha(W));
  });

  // Taxa de entrega (quando informada) aparece antes do total.
  if (dados.taxaEntrega && dados.taxaEntrega > 0) {
    out.push(linha(W));
    out.push(duasColunas('Taxa de entrega', money(dados.taxaEntrega), W));
  }

  // Total geral — destacado em negrito e altura dobrada.
  // Mostra nas MESMAS condicoes do preview/notebook: mesa, varias comandas ou
  // com taxa de entrega. Numa comanda individual simples, so o Subtotal aparece.
  const mostrarTotal =
    dados.tipo === 'mesa' ||
    dados.comandas.length > 1 ||
    (dados.taxaEntrega ? dados.taxaEntrega > 0 : false);
  if (mostrarTotal) {
    out.push(linha(W, '='));
    out.push(ESC.boldOn + ESC.tall + duasColunas('TOTAL', money(dados.total), W) + ESC.normal + ESC.boldOff);
    out.push(linha(W, '='));
  }

  // Rodapé centralizado.
  out.push('');
  out.push(ESC.center + normaliza('Obrigado pela preferencia!'));
  out.push('');
  out.push(normaliza('powered by zapflash') + ESC.left);
  out.push('\n\n\n');

  return out.join('\n');
}

// Codifica uma string em base64 de forma segura para UTF-8.
// (btoa sozinho quebra com caracteres fora do Latin1.)
function toBase64Utf8(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

// Comando ESC/POS de corte de papel. RawBT interpreta os bytes de controle
// embutidos no conteúdo. Todos os bytes são < 0x80, então o TextEncoder os
// codifica como 1 byte cada (o RawBT recebe exatamente a sequência ESC/POS).
//   GS V B n  (0x1D 0x56 0x42 n) => avança n pontos e faz corte total.
// Impressoras sem guilhotina simplesmente ignoram o comando.
const CORTE_ESCPOS = '\x1D\x56\x42\x00';

interface RawBTOpts {
  useIntent?: boolean; // variante por intent (redireciona à Play Store se ausente)
  cut?: boolean; // anexa o comando ESC/POS de corte (padrão true)
}

// Envia um texto já montado ao RawBT (base64 + corte opcional).
// Retorna false se não for um ambiente com window (ex.: SSR).
function enviarTextoRawBT(texto: string, opts?: RawBTOpts): boolean {
  if (typeof window === 'undefined') return false;
  const cortar = opts?.cut !== false; // corte ligado por padrão
  const conteudo = texto + (cortar ? CORTE_ESCPOS : '');
  const b64 = toBase64Utf8(conteudo);
  const url = opts?.useIntent
    ? `intent:base64,${b64}#Intent;scheme=rawbt;package=${RAWBT_PACKAGE};end;`
    : `rawbt:data:text/plain;base64,${b64}`;
  // Navega para o esquema — o Android entrega o conteúdo ao RawBT.
  window.location.href = url;
  return true;
}

// Dispara a impressão de um PEDIDO no app RawBT (Android).
export function printViaRawBT(
  dados: ReciboDados,
  largura: LarguraPapel,
  opts?: RawBTOpts
): boolean {
  return enviarTextoRawBT(buildReceiptText(dados, largura), opts);
}

// Dispara a impressão de uma CONTA DE MESA/COMANDA no app RawBT (Android).
export function printTableViaRawBT(
  dados: ReciboMesa,
  largura: LarguraPapel,
  opts?: RawBTOpts
): boolean {
  return enviarTextoRawBT(buildTableReceiptText(dados, largura), opts);
}

// Detecta Android (onde o RawBT funciona).
// ATENCAO: nao usar isto para BLOQUEAR a impressao. Com o "Site para computador"
// ligado no Chrome, o Android remove "Android" do userAgent e esta funcao passa
// a retornar false mesmo em um aparelho Android. Use apenas como dica.
export function isAndroid(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /android/i.test(navigator.userAgent);
}

// Detecta iOS (iPhone/iPad), unico ambiente onde o RawBT realmente nao funciona.
// Em iPadOS recente o userAgent parece Mac, entao tambem checamos touch + platform.
export function isIOS(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  if (/iPad|iPhone|iPod/.test(ua)) return true;
  // iPadOS 13+ se apresenta como "Macintosh" mas tem tela sensivel ao toque.
  return /Macintosh/.test(ua) && typeof document !== 'undefined' && 'ontouchend' in document;
}
