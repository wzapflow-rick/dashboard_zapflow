'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import Link from 'next/link';
import { AlertCircle, ArrowDownToLine, ChefHat, Package, Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import {
  adjustInsumo, deleteInsumo, getInsumosForManagement, getReceitaDoProduto, saveReceitaDoProduto, upsertInsumo,
  type Insumo,
} from '@/app/actions/insumos';
import { getProducts } from '@/app/actions/products';

const card = 'rounded-2xl border border-slate-200 bg-white dark:border-zinc-800 dark:bg-zinc-900';
const input = 'mt-1 min-h-11 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-base text-slate-950 focus:outline-none focus:ring-2 focus:ring-primary dark:border-zinc-700 dark:bg-zinc-950 dark:text-white';
const primary = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50';
const secondary = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm font-semibold hover:bg-slate-50 disabled:opacity-50 dark:border-zinc-700 dark:hover:bg-zinc-800';
const muted = 'text-sm text-slate-600 dark:text-zinc-400';
const units: Record<string, string> = { UN: 'Unidade (un)', KG: 'Quilo (kg)', G: 'Grama (g)', L: 'Litro (L)', ML: 'Mililitro (ml)', CX: 'Caixa (cx)', PCT: 'Pacote (pct)' };
const formatQty = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 6 });
const formatCost = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 6 });
const qty = (value: number | string) => formatQty.format(Number(value));
const showUnit = (unit: string) => unit === 'L' ? 'L' : (unit || 'un').toLowerCase();
type ManagedInsumo = Insumo & { quantidade_disponivel?: number; quantidade_reservada?: number };
const available = (item: ManagedInsumo) => item.quantidade_disponivel ?? item.quantidade_atual;
const status = (item: ManagedInsumo) => Number(available(item)) <= 0 ? 'Sem estoque' : Number(available(item)) <= Number(item.estoque_minimo) ? 'Estoque baixo' : 'Em dia';
const needsStock = (item: ManagedInsumo) => status(item) !== 'Em dia';
const normalize = (text: string) => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

function parseDecimal(value: FormDataEntryValue | string | null, optional = false, precision = 2) {
  const text = String(value ?? '').trim();
  if (!text && optional) return 0;
  if (!/^\d+(?:[.,]\d+)?$/.test(text) || (text.split(/[.,]/)[1]?.length ?? 0) > precision) return NaN;
  return Number(text.replace(',', '.'));
}

