'use client';


import { MorphingInfinity } from '@/components/ui/morphing-infinity';
import { useEffect, useRef, useState } from 'react';
import { AdminListError } from '@/components/admin/admin-list-error';
import { adminSubscriptionStatus } from '@/lib/admin-subscription-metrics';
import dynamic from 'next/dynamic';
import { toast } from 'sonner';
import { getEmpresas, createEmpresa, updateEmpresa, uploadCompanyBrandAssetForAdmin, concederTrialGratuito, deleteEmpresa } from '@/app/actions/admin';
import { 
  Building2, Search, Plus, Edit2, Gift, ExternalLink, 
  ChevronLeft, ChevronRight, X, Check, AlertCircle, Trash2, QrCode, ImagePlus, Upload, LoaderCircle
} from 'lucide-react';
import QrCodeGenerator from '@/components/management/qr-code-generator';
import { isValidImageFile, processImage } from '@/lib/image-utils';

const ImageMenuImportModal = dynamic(() => import('@/components/menu/image-menu-import-modal'), {
  ssr: false,
});

interface Empresa {
  id: number;
  nome: string;
  nome_fantasia: string;
  razao_social?: string;
  slug: string;
  url_slug?: string;
  email: string;
  telefone_loja?: string | null;
  telefone?: string | null;
  whatsapp?: string | null;
  status: string;
  plano: string;
  assinatura_plano?: string;
  assinatura_status: string;
  planos?: string;
  plano_exibicao?: string;
  assinatura_valor?: string | number | null;
  conta_teste?: boolean;
  data_proxima_cobranca: string;
  created_at: string;
  config_logo?: string | null;
  config_banner?: string | null;
  logo?: string | null;
  banner?: string | null;
}

interface Pagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export default function EmpresasAdminPage() {
  const [empresas, setEmpresas] = useState<Empresa[]>([]);
  const [pagination, setPagination] = useState<Pagination | null>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [searchTimeout, setSearchTimeout] = useState<NodeJS.Timeout | null>(null);
  
  // Modais
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [showTrialModal, setShowTrialModal] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [showQrModal, setShowQrModal] = useState(false);
  const [importMenuEmpresa, setImportMenuEmpresa] = useState<Empresa | null>(null);
  const [selectedEmpresa, setSelectedEmpresa] = useState<Empresa | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [loadError, setLoadError] = useState('');
  const lastRequest = useRef({ page: 1, search: '' });
  const requestNumber = useRef(0);

  async function loadEmpresas(page: number, searchTerm = search) {
    const request = ++requestNumber.current;
    lastRequest.current = { page, search: searchTerm };
    setLoading(true);
    setLoadError('');
    try {
      const result = await getEmpresas(page, 20, searchTerm);
      if (request !== requestNumber.current) return;
      if (!result.success) throw new Error('Não foi possível carregar as empresas.');
      setEmpresas(result.empresas || []);
      setPagination(result.pagination || null);
    } catch {
      if (request !== requestNumber.current) return;
      setEmpresas([]);
      setPagination(null);
      setLoadError('Não foi possível carregar as empresas.');
    } finally {
      if (request === requestNumber.current) setLoading(false);
    }
  }

  useEffect(() => {
    const selected = new URLSearchParams(window.location.search).get('loja');
    const initialSearch = selected && /^[1-9][0-9]{0,9}$/.test(selected) ? `#${selected}` : '';
    setSearch(initialSearch);
    queueMicrotask(() => loadEmpresas(1, initialSearch));
  }, []);

  const handleSearch = (value: string) => {
    setSearch(value);
    requestNumber.current++;
    setLoading(true);
    setLoadError('');
    if (searchTimeout) clearTimeout(searchTimeout);
    const timeout = setTimeout(() => {
      loadEmpresas(1, value);
    }, 500);
    setSearchTimeout(timeout);
  };

  const openEditModal = (empresa: Empresa) => {
    setSelectedEmpresa(empresa);
    setShowEditModal(true);
  };

  const openTrialModal = (empresa: Empresa) => {
    setSelectedEmpresa(empresa);
    setShowTrialModal(true);
  };

  const openDeleteConfirm = (empresa: Empresa) => {
    setSelectedEmpresa(empresa);
    setShowDeleteConfirm(true);
  };

  const openQrModal = (empresa: Empresa) => {
    setSelectedEmpresa(empresa);
    setShowQrModal(true);
  };

  // Slug efetivo do cardapio publico. Se a coluna slug estiver vazia, deriva do
  // nome_fantasia igual ao resolvedor em getPublicMenu: LOWER(REPLACE(nome_fantasia,' ','-')).
  // Assim o QR/link aponta para /menu/sabor-perfeito em vez de /menu/empresa-25.
  const getMenuSlug = (empresa: Empresa): string => {
    if (empresa.slug && empresa.slug.trim()) return empresa.slug.trim();
    const base = empresa.nome_fantasia || empresa.nome || '';
    return base.trim().toLowerCase().replace(/ /g, '-');
  };

