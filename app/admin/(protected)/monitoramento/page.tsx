'use client';


import { MorphingInfinity } from '@/components/ui/morphing-infinity';
import { useEffect, useRef, useState } from 'react';
import {
    getCronStatuses,
    getCronRunHistory,
    triggerCron,
    type CronStatus,
} from '@/app/actions/cron-monitoring';
import { cronOriginFromSummary } from '@/lib/cron-origin';
import type { CronLastRun } from '@/lib/cron-logger';
import { Activity, CheckCircle, XCircle, Clock, Play, RefreshCw, AlertTriangle, ChevronDown, ChevronRight } from 'lucide-react';

function formatDateTime(iso: string | null | undefined): string {
    if (!iso) return '—';
    try {
        return new Date(iso).toLocaleString('pt-BR', {
            day: '2-digit',
            month: '2-digit',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
        });
    } catch {
        return '—';
    }
}

/** Ha quanto tempo rodou (texto relativo simples). */
function timeAgo(iso: string | null | undefined, now: number): string {
    if (!iso) return 'nunca executado';
    const diffMs = now - Date.parse(iso);
    if (!Number.isFinite(diffMs)) return 'horário indisponível';
    const min = Math.floor(diffMs / 60000);
    if (min < 1) return 'agora há pouco';
    if (min < 60) return `há ${min} min`;
    const hrs = Math.floor(min / 60);
    if (hrs < 24) return `há ${hrs} h`;
    const dias = Math.floor(hrs / 24);
    return `há ${dias} dia${dias > 1 ? 's' : ''}`;
}

function isStale(iso: string | null | undefined, overdueAfterMinutes: number, now: number): boolean {
    if (!iso) return false;
    const lastRun = Date.parse(iso);
    return Number.isFinite(lastRun) && now - lastRun >= overdueAfterMinutes * 60_000;
}

function durationLabel(minutes: number): string {
    return minutes % 60 === 0 ? `${minutes / 60} h` : `${minutes} min`;
}

function SummaryBadges({ summary }: { summary: Record<string, unknown> | null }) {
    if (!summary || Object.keys(summary).length === 0) {
        return <span className="text-slate-500 text-sm">Sem dados</span>;
    }
    // Chaves de texto longo (motivos de erro/falha) sao exibidas como alerta, nao como badge.
    const textKeys = ['motivoFalhas', 'error', 'erro'];
    const entries = Object.entries(summary).filter(([key]) => key !== 'trigger_origin');
    if (entries.length === 0) return <span className="text-slate-500 text-sm">Sem dados</span>;
    const badges = entries.filter(([k]) => !textKeys.includes(k));
    const texts = entries.filter(([k]) => textKeys.includes(k));

    return (
        <div className="flex flex-col gap-2">
            {badges.length > 0 && (
                <div className="flex flex-wrap gap-2">
                    {badges.map(([k, v]) => (
                        <span
                            key={k}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#09090b] border border-[#27272a] text-xs text-slate-300"
                        >
                            <span className="text-slate-500">{
                                k === 'alerta_discord_aceito' ? 'Alertas aceitos pelo Discord' :
                                k === 'alerta_discord_nao_confirmado' ? 'Alertas não confirmados pelo Discord' :
                                k === 'lojas_sem_checagem_completa' ? 'Lojas com checagem incompleta' :
                                k === 'lista_de_lojas_nao_confirmada' ? 'Lista de lojas não confirmada' : k
                            }:</span>
                            <span className="font-semibold text-white">{String(v)}</span>
                        </span>
                    ))}
                </div>
            )}
            {texts.map(([k, v]) => (
                <div
                    key={k}
                    className="flex items-start gap-1.5 text-xs text-red-300 bg-red-500/10 border border-red-500/30 rounded-md px-2.5 py-1.5"
                >
                    <AlertTriangle className="size-3.5 shrink-0 mt-0.5" />
                    <span className="break-words">{String(v)}</span>
                </div>
            ))}
        </div>
    );
}

