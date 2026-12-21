'use client';

import React from 'react';
import { AlertTriangle, AlertCircle, MessageCircle } from 'lucide-react';
import type { FaltaInsumo } from '@/app/actions/orders';
import { motion, AnimatePresence } from 'motion/react';

const formatQuantity = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 4 });

interface StockWarningModalProps {
    isOpen: boolean;
    onClose: () => void;
    canReplenish: boolean;
    onEdit?: () => void;
    shortages: FaltaInsumo[];
    orderId: number;
    cliente: {
        nome: string;
        telefone: string;
    } | null;
}

export default function StockWarningModal({ isOpen, onClose, canReplenish, onEdit, shortages, orderId, cliente }: StockWarningModalProps) {
    if (!isOpen) return null;

    const handleWhatsApp = () => {
        if (!cliente?.telefone) return;

        const nomesFaltantes = shortages.map(s => s.nome).join(', ');
        const mensagem = `Olá ${cliente.nome || ''}! Aqui é da loja. Notei que alguns ingredientes para o seu pedido #${orderId} estão em falta no momento (${nomesFaltantes}). Gostaria de escolher outra opção ou prefere cancelar?`;

        const phone = cliente.telefone.replace(/\D/g, '');
        const cleanPhone = phone.startsWith('55') ? phone : `55${phone}`;

        const url = `https://wa.me/${cleanPhone}?text=${encodeURIComponent(mensagem)}`;
        window.open(url, '_blank', 'noopener,noreferrer');
    };

    return (
        <AnimatePresence>
            <div className="fixed inset-0 z-[120] flex items-center justify-center p-4">
                <motion.div
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    onClick={onClose}
                    className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm"
                />

                <motion.div
                    initial={{ opacity: 0, scale: 0.95, y: 20 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.95, y: 20 }}
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="stock-shortage-title"
                    className="relative m-auto max-h-[calc(100dvh-2rem)] w-full max-w-md overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-zinc-800/60 dark:bg-zinc-900"
                >
                    <div className="p-6 text-center space-y-4">
                        <div className="size-16 bg-red-100 rounded-2xl flex items-center justify-center text-red-600 mx-auto">
                            <AlertTriangle className="size-8" />
                        </div>

                        <div>
                            <h3 id="stock-shortage-title" className="text-xl font-black text-slate-900 dark:text-white leading-tight">Estoque insuficiente</h3>
                            <p className="text-sm text-slate-500 dark:text-slate-400 font-medium mt-1">
                                O pedido #{orderId} requer insumos que não estão disponíveis no momento.
                            </p>
                        </div>

                        <button
                            type="button" onClick={handleWhatsApp}
                            disabled={!cliente?.telefone}
                            className={`w-full py-3 rounded-2xl border flex items-center justify-center gap-2 text-sm font-black transition-all uppercase tracking-wider ${cliente?.telefone
                                    ? "bg-emerald-50 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-400 border-emerald-100 dark:border-emerald-800 hover:bg-emerald-100 dark:hover:bg-emerald-900/50"
                                    : "bg-slate-50 dark:bg-zinc-800 text-slate-400 dark:text-slate-500 border-slate-100 dark:border-zinc-700 cursor-not-allowed"
                                }`}
                        >
                            <MessageCircle className="size-5" />
                            {cliente?.telefone ? "Avisar Cliente no WhatsApp" : "Telefone não encontrado"}
                        </button>

                        <div className="bg-slate-50 dark:bg-zinc-800 rounded-2xl border border-slate-100 dark:border-zinc-700 divide-y divide-slate-200 dark:divide-zinc-700 overflow-y-auto max-h-[200px] custom-scrollbar">
                            {shortages.map((s) => (
                                <div key={s.insumoId} className="space-y-1 p-3 text-left">
                                    <p className="break-words text-sm font-bold text-slate-900 dark:text-white">{s.nome}</p>
                                    <p className="text-xs text-slate-700 dark:text-slate-300">
                                        Disponível: {formatQuantity.format(s.disponivel)} {s.unidade} · Necessário: {formatQuantity.format(s.necessario)} {s.unidade}
                                    </p>
                                    <p className="text-xs font-bold text-red-700 dark:text-red-400">Faltam {formatQuantity.format(s.faltando)} {s.unidade}</p>
                                </div>
                            ))}
                        </div>

                        <div className="flex items-start gap-3 p-4 bg-amber-50 dark:bg-amber-900/30 border border-amber-200 dark:border-amber-700 rounded-2xl text-left">
                            <AlertCircle className="size-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                            <p className="text-xs text-amber-700 dark:text-amber-300 leading-relaxed font-medium">
                                {canReplenish || onEdit
                                    ? 'O pedido fica na etapa atual. Reponha o insumo ou ajuste o pedido antes de começar o preparo.'
                                    : 'O pedido ficou na etapa atual. Peça ao responsável da loja para repor o insumo ou ajustar o pedido.'}
                            </p>
                        </div>
                    </div>

                    <div className="p-6 bg-slate-50 dark:bg-zinc-800 border-t border-slate-100 dark:border-zinc-700 flex flex-col gap-3 sm:flex-row">
                        <button type="button" onClick={onClose} className="flex-1 px-3 py-3 rounded-xl border text-sm font-bold">
                            Voltar ao pedido
                        </button>
                        {onEdit && <button type="button" onClick={onEdit} className="flex-1 px-3 py-3 rounded-xl border text-sm font-bold">
                            Editar pedido
                        </button>}
                        {canReplenish && <a href="/dashboard/insumos" target="_blank" rel="noopener noreferrer"
                            className="flex-1 px-3 py-3 rounded-xl bg-blue-700 text-white text-center text-sm font-bold"
                            aria-label="Repor insumo (abre em outra aba)">
                            Repor insumo
                        </a>}
                    </div>
                </motion.div>
            </div>
        </AnimatePresence>
    );
}
