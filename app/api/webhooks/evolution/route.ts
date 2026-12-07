import { NextRequest, NextResponse } from 'next/server';
import { touchInstanceEvent } from '@/lib/evolution-health';
import { pg } from '@/lib/postgres';
import { notifyWhatsAppConnected, notifyWhatsAppDisconnected, notifyError } from '@/lib/discord';
import { getStatusLoja, type Horario } from '@/lib/horarios';
import { CRM_INSTANCE } from '@/lib/crm-consentimento';
import { tratarMensagemCrm } from '@/lib/crm-entrada';
import { maskPhoneForLog } from '@/lib/logger';
import { customerHasHumanMode } from '@/lib/customer-records';

const EVO_API_URL = process.env.EVOLUTION_API_URL || 'https://evo.wzapflow.com.br';
const EVO_API_KEY = process.env.EVOLUTION_API_KEY || '';

// Numero(s) central(is) da ZapFlash que enviam notificacoes internas (ex.: resumo
// de novos pedidos) para o WhatsApp do dono da loja. Mensagens vindas destes
// numeros NUNCA devem disparar o bot de saudacao, senao toda notificacao de
// pedido acaba ativando a mensagem automatica de boas-vindas.
// Pode ser sobrescrito/estendido via env ZAPFLOW_CENTRAL_PHONES (separado por virgula).
const ZAPFLOW_CENTRAL_PHONES = [
  '551152050272',
  ...(process.env.ZAPFLOW_CENTRAL_PHONES || '')
    .split(',')
    .map((p) => p.replace(/\D/g, ''))
    .filter(Boolean),
];

/**
 * Verifica se o telefone e um numero central da ZapFlash (origem de notificacoes
 * internas). Compara apenas digitos e tolera pequenas variacoes de DDI/formatacao.
 */
function isZapflowCentralPhone(phone: string): boolean {
  const digits = (phone || '').replace(/\D/g, '');
  if (!digits) return false;
  return ZAPFLOW_CENTRAL_PHONES.some(
    (central) => digits === central || digits.endsWith(central) || central.endsWith(digits),
  );
}

// Cache em memoria para evitar flood (chave: empresaId_phone, valor: timestamp)
// Isso previne multiplas mensagens mesmo antes de salvar no banco
const recentContactsCache = new Map<string, number>();

// Lock para requisicoes em andamento (chave: empresaId_phone, valor: true se processando)
const processingLock = new Map<string, boolean>();

// Tempo minimo entre saudacoes para o mesmo contato (em horas)
const COOLDOWN_HOURS = 1;

/**
 * Formatar numero de telefone para Evolution API
 */
function formatPhoneForEvolution(phone: string): string {
  // JID completo (ex.: "123@lid") deve ser repassado intacto: remover os nao-digitos
  // transformaria o ID oculto do WhatsApp em um numero de telefone inexistente.
  if (phone.includes('@')) return phone;
  let cleaned = phone.replace(/\D/g, '');
  if (cleaned.length === 11) {
    cleaned = '55' + cleaned;
  }
  return `${cleaned}@s.whatsapp.net`;
}

/**
 * Extrair numero limpo do remoteJid
 */
function extractPhoneFromJid(jid: string): string {
  return jid.replace('@s.whatsapp.net', '').replace('@c.us', '');
}

/**
 * Resolve o contato do remetente. Em contas com privacidade do WhatsApp o
 * remoteJid chega como "<id>@lid" (sem o numero real); a Evolution envia o
 * numero verdadeiro em campos alternativos. Sem um deles, mantemos o JID @lid
 * completo para que a resposta seja entregue ao contato correto.
 */
function resolveSenderPhone(key: any): string {
  const remoteJid: string = key?.remoteJid || '';
  if (!remoteJid.endsWith('@lid')) return extractPhoneFromJid(remoteJid);

  const alt: string | undefined = [key?.senderPn, key?.remoteJidAlt, key?.participantPn, key?.participantAlt]
    .find((v) => typeof v === 'string' && /@(s\.whatsapp\.net|c\.us)$/.test(v));

  return alt ? extractPhoneFromJid(alt) : remoteJid;
}

type GreetingBlock = 'human_mode' | 'customer_mode_unavailable';
type GreetingSendResult = 'sent' | 'failed' | GreetingBlock;

