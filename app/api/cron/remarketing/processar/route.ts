import { NextResponse } from 'next/server';
import { pg } from '@/lib/postgres';
import { cronKeyMatches, getCronKey } from '@/lib/cron-auth';
import { despacharFila } from '@/lib/remarketing-dispatch';
import { NAO_ENVIADA_PREFIX } from '@/lib/remarketing-fila-estado';
import {
  REMARKETING_CONFIG_TABLE,
  REMARKETING_FILA_TABLE,
  REMARKETING_HISTORICO_TABLE,
} from '@/lib/tables';

interface Config {
  api_key_cron: string;
  ativo: boolean;
  instance_name: string | null;
  horario_inicio: string;
  horario_fim: string;
  dias_semana: number[];
  limite_por_hora: number;
  intervalo_segundos: number;
}

/**
 * POST /api/cron/remarketing/processar
 * GET /api/cron/remarketing/processar?key=SUA_CHAVE (para testes no navegador)
 * 
 * Processa a fila de mensagens e envia via Evolution API.
 * Deve ser executado frequentemente (ex: a cada 5 minutos).
 * 
 * Headers (POST):
 *   x-cron-key: SUA_CHAVE_API
 * 
 * Query params (GET):
 *   key: SUA_CHAVE_API
 */

async function handleRequest(cronKey: string | null) {
  const config = await pg.findOne<Config>(REMARKETING_CONFIG_TABLE);
  
  if (!config) {
    return NextResponse.json({ error: 'Sistema nao configurado' }, { status: 400 });
  }
  
  if (!config.ativo) {
    return NextResponse.json({ error: 'Sistema desativado' }, { status: 400 });
  }
  
  if (!cronKeyMatches(cronKey, config.api_key_cron)) {
    return NextResponse.json({ error: 'Nao autorizado' }, { status: 401 });
  }
  
  if (!config.instance_name) {
    return NextResponse.json({ error: 'Instancia Evolution nao configurada' }, { status: 400 });
  }
  
  // Verificar horario permitido
  const agora = new Date();
  const horaAtual = agora.getHours() * 60 + agora.getMinutes();
  const [inicioH, inicioM] = config.horario_inicio.split(':').map(Number);
  const [fimH, fimM] = config.horario_fim.split(':').map(Number);
  const inicioMinutos = inicioH * 60 + inicioM;
  const fimMinutos = fimH * 60 + fimM;
  
  if (horaAtual < inicioMinutos || horaAtual > fimMinutos) {
    return NextResponse.json({
      success: true,
      message: 'Fora do horario de envio',
      enviados: 0,
    });
  }
  
  // Verificar dia da semana
  const diaAtual = agora.getDay();
  const diasSemana = Array.isArray(config.dias_semana) ? config.dias_semana : JSON.parse(config.dias_semana as unknown as string || '[]');
  if (!diasSemana.includes(diaAtual)) {
    return NextResponse.json({
      success: true,
      message: 'Dia nao permitido para envio',
      enviados: 0,
    });
  }
  
  // Verificar limite por hora
  const enviadosUltimaHora = await pg.raw<{ count: string }>(`
    SELECT COUNT(*) as count FROM "${REMARKETING_FILA_TABLE}"
    WHERE status = 'enviado' AND enviado_em >= NOW() - INTERVAL '1 hour'
  `);
  const totalUltimaHora = parseInt(enviadosUltimaHora[0]?.count || '0', 10);
  
  if (totalUltimaHora >= config.limite_por_hora) {
    return NextResponse.json({
      success: true,
      message: 'Limite por hora atingido',
      enviados: 0,
    });
  }
  
  const limiteRestante = config.limite_por_hora - totalUltimaHora;
  
  const EVO_URL = process.env.EVOLUTION_URL || 'https://evo.wzapflow.com.br';
  const EVO_KEY = process.env.EVOLUTION_API_KEY || '';
  
  if (!EVO_KEY) {
    return NextResponse.json({ error: 'Evolution API nao configurada' }, { status: 400 });
  }

  // Verificar se a instancia Evolution esta conectada antes de processar
  try {
    const statusResponse = await fetch(`${EVO_URL}/instance/connectionState/${config.instance_name}`, {
      method: 'GET',
      headers: { 'apikey': EVO_KEY },
    });
    
    const statusData = await statusResponse.json();
    const connectionState = statusData?.instance?.state || statusData?.state;
    
    if (connectionState !== 'open') {
      return NextResponse.json({
        success: false,
        message: `Instancia Evolution desconectada (state: ${connectionState}). Reconecte o WhatsApp no painel da Evolution.`,
        enviados: 0,
        connection_state: connectionState,
      });
    }
  } catch (err) {
    return NextResponse.json({
      success: false,
      message: `Erro ao verificar status da Evolution API: ${err instanceof Error ? err.message : 'Desconhecido'}`,
      enviados: 0,
    });
  }
  
  // Buscar itens pendentes da fila (ordenados por prioridade e data)
  const fila = await pg.raw<{ id: number }>(`
    SELECT id
    FROM "${REMARKETING_FILA_TABLE}"
    WHERE status = 'pendente' AND enviado_em IS NULL
      AND agendado_para <= NOW() AND COALESCE(tentativas, 0) < max_tentativas
      AND (COALESCE(tentativas, 0) = 0 OR erro LIKE $2)
    ORDER BY prioridade ASC, agendado_para ASC
    LIMIT $1
  `, [limiteRestante, NAO_ENVIADA_PREFIX + '%']);
  
  if (fila.length === 0) {
    return NextResponse.json({
      success: true,
      message: 'Nenhum item na fila',
      enviados: 0,
    });
  }
  
  let totalEnviados = 0;
  let totalErros = 0;
  
  let totalIncertos = 0;
  for (const item of fila) {
    try {
      const res = await despacharFila(item.id, {
        manual: false,
        instancia: config.instance_name,
        baseUrl: EVO_URL,
        apiKey: EVO_KEY,
      });
      if (res.status === 'enviado') totalEnviados++;
      if (res.status === 'erro') totalErros++;
      if (res.status === 'incerto') totalIncertos++;
      if (res.status === 'pulado') continue;
    } catch (error) {
      // Se o banco falhou ao reivindicar, não tentamos enviar fora do claim.
      console.error('[Cron Processar] Falha ao processar fila', item.id, error);
      totalErros++;
    }

    // Aguardar intervalo entre envios
    if (config.intervalo_segundos > 0) {
      await new Promise(resolve => setTimeout(resolve, config.intervalo_segundos * 1000));
    }
  }
  
  // Registrar execucao no historico
  try { await pg.create(REMARKETING_HISTORICO_TABLE, {
    tipo: 'cron_processar',
    descricao: `Processamento executado: ${totalEnviados} enviados, ${totalErros} erros, ${totalIncertos} para revisão`,
    dados: JSON.stringify({ totalEnviados, totalErros, totalIncertos }),
    created_at: new Date().toISOString(),
  }); } catch (error) { console.error('[Cron Processar] Falha ao registrar histórico da execução', error); }

  return NextResponse.json({
    success: true,
    message: 'Processamento concluido',
    enviados: totalEnviados,
    erros: totalErros,
    revisar: totalIncertos,
  });
}

export async function POST(request: Request) {
  try {
    const cronKey = getCronKey(request);
    return await handleRequest(cronKey);
  } catch (error) {
    console.error('[Cron Processar] Erro:', error);
    return NextResponse.json({ error: 'Erro interno' }, { status: 500 });
  }
}

export async function GET(request: Request) {
  try {
    const cronKey = getCronKey(request);
    return await handleRequest(cronKey);
  } catch (error) {
    console.error('[Cron Processar] Erro:', error);
    return NextResponse.json({ error: 'Erro interno' }, { status: 500 });
  }
}
