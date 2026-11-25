import { useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  Check,
  Clock,
  Plus,
  ShoppingBag,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import type { DashboardData } from '../shared/types';
import { formatBRL, formatDateBR } from '../shared/validators';
import { InteractiveSalesChart } from './InteractiveSalesChart';

interface DashboardViewProps {
  data: DashboardData | null;
  devicesCount: number;
  loading: boolean;
  isDark?: boolean;
  onNavigate: (tab: 'catalog' | 'simulator' | 'clients' | 'installments' | 'reports') => void;
  onSelectClient: (clientId: number) => void;
}

export function DashboardView({
  data,
  devicesCount,
  loading,
  isDark = false,
  onNavigate,
  onSelectClient,
}: DashboardViewProps) {

  if (loading && !data) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div
              key={i}
              className="h-36 animate-pulse rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#0E1525]"
            />
          ))}
        </div>
        <div className="h-80 animate-pulse rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#0E1525]" />
      </div>
    );
  }

  if (!data) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center dark:border-slate-800 dark:bg-[#0E1525]">
        <p className="text-sm font-normal text-slate-600 dark:text-slate-400">
          Não foi possível carregar os indicadores financeiros.
        </p>
      </div>
    );
  }

  const { metrics, daily_series = [], monthly_series, upcoming_overdue, recent_contracts } = data;
  const hasAnySales = metrics.total_devices_sold > 0;
  const needsOnboarding = devicesCount === 0 || metrics.total_clients === 0 || !hasAnySales;

  const primaryKpis = [
    {
      label: 'Total Vendido em Crediário',
      value: formatBRL(metrics.total_credit_sold),
      sub: `${metrics.total_devices_sold} contrato(s) registrado(s)`,
      icon: ShoppingBag,
      iconBg: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
      valueClass: 'text-slate-900 dark:text-slate-100',
    },
    {
      label: 'Total Recebido',
      value: formatBRL(metrics.total_received),
      sub: 'Entradas + parcelas quitadas',
      icon: Wallet,
      iconBg: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400',
      valueClass: 'text-emerald-700 dark:text-emerald-400',
    },
    {
      label: 'Total a Receber',
      value: formatBRL(metrics.total_receivable),
      sub: 'Saldo em aberto de clientes',
      icon: Clock,
      iconBg: 'bg-teal-50 text-teal-700 dark:bg-teal-500/15 dark:text-teal-400',
      valueClass: 'text-slate-900 dark:text-slate-100',
    },
    {
      label: 'Parcelas Vencidas',
      value: String(metrics.overdue_installments_count),
      sub:
        metrics.overdue_installments_count > 0
          ? `${formatBRL(metrics.overdue_amount)} em atraso`
          : 'Nenhuma parcela em atraso',
      icon: AlertTriangle,
      iconBg:
        metrics.overdue_installments_count > 0
          ? 'bg-red-50 text-red-600 dark:bg-red-500/15 dark:text-red-400'
          : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400',
      valueClass:
        metrics.overdue_installments_count > 0
          ? 'text-red-600 dark:text-red-400'
          : 'text-slate-900 dark:text-slate-100',
    },
  ];

  const onboardingSteps = [
    {
      num: 1,
      step: 'Cadastrar aparelhos no estoque',
      desc: 'Informe modelo, marca, armazenamento, preço à vista e quantidade.',
      done: devicesCount > 0,
      actionLabel: devicesCount > 0 ? 'Ver Aparelhos' : 'Cadastrar Aparelho',
      onClick: () => onNavigate('catalog'),
    },
    {
      num: 2,
      step: 'Cadastrar clientes da loja',
      desc: 'Registre nome completo, CPF válido e telefone para abrir o crediário.',
      done: metrics.total_clients > 0,
      actionLabel: metrics.total_clients > 0 ? 'Ver Clientes' : 'Cadastrar Cliente',
      onClick: () => onNavigate('clients'),
    },
    {
      num: 3,
      step: 'Simular e fechar a 1ª venda',
      desc: 'Escolha o aparelho, defina entrada e parcelas e gere o carnê automaticamente.',
      done: hasAnySales,
      actionLabel: 'Fazer Nova Venda',
      onClick: () => onNavigate('simulator'),
    },
  ];

  const completedSteps = onboardingSteps.filter((s) => s.done).length;

  return (
    <div className="space-y-6">
      {/* Guided First-Run Onboarding */}
      {needsOnboarding && (
        <section className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.04)] dark:border-slate-800/90 dark:bg-[#0E1525]">
          <div className="flex flex-wrap items-center justify-between gap-4 bg-[#090D16] px-6 py-5 text-white">
            <div>
              <h2 className="text-base font-semibold text-white">Primeiros passos para começar a vender</h2>
              <p className="mt-1 text-sm font-normal text-slate-300">
                Conclua as 3 etapas abaixo para operar seu crediário com dados reais ({completedSteps}/3 concluídas).
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                onNavigate(devicesCount === 0 ? 'catalog' : metrics.total_clients === 0 ? 'clients' : 'simulator')
              }
              className="inline-flex items-center gap-1.5 rounded-xl bg-teal-600 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-teal-500 whitespace-nowrap"
            >
              <Plus className="h-4 w-4" />
              <span>
                {devicesCount === 0
                  ? 'Cadastrar 1º Aparelho'
                  : metrics.total_clients === 0
                    ? 'Cadastrar 1º Cliente'
                    : 'Realizar 1ª Venda'}
              </span>
            </button>
          </div>

          <div className="h-1 w-full bg-slate-100 dark:bg-slate-800">
            <div
              className="h-full bg-teal-600 transition-all duration-300"
              style={{ width: `${Math.max(8, (completedSteps / 3) * 100)}%` }}
            />
          </div>

          <div className="grid grid-cols-1 gap-4 p-6 md:grid-cols-3">
            {onboardingSteps.map((item) => (
              <div
                key={item.num}
                className={`flex flex-col justify-between rounded-xl p-5 transition-colors ${
                  item.done
                    ? 'bg-emerald-50/60 dark:bg-emerald-500/10'
                    : 'bg-[#F8FAFC] dark:bg-[#141D30]'
                }`}
              >
                <div>
                  <div className="flex items-center gap-2.5">
                    <span
                      className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                        item.done
                          ? 'bg-emerald-600 text-white'
                          : 'bg-slate-900 text-white dark:bg-slate-700'
                      }`}
                    >
                      {item.done ? <Check className="h-3.5 w-3.5" /> : item.num}
                    </span>
                    <span
                      className={`text-sm font-semibold ${
                        item.done
                          ? 'text-emerald-800 dark:text-emerald-300'
                          : 'text-slate-900 dark:text-slate-100'
                      }`}
                    >
                      {item.num}. {item.step}
                    </span>
                  </div>
                  <p className="mt-2.5 text-sm font-normal leading-relaxed text-slate-600 dark:text-slate-400">
                    {item.desc}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={item.onClick}
                  className="mt-4 inline-flex items-center gap-1.5 text-sm font-semibold text-teal-700 hover:text-teal-800 hover:underline dark:text-teal-400 dark:hover:text-teal-300 self-start"
                >
                  <span>{item.actionLabel}</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Executive 4-KPI Row */}
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-4">
        {primaryKpis.map((kpi) => {
          const Icon = kpi.icon;
          return (
            <div
              key={kpi.label}
              className="flex flex-col justify-between rounded-2xl border border-slate-200/90 bg-white p-6 shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-colors hover:border-slate-300 dark:border-slate-800/90 dark:bg-[#0E1525] dark:hover:border-slate-700"
            >
              <div className="flex items-start justify-between gap-3">
                <p className="text-sm font-semibold text-slate-700 dark:text-slate-300">{kpi.label}</p>
                <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${kpi.iconBg}`}>
                  <Icon className="h-4 w-4" />
                </div>
              </div>

              <p
                className={`mt-3 font-display text-[1.75rem] font-bold leading-none tracking-tight tabular-nums ${kpi.valueClass}`}
              >
                {kpi.value}
              </p>

              <p className="mt-4 border-t border-slate-100 pt-3 text-sm font-normal text-slate-600 tabular-nums dark:border-slate-800/80 dark:text-slate-400">
                {kpi.sub}
              </p>
            </div>
          );
        })}
      </div>

      {/* Secondary Operational Strip */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200/90 bg-white px-6 py-4 text-sm shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800/90 dark:bg-[#0E1525]">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-slate-600 tabular-nums dark:text-slate-400">
          <span>
            Clientes cadastrados:{' '}
            <strong className="font-display font-semibold text-slate-900 dark:text-slate-100">
              {metrics.total_clients}
            </strong>
          </span>
          <span className="hidden text-slate-300 dark:text-slate-700 sm:inline" aria-hidden="true">|</span>
          <span>
            Aparelhos vendidos:{' '}
            <strong className="font-display font-semibold text-slate-900 dark:text-slate-100">
              {metrics.total_devices_sold}
            </strong>
          </span>
          <span className="hidden text-slate-300 dark:text-slate-700 sm:inline" aria-hidden="true">|</span>
          <span>
            Vendas no mês:{' '}
            <strong className="font-display font-semibold text-slate-900 dark:text-slate-100">
              {metrics.month_sales_count} ({formatBRL(metrics.month_sales_total)})
            </strong>
          </span>
        </div>

        <button
          type="button"
          onClick={() => onNavigate('simulator')}
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-teal-700 hover:text-teal-800 dark:text-teal-400 dark:hover:text-teal-300 whitespace-nowrap"
        >
          <span>Simular Nova Venda</span>
          <ArrowRight className="h-4 w-4" />
        </button>
      </div>

      {/* Charts + Monthly Performance */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        <InteractiveSalesChart
          dailySeries={daily_series}
          monthlySeries={monthly_series}
          isDark={isDark}
        />

        <section className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800/90 dark:bg-[#0E1525] xl:col-span-4">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">Desempenho por Mês</h3>
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-teal-50 text-teal-700 dark:bg-teal-500/15 dark:text-teal-400">
              <TrendingUp className="h-4 w-4" />
            </div>
          </div>
          <p className="mt-1 text-sm font-normal text-slate-600 dark:text-slate-400">
            Resumo mensal de vendas e recebimentos
          </p>

          <div className="mt-4 divide-y divide-slate-100 dark:divide-slate-800/80">
            {monthly_series.map((m) => (
              <div key={m.month} className="flex items-center justify-between gap-3 py-3 text-sm">
                <div>
                  <p className="font-semibold text-slate-900 dark:text-slate-100">{m.label}</p>
                  <p className="text-xs text-slate-500 tabular-nums dark:text-slate-400">{m.sales_count} venda(s)</p>
                </div>
                <div className="text-right font-display tabular-nums">
                  <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">{formatBRL(m.sales_total)}</p>
                  <p className="text-xs font-medium text-teal-700 dark:text-teal-400">
                    Rec. {formatBRL(m.received_total)}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Overdue Alerts & Recent Contracts */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800/90 dark:bg-[#0E1525]">
          <div className="flex items-center justify-between gap-4 border-b border-slate-100 pb-4 dark:border-slate-800/80">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-red-50 text-red-600 dark:bg-red-500/15 dark:text-red-400">
                <CalendarClock className="h-4 w-4" />
              </div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">Parcelas Vencidas</h3>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('installments')}
              className="text-sm font-semibold text-teal-700 hover:underline dark:text-teal-400 whitespace-nowrap"
            >
              Ver todas
            </button>
          </div>

          {upcoming_overdue.length === 0 ? (
            <p className="mt-5 text-sm font-normal text-slate-600 dark:text-slate-400">
              Nenhuma parcela vencida no momento.
            </p>
          ) : (
            <div className="mt-2 divide-y divide-slate-100 dark:divide-slate-800/80">
              {upcoming_overdue.map((item) => (
                <div key={item.id} className="flex items-center justify-between gap-3 py-3.5 text-sm">
                  <div className="min-w-0">
                    <button
                      type="button"
                      onClick={() => item.client_id && onSelectClient(item.client_id)}
                      className="truncate font-semibold text-slate-900 hover:text-teal-700 hover:underline dark:text-slate-100 dark:hover:text-teal-400 text-left"
                    >
                      {item.client_name}
                    </button>
                    <p className="mt-0.5 truncate text-sm text-slate-600 dark:text-slate-400">
                      {item.contract_code} · Parcela #{item.installment_number}/{item.installments_count} · Venc.{' '}
                      <span className="font-mono tabular-nums text-red-600 dark:text-red-400">
                        {formatDateBR(item.due_date)}
                      </span>
                    </p>
                  </div>
                  <div className="shrink-0 text-right font-display tabular-nums">
                    <p className="font-semibold text-red-600 dark:text-red-400">
                      {formatBRL(item.amount - item.paid_amount)}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">Em atraso</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800/90 dark:bg-[#0E1525]">
          <div className="flex items-center justify-between gap-4 border-b border-slate-100 pb-4 dark:border-slate-800/80">
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">Vendas Recentes</h3>
            <button
              type="button"
              onClick={() => onNavigate('reports')}
              className="text-sm font-semibold text-teal-700 hover:underline dark:text-teal-400 whitespace-nowrap"
            >
              Relatórios
            </button>
          </div>

          {recent_contracts.length === 0 ? (
            <p className="mt-5 text-sm font-normal text-slate-600 dark:text-slate-400">Nenhuma venda registrada ainda.</p>
          ) : (
            <div className="mt-2 divide-y divide-slate-100 dark:divide-slate-800/80">
              {recent_contracts.map((ct) => (
                <div key={ct.id} className="flex items-center justify-between gap-3 py-3.5 text-sm">
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-slate-900 dark:text-slate-100">
                      {ct.device_snapshot_name}
                    </p>
                    <p className="mt-0.5 truncate text-sm text-slate-600 dark:text-slate-400">
                      {ct.client_name} · {ct.contract_code} · {ct.installments_count}x de{' '}
                      <span className="tabular-nums">{formatBRL(ct.installment_value)}</span>
                    </p>
                  </div>
                  <div className="shrink-0 text-right font-display tabular-nums">
                    <p className="font-semibold text-slate-900 dark:text-slate-100">
                      {formatBRL(ct.total_client_pays)}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">{formatDateBR(ct.created_at)}</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
