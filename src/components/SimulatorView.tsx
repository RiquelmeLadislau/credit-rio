import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { CheckCircle2, Smartphone, UserPlus, X } from 'lucide-react';
import {
  createContractSaleInStore,
  saveClientInStore,
  type SmtpConfigDoc,
  type StoreConfigDoc,
} from '../services/firestoreStore';
import { calculateFinancing } from '../shared/finance';
import {
  PAYMENT_METHODS,
  type ClientSummaryRow,
  type Device,
  type InterestMethod,
  type RateMode,
} from '../shared/types';
import { formatBRL, formatCpf, formatDateBR, formatPhone, getTodayIsoDate, isValidCpf } from '../shared/validators';

interface SimulatorViewProps {
  uid: string;
  storeConfig: StoreConfigDoc;
  smtpConfig: SmtpConfigDoc;
  contractsCount: number;
  devices: Device[];
  clients: ClientSummaryRow[];
  selectedDeviceId: number | null;
  onSelectDeviceId: (id: number | null) => void;
  onSaleConfirmed: () => Promise<void>;
  onRefreshData: () => Promise<void>;
  onGoToCatalog: () => void;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

function defaultFirstDueDate(): string {
  const now = new Date();
  now.setMonth(now.getMonth() + 1);
  return now.toISOString().slice(0, 10);
}

export function SimulatorView({
  uid,
  storeConfig,
  smtpConfig,
  contractsCount,
  devices,
  clients,
  selectedDeviceId,
  onSelectDeviceId,
  onSaleConfirmed,
  onRefreshData,
  onGoToCatalog,
  onNotify,
}: SimulatorViewProps) {
  const availableDevices = devices.filter((d) => d.stock_qty > 0);
  const currentDevice =
    devices.find((d) => d.id === selectedDeviceId) ?? availableDevices[0] ?? devices[0] ?? null;

  const [downPayment, setDownPayment] = useState<string>('0');
  const [installmentsCount, setInstallmentsCount] = useState<string>('6');
  const [interestRate, setInterestRate] = useState<string>('5');
  const [interestMethod, setInterestMethod] = useState<InterestMethod>('simple');
  const [rateMode, setRateMode] = useState<RateMode>('monthly');
  const [firstDueDate, setFirstDueDate] = useState<string>(defaultFirstDueDate());
  const [paymentMethod, setPaymentMethod] = useState<string>(PAYMENT_METHODS[0]);
  const [clientId, setClientId] = useState<string>(clients[0] ? String(clients[0].id) : '');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  // Quick client modal inside Simulator so user never loses simulation state
  const [quickClientOpen, setQuickClientOpen] = useState(false);
  const [qcName, setQcName] = useState('');
  const [qcCpf, setQcCpf] = useState('');
  const [qcPhone, setQcPhone] = useState('');
  const [qcError, setQcError] = useState('');
  const [qcSaving, setQcSaving] = useState(false);

  useEffect(() => {
    if (!clientId && clients[0]) {
      setClientId(String(clients[0].id));
    }
  }, [clients, clientId]);

  const simulation = useMemo(() => {
    if (!currentDevice) return { result: null, error: 'Cadastre um aparelho no catálogo para simular.' };
    try {
      const result = calculateFinancing({
        devicePrice: currentDevice.cash_price,
        costPrice: currentDevice.cost_price,
        downPayment: Number(downPayment || 0),
        installmentsCount: Number(installmentsCount || 1),
        interestRatePercent: Number(interestRate || 0),
        interestMethod,
        rateMode,
        firstDueDate: firstDueDate || getTodayIsoDate(),
      });
      return { result, error: '' };
    } catch (err) {
      return { result: null, error: (err as Error).message };
    }
  }, [currentDevice, downPayment, installmentsCount, interestRate, interestMethod, rateMode, firstDueDate]);

  async function handleQuickClientSubmit(e: FormEvent) {
    e.preventDefault();
    setQcError('');
    if (!isValidCpf(qcCpf)) {
      setQcError('CPF inválido. Confira os 11 dígitos.');
      return;
    }
    setQcSaving(true);
    try {
      const created = await saveClientInStore({
        uid,
        storeConfig,
        smtpConfig,
        existingClients: clients,
        input: {
          full_name: qcName.trim(),
          cpf: qcCpf,
          phone: qcPhone,
        },
      });
      await onRefreshData();
      setClientId(String(created.id));
      setQuickClientOpen(false);
      setQcName('');
      setQcCpf('');
      setQcPhone('');
      onNotify(`Cliente "${created.full_name}" cadastrado e selecionado para a venda.`);
    } catch (err) {
      setQcError((err as Error).message);
    } finally {
      setQcSaving(false);
    }
  }

  async function handleConfirmSale(e: FormEvent) {
    e.preventDefault();
    setError('');
    if (!currentDevice) {
      setError('Cadastre e selecione um aparelho do catálogo.');
      return;
    }
    if (currentDevice.stock_qty < 1) {
      setError('O aparelho selecionado está sem estoque.');
      return;
    }
    const selectedClient = clients.find((c) => c.id === Number(clientId));
    if (!selectedClient) {
      setError('Selecione ou cadastre o cliente comprador.');
      return;
    }
    if (simulation.error || !simulation.result) {
      setError(simulation.error || 'Parâmetros de simulação inválidos.');
      return;
    }

    setSubmitting(true);
    try {
      const contract = await createContractSaleInStore({
        uid,
        storeConfig,
        smtpConfig,
        client: selectedClient,
        device: currentDevice,
        existingContractsCount: contractsCount,
        input: {
          down_payment: Number(downPayment || 0),
          installments_count: Number(installmentsCount),
          interest_rate: Number(interestRate || 0),
          interest_method: interestMethod,
          rate_mode: rateMode,
          first_due_date: firstDueDate,
          payment_method: paymentMethod,
        },
      });
      onNotify(`Venda ${contract.contract_code} confirmada e parcelas geradas.`);
      await onSaleConfirmed();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  if (devices.length === 0) {
    return (
      <div className="rounded-2xl border border-slate-200/90 bg-white p-12 text-center shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800/90 dark:bg-[#0E1525]">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-400 dark:bg-slate-800 dark:text-slate-500">
          <Smartphone className="h-6 w-6" />
        </div>
        <h3 className="mt-4 text-base font-semibold text-slate-900 dark:text-slate-100">
          Nenhum aparelho disponível para venda
        </h3>
        <p className="mt-1.5 text-sm font-normal text-slate-600 dark:text-slate-400">
          Cadastre pelo menos um celular no catálogo para simular parcelas e registrar vendas no crediário.
        </p>
        <button
          type="button"
          onClick={onGoToCatalog}
          className="mt-5 inline-flex items-center gap-2 rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-800"
        >
          Ir para Aparelhos
        </button>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-7 xl:grid-cols-12 xl:items-start">
      {/* Configuration Form */}
      <form
        onSubmit={handleConfirmSale}
        className="space-y-6 rounded-2xl border border-slate-200/90 bg-white p-6 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800/90 dark:bg-[#0E1525] sm:p-7 xl:col-span-5"
      >
        <div>
          <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            1. Escolha o Aparelho e Condições
          </h3>
          <p className="mt-1 text-sm font-normal leading-relaxed text-slate-600 dark:text-slate-400">
            Ajuste entrada, parcelas e juros para visualizar o valor na hora.
          </p>
        </div>

        <div className="space-y-3">
          <div>
            <label htmlFor="sim-device" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
              Aparelho do Catálogo
            </label>
            <select
              id="sim-device"
              value={currentDevice ? String(currentDevice.id) : ''}
              onChange={(e) => onSelectDeviceId(e.target.value ? Number(e.target.value) : null)}
              className="mt-2 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
            >
              {devices.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} — {formatBRL(d.cash_price)}
                </option>
              ))}
            </select>
          </div>

          {currentDevice && (
            <div className="flex items-center gap-4 rounded-xl bg-[#F8FAFC] p-4 dark:bg-[#141D30]">
              {currentDevice.photo_url ? (
                <img
                  src={currentDevice.photo_url}
                  alt={currentDevice.name}
                  referrerPolicy="no-referrer"
                  className="h-14 w-16 shrink-0 rounded-lg object-cover"
                />
              ) : (
                <div className="flex h-14 w-16 shrink-0 items-center justify-center rounded-lg bg-slate-200/80 text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                  <Smartphone className="h-6 w-6" />
                </div>
              )}
              <div className="min-w-0 flex-1 space-y-1">
                <p className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">{currentDevice.name}</p>
                <p className="truncate text-sm font-normal text-slate-600 dark:text-slate-400">
                  {currentDevice.brand} · {currentDevice.storage} · {currentDevice.color}
                </p>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 pt-0.5 text-sm">
                  <span className="font-display font-semibold text-teal-700 dark:text-teal-400 tabular-nums whitespace-nowrap">
                    À vista: {formatBRL(currentDevice.cash_price)}
                  </span>
                  <span className="text-slate-400" aria-hidden="true">·</span>
                  <span className="text-slate-600 dark:text-slate-400 tabular-nums whitespace-nowrap">
                    Estoque: {currentDevice.stock_qty} un.
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="space-y-5 border-t border-slate-100 pt-5 dark:border-slate-800/80">
          <div>
            <label htmlFor="sim-down" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
              Valor da Entrada (R$)
            </label>
            <input
              id="sim-down"
              type="number"
              min="0"
              step="0.01"
              value={downPayment}
              onChange={(e) => setDownPayment(e.target.value)}
              className="mt-2 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 font-display text-sm font-medium text-slate-900 tabular-nums focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
            />
            {currentDevice && (
              <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs">
                <span className="text-slate-500 dark:text-slate-400">Atalhos:</span>
                {[
                  { label: 'Sem entrada', val: 0 },
                  { label: '20%', val: Math.round(currentDevice.cash_price * 0.2) },
                  { label: '30%', val: Math.round(currentDevice.cash_price * 0.3) },
                  { label: '50%', val: Math.round(currentDevice.cash_price * 0.5) },
                ].map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => setDownPayment(String(preset.val))}
                    className={`rounded-lg px-2.5 py-1 font-medium transition-colors whitespace-nowrap ${
                      Number(downPayment || 0) === preset.val
                        ? 'bg-slate-900 text-white dark:bg-teal-600 dark:text-white'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-[#141D30] dark:text-slate-300 dark:hover:bg-slate-800'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div>
            <label htmlFor="sim-count" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
              Quantidade de Parcelas
            </label>
            <input
              id="sim-count"
              type="number"
              min="1"
              max="36"
              step="1"
              value={installmentsCount}
              onChange={(e) => setInstallmentsCount(e.target.value)}
              className="mt-2 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 font-display text-sm font-medium text-slate-900 tabular-nums focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
            />
            <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs">
              <span className="text-slate-500 dark:text-slate-400">Opções comuns:</span>
              {[3, 6, 10, 12].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setInstallmentsCount(String(n))}
                  className={`rounded-lg px-2.5 py-1 font-medium tabular-nums transition-colors ${
                    Number(installmentsCount) === n
                      ? 'bg-slate-900 text-white dark:bg-teal-600 dark:text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-[#141D30] dark:text-slate-300 dark:hover:bg-slate-800'
                  }`}
                >
                  {n}x
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="sim-rate" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                Taxa de Juros (%)
              </label>
              <input
                id="sim-rate"
                type="number"
                min="0"
                max="100"
                step="0.1"
                value={interestRate}
                onChange={(e) => setInterestRate(e.target.value)}
                className="mt-2 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 font-display text-sm font-medium text-slate-900 tabular-nums focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
              />
            </div>

            <div>
              <label htmlFor="sim-first-due" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                Data da 1ª Parcela
              </label>
              <input
                id="sim-first-due"
                type="date"
                value={firstDueDate}
                onChange={(e) => setFirstDueDate(e.target.value)}
                className="mt-2 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 font-display text-sm font-medium text-slate-900 tabular-nums focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
                required
              />
            </div>
          </div>

          <div className="space-y-4">
            <div>
              <span className="block text-sm font-medium text-slate-700 dark:text-slate-300">Método de Juros</span>
              <div className="mt-2 grid grid-cols-2 gap-1.5 rounded-xl bg-slate-100 p-1 dark:bg-[#141D30]">
                <button
                  type="button"
                  onClick={() => setInterestMethod('simple')}
                  className={`rounded-lg px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                    interestMethod === 'simple'
                      ? 'bg-white text-slate-900 shadow-sm dark:bg-[#090D16] dark:text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  Juros Simples
                </button>
                <button
                  type="button"
                  onClick={() => setInterestMethod('compound')}
                  className={`rounded-lg px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                    interestMethod === 'compound'
                      ? 'bg-white text-slate-900 shadow-sm dark:bg-[#090D16] dark:text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  Juros Compostos
                </button>
              </div>
            </div>

            <div>
              <span className="block text-sm font-medium text-slate-700 dark:text-slate-300">Aplicação da Taxa</span>
              <div className="mt-2 grid grid-cols-2 gap-1.5 rounded-xl bg-slate-100 p-1 dark:bg-[#141D30]">
                <button
                  type="button"
                  onClick={() => setRateMode('monthly')}
                  className={`rounded-lg px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                    rateMode === 'monthly'
                      ? 'bg-white text-slate-900 shadow-sm dark:bg-[#090D16] dark:text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  Ao mês (% a.m.)
                </button>
                <button
                  type="button"
                  onClick={() => setRateMode('total')}
                  className={`rounded-lg px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                    rateMode === 'total'
                      ? 'bg-white text-slate-900 shadow-sm dark:bg-[#090D16] dark:text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  Total Fixo (%)
                </button>
              </div>
            </div>
          </div>
        </div>

        <div className="space-y-4 border-t border-slate-100 pt-5 dark:border-slate-800/80">
          <div>
            <label htmlFor="sim-pay-method" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
              Forma de Pagamento
            </label>
            <select
              id="sim-pay-method"
              value={paymentMethod}
              onChange={(e) => setPaymentMethod(e.target.value)}
              className="mt-2 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
            >
              {PAYMENT_METHODS.map((pm) => (
                <option key={pm} value={pm}>
                  {pm}
                </option>
              ))}
            </select>
          </div>

          <div>
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="sim-client"
                className="block text-sm font-medium text-slate-700 dark:text-slate-300 whitespace-nowrap"
              >
                Cliente Comprador
              </label>
              <button
                type="button"
                onClick={() => {
                  setQcError('');
                  setQuickClientOpen(true);
                }}
                className="inline-flex items-center gap-1 text-sm font-semibold text-teal-700 hover:underline dark:text-teal-400 whitespace-nowrap shrink-0"
              >
                <UserPlus className="h-3.5 w-3.5" />
                <span>Cadastrar agora</span>
              </button>
            </div>
            <select
              id="sim-client"
              value={clientId}
              onChange={(e) => setClientId(e.target.value)}
              className="mt-2 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
              required
            >
              {clients.length === 0 ? (
                <option value="">Cadastre um cliente primeiro</option>
              ) : (
                clients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.full_name} ({formatCpf(c.cpf)})
                  </option>
                ))
              )}
            </select>
          </div>
        </div>

        {(error || simulation.error) && (
          <div
            role="alert"
            className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300"
          >
            {error || simulation.error}
          </div>
        )}

        <button
          type="submit"
          disabled={submitting || Boolean(simulation.error) || !currentDevice || currentDevice.stock_qty < 1}
          className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 py-3.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-teal-800 disabled:cursor-not-allowed disabled:bg-slate-300 dark:disabled:bg-slate-800 dark:disabled:text-slate-500"
        >
          <CheckCircle2 className="h-4 w-4" />
          <span>{submitting ? 'Confirmando venda...' : 'Confirmar Venda no Crediário'}</span>
        </button>
      </form>

      {/* Live Financial Breakdown & Schedule */}
      <div className="space-y-6 xl:col-span-7">
        <section className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800/90 dark:bg-[#0E1525] sm:p-7">
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">2. Resumo da Simulação</h3>
            <p className="mt-1 text-sm font-normal text-slate-600 dark:text-slate-400">
              {interestMethod === 'simple'
                ? 'Juros Simples (incide apenas sobre o saldo inicial)'
                : 'Juros Compostos (incide mês a mês sobre o saldo)'}
              {' · '}
              {rateMode === 'monthly' ? 'Taxa ao mês' : 'Taxa fixa'}
            </p>
          </div>

          {simulation.result && (
            <div
              className="mt-5 flex flex-wrap items-center justify-between gap-4 rounded-2xl bg-[#090D16] px-6 py-5 text-white dark:border dark:border-slate-800"
              style={{
                backgroundImage:
                  'radial-gradient(circle at 95% 20%, rgba(20, 184, 166, 0.22), transparent 55%)',
              }}
            >
              <div>
                <p className="text-sm font-semibold text-slate-200">Proposta para o cliente</p>
                <p className="mt-1 text-sm font-normal text-slate-400">
                  Entrada de {formatBRL(Number(downPayment || 0))} + {simulation.result.installmentsCount} parcelas
                </p>
              </div>
              <div className="text-right">
                <p className="font-display text-2xl font-bold tracking-tight text-teal-400 tabular-nums whitespace-nowrap sm:text-3xl">
                  {simulation.result.installmentsCount}x de {formatBRL(simulation.result.installmentValue)}
                </p>
                <p className="mt-1 text-sm font-normal text-slate-300 tabular-nums">
                  Total final:{' '}
                  <strong className="font-semibold text-white">
                    {formatBRL(simulation.result.totalClientPays)}
                  </strong>
                </p>
              </div>
            </div>
          )}

          {simulation.result ? (
            <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="rounded-xl bg-[#F8FAFC] p-5 dark:bg-[#141D30]">
                <p className="text-sm font-medium text-slate-600 dark:text-slate-400">1. Restante após entrada</p>
                <p className="mt-2 font-display text-xl font-bold tracking-tight text-slate-900 tabular-nums dark:text-slate-100">
                  {formatBRL(simulation.result.remainingAfterDownPayment)}
                </p>
              </div>
              <div className="rounded-xl bg-[#F8FAFC] p-5 dark:bg-[#141D30]">
                <p className="text-sm font-medium text-slate-600 dark:text-slate-400">2. Juros aplicados</p>
                <p className="mt-2 font-display text-xl font-bold tracking-tight text-amber-700 tabular-nums dark:text-amber-400">
                  {formatBRL(simulation.result.interestAmount)}
                </p>
              </div>
              <div className="rounded-xl bg-[#F8FAFC] p-5 dark:bg-[#141D30]">
                <p className="text-sm font-medium text-slate-600 dark:text-slate-400">3. Total financiado</p>
                <p className="mt-2 font-display text-xl font-bold tracking-tight text-slate-900 tabular-nums dark:text-slate-100">
                  {formatBRL(simulation.result.financedTotal)}
                </p>
              </div>
              <div className="rounded-xl bg-[#F8FAFC] p-5 dark:bg-[#141D30]">
                <p className="text-sm font-medium text-slate-600 dark:text-slate-400">4. Valor de cada parcela</p>
                <p className="mt-2 font-display text-xl font-bold tracking-tight text-teal-700 tabular-nums dark:text-teal-400">
                  {formatBRL(simulation.result.installmentValue)}
                </p>
              </div>
              <div className="rounded-xl bg-[#F8FAFC] p-5 dark:bg-[#141D30]">
                <p className="text-sm font-medium text-slate-600 dark:text-slate-400">5. Total que o cliente pagará</p>
                <p className="mt-2 font-display text-xl font-bold tracking-tight text-slate-900 tabular-nums dark:text-slate-100">
                  {formatBRL(simulation.result.totalClientPays)}
                </p>
              </div>
              <div className="rounded-xl bg-[#F8FAFC] p-5 dark:bg-[#141D30]">
                <p className="text-sm font-medium text-slate-600 dark:text-slate-400">6. Lucro estimado da venda</p>
                <p className="mt-2 font-display text-xl font-bold tracking-tight text-emerald-700 tabular-nums dark:text-emerald-400">
                  {formatBRL(simulation.result.estimatedProfit)}
                </p>
              </div>
            </div>
          ) : (
            <p className="mt-6 text-sm text-slate-600 dark:text-slate-400">
              Ajuste os parâmetros ao lado para visualizar o cálculo completo do parcelamento.
            </p>
          )}
        </section>

        <section className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800/90 dark:bg-[#0E1525] sm:p-7">
          <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">Cronograma das Parcelas</h3>
          <p className="mt-1 text-sm font-normal text-slate-600 dark:text-slate-400">
            Vencimentos calculados mensalmente a partir da primeira parcela
          </p>

          {simulation.result && (
            <div className="mt-5 max-h-80 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800">
              <table className="w-full text-left text-sm">
                <thead className="sticky top-0 bg-slate-50 text-xs font-semibold text-slate-600 dark:bg-[#121A2B] dark:text-slate-300">
                  <tr>
                    <th className="px-5 py-3">Parcela</th>
                    <th className="px-5 py-3">Vencimento</th>
                    <th className="px-5 py-3 text-right">Valor</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {simulation.result.schedule.map((item) => (
                    <tr key={item.installmentNumber} className="hover:bg-slate-50 dark:hover:bg-white/[0.03]">
                      <td className="px-5 py-3 font-medium text-slate-900 dark:text-slate-100">
                        Parcela {item.installmentNumber}/{simulation.result!.installmentsCount}
                      </td>
                      <td className="px-5 py-3 text-slate-600 tabular-nums dark:text-slate-400">
                        {formatDateBR(item.dueDate)}
                      </td>
                      <td className="px-5 py-3 text-right font-display font-semibold text-slate-900 tabular-nums dark:text-slate-100">
                        {formatBRL(item.amount)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      {/* Quick Inline Client Registration Modal */}
      {quickClientOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="quick-client-title"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-[#0E1525]">
            <div className="flex items-center justify-between">
              <h3 id="quick-client-title" className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Cadastro Rápido de Cliente
              </h3>
              <button
                type="button"
                onClick={() => setQuickClientOpen(false)}
                aria-label="Fechar cadastro rápido"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-1 text-sm font-normal text-slate-600 dark:text-slate-400">
              O cliente será salvo e selecionado automaticamente nesta venda.
            </p>

            <form onSubmit={handleQuickClientSubmit} className="mt-5 space-y-4">
              <div>
                <label htmlFor="qc-name" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                  Nome Completo
                </label>
                <input
                  id="qc-name"
                  type="text"
                  value={qcName}
                  onChange={(e) => setQcName(e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
                  required
                />
              </div>
              <div>
                <label htmlFor="qc-cpf" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                  CPF
                </label>
                <input
                  id="qc-cpf"
                  type="text"
                  value={qcCpf}
                  onChange={(e) => setQcCpf(formatCpf(e.target.value))}
                  placeholder="000.000.000-00"
                  maxLength={14}
                  className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-sm text-slate-900 tabular-nums focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
                  required
                />
              </div>
              <div>
                <label htmlFor="qc-phone" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                  Telefone / WhatsApp
                </label>
                <input
                  id="qc-phone"
                  type="text"
                  value={qcPhone}
                  onChange={(e) => setQcPhone(formatPhone(e.target.value))}
                  placeholder="(11) 99999-9999"
                  maxLength={15}
                  className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-sm text-slate-900 tabular-nums focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
                  required
                />
              </div>

              {qcError && (
                <div
                  role="alert"
                  className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300"
                >
                  {qcError}
                </div>
              )}

              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setQuickClientOpen(false)}
                  className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-[#141D30] dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={qcSaving}
                  className="rounded-xl bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
                >
                  {qcSaving ? 'Salvando...' : 'Salvar e Selecionar'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
