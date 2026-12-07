'use client';


import { MorphingInfinity } from '@/components/ui/morphing-infinity';
import React, { useState, useEffect } from 'react';
import { Truck, Calendar, Check, Clock, Filter } from 'lucide-react';
import { toast } from 'sonner';
import { DELIVERY_REVIEW_LABELS, type DeliveryForReview } from '@/lib/driver-settlement-review';

interface EntregadorAcerto {
    entregador_id: number;
    entregador_nome: string;
    telefone: string;
    veiculo: string;
    quantidade_entregas: number;
    quantidade_quitadas: number;
    quantidade_revisao: number;
    pedidos_revisao: DeliveryForReview[];
    sem_historico: number;
    pedidos_sem_historico: number[];
    pedidos_pendentes: number[];
    valor_total: number;
    pago_valor: number;
}

const EMPTY_TOTALS = { entregas: 0, valor: 0, pago: 0, revisar: 0 };
const money = (value: number) => value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export default function AcertosPage() {
    const [entregadores, setEntregadores] = useState<EntregadorAcerto[]>([]);
    const [totais, setTotais] = useState(EMPTY_TOTALS);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [periodo, setPeriodo] = useState('hoje');
    const [refresh, setRefresh] = useState(0);
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        const controller = new AbortController();
        setLoading(true);
        setError('');
        fetch(`/api/acertos?periodo=${periodo}`, { signal: controller.signal })
            .then(async res => {
                if (!res.ok) throw new Error('Não foi possível carregar os acertos.');
                const data = await res.json();
                if (controller.signal.aborted) return;
                setEntregadores(data.drivers || []);
                setTotais(data.totais || EMPTY_TOTALS);
            })
            .catch(() => {
                if (!controller.signal.aborted) {
                    setError('Não foi possível carregar os acertos. Tente novamente.');
                    setEntregadores([]);
                    setTotais(EMPTY_TOTALS);
                }
            })
            .finally(() => { if (!controller.signal.aborted) setLoading(false); });
        return () => controller.abort();
    }, [periodo, refresh]);

    const handlePeriodoChange = (next: string) => {
        if (next === periodo) return;
        setLoading(true);
        setPeriodo(next);
    };

    const registrarAcerto = async (driver: EntregadorAcerto) => {
        if (saving || loading || !driver.pedidos_pendentes.length) return;
        const amount = money(driver.valor_total);
        const count = driver.pedidos_pendentes.length;
        const label = count === 1 ? '1 entrega' : `${count} entregas`;
        if (!window.confirm(`Registrar ${amount} como já pago para ${driver.entregador_nome} (${label})? Só confirme se o pagamento já foi feito por fora.`)) return;
        setSaving(true);
        try {
            const res = await fetch('/api/acertos', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    entregador_id: driver.entregador_id,
                    valor_pago: driver.valor_total,
                    periodo,
                    pedido_ids: driver.pedidos_pendentes,
                    pago: true,
                }),
            });
            const data = await res.json();
            if (!res.ok || !data.success) toast.error(data.error || 'Não foi possível confirmar o registro.');
            else toast.success('Acerto registrado. Nenhum pagamento foi feito pelo sistema.');
        } catch {
            toast.error('O registro não foi confirmado. Confira a lista atualizada antes de tentar novamente.');
        } finally {
            setLoading(true);
            setRefresh(value => value + 1);
            setSaving(false);
        }
    };

    if (loading) {
        return (
            <div className="flex items-center justify-center h-64">
                <MorphingInfinity className="size-8 text-violet-500" />
            </div>
        );
    }

    if (error) {
        return (
            <div className="space-y-4 p-6">
                <p role="alert">{error}</p>
                <button onClick={() => setRefresh(value => value + 1)} className="underline">Tentar novamente</button>
            </div>
        );
    }

    return (
        <div className="space-y-6">
                    <header>
                        <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Controle de Entregadores</h1>
                        <p className="text-slate-500 dark:text-slate-400 text-sm mt-1">Acompanhe as entregas e calcule o que precisa pagar</p>
                    </header>

                    {/* Filtro de período */}
                    <div className="bg-white dark:bg-zinc-900 p-4 rounded-2xl border border-slate-200 dark:border-zinc-800/60">
                        <div className="flex items-center gap-4">
                            <Filter className="size-5 text-slate-400" />
                            <div className="flex gap-2">
                                {[
                                    { value: 'hoje', label: 'Hoje' },
                                    { value: 'semana', label: 'Últimos 7 dias' },
                                    { value: 'mes', label: 'Últimos 30 dias' }
                                ].map((p) => (
                                    <button
                                        key={p.value}
                                        onClick={() => handlePeriodoChange(p.value)}
                                        disabled={saving}
                                        className={`px-4 py-2 rounded-xl text-sm font-bold transition-colors ${periodo === p.value
                                                ? 'bg-violet-500 text-white'
                                                : 'bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200'
                                            }`}
                                    >
                                        {p.label}
                                    </button>
                                ))}
                            </div>
                        </div>
                    </div>

                    {/* Cards de resumo */}
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                        <div className="bg-white dark:bg-zinc-900 p-6 rounded-2xl border border-slate-200 dark:border-zinc-800/60">
                            <div className="flex items-center gap-3 mb-2">
                                <div className="size-10 bg-blue-100 dark:bg-blue-900/30 rounded-xl flex items-center justify-center">
                                    <Truck className="size-5 text-blue-600" />
                                </div>
                                <span className="text-sm text-slate-500 dark:text-slate-400">Total de Entregas</span>
                            </div>
                            <p className="text-3xl font-black text-slate-900 dark:text-white">{totais.entregas}</p>
                        </div>

                        <div className="bg-white dark:bg-zinc-900 p-6 rounded-2xl border border-slate-200 dark:border-zinc-800/60">
                            <div className="flex items-center gap-3 mb-2">
                                <div className="size-10 bg-amber-100 dark:bg-amber-900/30 rounded-xl flex items-center justify-center">
                                    <Clock className="size-5 text-amber-600" />
                                </div>
                                <span className="text-sm text-slate-500 dark:text-slate-400">Pendente</span>
                            </div>
                            <p className="text-3xl font-black text-amber-600">{money(totais.valor)}</p>
                        </div>

                        <div className="bg-white dark:bg-zinc-900 p-6 rounded-2xl border border-slate-200 dark:border-zinc-800/60">
                            <div className="flex items-center gap-3 mb-2">
                                <div className="size-10 bg-green-100 dark:bg-green-900/30 rounded-xl flex items-center justify-center">
                                    <Check className="size-5 text-green-600" />
                                </div>
                                <span className="text-sm text-slate-500 dark:text-slate-400">Quitado neste período</span>
                            </div>
                            <p className="text-3xl font-black text-green-600">
                                {money(totais.pago)}
                            </p>
                        </div>
                    </div>

                    {/* Lista de entregadores */}
                    <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-slate-200 dark:border-zinc-800/60 overflow-hidden">
                        <div className="overflow-x-auto">
                            <table className="w-full">
                                <thead className="bg-slate-50 dark:bg-zinc-800/50">
                                    <tr>
                                        <th className="px-6 py-3 text-left text-xs font-bold text-slate-500 dark:text-slate-400 uppercase">Entregador</th>
                                        <th className="px-6 py-3 text-center text-xs font-bold text-slate-500 dark:text-slate-400 uppercase">Veículo</th>
                                        <th className="px-6 py-3 text-center text-xs font-bold text-slate-500 dark:text-slate-400 uppercase">Entregas</th>
                                        <th className="px-6 py-3 text-right text-xs font-bold text-slate-500 dark:text-slate-400 uppercase">Quitadas</th>
                                        <th className="px-6 py-3 text-right text-xs font-bold text-slate-500 dark:text-slate-400 uppercase">A pagar</th>
                                        <th className="px-6 py-3 text-center text-xs font-bold text-slate-500 dark:text-slate-400 uppercase">Ação</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100 dark:divide-zinc-800/60">
                                    {entregadores.length === 0 ? (
                                        <tr>
                                            <td colSpan={6} className="px-6 py-12 text-center text-slate-400">
                                                Nenhum entregador encontrado
                                            </td>
                                        </tr>
                                    ) : (
                                        entregadores.map((e) => (
                                            <tr key={e.entregador_id} className="hover:bg-slate-50 dark:hover:bg-zinc-800/30">
                                                <td className="px-6 py-4">
                                                    <div className="flex items-center gap-3">
                                                        <div className="size-10 bg-violet-100 dark:bg-violet-900/30 rounded-full flex items-center justify-center">
                                                            <Truck className="size-5 text-violet-600" />
                                                        </div>
                                                        <div>
                                                            <p className="text-sm font-bold text-slate-900 dark:text-white">{e.entregador_nome}</p>
                                                            <p className="text-xs text-slate-500">{e.telefone}</p>
                                                        </div>
                                                    </div>
                                                </td>
                                                <td className="px-6 py-4 text-center text-sm text-slate-600 dark:text-slate-300">
                                                    {e.veiculo || '-'}
                                                </td>
                                                <td className="px-6 py-4 text-center">
                                                    <span className="inline-flex items-center px-3 py-1 rounded-full text-sm font-bold bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400">
                                                        {e.quantidade_entregas}
                                                    </span>
                                                </td>
                                                <td className="px-6 py-4 text-right text-sm text-slate-600 dark:text-slate-300">
                                                    {e.quantidade_quitadas}
                                                </td>
                                                <td className="px-6 py-4 text-right">
                                                    <span className="text-lg font-bold text-green-600">
                                                        {money(e.valor_total)}
                                                    </span>
                                                </td>
                                                <td className="px-6 py-4 text-center">
                                                    {e.pedidos_pendentes.length > 0 ? (
                                                        <button
                                                            onClick={() => registrarAcerto(e)}
                                                            disabled={saving}
                                                            className="px-4 py-2 bg-green-500 hover:bg-green-600 disabled:opacity-50 text-white font-bold rounded-xl text-sm transition-colors"
                                                        >
                                                            Registrar acerto ({e.pedidos_pendentes.length})
                                                        </button>
                                                    ) : (
                                                        <span className="text-xs text-slate-500">Sem pendências registráveis</span>
                                                    )}
                                                    {e.pedidos_pendentes.length > 0 && (
                                                        <details className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                                                            <summary className="cursor-pointer">Ver pedidos pendentes</summary>
                                                            <p className="break-words">{e.pedidos_pendentes.map(id => `#${id}`).join(', ')}</p>
                                                        </details>
                                                    )}
                                                    {e.quantidade_revisao > 0 && (
                                                        <details className="mt-2 text-left text-xs text-amber-800 dark:text-amber-300">
                                                            <summary className="cursor-pointer font-semibold">A conferir: {e.quantidade_revisao}</summary>
                                                            <ul className="mt-2 space-y-2">
                                                                {e.pedidos_revisao.map(item => (
                                                                    <li key={item.pedido_id}>
                                                                        <strong>Pedido #{item.pedido_id}</strong>
                                                                        <span className="ml-1">
                                                                            <time dateTime={item.dia}>{item.dia.split('-').reverse().join('/')}</time>
                                                                        </span>
                                                                        <ul className="ml-4 list-disc">
                                                                            {item.motivos.map(motivo => <li key={motivo}>{DELIVERY_REVIEW_LABELS[motivo]}</li>)}
                                                                        </ul>
                                                                    </li>
                                                                ))}
                                                            </ul>
                                                        </details>
                                                    )}
                                                    {e.sem_historico > 0 && (
                                                        <details className="mt-2 text-left text-xs text-amber-800 dark:text-amber-300">
                                                            <summary className="cursor-pointer font-semibold">Sem histórico de entrega: {e.sem_historico}</summary>
                                                            <p className="mt-2">Sem data de entrega verificável. Esta lista não segue o filtro de período.</p>
                                                            <p className="mt-1 break-words">{e.pedidos_sem_historico.map(id => `#${id}`).join(', ')}</p>
                                                            {e.sem_historico > e.pedidos_sem_historico.length && (
                                                                <p className="mt-1">Mostrando os {e.pedidos_sem_historico.length} pedidos de maior número.</p>
                                                            )}
                                                        </details>
                                                    )}
                                                </td>
                                            </tr>
                                        ))
                                    )}
                                </tbody>
                            </table>
                        </div>
                    </div>

                    {entregadores.length > 0 && (
                        <div className="bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-xl p-4">
                            <div className="flex items-start gap-3">
                                <Clock className="size-5 text-amber-600 shrink-0 mt-0.5" />
                                <div>
                                    <p className="text-sm font-bold text-amber-800 dark:text-amber-200">
                                        💡 Como funciona
                                    </p>
                                    <p className="text-xs text-amber-700 dark:text-amber-300 mt-1">
                                        Os valores vêm das comissões gravadas no momento da entrega. O acerto registra apenas os pedidos listados e não faz pagamentos.
                                        Entregas antigas sem vínculo com um acerto ou sem histórico completo não entram automaticamente no saldo.
                                    </p>
                                </div>
                            </div>
                        </div>
                    )}
                </div>
    );
}