function Dialog({ title, busy, onClose, children }: { title: string; busy: boolean; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return <dialog ref={ref} aria-labelledby="insumos-dialog-title" onCancel={e => { e.preventDefault(); if (!busy) onClose(); }}
    className="fixed inset-x-0 bottom-0 top-auto m-0 max-h-[90dvh] w-full max-w-none overflow-auto rounded-t-2xl border border-slate-200 bg-white p-0 text-slate-950 shadow-xl backdrop:bg-black/50 sm:inset-0 sm:m-auto sm:w-[min(32rem,calc(100%-2rem))] sm:rounded-2xl dark:border-zinc-700 dark:bg-zinc-900 dark:text-white">
    <div className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-200 bg-white px-4 py-3 dark:border-zinc-800 dark:bg-zinc-900">
      <h2 id="insumos-dialog-title" className="text-lg font-bold">{title}</h2>
      <button type="button" aria-label="Fechar" disabled={busy} onClick={onClose} className="rounded-lg p-2 hover:bg-slate-100 dark:hover:bg-zinc-800"><X className="size-5" /></button>
    </div>
    <div className="space-y-4 p-4 pb-6 sm:p-5">{children}</div>
  </dialog>;
}

type View = { kind: 'create' } | { kind: 'edit' | 'stock' | 'delete'; item: ManagedInsumo } | { kind: 'recipe' };
type ProductOption = { id: string | number; nome: string };
type RecipeRow = { id: number; amount: string };

export default function InsumosManagement({ automationEnabled = null }: { automationEnabled?: boolean | null } = {}) {
  const [items, setItems] = useState<ManagedInsumo[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [search, setSearch] = useState('');
  const [onlyLow, setOnlyLow] = useState(false);
  const [view, setView] = useState<View | null>(null);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [error, setError] = useState('');
  const [mode, setMode] = useState<'entrada' | 'ajuste'>('entrada');
  const [amount, setAmount] = useState('');

  const fetchStock = useCallback(async () => {
    setLoading(true);
    setLoadFailed(false);
    try { setItems(await getInsumosForManagement()); }
    catch { setLoadFailed(true); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { queueMicrotask(() => void fetchStock()); }, [fetchStock]);

  function open(next: View) {
    setError('');
    setAmount('');
    setMode('entrada');
    setView(next);
  }

  function saveRow(saved: ManagedInsumo) {
    setItems(previous => previous.some(item => Number(item.id) === Number(saved.id))
      ? previous.map(item => Number(item.id) === Number(saved.id) ? saved : item)
      : [saved, ...previous]);
  }

  async function reloadLedger() {
    if (automationEnabled !== true) return;
    try { setItems(await getInsumosForManagement()); }
    catch { /* Preserve the completed action, without guessing reserved stock. */ }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!view || view.kind === 'recipe' || pending.current) return;
    const data = new FormData(event.currentTarget);
    setError('');
    pending.current = true;
    setBusy(true);
    try {
      if (view.kind === 'delete') {
        await deleteInsumo(view.item.id);
        setItems(previous => previous.filter(item => Number(item.id) !== Number(view.item.id)));
        toast.success('Insumo excluído.');
      } else if (view.kind === 'stock') {
        const value = parseDecimal(amount);
        if (!Number.isFinite(value) || (mode === 'entrada' && value <= 0)) {
          setError(mode === 'entrada' ? 'Digite uma quantidade maior que zero, com até duas casas decimais.' : 'Digite o saldo contado, com até duas casas decimais.');
          return;
        }
        const saved = await adjustInsumo(Number(view.item.id), value, mode, Number(view.item.quantidade_atual));
        saveRow(saved);
        await reloadLedger();
        toast.success(mode === 'entrada' ? 'Entrada registrada.' : 'Saldo corrigido.');
      } else {
        const nome = String(data.get('nome') ?? '').trim();
        const current = view.kind === 'edit' ? Number(view.item.quantidade_atual) : parseDecimal(data.get('initial'), true);
        const minimum = parseDecimal(data.get('minimum'), true);
        const cost = parseDecimal(data.get('cost'), true, 6);
        if (nome.length < 2 || ![current, minimum, cost].every(Number.isFinite)) {
          setError('Confira o nome e os números. Quantidades aceitam até duas casas decimais.');
          return;
        }
        const saved = await upsertInsumo({
          ...(view.kind === 'edit' ? { id: Number(view.item.id) } : {}),
          nome, quantidade_atual: current, unidade_medida: String(data.get('unit')),
          estoque_minimo: minimum, custo_por_unidade: cost,
        });
        saveRow(saved);
        await reloadLedger();
        toast.success(view.kind === 'create' ? 'Insumo cadastrado.' : 'Insumo atualizado.');
      }
      setView(null);
    } catch {
      if (view.kind === 'stock' && mode === 'ajuste') {
        setError('Não foi possível corrigir. O saldo pode ter mudado. Confira o saldo atualizado antes de tentar de novo.');
        try {
          const updated = (await getInsumosForManagement()).find(item => Number(item.id) === Number(view.item.id));
          if (updated) {
            saveRow(updated);
            setView({ kind: 'stock', item: updated });
          }
        } catch { /* Keep the original feedback and form open. */ }
      } else {
        setError(view.kind === 'delete' ? 'Não foi possível excluir. Insumos usados em receitas ou com movimentações não podem ser excluídos.' :
          'Não foi possível salvar. Confira os dados e tente novamente.');
      }
    } finally { pending.current = false; setBusy(false); }
  }

  const lowCount = items.filter(needsStock).length;
  const filtered = items.filter(item => (!onlyLow || needsStock(item)) && normalize(item.nome).includes(normalize(search.trim())))
    .sort((a, b) => Number(needsStock(b)) - Number(needsStock(a)) || a.nome.localeCompare(b.nome, 'pt-BR'));
  const item = view && 'item' in view ? view.item : null;
  const title = view?.kind === 'create' ? 'Cadastrar insumo' : view?.kind === 'edit' ? 'Editar insumo' :
    view?.kind === 'delete' ? 'Excluir insumo' : 'Atualizar estoque';
  const numberValue = parseDecimal(amount);
  const unit = item ? showUnit(item.unidade_medida) : '';

  return <div className="space-y-5 pb-6 text-slate-950 dark:text-white">
    <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Estoque de insumos</h1>
        <p className={muted}>Veja o que está acabando e registre o que entrou no estoque.</p>
      </div>
      <button type="button" className={primary} onClick={() => open({ kind: 'create' })}><Plus className="size-4" /> Cadastrar insumo</button>
    </header>

    <div className={card + ' flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between'}>
      <div>
        <p className="text-sm font-semibold">{automationEnabled === true ? 'Baixa automática ligada' : automationEnabled === false ? 'Baixa automática desligada' : 'Baixa automática'}</p>
        <p className={muted}>{automationEnabled === true
          ? 'Pedidos usam o saldo disponível. O saldo reservado já está comprometido com outros pedidos.'
          : automationEnabled === false
            ? 'Você pode preparar o estoque e as receitas sem afetar os pedidos. Ligue só depois de conferir os saldos.'
            : 'Confira nas configurações se os pedidos atualizam o estoque.'}</p>
      </div>
      <Link href="/dashboard/settings?section=generalRules" className={secondary + ' shrink-0'}>Regras de estoque</Link>
    </div>

    <section aria-label="Estoque atual" className={card}>
      <div className="space-y-3 border-b border-slate-200 p-3 sm:p-4 dark:border-zinc-800">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap gap-2">
            <button type="button" aria-pressed={!onlyLow} onClick={() => setOnlyLow(false)}
              className={secondary + (!onlyLow ? ' ring-1 ring-primary' : '')}>Todos{!loading && !loadFailed ? ' · ' + items.length : ''}</button>
            <button type="button" aria-pressed={onlyLow} onClick={() => setOnlyLow(true)}
              className={secondary + (onlyLow ? ' ring-1 ring-primary' : '')}>Precisam de reposição{!loading && !loadFailed ? ' · ' + lowCount : ''}</button>
          </div>
          <div className="relative sm:w-60">
            <Search aria-hidden className="pointer-events-none absolute left-3 top-3.5 size-4 text-slate-500" />
            <input type="search" aria-label="Buscar insumo" placeholder="Buscar insumo" value={search} onChange={e => setSearch(e.target.value)} className={input + ' mt-0 pl-9'} />
          </div>
        </div>
      </div>

      {loading ? <p role="status" className={muted + ' p-6 text-center'}>Carregando estoque…</p> :
        loadFailed ? <div role="alert" className="space-y-3 p-6 text-center"><p>Não foi possível carregar o estoque.</p><button type="button" className={secondary} onClick={() => void fetchStock()}>Tentar novamente</button></div> :
        !filtered.length ? <div className="space-y-3 p-6 text-center sm:p-10">
          <Package aria-hidden className="mx-auto size-7 text-slate-400" />
          <p className="font-semibold">{!items.length ? 'Nenhum insumo cadastrado' : search.trim() ? 'Nenhum insumo encontrado' : 'Nenhum insumo precisa de reposição'}</p>
          {!items.length && <p className={muted}>Cadastre um ingrediente ou embalagem, como muçarela ou caixa de pizza.</p>}
        </div> :
        <ul className="divide-y divide-slate-200 dark:divide-zinc-800">
          {filtered.map(entry => {
            const state = status(entry);
            return <li key={entry.id} className="flex flex-col gap-3 p-3.5 sm:flex-row sm:items-center sm:justify-between sm:p-4">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <h2 className="break-words font-semibold">{entry.nome}</h2>
                  <span className={'rounded-full px-2 py-0.5 text-xs font-semibold ' + (state === 'Sem estoque' ? 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-200' : state === 'Estoque baixo' ? 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200' : 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200')}>{state}</span>
                </div>
                {entry.quantidade_disponivel !== undefined && entry.quantidade_reservada !== undefined
                  ? <div className={muted + ' mt-1 flex flex-wrap gap-x-3 gap-y-1'}>
                      <span className="font-semibold text-slate-950 dark:text-white">Disponível: {qty(entry.quantidade_disponivel)} {showUnit(entry.unidade_medida)}</span>
                      <span>Físico: {qty(entry.quantidade_atual)} {showUnit(entry.unidade_medida)}</span>
                      <span>Reservado: {qty(entry.quantidade_reservada)} {showUnit(entry.unidade_medida)}</span>
                    </div>
                  : <p className={muted + ' mt-1'}><span className="font-semibold text-slate-950 dark:text-white">{qty(entry.quantidade_atual)} {showUnit(entry.unidade_medida)}</span> {automationEnabled === true ? 'de saldo físico' : 'em estoque'}</p>}
                {(Number(entry.estoque_minimo) > 0 || Number(entry.custo_por_unidade) > 0) && <p className={muted + ' mt-0.5 flex flex-wrap gap-x-3'}>
                  {Number(entry.estoque_minimo) > 0 && <span>Mínimo: {qty(entry.estoque_minimo)} {showUnit(entry.unidade_medida)}</span>}
                  {Number(entry.custo_por_unidade) > 0 && <span>{formatCost.format(Number(entry.custo_por_unidade))}/{showUnit(entry.unidade_medida)}</span>}
                </p>}
              </div>
              <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 sm:flex sm:shrink-0">
                <button type="button" aria-label={'Atualizar estoque de ' + entry.nome} className={secondary} onClick={() => open({ kind: 'stock', item: entry })}><ArrowDownToLine className="size-4" /> Atualizar estoque</button>
                <button type="button" aria-label={'Editar ' + entry.nome} className={secondary} onClick={() => open({ kind: 'edit', item: entry })}><Pencil className="size-4" /> Editar</button>
              </div>
            </li>;
          })}
        </ul>}
    </section>

    <section className={card + ' flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between'}>
      <div><h2 className="flex items-center gap-2 font-semibold"><ChefHat className="size-5 text-primary" /> Receitas dos produtos</h2>
        <p className={muted + ' mt-1'}>Informe quanto de cada insumo é usado em uma unidade do produto.</p></div>
      <button type="button" className={secondary} disabled={loading || loadFailed || !items.length} onClick={() => open({ kind: 'recipe' })}>Configurar receita</button>
    </section>

    {view?.kind === 'recipe' && <RecipeDialog items={items} onClose={() => setView(null)} />}
    {view && view.kind !== 'recipe' && <Dialog key={view.kind} title={title} busy={busy} onClose={() => setView(null)}>
      <form className="space-y-4" onSubmit={submit}>
        {view.kind === 'stock' && item ? <>
          <p className={muted}><strong className="text-slate-950 dark:text-white">{item.nome}</strong> · Saldo físico: {qty(item.quantidade_atual)} {unit}</p>
          <fieldset>
            <legend className="mb-2 text-sm font-semibold">O que você quer fazer?</legend>
            <div className="grid grid-cols-2 gap-2">
              <label className={secondary + ' cursor-pointer has-[:checked]:ring-1 has-[:checked]:ring-primary'}><input type="radio" name="mode" checked={mode === 'entrada'} onChange={() => { setMode('entrada'); setAmount(''); setError(''); }} disabled={busy} /> Somar entrada</label>
              <label className={secondary + ' cursor-pointer has-[:checked]:ring-1 has-[:checked]:ring-primary'}><input type="radio" name="mode" checked={mode === 'ajuste'} onChange={() => { setMode('ajuste'); setAmount(''); setError(''); }} disabled={busy} /> Corrigir saldo</label>
            </div>
          </fieldset>
          <label className="block text-sm font-semibold">{mode === 'entrada' ? 'Quanto chegou' : 'Quanto você contou'} ({unit})
            <input required inputMode="decimal" placeholder={mode === 'entrada' ? 'Ex.: 2,5' : 'Ex.: 10'} value={amount} onChange={e => setAmount(e.target.value)} className={input} />
          </label>
          <p className={muted}>{Number.isFinite(numberValue) ? 'Saldo físico previsto: ' + qty((mode === 'entrada' ? Number(item.quantidade_atual) : 0) + numberValue) + ' ' + unit :
            mode === 'entrada' ? 'A quantidade será somada ao estoque atual.' : 'Use quando a contagem física for diferente do painel.'} Até duas casas decimais.</p>
        </> : view.kind === 'delete' && item ? <p>Excluir <strong>{item.nome}</strong>? Esta ação não pode ser desfeita.</p> : <>
          <label className="block text-sm font-semibold">Nome do insumo<input name="nome" required minLength={2} maxLength={150} placeholder="Ex.: Muçarela" defaultValue={item?.nome} className={input} /></label>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {item ? <label className="block text-sm font-semibold">Unidade de medida
              <input name="unit" type="hidden" value={item.unidade_medida} />
              <input readOnly type="text" value={units[item.unidade_medida] || item.unidade_medida} className={input + ' bg-slate-50 dark:bg-zinc-800'} />
              <span className={muted}>A unidade fica fixa para manter saldo e receitas corretos.</span>
            </label> : <label className="block text-sm font-semibold">Unidade de medida<select name="unit" className={input} defaultValue="UN">
              {Object.entries(units).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select></label>}
            {!item && <label className="block text-sm font-semibold">Já tem em estoque? <span className={muted}>(opcional)</span><input name="initial" inputMode="decimal" placeholder="0" className={input} /></label>}
          </div>
          {!item && <p className={muted}>Quantidades aceitam até duas casas decimais. Se precisar medir em gramas ou mililitros, escolha g ou ml já no cadastro.</p>}
          <details open={item ? true : undefined} className="rounded-lg border border-slate-200 p-3 dark:border-zinc-800">
            <summary className="cursor-pointer text-sm font-semibold">Alerta de estoque e custo <span className={muted}>(opcional)</span></summary>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <label className="block text-sm font-semibold">Avisar quando chegar a<input name="minimum" inputMode="decimal" defaultValue={item ? String(Number(item.estoque_minimo)).replace('.', ',') : ''} placeholder="0" className={input} /></label>
              <label className="block text-sm font-semibold">Custo por unidade (R$)<input name="cost" inputMode="decimal" defaultValue={item ? String(Number(item.custo_por_unidade)).replace('.', ',') : ''} placeholder="0,00" className={input} /></label>
            </div>
          </details>
        </>}
        {error && <p role="alert" className="flex items-start gap-2 rounded-lg bg-red-50 p-3 text-sm text-red-900 dark:bg-red-950 dark:text-red-200"><AlertCircle className="size-4 shrink-0" />{error}</p>}
        <div className="flex flex-wrap items-center justify-end gap-2">
          {view.kind === 'edit' && <button type="button" disabled={busy} className="mr-auto inline-flex min-h-11 items-center gap-2 rounded-lg px-2 text-sm text-red-700 hover:underline dark:text-red-300" onClick={() => open({ kind: 'delete', item: view.item })}><Trash2 className="size-4" /> Excluir</button>}
          <button type="button" disabled={busy} className={secondary} onClick={() => setView(null)}>Cancelar</button>
          <button disabled={busy} className={view.kind === 'delete' ? primary + ' bg-red-700 text-white hover:bg-red-800' : primary}>{busy ? 'Salvando…' : view.kind === 'delete' ? 'Excluir insumo' : view.kind === 'stock' ? 'Confirmar atualização' : 'Salvar insumo'}</button>
        </div>
      </form>
    </Dialog>}
  </div>;
}

function RecipeDialog({ items, onClose }: { items: Insumo[]; onClose: () => void }) {
  const [products, setProducts] = useState<ProductOption[]>([]);
  const [productId, setProductId] = useState('');
  const [listState, setListState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [recipeState, setRecipeState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [rows, setRows] = useState<RecipeRow[]>([]);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [error, setError] = useState('');
  const [removedConfirmed, setRemovedConfirmed] = useState(false);
  const [hadRecipe, setHadRecipe] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let ignore = false;
    getProducts().then((result: ProductOption[]) => {
      if (!ignore) { setProducts(result.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'))); setListState('ready'); }
    }).catch(() => { if (!ignore) setListState('error'); });
    return () => { ignore = true; };
  }, []);

  useEffect(() => {
    if (!productId) return;
    let ignore = false;
    getReceitaDoProduto(productId).then(result => {
      if (!ignore) {
        setRows(result.map(link => ({ id: Number(link.insumo_id), amount: String(Number(link.quantidade_necessaria)).replace('.', ',') })));
        setHadRecipe(result.length > 0);
        setRecipeState('ready');
      }
    }).catch(() => { if (!ignore) setRecipeState('error'); });
    return () => { ignore = true; };
  }, [productId, retry]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!productId || recipeState !== 'ready' || pending.current || (!rows.length && hadRecipe && !removedConfirmed)) return;
    const insumos = rows.map(row => ({ insumo_id: row.id, quantidade_necessaria: parseDecimal(row.amount) }));
    if (insumos.some(row => !Number.isFinite(row.quantidade_necessaria) || row.quantidade_necessaria <= 0)) {
      setError('Informe uma quantidade maior que zero, com até duas casas decimais, em cada insumo.');
      return;
    }
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      await saveReceitaDoProduto(productId, insumos);
      toast.success('Receita salva.');
      onClose();
    } catch { setError('Não foi possível salvar a receita. Confira os dados e tente novamente.'); }
    finally { pending.current = false; setBusy(false); }
  }

  const unused = items.filter(item => !rows.some(row => row.id === Number(item.id)));
  return <Dialog title="Receita do produto" busy={busy} onClose={onClose}>
    <form className="space-y-4" onSubmit={submit}>
      <p className={muted}>Exemplo: se um lanche usa 1 pão e 150 g de carne, cadastre essas quantidades por lanche. Use a unidade de cada insumo e até duas casas decimais.</p>
      {listState === 'loading' && <p role="status">Carregando produtos…</p>}
      {listState === 'error' && <p role="alert">Não foi possível buscar os produtos. Feche e abra novamente.</p>}
      {listState === 'ready' && !products.length && <p>Nenhum produto cadastrado. <Link className="font-semibold underline" href="/dashboard/menu">Abrir cardápio</Link></p>}
      {!!products.length && <label className="block text-sm font-semibold">Produto<select required value={productId} disabled={busy} className={input} onChange={e => {
        setProductId(e.target.value); setRows([]); setError(''); setRecipeState('loading'); setHadRecipe(false); setRemovedConfirmed(false);
      }}><option value="">Selecione o produto</option>{products.map(p => <option key={p.id} value={p.id}>{p.nome}</option>)}</select></label>}
      {productId && recipeState === 'loading' && <p role="status">Buscando a receita atual…</p>}
      {productId && recipeState === 'error' && <div role="alert"><p>Não foi possível carregar a receita deste produto.</p><button type="button" className={secondary} onClick={() => { setRecipeState('loading'); setRetry(value => value + 1); }}>Tentar novamente</button></div>}
      {productId && recipeState === 'ready' && <>
        {rows.map(row => {
          const item = items.find(candidate => Number(candidate.id) === row.id);
          const label = item?.nome || 'Insumo indisponível';
          return <div key={row.id} className="flex items-end gap-2">
            <label className="block min-w-0 flex-1 break-words text-sm font-semibold">{label} {item && '(' + showUnit(item.unidade_medida) + ')'}
              <input required inputMode="decimal" value={row.amount} className={input} disabled={busy}
                onChange={e => setRows(previous => previous.map(entry => entry.id === row.id ? { ...entry, amount: e.target.value } : entry))} />
            </label>
            <button type="button" disabled={busy} aria-label={'Remover ' + label + ' da receita'} className={secondary} onClick={() => setRows(previous => previous.filter(entry => entry.id !== row.id))}><X className="size-4" /></button>
          </div>;
        })}
        {!!unused.length && <label className="block text-sm font-semibold">Adicionar insumo à receita<select value="" disabled={busy} className={input} onChange={e => {
          if (e.target.value) setRows(previous => [...previous, { id: Number(e.target.value), amount: '' }]);
        }}><option value="">Selecione um insumo</option>{unused.map(item => <option key={item.id} value={item.id}>{item.nome} ({showUnit(item.unidade_medida)})</option>)}</select></label>}
        {!rows.length && hadRecipe && <label className="flex gap-2 text-sm"><input type="checkbox" checked={removedConfirmed} onChange={e => setRemovedConfirmed(e.target.checked)} /> Confirmo que quero remover a receita deste produto.</label>}
      </>}
      {error && <p role="alert" className="rounded-lg bg-red-50 p-2 text-sm text-red-900 dark:bg-red-950 dark:text-red-200">{error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" disabled={busy} onClick={onClose} className={secondary}>Cancelar</button>
        <button disabled={busy || !productId || recipeState !== 'ready' || (!rows.length && !removedConfirmed)} className={primary}>{busy ? 'Salvando…' : 'Salvar receita'}</button>
      </div>
    </form>
  </Dialog>;
}