async function getGreetingBlock(empresaId: number, phone: string): Promise<GreetingBlock | null> {
  try {
    return await customerHasHumanMode(empresaId, phone) ? 'human_mode' : null;
  } catch (error) {
    console.error('[BOT] Não foi possível verificar o modo de atendimento:', error);
    // Falha de consulta não é a mesma coisa que ausência de uma preferência.
    return 'customer_mode_unavailable';
  }
}

function greetingBlockedResponse(block: GreetingBlock, sent = 0) {
  if (block === 'customer_mode_unavailable' && sent === 0) {
    return NextResponse.json({ received: false, reason: block, retryable: true }, { status: 503 });
  }
  return NextResponse.json({ received: true, ignored: block, messages_sent: sent });
}

/**
 * Enviar mensagem via Evolution API
 */
async function sendMessage(empresaId: number, instanceName: string, phone: string, text: string): Promise<GreetingSendResult> {
  const url = `${EVO_API_URL}/message/sendText/${instanceName}`;
  const MAX_TENTATIVAS = 3;

  if (!EVO_API_KEY) {
    console.error('[BOT] EVOLUTION_API_KEY ausente — impossivel enviar mensagem. Configure a variavel de ambiente.');
    return 'failed';
  }

  for (let tentativa = 1; tentativa <= MAX_TENTATIVAS; tentativa++) {
    // Releia a preferência antes de cada envio externo, inclusive depois de
    // um intervalo entre mensagens ou de uma espera para nova tentativa.
    const block = await getGreetingBlock(empresaId, phone);
    if (block) return block;

    try {
      console.log(`[BOT] Enviando mensagem para ${maskPhoneForLog(phone)} via ${instanceName} (tentativa ${tentativa}/${MAX_TENTATIVAS})`);

      // Timeout para nao travar o webhook se a Evolution nao responder
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 15000);

      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'apikey': EVO_API_KEY,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          number: formatPhoneForEvolution(phone),
          text: text
        }),
        signal: controller.signal,
      }).finally(() => clearTimeout(timeoutId));

      if (response.ok) {
        console.log(`[BOT] Mensagem enviada com sucesso`);
        return 'sent';
      }

      const errorText = await response.text();
      console.error(`[BOT] Erro ao enviar (tentativa ${tentativa}): ${response.status} - ${errorText}`);

      // Erros 4xx (exceto 429) sao definitivos — nao adianta repetir.
      if (response.status >= 400 && response.status < 500 && response.status !== 429) {
        return 'failed';
      }
    } catch (error) {
      console.error(`[BOT] Falha de rede ao enviar (tentativa ${tentativa}):`, error);
    }

    // Backoff antes da proxima tentativa (exceto na ultima)
    if (tentativa < MAX_TENTATIVAS) {
      await delay(1000 * tentativa);
    }
  }

  console.error(`[BOT] Esgotadas as ${MAX_TENTATIVAS} tentativas de envio para ${maskPhoneForLog(phone)}`);
  return 'failed';
}

/**
 * Delay entre mensagens
 */
function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Verificar se o cliente ja foi contatado recentemente
 * Usa a tabela BOT_CONFIG para armazenar os contatos recentes de forma persistente
 */
