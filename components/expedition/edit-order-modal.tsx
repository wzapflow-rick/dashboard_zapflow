'use client';


import { MorphingInfinity } from '@/components/ui/morphing-infinity';
import React, { useState, useEffect, useTransition } from 'react';
import { X, Plus, Minus, Trash2, Search, Package, Save } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { toast } from 'sonner';
import { updateOrderItems } from '@/app/actions/orders';
import { getProducts } from '@/app/actions/products';
import { priceEditedOrder } from '@/lib/order-edit-pricing';
import { parsePedidoItens, type PedidoItem, type Id } from '@/lib/types/domain';

interface EditOrderModalProps {
  isOpen: boolean;
  onClose: () => void;
  order: any;
  onSuccess?: () => void;
}

interface OrderItem extends PedidoItem {
  id: Id;
  produto: string;
  nome?: string;
  preco: number;
  quantidade: number;
  subtotal: number;
  observacao?: string;
}

const formatPrice = (price: number) => `R$ ${Number(price || 0).toFixed(2).replace('.', ',')}`;

export default function EditOrderModal({ isOpen, onClose, order, onSuccess }: EditOrderModalProps) {
  const [items, setItems] = useState<OrderItem[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [showProductSearch, setShowProductSearch] = useState(false);
  const [isPending, startTransition] = useTransition();
  const [observacao, setObservacao] = useState('');

  // Carregar itens do pedido quando abrir
  useEffect(() => {
    if (isOpen && order) {
      const normalized = parsePedidoItens(order.itens).map((item, idx): OrderItem => {
        const quantidade = Number(item.quantidade ?? item.qtd) || 1;
        const preco = Number(item.preco ?? item.preco_unitario ?? item.valor_unitario
          ?? item.valor ?? (Number(item.subtotal) / quantidade)) || 0;
        const produto = String(item.produto || item.nome || item.name || 'Item');
        return {
          ...item,
          id: item.id ?? (item.produto_id as Id | undefined) ?? idx,
          produto,
          nome: item.nome || produto,
          preco,
          quantidade,
          subtotal: item.subtotal == null ? preco * quantidade : Number(item.subtotal),
          observacao: String(item.observacao || item.obs || ''),
        };
      });

      queueMicrotask(() => {
        setItems(normalized);
        setObservacao('');
      });
    }
  }, [isOpen, order]);

  // Carregar produtos da empresa
  useEffect(() => {
    if (isOpen) {
      getProducts()
        .then(prods => setProducts(prods.filter((p: any) => p.disponivel)))
        .catch(err => console.error('Erro ao carregar produtos:', err));
    }
  }, [isOpen]);

  // Calcular total
  const precos = order ? priceEditedOrder({ ...order, ...order.valores_para_edicao }, items) : null;
  const total = precos?.total ?? 0;
  const mudaValorVinculado = Boolean(order?.valores_para_edicao?.total_vinculado_ao_pagamento && total !== Number(order.valor_total));

  // Filtrar produtos para busca
  const filteredProducts = products.filter(p => 
    p.nome.toLowerCase().includes(searchTerm.toLowerCase()) &&
    !items.some(item => item.id === p.id)
  );

  // Handlers
  const handleQuantityChange = (index: number, delta: number) => {
    setItems(prev => {
      const updated = [...prev];
      const newQty = Math.max(1, updated[index].quantidade + delta);
      updated[index] = {
        ...updated[index],
        quantidade: newQty,
        subtotal: updated[index].preco * newQty
      };
      return updated;
    });
  };

  const handleRemoveItem = (index: number) => {
    if (items.length <= 1) {
      toast.error('O pedido precisa ter pelo menos 1 item');
      return;
    }
    setItems(prev => prev.filter((_, i) => i !== index));
  };

  const handleAddProduct = (product: any) => {
    const newItem: OrderItem = {
      id: product.id,
      produto: product.nome,
      nome: product.nome,
      preco: Number(product.preco),
      quantidade: 1,
      subtotal: Number(product.preco),
    };
    setItems(prev => [...prev, newItem]);
    setSearchTerm('');
    setShowProductSearch(false);
    toast.success(`${product.nome} adicionado`);
  };

  const handleSave = () => {
    if (items.length === 0) {
      toast.error('O pedido precisa ter pelo menos 1 item');
      return;
    }

    if (!precos || precos.discountExceedsItems || mudaValorVinculado) return;

    startTransition(async () => {
      try {
        await updateOrderItems(order.id, items, total, observacao || undefined, order.itens);
        toast.success('Pedido atualizado com sucesso');
        onSuccess?.();
        onClose();
      } catch (error: any) {
        toast.error(error.message || 'Erro ao atualizar pedido');
      }
    });
  };

  if (!order) return null;

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="absolute inset-0 bg-slate-900/50 backdrop-blur-sm"
          />
          
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.95 }}
            className="relative w-full max-w-lg bg-white dark:bg-zinc-900 rounded-2xl shadow-2xl overflow-hidden border border-slate-200 dark:border-zinc-800/60"
          >
            {/* Header */}
            <div className="p-4 border-b border-slate-100 dark:border-zinc-800/60 flex items-center justify-between bg-gradient-to-r from-amber-500/10 to-transparent">
              <div className="flex items-center gap-3">
                <div className="size-10 bg-amber-500/10 rounded-lg flex items-center justify-center">
                  <Package className="size-5 text-amber-500" />
                </div>
                <div>
                  <h2 className="font-bold text-slate-900 dark:text-white">Editar Pedido #{order.id}</h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {order.cliente_nome || order.nome_cliente || 'Cliente'}
                  </p>
                </div>
              </div>
              <button
                onClick={onClose}
                className="p-2 hover:bg-slate-100 dark:hover:bg-zinc-800 rounded-lg transition-colors"
              >
                <X className="size-5 text-slate-400 dark:text-slate-500" />
              </button>
            </div>

            {/* Content */}
            <div className="p-4 space-y-4 max-h-[60vh] overflow-y-auto">
              {/* Lista de Itens */}
              <div className="bg-slate-50 dark:bg-zinc-800 rounded-xl p-4">
                <h3 className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase mb-3">
                  Itens do Pedido ({items.length})
                </h3>
                <div className="space-y-3">
                  {items.map((item, idx) => (
                    <div 
                      key={`${item.id}-${idx}`} 
                      className="p-3 bg-white dark:bg-zinc-900 rounded-lg border border-slate-200 dark:border-zinc-700"
                    >
                      {/* Mobile: Layout empilhado */}
                      <div className="flex items-start justify-between gap-2 mb-2 sm:mb-0">
                        <div className="flex-1 min-w-0">
                          <p className="font-medium text-slate-900 dark:text-white truncate">
                            {item.produto}
                          </p>
                          <p className="text-sm text-slate-500 dark:text-slate-400">
                            {formatPrice(item.preco)} cada
                          </p>
                        </div>
                        {/* Remover - visivel em mobile no topo */}
                        <button
                          onClick={() => handleRemoveItem(idx)}
                          className="size-8 flex items-center justify-center text-red-500 hover:bg-red-50 dark:hover:bg-red-900/30 rounded-lg transition-colors sm:hidden"
                        >
                          <Trash2 className="size-4" />
                        </button>
                      </div>
                      
                      {/* Controles de quantidade e subtotal */}
                      <div className="flex items-center justify-between gap-2 sm:gap-3">
                        <div className="flex items-center gap-2">
                          <button
                            onClick={() => handleQuantityChange(idx, -1)}
                            aria-label={`Diminuir quantidade de ${item.produto}`}
                            className="size-9 sm:size-8 flex items-center justify-center bg-slate-100 dark:bg-zinc-700 rounded-lg hover:bg-slate-200 dark:hover:bg-zinc-600 transition-colors"
                          >
                            <Minus className="size-4 text-slate-600 dark:text-slate-300" />
                          </button>
                          <span className="w-8 text-center font-bold text-slate-900 dark:text-white">
                            {item.quantidade}
                          </span>
                          <button
                            onClick={() => handleQuantityChange(idx, 1)}
                            aria-label={`Aumentar quantidade de ${item.produto}`}
                            className="size-9 sm:size-8 flex items-center justify-center bg-slate-100 dark:bg-zinc-700 rounded-lg hover:bg-slate-200 dark:hover:bg-zinc-600 transition-colors"
                          >
                            <Plus className="size-4 text-slate-600 dark:text-slate-300" />
                          </button>
                        </div>

                        {/* Subtotal e remover (desktop) */}
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-slate-900 dark:text-white text-right">
                            {formatPrice(item.subtotal)}
                          </span>
                          <button
                            onClick={() => handleRemoveItem(idx)}
                            className="size-8 items-center justify-center text-red-500 hover:bg-red-50 dark:hover:bg-red-900/30 rounded-lg transition-colors hidden sm:flex"
                          >
                            <Trash2 className="size-4" />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Adicionar Produto */}
              <div className="bg-slate-50 dark:bg-zinc-800 rounded-xl p-4">
                <h3 className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase mb-3">
                  Adicionar Produto
                </h3>
                
                {!showProductSearch ? (
                  <button
                    onClick={() => setShowProductSearch(true)}
                    className="w-full p-3 border-2 border-dashed border-slate-300 dark:border-zinc-600 rounded-lg text-slate-500 dark:text-slate-400 hover:border-primary hover:text-primary transition-colors flex items-center justify-center gap-2"
                  >
                    <Plus className="size-4" />
                    Adicionar item ao pedido
                  </button>
                ) : (
                  <div className="space-y-3">
                    <div className="relative">
                      <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-slate-400" />
                      <input
                        type="text"
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        placeholder="Buscar produto..."
                        autoFocus
                        className="w-full pl-10 pr-4 py-2 bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 rounded-lg text-slate-900 dark:text-white placeholder-slate-400"
                      />
                    </div>
                    
                    <div className="max-h-40 overflow-y-auto space-y-1">
                      {filteredProducts.length > 0 ? (
                        filteredProducts.slice(0, 10).map(product => (
                          <button
                            key={product.id}
                            onClick={() => handleAddProduct(product)}
                            className="w-full p-2 text-left hover:bg-white dark:hover:bg-zinc-900 rounded-lg transition-colors flex justify-between items-center"
                          >
                            <span className="text-slate-900 dark:text-white">{product.nome}</span>
                            <span className="text-slate-500 dark:text-slate-400">{formatPrice(product.preco)}</span>
                          </button>
                        ))
                      ) : (
                        <p className="text-center text-slate-500 dark:text-slate-400 py-2">
                          {searchTerm ? 'Nenhum produto encontrado' : 'Digite para buscar'}
                        </p>
                      )}
                    </div>
                    
                    <button
                      onClick={() => {
                        setShowProductSearch(false);
                        setSearchTerm('');
                      }}
                      className="w-full p-2 text-sm text-slate-500 hover:text-slate-700 dark:hover:text-slate-300"
                    >
                      Cancelar
                    </button>
                  </div>
                )}
              </div>

              {/* Observacao da edicao */}
              <div className="bg-slate-50 dark:bg-zinc-800 rounded-xl p-4">
                <h3 className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase mb-3">
                  Motivo da Alteracao (opcional)
                </h3>
                <input
                  type="text"
                  value={observacao}
                  onChange={(e) => setObservacao(e.target.value)}
                  placeholder="Ex: Cliente pediu para adicionar mais itens"
                  className="w-full px-3 py-2 bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 rounded-lg text-slate-900 dark:text-white placeholder-slate-400"
                />
              </div>

              {/* Resumo */}
              <div className="bg-primary/5 dark:bg-primary/10 rounded-xl p-4">
                {precos && (precos.shipping !== 0 || precos.discount !== 0 || precos.adjustment !== 0) && (
                  <dl className="mb-3 space-y-1 text-sm text-slate-600 dark:text-slate-300">
                    <div className="flex justify-between"><dt>Itens</dt><dd>{formatPrice(precos.subtotal)}</dd></div>
                    {precos.shipping !== 0 && <div className="flex justify-between"><dt>Frete</dt><dd>{formatPrice(precos.shipping)}</dd></div>}
                    {precos.discount !== 0 && <div className="flex justify-between"><dt>Desconto aplicado</dt><dd>{formatPrice(-precos.discount)}</dd></div>}
                    {precos.adjustment !== 0 && <div className="flex justify-between"><dt>Outros ajustes</dt><dd>{formatPrice(precos.adjustment)}</dd></div>}
                  </dl>
                )}
                <div className="flex justify-between items-center">
                  <div>
                    <p className="text-sm text-slate-500 dark:text-slate-400">Valor anterior</p>
                    <p className="text-slate-500 dark:text-slate-400 line-through">
                      {formatPrice(order.valor_total)}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-sm text-slate-500 dark:text-slate-400">Novo total</p>
                    <p className="text-2xl font-bold text-primary">
                      {formatPrice(total)}
                    </p>
                  </div>
                </div>
                {precos?.discountExceedsItems && (
                  <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-300">
                    O subtotal dos itens não pode ficar abaixo do desconto já aplicado.
                  </p>
                )}
                {mudaValorVinculado && items.length > 0 && (
                  <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-300">
                    O valor está vinculado ao pagamento online. Você pode editar a observação, mas não alterar o total.
                  </p>
                )}
              </div>
            </div>

            {/* Footer */}
            <div className="p-4 border-t border-slate-100 dark:border-zinc-800/60 bg-slate-50 dark:bg-zinc-800/50 flex gap-3">
              <button
                onClick={onClose}
                disabled={isPending}
                className="flex-1 px-4 py-3 bg-slate-200 dark:bg-zinc-700 text-slate-700 dark:text-slate-200 rounded-xl font-medium hover:bg-slate-300 dark:hover:bg-zinc-600 transition-colors disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                onClick={handleSave}
                disabled={isPending || items.length === 0 || !precos || precos.discountExceedsItems || mudaValorVinculado}
                className="flex-1 px-4 py-3 bg-primary text-white rounded-xl font-medium hover:bg-primary/90 transition-colors disabled:opacity-50 flex items-center justify-center gap-2"
              >
                {isPending ? (
                  <>
                    <MorphingInfinity className="size-4" />
                    Salvando...
                  </>
                ) : (
                  <>
                    <Save className="size-4" />
                    Salvar Alteracoes
                  </>
                )}
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
