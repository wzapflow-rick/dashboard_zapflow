import { NextRequest, NextResponse } from 'next/server';
import { pg } from '@/lib/postgres';
import { cronKeyMatches } from '@/lib/cron-auth';
import { getWatchdogResumeCursor, logCronRun } from '@/lib/cron-logger';
import { createScanBudget, nextScanCursor, rotateScanOrder, ScanBudgetEnded, waitAtMost } from '@/lib/watchdog-budget';
import { readCronOrigin } from '@/lib/cron-origin';
import { notifyWhatsAppDisconnected } from '@/lib/discord';
import {
    getInstanceStatus,
    restartEvolutionInstance,
    reconnectEvolutionInstance,
    ensureInstanceWebhook,
} from '@/lib/evolution';
import { claimInstanceRestart, getInstanceHealthMap, saveInstanceState } from '@/lib/evolution-health';

export const maxDuration = 300;

// Intervalo minimo entre restarts da mesma instancia.
const RESTART_COOLDOWN_MINUTES = 30;
// Depois de N restarts sem voltar a receber eventos, avisa no Discord.
const ALERT_AFTER_RESTARTS = 3;
const SETTLE_MS = 8_000;
const DISCORD_ALERT_TIMEOUT_MS = 5_000;
// Folga antes dos limites da plataforma (300 s) e do script de agendamento (290 s).
const SCAN_LIMIT_MS = 240_000;
const MUTATION_MARGIN_MS = 20_000;
const LOG_LIMIT_MS = 8_000;
const CURSOR_READ_LIMIT_MS = 2_000;

function isAuthorized(request: NextRequest): boolean {
    const secret = process.env.CRON_SECRET;
    if (!secret) return false;
    const auth = request.headers.get('authorization');
    const bearer = auth?.startsWith('Bearer ') ? auth.slice(7) : null;
    return cronKeyMatches(request.headers.get('x-cron-key'), secret) || cronKeyMatches(bearer, secret);
}

function minutesSince(date: string | null | undefined): number {
    if (!date) return Infinity;
    return (Date.now() - new Date(date).getTime()) / 60_000;
}

type Acao = 'ok' | 'reinicio_aceito' | 'reconectada' | 'precisa_qr' | 'aguardando_cooldown'
    | 'evolution_indisponivel' | 'instancia_ausente' | 'reparo_falhou' | 'conexao_nao_confirmada'
    | 'controle_reparo_indisponivel' | 'aguardando_conexao';

function isClosedState(state: string | null): boolean {
    return state === 'close' || state === 'disconnected';
}

type DiscordOutcome = 'aceito' | 'nao_confirmado';
type WebhookOutcome = Awaited<ReturnType<typeof ensureInstanceWebhook>>['outcome'];

