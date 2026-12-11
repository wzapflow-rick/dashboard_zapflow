const EVO_URL = process.env.EVOLUTION_URL || 'https://evo.wzapflow.com.br';
const EVO_KEY = process.env.EVOLUTION_API_KEY || '';

// A Evolution já respondeu tanto com HTTP 404 quanto com `error: true`
// dentro de um 2xx. Um 404 genérico da rota não significa instância ausente.
function isMissingInstance(payload: any): boolean {
    const messages = [payload?.message, payload?.response?.message];
    return messages.flat().some((message) =>
        typeof message === 'string' && /\binstance does not exist\b/i.test(message),
    );
}

type EvolutionResponse = {
    data: any;
    error: any;
    httpStatus?: number;
    missingInstance?: true;
};

type EvolutionBudget = { remainingMs: () => number; beforeMutation: () => void };

async function evoFetch(path: string, method: string = 'GET', body?: any, timeoutMs = 25000, budget?: EvolutionBudget): Promise<EvolutionResponse> {
    // Timeout explicito: sem isso, uma instancia travada no servidor Evolution
    // deixa a server action pendurada por ~60s ate o gateway derrubar.
    const controller = new AbortController();
    const allowedMs = Math.min(timeoutMs, budget?.remainingMs() ?? timeoutMs);
    const timer = setTimeout(() => controller.abort(), allowedMs);

    try {
        const res = await fetch(`${EVO_URL}${path}`, {
            method,
            headers: {
                'Content-Type': 'application/json',
                'apikey': EVO_KEY,
            },
            body: body ? JSON.stringify(body) : undefined,
            cache: 'no-store',
            signal: controller.signal,
        });

        // Le como texto primeiro: a Evolution/nginx pode devolver HTML (502/504)
        // em vez de JSON, e um res.json() cego quebraria com "Unexpected token '<'".
        const rawText = await res.text();
        const contentType = res.headers.get('content-type') || '';
        const looksLikeHtml = rawText.trimStart().startsWith('<');

        let data: any = null;
        if (!looksLikeHtml && (contentType.includes('json') || rawText.trim().startsWith('{') || rawText.trim().startsWith('['))) {
            try {
                data = JSON.parse(rawText);
            } catch {
                data = null;
            }
        }

        const instanceOperation = /^\/instance\/(connectionState|restart|connect)\//.test(path);
        if (instanceOperation && (res.status === 400 || res.status === 404 || (res.ok && data?.error === true))
            && isMissingInstance(data)) {
            if (path.startsWith('/instance/connectionState/')) {
                // Mantém "close" para telas de configuração e revela a distinção ao monitor.
                return { error: null, data: { state: 'close' }, missingInstance: true };
            }
            return { error: 'Instância não encontrada na Evolution', data: null, missingInstance: true };
        }
        if (instanceOperation && res.ok && data?.error === true) {
            return { error: 'A Evolution rejeitou a operação da instância', data: null };
        }

        // Resposta HTML = gateway error (nginx 502/504): o servidor Evolution
        // esta fora do ar ou sobrecarregado. Mensagem clara em vez do crash.
        // /webhook/find devolve JSON null quando a instância não tem webhook.
        const webhookAbsent = path.startsWith('/webhook/find/') && rawText.trim() === 'null';
        if (!webhookAbsent && (looksLikeHtml || (data === null && rawText.length > 0) ||
            (path.startsWith('/webhook/find/') && data === null))) {
            console.error(`Evolution API HTML/nao-JSON [${method} ${path}] status ${res.status}`);
            return {
                error: `Servidor WhatsApp indisponível (erro ${res.status || 'gateway'}). O servidor da Evolution está fora do ar ou sobrecarregado — reinicie o container da Evolution e tente novamente.`,
                data: null,
                httpStatus: res.status,
            };
        }

        if (!res.ok) {
            const errorMsg = JSON.stringify(data ?? {});
            console.error(`Evolution API Error [${method} ${path}]:`, res.status);

            // Detecta erros específicos do Prisma/banco de dados
            if (errorMsg.includes('PrismaClient') || errorMsg.includes('database') || res.status === 500) {
                return {
                    error: 'Servidor WhatsApp temporariamente indisponível. Tente novamente em alguns minutos.',
                    data: null,
                };
            }

            return { error: data?.message || `Erro na Evolution API (HTTP ${res.status})`, data: null, httpStatus: res.status };
        }

        return { error: null, data };
    } catch (err: any) {
        if (err?.name === 'AbortError') {
            console.error(`Evolution Fetch Timeout [${method} ${path}] apos ${allowedMs}ms`);
            return {
                error: 'O servidor WhatsApp não respondeu a tempo. Provavelmente há uma instância travada no servidor Evolution — reinicie o serviço e tente novamente.',
                data: null,
            };
        }
        console.error(`Evolution Fetch Exception [${method} ${path}]`);
        return { error: 'Falha de conexão com a Evolution API', data: null };
    } finally {
        clearTimeout(timer);
    }
}

