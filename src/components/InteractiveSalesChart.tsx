import { useMemo, useState } from 'react';
import { BarChart3, TrendingUp } from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { formatCompactAxisBRL } from '../shared/chartSeries';
import type { DailyChartPoint, MonthlyChartPoint } from '../shared/types';
import { formatBRL } from '../shared/validators';

type Granularity = '14d' | '30d' | '6m';
type ChartMode = 'bar' | 'line';

interface InteractiveSalesChartProps {
  dailySeries: DailyChartPoint[];
  monthlySeries: MonthlyChartPoint[];
  isDark: boolean;
}

interface UnifiedChartPoint {
  label: string;
  tooltipTitle: string;
  sales_total: number;
  received_total: number;
  estimated_profit: number;
  sales_count: number;
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: ReadonlyArray<{ payload?: UnifiedChartPoint }>;
  isDark: boolean;
}

function ChartTooltipContent({ active, payload, isDark }: CustomTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const point = payload[0]?.payload;
  if (!point) return null;

  return (
    <div
      className={`min-w-[220px] rounded-xl border p-3.5 shadow-lg backdrop-blur-md ${
        isDark
          ? 'border-slate-700 bg-[#0B111E]/95 text-slate-100 shadow-black/50'
          : 'border-slate-200 bg-white/95 text-slate-900 shadow-slate-900/10'
      }`}
    >
      <div className="flex items-center justify-between gap-3 border-b border-slate-100 pb-2 dark:border-slate-800">
        <span className="font-display text-sm font-semibold">{point.tooltipTitle}</span>
        <span
          className={`rounded-md px-1.5 py-0.5 text-[11px] font-semibold tabular-nums ${
            isDark ? 'bg-slate-800 text-slate-300' : 'bg-slate-100 text-slate-600'
          }`}
        >
          {point.sales_count} venda(s)
        </span>
      </div>

      <div className="mt-2.5 space-y-1.5 text-xs tabular-nums">
        <div className="flex items-center justify-between gap-4">
          <span className="inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
            <span
              className="h-2.5 w-2.5 rounded-sm"
              style={{ backgroundColor: isDark ? '#94A3B8' : '#0F172A' }}
            />
            Vendas
          </span>
          <strong className="font-display text-sm font-bold text-slate-900 dark:text-slate-100">
            {formatBRL(point.sales_total)}
          </strong>
        </div>

        <div className="flex items-center justify-between gap-4">
          <span className="inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
            <span
              className="h-2.5 w-2.5 rounded-sm"
              style={{ backgroundColor: isDark ? '#2DD4BF' : '#0D9488' }}
            />
            Recebido
          </span>
          <strong className="font-display text-sm font-bold text-teal-700 dark:text-teal-400">
            {formatBRL(point.received_total)}
          </strong>
        </div>

        <div className="flex items-center justify-between gap-4 border-t border-slate-100 pt-1.5 dark:border-slate-800">
          <span className="text-slate-500 dark:text-slate-400">Lucro estimado</span>
          <strong className="font-display font-semibold text-emerald-700 dark:text-emerald-400">
            {formatBRL(point.estimated_profit)}
          </strong>
        </div>
      </div>
    </div>
  );
}

