'use client';


import { MorphingInfinity } from '@/components/ui/morphing-infinity';
import React, { useState, useEffect } from 'react';
import { getMPAuthorizationUrl, getMPConnectionStatus, pauseMPPayments } from '@/app/actions/mercadopago';
import { CreditCard, CheckCircle, XCircle, ExternalLink, RefreshCw, AlertTriangle } from 'lucide-react';
import { toast } from 'sonner';
import { useSearchParams } from 'next/navigation';

import { getMenuPaymentMethods, MENU_PAYMENT_METHODS } from '@/lib/menu-payment-options';

type ConnectionStatus = Awaited<ReturnType<typeof getMPConnectionStatus>>;
const unavailable: ConnectionStatus = { state: 'unavailable', userId: null, onlineOptions: null };
const names = { pix: 'Pix', cartao: 'Cartão', dinheiro: 'Dinheiro' } as const;

function MenuPaymentSummary({ integrated, cash, status }: {
    integrated: boolean;
    cash: boolean;
    status: ConnectionStatus;
}) {
    const known = !integrated || status.onlineOptions !== null;
    const methods = getMenuPaymentMethods(integrated, cash, status.onlineOptions ?? { pix: false, cartao: false });

    return (
        <section aria-label="Formas de pagamento no cardápio" className="rounded-2xl border border-slate-200 p-4 dark:border-zinc-700">
            <h4 className="font-bold text-slate-900 dark:text-white">Formas de pagamento no cardápio</h4>
            <dl className="mt-2 divide-y divide-slate-100 dark:divide-zinc-800">
                {MENU_PAYMENT_METHODS.map(method => {
                    let label: string;
                    let detail: string;
                    if (method === 'dinheiro') {
                        label = cash ? 'Na entrega ou retirada' : 'Não aparece';
                        detail = cash ? 'O cliente paga diretamente à loja.' : 'Ative “Aceitar pagamento em dinheiro” para exibir.';
                    } else if (!known) {
                        label = 'Não confirmado';
                        detail = 'Não foi possível consultar a configuração. Tente novamente abaixo.';
                    } else if (!methods.includes(method)) {
                        label = 'Não aparece';
                        detail = status.state === 'not_configured'
                            ? 'Conecte a conta da loja no Mercado Pago.'
                            : status.state === 'incomplete'
                                ? 'Reautorize a conta do Mercado Pago para completar a configuração.'
                                : 'Reautorize a conta do Mercado Pago para configurar o cartão online.';
                    } else if (integrated) {
                        label = 'Online no cardápio';
                        detail = 'Configuração salva. O recebimento não foi testado.';
                    } else {
                        label = 'Combinado com a loja';
                        detail = 'Sem cobrança pelo cardápio. A loja recebe na entrega ou retirada.';
                    }
                    return (
                        <div key={method} className="grid gap-1 py-2 text-sm sm:grid-cols-[6rem_1fr]">
                            <dt className="font-semibold text-slate-900 dark:text-white">{names[method]}</dt>
                            <dd className="text-slate-600 dark:text-slate-300">
                                <span className="font-semibold">{label}.</span> {detail}
                            </dd>
                        </div>
                    );
                })}
            </dl>
            {known && methods.length === 0 && (
                <p className="mt-2 text-sm font-medium text-amber-700 dark:text-amber-300">
                    Nenhuma opção é exibida no cardápio. Configure o Mercado Pago, aceite dinheiro ou desative o pagamento integrado para combinar o pagamento com o cliente.
                </p>
            )}
        </section>
    );
}