async function handle(request: NextRequest) {
    if (!isAuthorized(request)) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const origin = readCronOrigin(request.headers);
    const startedAt = Date.now();
    const budget = createScanBudget(startedAt, SCAN_LIMIT_MS, MUTATION_MARGIN_MS);
    const log = (entry: Parameters<typeof logCronRun>[0]) =>
        waitAtMost(LOG_LIMIT_MS, () => logCronRun(entry)).catch(() => undefined);
    try {
        const empresas = await budget.wait(() => pg.raw<{ id: number; nome_fantasia: string | null; instancia_evolution: string }>(
            `SELECT id, nome_fantasia, instancia_evolution
               FROM empresas
              WHERE instancia_evolution IS NOT NULL AND instancia_evolution <> ''
              ORDER BY id`
        ));
        const resultados: Array<{
            instancia: string; estado: string | null; acao: Acao; motivo?: string;
            webhook?: WebhookOutcome; alerta_discord?: DiscordOutcome;
        }> = [];

        const resumeId = empresas.length > 1
            ? await waitAtMost(Math.min(CURSOR_READ_LIMIT_MS, budget.remainingMs()),
                () => getWatchdogResumeCursor(origin)).catch(() => null)
            : null;
        const orderedStores = rotateScanOrder(empresas, startedAt, resumeId);
        try {
            const health = await budget.wait(getInstanceHealthMap);
            for (const empresa of orderedStores) {
                const instancia = empresa.instancia_evolution;
                const h = health.get(instancia);
                const status = await getInstanceStatus(instancia, budget);
                budget.remainingMs();

                if (status.missingInstance) {
                    resultados.push({ instancia, estado: null, acao: 'instancia_ausente' });
                    continue;
                }

                if (status.error || !status.state || status.state === 'unknown') {
                    resultados.push({ instancia, estado: null, acao: 'evolution_indisponivel' });
                    continue;
                }

                const estado = status.state;
                if (estado === 'open') {
                    // A ausência de eventos pode ser apenas uma loja sem movimento.
                    const webhook = (await ensureInstanceWebhook(instancia, budget)).outcome;
                    await budget.wait(() => saveInstanceState(instancia, estado));
                    resultados.push({ instancia, estado, acao: 'ok', webhook });
                    continue;
                }

                if (estado === 'connecting') {
                    await budget.wait(() => saveInstanceState(instancia, estado));
                    resultados.push({ instancia, estado, acao: 'aguardando_conexao' });
                    continue;
                }

                // Só um estado explicitamente fechado permite alterar a sessão.
                if (!isClosedState(estado)) {
                    resultados.push({ instancia, estado, acao: 'evolution_indisponivel' });
                    continue;
                }

                if (h && minutesSince(h.ultimo_restart) < RESTART_COOLDOWN_MINUTES) {
                    await budget.wait(() => saveInstanceState(instancia, estado));
                    resultados.push({ instancia, estado, acao: 'aguardando_cooldown' });
                    continue;
                }

                // Outra execução pode ter reservado o reparo depois da leitura de health.
                budget.beforeMutation();
                const permit = await budget.wait(() => claimInstanceRestart(instancia, RESTART_COOLDOWN_MINUTES));
                if (permit.outcome !== 'claimed') {
                    resultados.push({
                        instancia, estado,
                        acao: permit.outcome === 'cooldown' ? 'aguardando_cooldown' : 'controle_reparo_indisponivel',
                    });
                    continue;
                }

                const motivo = `estado ${estado}`;
                console.log(`[WATCHDOG] Reiniciando ${instancia} (${empresa.nome_fantasia}): ${motivo}`);

                const restart = await restartEvolutionInstance(instancia, budget);
                budget.remainingMs();
                if (restart.outcome === 'missing') {
                    resultados.push({ instancia, estado: null, acao: 'instancia_ausente', motivo });
                    continue;
                }

                let depois: string | null = estado;
                let acao: Acao = 'reparo_falhou';
                if (restart.outcome === 'accepted') {
                    await budget.settle(SETTLE_MS);
                    const observado = await getInstanceStatus(instancia, budget);
                    budget.remainingMs();
                    if (observado.missingInstance) {
                        resultados.push({ instancia, estado: null, acao: 'instancia_ausente', motivo });
                        continue;
                    }
                    depois = observado.state;
                    acao = depois === 'open'
                        ? 'reinicio_aceito'
                        : depois === 'connecting' ? 'aguardando_conexao' : 'conexao_nao_confirmada';
                }

                if (isClosedState(depois)) {
                    const reconnect = await reconnectEvolutionInstance(instancia, budget);
                    budget.remainingMs();
                    if (reconnect.outcome === 'missing') {
                        resultados.push({ instancia, estado: null, acao: 'instancia_ausente', motivo });
                        continue;
                    }
                    if (reconnect.outcome === 'failed') {
                        acao = 'reparo_falhou';
                    } else {
                        await budget.settle(SETTLE_MS);
                        const observado = await getInstanceStatus(instancia, budget);
                        budget.remainingMs();
                        if (observado.missingInstance) {
                            resultados.push({ instancia, estado: null, acao: 'instancia_ausente', motivo });
                            continue;
                        }
                        depois = observado.state;
                        if (depois === 'open') {
                            acao = 'reconectada';
                        } else if (reconnect.outcome === 'needs_qr') {
                            // QR explícito requer ação mesmo se o estado ainda é connecting.
                            acao = 'precisa_qr';
                        } else {
                            acao = depois === 'connecting' ? 'aguardando_conexao' : 'conexao_nao_confirmada';
                        }
                    }
                }

                // Uma única verificação no estado final, inclusive após reiniciar.
                const webhook = depois === 'open' ? (await ensureInstanceWebhook(instancia, budget)).outcome : undefined;

                await budget.wait(() => saveInstanceState(instancia, depois || estado));
                const restarts = permit.attempts;

                const recoveryNotConfirmed = depois !== 'open' && acao !== 'aguardando_conexao';
                let alerta_discord: DiscordOutcome | undefined;
                if (acao === 'precisa_qr' || (recoveryNotConfirmed && restarts >= ALERT_AFTER_RESTARTS)) {
                    budget.beforeMutation();
                    try {
                        const accepted = await notifyWhatsAppDisconnected({
                            empresaId: empresa.id,
                            nomeFantasia: empresa.nome_fantasia || 'N/A',
                            instancia,
                            motivo:
                                acao === 'precisa_qr'
                                    ? 'Sessao perdida: a loja precisa ler o QR Code novamente'
                                    : `Não foi possível confirmar a reconexão após ${restarts} tentativas de reparo`,
                        }, { timeoutMs: DISCORD_ALERT_TIMEOUT_MS });
                        alerta_discord = accepted === true ? 'aceito' : 'nao_confirmado';
                    } catch {
                        alerta_discord = 'nao_confirmado';
                    }
                }

                budget.remainingMs();
                resultados.push({ instancia, estado: depois, acao, motivo, webhook, alerta_discord });
            }
        } catch (error) {
            if (!(error instanceof ScanBudgetEnded)) throw error;
        }

        const resumo = resultados.reduce<Record<string, number>>((acc, r) => {
            acc[r.acao] = (acc[r.acao] ?? 0) + 1;
            if (r.webhook === 'updated') acc.webhook_corrigido = (acc.webhook_corrigido ?? 0) + 1;
            if (r.webhook === 'check_failed' || r.webhook === 'update_failed' || r.webhook === 'unverified') {
                acc.webhook_falhou = (acc.webhook_falhou ?? 0) + 1;
            }
            if (r.alerta_discord === 'aceito') acc.alerta_discord_aceito = (acc.alerta_discord_aceito ?? 0) + 1;
            if (r.alerta_discord === 'nao_confirmado') {
                acc.alerta_discord_nao_confirmado = (acc.alerta_discord_nao_confirmado ?? 0) + 1;
            }
            return acc;
        }, {});

        const pending = empresas.length - resultados.length;
        if (pending > 0) resumo.lojas_sem_checagem_completa = pending;
        const success = pending === 0 && !resumo.webhook_falhou && !resumo.alerta_discord_nao_confirmado && !resultados.some(({ acao }) =>
            acao === 'reparo_falhou' || acao === 'evolution_indisponivel' ||
            acao === 'conexao_nao_confirmada' || acao === 'controle_reparo_indisponivel',
        );
        // Registra o resultado, mesmo parcial, sem devolver 500
        // por uma falha individual do provedor e prejudicar o agendador.
        await log({
            jobName: 'evolution-watchdog',
            origin,
            status: success ? 'success' : 'error',
            summary: { total: resultados.length, ...resumo, _watchdog_resume: nextScanCursor(orderedStores, resultados.length) },
            durationMs: Date.now() - startedAt,
        });

        return NextResponse.json({ success, resumo, resultados });
    } catch (error: any) {
        if (error instanceof ScanBudgetEnded) {
            const resumo = { lista_de_lojas_nao_confirmada: 1 };
            await log({ jobName: 'evolution-watchdog', origin,
                status: 'error', summary: resumo, durationMs: Date.now() - startedAt });
            return NextResponse.json({ success: false, resumo, resultados: [] });
        }
        console.error('[WATCHDOG] Erro:', error);
        await log({
            jobName: 'evolution-watchdog',
            origin,
            status: 'error',
            summary: { error: error?.message },
            durationMs: Date.now() - startedAt,
        });
        return NextResponse.json({ error: 'Erro no watchdog' }, { status: 500 });
    }
}

export const GET = handle;
export const POST = handle;
