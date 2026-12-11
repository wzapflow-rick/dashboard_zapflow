'use client';

import React, { useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Printer, ChevronLeft, Smartphone } from 'lucide-react';
import { printThermal, getReceiptCss, getLarguraPadrao, setLarguraPadrao, type LarguraPapel } from '@/lib/thermal-print';
import {
    CANCELLED_TICKET_NOTE, CANCELLED_TICKET_TITLE, SAVED_TICKET_NOTE, SAVED_TICKET_TITLE,
    describeReceiptFulfillment, formatReceiptOrderTime, formatReceiptPaymentStatus, printViaRawBT, isIOS,
} from '@/lib/rawbt-print';

import { buildExpeditionReceipt } from '@/lib/expedition-receipt';

interface PrintModalProps {
    isOpen: boolean;
    onClose: () => void;
    order: Parameters<typeof buildExpeditionReceipt>[0];
    usingSavedOrders?: boolean;
}

const formatPrice = (value: number) => `R$ ${Number(value || 0).toFixed(2).replace('.', ',')}`;

export default function PrintModal({ isOpen, onClose, order, usingSavedOrders = false }: PrintModalProps) {
    const printRef = useRef<HTMLDivElement>(null);
    const [largura, setLargura] = useState<LarguraPapel>(() => getLarguraPadrao());

    const handleLarguraChange = (l: LarguraPapel) => {
        setLargura(l);
        setLarguraPadrao(l);
    };

    const handlePrint = () => {
        const printContent = printRef.current;
        if (!order || !printContent) return;
        printThermal({
            title: `Pedido #${order?.id}`,
            bodyHtml: `<div class="zf-receipt">${printContent.innerHTML}</div>`,
            largura,
        });
    };

    const receipt = { ...buildExpeditionReceipt(order), dadosSalvos: usingSavedOrders };
    const paymentStatus = formatReceiptPaymentStatus(receipt);
    const atendimento = describeReceiptFulfillment(receipt);

    // Impressão pelo celular via app RawBT (Android) ligado à térmica por rede/cabo/Bluetooth.
    // NÃO bloqueamos por Android: com "Site para computador" ligado o Chrome esconde
    // o "Android" do userAgent. Só bloqueamos no iPhone/iPad, onde o RawBT não existe.
    const handlePrintMobile = () => {
        if (!order) return;
        if (isIOS()) {
            alert('A impressão pelo celular usa o app RawBT, que só existe no Android. No iPhone/iPad, use uma impressora Wi-Fi.');
            return;
        }
        printViaRawBT(receipt, largura);
    };

    if (!isOpen) return null;

    return (
        <AnimatePresence>
            <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
                <motion.div
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    onClick={onClose}
                    className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm"
                />
                <motion.div
                    initial={{ opacity: 0, scale: 0.95 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.95 }}
                    className="relative w-full max-w-md max-h-[90vh] flex flex-col bg-white dark:bg-zinc-900 rounded-2xl shadow-2xl overflow-hidden border border-slate-200 dark:border-zinc-800/60"
                >
                    {/* Header */}
                    <div className="shrink-0 flex items-center justify-between p-4 border-b border-slate-200 dark:border-zinc-800/60">
                        <button
                            type="button"
                            aria-label="Fechar prévia"
                            onClick={onClose}
                            className="p-2 hover:bg-slate-100 dark:hover:bg-zinc-800 rounded-lg transition-colors"
                        >
                            <ChevronLeft className="size-5 text-slate-600 dark:text-slate-300" />
                        </button>
                        <h3 className="font-bold text-slate-900 dark:text-white">Imprimir Ticket</h3>
                        <div className="w-9" />
                    </div>

                    {!order && (
                        <p role="status" className="p-4 text-sm text-slate-700 dark:text-slate-200">
                            O pedido não está disponível na lista atual. Feche a prévia e tente novamente.
                        </p>
                    )}
                    {order && <>
                    {/* Ticket Preview */}
                    <div className="flex-1 min-h-0 overflow-y-auto p-4 flex justify-center bg-slate-100 dark:bg-zinc-950/50">
                        <div
                            ref={printRef}
                            className="zf-receipt bg-white shadow-lg"
                            style={{ width: largura === '58mm' ? '240px' : '300px', padding: '10px 12px' }}
                        >
                            <style dangerouslySetInnerHTML={{ __html: getReceiptCss(largura) }} />

                            {/* Cabeçalho da loja (bloco invertido) */}
                            <div className="zf-brand">
                                <div className="zf-name">{receipt.empresaNome?.toUpperCase()}</div>
                                <div className="zf-sub">{formatReceiptOrderTime(receipt.criadoEm)}</div>
                                {receipt.agendamentoLabel && <div className="zf-sub">{receipt.agendamentoLabel}</div>}
                            </div>

                            {/* Badge de tipo */}
                            <div className="zf-badge-wrap">
                                <span className="zf-badge">{atendimento.badge}</span>
                            </div>

                            {/* Número do pedido em destaque */}
                            <div className="zf-bignum-label">PEDIDO</div>
                            <div className="zf-bignum">#{order?.id}</div>
                            {receipt.dadosSalvos && (
                                <div className="zf-saved" role="status">
                                    <strong>{SAVED_TICKET_TITLE}</strong>
                                    <div>{SAVED_TICKET_NOTE}</div>
                                </div>
                            )}
                            {receipt.cancelado && (
                                <div className="zf-cancelled">
                                    <strong>{CANCELLED_TICKET_TITLE}</strong>
                                    <div>{CANCELLED_TICKET_NOTE}</div>
                                </div>
                            )}

                            <hr className="zf-dash" />

                            {/* Dados do cliente */}
                            <div className="zf-section">Cliente</div>
                            <div className="zf-meta"><b>Nome:</b> {order?.nome_cliente || order?.cliente_nome || 'Cliente'}</div>
                            <div className="zf-meta"><b>Tel:</b> {order?.telefone_cliente || '-'}</div>
                            {atendimento.isDelivery ? (
                                <div className="zf-meta"><b>End:</b> {receipt.endereco}{receipt.bairro ? ` - ${receipt.bairro}` : ''}</div>
                            ) : (
                                <div className="zf-meta"><b>{atendimento.location}</b></div>
                            )}

                            <hr className="zf-dash" />

                            {/* Itens */}
                            <div className="zf-section">Itens</div>
                            <div className="zf-ihead">
                                <span className="zf-q">Qtd</span>
                                <span className="zf-nm">Itens</span>
                                <span className="zf-pr">Preço</span>
                            </div>
                            {receipt.itens.map((item, idx) => (
                                <div key={idx}>
                                    <div className="zf-li">
                                        <span className="zf-q">{item.qtd}x</span>
                                        <span className="zf-nm">{item.nome}</span>
                                        <span className="zf-pr">{formatPrice(item.subtotal ?? item.preco * item.qtd)}</span>
                                    </div>
                                    {item.componentes?.map((name, componentIndex) => (
                                        <div key={componentIndex} className="zf-component">+ {name}</div>
                                    ))}
                                    {item.observacao && (
                                        <div className="zf-obs">&gt; {item.observacao}</div>
                                    )}
                                </div>
                            ))}

                            {order?.observacoes && (
                                <>
                                    <hr className="zf-dash" />
                                    <div className="zf-section">Observações</div>
                                    <div className="zf-meta">{order.observacoes}</div>
                                </>
                            )}

                            <hr className="zf-dash" />

                            {/* Subtotais */}
                            {receipt.subtotal != null && (
                                <div className="zf-row">
                                    <span>Subtotal</span>
                                    <span>{formatPrice(receipt.subtotal)}</span>
                                </div>
                            )}
                            {(receipt.taxaEntrega ?? 0) > 0 && (
                                <div className="zf-row">
                                    <span>Entrega</span>
                                    <span>{formatPrice(receipt.taxaEntrega ?? 0)}</span>
                                </div>
                            )}
                            {(receipt.desconto ?? 0) > 0 && (
                                <div className="zf-row">
                                    <span>Desconto</span>
                                    <span>-{formatPrice(receipt.desconto ?? 0)}</span>
                                </div>
                            )}

                            {/* TOTAL em caixa invertida */}
                            <div className="zf-total">
                                <span>TOTAL</span>
                                <span>{receipt.total == null ? 'Não disponível' : formatPrice(receipt.total)}</span>
                            </div>

                            {/* Pagamento */}
                            <div className="zf-meta"><b>Pagamento:</b> {receipt.formaPagamento || 'Não informado'}</div>
                            {paymentStatus && <div className="zf-meta">{paymentStatus}</div>}
                            {(receipt.troco ?? 0) > 0 && (
                                <div className="zf-meta"><b>Troco para:</b> {formatPrice(receipt.troco ?? 0)}</div>
                            )}

                            {/* Rodapé */}
                            <div className="zf-foot">
                                <div className="zf-thanks">Obrigado pela preferência!</div>
                            </div>
                            <div className="zf-cut">- - - - - - - - - - - -</div>
                            <div className="zf-sign">powered by zapflash</div>
                        </div>
                    </div>

                    {/* Actions */}
                    <div className="shrink-0 p-4 border-t border-slate-200 dark:border-zinc-800/60 space-y-3">
                        <div className="flex items-center justify-center gap-2">
                            <span className="text-xs text-slate-500 dark:text-slate-400">Largura do papel:</span>
                            {(['58mm', '80mm'] as const).map((l) => (
                                <button
                                    key={l}
                                    onClick={() => handleLarguraChange(l)}
                                    className={`px-3 py-1 rounded-lg text-xs font-bold transition-all ${
                                        largura === l
                                            ? 'bg-primary text-white'
                                            : 'bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-slate-300'
                                    }`}
                                >
                                    {l}
                                </button>
                            ))}
                        </div>
                        <div className="flex gap-3">
                            <button
                                onClick={onClose}
                                className="flex-1 px-4 py-2.5 border border-slate-200 dark:border-zinc-700 text-slate-600 dark:text-slate-300 font-bold rounded-xl hover:bg-slate-50 dark:hover:bg-zinc-800 transition-all"
                            >
                                Cancelar
                            </button>
                            <button
                                onClick={handlePrint}
                                className="flex-1 px-4 py-2.5 bg-primary text-white font-bold rounded-xl hover:bg-primary/90 shadow-lg shadow-primary/20 transition-all flex items-center justify-center gap-2"
                            >
                                <Printer className="size-4" />
                                Imprimir
                            </button>
                        </div>
                        <button
                            onClick={handlePrintMobile}
                            className="w-full px-4 py-2.5 bg-slate-800 dark:bg-zinc-800 text-white font-bold rounded-xl hover:bg-slate-900 dark:hover:bg-zinc-700 transition-all flex items-center justify-center gap-2"
                        >
                            <Smartphone className="size-4" />
                            Imprimir no celular (RawBT)
                        </button>
                        <p className="text-[11px] leading-relaxed text-slate-400 dark:text-slate-500 text-center">
                            No celular Android, instale o app <b>RawBT</b> (grátis na Play Store) e conecte a impressora térmica por cabo ou Bluetooth.
                        </p>
                    </div>
                    </>}
                </motion.div>
            </div>
        </AnimatePresence>
    );
}