export default function MercadoPagoConnection({
    onPaymentsPaused, paymentsEnabled = true, acceptsCash = true, settingsKnown = true,
}: { onPaymentsPaused?: () => void; paymentsEnabled?: boolean; acceptsCash?: boolean; settingsKnown?: boolean } = {}) {
    const [loading, setLoading] = useState(true);
    const [pausing, setPausing] = useState(false);
    const [status, setStatus] = useState<ConnectionStatus>(unavailable);
    const searchParams = useSearchParams();

    const loadStatus = async () => {
        setLoading(true);
        try {
            setStatus(await getMPConnectionStatus());
        } catch {
            setStatus(unavailable);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        queueMicrotask(loadStatus);

        // Verificar se há mensagens de sucesso/erro na URL
        const success = searchParams.get('success');
        const error = searchParams.get('error');

        if (success === 'mp_connected') {
            toast.success('Configuração do Mercado Pago salva.');
        } else if (error === 'mp_auth_failed') {
            toast.error('Falha na autorização com Mercado Pago.');
        } else if (error === 'mp_token_failed') {
            toast.error('Erro ao obter acesso do Mercado Pago. Tente conectar novamente.');
        } else if (error === 'mp_no_empresa') {
            toast.error('A autorização não pôde ser retomada. Abra Conectar com Mercado Pago novamente pelo painel.');
        } else if (error === 'mp_pause_required') {
            toast.error('Pause os pagamentos online antes de trocar de conta. A conta atual foi mantida.');
        } else if (error === 'mp_payments_pending') {
            toast.error('A conta atual foi mantida. Acompanhe ou encerre os pagamentos em aberto antes de trocar de conta.');
        } else if (error === 'internal_error') {
            toast.error('Erro ao concluir a conexão com o Mercado Pago. Tente novamente.');
        }
    }, [searchParams]);

    const handleConnect = async () => {
        try {
            const url = await getMPAuthorizationUrl();
            window.location.href = url;
        } catch (error: any) {
            toast.error(error.message || 'Erro ao iniciar conexão');
        }
    };

    const handlePause = async () => {
        if (pausing || !confirm('Pausar novas cobranças online? As cobranças já emitidas continuam sendo acompanhadas pelo ZapFlash.')) return;
        setPausing(true);
        try {
            await pauseMPPayments();
            toast.success('Novas cobranças online pausadas.');
            onPaymentsPaused?.();
        } catch {
            toast.error('Não foi possível pausar as cobranças online.');
        } finally {
            setPausing(false);
        }
    };

    if (loading) {
        return (
            <div className="flex items-center justify-center p-8">
                <MorphingInfinity className="size-6 text-primary" />
            </div>
        );
    }

    return (
        <div className="space-y-6">
            <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                    <div className="size-12 bg-blue-50 dark:bg-blue-900/30 rounded-2xl flex items-center justify-center text-blue-600 dark:text-blue-400">
                        <CreditCard className="size-6" />
                    </div>
                    <div>
                        <h3 className="text-lg font-bold text-slate-900 dark:text-white">Pagamentos Online</h3>
                        <p className="text-sm text-slate-500 dark:text-slate-400">Receba via PIX e Cartão direto na sua conta.</p>
                    </div>
                </div>
                {status.state === 'configured' && (
                    <span className="px-3 py-1 bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-400 text-xs font-bold rounded-full flex items-center gap-1">
                        <CheckCircle className="size-3" />
                        Configuração salva
                    </span>
                )}
            </div>

            {settingsKnown
                ? <MenuPaymentSummary integrated={paymentsEnabled} cash={acceptsCash} status={status} />
                : <p role="status" className="text-sm text-slate-600">Não foi possível confirmar as opções salvas do cardápio.</p>}

            <div className="bg-slate-50 dark:bg-zinc-800/50 border border-slate-200 dark:border-zinc-800/60 rounded-2xl p-6">
                {status.state === 'unavailable' ? (
                    <div className="space-y-3" role="status">
                        <p className="text-sm text-slate-600 dark:text-slate-300">Não foi possível consultar a configuração do Mercado Pago.</p>
                        <button type="button" onClick={loadStatus} className="text-sm font-bold text-primary hover:underline">
                            Tentar novamente
                        </button>
                    </div>
                ) : status.state === 'configured' || status.state === 'incomplete' ? (
                    <div className="space-y-4">
                        <div className="flex items-start gap-4">
                            {status.state === 'configured'
                                ? <CheckCircle className="size-6 text-green-600 shrink-0" aria-hidden="true" />
                                : <AlertTriangle className="size-6 text-amber-600 shrink-0" aria-hidden="true" />}
                            <div>
                                <p className="font-bold text-slate-900 dark:text-white">
                                    {status.state === 'configured' ? 'Conta cadastrada no ZapFlash' : 'Configuração incompleta'}
                                </p>
                                <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
                                    {status.state === 'configured'
                                        ? (status.userId ? `ID da conta: ${status.userId}.` : 'Há credenciais salvas para esta loja.')
                                        : 'Autorize a conta novamente para concluir a configuração.'}
                                </p>
                            </div>
                        </div>

                        {status.state === 'configured' && (
                            <p className="text-sm text-slate-600 dark:text-slate-300">
                                Pix não verificado. Confira se sua chave Pix está ativa no app do Mercado Pago. Esta tela não gera cobrança de teste.
                            </p>
                        )}

                        <div className="pt-4 flex flex-wrap gap-3">
                            <button
                                onClick={handleConnect}
                                className="flex items-center gap-2 px-4 py-2 bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 rounded-xl text-sm font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 transition-all"
                            >
                                <RefreshCw className="size-4" />
                                Alterar Conta
                            </button>
                            {paymentsEnabled && (
                                <button
                                    onClick={handlePause}
                                    disabled={pausing}
                                    className="flex items-center gap-2 px-4 py-2 text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20 rounded-xl text-sm font-bold transition-all"
                                >
                                    <XCircle className="size-4" />
                                    {pausing ? 'Pausando...' : 'Pausar pagamentos online'}
                                </button>
                            )}
                        </div>
                    </div>
                ) : (
                    <div className="space-y-6 text-center py-4">
                        <div className="max-w-md mx-auto space-y-2">
                            <p className="font-bold text-slate-900 dark:text-white text-xl">Conecte seu Mercado Pago</p>
                            <p className="text-sm text-slate-500 dark:text-slate-400">
                                Para começar a vender e receber na hora, você precisa autorizar o ZapFlash a gerar cobranças em seu nome.
                            </p>
                        </div>

                        <button
                            onClick={handleConnect}
                            className="inline-flex items-center gap-2 px-8 py-4 bg-blue-600 hover:bg-blue-700 text-white rounded-2xl font-bold text-lg shadow-lg shadow-blue-500/20 transition-all group"
                        >
                            Conectar com Mercado Pago
                            <ExternalLink className="size-5 group-hover:translate-x-1 transition-transform" />
                        </button>

                        <p className="text-[10px] text-slate-400 dark:text-slate-500 uppercase tracking-widest">
                            Seguro • Rápido • Sem taxas extras do ZapFlash
                        </p>
                    </div>
                )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="p-4 border border-slate-100 dark:border-zinc-800/60 rounded-xl bg-white dark:bg-zinc-900">
                    <p className="text-xs font-bold text-slate-400 dark:text-slate-500 uppercase mb-2">Vantagens</p>
                    <ul className="space-y-2 text-sm text-slate-600 dark:text-slate-300">
                        <li className="flex items-center gap-2">
                            <CheckCircle className="size-4 text-green-500" /> Receba na hora via PIX
                        </li>
                        <li className="flex items-center gap-2">
                            <CheckCircle className="size-4 text-green-500" /> Checkout transparente
                        </li>
                    </ul>
                </div>
                <div className="p-4 border border-slate-100 dark:border-zinc-800/60 rounded-xl bg-white dark:bg-zinc-900">
                    <p className="text-xs font-bold text-slate-400 dark:text-slate-500 uppercase mb-2">Taxas do MP</p>
                    <p className="text-sm text-slate-600 dark:text-slate-300">
                        As taxas aplicadas são as mesmas que você já possui negociadas no seu painel do Mercado Pago.
                    </p>
                </div>
            </div>
        </div>
    );
}
