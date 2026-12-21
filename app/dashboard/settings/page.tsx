'use client';


import { MorphingInfinity } from '@/components/ui/morphing-infinity';
import React from 'react';
import { Settings as SettingsIcon, Store, Clock, MapPin, Bell, Shield, Save, ChevronRight, Plus, Trash2, Package, ShoppingBag, Info, AlertCircle, Bot, Ticket, Award, Truck, Sparkles, Upload, QrCode, Wifi, WifiOff, RefreshCw, CheckCircle2, Smartphone, Zap } from 'lucide-react';
import { cn } from '@/lib/utils';
import { motion, AnimatePresence } from 'motion/react';
import Image from 'next/image';
import { CurrencyInput } from '@/components/ui/currency-input';
import { TimeInput } from '@/components/ui/time-input';

import { getMe } from '@/app/actions/auth';
import { getCompanyDetails, updateCompany } from '@/app/actions/company';
import { getLowStockWhatsApp, setLowStockWhatsApp } from '@/app/actions/low-stock-settings';
import { getDeliveryRates, upsertDeliveryRate, deleteDeliveryRate, saveDeliveryRatesBatch } from '@/app/actions/delivery';
import { changePassword } from '@/app/actions/security';
import { getHorariosFuncionamento, saveHorariosFuncionamento, HorarioItem } from '@/app/actions/horarios';
import { uploadImageAction } from '@/app/actions/products';
import { toast } from 'sonner';
import CouponsManagement from '@/components/management/coupons-management';
import LoyaltyManagement from '@/components/management/loyalty-management';
import DriversManagement from '@/components/management/drivers-management';
import DeliveryHistory from '@/components/delivery/delivery-history';
import MercadoPagoConnection from '@/components/management/mercadopago-connection';
import { CreditCard as PaymentIcon, Banknote } from 'lucide-react';
import { getBotConfig, saveBotConfig, getCardapioLink, testBotGreeting, BotConfig } from '@/app/actions/bot';
import { createEvolutionInstance, getEvolutionQRCode, getInstanceStatus, configureInstanceWebhook } from '@/app/actions/evolution';
import { PushNotificationsCard } from '@/components/push-notifications-card';
import { usePlanAccess } from '@/components/dashboard-layout';

const sections = [
  { id: 'general', name: 'Geral', icon: Store },
  { id: 'hours', name: 'Horários', icon: Clock },
  { id: 'payments', name: 'Pagamentos', icon: PaymentIcon },
  { id: 'delivery', name: 'Entrega', icon: MapPin },
  { id: 'drivers', name: 'Entregadores', icon: Truck, feature: 'drivers' as const },
  { id: 'deliveryHistory', name: 'Histórico', icon: Package },
  { id: 'generalRules', name: 'Regras Gerais', icon: Package },
  { id: 'coupons', name: 'Cupons', icon: Ticket, feature: 'coupons' as const },
  { id: 'loyalty', name: 'Fidelidade', icon: Award, feature: 'loyalty' as const },
  { id: 'notifications', name: 'Notificações', icon: Bell },
  { id: 'security', name: 'Segurança', icon: Shield },
  { id: 'bot', name: 'Bot', icon: Bot, feature: 'whatsappGreeting' as const },
];

const DIAS_SEMANA = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];