async function wasRecentlyContacted(empresaId: number, phone: string): Promise<boolean> {
  const cacheKey = `${empresaId}_${phone}`;
  const now = Date.now();
  
  // 1. Primeiro verifica o cache em memoria (mais rapido, evita flood imediato)
  const cachedTime = recentContactsCache.get(cacheKey);
  if (cachedTime) {
    const hoursDiff = (now - cachedTime) / (1000 * 60 * 60);
    if (hoursDiff < COOLDOWN_HOURS) {
      console.log(`[BOT] Cliente ${maskPhoneForLog(phone)} no cache (${hoursDiff.toFixed(1)}h atras), ignorando`);
      return true;
    }
  }
  
  // 2. Verifica na tabela de clientes (campo ultimo_contato_bot)
  try {
    const cliente = await pg.findOne('clientes', {
      where: { telefone: phone, empresa_id: empresaId }
    }) as any;
    
    if (cliente) {
      // Tenta varios nomes possiveis para o campo
      const lastContactStr = cliente.ultimo_contato_bot || 
                             cliente['ultimo_contato_bot'] || 
                             cliente.ultimoContatoBot ||
                             cliente.last_bot_contact;
      
      if (lastContactStr) {
        const lastContact = new Date(lastContactStr);
        const hoursDiff = (now - lastContact.getTime()) / (1000 * 60 * 60);
        
        if (hoursDiff < COOLDOWN_HOURS) {
          console.log(`[BOT] Cliente ${maskPhoneForLog(phone)} contatado ha ${hoursDiff.toFixed(1)}h (banco), ignorando`);
          recentContactsCache.set(cacheKey, lastContact.getTime());
          return true;
        }
      }
    }
    
    // 3. Verifica na config do bot (campo contatos_recentes como JSON)
    const botConfig = await pg.findOne('bot_config', {
      where: { empresa_id: empresaId }
    }) as any;
    
    if (botConfig?.contatos_recentes) {
      try {
        const contatos = typeof botConfig.contatos_recentes === 'string' 
          ? JSON.parse(botConfig.contatos_recentes) 
          : botConfig.contatos_recentes;
        
        const lastContactTime = contatos[phone];
        if (lastContactTime) {
          const hoursDiff = (now - lastContactTime) / (1000 * 60 * 60);
          if (hoursDiff < COOLDOWN_HOURS) {
            console.log(`[BOT] Cliente ${maskPhoneForLog(phone)} em contatos_recentes (${hoursDiff.toFixed(1)}h), ignorando`);
            recentContactsCache.set(cacheKey, lastContactTime);
            return true;
          }
        }
      } catch (parseErr) {
        console.warn('[BOT] Erro ao parsear contatos_recentes:', parseErr);
      }
    }
    
    return false;
  } catch (error) {
    console.error('[BOT] Erro ao verificar contato recente:', error);
    // Em caso de erro, verifica so o cache para evitar flood
    return cachedTime ? true : false;
  }
}

/**
 * Marcar cliente como contatado (cache + banco + config)
 */
async function markAsContacted(empresaId: number, phone: string): Promise<void> {
  const cacheKey = `${empresaId}_${phone}`;
  const now = Date.now();
  
  // 1. Sempre atualiza o cache primeiro (imediato)
  recentContactsCache.set(cacheKey, now);
  console.log(`[BOT] Cache atualizado para ${maskPhoneForLog(phone)}`);
  
  // 2. Tenta atualizar na tabela de clientes
  try {
    const cliente = await pg.findOne('clientes', {
      where: { telefone: phone, empresa_id: empresaId }
    }) as any;
    
    if (cliente?.id) {
      await pg.update('clientes', {
        id: cliente.id,
        ultimo_contato_bot: new Date().toISOString()
      });
      console.log(`[BOT] Cliente ${maskPhoneForLog(phone)} marcado no banco (ID: ${cliente.id})`);
    }
  } catch (clienteError) {
    console.warn('[BOT] Erro ao atualizar cliente:', clienteError);
  }
  
  // 3. Salva tambem na config do bot (contatos_recentes como JSON)
  // Isso garante persistencia mesmo que a tabela de clientes nao tenha o campo
  try {
    const botConfig = await pg.findOne('bot_config', {
      where: { empresa_id: empresaId }
    }) as any;
    
    if (botConfig) {
      let contatos: Record<string, number> = {};
      
      // Parse contatos existentes
      if (botConfig.contatos_recentes) {
        try {
          contatos = typeof botConfig.contatos_recentes === 'string' 
            ? JSON.parse(botConfig.contatos_recentes) 
            : botConfig.contatos_recentes;
        } catch (e) {
          contatos = {};
        }
      }
      
      // Adiciona/atualiza este contato
      contatos[phone] = now;
      
      // Remove contatos antigos (mais de 24h) para nao crescer infinitamente
      const oneDayAgo = now - (24 * 60 * 60 * 1000);
      for (const [p, t] of Object.entries(contatos)) {
        if (t < oneDayAgo) {
          delete contatos[p];
        }
      }
      
      // Salva de volta
      await pg.update('bot_config', {
        id: botConfig.id,
        contatos_recentes: JSON.stringify(contatos)
      });
      console.log(`[BOT] Contatos recentes salvos na config (${Object.keys(contatos).length} contatos)`);
    }
  } catch (configError) {
    console.warn('[BOT] Erro ao salvar contatos_recentes:', configError);
  }
  
  // 4. Limpa entradas antigas do cache em memoria
  const oneDayAgo = now - (24 * 60 * 60 * 1000);
  for (const [key, timestamp] of recentContactsCache.entries()) {
    if (timestamp < oneDayAgo) {
      recentContactsCache.delete(key);
    }
  }
}

