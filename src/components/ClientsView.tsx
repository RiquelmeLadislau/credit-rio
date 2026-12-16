import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Edit3, Eye, FileText, Plus, Search, Trash2, UserCheck, Users, X } from 'lucide-react';
import { downloadProtectedFile } from '../api/client';
import {
  buildClientProfileDetail,
  deleteClientInStore,
  saveClientInStore,
  type StoreSnapshot,
} from '../services/firestoreStore';
import {
  areAllVisibleSelected,
  areSomeVisibleSelected,
  pruneMissingSelection,
  summarizeSelectedClients,
  toggleClientSelection,
  toggleSelectAllVisible,
} from '../shared/clientSelection';
import { buildSelectedClientsReportDataFromCollections } from '../shared/reportBuilder';
import type { ClientProfileDetail, ClientSummaryRow } from '../shared/types';
import { formatBRL, formatCpf, formatDateBR, formatPhone, isValidCpf } from '../shared/validators';
import { ConfirmDialog } from './ConfirmDialog';

interface ClientsViewProps {
  uid: string;
  snapshot: StoreSnapshot;
  selectedClientId: number | null;
  onSelectClientId: (id: number | null) => void;
  onRefresh: () => Promise<void>;
  onGoToInstallments: (search: string) => void;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

export function ClientsView({
  uid,
  snapshot,
  selectedClientId,
  onSelectClientId,
  onRefresh,
  onGoToInstallments,
  onNotify,
}: ClientsViewProps) {
  const clients = snapshot.clients;
  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ClientSummaryRow | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ClientSummaryRow | null>(null);
  const [saving, setSaving] = useState(false);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [exportingPdf, setExportingPdf] = useState(false);
  const selectAllRef = useRef<HTMLInputElement>(null);

  const profileDetail: ClientProfileDetail | null = useMemo(() => {
    if (selectedClientId === null) return null;
    try {
      return buildClientProfileDetail(snapshot, selectedClientId);
    } catch {
      return null;
    }
  }, [snapshot, selectedClientId]);
  const loadingProfile = false;

  useEffect(() => {
    setSelectedIds((prev) => {
      const pruned = pruneMissingSelection(
        prev,
        clients.map((c) => c.id),
      );
      return pruned.length === prev.length ? prev : pruned;
    });
  }, [clients]);

  const [fullName, setFullName] = useState('');
  const [cpf, setCpf] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [notes, setNotes] = useState('');
  const [formError, setFormError] = useState('');

  const q = search.trim().toLowerCase();
  const qDigits = q.replace(/\D/g, '');
  const filtered = q
    ? clients.filter(
        (c) =>
          c.full_name.toLowerCase().includes(q) ||
          (qDigits.length >= 2 && c.cpf.includes(qDigits)) ||
          (qDigits.length >= 2 && c.phone.replace(/\D/g, '').includes(qDigits)),
      )
    : clients;

  const visibleIds = useMemo(() => filtered.map((c) => c.id), [filtered]);
  const allVisibleSelected = useMemo(
    () => areAllVisibleSelected(selectedIds, visibleIds),
    [selectedIds, visibleIds],
  );
  const someVisibleSelected = useMemo(
    () => areSomeVisibleSelected(selectedIds, visibleIds),
    [selectedIds, visibleIds],
  );

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = someVisibleSelected;
    }
  }, [someVisibleSelected]);

  const selectedClients = useMemo(() => {
    const selectedSet = new Set(selectedIds);
    return clients.filter((c) => selectedSet.has(c.id));
  }, [clients, selectedIds]);

  const selectedTotals = useMemo(
    () => summarizeSelectedClients(selectedClients),
    [selectedClients],
  );

  async function handleExportSelectedPdf() {
    if (selectedIds.length === 0) return;
    setExportingPdf(true);
    try {
      const report = buildSelectedClientsReportDataFromCollections({
        rawClientIds: selectedIds,
        clients: snapshot.rawClients,
        contracts: snapshot.contracts,
        installments: snapshot.installments,
      });
      await downloadProtectedFile(
        '/api/reports/export',
        'relatorio-clientes-selecionados.pdf',
        {
          method: 'POST',
          body: JSON.stringify({
            format: 'pdf',
            filenameBase: 'relatorio-clientes-selecionados',
            report,
          }),
        },
      );
      onNotify(
        `Relatório consolidado em PDF de ${selectedIds.length} cliente(s) exportado.`,
        'success',
      );
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setExportingPdf(false);
    }
  }

  function openClientProfile(clientId: number) {
    onSelectClientId(clientId);
  }

  function openCreateModal() {
    setEditing(null);
    setFullName('');
    setCpf('');
    setPhone('');
    setEmail('');
    setAddress('');
    setNotes('');
    setFormError('');
    setModalOpen(true);
  }

  function openEditModal(client: ClientSummaryRow) {
    setEditing(client);
    setFullName(client.full_name);
    setCpf(formatCpf(client.cpf));
    setPhone(client.phone);
    setEmail(client.email ?? '');
    setAddress(client.address ?? '');
    setNotes(client.notes ?? '');
    setFormError('');
    setModalOpen(true);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError('');

    if (!isValidCpf(cpf)) {
      setFormError('CPF inválido. Confira os 11 dígitos informados.');
      return;
    }

    setSaving(true);
    try {
      const payload = {
        full_name: fullName.trim(),
        cpf,
        phone,
        email: email.trim(),
        address: address.trim(),
        notes: notes.trim(),
      };
      await saveClientInStore({
        uid,
        storeConfig: snapshot.storeConfig,
        smtpConfig: snapshot.smtpConfig,
        existingClients: snapshot.rawClients,
        editingClient: editing,
        input: payload,
      });
      onNotify(
        editing
          ? `Cliente "${payload.full_name}" atualizado.`
          : `Cliente "${payload.full_name}" cadastrado com sucesso.`,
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
      await deleteClientInStore({
        uid,
        client: deleteTarget,
        contracts: snapshot.contracts,
      });
      onNotify(`Cliente "${deleteTarget.full_name}" excluído.`);
      if (profileDetail?.client.id === deleteTarget.id) {
        onSelectClientId(null);
      }
      setDeleteTarget(null);
      await onRefresh();
    } catch (err) {
      onNotify((err as Error).message, 'error');
      setDeleteTarget(null);
    } finally {
      setSaving(false);
    }
  }

  function getInitials(fullNameStr: string) {
    const parts = fullNameStr.trim().split(/\s+/);
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return `${parts[0][0] ?? ''}${parts[parts.length - 1][0] ?? ''}`.toUpperCase();
  }

  return (
    <div className="space-y-6">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200/90 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800/90 dark:bg-[#0E1525]">
        <div className="relative min-w-[260px] flex-1 max-w-md">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Pesquisar por nome, CPF ou telefone..."
            aria-label="Pesquisar clientes"
            className="w-full rounded-xl border border-slate-300 bg-white py-2.5 pl-10 pr-3.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100 dark:placeholder:text-slate-500"
          />
        </div>

        <button
          type="button"
          onClick={openCreateModal}
          className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-teal-800 whitespace-nowrap shrink-0"
        >
          <Plus className="h-4 w-4" />
          <span>Cadastrar Cliente</span>
        </button>
      </div>

      {/* Selection Action Bar */}
      {selectedIds.length > 0 && (
        <div
          role="region"
          aria-label="Ações para clientes selecionados"
          className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-teal-200/90 bg-teal-50/70 px-5 py-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-teal-500/30 dark:bg-teal-950/35"
        >
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
            <span className="inline-flex items-center gap-2 font-semibold text-teal-900 dark:text-teal-200">
              <span className="flex h-6 min-w-6 items-center justify-center rounded-md bg-teal-700 px-1.5 font-mono text-xs font-bold text-white tabular-nums dark:bg-teal-600">
                {selectedIds.length}
              </span>
              <span>
                {selectedIds.length === 1 ? 'cliente selecionado' : 'clientes selecionados'}
              </span>
            </span>
            <span className="hidden text-teal-300 dark:text-teal-700 sm:inline" aria-hidden="true">
              ·
            </span>
            <span className="text-xs text-teal-900/80 tabular-nums dark:text-teal-200/80">
              Comprado:{' '}
              <strong className="font-display font-semibold">{formatBRL(selectedTotals.total_purchased)}</strong>
              {' · '}Saldo devedor:{' '}
              <strong className="font-display font-semibold">{formatBRL(selectedTotals.balance_due)}</strong>
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => setSelectedIds([])}
              className="rounded-xl border border-teal-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-[#0E1525] dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              Limpar seleção
            </button>
            <button
              type="button"
              disabled={exportingPdf}
              onClick={() => void handleExportSelectedPdf()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#090D16] px-4 py-2 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-slate-800 disabled:opacity-60 dark:bg-teal-600 dark:hover:bg-teal-500 whitespace-nowrap"
            >
              <FileText className="h-3.5 w-3.5" />
              <span>
                {exportingPdf ? 'Gerando PDF...' : `Exportar PDF Consolidado (${selectedIds.length})`}
              </span>
            </button>
          </div>
        </div>
      )}

      {/* Clients Table or Empty State */}
      {clients.length === 0 ? (
        <div className="rounded-2xl border border-slate-200/90 bg-white p-12 text-center shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800/90 dark:bg-[#0E1525]">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-400 dark:bg-slate-800 dark:text-slate-500">
            <Users className="h-6 w-6" />
          </div>
          <h3 className="mt-4 text-base font-semibold text-slate-900 dark:text-slate-100">
            Nenhum cliente cadastrado ainda
          </h3>
          <p className="mt-1.5 text-sm font-normal text-slate-600 dark:text-slate-400">
            Cadastre seus clientes com CPF validado para gerenciar fichas, contratos e parcelas.
          </p>
          <button
            type="button"
            onClick={openCreateModal}
            className="mt-5 inline-flex items-center gap-2 rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-teal-800"
          >
            <Plus className="h-4 w-4" />
            <span>Cadastrar Primeiro Cliente</span>
          </button>
        </div>
      ) : (
        <section className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800/90 dark:bg-[#0E1525]">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-[#F8FAFC] text-xs font-semibold text-slate-600 dark:border-slate-800 dark:bg-[#121A2B] dark:text-slate-300">
                <tr>
                  <th className="w-10 pl-4 pr-2 py-3.5 text-center">
                    <input
                      ref={selectAllRef}
                      type="checkbox"
                      checked={allVisibleSelected}
                      disabled={visibleIds.length === 0}
                      onChange={() => setSelectedIds((prev) => toggleSelectAllVisible(prev, visibleIds))}
                      aria-label="Selecionar todos os clientes visíveis"
                      className="h-4 w-4 cursor-pointer rounded border-slate-300 accent-teal-700 focus:ring-2 focus:ring-teal-600/30 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-600 dark:bg-[#0B111E] dark:accent-teal-500"
                    />
                  </th>
                  <th className="px-3 py-3.5">Cliente</th>
                  <th className="px-3 py-3.5 whitespace-nowrap">CPF</th>
                  <th className="px-3 py-3.5 whitespace-nowrap">Telefone</th>
                  <th className="px-3 py-3.5 text-right whitespace-nowrap">Compras</th>
                  <th className="px-3 py-3.5 text-right whitespace-nowrap">Total Pago</th>
                  <th className="px-3 py-3.5 text-right whitespace-nowrap">Saldo Devedor</th>
                  <th className="px-3 py-3.5 whitespace-nowrap">Parcelas</th>
                  <th className="pl-3 pr-4 py-3.5 text-right whitespace-nowrap">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {filtered.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="px-5 py-10 text-center text-sm text-slate-500 dark:text-slate-400">
                      Nenhum cliente encontrado para os critérios informados.
                    </td>
                  </tr>
                ) : (
                  filtered.map((c) => {
                    const isSelected = selectedIds.includes(c.id);
                    return (
                    <tr
                      key={c.id}
                      className={
                        isSelected
                          ? 'bg-teal-50/50 hover:bg-teal-50/80 dark:bg-teal-500/[0.08] dark:hover:bg-teal-500/[0.12]'
                          : 'hover:bg-slate-50/80 dark:hover:bg-white/[0.03]'
                      }
                    >
                      <td className="w-10 pl-4 pr-2 py-4 text-center">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => setSelectedIds((prev) => toggleClientSelection(prev, c.id))}
                          aria-label={`Selecionar ${c.full_name}`}
                          className="h-4 w-4 cursor-pointer rounded border-slate-300 accent-teal-700 focus:ring-2 focus:ring-teal-600/30 dark:border-slate-600 dark:bg-[#0B111E] dark:accent-teal-500"
                        />
                      </td>
                      <td className="px-3 py-4">
                        <div className="flex items-center gap-2.5 min-w-[165px]">
                          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#090D16] font-display text-xs font-bold text-white dark:bg-teal-600">
                            {getInitials(c.full_name)}
                          </div>
                          <div className="min-w-0">
                            <p className="font-semibold text-slate-900 dark:text-slate-100 leading-snug">{c.full_name}</p>
                            <p className="text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                              Cadastro em {formatDateBR(c.created_at)}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-4 font-mono text-xs text-slate-700 tabular-nums dark:text-slate-300 whitespace-nowrap">
                        {formatCpf(c.cpf)}
                      </td>
                      <td className="px-3 py-4 font-mono text-xs text-slate-700 tabular-nums dark:text-slate-300 whitespace-nowrap">
                        {c.phone}
                      </td>
                      <td className="px-3 py-4 text-right font-display font-medium tabular-nums text-slate-900 dark:text-slate-100 whitespace-nowrap">
                        {formatBRL(c.total_purchased)}
                      </td>
                      <td className="px-3 py-4 text-right font-display font-medium tabular-nums text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                        {formatBRL(c.total_paid)}
                      </td>
                      <td className="px-3 py-4 text-right font-display font-semibold tabular-nums text-slate-900 dark:text-slate-100 whitespace-nowrap">
                        {formatBRL(c.balance_due)}
                      </td>
                      <td className="px-3 py-4 text-xs tabular-nums whitespace-nowrap">
                        <span className="font-medium text-emerald-700 dark:text-emerald-400">
                          {c.paid_installments} pagas
                        </span>
                        <span className="text-slate-400"> · </span>
                        <span className="font-medium text-amber-700 dark:text-amber-400">
                          {c.pending_installments} pend.
                        </span>
                        {c.overdue_installments > 0 && (
                          <>
                            <span className="text-slate-400"> · </span>
                            <span className="font-semibold text-red-600 dark:text-red-400">
                              {c.overdue_installments} venc.
                            </span>
                          </>
                        )}
                      </td>
                      <td className="pl-3 pr-4 py-4">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => openClientProfile(c.id)}
                            aria-label={`Abrir ficha de ${c.full_name}`}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-[#141D30] dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            <span>Ficha</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditModal(c)}
                            aria-label={`Editar ${c.full_name}`}
                            className="rounded-xl border border-slate-200 bg-white p-2 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-[#141D30] dark:text-slate-200 dark:hover:bg-slate-800"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(c)}
                            aria-label={`Excluir ${c.full_name}`}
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

      {/* Slide-Over Drawer for Individual Client Profile ("Ficha Individual") */}
      {(selectedClientId !== null || profileDetail) && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-slate-950/60 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-label="Ficha individual do cliente"
        >
          <div className="flex h-full w-full max-w-3xl flex-col overflow-y-auto bg-white shadow-2xl dark:border-l dark:border-slate-800 dark:bg-[#0E1525]">
            {loadingProfile && !profileDetail ? (
              <p className="p-8 text-sm text-slate-500 dark:text-slate-400">Carregando ficha do cliente...</p>
            ) : (
              profileDetail && (
                <div>
                  <div
                    className="flex flex-wrap items-start justify-between gap-4 bg-[#090D16] px-6 py-6 text-white sm:px-8"
                    style={{
                      backgroundImage:
                        'radial-gradient(circle at 95% 20%, rgba(20, 184, 166, 0.2), transparent 50%)',
                    }}
                  >
                    <div className="flex items-start gap-4">
                      <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-teal-600 font-display text-sm font-bold text-white">
                        {getInitials(profileDetail.client.full_name)}
                      </div>
                      <div>
                        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-teal-400">
                          <UserCheck className="h-3.5 w-3.5" />
                          <span>Ficha Individual do Cliente</span>
                        </div>
                        <h3 className="mt-1 text-xl font-bold text-white">{profileDetail.client.full_name}</h3>
                        <p className="mt-1.5 text-sm font-normal text-slate-300">
                          CPF <span className="font-mono tabular-nums">{formatCpf(profileDetail.client.cpf)}</span>
                          <span aria-hidden="true"> · </span>
                          Tel. <span className="font-mono tabular-nums">{profileDetail.client.phone}</span>
                          {profileDetail.client.email && (
                            <>
                              <span aria-hidden="true"> · </span>
                              <span>{profileDetail.client.email}</span>
                            </>
                          )}
                          <span aria-hidden="true"> · </span>
                          <span>Cadastro em {formatDateBR(profileDetail.client.created_at)}</span>
                        </p>
                        {profileDetail.client.address && (
                          <p className="mt-1 text-sm font-normal text-slate-400">
                            Endereço: {profileDetail.client.address}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          const targetName = profileDetail.client.full_name;
                          onSelectClientId(null);
                          onGoToInstallments(targetName);
                        }}
                        className="rounded-xl bg-teal-600 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-teal-500 whitespace-nowrap"
                      >
                        Receber Parcelas
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onSelectClientId(null);
                        }}
                        aria-label="Fechar ficha do cliente"
                        className="rounded-xl border border-white/15 bg-white/5 p-2.5 text-slate-300 transition-colors hover:bg-white/10 hover:text-white"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  <div className="space-y-6 p-6 sm:p-8">
                    {/* Client Financial Summary */}
                    <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
                      <div className="rounded-xl bg-[#F8FAFC] p-4 dark:bg-[#141D30]">
                        <p className="text-sm font-medium text-slate-600 dark:text-slate-400">Total das Compras</p>
                        <p className="mt-1.5 font-display text-lg font-bold text-slate-900 tabular-nums dark:text-slate-100">
                          {formatBRL(profileDetail.summary.total_purchased)}
                        </p>
                      </div>
                      <div className="rounded-xl bg-[#F8FAFC] p-4 dark:bg-[#141D30]">
                        <p className="text-sm font-medium text-slate-600 dark:text-slate-400">Total Já Pago</p>
                        <p className="mt-1.5 font-display text-lg font-bold text-emerald-700 tabular-nums dark:text-emerald-400">
                          {formatBRL(profileDetail.summary.total_paid)}
                        </p>
                      </div>
                      <div className="rounded-xl bg-[#F8FAFC] p-4 dark:bg-[#141D30]">
                        <p className="text-sm font-medium text-slate-600 dark:text-slate-400">Saldo Devedor</p>
                        <p className="mt-1.5 font-display text-lg font-bold text-slate-900 tabular-nums dark:text-slate-100">
                          {formatBRL(profileDetail.summary.balance_due)}
                        </p>
                      </div>
                      <div className="rounded-xl bg-[#F8FAFC] p-4 dark:bg-[#141D30]">
                        <p className="text-sm font-medium text-slate-600 dark:text-slate-400">Parcelas Pagas</p>
                        <p className="mt-1.5 font-display text-lg font-bold text-emerald-700 tabular-nums dark:text-emerald-400">
                          {profileDetail.summary.paid_installments}
                        </p>
                      </div>
                      <div className="rounded-xl bg-[#F8FAFC] p-4 dark:bg-[#141D30]">
                        <p className="text-sm font-medium text-slate-600 dark:text-slate-400">Parcelas Pendentes</p>
                        <p className="mt-1.5 font-display text-lg font-bold text-amber-700 tabular-nums dark:text-amber-400">
                          {profileDetail.summary.pending_installments}
                        </p>
                      </div>
                      <div className="rounded-xl bg-[#F8FAFC] p-4 dark:bg-[#141D30]">
                        <p className="text-sm font-medium text-slate-600 dark:text-slate-400">Parcelas Vencidas</p>
                        <p className="mt-1.5 font-display text-lg font-bold text-red-600 tabular-nums dark:text-red-400">
                          {profileDetail.summary.overdue_installments}
                        </p>
                      </div>
                    </div>

                    {/* Contracts & Devices Bought */}
                    <div>
                      <h4 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                        Aparelhos Comprados & Contratos ({profileDetail.contracts.length})
                      </h4>
                      {profileDetail.contracts.length === 0 ? (
                        <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
                          Nenhuma compra registrada para este cliente.
                        </p>
                      ) : (
                        <div className="mt-3 divide-y divide-slate-100 rounded-2xl border border-slate-200/90 dark:divide-slate-800/80 dark:border-slate-800">
                          {profileDetail.contracts.map((ct) => (
                            <div key={ct.id} className="p-4 text-sm">
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-semibold text-slate-900 dark:text-slate-100">
                                  {ct.device_snapshot_name}
                                </span>
                                <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                                  {ct.contract_code}
                                </span>
                              </div>
                              <p className="mt-1 text-sm font-normal text-slate-600 tabular-nums dark:text-slate-400">
                                Data: {formatDateBR(ct.created_at)} · Entrada: {formatBRL(ct.down_payment)} ·{' '}
                                {ct.installments_count}x de {formatBRL(ct.installment_value)} · Total:{' '}
                                <strong className="font-semibold text-slate-900 dark:text-slate-100">
                                  {formatBRL(ct.total_client_pays)}
                                </strong>
                              </p>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div>
                      <h4 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                        Parcelas do Cliente ({profileDetail.installments.length})
                      </h4>
                      {profileDetail.installments.length === 0 ? (
                        <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">Nenhuma parcela gerada.</p>
                      ) : (
                        <div className="mt-3 overflow-hidden rounded-2xl border border-slate-200/90 dark:border-slate-800">
                          <table className="w-full text-left text-sm">
                            <thead className="bg-[#F8FAFC] text-xs font-semibold text-slate-600 dark:bg-[#121A2B] dark:text-slate-300">
                              <tr>
                                <th className="px-4 py-3">Contrato</th>
                                <th className="px-4 py-3">Parcela</th>
                                <th className="px-4 py-3">Vencimento</th>
                                <th className="px-4 py-3 text-right">Valor</th>
                                <th className="px-4 py-3">Situação</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                              {profileDetail.installments.map((inst) => (
                                <tr key={inst.id}>
                                  <td className="px-4 py-3 font-mono text-xs text-slate-600 dark:text-slate-400">
                                    {inst.contract_code}
                                  </td>
                                  <td className="px-4 py-3 text-slate-900 dark:text-slate-100">#{inst.installment_number}</td>
                                  <td className="px-4 py-3 tabular-nums text-slate-700 dark:text-slate-300">
                                    {formatDateBR(inst.due_date)}
                                  </td>
                                  <td className="px-4 py-3 text-right font-display font-medium tabular-nums text-slate-900 dark:text-slate-100">
                                    {formatBRL(inst.amount)}
                                  </td>
                                  <td className="px-4 py-3 font-semibold">
                                    {inst.effective_status === 'paga' && (
                                      <span className="text-emerald-700 dark:text-emerald-400">Paga</span>
                                    )}
                                    {inst.effective_status === 'vencida' && (
                                      <span className="text-red-600 dark:text-red-400">Vencida</span>
                                    )}
                                    {inst.effective_status === 'pendente' && (
                                      <span className="text-amber-700 dark:text-amber-400">Pendente</span>
                                    )}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )
            )}
          </div>
        </div>
      )}

      {/* Client Create/Edit Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="client-modal-title"
        >
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-[#0E1525] sm:p-7">
            <div className="flex items-center justify-between">
              <h3 id="client-modal-title" className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                {editing ? 'Editar Cliente' : 'Cadastrar Novo Cliente'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Fechar formulário de cliente"
                className="rounded-xl p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="mt-5 space-y-4">
              <div>
                <label htmlFor="cli-name" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                  Nome Completo
                </label>
                <input
                  id="cli-name"
                  type="text"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Nome completo do cliente"
                  className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
                  required
                />
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="cli-cpf" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                    CPF (validação única)
                  </label>
                  <input
                    id="cli-cpf"
                    type="text"
                    value={cpf}
                    onChange={(e) => setCpf(formatCpf(e.target.value))}
                    placeholder="000.000.000-00"
                    maxLength={14}
                    className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-sm text-slate-900 tabular-nums focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
                    required
                  />
                </div>

                <div>
                  <label htmlFor="cli-phone" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                    Telefone / WhatsApp
                  </label>
                  <input
                    id="cli-phone"
                    type="text"
                    value={phone}
                    onChange={(e) => setPhone(formatPhone(e.target.value))}
                    placeholder="(11) 99999-9999"
                    maxLength={15}
                    className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-sm text-slate-900 tabular-nums focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
                    required
                  />
                </div>
              </div>

              <div>
                <label htmlFor="cli-email" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                  E-mail (opcional)
                </label>
                <input
                  id="cli-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="cliente@email.com"
                  className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
                />
              </div>

              <div>
                <label htmlFor="cli-address" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                  Endereço (opcional)
                </label>
                <input
                  id="cli-address"
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="Rua, número e bairro"
                  className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
                />
              </div>

              <div>
                <label htmlFor="cli-notes" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                  Observações (opcional)
                </label>
                <textarea
                  id="cli-notes"
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
                />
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
                  {saving ? 'Salvando...' : editing ? 'Salvar Alterações' : 'Cadastrar Cliente'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Excluir cliente"
        description={`Tem certeza que deseja excluir o cadastro de "${deleteTarget?.full_name ?? ''}"?`}
        confirmLabel="Excluir Cliente"
        loading={saving}
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
