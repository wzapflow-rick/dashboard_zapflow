'use client';


import { MorphingInfinity } from '@/components/ui/morphing-infinity';
import React, { useState, useEffect, useMemo, useRef, useId, useCallback } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { ShoppingCart, X, Plus, Minus, Trash2, Tag, Star, Check, Sparkles, CreditCard, Banknote, QrCode, MapPin, Phone, User, ChevronRight, ArrowLeft, AlertCircle, Copy, CheckCircle, Edit2, MessageSquare } from 'lucide-react';
import { useCart } from './cart-context';
import { cn } from '@/lib/utils';
import { formatarHorarioPedido } from '@/lib/horarios';
import { normalizeCheckoutPhone, splitCheckoutAddress, validateCheckoutAddress, validateCheckoutContact, type CheckoutContactField } from '@/lib/public-checkout-contact';
import type { PublicCheckoutQuote } from '@/lib/public-checkout-quote';
import { createPublicOrder, previewPublicCheckoutCoupon } from '@/app/actions/public-orders';
import { getClientPoints, getLoyaltyConfig } from '@/app/actions/loyalty';
import { calculateDeliveryFee, geocodeAddress, getDeliveryConfig, getAvailableBairros, getDeliveryRateByBairro } from '@/app/actions/delivery';
import { createPayment, getCheckoutPixStatus, resumeCheckoutPix } from '@/app/actions/mercadopago';
import { forgetPixCheckoutKey, readPixCheckoutKey, storePixCheckoutKey } from '@/lib/pix-checkout-session';
import { canReplaceCheckoutPix, type PixCheckoutStatus } from '@/lib/pix-checkout-state';
import { getMenuPaymentMethods, type StoreOnlinePaymentOptions } from '@/lib/menu-payment-options';
import { toast } from 'sonner';
import dynamic from 'next/dynamic';
import Image from 'next/image';

const PaymentForm = dynamic(() => import('./payment-form'), { ssr: false });

interface CartProps {
  whatsappNumber: string;
  empresaNome: string;
  empresaId?: number;
  empresaCidade?: string | null;
  empresaEstado?: string | null;
  clienteTelefone?: string;
  upsellProducts?: UpsellProduct[];
  pagamentoIntegrado?: boolean;
  opcoesPagamentoOnline?: StoreOnlinePaymentOptions;
  aceitaDelivery?: boolean;
  aceitaDinheiro?: boolean;
  aceitaCupom?: boolean;
  lojaAberta?: boolean;
  proximaAberturaIso?: string | null;
  proximaAberturaLabel?: string | null;
}

interface UpsellProduct {
  id: number;
  nome: string;
  preco: number;
  imagem?: string | null;
  descricao?: string;
}

type CheckoutStep = 'cart' | 'customer' | 'payment' | 'success';

const formatPrice = (price: number) => {
  return `R$ ${price.toFixed(2).replace('.', ',')}`;
};