/**
 * TEMPO DE SEGURANCA (trava atomica no banco).
 *
 * Reivindica o direito de enviar a saudacao para (empresa, telefone) de forma
 * atomica. Funciona mesmo com webhooks simultaneos em instancias serverless
 * diferentes, onde os locks/cache em memoria NAO sao compartilhados.
 *
 * Usa INSERT ... ON CONFLICT DO UPDATE ... WHERE ... RETURNING:
 * - 1a mensagem (sem registro): INSERT sucede -> retorna linha -> pode enviar.
 * - Dentro do cooldown: a clausula WHERE falha -> nenhuma linha -> NAO envia.
 * - Apos o cooldown: UPDATE sucede -> retorna linha -> pode enviar de novo.
 *
 * So UMA execucao concorrente vence o claim; as demais sao bloqueadas.
 *
 * @returns true se ESTA execucao venceu o claim (deve enviar), false caso contrario.
 */
async function tryClaimSaudacao(
  empresaId: number,
  phone: string,
  cooldownMinutes: number,
): Promise<boolean> {
  try {
    const thresholdIso = new Date(Date.now() - cooldownMinutes * 60 * 1000).toISOString();

    const rows = await pg.raw(
      `INSERT INTO bot_saudacao_log (empresa_id, telefone, ultima_saudacao)
       VALUES ($1, $2, NOW())
       ON CONFLICT (empresa_id, telefone)
       DO UPDATE SET ultima_saudacao = NOW()
       WHERE bot_saudacao_log.ultima_saudacao < $3
       RETURNING telefone`,
      [empresaId, phone, thresholdIso],
    );

    return rows.length > 0;
  } catch (error: any) {
    const code = error?.code || error?.cause?.code;
    const msg = String(error?.message || '');
    const tabelaInexistente = code === '42P01' || msg.includes('does not exist');

    console.error('[BOT] Erro na trava de seguranca (tryClaimSaudacao):', error);

    // FAIL-OPEN: se a trava nao esta disponivel (ex.: tabela bot_saudacao_log
    // ainda nao criada), NAO podemos bloquear o bot inteiro. E preferivel
    // arriscar uma eventual duplicata do que deixar o bot mudo para todos.
    if (tabelaInexistente) {
      console.warn('[BOT] Tabela bot_saudacao_log inexistente — liberando envio (fail-open). Crie a tabela no banco correto para reativar a protecao anti-duplicata.');
      return true;
    }

    // Outros erros transitorios: tambem liberamos o envio para nao travar o bot.
    return true;
  }
}

/**
 * Libera (faz rollback) a trava de saudacao.
 *
 * Usado quando reivindicamos o claim mas TODAS as tentativas de envio falharam.
 * Remove o registro para que o cliente NAO fique bloqueado por 1 hora sem ter
 * recebido nenhuma mensagem — assim a proxima mensagem dele dispara nova
 * tentativa de saudacao.
 */
async function releaseSaudacao(empresaId: number, phone: string): Promise<void> {
  try {
    await pg.raw(
      `DELETE FROM bot_saudacao_log WHERE empresa_id = $1 AND telefone = $2`,
      [empresaId, phone],
    );
    console.log(`[BOT] Trava liberada (rollback) para ${maskPhoneForLog(phone)} apos falha de envio`);
  } catch (error) {
    console.warn('[BOT] Nao foi possivel liberar a trava de saudacao:', error);
  }
}

/**
 * Buscar empresa pela instancia Evolution
 */
// Cache curto em memoria: cada mensagem do WhatsApp chama o webhook, e a empresa
// e a config do bot quase nunca mudam entre mensagens seguidas. 30s de cache
// evita 2 consultas ao banco por mensagem; mudancas no painel valem em ate 30s.
const LOOKUP_TTL_MS = 30_000;
const empresaCache = new Map<string, { value: any; expires: number }>();
const botConfigCache = new Map<number, { value: any; expires: number }>();

async function getEmpresaByInstance(instanceName: string): Promise<any> {
  const cached = empresaCache.get(instanceName);
  if (cached && cached.expires > Date.now()) return cached.value;
  const value = await fetchEmpresaByInstance(instanceName);
  if (value) empresaCache.set(instanceName, { value, expires: Date.now() + LOOKUP_TTL_MS });
  return value;
}