export async function createEvolutionInstance(empresaId: string | number) {
    const instanceName = `zapflow_${empresaId}`;
    console.log('[v0] createEvolutionInstance - empresaId:', empresaId, 'instanceName:', instanceName);

    // Verifica se já existe
    const existing = await evoFetch(`/instance/fetchInstances`);
    
    if (existing.data) {
        const instances = Array.isArray(existing.data) ? existing.data : [];
        console.log('[v0] Total instances found:', instances.length);
        const found = instances.find((i: any) =>
            i.instance?.instanceName === instanceName || i.name === instanceName
        );
        if (found) {
            console.log('[v0] Instance already exists:', instanceName);
            return { instanceName, alreadyExists: true };
        }
    }

    // Se houve erro ao buscar instâncias (ex: Evolution API com problema)
    if (existing.error) {
        console.error('[v0] Erro ao buscar instâncias existentes');
        return { error: existing.error };
    }

    // Cria a instância (timeout maior: o create do Baileys costuma demorar)
    console.log('[v0] Creating new instance:', instanceName);
    const result = await evoFetch('/instance/create', 'POST', {
        instanceName,
        qrcode: true,
        integration: 'WHATSAPP-BAILEYS',
    }, 40000);

    if (result.error) return { error: result.error };

    // Com qrcode: true, a Evolution ja devolve o QR na resposta do create.
    // Extraimos aqui para exibir imediatamente, sem depender de um 2o request.
    const qrcode = result.data?.qrcode?.base64 || result.data?.base64 || null;
    const pairingCode = result.data?.qrcode?.pairingCode || result.data?.qrcode?.code || null;

    return { instanceName, data: result.data, qrcode, pairingCode };
}

/**
 * Busca o QR Code de uma instância.
 */
export async function getEvolutionQRCode(instanceName: string) {
    const result = await evoFetch(`/instance/connect/${instanceName}`);
    if (result.error) return { error: result.error };

    const qrcode = result.data?.base64 || result.data?.qrcode?.base64 || null;
    const pairingCode = result.data?.code || null;

    return { qrcode, pairingCode };
}

/**
 * Verifica o status de conexão de uma instância.
 */
export async function getInstanceStatus(instanceName: string, budget?: EvolutionBudget) {
    const result = await evoFetch(`/instance/connectionState/${instanceName}`, 'GET', undefined, undefined, budget);
    if (result.error) return { error: result.error, state: null };

    if (result.missingInstance) return { state: 'close', missingInstance: true };
    const state = result.data?.instance?.state || result.data?.state || 'unknown';
    return { state };
}

/**
 * Reinicia a sessao de uma instancia sem apagar as credenciais salvas, entao o
 * WhatsApp reconecta sozinho, sem novo QR Code. Resolve a sessao "zumbi" em que
 * a Evolution mostra "open" mas parou de receber mensagens.
 * Tenta PUT apenas se POST não estiver disponível nessa instalação.
 */
export async function restartEvolutionInstance(instanceName: string, budget?: EvolutionBudget) {
    budget?.beforeMutation();
    let result = await evoFetch(`/instance/restart/${instanceName}`, 'POST', undefined, 30000, budget);
    if (!result.missingInstance && (result.httpStatus === 404 || result.httpStatus === 405)) {
        budget?.beforeMutation();
        result = await evoFetch(`/instance/restart/${instanceName}`, 'PUT', undefined, 30000, budget);
    }
    if (result.missingInstance) return { outcome: 'missing' } as const;
    if (result.error) return { outcome: 'failed' } as const;
    return { outcome: 'accepted' } as const;
}

/**
 * Pede para a instancia reconectar usando a sessao salva. Se as credenciais
 * ainda forem validas, conecta sem QR; caso contrario a Evolution devolve um QR.
 */
export async function reconnectEvolutionInstance(instanceName: string, budget?: EvolutionBudget) {
    budget?.beforeMutation();
    const result = await evoFetch(`/instance/connect/${instanceName}`, 'GET', undefined, 30000, budget);
    if (result.missingInstance) return { outcome: 'missing' } as const;
    if (result.error) return { outcome: 'failed' } as const;
    const needsQr = Boolean(result.data?.base64 || result.data?.qrcode?.base64 || result.data?.code || result.data?.qrcode?.code);
    return { outcome: needsQr ? 'needs_qr' as const : 'accepted' as const };
}

const webhookEvents = ['MESSAGES_UPSERT', 'CONNECTION_UPDATE'];

