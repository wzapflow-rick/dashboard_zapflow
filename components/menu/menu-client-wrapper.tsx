'use client';

import { CartProvider } from './cart-context';
import Cart from './cart';

interface UpsellProduct {
  id: number;
  nome: string;
  preco: number;
  imagem?: string | null;
  descricao?: string;
}

interface MenuClientWrapperProps {
  children: React.ReactNode;
  whatsappNumber: string;
  empresaNome: string;
  empresaId?: number;
  empresaCidade?: string | null;
  empresaEstado?: string | null;
  pontosPorReal?: number;
  upsellProducts?: UpsellProduct[];
  pagamentoIntegrado?: boolean;
  aceitaDelivery?: boolean;
  aceitaDinheiro?: boolean;
  aceitaCupom?: boolean;
  lojaAberta?: boolean;
  proximaAberturaIso?: string | null;
  proximaAberturaLabel?: string | null;
}

export default function MenuClientWrapper({ 
  children, 
  whatsappNumber, 
  empresaNome,
  empresaId,
  empresaCidade,
  empresaEstado,
  pontosPorReal = 1,
  upsellProducts = [],
  pagamentoIntegrado = true,
  aceitaDelivery = true,
  aceitaDinheiro = true,
  aceitaCupom = false,
  lojaAberta = true,
  proximaAberturaIso = null,
  proximaAberturaLabel = null
}: MenuClientWrapperProps) {
  return (
    <CartProvider key={empresaId} pontosPorReal={pontosPorReal} empresaId={empresaId}>
      {children}
      <Cart
        key={empresaId}
        whatsappNumber={whatsappNumber} 
        empresaNome={empresaNome}
        empresaId={empresaId}
        empresaCidade={empresaCidade}
        empresaEstado={empresaEstado}
        upsellProducts={upsellProducts}
        pagamentoIntegrado={pagamentoIntegrado}
        aceitaDelivery={aceitaDelivery}
        aceitaDinheiro={aceitaDinheiro}
        aceitaCupom={aceitaCupom}
        lojaAberta={lojaAberta}
        proximaAberturaIso={proximaAberturaIso}
        proximaAberturaLabel={proximaAberturaLabel}
      />
    </CartProvider>
  );
}