function originLabel(run: CronLastRun): string {
    const origin = cronOriginFromSummary(run.summary);
    if (origin === 'manual') return 'Manual';
    if (origin === 'scheduled') return 'Agendada';
    return 'Origem não identificada';
}

function CronCard({ cron, now, onChanged }: { cron: CronStatus; now: number; onChanged: () => Promise<void> }) {
    const [running, setRunning] = useState(false);
    const [expanded, setExpanded] = useState(false);
    const [history, setHistory] = useState<CronLastRun[]>([]);
    const [loadingHistory, setLoadingHistory] = useState(false);
    const [historyUnavailable, setHistoryUnavailable] = useState(false);
    const historyRequest = useRef(0);
    const [feedback, setFeedback] = useState<{ kind: 'success' | 'warning' | 'error'; message: string } | null>(null);

    const last = cron.lastRun;
    const lastScheduled = cron.lastScheduledRun;
    const stale = isStale(lastScheduled?.created_at, cron.overdueAfterMinutes, now);
    const errored = lastScheduled?.status === 'error';

    const handleRun = async () => {
        setRunning(true);
        setFeedback(null);
        try {
            const res = await triggerCron(cron.jobName);
            if (res.success) {
                setFeedback({ kind: 'success', message: 'Disparado com sucesso.' });
            } else if (res.pendingStores !== undefined) {
                const pending = res.pendingStores;
                const count = pending === 1
                    ? '1 loja ficou sem checagem completa.'
                    : `${pending} lojas ficaram sem checagem completa.`;
                setFeedback({ kind: 'warning', message: `Checagem incompleta: ${count} Consulte o resultado e o histórico.` });
            } else {
                setFeedback({ kind: 'error', message: `Erro: ${res.error ?? 'Não foi possível confirmar a execução.'}` });
            }
            if (res.success || res.refreshMonitoring) {
                const shouldRefreshHistory = expanded || cron.jobName === 'evolution-watchdog';
                await Promise.all([onChanged(), shouldRefreshHistory ? loadHistory() : undefined]);
            }
        } catch {
            setFeedback({ kind: 'error', message: 'Erro: Não foi possível confirmar a execução.' });
        } finally {
            setRunning(false);
        }
    };

    const loadHistory = async () => {
        const request = ++historyRequest.current;
        setLoadingHistory(true);
        try {
            const rows = await getCronRunHistory(cron.jobName);
            if (request === historyRequest.current) {
                setHistory(rows);
                setHistoryUnavailable(false);
            }
        } catch {
            if (request === historyRequest.current) setHistoryUnavailable(true);
        } finally {
            if (request === historyRequest.current) setLoadingHistory(false);
        }
    };

    const toggleExpand = () => {
        const next = !expanded;
        setExpanded(next);
        if (next && (history.length === 0 || historyUnavailable)) loadHistory();
    };

    // Cor do indicador de status
    let statusColor = 'text-emerald-400';
    let StatusIcon = CheckCircle;
    let statusLabel = 'Operando';
    if (!lastScheduled) {
        statusColor = 'text-slate-500';
        StatusIcon = Clock;
        statusLabel = 'Sem execução automática identificada';
    } else if (errored) {
        statusColor = 'text-red-400';
        StatusIcon = XCircle;
        statusLabel = stale ? 'Falhou e está atrasado' : 'Falhou';
    } else if (stale) {
        statusColor = 'text-amber-400';
        StatusIcon = AlertTriangle;
        statusLabel = 'Atrasado';
    }

    return (
        <div className="bg-[#111113] border border-[#27272a] rounded-2xl p-6">
            <div className="flex items-start justify-between gap-4 flex-wrap">
                <div className="flex items-start gap-3">
                    <div className={`mt-0.5 ${statusColor}`}>
                        <StatusIcon className="size-6" />
                    </div>
                    <div>
                        <h3 className="font-bold text-white text-lg">{cron.label}</h3>
                        <p className="text-sm text-slate-400 mt-0.5 max-w-xl">{cron.description}</p>
                        <p className="text-xs text-slate-400 mt-1">
                            Frequência esperada: a cada {durationLabel(cron.expectedIntervalMinutes)}
                            {' · '}Atraso a partir de {durationLabel(cron.overdueAfterMinutes)}
                        </p>
                        <div className="flex items-center gap-2 mt-2 text-sm">
                            <span className={`font-semibold ${statusColor}`}>{statusLabel}</span>
                            <span className="text-slate-600">•</span>
                            <span className="text-slate-400">Último disparo automático: {lastScheduled ? timeAgo(lastScheduled.created_at, now) : 'sem registro identificado'}</span>
                        </div>
                    </div>
                </div>

                <button
                    onClick={handleRun}
                    disabled={running}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-gradient-to-r from-orange-500 to-orange-600 hover:from-orange-600 hover:to-orange-700 disabled:opacity-60 text-white text-sm font-semibold transition-all shadow-lg shadow-orange-500/20"
                >
                    {running ? <MorphingInfinity className="size-4" /> : <Play className="size-4" />}
                    Executar agora
                </button>
            </div>

            {/* Detalhes do ultimo disparo */}
            <div className="mt-5 pt-5 border-t border-[#27272a]/60 grid sm:grid-cols-2 gap-4">
                <div>
                    <p className="text-xs uppercase tracking-wide text-slate-500 mb-1">Última execução registrada</p>
                    <p className="text-sm text-white">{formatDateTime(last?.created_at)}</p>
                    {last && (
                        <p className="text-xs text-slate-400 mt-1">
                            {originLabel(last)}{' · '}{last.status === 'error' ? 'Execução com falha' : 'Execução sem falha registrada'}
                        </p>
                    )}
                    {last?.duration_ms != null && (
                        <p className="text-xs text-slate-500 mt-1">Duração: {last.duration_ms} ms</p>
                    )}
                </div>
                <div>
                    <p className="text-xs uppercase tracking-wide text-slate-500 mb-2">Resultado</p>
                    <SummaryBadges summary={last?.summary ?? null} />
                </div>
            </div>

            {feedback && (
                <div
                    role={feedback.kind === 'success' ? 'status' : 'alert'}
                    className={`mt-4 text-sm rounded-lg px-3 py-2 ${
                        feedback.kind === 'error'
                            ? 'bg-red-500/10 text-red-400 border border-red-500/30'
                            : feedback.kind === 'warning'
                                ? 'bg-amber-500/10 text-amber-400 border border-amber-500/30'
                                : 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/30'
                    }`}
                >
                    {feedback.message}
                </div>
            )}

            {/* Historico */}
            <button
                onClick={toggleExpand}
                className="mt-4 inline-flex items-center gap-1.5 text-sm text-slate-400 hover:text-white transition-colors"
            >
                {expanded ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
                Histórico recente
            </button>

            {expanded && (
                <div className="mt-3 space-y-2">
                    {historyUnavailable && (
                        <div className="flex items-center gap-3 flex-wrap text-sm text-amber-300">
                            <span role="alert">
                                Não foi possível consultar o histórico.
                                {history.length > 0 && ' Exibindo os últimos dados disponíveis.'}
                            </span>
                            <button
                                type="button"
                                onClick={loadHistory}
                                disabled={loadingHistory}
                                className="underline disabled:opacity-60"
                            >
                                Tentar carregar o histórico novamente
                            </button>
                        </div>
                    )}
                    {loadingHistory && history.length === 0 ? (
                        <div className="flex items-center gap-2 text-slate-500 text-sm">
                            <MorphingInfinity className="size-4" /> Carregando...
                        </div>
                    ) : history.length === 0 ? (
                        !historyUnavailable && <p className="text-sm text-slate-500">Nenhuma execução registrada ainda.</p>
                    ) : (
                        history.map((h, i) => (
                            <div
                                key={i}
                                className="flex items-center justify-between gap-4 flex-wrap bg-[#09090b] border border-[#27272a]/60 rounded-lg px-3 py-2"
                            >
                                <div className="flex items-center gap-2">
                                    {h.status === 'error' ? (
                                        <XCircle className="size-4 text-red-400" />
                                    ) : (
                                        <CheckCircle className="size-4 text-emerald-400" />
                                    )}
                                    <span className="text-sm text-slate-300">{formatDateTime(h.created_at)}</span>
                                    <span className="text-xs text-slate-400">{originLabel(h)}</span>
                                </div>
                                <SummaryBadges summary={h.summary} />
                            </div>
                        ))
                    )}
                </div>
            )}
        </div>
    );
}

export default function MonitoramentoPage() {
    const [crons, setCrons] = useState<CronStatus[]>([]);
    const [loading, setLoading] = useState(true);
    const [statusesUnavailable, setStatusesUnavailable] = useState(false);
    const statusRequest = useRef(0);
    const [now, setNow] = useState(() => Date.now());

    const load = async () => {
        const request = ++statusRequest.current;
        setLoading(true);
        try {
            const data = await getCronStatuses();
            if (request === statusRequest.current) {
                setCrons(data);
                setStatusesUnavailable(false);
            }
        } catch {
            if (request === statusRequest.current) setStatusesUnavailable(true);
        } finally {
            if (request === statusRequest.current) setLoading(false);
        }
    };

    useEffect(() => {
        queueMicrotask(load);
        const timer = window.setInterval(() => setNow(Date.now()), 60_000);
        return () => window.clearInterval(timer);
    }, []);

    return (
        <div className="max-w-5xl mx-auto">
            <div className="flex items-center justify-between gap-4 mb-6 flex-wrap">
                <div className="flex items-center gap-3">
                    <div className="size-12 bg-gradient-to-br from-orange-500 to-orange-600 rounded-xl flex items-center justify-center text-white shadow-lg shadow-orange-500/20">
                        <Activity className="size-6" />
                    </div>
                    <div>
                        <h1 className="text-2xl font-bold text-white">Monitoramento de Cobrança</h1>
                        <p className="text-slate-400 text-sm">Status dos disparos automáticos de cobrança e renovação.</p>
                    </div>
                </div>
                <button
                    onClick={load}
                    disabled={loading}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#111113] border border-[#27272a] hover:border-orange-500/50 text-slate-300 hover:text-white text-sm font-medium transition-all"
                >
                    {loading ? (
          <MorphingInfinity className="size-4" aria-hidden="true" />
        ) : (
          <RefreshCw className="size-4" aria-hidden="true" />
        )}
                    Atualizar
                </button>
            </div>

            {statusesUnavailable && (
                <p role="alert" className="mb-4 text-sm text-amber-300">
                    Não foi possível consultar o status das rotinas.
                    {crons.length > 0 && ' Exibindo os últimos dados disponíveis.'}
                    {' Use Atualizar para tentar novamente.'}
                </p>
            )}

            {loading && crons.length === 0 ? (
                <div className="flex items-center justify-center py-20 text-slate-500">
                    <MorphingInfinity className="size-6 mr-2" /> Carregando...
                </div>
            ) : (
                <div className="space-y-5">
                    {crons.map((cron) => (
                        <CronCard key={cron.jobName} cron={cron} now={now} onChanged={load} />
                    ))}

                    <div className="flex items-start gap-3 p-4 bg-[#111113] border border-[#27272a] rounded-xl text-sm text-slate-400">
                        <AlertTriangle className="size-5 text-amber-400 shrink-0 mt-0.5" />
                        <p>
                            O aviso de atraso considera apenas execuções identificadas como automáticas.
                            Se aparecer <span className="text-amber-400 font-medium">Atrasado</span>, verifique o agendador.
                            Use <span className="text-white font-medium">Executar agora</span> para disparar manualmente.
                        </p>
                    </div>
                </div>
            )}
        </div>
    );
}