export default function SettingsPage() {
  const planAccess = usePlanAccess();
  const visibleSections = sections.filter((section) => section.feature === undefined || planAccess.features[section.feature]);
  const searchParams = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
  const initialSection = searchParams?.get('section') || 'general';
  const [activeSection, setActiveSection] = React.useState(initialSection);

  React.useEffect(() => {
    if (!visibleSections.some((section) => section.id === activeSection)) {
      setActiveSection('general');
    }
  }, [activeSection, visibleSections]);
  const [autoRadius, setAutoRadius] = React.useState(false);
  const [raioMaximoKm, setRaioMaximoKm] = React.useState<number>(10);
  const [valorPorKm, setValorPorKm] = React.useState<number>(0);
  const [taxaEntregaFixa, setTaxaEntregaFixa] = React.useState<number>(0);
  const [deliveryEnabled, setDeliveryEnabled] = React.useState(true);
  const [savingDeliveryEnabled, setSavingDeliveryEnabled] = React.useState(false);
  const [cashEnabled, setCashEnabled] = React.useState(true);
  const [savingCashEnabled, setSavingCashEnabled] = React.useState(false);
  const [packagingFeeEnabled, setPackagingFeeEnabled] = React.useState(false);
  const [neighborhoods, setNeighborhoods] = React.useState<any[]>([]);
  const [horarios, setHorarios] = React.useState<HorarioItem[]>([]);
  const [company, setCompany] = React.useState<any>(null);
  const [loading, setLoading] = React.useState(true);
  const [valorEmbalagem, setValorEmbalagem] = React.useState<number>(0);
  const [inventoryControlEnabled, setInventoryControlEnabled] = React.useState(false);
  const [savingStockAlert, setSavingStockAlert] = React.useState(false);
  const [stockAlertPhone, setStockAlertPhone] = React.useState<string | null>(null);
  const [paymentIntegrationEnabled, setPaymentIntegrationEnabled] = React.useState(true);
  const [notifyOrderWhatsappEnabled, setNotifyOrderWhatsappEnabled] = React.useState(false);
  const [savingOrderNotify, setSavingOrderNotify] = React.useState(false);
  const [savingPaymentIntegration, setSavingPaymentIntegration] = React.useState(false);
  const [mesaPedidoDireto, setMesaPedidoDireto] = React.useState(false);
  const [savingMesaDireto, setSavingMesaDireto] = React.useState(false);
  const [newPassword, setNewPassword] = React.useState('');
  const [confirmPassword, setConfirmPassword] = React.useState('');
  const [logoUrl, setLogoUrl] = React.useState<string | null>(null);
  const [bannerUrl, setBannerUrl] = React.useState<string | null>(null);
  const [uploadingLogo, setUploadingLogo] = React.useState(false);
  const [uploadingBanner, setUploadingBanner] = React.useState(false);
  const [isGeocoding, setIsGeocoding] = React.useState(false);
  const [isTestingWhatsApp, setIsTestingWhatsApp] = React.useState(false);
  const [isChangingPassword, setIsChangingPassword] = React.useState(false);
  
  // Estados do Bot de Saudacao
  const [botConfig, setBotConfig] = React.useState<BotConfig | null>(null);
  const [cardapioLink, setCardapioLink] = React.useState<string>('');
  const [savingBot, setSavingBot] = React.useState(false);
  const [savingBotToggle, setSavingBotToggle] = React.useState(false);
  const [botTestPhone, setBotTestPhone] = React.useState('');
  const [isTestingBotGreeting, setIsTestingBotGreeting] = React.useState(false);
  
  // Estados da Conexao WhatsApp
  const [whatsappStatus, setWhatsappStatus] = React.useState<'checking' | 'connected' | 'disconnected' | 'connecting'>('checking');
  const [whatsappWebhookStatus, setWhatsappWebhookStatus] = React.useState<'unknown' | 'checking' | 'ready' | 'error'>('unknown');
  const [qrCode, setQrCode] = React.useState<string | null>(null);
  const [instanceName, setInstanceName] = React.useState<string>('');
  const [loadingQr, setLoadingQr] = React.useState(false);

  React.useEffect(() => {
    async function loadData() {
      try {
        const [compData, rates, hoursRes, botConfigData, linkCardapio, stockAlertConfig] = await Promise.all([
          getCompanyDetails(),
          getDeliveryRates(),
          getHorariosFuncionamento(),
          getBotConfig(),
          getCardapioLink(),
          getLowStockWhatsApp(),
        ]);
        setCompany(compData);
        setStockAlertPhone(stockAlertConfig?.phone ?? null);
        // Normaliza os dados dos bairros para garantir que os campos sejam strings validas
        // A coluna no banco e 'taxa', mas o frontend usa 'valor_taxa'
        const normalizedRates = (rates || []).map((r: any) => ({
          ...r,
          bairro: String(r.bairro || ''),
          // Number() garante valor numerico limpo (a coluna NUMERIC vem como string "5.00")
          valor_taxa: Number(r.taxa ?? r.valor_taxa ?? 0) || 0,
          tempo_estimado: String(r.tempo_estimado || '')
        }));
        setNeighborhoods(normalizedRates);
        if (hoursRes && 'horarios' in hoursRes) {
          setHorarios(hoursRes.horarios as HorarioItem[]);
        }
        setBotConfig(botConfigData);
        setCardapioLink(linkCardapio);

        if (compData) {
          setPackagingFeeEnabled(!!compData.cobra_embalagem);
          setValorEmbalagem(Number(compData.valor_embalagem || 0));
          setAutoRadius(!!compData.raio_entrega_automatico);
          setRaioMaximoKm(Number(compData.raio_maximo_km ?? 10));
          setValorPorKm(Number(compData.valor_por_km || 0));
          setTaxaEntregaFixa(Number(compData.taxa_entrega_fixa || 0));
          setDeliveryEnabled(compData.aceita_delivery !== false);
          setCashEnabled(compData.aceita_dinheiro !== false);
          setInventoryControlEnabled(!!compData.controle_estoque);
          setPaymentIntegrationEnabled(compData.pagamento_integrado !== false);
          setNotifyOrderWhatsappEnabled(!!compData.notificar_pedido_whatsapp);
          setMesaPedidoDireto(!!compData.mesa_pedido_direto);
          setLogoUrl((compData.logo && typeof compData.logo === 'string') ? compData.logo : null);
          setBannerUrl((compData.banner && typeof compData.banner === 'string') ? compData.banner : null);
        }
      } catch (err) {
        console.error('Erro ao carregar configurações:', err);
      } finally {
        setLoading(false);
      }
    }
    loadData();
  }, []);

  // Funcao para verificar status da conexao WhatsApp
  const checkWhatsAppConnection = React.useCallback(async () => {
    if (!company?.id) return;
    
    const instName = company.instancia_evolution || `zapflow_${company.id}`;
    setInstanceName(instName);
    setWhatsappStatus('checking');
    setWhatsappWebhookStatus('unknown');
    
    try {
      const statusResult = await getInstanceStatus(instName);
      
      if (statusResult.error) {
        setWhatsappStatus('disconnected');
        setWhatsappWebhookStatus('unknown');
        return;
      }
      
      if (statusResult.state === 'open' || statusResult.state === 'connected') {
        // O estado da sessão e do webhook são verificados separadamente:
        // WhatsApp conectado não garante que mensagens recebidas cheguem ao bot.
        setWhatsappWebhookStatus('checking');
        const webhookResult = await configureInstanceWebhook(instName);
        if (webhookResult.error) {
          console.error('[WhatsApp] Instância conectada, mas o webhook não foi configurado:', instName, webhookResult.error);
          setWhatsappWebhookStatus('error');
          toast.error('WhatsApp conectado, mas o webhook de mensagens não pôde ser verificado.');
        } else {
          console.log('[WhatsApp] Webhook MESSAGES_UPSERT configurado para', instName);
          setWhatsappWebhookStatus('ready');
        }

        setWhatsappStatus('connected');
        setQrCode(null);
      } else {
        setWhatsappStatus('disconnected');
        setWhatsappWebhookStatus('unknown');
      }
    } catch (error) {
      setWhatsappStatus('disconnected');
      setWhatsappWebhookStatus('unknown');
    }
  }, [company]);

  const handleRepairWhatsAppWebhook = async () => {
    if (!instanceName) {
      toast.error('Instância WhatsApp não identificada.');
      return;
    }

    setWhatsappWebhookStatus('checking');
    try {
      const result = await configureInstanceWebhook(instanceName);
      if (result.error) {
        setWhatsappWebhookStatus('error');
        toast.error('Não foi possível configurar o recebimento de mensagens. Tente novamente.');
        return;
      }

      setWhatsappWebhookStatus('ready');
      toast.success('Recebimento de mensagens configurado e verificado.');
    } catch {
      setWhatsappWebhookStatus('error');
      toast.error('Falha ao verificar o webhook. Tente novamente.');
    }
  };

  // Funcao para gerar/reconectar WhatsApp
  const handleConnectWhatsApp = async () => {
    if (!company?.id) {
      toast.error('Erro: empresa nao identificada');
      return;
    }
    
    setLoadingQr(true);
    setWhatsappStatus('connecting');
    setWhatsappWebhookStatus('checking');
    setQrCode(null);
    
    try {
      // 1. Criar instancia (ou verificar se ja existe)
      const instName = company.instancia_evolution || `zapflow_${company.id}`;
      setInstanceName(instName);
      
      const createResult = await createEvolutionInstance(company.id);
      
      if (createResult.error) {
        toast.error(`Erro ao criar instancia: ${createResult.error}`);
        setWhatsappStatus('disconnected');
        setLoadingQr(false);
        return;
      }
      
      // 1.1. Configurar o webhook da instancia (MESSAGES_UPSERT/CONNECTION_UPDATE).
      // Sem isso, a Evolution nao chama nosso endpoint quando o cliente manda
      // mensagem, e o bot de saudacao nunca dispara — mesmo com o WhatsApp
      // conectado. Antes so o fluxo de signup configurava o webhook; ao conectar
      // pelo painel, ficava faltando. Nao bloqueia o QR se falhar.
      const webhookResult = await configureInstanceWebhook(instName);
      if (webhookResult.error) {
        console.error('[v0] Falha ao configurar webhook da instancia:', webhookResult.error);
        setWhatsappWebhookStatus('error');
        toast.error('O WhatsApp pode conectar, mas o recebimento de mensagens não está pronto. Corrija o webhook depois de conectar.');
      } else {
        setWhatsappWebhookStatus('ready');
      }
      
      // Persiste a instancia no banco (mesmo se ja estiver conectada), para que o
      // webhook consiga mapear a empresa pelo match exato de instancia_evolution.
      if (!company.instancia_evolution) {
        try {
          await updateCompany({ instancia_evolution: instName });
          setCompany((prev: any) => ({ ...prev, instancia_evolution: instName }));
        } catch (e) {
          console.error('[v0] Falha ao salvar instancia_evolution:', e);
        }
      }
      
      // 2. Buscar QR Code
      const qrResult = await getEvolutionQRCode(instName);
      
      if (qrResult.error) {
        toast.error(`Erro ao gerar QR Code: ${qrResult.error}`);
        setWhatsappStatus('disconnected');
        setLoadingQr(false);
        return;
      }
      
      if (qrResult.qrcode) {
        setQrCode(qrResult.qrcode);
        toast.success('QR Code gerado! Escaneie com seu WhatsApp.');
      } else {
        // Se nao retornou QR, pode ser que ja esteja conectado
        const statusCheck = await getInstanceStatus(instName);
        if (statusCheck.state === 'open' || statusCheck.state === 'connected') {
          setWhatsappStatus('connected');
          toast.success('WhatsApp ja esta conectado!');
        } else {
          toast.warning('Nao foi possivel gerar o QR Code. Tente novamente.');
          setWhatsappStatus('disconnected');
        }
      }
    } catch (error: any) {
      toast.error(`Erro: ${error.message || 'Falha ao conectar'}`);
      setWhatsappStatus('disconnected');
    } finally {
      setLoadingQr(false);
    }
  };

  // Verificar conexao quando company carregar
  React.useEffect(() => {
    if (company?.id) {
      queueMicrotask(checkWhatsAppConnection);
    }
  }, [company?.id, checkWhatsAppConnection]);

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      setUploadingLogo(true);
      
      const { processImage, isValidImageFile, formatFileSize } = await import('@/lib/image-utils');
      
      if (!isValidImageFile(file)) {
        toast.error('Arquivo inválido. Use PNG, JPG, WebP ou GIF com até 10MB.');
        setUploadingLogo(false);
        return;
      }
      
      const processedFile = await processImage(file, {
        maxWidth: 512,
        maxHeight: 512,
        quality: 0.85,
        format: 'jpeg'
      });
      
      const formData = new FormData();
      formData.append('image', processedFile);
      const url = await uploadImageAction(formData);
      
      if (url) {
        setLogoUrl(url);
        toast.success(`Logo carregada com sucesso! (${formatFileSize(processedFile.size)})`);
      }
    } catch (error: any) {
      console.error('Erro ao processar logo:', error);
      toast.error(error.message || 'Erro ao carregar logo. Tente novamente.');
    } finally {
      setUploadingLogo(false);
    }
  };

  const handleBannerUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      setUploadingBanner(true);
      
      const { processImage, isValidImageFile, formatFileSize } = await import('@/lib/image-utils');
      
      if (!isValidImageFile(file)) {
        toast.error('Arquivo inválido. Use PNG, JPG, WebP ou GIF com até 10MB.');
        setUploadingBanner(false);
        return;
      }
      
      const processedFile = await processImage(file, {
        maxWidth: 1200,
        maxHeight: 600,
        quality: 0.8,
        format: 'jpeg'
      });
      
      const formData = new FormData();
      formData.append('image', processedFile);
      const url = await uploadImageAction(formData);
      
      if (url) {
        setBannerUrl(url);
        toast.success(`Banner carregado com sucesso! (${formatFileSize(processedFile.size)})`);
      }
    } catch (error: any) {
      console.error('Erro ao processar banner:', error);
      toast.error(error.message || 'Erro ao carregar banner. Tente novamente.');
    } finally {
      setUploadingBanner(false);
    }
  };

  const handleSave = async () => {
    try {
      if (activeSection === 'general') {
        const form = document.getElementById('company-form') as HTMLFormElement;
        if (form) {
          const formData = new FormData(form);
          await updateCompany({
            nome_fantasia: (formData.get('nome_fantasia') as string),
            email: (formData.get('email') as string),
            chave_pix: (formData.get('chave_pix') as string),
            nome_recebedor_pix: (formData.get('nome_recebedor_pix') as string),
            nome_admin: (formData.get('nome_admin') as string),
            telefone_loja: (formData.get('telefone_loja') as string),
            cnpj: (formData.get('cnpj') as string),
            endereco: (formData.get('endereco') as string),
            cidade: (formData.get('cidade') as string),
            estado: (formData.get('estado') as string),
	            instancia_evolution: (formData.get('instancia_evolution') as string),
	            nincho: (formData.get('nincho') as string),
	            logo: logoUrl,
	            banner: bannerUrl
	          });
        }
      }

      if (activeSection === 'delivery') {
        const form = document.getElementById('delivery-form') as HTMLFormElement;
        const deliveryData = form ? Object.fromEntries(new FormData(form)) : {};
        const latitudeText = String(deliveryData.lat_loja ?? '').trim();
        const longitudeText = String(deliveryData.lng_loja ?? '').trim();
        const latitude = Number(latitudeText);
        const longitude = Number(longitudeText);

        if (autoRadius && (
          !latitudeText ||
          !longitudeText ||
          !Number.isFinite(latitude) ||
          !Number.isFinite(longitude) ||
          latitude < -90 ||
          latitude > 90 ||
          longitude < -180 ||
          longitude > 180
        )) {
          throw new Error('Para salvar o cálculo automático, informe coordenadas válidas da loja. A busca automática exige faturamento e Geocoding API habilitados no Google Cloud.');
        }

        if (autoRadius && (!Number.isFinite(raioMaximoKm) || raioMaximoKm < 0 || raioMaximoKm > 500)) {
          throw new Error('Informe um raio máximo entre 0 e 500 km.');
        }

        // Salva primeiro as coordenadas e as configurações do cálculo. Isso
        // mantém a localização salva mesmo que a tabela de taxas por bairro
        // esteja indisponível ou a conta do banco não permita gravar nela.
        const locationUpdate: Record<string, unknown> = {
          raio_entrega_automatico: autoRadius,
          raio_maximo_km: raioMaximoKm,
          valor_por_km: valorPorKm,
          taxa_entrega_fixa: taxaEntregaFixa,
        };
        if (latitudeText) locationUpdate.lat_loja = latitude;
        if (longitudeText) locationUpdate.lng_loja = longitude;

        await updateCompany(locationUpdate);
        setCompany((current: any) => current ? { ...current, ...locationUpdate } : current);

        // Filtra bairros validos antes de enviar
        const bairrosValidos = neighborhoods.filter(n => n.bairro && String(n.bairro).trim() !== '');
        
        if (bairrosValidos.length === 0 && neighborhoods.length > 0) {
           throw new Error('Nenhum bairro foi salvo. Verifique se os nomes dos bairros estão preenchidos.');
        }
        
        const res = await saveDeliveryRatesBatch(bairrosValidos);
        if (!res || !res.success) {
           // A localização já foi salva acima; informe separadamente a falha das taxas.
           throw new Error('Localização salva, mas as taxas por bairro falharam: ' + (res?.error || 'verifique a tabela de taxas.'));
        }

        // Recarrega os bairros direto do banco para sincronizar o estado:
        // troca os ids "temp-" pelos ids reais e garante que a tela reflita
        // exatamente o que foi persistido (evita salvar duplicado no proximo save).
        const freshRates = await getDeliveryRates();
        const normalizedRates = (freshRates || []).map((r: any) => ({
          ...r,
          bairro: String(r.bairro || ''),
          valor_taxa: Number(r.taxa ?? r.valor_taxa ?? 0) || 0,
          tempo_estimado: String(r.tempo_estimado || ''),
        }));
        setNeighborhoods(normalizedRates);
      }

      if (activeSection === 'hours') {
        await saveHorariosFuncionamento(horarios, company?.nome_fantasia || 'Minha Loja');
      }

      if (activeSection === 'generalRules') {
        const saved = await updateCompany({
          cobra_embalagem: packagingFeeEnabled,
          valor_embalagem: valorEmbalagem,
          controle_estoque: inventoryControlEnabled
        });
        if (saved) setCompany((prev: any) => ({ ...prev, controle_estoque: saved.controle_estoque }));
        toast.success('Regras gerais atualizadas com sucesso!');
        return;
      }

      toast.success('Configurações salvas com sucesso!');
    } catch (err: any) {
      console.error('Erro ao salvar:', err);
      toast.error(err.message || 'Ocorreu um erro ao salvar.');
    }
  };

  const handleToggleCash = async (enabled: boolean) => {
    if (savingCashEnabled || !company) return;
    setSavingCashEnabled(true);

    try {
      const saved = await updateCompany({ aceita_dinheiro: enabled });
      if (saved?.success === false) {
        toast.error(saved.error);
        return;
      }
      if (saved?.aceita_dinheiro !== enabled) throw new Error('Não foi possível confirmar a alteração.');
      setCashEnabled(enabled);
      setCompany((prev: any) => (prev ? { ...prev, aceita_dinheiro: enabled } : prev));
      toast.success(
        enabled
          ? 'Pagamento em dinheiro ativado no cardápio.'
          : 'Pagamento em dinheiro desativado no cardápio.'
      );
    } catch (err: any) {
      console.error('Erro ao atualizar pagamento em dinheiro:', err);
      toast.error(err.message || 'Não foi possível atualizar o pagamento em dinheiro.');
    } finally {
      setSavingCashEnabled(false);
    }
  };

  const handleToggleDelivery = async (enabled: boolean) => {
    const previous = deliveryEnabled;
    setDeliveryEnabled(enabled);
    setSavingDeliveryEnabled(true);

    try {
      await updateCompany({ aceita_delivery: enabled });
      setCompany((prev: any) => (prev ? { ...prev, aceita_delivery: enabled } : prev));
      toast.success(
        enabled
          ? 'Delivery ativado no cardápio digital.'
          : 'Delivery desativado. O cardápio permitirá somente retirada.'
      );
    } catch (err: any) {
      console.error('Erro ao atualizar disponibilidade do Delivery:', err);
      setDeliveryEnabled(previous);
      toast.error(err.message || 'Não foi possível atualizar a configuração de Delivery.');
    } finally {
      setSavingDeliveryEnabled(false);
    }
  };

  // Salva o toggle de pagamento integrado imediatamente ao alternar
  const handleTogglePaymentIntegration = async (enabled: boolean) => {
    if (savingPaymentIntegration || !company) return;
    setSavingPaymentIntegration(true);
    try {
      const saved = await updateCompany({ pagamento_integrado: enabled });
      if (saved?.success === false) {
        toast.error(saved.error);
        return;
      }
      if (saved?.pagamento_integrado !== enabled) throw new Error('Não foi possível confirmar a alteração.');
      setPaymentIntegrationEnabled(enabled);
      setCompany((prev: any) => (prev ? { ...prev, pagamento_integrado: enabled } : prev));
      toast.success(
        enabled
          ? 'Pagamento integrado ativado. Confira abaixo quais formas aparecem no cardápio.'
          : 'Pagamento integrado desativado. Os pedidos irão direto para o painel.'
      );
    } catch (err: any) {
      console.error('Erro ao atualizar pagamento integrado:', err);
      toast.error(err.message || 'Não foi possível atualizar a configuração.');
    } finally {
      setSavingPaymentIntegration(false);
    }
  };

  const handleStockAlert = async (enabled: boolean) => {
    if (savingStockAlert) return;
    setSavingStockAlert(true);
    try {
      const saved = await setLowStockWhatsApp(enabled, stockAlertPhone ?? undefined);
      setCompany((prev: any) => ({ ...prev, notificar_insumo_whatsapp: saved.enabled }));
      toast.success(enabled ? 'Avisos de estoque baixo ativados.' : 'Avisos de estoque baixo desativados.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Não foi possível salvar este aviso.');
    } finally {
      setSavingStockAlert(false);
    }
  };

  // Salva o toggle de "receber pedidos no meu WhatsApp" imediatamente ao alternar
  const handleToggleOrderNotify = async (enabled: boolean) => {
    const previous = notifyOrderWhatsappEnabled;
    setNotifyOrderWhatsappEnabled(enabled);
    setSavingOrderNotify(true);
    try {
      await updateCompany({ notificar_pedido_whatsapp: enabled });
      setCompany((prev: any) => (prev ? { ...prev, notificar_pedido_whatsapp: enabled } : prev));
      toast.success(
        enabled
          ? 'Pronto! Você receberá os novos pedidos do cardápio no WhatsApp da loja.'
          : 'Notificação de pedidos no WhatsApp desativada.'
      );
    } catch (err: any) {
      console.error('Erro ao atualizar notificação de pedidos:', err);
      setNotifyOrderWhatsappEnabled(previous);
      toast.error(err.message || 'Não foi possível atualizar a configuração.');
    } finally {
      setSavingOrderNotify(false);
    }
  };

  // Salva o toggle de "modo direto" das mesas imediatamente ao alternar
  const handleToggleMesaDireto = async (enabled: boolean) => {
    const previous = mesaPedidoDireto;
    setMesaPedidoDireto(enabled);
    setSavingMesaDireto(true);
    try {
      await updateCompany({ mesa_pedido_direto: enabled });
      setCompany((prev: any) => (prev ? { ...prev, mesa_pedido_direto: enabled } : prev));
      toast.success(
        enabled
          ? 'Modo direto ativado. Os pedidos de mesa vão direto para "pronto", sem passar pelo preparo.'
          : 'Modo direto desativado. Os pedidos de mesa voltam a passar pelo painel de preparo.'
      );
    } catch (err: any) {
      console.error('Erro ao atualizar modo direto das mesas:', err);
      setMesaPedidoDireto(previous);
      toast.error(err.message || 'Não foi possível atualizar a configuração.');
    } finally {
      setSavingMesaDireto(false);
    }
  };

  const addNeighborhood = () => {
    setNeighborhoods([...neighborhoods, { id: `temp-${Date.now()}`, bairro: '', valor_taxa: 0, tempo_estimado: '' }]);
  };

  const removeNeighborhood = async (id: number | string | null) => {
    if (id && typeof id === 'number') {
      await deleteDeliveryRate(id);
    }
    setNeighborhoods(neighborhoods.filter(n => n.id !== id));
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <MorphingInfinity className="size-8 text-primary" />
      </div>
    );
  }

  return (
    <>
      <div className="space-y-8">
          <header className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
            <div>
              <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Configurações</h1>
              <p className="text-slate-500 dark:text-slate-400 text-sm mt-1">Gerencie as preferências da sua unidade e regras de negócio.</p>
            </div>
            <button
              onClick={handleSave}
              className="w-full sm:w-auto bg-primary hover:bg-primary/90 text-white px-6 py-2.5 rounded-xl text-sm font-bold flex items-center justify-center gap-2 shadow-lg shadow-primary/20 transition-all"
            >
              <Save className="size-4" />
              Salvar Alterações
            </button>
          </header>

          <div className="flex flex-col lg:flex-row gap-8">
            <aside className="w-full lg:w-64 shrink-0">
              <nav className="flex lg:flex-col gap-1 overflow-x-auto pb-2 lg:pb-0 no-scrollbar">
                {visibleSections.map((section) => (
                  <button
                    key={section.id}
                    onClick={() => setActiveSection(section.id)}
                    className={cn(
                      "flex items-center justify-between px-4 py-3 rounded-xl transition-all whitespace-nowrap lg:w-full",
                      activeSection === section.id
                        ? "bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 shadow-sm text-primary font-bold"
                        : "text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-zinc-800"
                    )}
                  >
                    <div className="flex items-center gap-3">
                      <section.icon className="size-5 shrink-0" />
                      <span className="text-sm">{section.name}</span>
                    </div>
                    {activeSection === section.id && <ChevronRight className="size-4 hidden lg:block" />}
                  </button>
                ))}
              </nav>
            </aside>

            <div className="flex-1 bg-white dark:bg-zinc-900 rounded-2xl border border-slate-200 dark:border-zinc-800/60 shadow-sm p-4 sm:p-8 space-y-8 min-w-0">
              {activeSection === 'general' && (
                <div className="space-y-6">
                  <div className="flex flex-col sm:flex-row items-center gap-6 pb-6 border-b border-slate-100 dark:border-zinc-800/60">
                    <div className="relative group">
                      <div className="size-24 rounded-2xl bg-slate-100 dark:bg-zinc-800 border-2 border-dashed border-slate-300 dark:border-zinc-700 flex items-center justify-center overflow-hidden relative">
                        {logoUrl ? (
                          <Image src={logoUrl} alt="Logo" fill className="object-cover" />
                        ) : (
                          <Store className="size-8 text-slate-400" />
                        )}
                        {uploadingLogo && (
                          <div className="absolute inset-0 bg-black/40 flex items-center justify-center">
                            <MorphingInfinity className="size-6 text-white" />
                          </div>
                        )}
                      </div>
                      <label className="absolute -bottom-2 -right-2 size-8 bg-primary text-white rounded-lg shadow-lg flex items-center justify-center cursor-pointer hover:scale-110 transition-transform">
                        <Upload className="size-4" />
                        <input type="file" className="hidden" accept="image/*" onChange={handleLogoUpload} disabled={uploadingLogo} />
                      </label>
                    </div>
	                    <div className="text-center sm:text-left">
	                      <h4 className="font-bold text-slate-900 dark:text-white">Logo da Loja</h4>
	                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">Qualquer tamanho ou formato (PNG, JPG, WebP, GIF)</p>
	                      <p className="text-[10px] text-slate-400 dark:text-slate-500 mt-1">Redimensionada automaticamente para 512x512px</p>
	                      {logoUrl && (
	                        <button onClick={() => setLogoUrl(null)} className="text-xs text-red-500 font-bold mt-2 hover:underline">Remover Logo</button>
	                      )}
	                    </div>
	                  </div>

	                  {/* Banner do Cardápio */}
	                  <div className="flex flex-col sm:flex-row items-center gap-6 pb-6 border-b border-slate-100 dark:border-zinc-800/60">
	                    <div className="relative group w-full sm:w-48 h-24 sm:h-28 rounded-2xl bg-slate-100 dark:bg-zinc-800 border-2 border-dashed border-slate-300 dark:border-zinc-700 flex items-center justify-center overflow-hidden relative">
	                      {bannerUrl ? (
	                        <Image src={bannerUrl} alt="Banner" fill className="object-cover" />
	                      ) : (
	                        <Sparkles className="size-8 text-slate-400" />
	                      )}
	                      {uploadingBanner && (
	                        <div className="absolute inset-0 bg-black/40 flex items-center justify-center">
	                          <MorphingInfinity className="size-6 text-white" />
	                        </div>
	                      )}
	                      <label className="absolute bottom-2 right-2 size-8 bg-primary text-white rounded-lg shadow-lg flex items-center justify-center cursor-pointer hover:scale-110 transition-transform">
	                        <Upload className="size-4" />
	                        <input type="file" className="hidden" accept="image/*" onChange={handleBannerUpload} disabled={uploadingBanner} />
	                      </label>
	                    </div>
	                    <div className="text-center sm:text-left">
	                      <h4 className="font-bold text-slate-900 dark:text-white">Banner do Cardápio</h4>
	                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">Ideal para fotos da loja ou produtos em destaque</p>
	                      <p className="text-[10px] text-slate-400 dark:text-slate-500 mt-1">Recomendado: 1200x600px (Paisagem)</p>
	                      {bannerUrl && (
	                        <button onClick={() => setBannerUrl(null)} className="text-xs text-red-500 font-bold mt-2 hover:underline">Remover Banner</button>
	                      )}
	                    </div>
	                  </div>

                  <form id="company-form" className="space-y-6">
                    <h3 className="text-lg font-bold text-slate-900 dark:text-white">Informações da Loja</h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-2 gap-4 sm:gap-6">
                      <div className="space-y-1.5">
                        <label className="text-sm font-bold text-slate-700 dark:text-slate-200">Nome da Unidade</label>
                        <input name="nome_fantasia" type="text" defaultValue={company?.nome_fantasia || ''} className="w-full px-4 py-2.5 bg-slate-50 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-xl focus:ring-2 focus:ring-primary/20 outline-none dark:text-white" />
                      </div>
                      <div className="space-y-1.5">
                        <label className="text-sm font-bold text-slate-700 dark:text-slate-200">Responsável (Admin)</label>
                        <input name="nome_admin" type="text" defaultValue={company?.nome_admin || ''} className="w-full px-4 py-2.5 bg-slate-50 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-xl focus:ring-2 focus:ring-primary/20 outline-none dark:text-white" />
                      </div>
                      <div className="space-y-1.5">
                        <label className="text-sm font-bold text-slate-700 dark:text-slate-200">Chave PIX</label>
                        <input name="chave_pix" type="text" defaultValue={company?.chave_pix || ''} className="w-full px-4 py-2.5 bg-slate-50 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-xl focus:ring-2 focus:ring-primary/20 outline-none dark:text-white" />
                      </div>
                      <div className="space-y-1.5">
                        <label className="text-sm font-bold text-slate-700 dark:text-slate-200">E-mail de Contato</label>
                        <input name="email" type="email" defaultValue={company?.email || ''} className="w-full px-4 py-2.5 bg-slate-50 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-xl focus:ring-2 focus:ring-primary/20 outline-none dark:text-white" />
                      </div>
                      <div className="space-y-1.5 md:col-span-2">
                        <label className="text-sm font-bold text-slate-700 dark:text-slate-200">Responsável Financeiro</label>
                        <input name="nome_recebedor_pix" type="text" defaultValue={company?.nome_recebedor_pix || ''} className="w-full px-4 py-2.5 bg-slate-50 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-xl focus:ring-2 focus:ring-primary/20 outline-none dark:text-white" />
                      </div>
                      <div className="space-y-1.5">
                        <label className="text-sm font-bold text-slate-700 dark:text-slate-200">WhatsApp / Telefone da Loja</label>
                        <input name="telefone_loja" type="text" defaultValue={company?.telefone_loja || ''} className="w-full px-4 py-2.5 bg-slate-50 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-xl focus:ring-2 focus:ring-primary/20 outline-none dark:text-white placeholder:text-slate-400" placeholder="(00) 00000-0000" />
                      </div>
                      <div className="space-y-1.5">
                        <label className="text-sm font-bold text-slate-700 dark:text-slate-200">CNPJ (Opcional)</label>
                        <input name="cnpj" type="text" defaultValue={company?.cnpj || ''} className="w-full px-4 py-2.5 bg-slate-50 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-xl focus:ring-2 focus:ring-primary/20 outline-none dark:text-white placeholder:text-slate-400" placeholder="00.000.000/0000-00" />
                      </div>
                      <div className="space-y-1.5 md:col-span-2">
                        <label className="text-sm font-bold text-slate-700 dark:text-slate-200">
                          Endereço Completo <span className="text-orange-500 text-xs font-normal">(necessario para calcular entrega por raio)</span>
                        </label>
                        <input name="endereco" type="text" defaultValue={company?.endereco || ''} className="w-full px-4 py-2.5 bg-slate-50 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-xl focus:ring-2 focus:ring-primary/20 outline-none dark:text-white placeholder:text-slate-400" placeholder="Rua, Número, Bairro" />
                      </div>
                      <div className="space-y-1.5">
                        <label className="text-sm font-bold text-slate-700 dark:text-slate-200">
                          Cidade <span className="text-red-500">*</span>
                        </label>
                        <input name="cidade" type="text" defaultValue={company?.cidade || ''} className="w-full px-4 py-2.5 bg-slate-50 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-xl focus:ring-2 focus:ring-primary/20 outline-none dark:text-white placeholder:text-slate-400" placeholder="Ex: Aracaju" />
                      </div>
                      <div className="space-y-1.5">
                        <label className="text-sm font-bold text-slate-700 dark:text-slate-200">
                          Estado (UF) <span className="text-red-500">*</span>
                        </label>
                        <input name="estado" type="text" defaultValue={company?.estado || ''} className="w-full px-4 py-2.5 bg-slate-50 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-xl focus:ring-2 focus:ring-primary/20 outline-none dark:text-white placeholder:text-slate-400 uppercase" placeholder="Ex: SE" maxLength={2} />
                      </div>
                      <div className="space-y-1.5">
                        <label className="text-sm font-bold text-slate-700 dark:text-slate-200">Instância Evolution API</label>
                        <div className="w-full px-4 py-2.5 bg-slate-100 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 rounded-xl text-slate-600 dark:text-slate-400 text-sm">
                          <strong>Instância:</strong> {company?.instancia_evolution || 'Não configurada'}
                        </div>
                      </div>
                      <div className="space-y-1.5">
                        <label className="text-sm font-bold text-slate-700 dark:text-slate-200">Nicho do Negócio</label>
                        <select name="nincho" defaultValue={company?.nincho || 'pizzaria'} className="w-full px-4 py-2.5 bg-slate-50 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-xl focus:ring-2 focus:ring-primary/20 outline-none dark:text-white">
                          <option value="pizzaria">Pizzaria</option>
                          <option value="hamburgueria">Hamburgueria</option>
                          <option value="açaiteria">Açaiteria</option>
                          <option value="outros">Outros</option>
                        </select>
                      </div>
                    </div>
                  </form>
                </div>
              )}

              {activeSection === 'hours' && (
                <div className="space-y-6">
                  <h3 className="text-lg font-bold text-slate-900 dark:text-white">Horário de Funcionamento</h3>
                  <div className="divide-y divide-slate-100 dark:divide-zinc-800/60">
                    {DIAS_SEMANA.map((day: string, idx: number) => {
                      const h = horarios.find(item => item.dia_semana === idx) || { dia_semana: idx, hora_abertura: '09:00', hora_fechamento: '23:30', fechado_o_dia_todo: false };
                      return (
                        <div key={day} className="py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                          <div className="flex items-center gap-4">
                            <input
                              type="checkbox"
                              checked={!h.fechado_o_dia_todo}
                              onChange={(e) => {
                                const newH = [...horarios];
                                const index = newH.findIndex(item => item.dia_semana === idx);
                                if (index >= 0) {
                                  newH[index].fechado_o_dia_todo = !e.target.checked;
                                } else {
                                  newH.push({ dia_semana: idx, hora_abertura: '09:00', hora_fechamento: '23:30', fechado_o_dia_todo: !e.target.checked });
                                }
                                setHorarios(newH);
                              }}
                              className="size-5 rounded border-slate-300 dark:border-zinc-700 text-primary focus:ring-primary"
                            />
                            <span className="font-bold text-slate-700 dark:text-slate-200 min-w-[100px]">{day}</span>
                          </div>
                          {!h.fechado_o_dia_todo && (
                            <div className="flex flex-col sm:flex-row items-start sm:items-center gap-2 sm:gap-3 w-full sm:w-auto">
                              <div className="flex items-center gap-2 w-full sm:w-auto">
                                <label className="text-xs font-bold text-slate-500 dark:text-slate-400 sm:hidden">Abre:</label>
                                <TimeInput
                                  value={h.hora_abertura || '09:00'}
                                  onChange={(val) => {
                                    const newH = [...horarios];
                                    const index = newH.findIndex(item => item.dia_semana === idx);
                                    if (index >= 0) newH[index].hora_abertura = val;
                                    setHorarios(newH);
                                  }}
                                  className="flex-1 sm:flex-none px-3 py-1.5 bg-slate-100 dark:bg-zinc-700 border-none rounded-lg text-sm font-bold text-slate-700 dark:text-slate-200 outline-none focus:ring-2 focus:ring-primary/20"
                                />
                              </div>
                              <span className="text-slate-400 font-bold hidden sm:inline">às</span>
                              <div className="flex items-center gap-2 w-full sm:w-auto">
                                <label className="text-xs font-bold text-slate-500 dark:text-slate-400 sm:hidden">Fecha:</label>
                                <TimeInput
                                  value={h.hora_fechamento || '23:30'}
                                  onChange={(val) => {
                                    const newH = [...horarios];
                                    const index = newH.findIndex(item => item.dia_semana === idx);
                                    if (index >= 0) newH[index].hora_fechamento = val;
                                    setHorarios(newH);
                                  }}
                                  className="flex-1 sm:flex-none px-3 py-1.5 bg-slate-100 dark:bg-zinc-700 border-none rounded-lg text-sm font-bold text-slate-700 dark:text-slate-200 outline-none focus:ring-2 focus:ring-primary/20"
                                />
                              </div>
                            </div>
                          )}
                          {h.fechado_o_dia_todo && (
                            <span className="text-xs font-bold text-red-500 uppercase tracking-wider bg-red-50 dark:bg-red-900/20 px-3 py-1 rounded-full">Fechado</span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {activeSection === 'payments' && (
                <div className="space-y-8">
                  <div className="p-6 bg-slate-50 dark:bg-zinc-800 rounded-2xl border border-slate-100 dark:border-zinc-700 space-y-4">
                    <div className="flex items-center justify-between gap-4">
                      <div className="flex items-center gap-3">
                        <div className="size-10 bg-white dark:bg-zinc-700 rounded-xl shadow-sm flex items-center justify-center text-slate-600 dark:text-slate-300">
                          <PaymentIcon className="size-5" />
                        </div>
                        <div>
                          <p className="font-bold text-slate-900 dark:text-white">Pagamento integrado</p>
                          <p className="text-sm text-slate-500 dark:text-slate-400">
                            Permite cobrar no cardápio pelas modalidades configuradas na conta da loja.
                          </p>
                        </div>
                      </div>
                      <label className="relative inline-flex items-center cursor-pointer">
                        <input
                          type="checkbox"
                          className="sr-only peer"
                          aria-label="Ativar pagamento integrado"
                          checked={paymentIntegrationEnabled}
                          disabled={savingPaymentIntegration || !company}
                          onChange={(e) => handleTogglePaymentIntegration(e.target.checked)}
                        />
                        <div className="w-11 h-6 bg-slate-200 dark:bg-zinc-600 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-primary peer-disabled:opacity-50"></div>
                      </label>
                    </div>

                    {!paymentIntegrationEnabled && (
                      <div className="rounded-xl bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 p-4 text-sm text-amber-800 dark:text-amber-300">
                        O pagamento online está <strong>desativado</strong>. No cardápio, o cliente escolhe a
                        forma de pagamento e o pedido é enviado direto para o painel (Kanban), sem cobrança pela
                        plataforma. A cobrança fica por sua conta.
                      </div>
                    )}
                  </div>

                  <div className="p-6 bg-slate-50 dark:bg-zinc-800 rounded-2xl border border-slate-100 dark:border-zinc-700">
                    <div className="flex items-center justify-between gap-4">
                      <div className="flex items-center gap-3">
                        <div className="size-10 bg-white dark:bg-zinc-700 rounded-xl shadow-sm flex items-center justify-center text-slate-600 dark:text-slate-300">
                          <Banknote className="size-5" />
                        </div>
                        <div>
                          <p className="font-bold text-slate-900 dark:text-white">Aceitar pagamento em dinheiro</p>
                          <p className="text-sm text-slate-500 dark:text-slate-400">
                            Desative para remover a opção Dinheiro do cardápio digital.
                          </p>
                        </div>
                      </div>
                      <label className="relative inline-flex items-center cursor-pointer">
                        <input
                          type="checkbox"
                          className="sr-only peer"
                          aria-label="Aceitar pagamento em dinheiro"
                          checked={cashEnabled}
                          disabled={savingCashEnabled || !company}
                          onChange={(e) => handleToggleCash(e.target.checked)}
                        />
                        <div className="w-11 h-6 bg-slate-200 dark:bg-zinc-600 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-primary peer-disabled:opacity-50"></div>
                      </label>
                    </div>
                  </div>

                  <MercadoPagoConnection
                    paymentsEnabled={paymentIntegrationEnabled}
                    acceptsCash={cashEnabled}
                    settingsKnown={!!company}
                    onPaymentsPaused={() => {
                      setPaymentIntegrationEnabled(false);
                      setCompany((prev: any) => prev ? { ...prev, pagamento_integrado: false } : prev);
                    }}
                  />
                </div>
              )}

              {activeSection === 'delivery' && (
                <div className="space-y-8">
                  <div className="p-6 bg-slate-50 dark:bg-zinc-800 rounded-2xl border border-slate-100 dark:border-zinc-700 space-y-4">
                    <div className="flex items-center justify-between gap-4">
                      <div className="flex items-center gap-3">
                        <div className="size-10 bg-white dark:bg-zinc-700 rounded-xl shadow-sm flex items-center justify-center text-slate-600 dark:text-slate-300">
                          <Truck className="size-5" />
                        </div>
                        <div>
                          <p className="font-bold text-slate-900 dark:text-white">Aceitar pedidos por Delivery</p>
                          <p className="text-xs text-slate-500 dark:text-slate-400">
                            Desative para que o cardápio digital ofereça somente retirada.
                          </p>
                        </div>
                      </div>
                      <label className="relative inline-flex items-center cursor-pointer">
                        <input
                          type="checkbox"
                          className="sr-only peer"
                          checked={deliveryEnabled}
                          disabled={savingDeliveryEnabled}
                          onChange={(event) => handleToggleDelivery(event.target.checked)}
                        />
                        <div className="w-11 h-6 bg-slate-200 dark:bg-zinc-600 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-primary peer-disabled:opacity-50" />
                      </label>
                    </div>

                    {!deliveryEnabled && (
                      <div className="rounded-xl bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 p-4 text-sm text-amber-800 dark:text-amber-300">
                        O Delivery está <strong>desativado</strong>. Seus clientes verão somente a opção de retirada no cardápio. As taxas e os bairros abaixo permanecem salvos para uma futura reativação.
                      </div>
                    )}
                  </div>

                  {planAccess.features.deliveryMaps && (
                  <div className="p-6 bg-slate-50 dark:bg-zinc-800 rounded-2xl border border-slate-100 dark:border-zinc-700 space-y-6">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-3">
                        <div className="size-10 bg-white dark:bg-zinc-700 rounded-xl shadow-sm flex items-center justify-center text-slate-600 dark:text-slate-300">
                          <MapPin className="size-5" />
                        </div>
                        <div>
                          <p className="font-bold text-slate-900 dark:text-white">Cálculo Automático por Raio?</p>
                          <p className="text-xs text-slate-500 dark:text-slate-400">Usa o Google Maps para calcular a taxa baseada na distância.</p>
                        </div>
                      </div>
                      <label className="relative inline-flex items-center cursor-pointer">
                        <input
                          type="checkbox"
                          className="sr-only peer"
                          checked={autoRadius}
                          onChange={() => setAutoRadius(!autoRadius)}
                        />
                        <div className="w-11 h-6 bg-slate-200 dark:bg-zinc-600 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-primary"></div>
                      </label>
                    </div>

                    <AnimatePresence>
                      {autoRadius && (
                        <motion.div
                          initial={{ opacity: 0, height: 0 }}
                          animate={{ opacity: 1, height: 'auto' }}
                          exit={{ opacity: 0, height: 0 }}
                          className="overflow-hidden"
                        >
                          <div className="pt-4 grid grid-cols-1 sm:grid-cols-3 gap-4">
                            <div className="space-y-1.5">
                              <label className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Valor por KM (R$)</label>
                              <CurrencyInput
                                defaultValue={valorPorKm}
                                onValueChange={(val) => setValorPorKm(val)}
                                className="w-full pr-4 py-2 bg-white dark:bg-zinc-700 border border-slate-200 dark:border-zinc-600 rounded-xl text-sm font-bold focus:ring-2 focus:ring-primary/20 outline-none transition-all dark:text-white"
                              />
                            </div>
                            <div className="space-y-1.5">
                              <label className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Taxa Base/Fixa (R$)</label>
                              <CurrencyInput
                                defaultValue={taxaEntregaFixa}
                                onValueChange={(val) => setTaxaEntregaFixa(val)}
                                className="w-full pr-4 py-2 bg-white dark:bg-zinc-700 border border-slate-200 dark:border-zinc-600 rounded-xl text-sm font-bold focus:ring-2 focus:ring-primary/20 outline-none transition-all dark:text-white"
                              />
                            </div>
                            <div className="space-y-1.5">
                              <label className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Raio Maximo (KM)</label>
                              <input
                                name="raio_maximo_km"
                                type="number"
                                step="0.1"
                                min="0"
                                max="500"
                                value={raioMaximoKm}
                                onChange={(event) => setRaioMaximoKm(Number(event.target.value))}
                                className="w-full px-4 py-2 bg-white dark:bg-zinc-700 border border-slate-200 dark:border-zinc-600 rounded-xl text-sm font-bold focus:ring-2 focus:ring-primary/20 outline-none transition-all dark:text-white"
                                placeholder="Ex: 10"
                              />
                              <p className="text-[11px] text-slate-500 dark:text-slate-400">Use 0 para não limitar o raio de entrega.</p>
                            </div>
                            <form id="delivery-form" className="sm:col-span-2 space-y-4">
                              <div className="p-4 bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800 rounded-xl">
                                <div className="flex items-start gap-3">
                                  <Info className="size-5 text-blue-500 mt-0.5 flex-shrink-0" />
                                  <div className="space-y-3 flex-1">
                                    <p className="text-sm text-blue-700 dark:text-blue-300 font-medium">
                                      Configure a localizacao da sua loja para calcular a distancia ate os clientes.
                                    </p>
                                    
                                    {/* Status dos campos necessarios */}
                                    <div className="space-y-1 text-xs">
                                      <div className="flex items-center gap-2">
                                        {company?.endereco ? (
                                          <span className="size-4 rounded-full bg-green-500 flex items-center justify-center text-white text-[10px]">&#10003;</span>
                                        ) : (
                                          <span className="size-4 rounded-full bg-red-500 flex items-center justify-center text-white text-[10px]">!</span>
                                        )}
                                        <span className={company?.endereco ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400'}>
                                          Endereco: {company?.endereco || 'Nao preenchido (aba Geral)'}
                                        </span>
                                      </div>
                                      <div className="flex items-center gap-2">
                                        {company?.cidade ? (
                                          <span className="size-4 rounded-full bg-green-500 flex items-center justify-center text-white text-[10px]">&#10003;</span>
                                        ) : (
                                          <span className="size-4 rounded-full bg-red-500 flex items-center justify-center text-white text-[10px]">!</span>
                                        )}
                                        <span className={company?.cidade ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400'}>
                                          Cidade: {company?.cidade || 'Nao preenchido (aba Geral)'}
                                        </span>
                                      </div>
                                      <div className="flex items-center gap-2">
                                        {company?.estado ? (
                                          <span className="size-4 rounded-full bg-green-500 flex items-center justify-center text-white text-[10px]">&#10003;</span>
                                        ) : (
                                          <span className="size-4 rounded-full bg-yellow-500 flex items-center justify-center text-white text-[10px]">!</span>
                                        )}
                                        <span className={company?.estado ? 'text-green-600 dark:text-green-400' : 'text-yellow-600 dark:text-yellow-400'}>
                                          Estado: {company?.estado || 'Nao preenchido (aba Geral)'}
                                        </span>
                                      </div>
                                    </div>

              <button
                type="button"
                disabled={!company?.endereco || !company?.cidade || isGeocoding}
                aria-busy={isGeocoding}
                onClick={async () => {
                  if (!company?.endereco || !company?.cidade || isGeocoding) {
                    if (!company?.endereco || !company?.cidade) {
                      toast.error('Preencha o endereco e cidade na aba Geral primeiro!');
                    }
                    return;
                  }

                  setIsGeocoding(true);
                  const toastId = toast.loading('Buscando coordenadas...');
                  try {
                    const { geocodeAddress } = await import('@/app/actions/delivery');
                    const coords = await geocodeAddress(`${company.endereco}, ${company.cidade}, ${company.estado || 'Brasil'}`);
                    if (coords && 'error' in coords) {
                      toast.error(coords.error, { id: toastId });
                    } else if (coords) {
                      const latInput = document.querySelector('input[name="lat_loja"]') as HTMLInputElement;
                      const lngInput = document.querySelector('input[name="lng_loja"]') as HTMLInputElement;
                      if (latInput) latInput.value = String(coords.lat);
                      if (lngInput) lngInput.value = String(coords.lng);
                      setCompany({ ...company, lat_loja: coords.lat, lng_loja: coords.lng });
                      toast.success(`Coordenadas encontradas! Lat: ${coords.lat.toFixed(6)}, Lng: ${coords.lng.toFixed(6)}`, { id: toastId });
                    } else {
                      toast.error('Nao foi possivel encontrar as coordenadas. Verifique o endereco.', { id: toastId });
                    }
                  } catch {
                    toast.error('Erro ao buscar coordenadas. Tente novamente.', { id: toastId });
                  } finally {
                    setIsGeocoding(false);
                  }
                }}
                className="px-4 py-2 bg-blue-500 hover:bg-blue-600 disabled:bg-slate-400 disabled:cursor-not-allowed text-white rounded-lg text-sm font-bold transition-colors flex items-center gap-2"
              >
                {isGeocoding ? (
                  <MorphingInfinity className="size-4" aria-hidden="true" />
                ) : (
                  <MapPin className="size-4" aria-hidden="true" />
                )}
                {isGeocoding ? 'Buscando coordenadas...' : 'Buscar Coordenadas do Endereco'}
              </button>
                                  </div>
                                </div>
                              </div>
                              <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                                O endereço pode ser salvo na aba Geral sem buscar coordenadas. Para o cálculo automático, ative o faturamento e as APIs Geocoding e Distance Matrix no Google Cloud; também é possível informar as coordenadas manualmente.
                              </p>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                <div className="space-y-1.5">
                                  <label className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Latitude da Loja</label>
                                  <input name="lat_loja" type="number" step="any" defaultValue={company?.lat_loja || ''} className="w-full px-4 py-2 bg-white dark:bg-zinc-700 border border-slate-200 dark:border-zinc-600 rounded-xl text-sm focus:ring-2 focus:ring-primary/20 outline-none dark:text-white" placeholder="Ex: -10.9472" />
                                </div>
                                <div className="space-y-1.5">
                                  <label className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Longitude da Loja</label>
                                  <input name="lng_loja" type="number" step="any" defaultValue={company?.lng_loja || ''} className="w-full px-4 py-2 bg-white dark:bg-zinc-700 border border-slate-200 dark:border-zinc-600 rounded-xl text-sm focus:ring-2 focus:ring-primary/20 outline-none dark:text-white" placeholder="Ex: -37.0731" />
                                </div>
                              </div>
                            </form>
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                  )}

                  <div className="space-y-4">
                    <div className="flex items-center justify-between">
                      <h3 className="text-lg font-bold text-slate-900 dark:text-white">Taxas por Bairro</h3>
                      <button
                        onClick={addNeighborhood}
                        className="text-primary hover:bg-primary/10 px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all"
                      >
                        <Plus className="size-4" />
                        Adicionar Bairro
                      </button>
                    </div>

                    {neighborhoods.length === 0 ? (
                      <div className="text-center py-12 border-2 border-dashed border-slate-200 dark:border-zinc-800/60 rounded-2xl">
                        <MapPin className="size-8 text-slate-300 mx-auto mb-3" />
                        <p className="text-sm text-slate-500 dark:text-slate-400">Nenhum bairro configurado.</p>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {neighborhoods.map((n, idx) => (
                          <div key={idx} className="p-4 bg-slate-50 dark:bg-zinc-800 rounded-xl border border-slate-100 dark:border-zinc-700">
                            <div className="flex flex-col sm:flex-row gap-4">
                              <div className="flex-1 space-y-1">
                                <label className="text-[10px] font-bold text-slate-400 dark:text-slate-500 uppercase">Nome do Bairro</label>
                                <input
                                  type="text"
                                  value={n.bairro}
                                  onChange={(e) => {
                                    const updated = [...neighborhoods];
                                    updated[idx].bairro = e.target.value;
                                    setNeighborhoods(updated);
                                  }}
                                  className="w-full px-3 py-2 bg-slate-50 dark:bg-zinc-700 border border-slate-200 dark:border-zinc-600 rounded-lg text-sm outline-none focus:ring-2 focus:ring-primary/20 dark:text-white" placeholder="Ex: Centro" />
                              </div>
                              <div className="w-full sm:w-32 space-y-1">
                                <label className="text-[10px] font-bold text-slate-400 dark:text-slate-500 uppercase">Taxa (R$)</label>
                                <CurrencyInput
                                  defaultValue={n.valor_taxa}
                                  onValueChange={(val) => {
                                    const updated = [...neighborhoods];
                                    updated[idx].valor_taxa = val;
                                    setNeighborhoods(updated);
                                  }}
                                  className="w-full pr-3 py-2 bg-slate-50 dark:bg-zinc-700 border border-slate-200 dark:border-zinc-600 rounded-lg text-sm outline-none focus:ring-2 focus:ring-primary/20" />
                              </div>
                              <div className="w-full sm:w-32 space-y-1">
                                <label className="text-[10px] font-bold text-slate-400 dark:text-slate-500 uppercase">Tempo Est.</label>
                                <input
                                  type="text"
                                  value={n.tempo_estimado}
                                  onChange={(e) => {
                                    const updated = [...neighborhoods];
                                    updated[idx].tempo_estimado = e.target.value;
                                    setNeighborhoods(updated);
                                  }}
                                  className="w-full px-3 py-2 bg-slate-50 dark:bg-zinc-700 border border-slate-200 dark:border-zinc-600 rounded-lg text-sm outline-none focus:ring-2 focus:ring-primary/20 dark:text-white" placeholder="Ex: 30-40" />
                              </div>
                              <div className="flex items-end">
                                <button onClick={() => removeNeighborhood(n.id)} className="text-slate-300 hover:text-red-500 transition-colors p-2">
                                  <Trash2 className="size-4" />
                                </button>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {activeSection === 'generalRules' && (
                <div className="space-y-6">
                  <h3 className="text-lg font-bold text-slate-900 dark:text-white">Taxas e Regras Gerais</h3>
                  <div className="p-6 bg-slate-50 dark:bg-zinc-800 rounded-2xl border border-slate-100 dark:border-zinc-700 space-y-6">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-3">
                        <div className="size-10 bg-white dark:bg-zinc-700 rounded-xl shadow-sm flex items-center justify-center text-slate-600 dark:text-slate-300">
                          <Package className="size-5" />
                        </div>
                        <div>
                          <p className="font-bold text-slate-900 dark:text-white">Cobrar Taxa de Embalagem?</p>
                          <p className="text-xs text-slate-500 dark:text-slate-400">Adiciona um valor fixo ao final de cada pedido.</p>
                        </div>
                      </div>
                      <label className="relative inline-flex items-center cursor-pointer">
                        <input
                          type="checkbox"
                          className="sr-only peer"
                          checked={packagingFeeEnabled}
                          onChange={() => setPackagingFeeEnabled(!packagingFeeEnabled)}
                        />
                        <div className="w-11 h-6 bg-slate-200 dark:bg-zinc-600 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-primary"></div>
                      </label>
                    </div>

                    <AnimatePresence>
                      {packagingFeeEnabled && (
                        <motion.div
                          initial={{ opacity: 0, height: 0 }}
                          animate={{ opacity: 1, height: 'auto' }}
                          exit={{ opacity: 0, height: 0 }}
                          className="overflow-hidden"
                        >
                          <div className="pt-4 flex items-center gap-4">
                            <div className="flex-1 space-y-1.5">
                              <label className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Valor da Taxa (R$)</label>
                              <div className="relative">
                                <CurrencyInput
                                  defaultValue={valorEmbalagem}
                                  onValueChange={(val) => setValorEmbalagem(val)}
                                  className="w-full pr-4 py-2 bg-white dark:bg-zinc-700 border border-slate-200 dark:border-zinc-600 rounded-xl text-sm font-bold focus:ring-2 focus:ring-primary/20 outline-none transition-all dark:text-white"
                                />
                              </div>
                            </div>
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>

                  <div className="p-6 bg-slate-50 dark:bg-zinc-800 rounded-2xl border border-slate-100 dark:border-zinc-700 space-y-6">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-3">
                        <div className="size-10 bg-white dark:bg-zinc-700 rounded-xl shadow-sm flex items-center justify-center text-slate-600 dark:text-slate-300">
                          <Package className="size-5" />
                        </div>
                        <div>
                          <p className="font-bold text-slate-900 dark:text-white">Controle de Estoque Ativo?</p>
                          <p className="text-xs text-slate-500 dark:text-slate-400">Habilita avisos de falta de insumos e baixa automática no estoque.</p>
                        </div>
                      </div>
                      <label className="relative inline-flex items-center cursor-pointer">
                        <input
                          type="checkbox"
                          className="sr-only peer"
                          checked={inventoryControlEnabled}
                          onChange={() => setInventoryControlEnabled(!inventoryControlEnabled)}
                        />
                        <div className="w-11 h-6 bg-slate-200 dark:bg-zinc-600 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-primary"></div>
                      </label>
                    </div>
                    {typeof company?.notificar_insumo_whatsapp === 'boolean' && stockAlertPhone !== null && (
                      <div className="space-y-2 border-t border-slate-200 pt-4 dark:border-zinc-700">
                        <label htmlFor="stock-alert-phone" className="block font-bold">WhatsApp do responsável pelo estoque</label>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          Pode ser diferente do telefone do cardápio. Um aviso quando o saldo físico atingir o mínimo. O próximo aviso só sai depois da reposição.
                        </p>
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            id="stock-alert-phone"
                            type="tel"
                            className="rounded-lg border bg-transparent px-3 py-2"
                            placeholder="DDD + número"
                            value={stockAlertPhone}
                            onChange={(e) => setStockAlertPhone(e.target.value)}
                            maxLength={25}
                          />
                          <button type="button" className="rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-white disabled:opacity-50"
                            disabled={savingStockAlert || !company.controle_estoque || !stockAlertPhone.trim()}
                            onClick={() => void handleStockAlert(true)}>
                            {company.notificar_insumo_whatsapp ? 'Salvar número' : 'Ativar aviso'}
                          </button>
                          {company.notificar_insumo_whatsapp && (
                            <button type="button" className="rounded-lg border px-3 py-2 text-sm" disabled={savingStockAlert}
                              onClick={() => void handleStockAlert(false)}>Desativar aviso</button>
                          )}
                        </div>
                        {!company.controle_estoque && <p className="text-xs">Ative e salve o controle de estoque primeiro.</p>}
                      </div>
                    )}
                  </div>

                  <div className="p-6 bg-slate-50 dark:bg-zinc-800 rounded-2xl border border-slate-100 dark:border-zinc-700 space-y-6">
                    <div className="flex items-center justify-between gap-4">
                      <div className="flex items-center gap-3">
                        <div className="size-10 bg-white dark:bg-zinc-700 rounded-xl shadow-sm flex items-center justify-center text-slate-600 dark:text-slate-300">
                          <Zap className="size-5" />
                        </div>
                        <div>
                          <p className="font-bold text-slate-900 dark:text-white">Modo Direto nas Mesas?</p>
                          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                            Ative para um fluxo mais rápido: ao lançar um pedido na mesa, ele já entra como
                            &quot;pronto&quot;, sem passar pelas etapas de preparo do painel de Expedição. Ideal para
                            quem lança e imprime direto.
                          </p>
                        </div>
                      </div>
                      <label className="relative inline-flex items-center cursor-pointer shrink-0">
                        <input
                          type="checkbox"
                          className="sr-only peer"
                          checked={mesaPedidoDireto}
                          disabled={savingMesaDireto}
                          onChange={(e) => handleToggleMesaDireto(e.target.checked)}
                        />
                        <div className="w-11 h-6 bg-slate-200 dark:bg-zinc-600 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-primary peer-disabled:opacity-50"></div>
                      </label>
                    </div>
                  </div>
                </div>
              )}

              {activeSection === 'coupons' && planAccess.features.coupons && (
                <CouponsManagement />
              )}

              {activeSection === 'loyalty' && planAccess.features.loyalty && (
                <LoyaltyManagement />
              )}

              {activeSection === 'drivers' && planAccess.features.drivers && (
                <DriversManagement />
              )}

              {activeSection === 'deliveryHistory' && (
                <DeliveryHistory />
              )}

              {activeSection === 'notifications' && (
                <div className="space-y-6">
                  <PushNotificationsCard />

                  {(planAccess.features.whatsappGreeting || planAccess.features.whatsappAutomation) && (
                    <>
                  <h3 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <Bell className="size-5 text-primary" />
                    WhatsApp
                  </h3>

                  {/* O bot simples só exige conexão e recebimento, não avisos de pedidos. */}
                  {planAccess.features.whatsappAutomation && (
                  <div className="p-5 border border-slate-200 dark:border-zinc-800/60 rounded-2xl bg-white dark:bg-zinc-900/50 space-y-3">
                    <div className="flex items-start justify-between gap-4">
                      <div className="flex items-start gap-3">
                        <div className="size-11 rounded-xl flex items-center justify-center bg-primary/10 shrink-0">
                          <Bell className="size-5 text-primary" />
                        </div>
                        <div>
                          <p className="text-sm font-bold text-slate-800 dark:text-white">Receber pedidos no meu WhatsApp</p>
                          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                            Toda vez que um cliente fizer um pedido pelo cardápio online, enviamos um
                            resumo completo (cliente, itens, total e entrega) para o WhatsApp da loja.
                          </p>
                          {company?.telefone_loja ? (
                            <p className="text-xs text-slate-600 dark:text-slate-300 mt-2">
                              Enviaremos para: <span className="font-semibold">{company.telefone_loja}</span>
                            </p>
                          ) : (
                            <p className="text-xs text-amber-600 dark:text-amber-400 mt-2">
                              Cadastre o telefone da loja na aba Geral para receber os avisos.
                            </p>
                          )}
                        </div>
                      </div>

                      <label className="relative inline-flex items-center cursor-pointer shrink-0 mt-1">
                        <input
                          type="checkbox"
                          className="sr-only peer"
                          checked={notifyOrderWhatsappEnabled}
                          disabled={savingOrderNotify}
                          onChange={(e) => handleToggleOrderNotify(e.target.checked)}
                        />
                        <div className="w-11 h-6 bg-slate-200 dark:bg-zinc-600 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-primary peer-disabled:opacity-50"></div>
                      </label>
                    </div>
                  </div>

                  )}

                  {/* Card de Conexao WhatsApp */}
                  <div className="p-5 border border-slate-200 dark:border-zinc-800/60 rounded-2xl bg-gradient-to-br from-green-50 to-emerald-50 dark:from-green-900/20 dark:to-emerald-900/20 space-y-4">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-3">
                        <div className={cn(
                          "size-12 rounded-xl flex items-center justify-center",
                          whatsappStatus === 'connected' ? "bg-green-500" : 
                          whatsappStatus === 'checking' || whatsappStatus === 'connecting' ? "bg-amber-500" : "bg-slate-400"
                        )}>
                          <Smartphone className="size-6 text-white" />
                        </div>
                        <div>
                          <p className="text-sm font-bold text-slate-800 dark:text-white">Conexao WhatsApp</p>
                          <div className="flex items-center gap-2 mt-0.5">
                            {whatsappStatus === 'checking' && (
                              <>
                                <MorphingInfinity className="size-3 text-amber-600" />
                                <span className="text-xs text-amber-600 dark:text-amber-400">Verificando...</span>
                              </>
                            )}
                            {whatsappStatus === 'connecting' && (
                              <>
                                <MorphingInfinity className="size-3 text-amber-600" />
                                <span className="text-xs text-amber-600 dark:text-amber-400">Gerando QR Code...</span>
                              </>
                            )}
                            {whatsappStatus === 'connected' && (
                              <>
                                <Wifi className="size-3 text-green-600" />
                                <span className="text-xs text-green-600 dark:text-green-400 font-medium">Conectado</span>
                              </>
                            )}
                            {whatsappStatus === 'disconnected' && (
                              <>
                                <WifiOff className="size-3 text-red-500" />
                                <span className="text-xs text-red-500 font-medium">Desconectado</span>
                              </>
                            )}
                          </div>
                        </div>
                      </div>
                      
                      {whatsappStatus !== 'checking' && whatsappStatus !== 'connecting' && (
                        <button
                          type="button"
                          onClick={handleConnectWhatsApp}
                          disabled={loadingQr}
                          aria-busy={loadingQr}
                          data-testid="whatsapp-connect-qr"
                          className={cn(
                            "px-4 py-2 rounded-xl text-sm font-bold flex items-center gap-2 transition-all",
                            whatsappStatus === 'connected' 
                              ? "bg-slate-100 dark:bg-zinc-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200"
                              : "bg-green-500 text-white hover:bg-green-600 shadow-lg shadow-green-500/20"
                          )}
                        >
                          {loadingQr ? (
                            <MorphingInfinity className="size-4" />
                          ) : whatsappStatus === 'connected' ? (
                            <RefreshCw className="size-4" />
                          ) : (
                            <QrCode className="size-4" />
                          )}
                          {whatsappStatus === 'connected' ? 'Reconectar' : 'Gerar QR Code'}
                        </button>
                      )}
                    </div>
                    
                    {instanceName && (
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Instancia: <code className="bg-slate-200 dark:bg-zinc-800 px-1.5 py-0.5 rounded font-mono">{instanceName}</code>
                      </p>
                    )}

                    {/* QR Code Display */}
                    {qrCode && whatsappStatus !== 'connected' && (
                      <div className="flex flex-col items-center py-4 space-y-4">
                        <div className="p-4 bg-white rounded-2xl shadow-lg">
                          <img 
                            src={qrCode.startsWith('data:') ? qrCode : `data:image/png;base64,${qrCode}`} 
                            alt="QR Code WhatsApp" 
                            className="w-56 h-56"
                          />
                        </div>
                        <div className="text-center space-y-1">
                          <p className="text-sm font-bold text-slate-700 dark:text-slate-200">Escaneie o QR Code</p>
                          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xs">
                            Abra o WhatsApp no celular, va em Dispositivos Conectados e escaneie este codigo
                          </p>
                        </div>
                        <button
                          onClick={checkWhatsAppConnection}
                          className="text-sm text-primary hover:underline flex items-center gap-1"
                        >
                          <CheckCircle2 className="size-4" />
                          Ja escaneei, verificar conexao
                        </button>
                      </div>
                    )}

                    {whatsappStatus === 'connected' && !qrCode && (
                      <div className={cn(
                        "flex items-start gap-3 p-3 rounded-xl",
                        whatsappWebhookStatus === 'error'
                          ? "bg-amber-100 dark:bg-amber-900/30"
                          : "bg-green-100 dark:bg-green-900/30"
                      )}>
                        {whatsappWebhookStatus === 'error' ? (
                          <AlertCircle className="size-5 text-amber-600 shrink-0" />
                        ) : whatsappWebhookStatus === 'checking' ? (
                          <MorphingInfinity className="size-5 text-amber-600 shrink-0" />
                        ) : (
                          <CheckCircle2 className="size-5 text-green-600 shrink-0" />
                        )}
                        <div className="flex-1 space-y-2">
                          <p className={cn(
                            "text-sm",
                            whatsappWebhookStatus === 'error'
                              ? "text-amber-800 dark:text-amber-300"
                              : "text-green-700 dark:text-green-300"
                          )}>
                            {whatsappWebhookStatus === 'ready'
                              ? 'WhatsApp conectado; webhook de mensagens configurado e verificado.'
                              : whatsappWebhookStatus === 'checking'
                                ? 'WhatsApp conectado; verificando o recebimento de mensagens...'
                                : whatsappWebhookStatus === 'error'
                                  ? 'WhatsApp conectado, mas o recebimento de mensagens não está pronto. A saudação automática pode não funcionar.'
                                  : 'WhatsApp conectado; status do recebimento de mensagens ainda não verificado.'}
                          </p>
                          {whatsappWebhookStatus === 'error' && (
                            <button
                              type="button"
                              onClick={handleRepairWhatsAppWebhook}
                              className="text-xs font-bold text-amber-800 dark:text-amber-300 hover:underline"
                            >
                              Reconfigurar recebimento de mensagens
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Card de Teste */}
                  <div className="p-4 border border-slate-200 dark:border-zinc-700 rounded-xl space-y-4">
                    <div>
                      <p className="text-sm font-bold text-slate-700 dark:text-slate-200">Testar Conexao</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">Envie uma mensagem de teste para verificar se o WhatsApp esta funcionando</p>
                    </div>

                    <div className="flex gap-3">
                      <input
                        type="tel"
                        placeholder="Numero com DDD (ex: 79998618874)"
                        id="test-phone"
                        className="flex-1 px-4 py-2 bg-slate-50 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-lg text-sm outline-none focus:ring-2 focus:ring-primary/20 dark:text-white"
                      />
              <button
                onClick={async () => {
                  const input = document.getElementById('test-phone') as HTMLInputElement;
                  const phone = input?.value;
                  if (!phone || phone.length < 10 || isTestingWhatsApp) {
                    if (!phone || phone.length < 10) toast.error('Informe um numero valido com DDD');
                    return;
                  }

                  setIsTestingWhatsApp(true);
                  toast.loading('Enviando mensagem de teste...', { id: 'whatsapp-test' });
                  try {
                    const { testWhatsApp } = await import('@/app/actions/whatsapp-test');
                    const result = await testWhatsApp(phone);
                    if (result.success) {
                      toast.success(`Mensagem enviada para ${result.formattedPhone}!`, { id: 'whatsapp-test' });
                    } else {
                      toast.error(`Falha: ${result.error || 'Erro desconhecido'}`, { id: 'whatsapp-test' });
                    }
                  } catch (error: any) {
                    toast.error(`Erro: ${error.message}`, { id: 'whatsapp-test' });
                  } finally {
                    setIsTestingWhatsApp(false);
                  }
                }}
                disabled={whatsappStatus !== 'connected' || isTestingWhatsApp}
                aria-busy={isTestingWhatsApp}
                className="inline-flex items-center justify-center gap-2 px-6 py-2 bg-green-500 text-white rounded-lg text-sm font-bold hover:bg-green-600 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {isTestingWhatsApp && <MorphingInfinity className="size-4" aria-hidden="true" />}
                {isTestingWhatsApp ? 'Enviando...' : 'Enviar Teste'}
              </button>
                    </div>

                    {whatsappStatus !== 'connected' && (
                      <div className="bg-amber-50 dark:bg-amber-900/30 border border-amber-200 dark:border-amber-700 rounded-lg p-3">
                        <p className="text-xs text-amber-700 dark:text-amber-300">
                          <strong>Atencao:</strong> Conecte seu WhatsApp primeiro usando o botao acima para poder enviar mensagens de teste.
                        </p>
                      </div>
                    )}
                  </div>
                    </>
                  )}
                </div>
              )}

              {activeSection === 'security' && (
                <div className="space-y-6">
                  <h3 className="text-lg font-bold text-slate-900 dark:text-white">Segurança</h3>
                  <div className="space-y-4">
                    <div className="space-y-1.5">
                      <label className="text-sm font-bold text-slate-700 dark:text-slate-200">Nova Senha</label>
                      <input
                        type="password"
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        className="w-full px-4 py-2.5 bg-slate-50 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-xl focus:ring-2 focus:ring-primary/20 outline-none dark:text-white"
                        placeholder="Mínimo 6 caracteres"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-sm font-bold text-slate-700 dark:text-slate-200">Confirmar Nova Senha</label>
                      <input
                        type="password"
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        className="w-full px-4 py-2.5 bg-slate-50 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-xl focus:ring-2 focus:ring-primary/20 outline-none dark:text-white"
                        placeholder="Repita a nova senha"
                      />
                    </div>
              <button
                onClick={async () => {
                  if (!newPassword || newPassword.length < 6 || isChangingPassword) {
                    if (!newPassword || newPassword.length < 6) toast.error('A senha deve ter pelo menos 6 caracteres');
                    return;
                  }
                  if (newPassword !== confirmPassword) {
                    toast.error('As senhas não coincidem');
                    return;
                  }

                  setIsChangingPassword(true);
                  try {
                    await changePassword(newPassword);
                    setNewPassword('');
                    setConfirmPassword('');
                    toast.success('Senha alterada com sucesso!');
                  } catch (error: any) {
                    toast.error(error.message || 'Erro ao alterar senha');
                  } finally {
                    setIsChangingPassword(false);
                  }
                }}
                disabled={isChangingPassword}
                aria-busy={isChangingPassword}
                className="inline-flex items-center justify-center gap-2 px-6 py-2.5 bg-slate-900 dark:bg-zinc-800 text-white rounded-xl text-sm font-bold hover:bg-slate-800 transition-all disabled:cursor-wait disabled:opacity-60"
              >
                {isChangingPassword && <MorphingInfinity className="size-4" aria-hidden="true" />}
                {isChangingPassword ? 'Alterando...' : 'Alterar Senha'}
              </button>
                  </div>
                </div>
              )}

              {activeSection === 'bot' && planAccess.features.whatsappGreeting && (
                <div className="space-y-6">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <div className="size-12 bg-primary/10 rounded-2xl flex items-center justify-center text-primary">
                        <Bot className="size-6" />
                      </div>
                      <div>
                        <h3 className="text-lg font-bold text-slate-900 dark:text-white">Bot de saudação do WhatsApp</h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400">Envia uma saudação automática e pode incluir o link do cardápio. Não conversa com o cliente.</p>
                      </div>
                    </div>
                    <label className="relative inline-flex items-center cursor-pointer">
                      <input
                        type="checkbox"
                        checked={botConfig?.bot_ativo ?? false}
                        aria-label="Ativar bot de saudação"
                        disabled={!botConfig || savingBot || savingBotToggle}
                        aria-busy={savingBotToggle}
                        onChange={async (e) => {
                          if (!botConfig || savingBot || savingBotToggle) return;
                          const newValue = e.target.checked;
                          setSavingBotToggle(true);
                          try {
                            const result = await saveBotConfig({ ...botConfig, bot_ativo: newValue });
                            if (!result.success) throw new Error(result.error || 'Erro ao salvar');
                            setBotConfig(prev => prev ? { ...prev, id: result.id, bot_ativo: newValue } : null);
                            toast.success(newValue ? 'Bot ativado!' : 'Bot desativado!');
                          } catch {
                            toast.error('Erro ao salvar. Tente novamente.');
                          } finally {
                            setSavingBotToggle(false);
                          }
                        }}
                        className="sr-only peer"
                      />
                      <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none peer-focus:ring-4 peer-focus:ring-primary/20 rounded-full peer dark:bg-zinc-800 peer-checked:after:translate-x-full rtl:peer-checked:after:-translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:start-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all dark:border-zinc-700 peer-checked:bg-primary"></div>
                      {savingBotToggle && <MorphingInfinity className="ms-3 size-4 text-primary" aria-hidden="true" />}
                      <span className={cn('text-sm font-bold text-slate-700 dark:text-slate-300', !savingBotToggle && 'ms-3')}>
                        {savingBotToggle ? 'Salvando...' : !botConfig ? 'Indisponível' : !botConfig.id ? 'Não configurado' : botConfig.bot_ativo ? 'Ativo' : 'Inativo'}
                      </span>
                    </label>
                  </div>

                  <p className="text-sm text-slate-600 dark:text-slate-400">
                    As mensagens de exemplo não são enviadas até você ativar o bot. Conecte o WhatsApp para usá-lo.{' '}
                    <button type="button" onClick={() => setActiveSection('notifications')} className="font-medium text-primary hover:underline">
                      Ver conexão do WhatsApp
                    </button>
                  </p>

                  {cardapioLink && (
                    <div className="p-4 bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800 rounded-xl">
                      <div className="flex items-start gap-3">
                        <Info className="size-5 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
                        <div>
                          <p className="text-sm font-bold text-blue-800 dark:text-blue-200">Link do Cardapio</p>
                          <p className="text-xs text-blue-600 dark:text-blue-400 mt-1">
                            Use <code className="bg-blue-100 dark:bg-blue-800 px-1 py-0.5 rounded">{'{LINK_CARDAPIO}'}</code> nas mensagens para inserir automaticamente:
                          </p>
                          <p className="text-xs text-blue-700 dark:text-blue-300 mt-1 font-mono break-all">{cardapioLink}</p>
                        </div>
                      </div>
                    </div>
                  )}

                  <div className="space-y-4">
                    <h4 className="text-sm font-bold text-slate-700 dark:text-slate-200">Mensagens de Saudacao</h4>
                    
                    {/* Mensagem 1 */}
                    <div className="p-4 bg-slate-50 dark:bg-zinc-800/50 rounded-xl space-y-3">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <span className="size-6 bg-primary text-white rounded-lg flex items-center justify-center text-xs font-bold">1</span>
                          <span className="text-sm font-bold text-slate-700 dark:text-slate-200">Saudacao Inicial</span>
                        </div>
                        <label className="relative inline-flex items-center cursor-pointer">
                          <input
                            type="checkbox"
                            checked={botConfig?.mensagem_1_ativa ?? true}
                            onChange={(e) => setBotConfig(prev => prev ? { ...prev, mensagem_1_ativa: e.target.checked } : null)}
                            className="sr-only peer"
                          />
                          <div className="w-9 h-5 bg-slate-200 peer-focus:outline-none rounded-full peer dark:bg-zinc-700 peer-checked:after:translate-x-full rtl:peer-checked:after:-translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:start-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all dark:border-zinc-600 peer-checked:bg-primary"></div>
                        </label>
                      </div>
                      <textarea
                        value={botConfig?.mensagem_1_texto ?? ''}
                        onChange={(e) => setBotConfig(prev => prev ? { ...prev, mensagem_1_texto: e.target.value } : null)}
                        placeholder="Ex: Ola! Bem-vindo(a) ao nosso estabelecimento!"
                        rows={2}
                        className="w-full px-4 py-2.5 bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 rounded-xl focus:ring-2 focus:ring-primary/20 outline-none text-sm dark:text-white resize-none"
                      />
                    </div>

                    {/* Mensagem 2 */}
                    <div className="p-4 bg-slate-50 dark:bg-zinc-800/50 rounded-xl space-y-3">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <span className="size-6 bg-primary text-white rounded-lg flex items-center justify-center text-xs font-bold">2</span>
                          <span className="text-sm font-bold text-slate-700 dark:text-slate-200">Apresentacao do Cardapio</span>
                        </div>
                        <label className="relative inline-flex items-center cursor-pointer">
                          <input
                            type="checkbox"
                            checked={botConfig?.mensagem_2_ativa ?? true}
                            onChange={(e) => setBotConfig(prev => prev ? { ...prev, mensagem_2_ativa: e.target.checked } : null)}
                            className="sr-only peer"
                          />
                          <div className="w-9 h-5 bg-slate-200 peer-focus:outline-none rounded-full peer dark:bg-zinc-700 peer-checked:after:translate-x-full rtl:peer-checked:after:-translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:start-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all dark:border-zinc-600 peer-checked:bg-primary"></div>
                        </label>
                      </div>
                      <textarea
                        value={botConfig?.mensagem_2_texto ?? ''}
                        onChange={(e) => setBotConfig(prev => prev ? { ...prev, mensagem_2_texto: e.target.value } : null)}
                        placeholder="Ex: Temos um cardapio digital completo para voce!"
                        rows={2}
                        className="w-full px-4 py-2.5 bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 rounded-xl focus:ring-2 focus:ring-primary/20 outline-none text-sm dark:text-white resize-none"
                      />
                    </div>

                    {/* Mensagem 3 */}
                    <div className="p-4 bg-slate-50 dark:bg-zinc-800/50 rounded-xl space-y-3">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <span className="size-6 bg-primary text-white rounded-lg flex items-center justify-center text-xs font-bold">3</span>
                          <span className="text-sm font-bold text-slate-700 dark:text-slate-200">Link do Cardapio</span>
                        </div>
                        <label className="relative inline-flex items-center cursor-pointer">
                          <input
                            type="checkbox"
                            checked={botConfig?.mensagem_3_ativa ?? true}
                            onChange={(e) => setBotConfig(prev => prev ? { ...prev, mensagem_3_ativa: e.target.checked } : null)}
                            className="sr-only peer"
                          />
                          <div className="w-9 h-5 bg-slate-200 peer-focus:outline-none rounded-full peer dark:bg-zinc-700 peer-checked:after:translate-x-full rtl:peer-checked:after:-translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:start-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all dark:border-zinc-600 peer-checked:bg-primary"></div>
                        </label>
                      </div>
                      <textarea
                        value={botConfig?.mensagem_3_texto ?? ''}
                        onChange={(e) => setBotConfig(prev => prev ? { ...prev, mensagem_3_texto: e.target.value } : null)}
                        placeholder="Ex: Acesse nosso cardapio: {LINK_CARDAPIO}"
                        rows={2}
                        className="w-full px-4 py-2.5 bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 rounded-xl focus:ring-2 focus:ring-primary/20 outline-none text-sm dark:text-white resize-none"
                      />
                    </div>
                  </div>

                  {/* Configuracoes Adicionais */}
                  <div className="space-y-4 pt-4 border-t border-slate-200 dark:border-zinc-800/60">
                    <h4 className="text-sm font-bold text-slate-700 dark:text-slate-200">Configuracoes Adicionais</h4>
                    
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div className="space-y-1.5">
                        <label className="text-sm font-bold text-slate-700 dark:text-slate-200">Delay entre mensagens (segundos)</label>
                        <input
                          type="number"
                          min={1}
                          max={10}
                          value={botConfig?.delay_entre_mensagens ?? 2}
                          onChange={(e) => setBotConfig(prev => prev ? { ...prev, delay_entre_mensagens: parseInt(e.target.value) || 2 } : null)}
                          className="w-full px-4 py-2.5 bg-slate-50 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-xl focus:ring-2 focus:ring-primary/20 outline-none dark:text-white"
                        />
                      </div>
                      
                      <div className="space-y-1.5">
                        <label className="text-sm font-bold text-slate-700 dark:text-slate-200">Respeitar horario de funcionamento</label>
                        <div className="flex items-center h-[42px]">
                          <label className="relative inline-flex items-center cursor-pointer">
                            <input
                              type="checkbox"
                              checked={botConfig?.respeitar_horario_funcionamento ?? false}
                              onChange={(e) => setBotConfig(prev => prev ? { ...prev, respeitar_horario_funcionamento: e.target.checked } : null)}
                              className="sr-only peer"
                            />
                            <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none peer-focus:ring-4 peer-focus:ring-primary/20 rounded-full peer dark:bg-zinc-800 peer-checked:after:translate-x-full rtl:peer-checked:after:-translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:start-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all dark:border-zinc-700 peer-checked:bg-primary"></div>
                            <span className="ms-3 text-sm text-slate-600 dark:text-slate-400">{botConfig?.respeitar_horario_funcionamento ? 'Sim' : 'Nao'}</span>
                          </label>
                        </div>
                      </div>
                    </div>

                    {botConfig?.respeitar_horario_funcionamento && (
                      <div className="p-4 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-xl space-y-3">
                        <div className="flex items-center gap-2">
                          <Clock className="size-4 text-amber-600 dark:text-amber-400" />
                          <span className="text-sm font-bold text-amber-800 dark:text-amber-200">Mensagem fora do horario</span>
                        </div>
                        <textarea
                          value={botConfig?.mensagem_fora_horario ?? ''}
                          onChange={(e) => setBotConfig(prev => prev ? { ...prev, mensagem_fora_horario: e.target.value } : null)}
                          placeholder="Ex: Ola! No momento estamos fechados. Acesse nosso cardapio: {LINK_CARDAPIO}"
                          rows={3}
                          className="w-full px-4 py-2.5 bg-white dark:bg-zinc-900 border border-amber-200 dark:border-amber-700 rounded-xl focus:ring-2 focus:ring-amber-500/20 outline-none text-sm dark:text-white resize-none"
                        />
                        <p className="text-xs text-amber-800 dark:text-amber-200">
                          Se deixar em branco, o bot não responde automaticamente enquanto a loja estiver fechada.
                        </p>
                      </div>
                    )}
                  </div>

                  <div className="p-4 bg-violet-50 dark:bg-violet-900/20 border border-violet-200 dark:border-violet-800 rounded-xl space-y-3">
                    <div>
                      <h4 className="text-sm font-bold text-violet-900 dark:text-violet-200">Testar saudação agora</h4>
                      <p className="text-xs text-violet-700 dark:text-violet-300 mt-1">
                        Envia as mensagens salvas pela instância desta loja sem consumir o intervalo de 1 hora.
                      </p>
                    </div>
                    <div className="flex flex-col sm:flex-row gap-3">
                      <input
                        type="tel"
                        inputMode="tel"
                        value={botTestPhone}
                        onChange={(e) => setBotTestPhone(e.target.value)}
                        placeholder="Número com DDD (ex.: 34999887766)"
                        aria-label="Número para testar a saudação"
                        className="flex-1 px-4 py-2.5 bg-white dark:bg-zinc-900 border border-violet-200 dark:border-violet-700 rounded-xl outline-none focus:ring-2 focus:ring-violet-500/20 text-sm dark:text-white"
                      />
                      <button
                        type="button"
                        onClick={async () => {
                          if (isTestingBotGreeting) return;
                          if (botTestPhone.replace(/\D/g, '').length < 10) {
                            toast.error('Informe um número válido com DDD.');
                            return;
                          }

                          setIsTestingBotGreeting(true);
                          try {
                            const result = await testBotGreeting(botTestPhone);
                            if (result.success) {
                              toast.success(`Teste enviado: ${result.sent} mensagem(ns) pela instância da loja.`);
                            } else {
                              toast.error(`Falha no teste (${result.sent}/${result.total}): ${result.error || 'Erro desconhecido'}`);
                            }
                          } catch (error: any) {
                            toast.error(`Erro ao testar saudação: ${error.message || 'Erro desconhecido'}`);
                          } finally {
                            setIsTestingBotGreeting(false);
                          }
                        }}
                        disabled={!botConfig?.bot_ativo || whatsappStatus !== 'connected' || isTestingBotGreeting || savingBotToggle || savingBot}
                        aria-busy={isTestingBotGreeting}
                        className="inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-violet-600 hover:bg-violet-700 text-white rounded-xl text-sm font-bold transition-colors disabled:opacity-50"
                      >
                        {isTestingBotGreeting && <MorphingInfinity className="size-4" aria-hidden="true" />}
                        {isTestingBotGreeting ? 'Enviando teste...' : 'Testar saudação'}
                      </button>
                    </div>
                    <p className="text-xs text-violet-700 dark:text-violet-300">
                      O teste usa a configuração salva e não altera o histórico do contato.
                    </p>
                  </div>

                  {/* Botao Salvar */}
                  <div className="flex justify-end pt-4">
                    <button
                onClick={async () => {
                  if (!botConfig || savingBot || savingBotToggle) return;
                  setSavingBot(true);
                  try {
                    const result = await saveBotConfig(botConfig);
                    if (result.success) {
                      setBotConfig(prev => prev ? { ...prev, id: result.id } : null);
                      toast.success('Configuracoes do bot salvas com sucesso!');
                    } else {
                      toast.error(result.error || 'Erro ao salvar configuracoes');
                    }
                  } catch {
                    toast.error('Erro ao salvar configuracoes');
                  } finally {
                    setSavingBot(false);
                  }
                }}
                      disabled={!botConfig || savingBot || savingBotToggle}
                      className="bg-primary hover:bg-primary/90 text-white px-6 py-2.5 rounded-xl text-sm font-bold flex items-center gap-2 shadow-lg shadow-primary/20 transition-all disabled:opacity-50"
                    >
                      {savingBot ? (
                        <>
                          <MorphingInfinity className="size-4" />
                          Salvando...
                        </>
                      ) : (
                        <>
                          <Save className="size-4" />
                          Salvar Configuracoes do Bot
                        </>
                      )}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
    </>
  );
}
