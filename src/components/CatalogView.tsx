import { useState, type ChangeEvent, type FormEvent } from 'react';
import { Calculator, Edit3, Plus, Search, Smartphone, Trash2, Upload, X } from 'lucide-react';
import {
  deleteDeviceInStore,
  saveDeviceInStore,
  type SmtpConfigDoc,
  type StoreConfigDoc,
} from '../services/firestoreStore';
import type { Contract, Device } from '../shared/types';
import { formatBRL } from '../shared/validators';
import { compressImageFileToDataUrl } from '../utils/imageUpload';
import { ConfirmDialog } from './ConfirmDialog';

interface CatalogViewProps {
  uid: string;
  storeConfig: StoreConfigDoc;
  smtpConfig: SmtpConfigDoc;
  devices: Device[];
  contracts: Contract[];
  onRefresh: () => Promise<void>;
  onSimulateDevice: (device: Device) => void;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

const PRESET_PHOTOS = [
  { label: 'Galaxy A15', url: '/src/assets/images/phone_galaxy_a15_1795630244196.jpg' },
  { label: 'iPhone 11', url: '/src/assets/images/phone_iphone_11_1795630244268.jpg' },
  { label: 'Redmi Note 13', url: '/src/assets/images/phone_redmi_note13_1795630244335.jpg' },
  { label: 'Moto G54', url: '/src/assets/images/phone_moto_g54_1795630245288.jpg' },
];

export function CatalogView({
  uid,
  storeConfig,
  smtpConfig,
  devices,
  contracts,
  onRefresh,
  onSimulateDevice,
  onNotify,
}: CatalogViewProps) {
  const [search, setSearch] = useState('');
  const [stockFilter, setStockFilter] = useState<'todos' | 'disponivel' | 'esgotado'>('todos');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Device | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Device | null>(null);
  const [saving, setSaving] = useState(false);

  const [name, setName] = useState('');
  const [brand, setBrand] = useState('');
  const [storage, setStorage] = useState('128 GB');
  const [color, setColor] = useState('');
  const [cashPrice, setCashPrice] = useState('');
  const [costPrice, setCostPrice] = useState('');
  const [stockQty, setStockQty] = useState('1');
  const [photoUrl, setPhotoUrl] = useState('');
  const [formError, setFormError] = useState('');

  const filtered = devices.filter((d) => {
    if (stockFilter === 'disponivel' && d.stock_qty <= 0) return false;
    if (stockFilter === 'esgotado' && d.stock_qty > 0) return false;
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      d.name.toLowerCase().includes(q) ||
      d.brand.toLowerCase().includes(q) ||
      d.color.toLowerCase().includes(q) ||
      d.storage.toLowerCase().includes(q)
    );
  });

  function openCreateModal() {
    setEditing(null);
    setName('');
    setBrand('');
    setStorage('128 GB');
    setColor('');
    setCashPrice('');
    setCostPrice('');
    setStockQty('5');
    setPhotoUrl('');
    setFormError('');
    setModalOpen(true);
  }

  function openEditModal(device: Device) {
    setEditing(device);
    setName(device.name);
    setBrand(device.brand);
    setStorage(device.storage);
    setColor(device.color);
    setCashPrice(String(device.cash_price));
    setCostPrice(String(device.cost_price || ''));
    setStockQty(String(device.stock_qty));
    setPhotoUrl(device.photo_url || '');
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
        brand: brand.trim(),
        storage: storage.trim(),
        color: color.trim(),
        cash_price: Number(cashPrice),
        cost_price: costPrice ? Number(costPrice) : undefined,
        stock_qty: Number(stockQty),
        photo_url: photoUrl || null,
      };

      await saveDeviceInStore({
        uid,
        storeConfig,
        smtpConfig,
        existingDevices: devices,
        editingDevice: editing,
        input: payload,
      });