export default function Cart({ whatsappNumber, empresaNome, empresaId, empresaCidade, empresaEstado, clienteTelefone, upsellProducts = [], pagamentoIntegrado = true, opcoesPagamentoOnline, aceitaDelivery = true, aceitaDinheiro = true, aceitaCupom = false, lojaAberta = true, proximaAberturaIso = null, proximaAberturaLabel = null }: CartProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [step, setStep] = useState<CheckoutStep>('cart');
  const [cupomInput, setCupomInput] = useState('');
  const couponFieldId = useId();
  const [couponRequest, setCouponRequest] = useState<{ code: string; attempt: number } | null>(null);
  const [couponResponse, setCouponResponse] = useState<{
    key: string; value: Awaited<ReturnType<typeof previewPublicCheckoutCoupon>>;
  } | null>(null);
  const [cupomError, setCupomError] = useState('');
  const [stockIssue, setStockIssue] = useState<{ selection: string; message: string } | null>(null);
  const [showUpsell, setShowUpsell] = useState(false);
  const [loading, setLoading] = useState(false);
  const [orderId, setOrderId] = useState<number | null>(null);
  const [savedOrderTotal, setSavedOrderTotal] = useState<number | null>(null);
  const [updatedQuote, setUpdatedQuote] = useState<{
    selection: string;
    previousTotal: number;
    quote: PublicCheckoutQuote;
  } | null>(null);
  const checkoutAttempt = useRef<string | null>(null);
  const retainedPixAttempt = useRef(false);
  const submittingOrder = useRef(false);
  const [pixRecovery, setPixRecovery] = useState<'checking' | 'missing' | 'unavailable' | 'idle'>('checking');
  const [restoredPix, setRestoredPix] = useState(false);
  const restoredPixRef = useRef(false);
  const [recoveryRun, setRecoveryRun] = useState(0);

  // Customer data
  const contactFormId = useId();
  const [contactIssue, setContactIssue] = useState<{ field: CheckoutContactField; message: string } | null>(null);
  const [customerData, setCustomerData] = useState({
    nome: '',
    telefone: clienteTelefone || '',
    logradouro: '',
    numero: '',
    complemento: '',
    bairro: '',
    cidade: '',
  });

  // Delivery/Pickup
  const [isDelivery, setIsDelivery] = useState(aceitaDelivery);
  const [deliveryFee, setDeliveryFee] = useState(0);
  const [deliveryCoords, setDeliveryCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [deliveryLoading, setDeliveryLoading] = useState(false);
  const [deliveryInfo, setDeliveryInfo] = useState<{ distance?: number; duration?: number; tempo_estimado?: string } | null>(null);
  const [deliveryConfig, setDeliveryConfig] = useState<{ auto_radius: boolean; taxa_entrega_fixa: number } | null>(null);
  const [availableBairros, setAvailableBairros] = useState<Array<{ bairro: string; taxa: number; tempo_estimado: string }>>([]);

  // Client points
  const [clientPoints, setClientPoints] = useState<number | null>(null);
  const [loadingPoints, setLoadingPoints] = useState(false);
  const [isExistingCustomer, setIsExistingCustomer] = useState(false);
  const [checkingCustomer, setCheckingCustomer] = useState(false);
  const [phoneChecked, setPhoneChecked] = useState(false);

  // Payment data
  const [paymentData, setPaymentData] = useState({
    forma: 'pix' as 'pix' | 'dinheiro' | 'cartao',
    troco: 0,
  });

  const paymentMethods = getMenuPaymentMethods(pagamentoIntegrado, aceitaDinheiro, opcoesPagamentoOnline);
  const selectedPaymentAvailable = paymentMethods.includes(paymentData.forma);

  // Mercado Pago payment state
  const [pixStatus, setPixStatus] = useState<PixCheckoutStatus | null>(null);
  const [pixQr, setPixQr] = useState<{ attemptId: string; code: string; base64?: string } | null>(null);
  const pixVersion = useRef(0);
  const pixChecking = useRef(false);
  const [mpCopied, setMpCopied] = useState(false);
  const [showCardForm, setShowCardForm] = useState(false);
  const [cardPaymentPending, setCardPaymentPending] = useState(false);

  // Points usage
  const [usePoints, setUsePoints] = useState(false);
  const [loyaltyConfig, setLoyaltyConfig] = useState<{ pontos_para_desconto: number; desconto_valor: number } | null>(null);

  const [scheduleUpdate, setScheduleUpdate] = useState<{
    aberto: boolean;
    proximaAbertura: { iso: string; label: string } | null;
  } | null>(null);
  const [savedSchedule, setSavedSchedule] = useState<string | null>(null);
  const openForCheckout = scheduleUpdate?.aberto ?? lojaAberta;
  const openingForCheckout = scheduleUpdate
    ? scheduleUpdate.proximaAbertura
    : proximaAberturaIso ? { iso: proximaAberturaIso, label: proximaAberturaLabel } : null;
  const scheduledFor = openForCheckout ? null : openingForCheckout?.iso ?? null;
  const scheduleLabel = openingForCheckout?.label || (scheduledFor && formatarHorarioPedido(scheduledFor));
  const closingBlocksCheckout = !orderId && !openForCheckout && !scheduledFor;
  const savedScheduleLabel = savedSchedule && formatarHorarioPedido(savedSchedule);

  const {
    items,
    addItem,
    removeItem,
    updateQuantity,
    clearCart,
    subtotal,
    pontosGanhos,
    itemCount
  } = useCart();

  const checkoutItems = useMemo(() => items.map(item => ({
    id: item.productId,
    nome: item.nome,
    preco: item.preco,
    quantidade: item.quantidade,
    complementos: item.complementos,
    tamanho: item.tamanho,
    isComposite: item.isComposite,
    sabores: item.sabores,
    observacao: item.observacao,
  })), [items]);

  const stockSelection = JSON.stringify(checkoutItems);
  const stockFeedback = stockIssue?.selection === stockSelection ? stockIssue.message : null;

  const couponKey = aceitaCupom && empresaId && checkoutItems.length && couponRequest && !orderId
    ? JSON.stringify([empresaId, couponRequest, checkoutItems]) : null;
  const currentCoupon = couponKey && couponResponse?.key === couponKey ? couponResponse.value : null;
  const loadingCupom = Boolean(couponKey && !currentCoupon);
  const couponReviewRequired = couponKey !== null && currentCoupon?.ok === false;
  const cupom = currentCoupon?.ok ? currentCoupon.cupom : null;
  const couponFeedback = cupomError || (currentCoupon?.ok === false ? currentCoupon.message : '');
  const desconto = cupom?.desconto ?? 0;
  const pricedSubtotal = cupom?.subtotal ?? subtotal;

  useEffect(() => {
    if (!couponKey || !empresaId || !couponRequest) return;
    let active = true;
    // Uma mudança de quantidade/refeição invalida o desconto exibido imediatamente.
    const timer = setTimeout(() => {
      void previewPublicCheckoutCoupon({ empresaId, codigo: couponRequest.code, itens: checkoutItems })
        .then(value => { if (active) setCouponResponse({ key: couponKey, value }); })
        .catch(() => {
          if (active) setCouponResponse({ key: couponKey, value: {
            ok: false, message: 'Não foi possível conferir o cupom. Tente novamente ou remova o código.',
          } });
        });
    }, 200);
    return () => { active = false; clearTimeout(timer); };
  }, [couponKey, couponRequest, checkoutItems, empresaId]);

  const removeCoupon = () => {
    setCouponRequest(null);
    setCouponResponse(null);
    setCupomInput('');
    setCupomError('');
    setUpdatedQuote(null);
  };

  const applyCoupon = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const code = cupomInput.trim().toUpperCase();
    if (code.length < 3 || code.length > 20) {
      setCupomError('Digite um código de 3 a 20 caracteres.');
      return;
    }
    setCupomError('');
    setUpdatedQuote(null);
    setCouponResponse(null);
    setCouponRequest(previous => ({ code, attempt: (previous?.attempt ?? 0) + 1 }));
  };

  // Cálculo do desconto por pontos
  const pontosDisponiveis = clientPoints || 0;
  const maxDescontoPorPontos = useMemo(() => {
    if (!loyaltyConfig || pontosDisponiveis < loyaltyConfig.pontos_para_desconto) return 0;
    const blocosCompletos = Math.floor(pontosDisponiveis / loyaltyConfig.pontos_para_desconto);
    return blocosCompletos * loyaltyConfig.desconto_valor;
  }, [pontosDisponiveis, loyaltyConfig]);

  const descontoPontos = usePoints && pontosDisponiveis >= (loyaltyConfig?.pontos_para_desconto || 100)
    ? Math.min(maxDescontoPorPontos, pricedSubtotal - desconto)
    : 0;

  const pontosASeremUsados = usePoints && descontoPontos > 0 && loyaltyConfig
    ? Math.floor(descontoPontos / loyaltyConfig.desconto_valor) * loyaltyConfig.pontos_para_desconto
    : 0;

  const deliverySelected = aceitaDelivery && isDelivery;
  const deliveryDetails = deliverySelected ? validateCheckoutAddress(customerData.bairro, customerData) : null;
  const deliveryAddress = deliveryDetails?.ok ? deliveryDetails.endereco : '';
  const deliveryNeighborhood = deliveryDetails?.ok ? deliveryDetails.bairro : '';
  const contact = validateCheckoutContact(
    customerData.telefone, deliverySelected ? 'delivery' : 'retirada', customerData.bairro, customerData,
  );
  const checkoutSelection = JSON.stringify([
    empresaId, deliverySelected, deliveryAddress, deliveryNeighborhood, items, cupom?.codigo,
    normalizeCheckoutPhone(customerData.telefone), pontosASeremUsados,
  ]);
  const activeQuote = updatedQuote?.selection === checkoutSelection ? updatedQuote : null;
  const effectiveDeliveryFee = deliverySelected ? (activeQuote?.quote.taxaEntrega ?? deliveryFee) : 0;
  const shownSubtotal = activeQuote?.quote.subtotal ?? pricedSubtotal;
  const shownDiscount = activeQuote?.quote.desconto ?? (desconto + descontoPontos);
  const totalFinal = activeQuote?.quote.total
    ?? Math.max(0, shownSubtotal - shownDiscount + effectiveDeliveryFee);

  // Fetch configs
  useEffect(() => {
    if (!empresaId) return;

    getLoyaltyConfig(empresaId).then(setLoyaltyConfig);

    if (aceitaDelivery) {
      getDeliveryConfig(empresaId).then(setDeliveryConfig);
      getAvailableBairros(empresaId).then(setAvailableBairros);
    }
  }, [empresaId, aceitaDelivery]);

  const fetchClientPoints = async (phone: string) => {
    const cleanPhone = normalizeCheckoutPhone(phone);
    if (!cleanPhone) return;

    setLoadingPoints(true);
    try {
      const points = await getClientPoints(cleanPhone);
      const pontosDisponiveis = (points?.pontos_acumulados || 0) - (points?.pontos_gastos || 0);
      setClientPoints(pontosDisponiveis);
    } catch (error) {
      setClientPoints(null);
    } finally {
      setLoadingPoints(false);
    }
  };

  useEffect(() => {
    if (customerData.telefone && step === 'customer' && phoneChecked) {
      queueMicrotask(() => fetchClientPoints(customerData.telefone));
    }
  }, [customerData.telefone, step, phoneChecked]);

  const fieldId = (field: CheckoutContactField) => `${contactFormId}-${field}`;
  const reportContactIssue = (issue: { field: CheckoutContactField; message: string }) => {
    setContactIssue(issue);
    if (step === 'customer') document.getElementById(fieldId(issue.field))?.focus();
    else setStep('customer');
  };
  const contactAttrs = (field: CheckoutContactField) => ({
    id: fieldId(field),
    'aria-invalid': contactIssue?.field === field,
    'aria-describedby': contactIssue?.field === field ? `${contactFormId}-erro` : undefined,
  });

  const updateContact = (field: keyof typeof customerData, value: string) => {
    setCustomerData(prev => ({ ...prev, [field]: value }));
    setContactIssue(null);
    if (field === 'bairro' || (deliveryConfig?.auto_radius && field !== 'nome' && field !== 'telefone')) {
      setDeliveryFee(0);
      setDeliveryInfo(null);
    }
  };

  const calculateDelivery = async () => {
    if (!deliveryDetails) return;
    if (!deliveryDetails.ok) {
      reportContactIssue(deliveryDetails);
      return;
    }

    setDeliveryLoading(true);
    try {
      // Se NAO usa raio automatico, calcula por bairro
      if (!deliveryConfig?.auto_radius && empresaId) {
        const bairroRate = await getDeliveryRateByBairro(empresaId, deliveryDetails.bairro);
        if (bairroRate) {
          setDeliveryFee(bairroRate.taxa);
          setDeliveryInfo({ tempo_estimado: bairroRate.tempo_estimado });
          toast.success(`Taxa de entrega: R$ ${bairroRate.taxa.toFixed(2).replace('.', ',')}`);
        } else {
          // Bairro nao encontrado - verifica se tem bairros cadastrados
          if (availableBairros.length > 0) {
            toast.error('Bairro não atendido. Selecione um bairro da lista.');
            setDeliveryFee(0);
          } else {
            // Nenhum bairro cadastrado, usa taxa fixa se houver
            setDeliveryFee(deliveryConfig?.taxa_entrega_fixa || 0);
          }
        }
        setDeliveryLoading(false);
        return;
      }

      // Usa a cidade/estado da empresa para precisao no geocoding
      const cidadeParaGeocode = empresaCidade || customerData.cidade || '';
      const estadoParaGeocode = empresaEstado || '';
      const fullAddress = `${deliveryDetails.endereco}, ${deliveryDetails.bairro}, ${cidadeParaGeocode}`;
      
      const coords = await geocodeAddress(
        fullAddress,
        cidadeParaGeocode || undefined,
        estadoParaGeocode || undefined
      );

      if (!coords) {
        toast.error('Não foi possível localizar o endereço. Confira o endereço e tente novamente.');
        setDeliveryCoords(null);
        setDeliveryFee(0);
        return;
      }

      if ('error' in coords) {
        toast.error(coords.error);
        setDeliveryCoords(null);
        setDeliveryFee(0);
        return;
      }

      setDeliveryCoords({ lat: coords.lat, lng: coords.lng });
      const result = await calculateDeliveryFee({ lat: coords.lat, lng: coords.lng }, empresaId);

      if (result.success && result.taxa_entrega !== undefined) {
        setDeliveryFee(result.taxa_entrega);
        setDeliveryInfo({
          distance: result.distance_km,
          duration: result.duration_min
        });
        toast.success(`Entrega: R$ ${result.taxa_entrega.toFixed(2).replace('.', ',')}`);
      } else {
        toast.warning(result.error || 'Não foi possível calcular a taxa.');
        setDeliveryFee(0);
      }
    } catch (error) {
      toast.error('Erro ao calcular taxa de entrega');
      setDeliveryFee(0);
    } finally {
      setDeliveryLoading(false);
    }
  };

  const checkCustomerExists = async () => {
    const cleanPhone = normalizeCheckoutPhone(customerData.telefone);
    if (!cleanPhone) return;

    setCheckingCustomer(true);
    try {
      const { checkCustomerByPhone } = await import('@/app/actions/public-orders');
      const customer = await checkCustomerByPhone(empresaId || 0, cleanPhone);

      if (customer) {
        setIsExistingCustomer(true);
        setCustomerData(prev => ({
          ...prev,
          nome: String(customer.nome || ''),
          ...splitCheckoutAddress(customer.endereco),
          bairro: String(customer.bairro_entrega || ''),
          cidade: String(customer.cidade || ''),
        }));
      } else {
        setIsExistingCustomer(false);
      }
      setPhoneChecked(true);
    } catch (error) {
      setIsExistingCustomer(false);
      setPhoneChecked(true);
    } finally {
      setCheckingCustomer(false);
    }
  };

  const pixCheckout = orderId != null && (restoredPix || (paymentData.forma === 'pix' && pagamentoIntegrado));
  const showPixQr = pixStatus?.state === 'waiting' && pixQr && pixStatus.attemptId === pixQr.attemptId &&
    (!pixStatus.expiresAt || Date.parse(pixStatus.expiresAt) > Date.now());
  const copyPixCode = async () => {
    if (!showPixQr || !pixQr || (pixStatus?.expiresAt && Date.parse(pixStatus.expiresAt) <= Date.now())) return;
    try {
      await navigator.clipboard.writeText(pixQr.code);
      setMpCopied(true);
      toast.success('Código Pix copiado!');
      setTimeout(() => setMpCopied(false), 2000);
    } catch {
      toast.error('Não foi possível copiar o código Pix.');
    }
  };

  const applyPixStatus = useCallback((result: PixCheckoutStatus, qr?: { code: string; base64?: string }, restoring = false) => {
    setPixStatus(result);
    setPixQr(previous => {
      if (result.state === 'waiting' && result.attemptId) {
        if (qr) return { attemptId: result.attemptId, ...qr };
        return previous?.attemptId === result.attemptId ? previous : null;
      }
      return result.state === 'verifying' ? previous : null;
    });
    if (result.state === 'approved') {
      pixVersion.current += 1;
      setStep('success');
      if (!restoring && !restoredPixRef.current) clearCart();
      if (!restoring) toast.success('Pagamento confirmado!');
    }
  }, [clearCart]);

  const applyRestoredPix = useCallback((saved: Extract<Awaited<ReturnType<typeof resumeCheckoutPix>>, { state: 'restored' }>) => {
    pixVersion.current += 1;
    setOrderId(saved.orderId);
    setSavedOrderTotal(saved.total);
    setSavedSchedule(saved.scheduledFor);
    restoredPixRef.current = true;
    setRestoredPix(true);
    setStep('payment');
    setIsOpen(true);
    applyPixStatus(saved.pix, saved.qr, true);
  }, [applyPixStatus]);

  // When the same tab reloads, recover by the random checkout key, without
  // depending on cart contents or re-sending customer/payment information.
  useEffect(() => {
    const key = empresaId ? readPixCheckoutKey(empresaId) : null;
    if (!empresaId || !key) {
      setPixRecovery('idle');
      return;
    }
    checkoutAttempt.current = key;
    retainedPixAttempt.current = true;
    let active = true;
    setPixRecovery('checking');
    void (async () => {
      try {
        const saved = await resumeCheckoutPix(empresaId, key);
        if (!active || checkoutAttempt.current !== key) return;
        if (saved.state === 'restored') applyRestoredPix(saved);
        setPixRecovery(saved.state === 'restored' ? 'idle' : saved.state);
      } catch {
        if (active) setPixRecovery('unavailable');
      }
    })();
    return () => { active = false; };
  }, [empresaId, recoveryRun, applyRestoredPix]);

  const refreshPix = useCallback(async (manual = false) => {
    if (!orderId || !checkoutAttempt.current || pixChecking.current || submittingOrder.current) return;
    pixChecking.current = true;
    const version = pixVersion.current;
    if (manual) setLoading(true);
    try {
      const result = await getCheckoutPixStatus(orderId, checkoutAttempt.current);
      if (version !== pixVersion.current) return;
      applyPixStatus(result, result.qr);
      if (manual && result.state === 'waiting') toast.info('Ainda nao recebemos a confirmacao. Aguarde um instante.');
    } catch {
      if (version === pixVersion.current) applyPixStatus({ state: 'verifying' });
    } finally {
      pixChecking.current = false;
      if (manual) setLoading(false);
    }
  }, [orderId, applyPixStatus]);

  const pollPix = pixStatus?.state === 'waiting' || pixStatus?.state === 'verifying' || pixStatus?.state === 'awaiting_expiry';
  useEffect(() => {
    if (!isOpen || step !== 'payment' || !pixCheckout || !pollPix) return;
    const tick = () => { if (!document.hidden) void refreshPix(); };
    const timer = window.setInterval(tick, 10000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [isOpen, step, pixCheckout, pollPix, refreshPix]);

  useEffect(() => {
    if (pixStatus?.state !== 'waiting' || !pixStatus.expiresAt) return;
    const expires = Date.parse(pixStatus.expiresAt);
    const attemptId = pixStatus.attemptId;
    const timer = window.setTimeout(() => {
      if (Date.now() < expires) return;
      setPixStatus(previous => previous?.state === 'waiting' && previous.attemptId === attemptId
        ? { ...previous, state: 'awaiting_expiry' } : previous);
      void refreshPix();
    }, Math.min(2_147_000_000, Math.max(0, expires - Date.now())));
    return () => window.clearTimeout(timer);
  }, [pixStatus?.state, pixStatus?.attemptId, pixStatus?.expiresAt, refreshPix]);

  // A confirmação do cartão pode chegar depois da resposta inicial do Mercado Pago.
  // Mantemos o checkout bloqueado contra uma segunda tentativa e consultamos o pedido.
  useEffect(() => {
    if (!cardPaymentPending || !orderId) return;

    let active = true;
    const checkCardPayment = async () => {
      try {
        const checkoutKey = checkoutAttempt.current;
        if (!checkoutKey) return;
        const { getCheckoutCardOrderState } = await import('@/app/actions/public-orders');
        const payment = await getCheckoutCardOrderState(orderId, checkoutKey);
        if (!active || !payment || checkoutAttempt.current !== checkoutKey) return;
        const { status, approved } = payment;

        if (approved && status !== 'cancelado') {
          setCardPaymentPending(false);
          setShowCardForm(false);
          setStep('success');
          clearCart();
          toast.success('Pagamento confirmado!');
        } else if (status === 'cancelado') {
          setCardPaymentPending(false);
          setShowCardForm(false);
          toast.error('O pagamento não foi aprovado. Você pode tentar novamente.');
        }
      } catch {
        // Falhas temporarias de consulta nao liberam uma nova tentativa de cobrança.
      }
    };

    void checkCardPayment();
    const interval = setInterval(checkCardPayment, 5000);
    return () => {
      active = false;
      clearInterval(interval);
    };
  }, [cardPaymentPending, orderId, clearCart]);

  const requestPixPayment = async (pedidoId: number, replacePixId?: string) => {
    if (!checkoutAttempt.current) return;
    const version = ++pixVersion.current;
    const paymentResult = await createPayment({
      pedidoId,
      paymentMethodId: 'pix',
      checkoutKey: checkoutAttempt.current,
      ...(replacePixId && { replacePixId }),
    }).catch(() => null);

    if (version !== pixVersion.current) return;
    if (!paymentResult?.success || !paymentResult.pix) {
      applyPixStatus(paymentResult?.pix ?? { state: 'verifying' });
      toast.error(paymentResult?.error || 'Não foi possível confirmar o Pix. Confira o status antes de tentar de novo.');
      return;
    }
    setMpCopied(false);
    applyPixStatus(paymentResult.pix, paymentResult.qrCode ? {
      code: paymentResult.qrCode,
      base64: paymentResult.qrCodeBase64,
    } : undefined);
  };

  const retryPix = async () => {
    if (submittingOrder.current || !orderId || !pixStatus) return;
    const retryPending = pixStatus.state === 'verifying' && pixStatus.retrySameAttempt;
    const replace = canReplaceCheckoutPix(pixStatus) || retryPending ? pixStatus.attemptId : undefined;
    if (!replace && !retryPending && pixStatus.state !== 'not_started' && pixStatus.state !== 'waiting') return;
    submittingOrder.current = true;
    setLoading(true);
    try {
      await requestPixPayment(orderId, replace);
    } finally {
      submittingOrder.current = false;
      setLoading(false);
    }
  };

  const finishOrder = async () => {
    if (submittingOrder.current || loadingCupom || couponReviewRequired || closingBlocksCheckout || pixRecovery === 'checking' || pixRecovery === 'unavailable') return;
    if (!empresaId) {
      toast.error('Erro: empresa não identificada');
      return;
    }

    if (orderId && paymentData.forma === 'cartao' && pagamentoIntegrado) {
      setShowCardForm(true);
      return;
    }

    if (!orderId && !selectedPaymentAvailable) {
      toast.error('Escolha uma forma de pagamento disponível.');
      return;
    }

    submittingOrder.current = true;
    setLoading(true);
    let submittedKey: string | null = null;
    let alreadyRetained = false;
    try {
      if (orderId && paymentData.forma === 'pix' && pagamentoIntegrado) {
        await requestPixPayment(orderId);
        return;
      }

      if (!contact.ok) {
        reportContactIssue(contact);
        return;
      }

      checkoutAttempt.current ??= crypto.randomUUID();
      submittedKey = checkoutAttempt.current;
      alreadyRetained = retainedPixAttempt.current;
      if (paymentData.forma === 'pix' && pagamentoIntegrado) {
        storePixCheckoutKey(empresaId, submittedKey);
        retainedPixAttempt.current = true;
      }
      setStockIssue(null);
      const orderResult = await createPublicOrder({
        empresaId,
        chaveReenvio: checkoutAttempt.current,
        clienteTelefone: contact.telefone,
        clienteNome: customerData.nome || 'Cliente Cardápio',
        clienteEndereco: deliveryAddress,
        clienteBairro: deliveryNeighborhood,
        tipoEntrega: deliverySelected ? 'delivery' : 'retirada',
        taxaEntrega: effectiveDeliveryFee,
        itens: checkoutItems,
        subtotal: shownSubtotal,
        desconto: shownDiscount,
        total: totalFinal,
        cupomCodigo: cupom?.codigo,
        pontosGanhos,
        pontosUsados: pontosASeremUsados,
        descontoPontos: descontoPontos,
        formaPagamento: paymentData.forma,
        troco: paymentData.troco || undefined,
        dataAgendamento: scheduledFor,
        pagamentoIntegrado,
      });

      if (orderResult.success === false) {
        // A definitive, read-only checkout response on the first submission
        // can clear storage. Keep the key of an earlier uncertain request.
        if (!alreadyRetained && retainedPixAttempt.current) {
          forgetPixCheckoutKey(empresaId, submittedKey);
          retainedPixAttempt.current = false;
        }
        if (orderResult.reason === 'invalid_contact') {
          reportContactIssue(orderResult.issue);
        } else if (orderResult.reason === 'coupon_unavailable') {
          removeCoupon();
          setCupomInput(cupom?.codigo ?? '');
          setCupomError(orderResult.message + ' Aplique outro código ou continue sem cupom.');
          setStep('cart');
        } else if (orderResult.reason === 'loyalty_unavailable') {
          setUsePoints(false);
          setStep('cart');
          toast.error(orderResult.message);
        } else if (orderResult.reason === 'quote_changed') {
          setUpdatedQuote({ selection: checkoutSelection, previousTotal: totalFinal, quote: orderResult.quote });
        } else if (orderResult.reason === 'store_schedule_changed') {
          setScheduleUpdate(orderResult.availability);
        } else if (orderResult.reason === 'stock_insufficient') {
          window.dispatchEvent(new Event('refresh-menu-stock'));
          setStep('cart');
          setStockIssue({ selection: stockSelection, message: orderResult.message });
        } else {
          toast.error(orderResult.message);
        }
        return;
      }

      const newOrderId = orderResult.orderId;
      if (orderResult.recuperado) toast.info('Recuperei o pedido já enviado, sem criar outro.');
      setOrderId(newOrderId);
      setSavedOrderTotal(orderResult.total ?? totalFinal);
      setSavedSchedule(orderResult.dataAgendamento === undefined ? scheduledFor : orderResult.dataAgendamento);
      if (orderResult.taxaEntregaFallback && !activeQuote) {
        toast.info('O frete foi calculado pela taxa fixa da loja.');
      }

      // Pagamento integrado DESATIVADO: o cliente escolhe a forma de pagamento,
      // mas a cobranca online e pulada. O pedido ja foi criado como 'pendente'
      // e vai direto para o painel (Kanban).
      if (!pagamentoIntegrado) {
        setStep('success');
        clearCart();
      } else if (paymentData.forma === 'pix') {
        await requestPixPayment(newOrderId);
      } else if (paymentData.forma === 'cartao') {
        setShowCardForm(true);
      } else {
        // Dinheiro
        setStep('success');
        clearCart();
      }
    } catch (error: any) {
      if (submittedKey && retainedPixAttempt.current) {
        try {
          const saved = await resumeCheckoutPix(empresaId, submittedKey);
          if (saved.state === 'restored') {
            applyRestoredPix(saved);
            setPixRecovery('idle');
            return;
          }
          setPixRecovery(saved.state);
        } catch {
          setPixRecovery('unavailable');
        }
      }
      const message = error?.message;
      toast.error(typeof message === 'string' && !/Failed to fetch|NetworkError|Load failed/i.test(message)
        ? message
        : 'Não foi possível confirmar o envio. Tente novamente nesta tela.');
    } finally {
      submittingOrder.current = false;
      setLoading(false);
    }
  };

  const returnToMenu = () => {
    if (empresaId && checkoutAttempt.current) forgetPixCheckoutKey(empresaId, checkoutAttempt.current);
    checkoutAttempt.current = null;
    retainedPixAttempt.current = false;
    if (restoredPix && pixStatus?.state === 'approved') clearCart();
    setOrderId(null);
    setShowCardForm(false);
    setCardPaymentPending(false);
    setSavedOrderTotal(null);
    setSavedSchedule(null);
    removeCoupon();
    restoredPixRef.current = false;
    setRestoredPix(false);
    setPixRecovery('idle');
    pixVersion.current += 1;
    setPixStatus(null);
    setPixQr(null);
    setStep('cart');
    setIsOpen(false);
  };

  return (
    <>
      {/* Floating Cart Button - Estilo iFood */}
      <AnimatePresence>
        {(items.length > 0 || pixCheckout || pixRecovery === 'unavailable') && step !== 'success' && (
          <motion.div
            initial={{ y: 100, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 100, opacity: 0 }}
            className="fixed bottom-6 left-4 right-4 z-50"
          >
            <button
              onClick={() => setIsOpen(true)}
              className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-2xl p-3 shadow-2xl flex items-center justify-between gap-3"
            >
              {/* Lado Esquerdo - Ver meu pedido */}
              <div className="flex items-center gap-3">
                <div className="relative">
                  <div className="bg-[#22c55e] p-2.5 rounded-xl">
                    <ShoppingCart className="size-5 text-white" />
                  </div>
                  <span className="absolute -top-1.5 -right-1.5 bg-red-500 text-white text-[10px] font-bold size-5 rounded-full flex items-center justify-center">
                    {itemCount}
                  </span>
                </div>
                <div className="text-left">
                  <p className="text-xs text-gray-400 font-medium">{pixCheckout || pixRecovery === 'unavailable' ? 'Retomar Pix' : 'Ver meu pedido'}</p>
                  <p className="text-sm font-bold text-white">{pixCheckout ? `Pedido #${orderId}` : `${itemCount} ${itemCount === 1 ? 'item' : 'itens'}`}</p>
                </div>
              </div>

              {/* Lado Direito - Finalizar Pedido */}
              <div className="bg-[#22c55e] px-5 py-3 rounded-xl">
                <p className="text-[10px] text-white/80 font-semibold uppercase tracking-wider">Finalizar</p>
                <p className="text-sm font-black text-white">{formatPrice(savedOrderTotal ?? totalFinal)}</p>
              </div>
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Cart Bottom Sheet - Estilo iFood */}
      <AnimatePresence>
        {isOpen && (
          <div className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center sm:p-4 md:p-8">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => step !== 'success' && !cardPaymentPending && !loading && setIsOpen(false)}
              className="absolute inset-0 bg-black/80 backdrop-blur-sm"
            />

            <motion.div
              initial={{ y: "100%" }}
              animate={{ y: 0 }}
              exit={{ y: "100%" }}
              transition={{ type: "spring", damping: 25, stiffness: 300 }}
              className="relative w-full sm:max-w-md md:max-w-lg bg-[#0a0a0a] rounded-t-3xl sm:rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[85vh] sm:max-h-[80vh] sm:my-auto"
            >
              {/* Drag Handle - Mobile */}
              <div className="sm:hidden flex justify-center pt-3 pb-1">
                <div className="w-10 h-1 bg-[#2a2a2a] rounded-full" />
              </div>

              {/* Header */}
              <div className="px-5 py-4 sm:p-5 border-b border-[#1a1a1a] flex items-center justify-between shrink-0 bg-[#0a0a0a]">
                <div className="flex items-center gap-3">
                  {step !== 'cart' && step !== 'success' && !cardPaymentPending && !pixCheckout && (
                    <button
                      aria-label="Voltar"
                      disabled={loading}
                      onClick={() => {
                        if (step === 'payment' && showCardForm) {
                          setShowCardForm(false);
                          return;
                        }
                        setUpdatedQuote(null);
                        setStep(step === 'payment' ? 'customer' : 'cart');
                      }}
                      className="p-2 bg-[#1a1a1a] rounded-xl text-gray-400 hover:text-white transition-colors"
                    >
                      <ArrowLeft className="size-5" />
                    </button>
                  )}
                  <h2 className="text-lg font-black text-white uppercase tracking-tight">
                    {step === 'cart' && 'Carrinho'}
                    {step === 'customer' && 'Identificacao'}
                    {step === 'payment' && 'Pagamento'}
                    {step === 'success' && 'Tudo Pronto!'}
                  </h2>
                </div>
                {step !== 'success' && !cardPaymentPending && (
                  <button
                    aria-label="Fechar"
                    disabled={loading}
                    onClick={() => setIsOpen(false)}
                    className="p-2.5 bg-[#1a1a1a] rounded-full text-gray-500 hover:text-white transition-colors"
                  >
                    <X className="size-5" />
                  </button>
                )}
              </div>

              {/* Content */}
              <div className="flex-1 overflow-y-auto custom-scrollbar px-5 py-4 sm:p-6">
                {step !== 'success' && !orderId && (!openForCheckout || scheduleUpdate) && items.length > 0 && (
                  <div role="status" className="mb-4 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 flex items-start gap-3">
                    <AlertCircle className="size-5 text-amber-400 shrink-0 mt-0.5" />
                    <div>
                      <p className="text-sm font-bold text-amber-300">
                        {openForCheckout ? 'A loja está aberta agora' : 'A loja está fechada agora'}
                      </p>
                      <p className="text-xs text-gray-300 mt-1 leading-relaxed">
                        {closingBlocksCheckout
                          ? 'A loja ainda não informou quando volta a abrir. O pedido não pode ser finalizado agora.'
                          : openForCheckout
                            ? 'O horário mudou. Confirme novamente para pedir agora.'
                            : `Se confirmar, seu pedido será agendado para ${scheduleLabel}.`}
                      </p>
                      {closingBlocksCheckout && (
                        <button type="button" onClick={() => window.location.reload()} className="mt-2 text-sm underline text-amber-300">
                          Atualizar cardápio
                        </button>
                      )}
                    </div>
                  </div>
                )}
                {pixRecovery === 'checking' && (
                  <p role="status" className="mb-4 text-sm text-gray-300">Buscando um Pix já iniciado nesta aba…</p>
                )}
                {pixRecovery === 'unavailable' && (
                  <div role="alert" className="mb-4 rounded-xl bg-amber-500/10 p-4 text-sm text-white">
                    Não foi possível verificar seu Pix anterior. Tente recuperar antes de enviar outro pedido.
                    <button type="button" onClick={() => setRecoveryRun(run => run + 1)} className="mt-2 block font-bold underline">
                      Tentar recuperar o Pix
                    </button>
                  </div>
                )}
                {pixRecovery === 'missing' && !orderId && (
                  <p role="status" className="mb-4 text-sm text-gray-300">
                    Ainda não encontramos o pedido anterior. Se você continuar, vamos usar a mesma tentativa para evitar duplicação.
                  </p>
                )}
                {step === 'cart' && (
                  <div className="space-y-5">
                    {stockFeedback && (
                      <div role="alert" className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-100">
                        <p className="font-semibold">{stockFeedback}</p>
                        <p className="mt-1">Reduza a quantidade, edite ou remova um item e tente novamente.</p>
                      </div>
                    )}
                    {items.length === 0 ? (
                      <div className="py-10 text-center">
                        <ShoppingCart className="size-14 text-[#1a1a1a] mx-auto mb-3" />
                        <p className="text-gray-500 font-bold">Seu carrinho esta vazio</p>
                      </div>
                    ) : (
                      <>
                        <div className="space-y-2.5">
                          {items.map((item) => (
                            <div key={item.id} className="bg-[#1a1a1a] rounded-2xl p-4 border border-[#2a2a2a]">
                              <div className="flex flex-wrap justify-between items-start gap-3">
                                <div className="min-w-0 flex-1">
                                  <h4 className="font-bold text-white text-sm">{item.nome}</h4>
                                  {item.complementos?.map((grupo, idx) => (
                                    <p key={idx} className="text-[10px] text-gray-500 mt-0.5">
                                      {grupo.items.map(i => i.nome).join(', ')}
                                    </p>
                                  ))}
                                  <p className="text-xs font-black text-[#22c55e] mt-2">{formatPrice(item.preco * item.quantidade)}</p>
                                </div>
                                <div className="flex items-center bg-[#0a0a0a] rounded-xl border border-[#2a2a2a] p-1">
                                  <button type="button" aria-label={`Diminuir quantidade de ${item.nome}`} onClick={() => updateQuantity(item.id, item.quantidade - 1)} className="min-h-9 min-w-9 grid place-items-center text-gray-400 hover:text-red-400"><Minus className="size-3.5" /></button>
                                  <span className="w-7 text-center text-xs font-bold text-white">{item.quantidade}</span>
                                  <button type="button" aria-label={`Aumentar quantidade de ${item.nome}`} onClick={() => updateQuantity(item.id, item.quantidade + 1)} className="min-h-9 min-w-9 grid place-items-center text-gray-400 hover:text-green-400"><Plus className="size-3.5" /></button>
                                </div>
                              </div>
                              {stockFeedback && !orderId && (
                                <div className="mt-2 flex flex-wrap gap-3">
                                  {(item.isComposite || item.tamanho || !!item.complementos?.length || !!item.sabores?.length) && (
                                    <button type="button" aria-label={`Editar ${item.nome}`}
                                      onClick={() => window.dispatchEvent(new CustomEvent('edit-cart-item', { detail: { itemId: item.id } }))}
                                      className="inline-flex min-h-11 items-center gap-1.5 text-xs font-semibold text-gray-200 underline">
                                      <Edit2 className="size-3.5" aria-hidden /> Editar
                                    </button>
                                  )}
                                  <button type="button" aria-label={`Remover ${item.nome}`} onClick={() => removeItem(item.id)}
                                    className="inline-flex min-h-11 items-center gap-1.5 text-xs font-semibold text-red-300 underline">
                                    <Trash2 className="size-3.5" aria-hidden /> Remover
                                  </button>
                                </div>
                              )}
                            </div>
                          ))}
                        </div>

                        {aceitaCupom && empresaId && !orderId && (
                          <form onSubmit={applyCoupon} className="rounded-2xl border border-[#2a2a2a] bg-[#1a1a1a] p-4 space-y-2">
                            <label htmlFor={couponFieldId} className="flex items-center gap-2 text-sm font-bold text-white">
                              <Tag className="size-4" aria-hidden="true" /> Cupom de desconto
                            </label>
                            <div className="flex gap-2">
                              <input
                                id={couponFieldId}
                                value={cupomInput}
                                type="text"
                                maxLength={20}
                                autoComplete="off"
                                aria-invalid={Boolean(couponFeedback)}
                                aria-describedby={couponFeedback ? `${couponFieldId}-feedback` : undefined}
                                onChange={event => { setCupomInput(event.target.value.toUpperCase()); setCupomError(''); }}
                                placeholder="Digite o código"
                                className="min-w-0 flex-1 rounded-lg bg-[#0a0a0a] border border-[#2a2a2a] px-3 py-2 text-sm text-white"
                              />
                              <button type="submit" disabled={loadingCupom} className="rounded-lg px-3 py-2 text-sm font-bold bg-green-600 text-white disabled:opacity-60">
                                Aplicar
                              </button>
                            </div>
                            {loadingCupom && <p role="status" className="text-xs text-gray-300">Conferindo cupom…</p>}
                            {couponFeedback && <p id={`${couponFieldId}-feedback`} role="alert" className="text-xs text-red-300">{couponFeedback}</p>}
                            {cupom && <p role="status" className="text-xs text-green-300">Cupom {cupom.codigo} aplicado.</p>}
                            {couponRequest && (
                              <button type="button" onClick={removeCoupon} className="text-xs text-gray-300 underline">
                                {cupom ? 'Remover cupom' : 'Continuar sem cupom'}
                              </button>
                            )}
                          </form>
                        )}

                        {/* Totais */}
                        <div className="bg-[#1a1a1a] rounded-2xl p-4 space-y-2.5 border border-[#2a2a2a]">
                          <div className="flex justify-between text-sm">
                            <span className="text-gray-500">Subtotal</span>
                            <span className="font-bold text-white">{formatPrice(shownSubtotal)}</span>
                          </div>
                          {desconto > 0 && (
                            <div className="flex justify-between text-sm text-[#22c55e]">
                              <span>Desconto do cupom</span>
                              <span className="font-bold">-{formatPrice(desconto)}</span>
                            </div>
                          )}
                          {effectiveDeliveryFee > 0 && (
                            <div className="flex justify-between text-sm">
                              <span className="text-gray-500">Entrega</span>
                              <span className="font-bold text-white">{formatPrice(effectiveDeliveryFee)}</span>
                            </div>
                          )}
                          <div className="pt-2.5 border-t border-[#2a2a2a] flex justify-between items-center">
                            <span className="font-black text-white uppercase tracking-wider text-sm">Total</span>
                            <span className="text-lg font-black text-[#22c55e]">{formatPrice(totalFinal)}</span>
                          </div>
                        </div>
                      </>
                    )}
                  </div>
                )}

                {step === 'customer' && (
                  <div className="space-y-4">
                    <div className="bg-[#22c55e]/10 p-3.5 rounded-xl border border-[#22c55e]/20">
                      <p className="text-[10px] font-bold text-[#22c55e] uppercase mb-0.5">Passo 2 de 3</p>
                      <p className="text-sm font-black text-white">
                        {aceitaDelivery ? 'Como você quer receber?' : 'Retirada no estabelecimento'}
                      </p>
                    </div>

                    <div className="space-y-3">
                      {aceitaDelivery && (
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => { setIsDelivery(true); setContactIssue(null); }}
                            className={cn("p-3.5 rounded-xl border-2 transition-all flex flex-col items-center gap-1.5", isDelivery ? "border-[#22c55e] bg-[#22c55e]/10" : "border-[#2a2a2a] bg-[#1a1a1a]")}
                          >
                            <MapPin className="size-5 text-[#22c55e]" />
                            <span className="text-xs font-bold text-white">Delivery</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => { setIsDelivery(false); setDeliveryFee(0); setContactIssue(null); }}
                            className={cn("p-3.5 rounded-xl border-2 transition-all flex flex-col items-center gap-1.5", !isDelivery ? "border-[#22c55e] bg-[#22c55e]/10" : "border-[#2a2a2a] bg-[#1a1a1a]")}
                          >
                            <ShoppingCart className="size-5 text-[#22c55e]" />
                            <span className="text-xs font-bold text-white">Retirada</span>
                          </button>
                        </div>
                      )}

                      <div className="space-y-2.5">
                        <input
                          type="text"
                          placeholder="Seu nome"
                          value={customerData.nome}
                          onChange={(e) => setCustomerData({ ...customerData, nome: e.target.value })}
                          className="w-full p-3.5 bg-[#1a1a1a] border border-[#2a2a2a] rounded-xl text-sm outline-none focus:ring-2 focus:ring-[#22c55e]/30 focus:border-[#22c55e] text-white placeholder:text-gray-600"
                        />
                        <input
                          type="tel"
                          autoComplete="tel"
                          maxLength={25}
                          placeholder="WhatsApp (com DDD)"
                          aria-label="WhatsApp com DDD"
                          {...contactAttrs('telefone')}
                          value={customerData.telefone}
                          onChange={(e) => updateContact('telefone', e.target.value)}
                          className="w-full p-3.5 bg-[#1a1a1a] border border-[#2a2a2a] rounded-xl text-sm outline-none focus:ring-2 focus:ring-[#22c55e]/30 focus:border-[#22c55e] text-white placeholder:text-gray-600"
                        />
                        {isDelivery && (
                          <>
                            {/* Seletor de Bairro */}
                            {availableBairros.length > 0 ? (
                              <div className="space-y-1.5">
                                <label htmlFor={fieldId('bairro')} className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Bairro</label>
                                <select
                                  {...contactAttrs('bairro')}
                                  value={customerData.bairro}
                                  onChange={(e) => {
                                    const selectedBairro = e.target.value;
                                    updateContact('bairro', selectedBairro);
                                    if (selectedBairro && empresaId) {
                                      setDeliveryLoading(true);
                                      getDeliveryRateByBairro(empresaId, selectedBairro).then((rate) => {
                                        if (rate) {
                                          setDeliveryFee(rate.taxa);
                                          setDeliveryInfo({ tempo_estimado: rate.tempo_estimado });
                                        }
                                        setDeliveryLoading(false);
                                      });
                                    }
                                  }}
                                  className="w-full p-3.5 bg-[#1a1a1a] border border-[#2a2a2a] rounded-xl text-sm outline-none focus:ring-2 focus:ring-[#22c55e]/30 focus:border-[#22c55e] text-white"
                                >
                                  <option value="">Selecione seu bairro</option>
                                  {availableBairros.map((b) => (
                                    <option key={b.bairro} value={b.bairro}>
                                      {b.bairro} - R$ {b.taxa.toFixed(2).replace('.', ',')} {b.tempo_estimado && `(${b.tempo_estimado} min)`}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            ) : (
                              <input
                                type="text"
                                placeholder="Bairro"
                                aria-label="Bairro"
                                {...contactAttrs('bairro')}
                                value={customerData.bairro}
                                onChange={(e) => updateContact('bairro', e.target.value)}
                                className="w-full p-3.5 bg-[#1a1a1a] border border-[#2a2a2a] rounded-xl text-sm outline-none focus:ring-2 focus:ring-[#22c55e]/30 focus:border-[#22c55e] text-white placeholder:text-gray-600"
                              />
                            )}
                            
                            <input
                              type="text"
                              autoComplete="address-line1"
                              placeholder="Rua, avenida ou estrada"
                              aria-label="Rua, avenida ou estrada"
                              {...contactAttrs('endereco')}
                              value={customerData.logradouro}
                              onChange={(e) => updateContact('logradouro', e.target.value)}
                              onBlur={() => {
                                // Alguns teclados/autofills colam rua e número no mesmo campo.
                                if (customerData.numero || !customerData.logradouro.includes(',')) return;
                                const parts = splitCheckoutAddress(customerData.logradouro);
                                if (parts.numero) setCustomerData(prev => ({ ...prev, ...parts,
                                  complemento: parts.complemento || prev.complemento }));
                              }}
                              className="w-full p-3.5 bg-[#1a1a1a] border border-[#2a2a2a] rounded-xl text-sm outline-none focus:ring-2 focus:ring-[#22c55e]/30 focus:border-[#22c55e] text-white placeholder:text-gray-600"
                            />
                            <input
                              type="text"
                              placeholder="Número ou s/n"
                              aria-label="Número ou s/n"
                              {...contactAttrs('numero')}
                              value={customerData.numero}
                              onChange={(e) => updateContact('numero', e.target.value)}
                              className="w-full p-3.5 bg-[#1a1a1a] border border-[#2a2a2a] rounded-xl text-sm outline-none focus:ring-2 focus:ring-[#22c55e]/30 focus:border-[#22c55e] text-white placeholder:text-gray-600"
                            />
                            <input
                              type="text"
                              autoComplete="address-line2"
                              placeholder="Complemento (opcional)"
                              aria-label="Complemento (opcional)"
                              value={customerData.complemento}
                              onChange={(e) => updateContact('complemento', e.target.value)}
                              className="w-full p-3.5 bg-[#1a1a1a] border border-[#2a2a2a] rounded-xl text-sm outline-none focus:ring-2 focus:ring-[#22c55e]/30 focus:border-[#22c55e] text-white placeholder:text-gray-600"
                            />

                            {/* Botao para calcular entrega (raio automatico) */}
                            {deliveryConfig?.auto_radius && customerData.logradouro && customerData.bairro && deliveryFee === 0 && !deliveryLoading && (
                              <button
                                type="button"
                                onClick={() => calculateDelivery()}
                                className="w-full p-3 bg-blue-500/10 border border-blue-500/30 rounded-xl text-blue-400 text-sm font-bold flex items-center justify-center gap-2 hover:bg-blue-500/20 transition-colors"
                              >
                                <MapPin className="size-4" />
                                Calcular Taxa de Entrega
                              </button>
                            )}

                            {deliveryLoading && (
                              <div className="flex items-center justify-center gap-2 py-3 text-gray-500 bg-[#1a1a1a] border border-[#2a2a2a] rounded-xl">
                                <MorphingInfinity className="size-4" />
                                <span className="text-sm">Calculando entrega...</span>
                              </div>
                            )}

                            {/* Mostrar taxa de entrega calculada */}
                            {deliveryFee > 0 && !deliveryLoading && (
                              <div className="bg-[#22c55e]/10 border border-[#22c55e]/30 rounded-xl p-3 flex items-center justify-between">
                                <div className="flex items-center gap-2.5">
                                  <div className="size-9 bg-[#22c55e]/20 rounded-lg flex items-center justify-center">
                                    <MapPin className="size-4 text-[#22c55e]" />
                                  </div>
                                  <div>
                                    <p className="text-[10px] text-gray-400">Taxa de Entrega</p>
                                    <p className="text-sm font-bold text-white">{customerData.bairro}</p>
                                    {deliveryInfo?.distance && (
                                      <p className="text-[10px] text-gray-500">{deliveryInfo.distance} km</p>
                                    )}
                                  </div>
                                </div>
                                <div className="text-right">
                                  <p className="text-base font-black text-[#22c55e]">R$ {deliveryFee.toFixed(2).replace('.', ',')}</p>
                                  {deliveryInfo?.tempo_estimado && (
                                    <p className="text-[10px] text-gray-500">{deliveryInfo.tempo_estimado} min</p>
                                  )}
                                  {deliveryInfo?.duration && (
                                    <p className="text-[10px] text-gray-500">~{deliveryInfo.duration} min</p>
                                  )}
                                </div>
                              </div>
                            )}
                          </>
                        )}
                        {contactIssue && (
                          <p id={`${contactFormId}-erro`} role="alert" className="text-sm font-medium text-red-300">
                            {contactIssue.message}
                          </p>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {step === 'payment' && (
                  <div className="space-y-4">
                    {pixCheckout ? (
                      <div className="text-center space-y-4">
                        <p className="text-sm text-gray-300">
                          Pedido #{orderId}{savedOrderTotal != null ? ` · ${formatPrice(savedOrderTotal)}` : ''}
                        </p>
                        {showPixQr && pixQr ? (
                          <>
                            <p className="text-sm font-bold text-green-300">Pix aguardando pagamento</p>
                            {pixQr.base64 && (
                              <div className="bg-white p-3 rounded-2xl shadow-xl inline-block">
                                <Image src={`data:image/png;base64,${pixQr.base64}`} alt="QR Code Pix" width={180} height={180} />
                              </div>
                            )}
                            <button onClick={copyPixCode} className="w-full p-3.5 bg-[#1a1a1a] rounded-xl font-bold text-gray-300 text-sm flex items-center justify-center gap-2">
                              <Copy className="size-4" /> {mpCopied ? 'Código copiado' : 'Copiar Código Pix'}
                            </button>
                          </>
                        ) : (
                          <div role="status" className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-white">
                            {pixStatus?.state === 'expired' ? 'Este Pix venceu.'
                              : pixStatus?.state === 'cancelled' ? 'Este Pix foi cancelado.'
                              : pixStatus?.state === 'rejected' ? 'Este Pix não foi aprovado.'
                              : pixStatus?.state === 'order_cancelled' ? 'Este pedido foi encerrado. Volte ao cardápio e revise o carrinho. Não pague o Pix anterior.'
                              : pixStatus?.state === 'awaiting_expiry' ? 'O código venceu. Aguarde a confirmação do encerramento antes de gerar outro.'
                              : pixStatus?.state === 'not_started' ? 'Nenhum código aparece para este pedido. Você pode pedir o código de novo.'
                              : pixStatus?.state === 'waiting' ? 'Há um Pix pendente para este pedido.'
                              : 'Verificando o pagamento. Se você já pagou, não faça outro pagamento.'}
                            {pixStatus && canReplaceCheckoutPix(pixStatus) && (
                              <p className="mt-2 text-gray-300">Você pode gerar outro Pix sem criar um novo pedido.</p>
                            )}
                          </div>
                        )}
                        {pixStatus && (canReplaceCheckoutPix(pixStatus) || pixStatus.state === 'not_started' || pixStatus.retrySameAttempt || (pixStatus.state === 'waiting' && !showPixQr)) && (
                          <button disabled={loading} onClick={retryPix} className="w-full p-4 bg-[#22c55e] text-white font-black rounded-xl disabled:opacity-50">
                            {pixStatus.state === 'waiting' ? 'Recuperar código Pix' : pixStatus.retrySameAttempt ? 'Tentar o mesmo Pix' : 'Gerar novo Pix'}
                          </button>
                        )}
                        {pixStatus?.state === 'order_cancelled' && (
                          <button type="button" onClick={returnToMenu} className="w-full p-4 bg-white text-black font-bold rounded-xl">
                            Voltar ao cardápio
                          </button>
                        )}
                        {(!pixStatus || pollPix) && (
                          <button disabled={loading} onClick={() => refreshPix(true)} className="w-full p-4 bg-[#22c55e] text-white font-black rounded-xl disabled:opacity-50">
                            {showPixQr ? 'JA PAGUEI' : 'Verificar pagamento'}
                          </button>
                        )}
                      </div>
                    ) : showCardForm && orderId && checkoutAttempt.current ? (
                      <PaymentForm
                        pedidoId={orderId}
                        checkoutKey={checkoutAttempt.current}
                        total={savedOrderTotal ?? totalFinal}
                        empresaId={empresaId}
                        onSuccess={() => {
                          setCardPaymentPending(false);
                          setShowCardForm(false);
                          setStep('success');
                          clearCart();
                        }}
                        onExpired={message => { returnToMenu(); toast.error(message); }}
                        onPendingChange={setCardPaymentPending}
                      />
                    ) : (
                      <div className="space-y-3">
                        {activeQuote ? (
                          <div role="status" className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-white">
                            <p className="mb-1 font-bold">Confira o valor atualizado</p>
                            <p className="mb-3 text-gray-300">
                              {activeQuote.quote.taxaEntregaFallback && deliverySelected
                                ? 'Não conseguimos calcular a rota agora. Este é o frete fixo da loja.'
                                : 'Os valores do pedido foram atualizados. Confira antes de confirmar.'}
                            </p>
                            <dl className="space-y-1">
                              <div className="flex justify-between gap-2"><dt>Itens</dt><dd>{formatPrice(shownSubtotal)}</dd></div>
                              {shownDiscount > 0 && <div className="flex justify-between gap-2"><dt>Desconto</dt><dd>-{formatPrice(shownDiscount)}</dd></div>}
                              {deliverySelected && <div className="flex justify-between gap-2"><dt>Frete</dt><dd>{formatPrice(effectiveDeliveryFee)}</dd></div>}
                              {activeQuote.previousTotal !== totalFinal && <div className="flex justify-between gap-2"><dt>Valor anterior</dt><dd>{formatPrice(activeQuote.previousTotal)}</dd></div>}
                              <div className="flex justify-between gap-2 font-bold"><dt>Total atualizado</dt><dd>{formatPrice(totalFinal)}</dd></div>
                            </dl>
                          </div>
                        ) : deliverySelected && (
                          <p className="text-sm text-gray-300">
                            Frete: {effectiveDeliveryFee > 0 ? formatPrice(effectiveDeliveryFee) : 'a confirmar'}
                          </p>
                        )}
                        {!activeQuote && cupom && (
                          <p className="text-sm text-green-300">Cupom {cupom.codigo}: −{formatPrice(desconto)}</p>
                        )}
                        {!activeQuote && loadingCupom && <p role="status" className="text-sm text-gray-300">Conferindo cupom…</p>}
                        {couponReviewRequired && (
                          <div role="alert" className="text-sm text-red-300">
                            {couponFeedback}
                            <button type="button" onClick={() => setStep('cart')} className="ml-2 underline">Revisar cupom</button>
                          </div>
                        )}
                        {!pagamentoIntegrado && (
                          <div className="rounded-xl bg-[#1a1a1a] border border-[#2a2a2a] p-3 flex items-start gap-2">
                            <AlertCircle className="size-4 text-[#22c55e] mt-0.5 shrink-0" />
                            <p className="text-xs text-gray-400 leading-relaxed">
                              Escolha a forma de pagamento. O pagamento será combinado diretamente com a loja na{' '}
                              {isDelivery ? 'entrega' : 'retirada'}.
                            </p>
                          </div>
                        )}
                        {pagamentoIntegrado && paymentMethods.length === 0 && (
                          <p role="status" className="text-sm text-gray-300">
                            A loja está sem formas de pagamento disponíveis no cardápio. Fale com a loja para fazer o pedido.
                          </p>
                        )}
                        {pagamentoIntegrado && paymentMethods.length > 0 && !selectedPaymentAvailable && (
                          <p role="status" className="text-sm text-gray-300">Escolha uma forma de pagamento disponível.</p>
                        )}
                        {paymentMethods.map((method) => (
                          <button
                            key={method}
                            disabled={loading || (pixRecovery === 'missing' && pagamentoIntegrado && method !== 'pix')}
                            onClick={() => setPaymentData({ ...paymentData, forma: method as any })}
                            className={cn("w-full p-5 rounded-2xl border-2 transition-all flex items-center gap-4", paymentData.forma === method ? "border-[#22c55e] bg-[#22c55e]/10" : "border-[#2a2a2a] bg-[#1a1a1a]")}
                          >
                            <div className={cn("size-12 rounded-xl flex items-center justify-center", paymentData.forma === method ? "bg-[#22c55e] text-white" : "bg-[#2a2a2a] text-gray-500")}>
                              {method === 'pix' && <QrCode />}
                              {method === 'cartao' && <CreditCard />}
                              {method === 'dinheiro' && <Banknote />}
                            </div>
                            <div className="text-left">
                              <p className="font-bold text-white uppercase text-xs tracking-wider">{method}</p>
                              <p className="text-[10px] text-gray-500">{pagamentoIntegrado && method !== 'dinheiro' ? 'Pague online' : `Pague na ${isDelivery ? 'entrega' : 'retirada'}`}</p>
                            </div>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {step === 'success' && (
                  <div className="py-10 text-center space-y-6">
                    <div className="size-24 bg-[#22c55e]/20 rounded-full flex items-center justify-center mx-auto">
                      <Check className="size-12 text-[#22c55e]" />
                    </div>
                    <div>
                      <h2 className="text-2xl font-black text-white">Pedido Recebido!</h2>
                      <p className="text-gray-500 mt-2">
                        {savedScheduleLabel
                          ? `Seu pedido foi agendado para ${savedScheduleLabel}.`
                          : 'Estamos preparando tudo com muito carinho.'}
                      </p>
                    </div>
                    <button onClick={returnToMenu} className="w-full p-5 bg-white text-black font-black rounded-2xl hover:bg-gray-100 transition-colors">VOLTAR AO CARDÁPIO</button>
                  </div>
                )}
              </div>

  {/* Footer Button */}
  {step !== 'success' && !pixCheckout && !showCardForm && (
    <div className="px-5 py-4 sm:p-5 border-t border-[#1a1a1a] bg-[#0a0a0a] pb-8 sm:pb-5">
      <button
        onClick={() => {
          if (step === 'cart') setStep('customer');
          else if (step === 'customer') {
            if (!contact.ok) reportContactIssue(contact);
            else {
              setContactIssue(null);
              setStep('payment');
            }
          } else void finishOrder();
        }}
        disabled={(step === 'payment' && !orderId && !selectedPaymentAvailable) || loading || loadingCupom || (step !== 'customer' && couponReviewRequired) || deliveryLoading || closingBlocksCheckout || pixRecovery === 'checking' || pixRecovery === 'unavailable' || items.length === 0}
        className="w-full p-4 bg-[#22c55e] hover:bg-[#1ea34d] disabled:bg-[#1a1a1a] disabled:text-gray-600 text-white font-black rounded-xl shadow-lg shadow-green-900/30 transition-all flex items-center justify-center gap-2"
      >
        {loading ? <MorphingInfinity className="size-5" /> : (
          <>
            {closingBlocksCheckout ? 'PEDIDOS INDISPONÍVEIS' : (
              <>
                {step === 'cart' && 'CONTINUAR'}
                {step === 'customer' && 'IR PARA PAGAMENTO'}
                {step === 'payment' && `${activeQuote && !orderId ? 'CONFIRMAR NOVO TOTAL' : scheduledFor && !orderId ? 'CONFIRMAR AGENDAMENTO' : 'CONFIRMAR'} ${formatPrice(savedOrderTotal ?? totalFinal)}`}
              </>
            )}
          </>
        )}
      </button>
                </div>
              )}
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </>
  );
}
