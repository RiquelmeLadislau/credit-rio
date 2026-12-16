import { useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertTriangle,
  Boxes,
  DollarSign,
  Edit3,
  Minus,
  Package,
  Plus,
  Search,
  Trash2,
  TrendingUp,
  Upload,
  X,
} from 'lucide-react';
import {
  adjustProductStockInStore,
  deleteProductInStore,
  saveProductInStore,
  type SmtpConfigDoc,
  type StoreConfigDoc,
} from '../services/firestoreStore';
import {
  calculateProductMargin,
  filterProducts,
  getProductStockStatus,
  summarizeProductsInventory,
} from '../shared/productCatalog';
import { PRODUCT_CATEGORIES, type Product, type ProductStockStatus } from '../shared/types';
import { formatBRL } from '../shared/validators';
import { compressImageFileToDataUrl } from '../utils/imageUpload';
import { ConfirmDialog } from './ConfirmDialog';

interface ProductsViewProps {
  uid: string;
  storeConfig: StoreConfigDoc;
  smtpConfig: SmtpConfigDoc;
  products: Product[];
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

export function ProductsView({
  uid,
  storeConfig,
  smtpConfig,
  products,
  onRefresh,
  onNotify,
}: ProductsViewProps) {
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('todas');
  const [stockFilter, setStockFilter] = useState<'todos' | 'disponivel' | ProductStockStatus>('todos');

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Product | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Product | null>(null);
  const [saving, setSaving] = useState(false);
  const [adjustingId, setAdjustingId] = useState<number | null>(null);

  const [name, setName] = useState('');
  const [category, setCategory] = useState<string>(PRODUCT_CATEGORIES[0]);
  const [brand, setBrand] = useState('');
  const [sku, setSku] = useState('');
  const [cashPrice, setCashPrice] = useState('');
  const [costPrice, setCostPrice] = useState('');
  const [stockQty, setStockQty] = useState('10');
  const [minStock, setMinStock] = useState('3');
  const [description, setDescription] = useState('');
  const [photoUrl, setPhotoUrl] = useState('');
  const [formError, setFormError] = useState('');

  const summary = useMemo(() => summarizeProductsInventory(products), [products]);
  const filtered = useMemo(
    () =>
      filterProducts(products, {
        search,
        category: categoryFilter,
        stockStatus: stockFilter,
      }),
    [products, search, categoryFilter, stockFilter],
  );

  const previewMargin = useMemo(
    () =>
      calculateProductMargin(
        Number(cashPrice || 0),
        costPrice ? Number(costPrice) : Number(cashPrice || 0) * 0.6,
      ),
    [cashPrice, costPrice],
  );

  function openCreateModal() {
    setEditing(null);
    setName('');
    setCategory(PRODUCT_CATEGORIES[0]);
    setBrand('');
    setSku('');
    setCashPrice('');
    setCostPrice('');
    setStockQty('10');
    setMinStock('3');
    setDescription('');
    setPhotoUrl('');
    setFormError('');
    setModalOpen(true);
  }

  function openEditModal(product: Product) {
    setEditing(product);
    setName(product.name);
    setCategory(product.category);
    setBrand(product.brand);
    setSku(product.sku ?? '');
    setCashPrice(String(product.cash_price));
    setCostPrice(String(product.cost_price ?? ''));
    setStockQty(String(product.stock_qty));
    setMinStock(String(product.min_stock ?? 3));
    setDescription(product.description ?? '');
    setPhotoUrl(product.photo_url ?? '');
    setFormError('');
    setModalOpen(true);
  }

  async function handleFileUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressImageFileToDataUrl(file);
      setPhotoUrl(compressed);
      setFormError('');
    } catch (err) {
      setFormError((err as Error).message);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError('');
    setSaving(true);

    try {
      const payload = {
        name: name.trim(),
        category,
        brand: brand.trim(),
        sku: sku.trim() || null,
        cash_price: Number(cashPrice),
        cost_price: costPrice !== '' ? Number(costPrice) : undefined,
        stock_qty: Number(stockQty),
        min_stock: minStock !== '' ? Number(minStock) : 3,
        description: description.trim() || null,
        photo_url: photoUrl || null,
      };

      await saveProductInStore({
        uid,
        storeConfig,
        smtpConfig,
        existingProducts: products,
        editingProduct: editing,
        input: payload,
      });

      onNotify(
        editing
          ? `Produto "${payload.name}" atualizado com sucesso.`
          : `Produto "${payload.name}" cadastrado na loja.`,
      );

      setModalOpen(false);
      await onRefresh();
    } catch (err) {
      setFormError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function handleAdjustStock(product: Product, delta: number) {
    if (product.stock_qty + delta < 0) return;
    setAdjustingId(product.id);
    try {
      const updated = await adjustProductStockInStore({
        uid,
        storeConfig,
        smtpConfig,
        product,
        delta,
      });
      onNotify(`Estoque de "${updated.name}" ajustado para ${updated.stock_qty} un.`);
      await onRefresh();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setAdjustingId(null);
    }
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    setSaving(true);
    try {
      await deleteProductInStore({ uid, product: deleteTarget });
      onNotify(`Produto "${deleteTarget.name}" excluído.`);
      setDeleteTarget(null);
      await onRefresh();
    } catch (err) {
      onNotify((err as Error).message, 'error');
      setDeleteTarget(null);
    } finally {
      setSaving(false);
    }
  }

  const alertTotal = summary.lowStockCount + summary.outOfStockCount;

  return (
    <div className="space-y-6">
      {/* KPI Summary Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800/90 dark:bg-[#0E1525]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Itens no Catálogo</span>
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-teal-50 text-teal-700 dark:bg-teal-500/15 dark:text-teal-400">
              <Package className="h-4 w-4" />
            </span>
          </div>
          <p className="mt-2 font-display text-2xl font-bold tracking-tight text-slate-900 tabular-nums dark:text-slate-100">
            {summary.totalSkus}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums dark:text-slate-400">
            {summary.totalUnits} unidade(s) em estoque
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800/90 dark:bg-[#0E1525]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Custo em Estoque</span>
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300">
              <Boxes className="h-4 w-4" />
            </span>
          </div>
          <p className="mt-2 font-display text-2xl font-bold tracking-tight text-slate-900 tabular-nums dark:text-slate-100">
            {formatBRL(summary.inventoryCostValue)}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Investimento atual parado</p>
        </div>

        <div className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800/90 dark:bg-[#0E1525]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Receita Potencial</span>
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400">
              <TrendingUp className="h-4 w-4" />
            </span>
          </div>
          <p className="mt-2 font-display text-2xl font-bold tracking-tight text-emerald-700 tabular-nums dark:text-emerald-400">
            {formatBRL(summary.potentialRevenue)}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Valor de venda do estoque</p>
        </div>

        <div className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800/90 dark:bg-[#0E1525]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Alertas de Reposição</span>
            <span
              className={`flex h-8 w-8 items-center justify-center rounded-xl ${
                alertTotal > 0
                  ? 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-400'
                  : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'
              }`}
            >
              <AlertTriangle className="h-4 w-4" />
            </span>
          </div>
          <p
            className={`mt-2 font-display text-2xl font-bold tracking-tight tabular-nums ${
              alertTotal > 0 ? 'text-amber-700 dark:text-amber-400' : 'text-slate-900 dark:text-slate-100'
            }`}
          >
            {alertTotal}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums dark:text-slate-400">
            {summary.lowStockCount} baixo · {summary.outOfStockCount} esgotado(s)
          </p>
        </div>
      </div>

      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200/90 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800/90 dark:bg-[#0E1525]">
        <div className="flex flex-1 flex-wrap items-center gap-3">
          <div className="relative min-w-[230px] flex-1 max-w-sm">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar por nome, marca, categoria ou SKU..."
              aria-label="Buscar produtos"
              className="w-full rounded-xl border border-slate-300 bg-white py-2.5 pl-10 pr-3.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100 dark:placeholder:text-slate-500"
            />
          </div>

          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            aria-label="Filtrar por categoria"
            className="rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-800 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
          >
            <option value="todas">Todas as categorias</option>
            {PRODUCT_CATEGORIES.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>

          <div className="flex flex-wrap items-center gap-1 rounded-xl bg-slate-100 p-1 dark:bg-[#141D30]">
            {(
              [
                ['todos', 'Todos'],
                ['disponivel', 'Em estoque'],
                ['baixo', 'Estoque baixo'],
                ['esgotado', 'Esgotados'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setStockFilter(key)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  stockFilter === key
                    ? 'bg-white text-slate-900 shadow-sm dark:bg-[#090D16] dark:text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <button
          type="button"
          onClick={openCreateModal}
          className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-teal-800 whitespace-nowrap shrink-0"
        >
          <Plus className="h-4 w-4" />
          <span>Cadastrar Produto</span>
        </button>
      </div>

      {/* Empty state vs Table */}
      {products.length === 0 ? (
        <div className="rounded-2xl border border-slate-200/90 bg-white p-12 text-center shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800/90 dark:bg-[#0E1525]">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-400 dark:bg-slate-800 dark:text-slate-500">
            <Package className="h-6 w-6" />
          </div>
          <h3 className="mt-4 text-base font-semibold text-slate-900 dark:text-slate-100">
            Nenhum produto cadastrado ainda
          </h3>
          <p className="mt-1.5 text-sm font-normal text-slate-600 dark:text-slate-400">
            Cadastre capinhas, películas, carregadores, fones e acessórios para controlar preços, margem e estoque.
          </p>
          <button
            type="button"
            onClick={openCreateModal}
            className="mt-5 inline-flex items-center gap-2 rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-teal-800"
          >
            <Plus className="h-4 w-4" />
            <span>Cadastrar Primeiro Produto</span>
          </button>
        </div>
      ) : (
        <section className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800/90 dark:bg-[#0E1525]">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-[#F8FAFC] text-xs font-semibold text-slate-600 dark:border-slate-800 dark:bg-[#121A2B] dark:text-slate-300">
                <tr>
                  <th className="px-4 py-3.5">Produto</th>
                  <th className="px-3 py-3.5 whitespace-nowrap">Categoria</th>
                  <th className="px-3 py-3.5 whitespace-nowrap">SKU</th>
                  <th className="px-3 py-3.5 text-right whitespace-nowrap">Preço Venda</th>
                  <th className="px-3 py-3.5 text-right whitespace-nowrap">Custo / Margem</th>
                  <th className="px-3 py-3.5 text-center whitespace-nowrap">Estoque</th>
                  <th className="px-3 py-3.5 whitespace-nowrap">Status</th>
                  <th className="pl-3 pr-4 py-3.5 text-right whitespace-nowrap">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {filtered.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-5 py-10 text-center text-sm text-slate-500 dark:text-slate-400">
                      Nenhum produto encontrado para os filtros informados.
                    </td>
                  </tr>
                ) : (
                  filtered.map((p) => {
                    const status = getProductStockStatus(p.stock_qty, p.min_stock);
                    const margin = calculateProductMargin(p.cash_price, p.cost_price);
                    const isBusy = adjustingId === p.id;
                    return (
                      <tr key={p.id} className="hover:bg-slate-50/80 dark:hover:bg-white/[0.03]">
                        <td className="px-4 py-3.5">
                          <div className="flex items-center gap-3 min-w-[210px]">
                            {p.photo_url ? (
                              <img
                                src={p.photo_url}
                                alt={p.name}
                                className="h-10 w-10 shrink-0 rounded-xl border border-slate-200 object-cover dark:border-slate-700"
                              />
                            ) : (
                              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-500 dark:bg-[#141D30] dark:text-slate-400">
                                <Package className="h-4 w-4" />
                              </div>
                            )}
                            <div className="min-w-0">
                              <p className="font-semibold text-slate-900 dark:text-slate-100 leading-snug">
                                {p.name}
                              </p>
                              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                                {p.brand}
                                {p.description ? ` · ${p.description}` : ''}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="px-3 py-3.5 whitespace-nowrap">
                          <span className="inline-flex items-center rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700 dark:bg-[#141D30] dark:text-slate-300">
                            {p.category}
                          </span>
                        </td>
                        <td className="px-3 py-3.5 font-mono text-xs text-slate-600 dark:text-slate-400 whitespace-nowrap">
                          {p.sku || '—'}
                        </td>
                        <td className="px-3 py-3.5 text-right font-display font-semibold tabular-nums text-slate-900 dark:text-slate-100 whitespace-nowrap">
                          {formatBRL(p.cash_price)}
                        </td>
                        <td className="px-3 py-3.5 text-right tabular-nums whitespace-nowrap">
                          <div className="font-display text-xs font-medium text-slate-700 dark:text-slate-300">
                            {formatBRL(p.cost_price)}
                          </div>
                          <div className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                            +{margin.marginPercent.toFixed(1)}%
                          </div>
                        </td>
                        <td className="px-3 py-3.5 whitespace-nowrap">
                          <div className="flex items-center justify-center gap-1.5">
                            <button
                              type="button"
                              disabled={isBusy || p.stock_qty <= 0}
                              onClick={() => void handleAdjustStock(p, -1)}
                              aria-label={`Diminuir estoque de ${p.name}`}
                              className="flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:bg-[#141D30] dark:text-slate-300 dark:hover:bg-slate-800"
                            >
                              <Minus className="h-3.5 w-3.5" />
                            </button>
                            <span className="min-w-8 text-center font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                              {p.stock_qty}
                            </span>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleAdjustStock(p, 1)}
                              aria-label={`Aumentar estoque de ${p.name}`}
                              className="flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:bg-[#141D30] dark:text-slate-300 dark:hover:bg-slate-800"
                            >
                              <Plus className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>
                        <td className="px-3 py-3.5 whitespace-nowrap">
                          {status === 'esgotado' ? (
                            <span className="inline-flex items-center rounded-lg bg-red-50 px-2.5 py-1 text-xs font-semibold text-red-700 dark:bg-red-500/15 dark:text-red-400">
                              Esgotado
                            </span>
                          ) : status === 'baixo' ? (
                            <span className="inline-flex items-center rounded-lg bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-700 dark:bg-amber-500/15 dark:text-amber-400">
                              Estoque baixo
                            </span>
                          ) : (
                            <span className="inline-flex items-center rounded-lg bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400">
                              Disponível
                            </span>
                          )}
                        </td>
                        <td className="pl-3 pr-4 py-3.5">
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEditModal(p)}
                              aria-label={`Editar ${p.name}`}
                              className="rounded-xl border border-slate-200 bg-white p-2 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-[#141D30] dark:text-slate-200 dark:hover:bg-slate-800"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(p)}
                              aria-label={`Excluir ${p.name}`}
                              className="rounded-xl border border-slate-200 bg-white p-2 text-red-600 hover:bg-red-50 dark:border-slate-700 dark:bg-[#141D30] dark:text-red-400 dark:hover:bg-red-950/40"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Create / Edit Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="product-modal-title"
        >
          <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-[#0E1525] sm:p-7">
            <div className="flex items-center justify-between border-b border-slate-100 pb-4 dark:border-slate-800">
              <div>
                <h3 id="product-modal-title" className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  {editing ? 'Editar Produto' : 'Cadastrar Novo Produto'}
                </h3>
                <p className="mt-0.5 text-sm font-normal text-slate-600 dark:text-slate-400">
                  Informe preço, margem e estoque mínimo para controle da loja.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Fechar janela"
                className="rounded-xl p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="mt-5 space-y-5">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label htmlFor="prod-name" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                    Nome do Produto *
                  </label>
                  <input
                    id="prod-name"
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Ex.: Carregador Turbo USB-C 25W"
                    className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
                  />
                </div>

                <div>
                  <label
                    htmlFor="prod-category"
                    className="block text-sm font-medium text-slate-700 dark:text-slate-300"
                  >
                    Categoria *
                  </label>
                  <select
                    id="prod-category"
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
                  >
                    {PRODUCT_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="prod-brand" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                    Marca *
                  </label>
                  <input
                    id="prod-brand"
                    type="text"
                    required
                    value={brand}
                    onChange={(e) => setBrand(e.target.value)}
                    placeholder="Ex.: Samsung, Baseus, JBL"
                    className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
                  />
                </div>

                <div>
                  <label htmlFor="prod-price" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                    Preço de Venda (R$) *
                  </label>
                  <input
                    id="prod-price"
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={cashPrice}
                    onChange={(e) => setCashPrice(e.target.value)}
                    placeholder="89.90"
                    className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-mono tabular-nums text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
                  />
                </div>

                <div>
                  <label htmlFor="prod-cost" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                    Preço de Custo (R$)
                  </label>
                  <input
                    id="prod-cost"
                    type="number"
                    step="0.01"
                    min="0"
                    value={costPrice}
                    onChange={(e) => setCostPrice(e.target.value)}
                    placeholder="Opcional (padrão 60%)"
                    className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-mono tabular-nums text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
                  />
                </div>

                <div>
                  <label htmlFor="prod-stock" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                    Quantidade em Estoque *
                  </label>
                  <input
                    id="prod-stock"
                    type="number"
                    min="0"
                    required
                    value={stockQty}
                    onChange={(e) => setStockQty(e.target.value)}
                    className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-mono tabular-nums text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
                  />
                </div>

                <div>
                  <label htmlFor="prod-min-stock" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                    Alerta de Estoque Mínimo
                  </label>
                  <input
                    id="prod-min-stock"
                    type="number"
                    min="0"
                    value={minStock}
                    onChange={(e) => setMinStock(e.target.value)}
                    className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-mono tabular-nums text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
                  />
                </div>

                <div>
                  <label htmlFor="prod-sku" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                    Código / SKU (Opcional)
                  </label>
                  <input
                    id="prod-sku"
                    type="text"
                    value={sku}
                    onChange={(e) => setSku(e.target.value)}
                    placeholder="Ex.: SAM-25W-PT"
                    className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-mono text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
                  />
                </div>

                <div>
                  <label htmlFor="prod-desc" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                    Compatibilidade / Detalhes
                  </label>
                  <input
                    id="prod-desc"
                    type="text"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Ex.: Cabo 1,5m incluso"
                    className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
                  />
                </div>
              </div>

              {Number(cashPrice) > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200/80 bg-emerald-50/70 px-4 py-3 text-sm dark:border-emerald-500/25 dark:bg-emerald-950/30">
                  <span className="inline-flex items-center gap-2 font-medium text-emerald-900 dark:text-emerald-200">
                    <DollarSign className="h-4 w-4 text-emerald-700 dark:text-emerald-400" />
                    Lucro estimado por unidade:
                  </span>
                  <span className="font-display font-bold tabular-nums text-emerald-800 dark:text-emerald-300">
                    {formatBRL(previewMargin.profit)} ({previewMargin.marginPercent.toFixed(1)}%)
                  </span>
                </div>
              )}

              <div>
                <span className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                  Foto do Produto (Opcional)
                </span>
                <div className="mt-2 flex flex-wrap items-center gap-3">
                  <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-[#141D30] dark:text-slate-200 dark:hover:bg-slate-800">
                    <Upload className="h-3.5 w-3.5" />
                    <span>Enviar Imagem</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={handleFileUpload}
                      className="sr-only"
                    />
                  </label>
                  {photoUrl && (
                    <div className="flex items-center gap-2">
                      <img
                        src={photoUrl}
                        alt="Prévia do produto"
                        className="h-10 w-10 rounded-lg border border-slate-200 object-cover dark:border-slate-700"
                      />
                      <button
                        type="button"
                        onClick={() => setPhotoUrl('')}
                        className="text-xs font-medium text-red-600 hover:underline dark:text-red-400"
                      >
                        Remover foto
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {formError && (
                <div
                  role="alert"
                  className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700 dark:border-red-500/30 dark:bg-red-950/40 dark:text-red-300"
                >
                  {formError}
                </div>
              )}

              <div className="flex items-center justify-end gap-3 border-t border-slate-100 pt-4 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-[#141D30] dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-teal-800 disabled:opacity-60"
                >
                  {saving ? 'Salvando...' : editing ? 'Salvar Alterações' : 'Cadastrar Produto'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Excluir Produto"
        description={
          deleteTarget
            ? `Tem certeza que deseja excluir "${deleteTarget.name}" (${deleteTarget.brand}) do catálogo de produtos?`
            : ''
        }
        confirmLabel="Excluir Produto"
        loading={saving}
        onConfirm={() => void handleDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