async function fetchEmpresaByInstance(instanceName: string): Promise<any> {
  try {
    // Tenta buscar por instancia_evolution exata
    let empresa = await pg.findOne('empresas', {
      where: { instancia_evolution: instanceName }
    }) as any;
    
    if (empresa) {
      return empresa;
    }

    // Compatibilidade com empresas antigas sem instancia_evolution salva:
    // o sufixo numérico só pode ser usado quando a empresa não tem outra
    // instância vinculada. Isso evita encaminhar eventos à empresa errada.
    const match = instanceName.match(/^zapflow_(\d+)$/);
    if (match) {
      const empresaId = Number(match[1]);
      empresa = await pg.findById('empresas', empresaId) as any;
      if (!empresa?.instancia_evolution || empresa.instancia_evolution === instanceName) {
        return empresa;
      }
      console.error(`[BOT] Instancia ${instanceName} nao corresponde a empresa ${empresaId} (configurada: ${empresa.instancia_evolution})`);
    }
    
    return null;
  } catch (error) {
    console.error('[BOT] Erro ao buscar empresa:', error);
    return null;
  }
}

/**
 * Buscar configuracao do bot da empresa
 */
async function getBotConfig(empresaId: number): Promise<any> {
  const cached = botConfigCache.get(empresaId);
  if (cached && cached.expires > Date.now()) return cached.value;
  try {
    const config = await pg.findOne('bot_config', {
      where: { empresa_id: empresaId }
    }) as any;
    
    if (config) {
      // Normalizar o campo bot_ativo (pode vir com diferentes nomes)
      const botAtivo = config.bot_ativo ?? config['Bot Ativo'] ?? config['bot ativo'] ?? config.Bot_Ativo ?? config.ativo ?? true;
      config.bot_ativo = botAtivo === true || botAtivo === 'true' || botAtivo === 1 || botAtivo === '1';
    }
    
    botConfigCache.set(empresaId, { value: config, expires: Date.now() + LOOKUP_TTL_MS });
    return config;
  } catch (error) {
    console.error('[BOT] Erro ao buscar config:', error);
    return null;
  }
}

/**
 * Gerar link do cardapio
 */
function getCardapioLink(empresa: any): string {
  const slug = (empresa.nome_fantasia || empresa.nome || 'loja')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  
  return `https://cardapio.wzapflow.com.br/menu/${slug}`;
}

/**
 * Verificar se a empresa esta aberta no momento atual
 */
async function isEmpresaAberta(empresaId: number): Promise<boolean> {
  try {
    const horarios = await pg.list('horarios', {
      where: { empresa_id: empresaId }
    });
    
    // Busca os overrides manuais (botoes "Fechar/Abrir a Loja") da config da loja.
    const config = await pg.findOne<{ fechado_manual_ate?: string | null; aberto_manual_ate?: string | null }>(
      'configuracoes_loja',
      { where: { empresa_id: empresaId } },
    ).catch(() => null);

    if (
      (!horarios.list || horarios.list.length === 0) &&
      !config?.fechado_manual_ate &&
      !config?.aberto_manual_ate
    ) {
      // Se nao tem horarios configurados nem override manual, considera aberto
      console.log(`[BOT] Empresa ${empresaId} sem horarios configurados, considerando aberto`);
      return true;
    }

    // Usa o helper compartilhado (mesma logica do cardapio), que trata janelas
    // que cruzam a meia-noite (ex.: 17:00 -> 00:00) e os overrides manuais.
    const { aberto } = getStatusLoja(
      horarios.list as unknown as Horario[],
      config?.fechado_manual_ate,
      config?.aberto_manual_ate,
    );
    console.log(`[BOT] Empresa ${empresaId} aberta=${aberto}`);
    return aberto;
  } catch (error) {
    console.error('[BOT] Erro ao verificar horario:', error);
    // Em caso de erro, considera aberto para nao bloquear
    return true;
  }
}

// ============================================================
// WEBHOOK EVOLUTION API - Recebe mensagens do WhatsApp
// ============================================================

/**
 * GET - Endpoint de diagnostico para verificar se o webhook esta ativo
 */