  const handleDelete = async () => {
    if (!selectedEmpresa) return;
    setDeleting(true);
    try {
      const result = await deleteEmpresa(selectedEmpresa.id);
      if (result.success) {
        setShowDeleteConfirm(false);
        setSelectedEmpresa(null);
        loadEmpresas(pagination?.page || 1);
      } else toast.error(result.error || 'Não foi possível excluir a empresa.');
    } catch {
      toast.error('Não foi possível concluir a exclusão. Atualize a lista antes de tentar novamente.');
    } finally {
      setDeleting(false);
    }
  };

  const formatDate = (date: string) => {
    if (!date) return '-';
    return new Date(date).toLocaleDateString('pt-BR');
  };

  const getTipoBadge = (empresa: Empresa) => empresa.conta_teste
    ? <span className="px-2 py-1 rounded-full text-xs bg-slate-500/10 text-slate-400">Conta teste</span>
    : null;

  const getStatusBadge = (empresa: Empresa) => {
    const result = adminSubscriptionStatus({status: empresa.assinatura_status, amount: empresa.assinatura_valor, expiry: empresa.data_proxima_cobranca});
    const colors = {neutral: 'bg-slate-500/10 text-slate-400', good: 'bg-green-500/10 text-green-400',
      warning: 'bg-yellow-500/10 text-yellow-400', bad: 'bg-red-500/10 text-red-400'};
    return <span className={`px-2 py-1 rounded-full text-xs ${colors[result.tone]}`}>{result.text}</span>;
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-white">Empresas</h1>
          <p className="text-slate-400 mt-1 text-sm sm:text-base">Gerencie todas as empresas do sistema</p>
        </div>
        <button
          onClick={() => setShowCreateModal(true)}
          className="flex items-center justify-center gap-2 bg-gradient-to-r from-orange-500 to-orange-600 hover:from-orange-600 hover:to-orange-700 text-white px-4 py-2.5 rounded-lg font-medium transition-all w-full sm:w-auto"
        >
          <Plus className="size-5" />
          <span>Nova Empresa</span>
        </button>
      </div>

      {/* Busca */}
      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-5 text-slate-500" />
        <input
          type="text"
          value={search}
          onChange={(e) => handleSearch(e.target.value)}
          placeholder="Buscar por nome, slug ou email..."
          className="w-full bg-[#111113] border border-[#27272a] rounded-lg pl-10 pr-4 py-3 text-white placeholder:text-slate-500 focus:outline-none focus:border-orange-500"
        />
      </div>

      {loadError && <AdminListError message={loadError} onRetry={() => loadEmpresas(lastRequest.current.page, lastRequest.current.search)} />}
      {!loadError && <>
      {/* Cards Mobile */}
      <div className="lg:hidden space-y-4">
        {loading ? (
          <div className="flex justify-center py-12">
            <MorphingInfinity className="size-8 text-orange-500" />
          </div>
        ) : empresas.length === 0 ? (
          <div className="text-center py-12 text-slate-400 bg-[#111113] border border-[#27272a] rounded-xl">
            Nenhuma empresa encontrada
          </div>
        ) : (
          empresas.map((empresa) => (
            <div key={empresa.id} className="bg-[#111113] border border-[#27272a] rounded-xl p-4 space-y-3">
              <div className="flex items-start justify-between">
                <div>
                  <p className="font-medium text-white">{empresa.nome_fantasia || empresa.nome}</p>
                  <p className="text-sm text-slate-400">{empresa.email || '-'}</p>
                </div>
                {getStatusBadge(empresa)}
              </div>
              <div className="flex flex-wrap gap-2 text-sm">
                {getTipoBadge(empresa)}
                <span className="px-2 py-1 rounded-full text-xs bg-blue-500/10 text-blue-400 uppercase">
                  {empresa.plano_exibicao || empresa.assinatura_plano || empresa.plano || 'Sem plano'}
                </span>
                {empresa.data_proxima_cobranca && (
                  <span className="text-slate-400">Vence: {formatDate(empresa.data_proxima_cobranca)}</span>
                )}
              </div>
              <div className="flex items-center gap-2 pt-2 border-t border-[#27272a]/50">
                <button
                  onClick={() => openEditModal(empresa)}
                  className="flex-1 flex items-center justify-center gap-2 px-3 py-2 bg-[#18181b] rounded-lg text-slate-300 hover:text-white transition-colors"
                >
                  <Edit2 className="size-4" />
                  <span className="text-sm">Editar</span>
                </button>
                <button
                  onClick={() => openTrialModal(empresa)}
                  className="flex-1 flex items-center justify-center gap-2 px-3 py-2 bg-green-500/10 rounded-lg text-green-400 hover:bg-green-500/20 transition-colors"
                >
                  <Gift className="size-4" />
                  <span className="text-sm">Trial</span>
                </button>
                <button
                  onClick={() => openQrModal(empresa)}
                  className="p-2 bg-violet-500/10 rounded-lg text-violet-400 hover:bg-violet-500/20 transition-colors"
                  title="QR Code do Cardapio"
                >
                  <QrCode className="size-4" />
                </button>
                <button
                  onClick={() => openDeleteConfirm(empresa)}
                  className="p-2 bg-red-500/10 rounded-lg text-red-400 hover:bg-red-500/20 transition-colors"
                >
                  <Trash2 className="size-4" />
                </button>
              </div>
              <button
                onClick={() => setImportMenuEmpresa(empresa)}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-orange-500/10 px-3 py-2 text-sm font-medium text-orange-300 transition-colors hover:bg-orange-500/20"
              >
                <ImagePlus className="size-4" />
                Gerenciar cardápio
              </button>
            </div>
          ))
        )}
      </div>

      {/* Tabela Desktop */}
      <div className="hidden lg:block bg-[#111113] border border-[#27272a] rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-[#09090b]">
              <tr>
                <th className="px-6 py-4 text-left text-xs font-medium text-slate-400 uppercase">Empresa</th>
                <th className="px-6 py-4 text-left text-xs font-medium text-slate-400 uppercase">Slug</th>
                <th className="px-6 py-4 text-left text-xs font-medium text-slate-400 uppercase">Plano</th>
                <th className="px-6 py-4 text-left text-xs font-medium text-slate-400 uppercase">Status</th>
                <th className="px-6 py-4 text-left text-xs font-medium text-slate-400 uppercase">Vencimento</th>
                <th className="px-6 py-4 text-left text-xs font-medium text-slate-400 uppercase">Acoes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#27272a]/50">
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-6 py-12 text-center text-slate-400">
                    <MorphingInfinity className="mx-auto size-8 text-orange-500" />
                  </td>
                </tr>
              ) : empresas.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-6 py-12 text-center text-slate-400">
                    Nenhuma empresa encontrada
                  </td>
                </tr>
              ) : (
                empresas.map((empresa) => (
                  <tr key={empresa.id} className="hover:bg-[#18181b]/50">
                    <td className="px-6 py-4">
                      <div>
                        <p className="font-medium text-white">{empresa.nome_fantasia || empresa.nome}</p>
                        <p className="text-sm text-slate-400">{empresa.email || '-'}</p>
                      </div>
                    </td>
                    <td className="px-6 py-4">
                      <span className="text-slate-300">{empresa.slug}</span>
                    </td>
                      <td className="px-6 py-4">
                        <span className="px-2 py-1 rounded-full text-xs bg-blue-500/10 text-blue-400 uppercase">
                          {empresa.plano_exibicao || empresa.assinatura_plano || empresa.plano || 'Sem plano'}
                        </span>
                      </td>
                    <td className="px-6 py-4">
                      <div className="flex flex-wrap items-center gap-2">
                        {getTipoBadge(empresa)}
                        {getStatusBadge(empresa)}
                      </div>
                    </td>
                    <td className="px-6 py-4 text-slate-300">
                      {formatDate(empresa.data_proxima_cobranca)}
                    </td>
                    <td className="px-6 py-4">
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => openEditModal(empresa)}
                          className="p-2 hover:bg-[#27272a] rounded-lg text-slate-400 hover:text-white transition-colors"
                          title="Editar"
                        >
                          <Edit2 className="size-4" />
                        </button>
                        <button
                          onClick={() => openTrialModal(empresa)}
                          className="p-2 hover:bg-green-500/10 rounded-lg text-slate-400 hover:text-green-400 transition-colors"
                          title="Conceder Trial"
                        >
                          <Gift className="size-4" />
                        </button>
                        <button
                          onClick={() => openQrModal(empresa)}
                          className="p-2 hover:bg-violet-500/10 rounded-lg text-slate-400 hover:text-violet-400 transition-colors"
                          title="QR Code do Cardapio"
                        >
                          <QrCode className="size-4" />
                        </button>
                        <button
                          onClick={() => setImportMenuEmpresa(empresa)}
                          className="p-2 hover:bg-orange-500/10 rounded-lg text-slate-400 hover:text-orange-300 transition-colors"
                          title="Gerenciar cardápio"
                        >
                          <ImagePlus className="size-4" />
                        </button>
                        <button
                          onClick={() => openDeleteConfirm(empresa)}
                          className="p-2 hover:bg-red-500/10 rounded-lg text-slate-400 hover:text-red-400 transition-colors"
                          title="Excluir Empresa"
                        >
                          <Trash2 className="size-4" />
                        </button>
                        <a
                          href={`/menu/${getMenuSlug(empresa)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="p-2 hover:bg-[#27272a] rounded-lg text-slate-400 hover:text-white transition-colors"
                          title="Ver Cardapio"
                        >
                          <ExternalLink className="size-4" />
                        </a>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Paginacao */}
        {pagination && pagination.totalPages > 1 && (
          <div className="px-6 py-4 border-t border-[#27272a] flex items-center justify-center">
            <div className="flex items-center gap-2">
              <button
                onClick={() => loadEmpresas(pagination.page - 1)}
                disabled={pagination.page <= 1}
                className="p-2 hover:bg-[#27272a] rounded-lg text-slate-400 hover:text-white disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <ChevronLeft className="size-5" />
              </button>
              <span className="text-slate-300 text-sm">
                {pagination.page} / {pagination.totalPages}
              </span>
              <button
                onClick={() => loadEmpresas(pagination.page + 1)}
                disabled={pagination.page >= pagination.totalPages}
                className="p-2 hover:bg-[#27272a] rounded-lg text-slate-400 hover:text-white disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <ChevronRight className="size-5" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Paginacao Mobile */}
      {pagination && pagination.totalPages > 1 && (
        <div className="lg:hidden flex items-center justify-center gap-4 py-4">
          <button
            onClick={() => loadEmpresas(pagination.page - 1)}
            disabled={pagination.page <= 1}
            className="p-2 bg-[#111113] border border-[#27272a] rounded-lg text-slate-400 hover:text-white disabled:opacity-50"
          >
            <ChevronLeft className="size-5" />
          </button>
          <span className="text-slate-300 text-sm">
            {pagination.page} / {pagination.totalPages}
          </span>
          <button
            onClick={() => loadEmpresas(pagination.page + 1)}
            disabled={pagination.page >= pagination.totalPages}
            className="p-2 bg-[#111113] border border-[#27272a] rounded-lg text-slate-400 hover:text-white disabled:opacity-50"
          >
            <ChevronRight className="size-5" />
          </button>
        </div>
      )}

      </>}

      {/* Modal Criar Empresa */}
      {showCreateModal && (
        <CreateEmpresaModal
          onClose={() => setShowCreateModal(false)}
          onSuccess={() => {
            setShowCreateModal(false);
            loadEmpresas(1);
          }}
        />
      )}

      {/* Modal Editar Empresa */}
      {showEditModal && selectedEmpresa && (
        <EditEmpresaModal
          empresa={selectedEmpresa}
          onClose={() => {
            setShowEditModal(false);
            setSelectedEmpresa(null);
          }}
          onSuccess={() => {
            setShowEditModal(false);
            setSelectedEmpresa(null);
            loadEmpresas(pagination?.page || 1);
          }}
        />
      )}

      {/* Modal Conceder Trial */}
      {showTrialModal && selectedEmpresa && (
        <TrialModal
          empresa={selectedEmpresa}
          onClose={() => {
            setShowTrialModal(false);
            setSelectedEmpresa(null);
          }}
          onSuccess={() => {
            setShowTrialModal(false);
            setSelectedEmpresa(null);
            loadEmpresas(pagination?.page || 1);
          }}
        />
      )}

      {/* Modal QR Code do Cardapio */}
      {showQrModal && selectedEmpresa && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-[#111113] border border-[#27272a] rounded-xl w-full max-w-lg max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between p-6 border-b border-[#27272a]">
              <h2 className="text-xl font-bold text-white">QR Code do Cardapio</h2>
              <button
                onClick={() => {
                  setShowQrModal(false);
                  setSelectedEmpresa(null);
                }}
                className="text-slate-400 hover:text-white"
              >
                <X className="size-6" />
              </button>
            </div>
            <div className="p-6">
              <QrCodeGenerator
                empresaId={selectedEmpresa.id}
                empresaNome={selectedEmpresa.nome_fantasia || selectedEmpresa.nome}
                slug={getMenuSlug(selectedEmpresa)}
              />
            </div>
          </div>
        </div>
      )}

      {importMenuEmpresa && (
        <ImageMenuImportModal
          isOpen={true}
          onClose={() => setImportMenuEmpresa(null)}
          empresaId={importMenuEmpresa.id}
          empresaNome={importMenuEmpresa.nome_fantasia || importMenuEmpresa.nome}
        />
      )}

      {/* Modal Confirmar Exclusao */}
      {showDeleteConfirm && selectedEmpresa && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-[#111113] border border-[#27272a] rounded-xl w-full max-w-md">
            <div className="p-6 text-center">
              <div className="size-16 bg-red-500/10 rounded-full flex items-center justify-center mx-auto mb-4">
                <Trash2 className="size-8 text-red-400" />
              </div>
              <h2 className="text-xl font-bold text-white mb-2">Excluir Empresa?</h2>
              <p className="text-slate-400 mb-6">
                Tem certeza que deseja excluir <strong className="text-white">{selectedEmpresa.nome_fantasia || selectedEmpresa.nome}</strong>? 
                Esta acao ira remover todos os dados da empresa, incluindo assinaturas e usuarios.
              </p>
              <div className="flex gap-3">
                <button
                  onClick={() => {
                    setShowDeleteConfirm(false);
                    setSelectedEmpresa(null);
                  }}
                  className="flex-1 px-4 py-3 border border-[#27272a] rounded-lg text-slate-300 hover:bg-[#27272a] transition-colors"
                >
                  Cancelar
                </button>
                <button
                  onClick={handleDelete}
                  disabled={deleting}
                  aria-busy={deleting}
                  className="inline-flex flex-1 items-center justify-center gap-2 bg-red-500 hover:bg-red-600 text-white px-4 py-3 rounded-lg font-medium transition-all disabled:opacity-50"
                >
                  {deleting && <MorphingInfinity className="size-4" aria-hidden="true" />}
                  {deleting ? 'Excluindo...' : 'Sim, Excluir'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// Modal Criar Empresa
function CreateEmpresaModal({ onClose, onSuccess }: { onClose: () => void; onSuccess: () => void }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [modoSenha, setModoSenha] = useState<'definir' | 'enviar_link'>('enviar_link');
  const [formData, setFormData] = useState({
    nome: '',
    nome_fantasia: '',
    email: '',
    telefone: '',
    plano: 'start',
    dias_trial: 30,
    senha: '',
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');

    // Validacoes
    if (!formData.email) {
      setError('Email e obrigatorio para criar a conta');
      setLoading(false);
      return;
    }

    if (modoSenha === 'definir' && !formData.senha) {
      setError('Defina uma senha para o usuario');
      setLoading(false);
      return;
    }

    if (modoSenha === 'enviar_link' && !formData.telefone) {
      setError('Telefone e obrigatorio para enviar o link de ativacao');
      setLoading(false);
      return;
    }

    try {
      const result = await createEmpresa({
        ...formData,
        senha: modoSenha === 'definir' ? formData.senha : undefined,
        enviar_link_ativacao: modoSenha === 'enviar_link',
      });
      if (result.success) onSuccess();
      else if ('empresaId' in result && result.empresaId) {
        toast.error(result.error || 'Conta criada; não foi possível confirmar o envio do link.');
        onSuccess();
      } else setError(result.error || 'Erro ao criar empresa');
    } catch {
      setError('Não foi possível confirmar a criação. Verifique a lista antes de tentar novamente.');
    } finally {
      setLoading(false);
    }
  };



  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div className="bg-[#111113] border border-[#27272a] rounded-xl w-full max-w-lg max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between p-6 border-b border-[#27272a]">
          <h2 className="text-xl font-bold text-white">Nova Empresa</h2>
          <button onClick={onClose} className="text-slate-400 hover:text-white">
            <X className="size-6" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {error && (
            <div className="bg-red-500/10 border border-red-500/30 rounded-lg p-3 text-red-400 text-sm flex items-center gap-2">
              <AlertCircle className="size-4" />
              {error}
            </div>
          )}

          <div>
            <label className="block text-sm font-medium text-slate-300 mb-2">Nome do Responsavel *</label>
            <input
              type="text"
              value={formData.nome}
              onChange={(e) => setFormData({ ...formData, nome: e.target.value })}
              placeholder="Ex: Joao Silva"
              className="w-full bg-[#09090b] border border-[#27272a] rounded-lg px-4 py-3 text-white focus:outline-none focus:border-orange-500"
              required
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-300 mb-2">Nome Fantasia</label>
            <input
              type="text"
              value={formData.nome_fantasia}
              onChange={(e) => setFormData({ ...formData, nome_fantasia: e.target.value })}
              className="w-full bg-[#09090b] border border-[#27272a] rounded-lg px-4 py-3 text-white focus:outline-none focus:border-orange-500"
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-slate-300 mb-2">Email</label>
              <input
                type="email"
                value={formData.email}
                onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                className="w-full bg-[#09090b] border border-[#27272a] rounded-lg px-4 py-3 text-white focus:outline-none focus:border-orange-500"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-300 mb-2">Telefone</label>
              <input
                type="text"
                value={formData.telefone}
                onChange={(e) => setFormData({ ...formData, telefone: e.target.value })}
                className="w-full bg-[#09090b] border border-[#27272a] rounded-lg px-4 py-3 text-white focus:outline-none focus:border-orange-500"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-slate-300 mb-2">Plano</label>
              <select
                value={formData.plano}
                onChange={(e) => setFormData({ ...formData, plano: e.target.value })}
                className="w-full bg-[#09090b] border border-[#27272a] rounded-lg px-4 py-3 text-white focus:outline-none focus:border-orange-500"
              >
                <option value="start">Start</option>
                <option value="pro">Pro</option>
                <option value="elite">Elite</option>
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-300 mb-2">Dias de Acesso</label>
              <input
                type="number"
                value={formData.dias_trial}
                onChange={(e) => setFormData({ ...formData, dias_trial: parseInt(e.target.value) })}
                className="w-full bg-[#09090b] border border-[#27272a] rounded-lg px-4 py-3 text-white focus:outline-none focus:border-orange-500"
                min="1"
              />
            </div>
          </div>

          {/* Modo de criacao de senha */}
          <div className="space-y-3 pt-2 border-t border-[#27272a]">
            <label className="block text-sm font-medium text-slate-300">Como definir a senha?</label>
            <div className="flex gap-4">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="radio"
                  name="modoSenha"
                  checked={modoSenha === 'enviar_link'}
                  onChange={() => setModoSenha('enviar_link')}
                  className="text-orange-500 focus:ring-orange-500"
                />
                <span className="text-sm text-slate-300">Enviar link de ativacao via WhatsApp</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="radio"
                  name="modoSenha"
                  checked={modoSenha === 'definir'}
                  onChange={() => setModoSenha('definir')}
                  className="text-orange-500 focus:ring-orange-500"
                />
                <span className="text-sm text-slate-300">Definir senha agora</span>
              </label>
            </div>

            {modoSenha === 'definir' && (
              <div>
                <label className="block text-sm font-medium text-slate-300 mb-2">Senha *</label>
                <input
                  type="password"
                  value={formData.senha}
                  onChange={(e) => setFormData({ ...formData, senha: e.target.value })}
                  placeholder="Digite a senha do usuario"
                  className="w-full bg-[#09090b] border border-[#27272a] rounded-lg px-4 py-3 text-white focus:outline-none focus:border-orange-500"
                />
              </div>
            )}

            {modoSenha === 'enviar_link' && (
              <p className="text-xs text-slate-500">
                Um link sera enviado via WhatsApp para o usuario definir sua propria senha.
                <br />
                <strong className="text-orange-400">Telefone e obrigatorio</strong> para esta opcao.
              </p>
            )}
          </div>

          <div className="flex gap-3 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 px-4 py-3 border border-[#27272a] rounded-lg text-slate-300 hover:bg-[#27272a] transition-colors"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={loading}
              aria-busy={loading}
              className="inline-flex flex-1 items-center justify-center gap-2 bg-gradient-to-r from-orange-500 to-orange-600 hover:from-orange-600 hover:to-orange-700 text-white px-4 py-3 rounded-lg font-medium transition-all disabled:opacity-50"
            >
              {loading && <MorphingInfinity className="size-4" aria-hidden="true" />}
              {loading ? 'Criando...' : 'Criar Empresa'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// Modal Editar Empresa
function EditEmpresaModal({ empresa, onClose, onSuccess }: { empresa: Empresa; onClose: () => void; onSuccess: () => void }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [logoUrl, setLogoUrl] = useState(empresa.config_logo || empresa.logo || '');
  const [bannerUrl, setBannerUrl] = useState(empresa.config_banner || empresa.banner || '');
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [uploadingBanner, setUploadingBanner] = useState(false);
  
  // Usa nome_fantasia como fallback principal ja que alguns registros nao tem campo 'nome'
  const [formData, setFormData] = useState({
    nome: empresa.nome_fantasia || empresa.nome || '',
    nome_fantasia: empresa.nome_fantasia || '',
    slug: empresa.slug || '',
    email: empresa.email || '',
    telefone: empresa.telefone_loja || empresa.telefone || empresa.whatsapp || '',
  });

  const handleBrandImageUpload = async (
    event: React.ChangeEvent<HTMLInputElement>,
    type: 'logo' | 'banner',
  ) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const setUploading = type === 'logo' ? setUploadingLogo : setUploadingBanner;
    setUploading(true);
    try {
      if (!isValidImageFile(file)) throw new Error('Use uma imagem JPG, PNG, WebP ou GIF de até 10 MB.');
      const processed = await processImage(file, type === 'logo'
        ? { maxWidth: 512, maxHeight: 512, quality: 0.85, format: 'jpeg' }
        : { maxWidth: 1200, maxHeight: 600, quality: 0.82, format: 'jpeg' });
      const payload = new FormData();
      payload.append('image', processed);
      const url = await uploadCompanyBrandAssetForAdmin(empresa.id, payload);
      if (url) {
        if (type === 'logo') setLogoUrl(url);
        else setBannerUrl(url);
      }
    } catch (uploadError) {
      toast.error(uploadError instanceof Error ? uploadError.message : 'Não foi possível enviar a imagem.');
    } finally {
      setUploading(false);
      event.target.value = '';
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');

    try {
      const { slug, ...details } = formData;
      const slugChanged = slug.trim() !== (empresa.slug || '').trim();
      const result = await updateEmpresa(empresa.id, {
        ...details,
        ...(slugChanged ? { slug } : {}),
        logo: logoUrl || null,
        banner: bannerUrl || null,
      });

      if (result.success) onSuccess();
      else setError(result.error || 'Erro ao atualizar empresa');
    } catch {
      setError('Não foi possível salvar. Tente novamente.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div className="bg-[#111113] border border-[#27272a] rounded-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between p-6 border-b border-[#27272a]">
          <h2 className="text-xl font-bold text-white">Editar Empresa</h2>
          <button onClick={onClose} className="text-slate-400 hover:text-white">
            <X className="size-6" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {error && (
            <div role="alert" className="bg-red-500/10 border border-red-500/30 rounded-lg p-3 text-red-400 text-sm">
              {error}
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="rounded-xl border border-[#27272a] bg-[#09090b] p-4">
              <div className="mb-3 flex items-center gap-3">
                <div className="relative size-16 overflow-hidden rounded-xl border border-[#27272a] bg-[#18181b]">
                  {logoUrl ? <img src={logoUrl} alt="Logo da empresa" className="size-full object-contain" /> : <div className="flex size-full items-center justify-center text-xs text-slate-500">Sem logo</div>}
                  {uploadingLogo && <div className="absolute inset-0 flex items-center justify-center bg-black/60"><LoaderCircle className="size-5 animate-spin text-white" /></div>}
                </div>
                <div className="min-w-0">
                  <p className="font-medium text-white">Logo</p>
                  <p className="text-xs text-slate-500">Imagem quadrada, até 10 MB</p>
                </div>
              </div>
              <div className="flex items-center gap-3">
                <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg bg-orange-500/10 px-3 py-2 text-xs font-semibold text-orange-300 hover:bg-orange-500/20">
                  <Upload className="size-4" /> {logoUrl ? 'Trocar logo' : 'Enviar logo'}
                  <input type="file" accept="image/jpeg,image/png,image/webp,image/gif" className="hidden" disabled={uploadingLogo || loading} onChange={(event) => void handleBrandImageUpload(event, 'logo')} />
                </label>
                {logoUrl && <button type="button" onClick={() => setLogoUrl('')} className="text-xs font-semibold text-red-400 hover:underline">Remover</button>}
              </div>
            </div>
            <div className="rounded-xl border border-[#27272a] bg-[#09090b] p-4">
              <div className="mb-3 flex items-center gap-3">
                <div className="relative h-16 flex-1 overflow-hidden rounded-xl border border-[#27272a] bg-[#18181b]">
                  {bannerUrl ? <img src={bannerUrl} alt="Banner da empresa" className="size-full object-cover" /> : <div className="flex size-full items-center justify-center text-xs text-slate-500">Sem banner</div>}
                  {uploadingBanner && <div className="absolute inset-0 flex items-center justify-center bg-black/60"><LoaderCircle className="size-5 animate-spin text-white" /></div>}
                </div>
                <div className="min-w-0">
                  <p className="font-medium text-white">Banner</p>
                  <p className="text-xs text-slate-500">Formato paisagem</p>
                </div>
              </div>
              <div className="flex items-center gap-3">
                <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg bg-orange-500/10 px-3 py-2 text-xs font-semibold text-orange-300 hover:bg-orange-500/20">
                  <Upload className="size-4" /> {bannerUrl ? 'Trocar banner' : 'Enviar banner'}
                  <input type="file" accept="image/jpeg,image/png,image/webp,image/gif" className="hidden" disabled={uploadingBanner || loading} onChange={(event) => void handleBrandImageUpload(event, 'banner')} />
                </label>
                {bannerUrl && <button type="button" onClick={() => setBannerUrl('')} className="text-xs font-semibold text-red-400 hover:underline">Remover</button>}
              </div>
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-300 mb-2">Nome</label>
            <input
              type="text"
              value={formData.nome}
              onChange={(e) => setFormData({ ...formData, nome: e.target.value })}
              className="w-full bg-[#09090b] border border-[#27272a] rounded-lg px-4 py-3 text-white focus:outline-none focus:border-orange-500"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-300 mb-2">Nome Fantasia</label>
            <input
              type="text"
              value={formData.nome_fantasia}
              onChange={(e) => setFormData({ ...formData, nome_fantasia: e.target.value })}
              className="w-full bg-[#09090b] border border-[#27272a] rounded-lg px-4 py-3 text-white focus:outline-none focus:border-orange-500"
            />
          </div>

          <div>
            <label htmlFor="empresa-menu-slug" className="block text-sm font-medium text-slate-300 mb-2">Endereço do cardápio (slug)</label>
            <input
              type="text"
              id="empresa-menu-slug"
              aria-describedby="empresa-menu-slug-ajuda"
              value={formData.slug}
              onChange={(e) => setFormData({ ...formData, slug: e.target.value })}
              className="w-full bg-[#09090b] border border-[#27272a] rounded-lg px-4 py-3 text-white focus:outline-none focus:border-orange-500"
            />
            <p id="empresa-menu-slug-ajuda" className="mt-2 text-xs text-slate-400">
              Ex.: minha-loja. Ao trocar um endereço personalizado, o anterior continua abrindo o cardápio desta loja.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-slate-300 mb-2">Email</label>
              <input
                type="email"
                value={formData.email}
                onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                className="w-full bg-[#09090b] border border-[#27272a] rounded-lg px-4 py-3 text-white focus:outline-none focus:border-orange-500"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-300 mb-2">Telefone</label>
              <input
                type="text"
                value={formData.telefone}
                onChange={(e) => setFormData({ ...formData, telefone: e.target.value })}
                className="w-full bg-[#09090b] border border-[#27272a] rounded-lg px-4 py-3 text-white focus:outline-none focus:border-orange-500"
              />
            </div>
          </div>

          <div className="flex gap-3 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 px-4 py-3 border border-[#27272a] rounded-lg text-slate-300 hover:bg-[#27272a] transition-colors"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={loading || uploadingLogo || uploadingBanner}
              aria-busy={loading || uploadingLogo || uploadingBanner}
              className="inline-flex flex-1 items-center justify-center gap-2 bg-gradient-to-r from-orange-500 to-orange-600 hover:from-orange-600 hover:to-orange-700 text-white px-4 py-3 rounded-lg font-medium transition-all disabled:opacity-50"
            >
              {loading && <MorphingInfinity className="size-4" aria-hidden="true" />}
              {loading ? 'Salvando...' : 'Salvar'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// Modal Conceder Trial
function TrialModal({ empresa, onClose, onSuccess }: { empresa: Empresa; onClose: () => void; onSuccess: () => void }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [dias, setDias] = useState(30);
  const [plano, setPlano] = useState(empresa.assinatura_plano || empresa.plano || 'start');
  const [baseDate] = useState(() => new Date());

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);

    setError('');
    try {
      const result = await concederTrialGratuito(empresa.id, dias, plano);
      if (result.success) onSuccess();
      else setError(result.error || 'Não foi possível conceder o acesso gratuito.');
    } catch {
      setError('Não foi possível concluir. Atualize a lista antes de tentar novamente.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div className="bg-[#111113] border border-[#27272a] rounded-xl w-full max-w-md">
        <div className="flex items-center justify-between p-6 border-b border-[#27272a]">
          <h2 className="text-xl font-bold text-white">Conceder Acesso Gratuito</h2>
          <button onClick={onClose} className="text-slate-400 hover:text-white">
            <X className="size-6" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {error && <p role="alert" className="text-red-400 text-sm">{error}</p>}
          <div className="bg-green-500/10 border border-green-500/30 rounded-lg p-4">
            <div className="flex items-center gap-3">
              <Gift className="size-6 text-green-400" />
              <div>
                <p className="text-white font-medium">{empresa.nome_fantasia || empresa.nome}</p>
                <p className="text-sm text-slate-400">Conceder acesso gratuito</p>
              </div>
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-300 mb-2">Plano</label>
            <select
              value={plano}
              onChange={(e) => setPlano(e.target.value)}
              className="w-full bg-[#09090b] border border-[#27272a] rounded-lg px-4 py-3 text-white focus:outline-none focus:border-orange-500"
            >
              <option value="parceria">Parceria</option>
              {!["parceria", "start", "pro", "elite"].includes(plano) && <option value={plano}>{plano}</option>}
              <option value="start">Start</option>
              <option value="pro">Pro</option>
              <option value="elite">Elite</option>
            </select>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-300 mb-2">Dias de Acesso</label>
            <input
              type="number"
              value={dias}
              onChange={(e) => setDias(parseInt(e.target.value))}
              className="w-full bg-[#09090b] border border-[#27272a] rounded-lg px-4 py-3 text-white focus:outline-none focus:border-orange-500"
              min="1"
            />
            <p className="text-xs text-slate-500 mt-1">
              Vencimento: {new Date(baseDate.getTime() + dias * 24 * 60 * 60 * 1000).toLocaleDateString('pt-BR')}
            </p>
          </div>

          <div className="flex gap-3 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 px-4 py-3 border border-[#27272a] rounded-lg text-slate-300 hover:bg-[#27272a] transition-colors"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={loading}
              aria-busy={loading}
              className="inline-flex flex-1 items-center justify-center gap-2 bg-gradient-to-r from-green-500 to-green-600 hover:from-green-600 hover:to-green-700 text-white px-4 py-3 rounded-lg font-medium transition-all disabled:opacity-50"
            >
              {loading && <MorphingInfinity className="size-4" aria-hidden="true" />}
              {loading ? 'Concedendo...' : 'Conceder Acesso'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
