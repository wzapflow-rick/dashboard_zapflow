'use client';

import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Lightbulb,
  Link as LinkIcon,
  Share2,
  Smartphone,
} from 'lucide-react';
import { motion } from 'motion/react';
import { getMyPublicMenuLink } from '@/app/actions/menu-disclosure';
import QRCodeLib from 'qrcode';
import { toast } from 'sonner';

export default function DisclosurePanel() {
  const [copied, setCopied] = React.useState(false);
  const [menu, setMenu] = useState<Awaited<ReturnType<typeof getMyPublicMenuLink>> | undefined>(undefined);
  const menuUrl = menu?.url || '';
  const empresaNome = menu?.nome || '';
  const [qr, setQr] = useState<{ url: string; image: string | null } | null>(null);
  const [qrAttempt, setQrAttempt] = useState(0);
  const [downloading, setDownloading] = useState(false);
  const currentQr = qr?.url === menuUrl ? qr : null;
  const qrDataUrl = currentQr?.image;
  const qrFailed = currentQr?.image === null;

  const retryQr = () => {
    setQr(null);
    setQrAttempt((attempt) => attempt + 1);
  };

  useEffect(() => {
    let active = true;
    getMyPublicMenuLink()
      .then((result) => { if (active) setMenu(result); })
      .catch(() => { if (active) setMenu(null); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!menuUrl) return;
    let active = true;
    QRCodeLib.toDataURL(menuUrl, {
      width: 480,
      margin: 4,
      color: { dark: '#1e1b4b', light: '#ffffff' },
    }).then((image) => {
      if (active) setQr({ url: menuUrl, image: image || null });
    }).catch(() => {
      if (active) setQr({ url: menuUrl, image: null });
    });
    return () => { active = false; };
  }, [menuUrl, qrAttempt]);

  const copyLink = async () => {
    if (!menuUrl) return;
    try {
      await navigator.clipboard.writeText(menuUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error('Não foi possível copiar. Selecione o link para copiar manualmente.');
    }
  };

  const downloadPdf = async () => {
    if (!qrDataUrl || downloading) return;
    setDownloading(true);
    try {
      const { default: jsPDF } = await import('jspdf');
      const doc = new jsPDF({
        orientation: 'portrait',
        unit: 'mm',
        format: 'a5'
      });

      const pageWidth = doc.internal.pageSize.getWidth();
      const centerX = pageWidth / 2;

      doc.setFontSize(24);
      doc.setFont('helvetica', 'bold');
      doc.text(empresaNome, centerX, 30, { align: 'center' });

      doc.setFontSize(12);
      doc.setFont('helvetica', 'normal');
      doc.text('Escaneie para ver o cardápio', centerX, 40, { align: 'center' });

      const qrSize = 80;
      doc.addImage(qrDataUrl, 'PNG', centerX - qrSize / 2, 50, qrSize, qrSize);

      doc.setFontSize(10);
      doc.setTextColor(100);
      doc.text(menuUrl, centerX, 145, { align: 'center', maxWidth: pageWidth - 24 });

      doc.setFontSize(8);
      doc.text('Powered by ZapFlash', centerX, 175, { align: 'center' });

      doc.save(`${empresaNome.replace(/\s+/g, '-')}-cardapio-qr.pdf`);
      toast.success('PDF baixado com sucesso!');
    } catch (error) {
      console.error('Erro ao gerar PDF:', error);
      toast.error('Erro ao gerar PDF. Tente novamente.');
    } finally {
      setDownloading(false);
    }
  };

  const displayUrl = menuUrl.replace(/^https?:\/\//, '');

  return (
    <div className="flex flex-col gap-8">
          <header>
            <h2 className="text-2xl font-bold text-slate-900 dark:text-white">Divulgação do cardápio</h2>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">Compartilhe seu cardápio digital e atraia mais clientes.</p>
          </header>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
            {/* Share Link */}
            <motion.div
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              className="bg-white dark:bg-zinc-900 p-8 rounded-2xl border border-slate-200 dark:border-zinc-800/60 shadow-sm space-y-6"
            >
              <div className="flex items-center gap-3">
                <div className="size-11 bg-violet-100 dark:bg-violet-900/30 rounded-xl flex items-center justify-center text-violet-600 dark:text-violet-400">
                  <LinkIcon className="size-5" />
                </div>
                <div>
                  <h3 className="font-bold text-lg dark:text-white">Seu Link do Cardápio</h3>
                  <p className="text-sm text-slate-500 dark:text-slate-400">Compartilhe nas redes sociais e no WhatsApp</p>
                </div>
              </div>

              <div className="flex gap-2">
                <div className="flex-1 bg-slate-50 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-xl px-4 py-3 text-sm font-mono text-slate-600 dark:text-slate-300 flex items-center truncate">
                  {displayUrl || (menu === undefined ? 'Carregando...' : 'Link do cardápio indisponível.')}
                </div>
                <button
                  onClick={copyLink}
                  disabled={!menuUrl}
                  className="px-5 bg-violet-600 text-white font-bold rounded-xl hover:bg-violet-700 transition-all flex items-center gap-2 disabled:opacity-50"
                >
                  {copied ? <Check className="size-5" /> : <Copy className="size-5" />}
                  {copied ? 'Copiado!' : 'Copiar'}
                </button>
              </div>

              <div className="flex gap-3">
                <a
                  href={menuUrl || undefined}
                  aria-disabled={!menuUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex-1 flex items-center justify-center gap-2 py-3 border-2 border-violet-200 dark:border-violet-700 text-violet-700 dark:text-violet-300 font-bold rounded-xl hover:bg-violet-50 dark:hover:bg-violet-900/20 transition-all text-sm"
                >
                  <ExternalLink className="size-4" />
                  Visualizar Cardápio
                </a>
                <a
                  href={menuUrl ? `https://wa.me/?text=${encodeURIComponent(`🍽️ Veja nosso cardápio e faça seu pedido: ${menuUrl}`)}` : undefined}
                  aria-disabled={!menuUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex-1 flex items-center justify-center gap-2 py-3 bg-green-500 text-white font-bold rounded-xl hover:bg-green-600 transition-all text-sm"
                >
                  <Share2 className="size-4" />
                  Compartilhar
                </a>
              </div>
            </motion.div>

            {/* QR Code */}
            <motion.div
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.1 }}
              className="bg-white dark:bg-zinc-900 p-8 rounded-2xl border border-slate-200 dark:border-zinc-800/60 shadow-sm flex flex-col md:flex-row gap-8 items-center"
            >
              <div className="size-44 bg-white rounded-2xl border-2 border-slate-200 dark:border-zinc-700 flex items-center justify-center shrink-0 p-2">
                {qrDataUrl ? (
                  // Mesma imagem usada no PDF.
                  <img src={qrDataUrl} alt="QR Code do cardápio" className="w-full h-full" width={176} height={176} />
                ) : menuUrl && !qrFailed ? (
                  <p role="status" className="self-center text-center text-sm text-slate-600">Gerando QR Code...</p>
                ) : null}
              </div>
              <div className="space-y-4 text-center md:text-left flex-1">
                <div className="flex items-center gap-2 text-slate-900 dark:text-white">
                  <Smartphone className="size-5 text-violet-500 dark:text-violet-400" />
                  <h3 className="font-bold text-lg">QR Code para Mesas</h3>
                </div>
                <p className="text-slate-500 dark:text-slate-400 text-sm leading-relaxed">
                  Imprima e coloque em suas mesas ou balcão para que clientes acessem seu cardápio instantaneamente pelo celular.
                </p>
                {qrFailed && (
                  <div>
                    <p role="alert" className="text-sm text-red-700 dark:text-red-300">Não foi possível gerar o QR Code.</p>
                    <button type="button" onClick={retryQr} className="mt-2 text-sm font-semibold underline">
                      Tentar gerar novamente
                    </button>
                  </div>
                )}
                <button
                  onClick={downloadPdf}
                  disabled={!qrDataUrl || downloading}
                  aria-busy={downloading}
                  className="w-full md:w-auto flex items-center justify-center gap-2 px-4 py-3 bg-violet-500 hover:bg-violet-600 text-white font-bold rounded-xl transition-all disabled:opacity-50"
                >
                  <Download className="size-5" />
                  {downloading ? 'Preparando PDF...' : 'Baixar PDF para Impressão'}
                </button>
              </div>
            </motion.div>
          </div>

          {/* Dicas */}
          <div className="rounded-2xl bg-gradient-to-r from-violet-600 to-purple-600 p-8 text-white">
            <div className="flex items-center gap-2">
              <Lightbulb aria-hidden="true" className="size-5" />
              <h3 className="text-xl font-bold">Dicas para aumentar suas vendas</h3>
            </div>
            <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-3">
              {[
                { title: 'Instagram', tip: 'Coloque o link do cardápio na bio do seu perfil.' },
                { title: 'Status do WhatsApp', tip: 'Poste o link e uma foto de um produto todo dia.' },
                { title: 'Google Maps', tip: 'Adicione o link do cardápio no seu perfil do Google.' },
              ].map((d) => (
                <div key={d.title} className="bg-white/10 rounded-xl p-4">
                  <h4 className="font-bold mb-1">{d.title}</h4>
                  <p className="text-sm text-white/80">{d.tip}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
  );
}
