import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  CalendarCheck,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  DollarSign,
  ExternalLink,
  FileText,
  MessageSquare,
  Printer,
  Search,
  X,
} from 'lucide-react';
import { apiRequest, downloadProtectedFile } from '../api/client';
import {
  buildSmsBillingUrl,
  buildWhatsAppBillingUrl,
  COLLECTION_SCENARIOS,
  computeDaysOverdue,
  createDefaultCollectionTemplates,
  inferCollectionScenario,
  renderCollectionMessage,
} from '../shared/collectionTemplates';
import {
  PAYMENT_METHODS,
  type CollectionChannel,
  type CollectionScenarioKey,
  type CollectionTemplatesSettings,
  type Installment,
  type PaymentHistoryItem,
} from '../shared/types';
import { formatBRL, formatCpf, formatDateBR, getTodayIsoDate } from '../shared/validators';
import { ConfirmDialog } from './ConfirmDialog';

interface InstallmentsViewProps {
  installments: Installment[];
  storeName?: string;
  initialSearch?: string;
  onRefresh: () => Promise<void>;
  onGoToSimulator: () => void;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

export function InstallmentsView({
  installments,
  storeName = 'CrediCell Celulares',
  initialSearch = '',
  onRefresh,
  onGoToSimulator,
  onNotify,
}: InstallmentsViewProps) {
  const [search, setSearch] = useState(initialSearch);
  const [statusFilter, setStatusFilter] = useState<'todas' | 'pendente' | 'vencida' | 'paga'>('todas');
  const [payTarget, setPayTarget] = useState<Installment | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState<string>(PAYMENT_METHODS[0]);
  const [payDate, setPayDate] = useState(getTodayIsoDate());
  const [payNotes, setPayNotes] = useState('');
  const [payError, setPayError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [confirmRepayOpen, setConfirmRepayOpen] = useState(false);
  const [receiptTarget, setReceiptTarget] = useState<{
    installment: Installment;
    payments: PaymentHistoryItem[];
  } | null>(null);

  const [collectionTemplates, setCollectionTemplates] = useState<CollectionTemplatesSettings>(() =>
    createDefaultCollectionTemplates(storeName),
  );
  const [effectiveStoreName, setEffectiveStoreName] = useState(storeName);
  const [collectTarget, setCollectTarget] = useState<Installment | null>(null);
  const [collectChannel, setCollectChannel] = useState<CollectionChannel>('whatsapp');
  const [collectScenario, setCollectScenario] = useState<CollectionScenarioKey>('upcoming');
  const [collectMessage, setCollectMessage] = useState('');
  const [copiedCollectMsg, setCopiedCollectMsg] = useState(false);

  useEffect(() => {
    let active = true;
    async function loadTemplates() {
      try {
        const res = await apiRequest<{
          storeName: string;
          templates: CollectionTemplatesSettings;
        }>('/api/security/collection-templates');
        if (active) {
          setCollectionTemplates(res.templates);
          setEffectiveStoreName(res.storeName || storeName);
        }
      } catch {
        // Fallback safely to defaults if unconfigured
      }
    }
    void loadTemplates();
    return () => {
      active = false;
    };
  }, [storeName]);

  const summary = useMemo(() => {
    let overdueCount = 0;
    let overdueTotal = 0;
    let pendingCount = 0;
    let pendingTotal = 0;
    let paidCount = 0;
    let paidTotal = 0;

    installments.forEach((inst) => {
      const eff = inst.effective_status ?? inst.status;
      const rem = Math.max(0, inst.amount - inst.paid_amount);
      if (eff === 'vencida') {
        overdueCount++;
        overdueTotal += rem;
      } else if (eff === 'pendente') {
        pendingCount++;
        pendingTotal += rem;
      } else {
        paidCount++;
        paidTotal += inst.paid_amount;
      }
    });

    return { overdueCount, overdueTotal, pendingCount, pendingTotal, paidCount, paidTotal };
  }, [installments]);

  const q = search.trim().toLowerCase();
  const qDigits = q.replace(/\D/g, '');
  const filtered = installments.filter((inst) => {
    const eff = inst.effective_status ?? inst.status;
    if (statusFilter !== 'todas' && eff !== statusFilter) return false;
    if (!q) return true;
    return (
      (inst.client_name ?? '').toLowerCase().includes(q) ||
      (inst.contract_code ?? '').toLowerCase().includes(q) ||
      (inst.device_snapshot_name ?? '').toLowerCase().includes(q) ||
      (qDigits.length >= 2 && (inst.client_cpf ?? '').includes(qDigits))
    );
  });

  function openPaymentModal(inst: Installment) {
    const remaining = Math.max(0, inst.amount - inst.paid_amount);
    setPayTarget(inst);
    setPayAmount(remaining > 0 ? remaining.toFixed(2) : inst.amount.toFixed(2));
    setPayMethod(inst.payment_method || PAYMENT_METHODS[0]);
    setPayDate(getTodayIsoDate());
    setPayNotes('');
    setPayError('');
  }

  async function submitPayment(forceRepay = false) {
    if (!payTarget) return;
    setPayError('');
    setSubmitting(true);
    try {
      const res = await apiRequest<{ receipt_code: string; status: string }>(
        `/api/installments/${payTarget.id}/pay`,
        {
          method: 'POST',
          body: JSON.stringify({
            amount_paid: Number(payAmount),
            payment_method: payMethod,
            paid_at: payDate,
            notes: payNotes.trim(),
            force_repay: forceRepay,
          }),
        },
      );
      setConfirmRepayOpen(false);
      const closedTarget = payTarget;
      setPayTarget(null);
      onNotify(`Pagamento registrado (${res.receipt_code}).`);
      await onRefresh();
      await openReceiptModal(closedTarget);
    } catch (err) {
      const e = err as Error & { payload?: Record<string, unknown> };
      if (e.payload?.requires_confirmation) {
        setConfirmRepayOpen(true);
      } else {
        setPayError(e.message);
      }
    } finally {
      setSubmitting(false);
    }
  }

  function handlePayFormSubmit(e: FormEvent) {
    e.preventDefault();
    if (!payTarget) return;
    const eff = payTarget.effective_status ?? payTarget.status;
    if (eff === 'paga') {
      setConfirmRepayOpen(true);
      return;
    }
    void submitPayment(false);
  }

  async function openReceiptModal(inst: Installment) {
    try {
      const payments = await apiRequest<PaymentHistoryItem[]>(`/api/installments/${inst.id}/payments`);
      setReceiptTarget({ installment: inst, payments });
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  }

  async function handleDownloadReceiptPdf(receiptCode: string) {
    try {
      await downloadProtectedFile(`/api/payments/${receiptCode}/receipt.pdf`, `recibo-${receiptCode}.pdf`);
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  }

  function buildRenderedForInstallment(
    inst: Installment,
    channel: CollectionChannel,
    scenario: CollectionScenarioKey,
    templates: CollectionTemplatesSettings,
  ): string {
    const today = getTodayIsoDate();
    const remaining = Math.max(0, inst.amount - inst.paid_amount);
    const daysOverdue = computeDaysOverdue(inst.due_date, today);
    const templateText = templates[channel][scenario];
    return renderCollectionMessage(templateText, {
      clientName: inst.client_name ?? 'Cliente',
      amountFormatted: formatBRL(remaining > 0 ? remaining : inst.amount),
      dueDateFormatted: formatDateBR(inst.due_date),
      installmentLabel: `${inst.installment_number}/${inst.installments_count ?? 1}`,
      contractCode: inst.contract_code ?? '',
      deviceName: inst.device_snapshot_name ?? '',
      daysOverdue,
      storeName: effectiveStoreName,
      pixKey: templates.pixKey,
      signature: templates.signature,
      includeDeviceDetails: templates.includeDeviceDetails,
    });
  }

  function openCollectModal(inst: Installment) {
    const today = getTodayIsoDate();
    const initialChannel: CollectionChannel = collectionTemplates.whatsappEnabled
      ? 'whatsapp'
      : 'sms';
    const initialScenario = inferCollectionScenario(inst.due_date, today);
    setCollectTarget(inst);
    setCollectChannel(initialChannel);
    setCollectScenario(initialScenario);
    setCollectMessage(
      buildRenderedForInstallment(inst, initialChannel, initialScenario, collectionTemplates),
    );
    setCopiedCollectMsg(false);
  }

  function switchCollectTemplate(nextChannel: CollectionChannel, nextScenario: CollectionScenarioKey) {
    setCollectChannel(nextChannel);
    setCollectScenario(nextScenario);
    if (collectTarget) {
      setCollectMessage(
        buildRenderedForInstallment(collectTarget, nextChannel, nextScenario, collectionTemplates),
      );
    }
  }

  async function handleCopyCollectMessage() {
    if (!collectMessage.trim()) return;
    try {
      await navigator.clipboard.writeText(collectMessage);
      setCopiedCollectMsg(true);
      onNotify('Mensagem de cobrança copiada.');
      setTimeout(() => setCopiedCollectMsg(false), 2000);
    } catch {
      onNotify('Copie o texto manualmente.', 'error');
    }
  }

  if (installments.length === 0) {
    return (
      <div className="rounded-2xl border border-slate-200/90 bg-white p-12 text-center shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800/90 dark:bg-[#0E1525]">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-400 dark:bg-slate-800 dark:text-slate-400">
          <CalendarCheck className="h-6 w-6" />
        </div>
        <h3 className="mt-4 text-base font-semibold text-slate-900 dark:text-slate-100">Nenhuma parcela gerada ainda</h3>
        <p className="mt-1.5 text-sm font-normal text-slate-600 dark:text-slate-400">
          As parcelas aparecerão aqui automaticamente assim que você confirmar sua primeira venda no crediário.
        </p>
        <button
          type="button"
          onClick={onGoToSimulator}
          className="mt-5 inline-flex items-center gap-2 rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500"
        >
          Ir para Nova Venda
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Operational Status Summary Strip */}
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-3">
        <button
          type="button"
          onClick={() => setStatusFilter(statusFilter === 'vencida' ? 'todas' : 'vencida')}
          className={`flex flex-col justify-between rounded-2xl border bg-white p-6 text-left shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-all dark:bg-[#0E1525] ${
            statusFilter === 'vencida'
              ? 'border-red-400 ring-1 ring-red-400/30 dark:border-red-500/80 dark:ring-red-500/30'
              : 'border-slate-200/90 hover:border-red-300 dark:border-slate-800/90 dark:hover:border-red-500/50'
          }`}
        >
          <div className="flex w-full items-start justify-between gap-3">
            <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
              Parcelas Vencidas ({summary.overdueCount})
            </p>
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-red-50 text-red-600 dark:bg-red-500/10 dark:text-red-400">
              <AlertTriangle className="h-4 w-4" />
            </div>
          </div>
          <p className="mt-3 font-display text-2xl font-bold tracking-tight text-red-600 tabular-nums dark:text-red-400">
            {formatBRL(summary.overdueTotal)}
          </p>
          <p className="mt-3 border-t border-slate-100 pt-2.5 text-xs font-medium text-slate-500 dark:border-slate-800 dark:text-slate-400">
            {statusFilter === 'vencida' ? 'Filtro ativo — clique para limpar' : 'Clique para filtrar vencidas'}
          </p>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter(statusFilter === 'pendente' ? 'todas' : 'pendente')}
          className={`flex flex-col justify-between rounded-2xl border bg-white p-6 text-left shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-all dark:bg-[#0E1525] ${
            statusFilter === 'pendente'
              ? 'border-amber-400 ring-1 ring-amber-400/30 dark:border-amber-500/80 dark:ring-amber-500/30'
              : 'border-slate-200/90 hover:border-amber-300 dark:border-slate-800/90 dark:hover:border-amber-500/50'
          }`}
        >
          <div className="flex w-full items-start justify-between gap-3">
            <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
              A Vencer / Pendentes ({summary.pendingCount})
            </p>
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-400">
              <Clock className="h-4 w-4" />
            </div>
          </div>
          <p className="mt-3 font-display text-2xl font-bold tracking-tight text-amber-700 tabular-nums dark:text-amber-400">
            {formatBRL(summary.pendingTotal)}
          </p>
          <p className="mt-3 border-t border-slate-100 pt-2.5 text-xs font-medium text-slate-500 dark:border-slate-800 dark:text-slate-400">
            {statusFilter === 'pendente' ? 'Filtro ativo — clique para limpar' : 'Clique para filtrar pendentes'}
          </p>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter(statusFilter === 'paga' ? 'todas' : 'paga')}
          className={`flex flex-col justify-between rounded-2xl border bg-white p-6 text-left shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-all dark:bg-[#0E1525] ${
            statusFilter === 'paga'
              ? 'border-emerald-400 ring-1 ring-emerald-400/30 dark:border-emerald-500/80 dark:ring-emerald-500/30'
              : 'border-slate-200/90 hover:border-emerald-300 dark:border-slate-800/90 dark:hover:border-emerald-500/50'
          }`}
        >
          <div className="flex w-full items-start justify-between gap-3">
            <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
              Parcelas Pagas ({summary.paidCount})
            </p>
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-400">
              <CheckCircle2 className="h-4 w-4" />
            </div>
          </div>
          <p className="mt-3 font-display text-2xl font-bold tracking-tight text-emerald-700 tabular-nums dark:text-emerald-400">
            {formatBRL(summary.paidTotal)}
          </p>
          <p className="mt-3 border-t border-slate-100 pt-2.5 text-xs font-medium text-slate-500 dark:border-slate-800 dark:text-slate-400">
            {statusFilter === 'paga' ? 'Filtro ativo — clique para limpar' : 'Clique para filtrar pagas'}
          </p>
        </button>
      </div>

      {/* Search & Status Filters */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200/90 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800/90 dark:bg-[#0E1525]">
        <div className="relative min-w-[240px] flex-1 max-w-md">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filtrar por cliente, CPF, contrato ou aparelho..."
            aria-label="Filtrar parcelas"
            className="w-full rounded-xl border border-slate-300 bg-white py-2.5 pl-10 pr-3.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100 dark:placeholder:text-slate-500"
          />
        </div>

        <div className="flex items-center gap-1 rounded-xl bg-slate-100 p-1 dark:bg-[#141D30]">
          {(
            [
              ['todas', 'Todas'],
              ['pendente', 'Pendentes'],
              ['vencida', 'Vencidas'],
              ['paga', 'Pagas'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setStatusFilter(key)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                statusFilter === key
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-[#0E1525] dark:text-slate-100'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Installments Table */}
      <section className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800/90 dark:bg-[#0E1525]">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-[#F8FAFC] text-xs font-semibold text-slate-600 dark:border-slate-800 dark:bg-[#121A2B] dark:text-slate-400">
              <tr>
                <th className="px-5 py-3.5">Parcela</th>
                <th className="px-5 py-3.5">Cliente / Contrato</th>
                <th className="px-5 py-3.5">Vencimento</th>
                <th className="px-5 py-3.5 text-right">Valor</th>
                <th className="px-5 py-3.5 text-right">Pago</th>
                <th className="px-5 py-3.5">Situação</th>
                <th className="px-5 py-3.5">Pagamento / Forma</th>
                <th className="px-5 py-3.5 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-5 py-10 text-center text-sm text-slate-500 dark:text-slate-400">
                    Nenhuma parcela encontrada com os filtros selecionados.
                  </td>
                </tr>
              ) : (
                filtered.map((inst) => {
                  const eff = inst.effective_status ?? inst.status;
                  const remaining = Math.max(0, inst.amount - inst.paid_amount);
                  return (
                    <tr key={inst.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
                      <td className="px-5 py-4 font-mono font-semibold text-slate-900 tabular-nums whitespace-nowrap dark:text-slate-100">
                        #{inst.installment_number}/{inst.installments_count}
                      </td>
                      <td className="px-5 py-4">
                        <p className="font-semibold text-slate-900 dark:text-slate-100">{inst.client_name}</p>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          <span className="font-mono">{inst.contract_code}</span> · {inst.device_snapshot_name}
                        </p>
                      </td>
                      <td className="px-5 py-4 text-slate-700 tabular-nums whitespace-nowrap dark:text-slate-300">
                        {formatDateBR(inst.due_date)}
                      </td>
                      <td className="px-5 py-4 text-right font-display font-semibold text-slate-900 tabular-nums whitespace-nowrap dark:text-slate-100">
                        {formatBRL(inst.amount)}
                      </td>
                      <td className="px-5 py-4 text-right font-display font-medium text-emerald-700 tabular-nums whitespace-nowrap dark:text-emerald-400">
                        {formatBRL(inst.paid_amount)}
                      </td>
                      <td className="px-5 py-4 text-xs font-semibold whitespace-nowrap">
                        {eff === 'paga' && <span className="text-emerald-700 dark:text-emerald-400">Paga</span>}
                        {eff === 'vencida' && <span className="text-red-600 dark:text-red-400">Vencida</span>}
                        {eff === 'pendente' && <span className="text-amber-700 dark:text-amber-400">Pendente</span>}
                      </td>
                      <td className="px-5 py-4 text-xs text-slate-600 dark:text-slate-400">
                        {inst.paid_at ? (
                          <span>
                            {formatDateBR(inst.paid_at)} · {inst.payment_method}
                          </span>
                        ) : (
                          <span className="text-slate-500 tabular-nums whitespace-nowrap dark:text-slate-400">
                            Resta {formatBRL(remaining)}
                          </span>
                        )}
                      </td>
                      <td className="px-5 py-4">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => openPaymentModal(inst)}
                            aria-label={`Registrar pagamento parcela ${inst.installment_number} de ${inst.client_name}`}
                            className={`inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                              eff === 'paga'
                                ? 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-[#141D30] dark:text-slate-300 dark:hover:bg-slate-800'
                                : 'bg-teal-700 text-white hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500'
                            }`}
                          >
                            <DollarSign className="h-3.5 w-3.5" />
                            <span>{eff === 'paga' ? 'Novo Lanç.' : 'Receber'}</span>
                          </button>

                          {eff !== 'paga' &&
                            (collectionTemplates.whatsappEnabled || collectionTemplates.smsEnabled) && (
                              <button
                                type="button"
                                onClick={() => openCollectModal(inst)}
                                aria-label={`Cobrar parcela ${inst.installment_number} de ${inst.client_name} via WhatsApp ou SMS`}
                                className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap dark:border-slate-700 dark:bg-[#141D30] dark:text-slate-300 dark:hover:bg-slate-800"
                              >
                                <MessageSquare className="h-3.5 w-3.5" />
                                <span>Cobrar</span>
                              </button>
                            )}

                          {inst.paid_amount > 0 && (
                            <button
                              type="button"
                              onClick={() => void openReceiptModal(inst)}
                              aria-label={`Emitir recibo parcela ${inst.installment_number} de ${inst.client_name}`}
                              className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap dark:border-slate-700 dark:bg-[#141D30] dark:text-slate-300 dark:hover:bg-slate-800"
                            >
                              <FileText className="h-3.5 w-3.5" />
                              <span>Recibo</span>
                            </button>
                          )}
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

      {/* Register Payment Modal */}
      {payTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-[1px] dark:bg-slate-950/75"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pay-modal-title"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl sm:p-7 dark:border-slate-800 dark:bg-[#0E1525]">
            <div className="flex items-center justify-between">
              <h3 id="pay-modal-title" className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Registrar Pagamento de Parcela
              </h3>
              <button
                type="button"
                onClick={() => setPayTarget(null)}
                aria-label="Fechar janela de pagamento"
                className="rounded-xl p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 rounded-xl bg-[#F8FAFC] p-4 text-sm text-slate-600 dark:bg-[#141D30] dark:text-slate-300">
              <p className="font-semibold text-slate-900 dark:text-slate-100">{payTarget.client_name}</p>
              <p className="mt-0.5 text-sm font-normal text-slate-600 dark:text-slate-400">
                {payTarget.contract_code} · Parcela #{payTarget.installment_number}/{payTarget.installments_count} · Venc.{' '}
                {formatDateBR(payTarget.due_date)}
              </p>
              <p className="mt-2 font-display text-sm tabular-nums text-slate-800 dark:text-slate-200">
                Original: {formatBRL(payTarget.amount)} · Já pago: {formatBRL(payTarget.paid_amount)} · Saldo:{' '}
                <strong className="font-semibold">{formatBRL(Math.max(0, payTarget.amount - payTarget.paid_amount))}</strong>
              </p>
            </div>

            <form onSubmit={handlePayFormSubmit} className="mt-4 space-y-4">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="pay-amount" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                    Valor Recebido (R$)
                  </label>
                  {Math.max(0, payTarget.amount - payTarget.paid_amount) > 0 && (
                    <div className="flex items-center gap-1.5 text-xs">
                      <button
                        type="button"
                        onClick={() =>
                          setPayAmount((Math.max(0, payTarget.amount - payTarget.paid_amount) / 2).toFixed(2))
                        }
                        className="rounded-lg bg-slate-100 px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                      >
                        50%
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setPayAmount(Math.max(0, payTarget.amount - payTarget.paid_amount).toFixed(2))
                        }
                        className="rounded-lg bg-slate-100 px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                      >
                        Total Restante
                      </button>
                    </div>
                  )}
                </div>
                <input
                  id="pay-amount"
                  type="number"
                  min="0.01"
                  step="0.01"
                  value={payAmount}
                  onChange={(e) => setPayAmount(e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 font-mono text-sm tabular-nums focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
                  required
                />
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="pay-date" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                    Data do Pagamento
                  </label>
                  <input
                    id="pay-date"
                    type="date"
                    value={payDate}
                    onChange={(e) => setPayDate(e.target.value)}
                    className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 font-mono text-sm tabular-nums focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
                    required
                  />
                </div>

                <div>
                  <label htmlFor="pay-method" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                    Forma de Pagamento
                  </label>
                  <select
                    id="pay-method"
                    value={payMethod}
                    onChange={(e) => setPayMethod(e.target.value)}
                    className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
                  >
                    {PAYMENT_METHODS.map((pm) => (
                      <option key={pm} value={pm}>
                        {pm}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="pay-notes" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                  Observação (opcional)
                </label>
                <input
                  id="pay-notes"
                  type="text"
                  value={payNotes}
                  onChange={(e) => setPayNotes(e.target.value)}
                  placeholder="Ex.: Pagamento parcial no balcão"
                  className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100 dark:placeholder:text-slate-500"
                />
              </div>

              {payError && (
                <div
                  role="alert"
                  className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700 dark:border-red-500/30 dark:bg-red-950/50 dark:text-red-300"
                >
                  {payError}
                </div>
              )}

              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setPayTarget(null)}
                  className="rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-[#141D30] dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60 dark:bg-teal-600 dark:hover:bg-teal-500"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  <span>{submitting ? 'Registrando...' : 'Confirmar Pagamento'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Confirmation dialog when attempting to re-register an already paid installment */}
      <ConfirmDialog
        open={confirmRepayOpen}
        tone="warning"
        title="Parcela já está quitada"
        description="Esta parcela já consta como PAGA no sistema. Deseja realmente registrar um novo pagamento adicional sobre ela?"
        confirmLabel="Sim, Registrar Mesmo Assim"
        loading={submitting}
        onConfirm={() => void submitPayment(true)}
        onCancel={() => setConfirmRepayOpen(false)}
      />

      {/* Receipt Modal */}
      {receiptTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-[1px] dark:bg-slate-950/75"
          role="dialog"
          aria-modal="true"
          aria-labelledby="receipt-modal-title"
        >
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl sm:p-7 dark:border-slate-800 dark:bg-[#0E1525]">
            <div className="flex items-center justify-between border-b border-slate-200 pb-4 dark:border-slate-800">
              <div>
                <h3 id="receipt-modal-title" className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                  Recibos da Parcela #{receiptTarget.installment.installment_number}
                </h3>
                <p className="mt-0.5 text-sm text-slate-600 dark:text-slate-400">
                  {receiptTarget.installment.client_name} · CPF{' '}
                  <span className="font-mono tabular-nums">
                    {formatCpf(receiptTarget.installment.client_cpf ?? '')}
                  </span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReceiptTarget(null)}
                aria-label="Fechar recibo"
                className="rounded-xl p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 max-h-80 space-y-3 overflow-y-auto">
              {receiptTarget.payments.length === 0 ? (
                <p className="text-sm text-slate-500 dark:text-slate-400">Nenhum recibo emitido para esta parcela.</p>
              ) : (
                receiptTarget.payments.map((p) => (
                  <div
                    key={p.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-[#F8FAFC] p-4 dark:bg-[#141D30]"
                  >
                    <div>
                      <p className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">{p.receipt_code}</p>
                      <p className="mt-1 font-display text-base font-bold text-emerald-700 tabular-nums dark:text-emerald-400">
                        {formatBRL(p.amount_paid)}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                        {formatDateBR(p.paid_at)} · {p.payment_method}
                      </p>
                      {p.notes && <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{p.notes}</p>}
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleDownloadReceiptPdf(p.receipt_code)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#090D16] px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap dark:bg-slate-800 dark:hover:bg-slate-700"
                    >
                      <Printer className="h-3.5 w-3.5" />
                      <span>Baixar Recibo PDF</span>
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* WhatsApp & SMS Collection Message Modal */}
      {collectTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-[1px] dark:bg-slate-950/75"
          role="dialog"
          aria-modal="true"
          aria-labelledby="collection-modal-title"
        >
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl sm:p-7 dark:border-slate-800 dark:bg-[#0E1525]">
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-4 dark:border-slate-800">
              <div>
                <h3 id="collection-modal-title" className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Enviar Cobrança · Parcela #{collectTarget.installment_number}/{collectTarget.installments_count}
                </h3>
                <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                  {collectTarget.client_name} · {collectTarget.client_phone || 'Sem telefone cadastrado'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCollectTarget(null)}
                aria-label="Fechar janela de cobrança"
                className="rounded-xl p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-4">
              <div className="grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1 dark:bg-[#141D30]">
                {collectionTemplates.whatsappEnabled && (
                  <button
                    type="button"
                    onClick={() => switchCollectTemplate('whatsapp', collectScenario)}
                    className={`rounded-lg px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                      collectChannel === 'whatsapp'
                        ? 'bg-white text-slate-900 shadow-sm dark:bg-[#090D16] dark:text-white'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                    }`}
                  >
                    WhatsApp
                  </button>
                )}
                {collectionTemplates.smsEnabled && (
                  <button
                    type="button"
                    onClick={() => switchCollectTemplate('sms', collectScenario)}
                    className={`rounded-lg px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                      collectChannel === 'sms'
                        ? 'bg-white text-slate-900 shadow-sm dark:bg-[#090D16] dark:text-white'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                    }`}
                  >
                    SMS
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1 sm:grid-cols-4 dark:bg-[#141D30]">
                {COLLECTION_SCENARIOS.map((sc) => (
                  <button
                    key={sc.key}
                    type="button"
                    onClick={() => switchCollectTemplate(collectChannel, sc.key)}
                    className={`rounded-lg px-2 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                      collectScenario === sc.key
                        ? 'bg-white text-slate-900 shadow-sm dark:bg-[#090D16] dark:text-white'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                    }`}
                  >
                    {sc.label}
                  </button>
                ))}
              </div>

              <div>
                <label
                  htmlFor="collect-message-editor"
                  className="block text-sm font-medium text-slate-700 dark:text-slate-300"
                >
                  Mensagem Gerada ({collectChannel === 'whatsapp' ? 'WhatsApp' : 'SMS'})
                </label>
                <textarea
                  id="collect-message-editor"
                  rows={5}
                  value={collectMessage}
                  onChange={(e) => setCollectMessage(e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm leading-relaxed text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
                />
              </div>

              {(() => {
                const actionUrl =
                  collectChannel === 'whatsapp'
                    ? buildWhatsAppBillingUrl(
                        collectTarget.client_phone ?? '',
                        collectMessage,
                        collectionTemplates.countryCode,
                      )
                    : buildSmsBillingUrl(collectTarget.client_phone ?? '', collectMessage);

                return (
                  <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-slate-100 pt-4 dark:border-slate-800">
                    <button
                      type="button"
                      onClick={() => void handleCopyCollectMessage()}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap dark:border-slate-700 dark:bg-[#141D30] dark:text-slate-200 dark:hover:bg-slate-800"
                    >
                      {copiedCollectMsg ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                      <span>{copiedCollectMsg ? 'Copiado' : 'Copiar Mensagem'}</span>
                    </button>

                    {actionUrl ? (
                      <a
                        href={actionUrl}
                        target={collectChannel === 'whatsapp' ? '_blank' : undefined}
                        rel={collectChannel === 'whatsapp' ? 'noopener noreferrer' : undefined}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800 whitespace-nowrap dark:bg-teal-600 dark:hover:bg-teal-500"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        <span>{collectChannel === 'whatsapp' ? 'Abrir WhatsApp' : 'Enviar via SMS'}</span>
                      </a>
                    ) : (
                      <span className="text-xs text-amber-700 dark:text-amber-300">
                        Telefone do cliente inválido para link direto.
                      </span>
                    )}
                  </div>
                );
              })()}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