export async function GET(req: NextRequest) {
  try {
    // Buscar todas as empresas com instancia configurada
    const empresas = await pg.list('empresas', {
      where: {}
    });
    
    const empresasComInstancia = (empresas.list as any[])?.filter(e => e.instancia_evolution) || [];
    
    // Buscar configuracoes de bot ativas
    const botConfigs = await pg.list('bot_config', {
      where: { bot_ativo: true }
    });
    
    return NextResponse.json({
      status: 'ok',
      message: 'Webhook Evolution ativo',
      timestamp: new Date().toISOString(),
      config: {
        evo_url: EVO_API_URL,
        has_api_key: !!EVO_API_KEY,
        cooldown_hours: COOLDOWN_HOURS
      },
      empresas: {
        total: empresas.list?.length || 0,
        com_instancia: empresasComInstancia.map(e => ({
          id: e.id,
          nome: e.nome_fantasia || e.nome,
          instancia: e.instancia_evolution
        }))
      },
      bots_ativos: (botConfigs.list as any[])?.map(b => ({
        empresa_id: b.empresa_id,
        mensagens: [b.mensagem_1_ativa, b.mensagem_2_ativa, b.mensagem_3_ativa].filter(Boolean).length
      })) || []
    });
  } catch (error: any) {
    return NextResponse.json({
      status: 'error',
      message: error.message,
      timestamp: new Date().toISOString()
    }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    
    console.log('[BOT] Webhook Evolution recebido');
    console.log('[BOT] Event:', body.event);
    
    const instanceName = body.instance;
    await touchInstanceEvent(instanceName);
    
    // Tratar evento de conexao/desconexao
    if (body.event === 'connection.update') {
      const state = body.data?.state || body.data?.statusReason;
      console.log(`[BOT] Connection update para ${instanceName}: ${state}`);
      
      // Buscar empresa pela instancia
      const empresa = await getEmpresaByInstance(instanceName);
      
      if (empresa) {
        if (state === 'open' || state === 'connected') {
          // WhatsApp conectado
          await notifyWhatsAppConnected({
            empresaId: empresa.id,
            nomeFantasia: empresa.nome_fantasia || empresa.nome || 'N/A',
            instancia: instanceName,
            telefone: empresa.telefone_loja || undefined,
          });
        } else if (state === 'close' || state === 'disconnected' || state === 'connecting') {
          // WhatsApp desconectado
          if (state !== 'connecting') {
            await notifyWhatsAppDisconnected({
              empresaId: empresa.id,
              nomeFantasia: empresa.nome_fantasia || empresa.nome || 'N/A',
              instancia: instanceName,
              motivo: state,
            });
          }
        }
      }
      
      return NextResponse.json({ received: true, event: 'connection.update', state });
    }
    
    // Apenas processa mensagens recebidas
    if (body.event !== 'messages.upsert') {
      console.log(`[BOT] Evento ${body.event} ignorado (instancia ${instanceName})`);
      return NextResponse.json({ received: true, ignored: body.event });
    }
    
    const data = body.data;
    
    // Ignora mensagens enviadas por nos
    if (data.key?.fromMe) {
      console.log(`[BOT] Ignorado: mensagem enviada pela propria loja (instancia ${instanceName})`);
      return NextResponse.json({ received: true, ignored: 'fromMe' });
    }
    
    // Ignora mensagens de grupo
    if (data.key?.remoteJid?.includes('@g.us')) {
      console.log(`[BOT] Ignorado: mensagem de grupo (instancia ${instanceName})`);
      return NextResponse.json({ received: true, ignored: 'group' });
    }

    // Instancia central da ZapFlash: alimenta somente o CRM, nunca o bot dos restaurantes.
    if (instanceName === CRM_INSTANCE) {
      console.log(`[BOT] Instancia central ${instanceName}: mensagem enviada ao CRM, sem saudacao`);
      const crm = await tratarMensagemCrm(data, instanceName);
      return NextResponse.json(crm.body, { status: crm.httpStatus });
    }
    
    const phone = resolveSenderPhone(data.key);
    if (!phone) {
      console.log(`[BOT] Ignorado: remetente nao identificado (remoteJid=${data.key?.remoteJid})`);
      return NextResponse.json({ received: true, ignored: 'no_sender' });
    }
    const messageText = data.message?.conversation || 
                        data.message?.extendedTextMessage?.text || 
                        '';
    
    console.log(`[BOT] Mensagem de ${maskPhoneForLog(phone)}: "${messageText.substring(0, 50)}..."`);
    console.log(`[BOT] Instancia: ${instanceName}`);
    
    // Ignora mensagens vindas do numero central da ZapFlash (notificacoes internas,
    // como o resumo de novos pedidos enviado ao dono). Sem isso, cada notificacao
    // de pedido dispararia indevidamente o bot de saudacao.
    if (isZapflowCentralPhone(phone)) {
      console.log(`[BOT] Mensagem do numero central da ZapFlash (${maskPhoneForLog(phone)}) — ignorando para nao disparar saudacao`);
      return NextResponse.json({ received: true, ignored: 'zapflow_central' });
    }
    
    // Buscar empresa pela instancia
    const empresa = await getEmpresaByInstance(instanceName);
    
    if (!empresa) {
      console.log(`[BOT] Empresa nao encontrada para instancia ${instanceName}`);
      // Não confirmar eventos de instâncias desconhecidas: a Evolution pode
      // tentar novamente após corrigir uma associação temporariamente ausente.
      return NextResponse.json({ received: false, error: 'empresa_not_found', retryable: true }, { status: 503 });
    }
    
    console.log(`[BOT] Empresa encontrada: ${empresa.nome_fantasia} (ID: ${empresa.id})`);
    
    // ========== LOCK IMEDIATO PARA EVITAR PROCESSAMENTO PARALELO ==========
    const lockKey = `${empresa.id}_${phone}`;
    
    // 1. Verificar se ja esta processando (lock ativo)
    if (processingLock.get(lockKey)) {
      console.log(`[BOT] Requisicao paralela detectada para ${maskPhoneForLog(phone)}, ignorando`);
      return NextResponse.json({ received: true, ignored: 'parallel_request' });
    }
    
    // 2. Verificar cache de curto prazo (30 segundos - evita flood imediato)
    const cachedTime = recentContactsCache.get(lockKey);
    if (cachedTime) {
      const secondsDiff = (Date.now() - cachedTime) / 1000;
      if (secondsDiff < 30) {
        console.log(`[BOT] Cliente ${maskPhoneForLog(phone)} no cache (${secondsDiff.toFixed(0)}s atras), ignorando`);
        return NextResponse.json({ received: true, recently_contacted: true });
      }
    }
    
    // 3. ATIVAR LOCK IMEDIATAMENTE - antes de qualquer operacao async
    // Mas NAO preenche o cache ainda - so apos verificacao completa no banco
    processingLock.set(lockKey, true);
    console.log(`[BOT] Lock ativado para ${maskPhoneForLog(phone)}`);
    
    try {
      // Buscar configuracao do bot
      const botConfig = await getBotConfig(empresa.id);
      
      if (!botConfig) {
        console.error(`[BOT] Configuracao do bot indisponivel para empresa ${empresa.id}; solicitando reenvio do webhook`);
        return NextResponse.json({ received: false, retryable: true, reason: 'bot_config_unavailable' }, { status: 503 });
      }

      if (!botConfig.bot_ativo) {
        console.log(`[BOT] Bot desativado para empresa ${empresa.id}`);
        return NextResponse.json({ received: true, bot_disabled: true });
      }
      
      // Modo humano não deve consumir a trava de saudação ou o cooldown.
      const block = await getGreetingBlock(empresa.id, phone);
      if (block) return greetingBlockedResponse(block);

      // 4. Verificar se ja foi contatado recentemente (verificacao completa no banco - 1 hora)
      const fullCheckResult = await wasRecentlyContacted(empresa.id, phone);
      if (fullCheckResult) {
        // Preenche o cache para evitar consultas repetidas ao banco
        recentContactsCache.set(lockKey, Date.now());
        return NextResponse.json({ received: true, recently_contacted: true });
      }
      
      // 5. Passou em todas as verificacoes - preenche o cache agora
      recentContactsCache.set(lockKey, Date.now());
      console.log(`[BOT] Cliente ${maskPhoneForLog(phone)} liberado para receber saudacao`);
    
      // Verificar horario de funcionamento se configurado
      const respeitar_horario = botConfig.respeitar_horario_funcionamento ?? 
                                botConfig['respeitar_horario_funcionamento'] ?? 
                                false;
      
      console.log(`[BOT] Respeitar horario funcionamento: ${respeitar_horario}`);
      
      let empresaAberta = true;
      if (respeitar_horario) {
        empresaAberta = await isEmpresaAberta(empresa.id);
        console.log(`[BOT] Empresa aberta: ${empresaAberta}`);
      }
      
      // Gerar link do cardapio
      const linkCardapio = getCardapioLink(empresa);
      console.log(`[BOT] Link cardapio: ${linkCardapio}`);
      
      // Funcao auxiliar para processar mensagem (substituir placeholders e corrigir /loja/ para /menu/)
      const processarMensagem = (texto: string): string => {
        return texto
          .replace('{LINK_CARDAPIO}', linkCardapio)
          .replace(/\/loja\//g, '/menu/');
      };
      
      // Preparar mensagens
      const mensagens: string[] = [];
      
      // Se empresa esta fechada e tem mensagem de fora de horario
      if (!empresaAberta && botConfig.mensagem_fora_horario) {
        console.log(`[BOT] Empresa fechada, enviando mensagem fora de horario`);
        mensagens.push(processarMensagem(botConfig.mensagem_fora_horario));
      } else {
        // Empresa aberta ou nao respeita horario - enviar mensagens normais
        if (botConfig.mensagem_1_ativa && botConfig.mensagem_1_texto) {
          mensagens.push(processarMensagem(botConfig.mensagem_1_texto));
        }
        
        if (botConfig.mensagem_2_ativa && botConfig.mensagem_2_texto) {
          mensagens.push(processarMensagem(botConfig.mensagem_2_texto));
        }
        
        if (botConfig.mensagem_3_ativa && botConfig.mensagem_3_texto) {
          mensagens.push(processarMensagem(botConfig.mensagem_3_texto));
        }
      }
      
      if (mensagens.length === 0) {
        console.log(`[BOT] Nenhuma mensagem configurada para empresa ${empresa.id}`);
        return NextResponse.json({ received: true, no_messages: true });
      }
      
      // ========== TEMPO DE SEGURANCA: trava atomica no banco ==========
      // Garante que, mesmo com webhooks simultaneos em instancias serverless
      // diferentes (ou reenvios da Evolution), apenas UMA execucao envie a
      // saudacao. As demais sao bloqueadas aqui, ANTES de qualquer envio.
      const claimed = await tryClaimSaudacao(empresa.id, phone, COOLDOWN_HOURS * 60);
      if (!claimed) {
        console.log(`[BOT] Saudacao ja reivindicada para ${maskPhoneForLog(phone)} (trava de seguranca), ignorando duplicata`);
        return NextResponse.json({ received: true, duplicate_blocked: true });
      }
      
      console.log(`[BOT] Enviando ${mensagens.length} mensagem(ns) de saudacao...`);
      
      // Enviar mensagens com delay
      const delayMs = (botConfig.delay_entre_mensagens || 2) * 1000;
      let enviadas = 0;
      
      for (let i = 0; i < mensagens.length; i++) {
        const result = await sendMessage(empresa.id, instanceName, phone, mensagens[i]);
        if (result === 'human_mode' || result === 'customer_mode_unavailable') {
          if (enviadas === 0) {
            await releaseSaudacao(empresa.id, phone);
            recentContactsCache.delete(lockKey);
          } else {
            // Já houve envio: preserve o cooldown para não repetir a saudação parcial.
            await markAsContacted(empresa.id, phone);
          }
          return greetingBlockedResponse(result, enviadas);
        }
        if (result === 'sent') enviadas++;
        
        // Delay entre mensagens (exceto na ultima)
        if (i < mensagens.length - 1) {
          await delay(delayMs);
        }
      }

      // Se NENHUMA mensagem foi enviada (ex.: Evolution fora do ar), faz rollback
      // da trava e limpa o cache para que a proxima mensagem do cliente tente de
      // novo — em vez de deixa-lo bloqueado por 1h sem ter recebido nada.
      if (enviadas === 0) {
        console.error(`[BOT] Nenhuma mensagem enviada para ${maskPhoneForLog(phone)} — revertendo trava para permitir nova tentativa`);
        await releaseSaudacao(empresa.id, phone);
        recentContactsCache.delete(lockKey);
        // 5xx sinaliza falha transitória para a Evolution aplicar as tentativas
      // configuradas no servidor (retry/backoff). O claim foi revertido acima.
      return NextResponse.json({ received: false, messages_sent: 0, send_failed: true, retryable: true }, { status: 503 });
      }

      // Marcar cliente como contatado (persistir no banco)
      await markAsContacted(empresa.id, phone);
      
      console.log(`[BOT] Saudacao completa: ${enviadas}/${mensagens.length} mensagens enviadas`);
      
      return NextResponse.json({ 
        received: true, 
        messages_sent: enviadas,
        total_messages: mensagens.length 
      });
      
    } finally {
      // SEMPRE libera o lock de processamento (mas mantem o cache)
      processingLock.delete(lockKey);
      console.log(`[BOT] Lock liberado para ${maskPhoneForLog(phone)}`);
    }
    
  } catch (error: any) {
    console.error('[BOT] Erro no webhook:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