export function InteractiveSalesChart({
  dailySeries,
  monthlySeries,
  isDark,
}: InteractiveSalesChartProps) {
  const [granularity, setGranularity] = useState<Granularity>('14d');
  const [chartMode, setChartMode] = useState<ChartMode>('bar');

  const chartData = useMemo<UnifiedChartPoint[]>(() => {
    if (granularity === '6m') {
      return monthlySeries.map((m) => ({
        label: m.label,
        tooltipTitle: m.label,
        sales_total: m.sales_total,
        received_total: m.received_total,
        estimated_profit: m.estimated_profit,
        sales_count: m.sales_count,
      }));
    }

    const sliceCount = granularity === '14d' ? 14 : 30;
    return dailySeries.slice(-sliceCount).map((d) => ({
      label: d.label,
      tooltipTitle: d.full_label,
      sales_total: d.sales_total,
      received_total: d.received_total,
      estimated_profit: d.estimated_profit,
      sales_count: d.sales_count,
    }));
  }, [dailySeries, monthlySeries, granularity]);

  const periodTotals = useMemo(() => {
    return chartData.reduce(
      (acc, item) => ({
        sales: acc.sales + item.sales_total,
        received: acc.received + item.received_total,
        profit: acc.profit + item.estimated_profit,
        count: acc.count + item.sales_count,
      }),
      { sales: 0, received: 0, profit: 0, count: 0 },
    );
  }, [chartData]);

  const salesStroke = isDark ? '#CBD5E1' : '#0F172A';
  const receivedStroke = isDark ? '#2DD4BF' : '#0D9488';
  const gridStroke = isDark ? '#1E293B' : '#E2E8F0';
  const axisTickColor = isDark ? '#94A3B8' : '#64748B';
  const xInterval = granularity === '30d' ? 3 : granularity === '14d' ? 1 : 0;

  return (
    <section className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800/90 dark:bg-[#0E1525] xl:col-span-8">
      {/* Header & Interactive Controls */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Vendas e Recebimentos {granularity === '6m' ? 'Mensais' : 'Diários'}
          </h3>
          <p className="mt-1 text-sm font-normal text-slate-600 dark:text-slate-400">
            Passe o cursor sobre as {chartMode === 'bar' ? 'colunas' : 'linhas'} para ver valores exatos por{' '}
            {granularity === '6m' ? 'mês' : 'dia'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Granularity Toggle */}
          <div
            className="flex items-center gap-1 rounded-xl bg-slate-100 p-1 dark:bg-[#141D30]"
            role="group"
            aria-label="Período do gráfico"
          >
            {(
              [
                ['14d', '14 dias'],
                ['30d', '30 dias'],
                ['6m', '6 meses'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-pressed={granularity === key}
                onClick={() => setGranularity(key)}
                className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                  granularity === key
                    ? 'bg-white text-slate-900 shadow-sm dark:bg-[#0E1525] dark:text-slate-100'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Chart Type Toggle (Colunas vs Linhas) */}
          <div
            className="flex items-center gap-1 rounded-xl bg-slate-100 p-1 dark:bg-[#141D30]"
            role="group"
            aria-label="Tipo de visualização do gráfico"
          >
            <button
              type="button"
              aria-pressed={chartMode === 'bar'}
              onClick={() => setChartMode('bar')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                chartMode === 'bar'
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-[#0E1525] dark:text-slate-100'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              <BarChart3 className="h-3.5 w-3.5" />
              <span>Colunas</span>
            </button>
            <button
              type="button"
              aria-pressed={chartMode === 'line'}
              onClick={() => setChartMode('line')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                chartMode === 'line'
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-[#0E1525] dark:text-slate-100'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              <TrendingUp className="h-3.5 w-3.5" />
              <span>Linhas</span>
            </button>
          </div>
        </div>
      </div>

      {/* Period Summary + Legend */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-[#F8FAFC] px-4 py-2.5 text-xs tabular-nums dark:bg-[#141D30]">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-slate-600 dark:text-slate-400">
          <span>
            No período:{' '}
            <strong className="font-display font-semibold text-slate-900 dark:text-slate-100">
              {formatBRL(periodTotals.sales)}
            </strong>{' '}
            em vendas ({periodTotals.count} un.)
          </span>
          <span className="hidden text-slate-300 dark:text-slate-700 sm:inline" aria-hidden="true">
            ·
          </span>
          <span>
            Recebido:{' '}
            <strong className="font-display font-semibold text-teal-700 dark:text-teal-400">
              {formatBRL(periodTotals.received)}
            </strong>
          </span>
        </div>

        <div className="flex items-center gap-4 text-xs font-medium text-slate-700 dark:text-slate-300">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-slate-900 dark:bg-slate-300" aria-hidden="true" />
            Vendas
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-teal-600 dark:bg-teal-400" aria-hidden="true" />
            Recebido
          </span>
        </div>
      </div>

      {/* Interactive Recharts Canvas */}
      <div
        className="mt-4 h-72 w-full"
        role="img"
        aria-label="Gráfico interativo de vendas e recebimentos"
        data-testid="interactive-sales-chart"
      >
        <ResponsiveContainer width="100%" height={288} minWidth={240}>
          {chartMode === 'bar' ? (
            <BarChart data={chartData} margin={{ top: 12, right: 12, left: 4, bottom: 4 }} barGap={4}>
              <defs>
                <linearGradient id="rcSalesGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={isDark ? '#CBD5E1' : '#0F172A'} stopOpacity={0.95} />
                  <stop offset="100%" stopColor={isDark ? '#64748B' : '#334155'} stopOpacity={0.85} />
                </linearGradient>
                <linearGradient id="rcReceivedGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={isDark ? '#2DD4BF' : '#0D9488'} stopOpacity={0.95} />
                  <stop offset="100%" stopColor={isDark ? '#0D9488' : '#14B8A6'} stopOpacity={0.85} />
                </linearGradient>
              </defs>

              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={gridStroke} />
              <XAxis
                dataKey="label"
                interval={xInterval}
                tickLine={false}
                axisLine={{ stroke: gridStroke }}
                tick={{ fill: axisTickColor, fontSize: 11 }}
                dy={6}
              />
              <YAxis
                tickLine={false}
                axisLine={false}
                width={66}
                tickFormatter={formatCompactAxisBRL}
                tick={{ fill: axisTickColor, fontSize: 11 }}
              />
              <Tooltip
                cursor={{ fill: isDark ? 'rgba(148, 163, 184, 0.08)' : 'rgba(15, 23, 42, 0.04)' }}
                content={(props) => (
                  <ChartTooltipContent
                    active={props.active}
                    payload={props.payload as ReadonlyArray<{ payload?: UnifiedChartPoint }>}
                    isDark={isDark}
                  />
                )}
              />
              <Bar
                dataKey="sales_total"
                name="Vendas"
                fill="url(#rcSalesGrad)"
                radius={[6, 6, 0, 0]}
                maxBarSize={26}
              />
              <Bar
                dataKey="received_total"
                name="Recebido"
                fill="url(#rcReceivedGrad)"
                radius={[6, 6, 0, 0]}
                maxBarSize={26}
              />
            </BarChart>
          ) : (
            <AreaChart data={chartData} margin={{ top: 12, right: 12, left: 4, bottom: 4 }}>
              <defs>
                <linearGradient id="rcSalesArea" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor={salesStroke} stopOpacity={isDark ? 0.24 : 0.16} />
                  <stop offset="95%" stopColor={salesStroke} stopOpacity={0.01} />
                </linearGradient>
                <linearGradient id="rcReceivedArea" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor={receivedStroke} stopOpacity={isDark ? 0.28 : 0.2} />
                  <stop offset="95%" stopColor={receivedStroke} stopOpacity={0.01} />
                </linearGradient>
              </defs>

              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={gridStroke} />
              <XAxis
                dataKey="label"
                interval={xInterval}
                tickLine={false}
                axisLine={{ stroke: gridStroke }}
                tick={{ fill: axisTickColor, fontSize: 11 }}
                dy={6}
              />
              <YAxis
                tickLine={false}
                axisLine={false}
                width={66}
                tickFormatter={formatCompactAxisBRL}
                tick={{ fill: axisTickColor, fontSize: 11 }}
              />
              <Tooltip
                cursor={{ stroke: isDark ? '#475569' : '#94A3B8', strokeDasharray: '4 4' }}
                content={(props) => (
                  <ChartTooltipContent
                    active={props.active}
                    payload={props.payload as ReadonlyArray<{ payload?: UnifiedChartPoint }>}
                    isDark={isDark}
                  />
                )}
              />
              <Area
                type="monotone"
                dataKey="sales_total"
                name="Vendas"
                stroke={salesStroke}
                strokeWidth={2.5}
                fillOpacity={1}
                fill="url(#rcSalesArea)"
                activeDot={{ r: 5, strokeWidth: 2, fill: isDark ? '#0E1525' : '#FFFFFF' }}
              />
              <Area
                type="monotone"
                dataKey="received_total"
                name="Recebido"
                stroke={receivedStroke}
                strokeWidth={2.5}
                fillOpacity={1}
                fill="url(#rcReceivedArea)"
                activeDot={{ r: 5, strokeWidth: 2, fill: isDark ? '#0E1525' : '#FFFFFF' }}
              />
            </AreaChart>
          )}
        </ResponsiveContainer>
      </div>
    </section>
  );
}