function expectedWebhookUrl() {
    return process.env.NEXT_PUBLIC_APP_URL
        ? `${process.env.NEXT_PUBLIC_APP_URL}/api/webhooks/evolution`
        : 'https://cardapio.wzapflow.com.br/api/webhooks/evolution';
}

async function inspectInstanceWebhook(instanceName: string, webhookUrl: string, budget?: EvolutionBudget) {
    const { data, error } = await evoFetch(`/webhook/find/${instanceName}`, 'GET', undefined, undefined, budget);
    if (error) return { status: 'failed', error } as const;
    const configured = data && Object.prototype.hasOwnProperty.call(data, 'webhook')
        ? data.webhook : data;
    if (data?.error !== true && configured === null) return { status: 'needs_update' } as const;
    if (!configured || typeof configured.enabled !== 'boolean' || data?.error === true) {
        return { status: 'failed', error: 'Resposta inválida ao consultar o webhook.' } as const;
    }

    const events = Array.isArray(configured.events) ? configured.events : [];
    const byEvents = configured.webhookByEvents ?? configured.byEvents ?? configured.webhook_by_events;
    const base64 = configured.webhookBase64 ?? configured.base64 ?? configured.webhook_base64;
    const actualUrl = typeof configured.url === 'string' ? configured.url.replace(/\/+$/, '') : '';
    const valid = configured.enabled &&
        actualUrl === webhookUrl.replace(/\/+$/, '') &&
        webhookEvents.every((event) => events.includes(event)) &&
        byEvents !== true && base64 !== true;

    return { status: valid ? 'verified' : 'needs_update' } as const;
}

async function writeAndVerifyWebhook(instanceName: string, webhookUrl: string, budget?: EvolutionBudget) {
    budget?.beforeMutation();
    const result = await evoFetch(`/webhook/set/${instanceName}`, 'POST', {
        webhook: {
            enabled: true,
            url: webhookUrl,
            byEvents: false,
            base64: false,
            events: webhookEvents,
        },
    }, undefined, budget);
    if (result.error || result.data?.error === true) {
        console.error('[Evolution] Erro ao configurar webhook');
        return { outcome: 'update_failed', error: result.error || 'A Evolution rejeitou a configuração do webhook.' } as const;
    }

    const readback = await inspectInstanceWebhook(instanceName, webhookUrl, budget);
    if (readback.status === 'failed') {
        console.error('[Evolution] Webhook foi salvo, mas não pôde ser verificado');
        return { outcome: 'unverified', error: `Webhook salvo, mas a verificação falhou: ${readback.error}` } as const;
    }
    if (readback.status !== 'verified') {
        console.error('[Evolution] Configuração do webhook diverge do esperado');
        return { outcome: 'unverified', error: 'A Evolution aceitou a configuração, mas a leitura confirmou uma divergência.' } as const;
    }
    return { outcome: 'updated' } as const;
}

/**
 * Configuração explícita: mantém a gravação para criação e configuração manual.
 */
export async function configureInstanceWebhook(instanceName: string) {
    const result = await writeAndVerifyWebhook(instanceName, expectedWebhookUrl());
    return result.outcome === 'updated' ? { success: true } : { error: result.error };
}

/**
 * No monitor, só grava após confirmar ausência ou divergência. Uma leitura
 * indisponível não é motivo para sobrescrever a configuração atual.
 */
export async function ensureInstanceWebhook(instanceName: string, budget?: EvolutionBudget) {
    const url = expectedWebhookUrl();
    const current = await inspectInstanceWebhook(instanceName, url, budget);
    if (current.status === 'verified') return { outcome: 'verified' } as const;
    if (current.status === 'failed') return { outcome: 'check_failed' } as const;
    return writeAndVerifyWebhook(instanceName, url, budget);
}

/**
 * Cria instancia Evolution e configura webhook automaticamente.
 * Usada no signup para configurar tudo de uma vez.
 */
export async function setupEvolutionInstance(empresaId: string | number) {
    console.log('[Evolution] Setup completo para empresa:', empresaId);
    
    // 1. Criar instancia
    const createResult = await createEvolutionInstance(empresaId);
    
    if (createResult.error) {
        console.error('[Evolution] Erro ao criar instancia');
        return { error: createResult.error };
    }
    
    const instanceName = createResult.instanceName;
    
    if (!instanceName) {
        return { error: 'Instancia criada mas nome nao retornado' };
    }
    
    // 2. Configurar webhook (independente se ja existia ou nao)
    const webhookResult = await configureInstanceWebhook(instanceName);
    
    if (webhookResult.error) {
        console.warn('[Evolution] Webhook nao configurado, mas instancia criada');
        // Nao retorna erro pois a instancia foi criada - webhook pode ser configurado depois
    }
    
    return { 
        instanceName, 
        alreadyExists: createResult.alreadyExists,
        webhookConfigured: !webhookResult.error
    };
}
