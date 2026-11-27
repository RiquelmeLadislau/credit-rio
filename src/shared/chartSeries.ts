import { round2 } from './finance.js';
import type { DailyChartPoint, MonthlyChartPoint } from './types.js';

export interface ContractChartRow {
  created_at: string;
  total_client_pays: number;
  down_payment: number;
  estimated_profit: number;
}

export interface PaymentChartRow {
  paid_at: string;
  amount_paid: number;
}

export function getMonthLabel(ym: string): string {
  const [y, m] = ym.split('-');
  const names = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
  const idx = Number(m) - 1;
  return `${names[idx] ?? m}/${y?.slice(2) ?? ''}`;
}

export function formatDayShortLabel(isoDate: string): string {
  const parts = isoDate.slice(0, 10).split('-');
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}/${parts[1]}`;
}

export function formatDayFullLabel(isoDate: string): string {
  const parts = isoDate.slice(0, 10).split('-');
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

export function buildMonthlySeries(params: {
  contracts: ContractChartRow[];
  payments: PaymentChartRow[];
  currentMonth: string; // YYYY-MM
  monthsCount?: number;
}): MonthlyChartPoint[] {
  const { contracts, payments, currentMonth, monthsCount = 6 } = params;
  const [curY, curM] = currentMonth.split('-').map(Number);

  const months: string[] = [];
  for (let offset = monthsCount - 1; offset >= 0; offset--) {
    const date = new Date(Date.UTC(curY, curM - 1 - offset, 1));
    const y = date.getUTCFullYear();
    const m = String(date.getUTCMonth() + 1).padStart(2, '0');
    months.push(`${y}-${m}`);
  }

  return months.map((ym) => {
    const mContracts = contracts.filter((c) => c.created_at.slice(0, 7) === ym);
    const mPayments = payments.filter((p) => p.paid_at.slice(0, 7) === ym);
    const downInMonth = mContracts.reduce((acc, c) => acc + c.down_payment, 0);
    const installmentsInMonth = mPayments.reduce((acc, p) => acc + p.amount_paid, 0);

    return {
      month: ym,
      label: getMonthLabel(ym),
      sales_total: round2(mContracts.reduce((acc, c) => acc + c.total_client_pays, 0)),
      sales_count: mContracts.length,
      received_total: round2(downInMonth + installmentsInMonth),
      estimated_profit: round2(mContracts.reduce((acc, c) => acc + c.estimated_profit, 0)),
    };
  });
}

export function buildDailySeries(params: {
  contracts: ContractChartRow[];
  payments: PaymentChartRow[];
  todayIso: string; // YYYY-MM-DD
  daysCount?: number;
}): DailyChartPoint[] {
  const { contracts, payments, todayIso, daysCount = 30 } = params;
  const [curY, curM, curD] = todayIso.slice(0, 10).split('-').map(Number);

  const days: string[] = [];
  for (let offset = daysCount - 1; offset >= 0; offset--) {
    const date = new Date(Date.UTC(curY, curM - 1, curD - offset));
    const y = date.getUTCFullYear();
    const m = String(date.getUTCMonth() + 1).padStart(2, '0');
    const d = String(date.getUTCDate()).padStart(2, '0');
    days.push(`${y}-${m}-${d}`);
  }

  // Group in O(N) maps so daily aggregation stays fast regardless of DB size
  const contractsByDay = new Map<string, ContractChartRow[]>();
  for (const c of contracts) {
    const dayKey = c.created_at.slice(0, 10);
    const list = contractsByDay.get(dayKey);
    if (list) list.push(c);
    else contractsByDay.set(dayKey, [c]);
  }

  const paymentsByDay = new Map<string, number>();
  for (const p of payments) {
    const dayKey = p.paid_at.slice(0, 10);
    paymentsByDay.set(dayKey, (paymentsByDay.get(dayKey) ?? 0) + p.amount_paid);
  }

  return days.map((isoDay) => {
    const dContracts = contractsByDay.get(isoDay) ?? [];
    const downInDay = dContracts.reduce((acc, c) => acc + c.down_payment, 0);
    const installmentsInDay = paymentsByDay.get(isoDay) ?? 0;

    return {
      date: isoDay,
      label: formatDayShortLabel(isoDay),
      full_label: formatDayFullLabel(isoDay),
      sales_total: round2(dContracts.reduce((acc, c) => acc + c.total_client_pays, 0)),
      sales_count: dContracts.length,
      received_total: round2(downInDay + installmentsInDay),
      estimated_profit: round2(dContracts.reduce((acc, c) => acc + c.estimated_profit, 0)),
    };
  });
}

export function formatCompactAxisBRL(value: number): string {
  if (value === 0) return 'R$ 0';
  if (value >= 1000) {
    const k = value / 1000;
    const formatted = Number.isInteger(k) ? String(k) : k.toFixed(1).replace('.', ',');
    return `R$ ${formatted}k`;
  }
  return `R$ ${Math.round(value)}`;
}
