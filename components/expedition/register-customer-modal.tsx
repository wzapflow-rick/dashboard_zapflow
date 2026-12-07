'use client';


import { MorphingInfinity } from '@/components/ui/morphing-infinity';
import React, { useId, useState } from 'react';
import { X, User, Phone, MapPin, Home, CheckCircle2 } from 'lucide-react';
import { upsertCustomer } from '@/app/actions/customers';

interface RegisterCustomerModalProps {
    isOpen: boolean;
    onClose: () => void;
    order: any;
    onSuccess: () => void;
    zIndex?: number;
}

export default function RegisterCustomerModal({ isOpen, onClose, order, onSuccess, zIndex = 100 }: RegisterCustomerModalProps) {
    const fieldId = useId();
    const [loading, setLoading] = useState(false);
    const [formData, setFormData] = useState({
        nome: '',
        telefone: order?.telefone_cliente || '',
        bairro_entrega: order?.bairro_entrega || '',
        endereco_completo: '',
    });

    if (!isOpen) return null;

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setLoading(true);
        try {
            const result = await upsertCustomer(formData);
            if (!result.success) {
                alert(result.message);
                return;
            }
            onSuccess();
            onClose();
        } catch (error) {
            console.error('Erro ao registrar cliente:', error);
            alert('Falha ao registrar cliente. Tente novamente.');
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="fixed inset-0 z-[200] flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-sm animate-in fade-in duration-200">
            <div className="bg-white dark:bg-zinc-900 rounded-2xl shadow-2xl w-full max-w-md overflow-hidden animate-in zoom-in-95 duration-200 border border-slate-200 dark:border-zinc-800/60">
                <div className="bg-slate-900 px-6 py-4 flex items-center justify-between">
                    <div className="flex items-center gap-3">
                        <div className="size-10 bg-primary/20 rounded-full flex items-center justify-center">
                            <User className="size-5 text-primary" />
                        </div>
                        <div>
                            <h3 className="text-white font-bold leading-none">Registrar Cliente</h3>
                            <p className="text-slate-400 text-[10px] font-bold uppercase tracking-wider mt-1">Vincular pedido ao cadastro</p>
                        </div>
                    </div>
                    <button onClick={onClose} className="p-2 hover:bg-white/10 rounded-full transition-colors">
                        <X className="size-5 text-slate-400" />
                    </button>
                </div>

                <form onSubmit={handleSubmit} className="p-6 space-y-4">
                    <div className="space-y-1">
                        <label htmlFor={`${fieldId}-nome`} className="text-[10px] font-bold text-slate-400 dark:text-slate-500 uppercase ml-1">Nome do Cliente (Opcional)</label>
                        <div className="relative">
                            <User className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-slate-300 dark:text-slate-500" />
                            <input
                                id={`${fieldId}-nome`}
                                value={formData.nome}
                                onChange={e => setFormData({ ...formData, nome: e.target.value })}
                                className="w-full pl-10 pr-4 py-3 bg-slate-50 dark:bg-zinc-800 border border-slate-100 dark:border-zinc-700 rounded-xl text-sm dark:text-white focus:ring-2 focus:ring-primary/20 focus:border-primary outline-none transition-all placeholder:text-slate-400 dark:placeholder:text-slate-500"
                                placeholder="Ex: João Silva"
                            />
                        </div>
                    </div>

                    <div className="space-y-1">
                        <label htmlFor={`${fieldId}-telefone`} className="text-[10px] font-bold text-slate-400 dark:text-slate-500 uppercase ml-1">WhatsApp / Telefone</label>
                        <div className="relative">
                            <Phone className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-slate-300 dark:text-slate-500" />
                            <input
                                id={`${fieldId}-telefone`}
                                value={formData.telefone}
                                readOnly
                                className="w-full pl-10 pr-4 py-3 bg-slate-100 dark:bg-zinc-700 border border-slate-200 dark:border-zinc-600 rounded-xl text-sm text-slate-500 dark:text-slate-300 cursor-not-allowed outline-none"
                            />
                        </div>
                    </div>

                    <div className="space-y-1">
                        <label className="text-[10px] font-bold text-slate-400 dark:text-slate-500 uppercase ml-1">Bairro</label>
                        <div className="relative">
                            <MapPin className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-slate-300 dark:text-slate-500" />
                            <input
                                value={formData.bairro_entrega}
                                onChange={e => setFormData({ ...formData, bairro_entrega: e.target.value })}
                                className="w-full pl-10 pr-4 py-3 bg-slate-50 dark:bg-zinc-800 border border-slate-100 dark:border-zinc-700 rounded-xl text-sm dark:text-white focus:ring-2 focus:ring-primary/20 focus:border-primary outline-none transition-all placeholder:text-slate-400 dark:placeholder:text-slate-500"
                                placeholder="Ex: Centro"
                            />
                        </div>
                    </div>

                    <div className="space-y-1">
                        <label className="text-[10px] font-bold text-slate-400 dark:text-slate-500 uppercase ml-1">Endereço Completo (Opcional)</label>
                        <div className="relative">
                            <Home className="absolute left-3 top-3 size-4 text-slate-300 dark:text-slate-500" />
                            <textarea
                                value={formData.endereco_completo}
                                onChange={e => setFormData({ ...formData, endereco_completo: e.target.value })}
                                rows={3}
                                className="w-full pl-10 pr-4 py-3 bg-slate-50 dark:bg-zinc-800 border border-slate-100 dark:border-zinc-700 rounded-xl text-sm dark:text-white focus:ring-2 focus:ring-primary/20 focus:border-primary outline-none transition-all resize-none placeholder:text-slate-400 dark:placeholder:text-slate-500"
                                placeholder="Rua, Número, Complemento..."
                            />
                        </div>
                    </div>

                    <div className="pt-2 flex gap-3">
                        <button
                            type="button"
                            onClick={onClose}
                            className="flex-1 py-3 text-sm font-bold text-slate-500 dark:text-slate-400 bg-slate-100 dark:bg-zinc-800 rounded-xl hover:bg-slate-200 dark:hover:bg-zinc-700 transition-colors uppercase tracking-wider"
                        >
                            Cancelar
                        </button>
                        <button
                            type="submit"
                            disabled={loading}
                            className="flex-[2] py-3 bg-primary text-white text-sm font-black rounded-xl hover:opacity-90 transition-all shadow-lg active:scale-95 disabled:opacity-50 disabled:active:scale-100 flex items-center justify-center gap-2 uppercase tracking-widest"
                        >
                            {loading ? (
                                <MorphingInfinity className="size-4" />
                            ) : (
                                <CheckCircle2 className="size-4" />
                            )}
                            Finalizar Registro
                        </button>
                    </div>
                </form>
            </div>
        </div>
    );
}