      onNotify(
        editing
          ? `Aparelho "${payload.name}" atualizado com sucesso.`
          : `Aparelho "${payload.name}" cadastrado no catálogo.`,
      );
      setModalOpen(false);
      await onRefresh();
    } catch (err) {
      setFormError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    setSaving(true);
    try {
      await deleteDeviceInStore({ uid, device: deleteTarget, contracts });
      onNotify(`Aparelho "${deleteTarget.name}" excluído.`);
      setDeleteTarget(null);
      await onRefresh();
    } catch (err) {
      onNotify((err as Error).message, 'error');
      setDeleteTarget(null);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200/90 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800/90 dark:bg-[#0E1525]">
        <div className="flex flex-1 flex-wrap items-center gap-3">
          <div className="relative min-w-[240px] flex-1 max-w-md">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar por modelo, marca, cor ou GB..."
              aria-label="Buscar aparelhos no catálogo"
              className="w-full rounded-xl border border-slate-300 bg-white py-2.5 pl-10 pr-3.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100 dark:placeholder:text-slate-500"
            />
          </div>

          <div className="flex items-center gap-1 rounded-xl bg-slate-100 p-1 dark:bg-[#141D30]">
            {(
              [
                ['todos', 'Todos'],
                ['disponivel', 'Em estoque'],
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
          <span>Cadastrar Aparelho</span>
        </button>
      </div>

      {/* Catalog Grid */}
      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-slate-200/90 bg-white p-12 text-center shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800/90 dark:bg-[#0E1525]">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-400 dark:bg-slate-800 dark:text-slate-500">
            <Smartphone className="h-6 w-6" />
          </div>
          <h3 className="mt-4 text-base font-semibold text-slate-900 dark:text-slate-100">
            Nenhum aparelho encontrado
          </h3>
          <p className="mt-1.5 text-sm font-normal text-slate-600 dark:text-slate-400">
            Cadastre um novo aparelho celular ou ajuste os filtros de busca.
          </p>
          <button
            type="button"
            onClick={openCreateModal}
            className="mt-5 inline-flex items-center gap-2 rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-teal-800"
          >
            <Plus className="h-4 w-4" />
            <span>Cadastrar Primeiro Aparelho</span>
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2 xl:grid-cols-3">
          {filtered.map((device) => {
            const outOfStock = device.stock_qty <= 0;
            return (
              <article
                key={device.id}
                className="group flex flex-col overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-all hover:border-slate-300 hover:shadow-[0_8px_20px_rgba(15,23,42,0.06)] dark:border-slate-800/90 dark:bg-[#0E1525] dark:hover:border-slate-700"
              >
                <div className="relative aspect-[4/3] w-full overflow-hidden bg-[#F8FAFC] dark:bg-[#141D30]">
                  {device.photo_url ? (
                    <img
                      src={device.photo_url}
                      alt={`${device.brand} ${device.name}`}
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                    />
                  ) : (
                    <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-slate-100 via-slate-50 to-slate-200/70 text-slate-400 dark:from-[#141D30] dark:via-[#111829] dark:to-[#0B111E] dark:text-slate-500">
                      <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-white/80 text-slate-500 shadow-sm dark:bg-slate-800/80 dark:text-slate-300">
                        <Smartphone className="h-7 w-7" />
                      </div>
                      <span className="mt-3 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        {device.brand}
                      </span>
                    </div>
                  )}
                </div>

                <div className="flex flex-1 flex-col justify-between p-5 sm:p-6">
                  <div>
                    <p className="text-sm font-normal text-slate-600 dark:text-slate-400">
                      <span>{device.brand}</span>
                      <span aria-hidden="true"> · </span>
                      <span>{device.storage}</span>
                      <span aria-hidden="true"> · </span>
                      <span>{device.color}</span>
                    </p>
                    <h3 className="mt-1 text-base font-semibold text-slate-900 dark:text-slate-100">{device.name}</h3>

                    <div className="mt-4 flex items-baseline justify-between gap-4 border-t border-slate-100 pt-4 dark:border-slate-800/80">
                      <div>
                        <span className="block text-sm font-normal text-slate-600 dark:text-slate-400">
                          Preço à vista
                        </span>
                        <span className="mt-1 block font-display text-xl font-bold tracking-tight text-slate-900 tabular-nums dark:text-slate-100 whitespace-nowrap">
                          {formatBRL(device.cash_price)}
                        </span>
                      </div>
                      <div className="text-right">
                        <span className="block text-sm font-normal text-slate-600 dark:text-slate-400">Estoque</span>
                        <span
                          className={`mt-1 block font-display text-sm font-semibold tabular-nums whitespace-nowrap ${
                            outOfStock
                              ? 'text-red-600 dark:text-red-400'
                              : 'text-emerald-700 dark:text-emerald-400'
                          }`}
                        >
                          {outOfStock ? 'Esgotado (0)' : `${device.stock_qty} un.`}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="mt-5 flex items-center gap-2">
                    <button
                      type="button"
                      disabled={outOfStock}
                      onClick={() => onSimulateDevice(device)}
                      className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-[#090D16] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:bg-slate-300 dark:bg-teal-700 dark:hover:bg-teal-600 dark:disabled:bg-slate-800 dark:disabled:text-slate-500 whitespace-nowrap"
                    >
                      <Calculator className="h-4 w-4" />
                      <span>{outOfStock ? 'Sem estoque' : 'Simular Crediário'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditModal(device)}
                      aria-label={`Editar ${device.name}`}
                      className="rounded-xl border border-slate-200 bg-white p-2.5 text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-[#141D30] dark:text-slate-200 dark:hover:bg-slate-800"
                    >
                      <Edit3 className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(device)}
                      aria-label={`Excluir ${device.name}`}
                      className="rounded-xl border border-slate-200 bg-white p-2.5 text-red-600 transition-colors hover:bg-red-50 dark:border-slate-700 dark:bg-[#141D30] dark:text-red-400 dark:hover:bg-red-950/40"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Create/Edit Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="device-modal-title"
        >
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-[#0E1525] sm:p-7">
            <div className="flex items-center justify-between">
              <h3 id="device-modal-title" className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                {editing ? 'Editar Aparelho' : 'Cadastrar Novo Aparelho'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Fechar formulário"
                className="rounded-xl p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="mt-5 space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label htmlFor="dev-name" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                    Nome e Modelo do Aparelho
                  </label>
                  <input
                    id="dev-name"
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Ex.: Samsung Galaxy A15"
                    className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
                    required
                  />
                </div>

                <div>
                  <label htmlFor="dev-brand" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                    Marca
                  </label>
                  <input
                    id="dev-brand"
                    type="text"
                    value={brand}
                    onChange={(e) => setBrand(e.target.value)}
                    placeholder="Ex.: Samsung, Apple, Xiaomi"
                    className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
                    required
                  />
                </div>

                <div>
                  <label htmlFor="dev-storage" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                    Armazenamento
                  </label>
                  <input
                    id="dev-storage"
                    type="text"
                    value={storage}
                    onChange={(e) => setStorage(e.target.value)}
                    placeholder="Ex.: 128 GB"
                    className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
                    required
                  />
                </div>

                <div>
                  <label htmlFor="dev-color" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                    Cor
                  </label>
                  <input
                    id="dev-color"
                    type="text"
                    value={color}
                    onChange={(e) => setColor(e.target.value)}
                    placeholder="Ex.: Preto, Azul"
                    className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
                    required
                  />
                </div>

                <div>
                  <label htmlFor="dev-stock" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                    Quantidade em Estoque
                  </label>
                  <input
                    id="dev-stock"
                    type="number"
                    min="0"
                    step="1"
                    value={stockQty}
                    onChange={(e) => setStockQty(e.target.value)}
                    className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-sm text-slate-900 tabular-nums focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
                    required
                  />
                </div>

                <div>
                  <label htmlFor="dev-price" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                    Preço à Vista (R$)
                  </label>
                  <input
                    id="dev-price"
                    type="number"
                    min="1"
                    step="0.01"
                    value={cashPrice}
                    onChange={(e) => setCashPrice(e.target.value)}
                    placeholder="1200.00"
                    className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-sm text-slate-900 tabular-nums focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
                    required
                  />
                </div>

                <div>
                  <label htmlFor="dev-cost" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                    Preço de Custo (opcional)
                  </label>
                  <input
                    id="dev-cost"
                    type="number"
                    min="0"
                    step="0.01"
                    value={costPrice}
                    onChange={(e) => setCostPrice(e.target.value)}
                    placeholder="Automático (72%)"
                    className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-sm text-slate-900 tabular-nums focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
                  />
                </div>
              </div>

              <div>
                <span className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                  Foto do Aparelho (opcional)
                </span>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-[#141D30] dark:text-slate-200 dark:hover:bg-slate-800">
                    <Upload className="h-3.5 w-3.5" />
                    <span>Enviar imagem</span>
                    <input type="file" accept="image/png,image/jpeg,image/webp" onChange={handleFileUpload} className="sr-only" />
                  </label>
                  {PRESET_PHOTOS.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => setPhotoUrl(preset.url)}
                      className={`rounded-xl border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                        photoUrl === preset.url
                          ? 'border-teal-600 bg-teal-50 text-teal-800 dark:border-teal-500 dark:bg-teal-500/15 dark:text-teal-300'
                          : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-[#141D30] dark:text-slate-300 dark:hover:bg-slate-800'
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                  {photoUrl && (
                    <button
                      type="button"
                      onClick={() => setPhotoUrl('')}
                      className="text-xs font-medium text-red-600 hover:underline dark:text-red-400"
                    >
                      Remover foto
                    </button>
                  )}
                </div>
              </div>

              {formError && (
                <div
                  role="alert"
                  className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300"
                >
                  {formError}
                </div>
              )}

              <div className="flex justify-end gap-3 pt-2">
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
                  className="rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
                >
                  {saving ? 'Salvando...' : editing ? 'Salvar Alterações' : 'Cadastrar Aparelho'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Excluir aparelho do catálogo"
        description={`Tem certeza que deseja excluir "${deleteTarget?.name ?? ''}"? Esta ação não pode ser desfeita.`}
        confirmLabel="Excluir Aparelho"
        loading={saving}
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
