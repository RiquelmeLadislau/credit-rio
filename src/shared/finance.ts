import type { InterestMethod, RateMode } from './types.js';

export interface FinancingInput {
  devicePrice: number;
  costPrice?: number;
  downPayment: number;
  installmentsCount: number;
  interestRatePercent: number;
  interestMethod: InterestMethod;
  rateMode?: RateMode;
  firstDueDate: string; // YYYY-MM-DD
}

export interface SimulatedInstallment {
  installmentNumber: number;
  dueDate: string;
  amount: number;
}

export interface FinancingResult {
  devicePrice: number;
  costPrice: number;
  downPayment: number;
  remainingAfterDownPayment: number;
  interestRatePercent: number;
  interestMethod: InterestMethod;
  rateMode: RateMode;
  installmentsCount: number;
  interestAmount: number;
  financedTotal: number;
  installmentValue: number;
  totalClientPays: number;
  estimatedProfit: number;
  schedule: SimulatedInstallment[];
}

export function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function generateInstallmentDates(firstDueDate: string, count: number): string[] {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(firstDueDate.slice(0, 10));
  if (!match) {
    throw new Error('Data da primeira parcela inválida. Use o formato AAAA-MM-DD.');
  }
  if (!Number.isInteger(count) || count < 1 || count > 60) {
    throw new Error('A quantidade de parcelas deve ser entre 1 e 60.');
  }

  const startYear = Number(match[1]);
  const startMonth = Number(match[2]); // 1..12
  const startDay = Number(match[3]);

  const dates: string[] = [];
  for (let i = 0; i < count; i++) {
    const totalMonths = startMonth - 1 + i;
    const year = startYear + Math.floor(totalMonths / 12);
    const month = (totalMonths % 12) + 1;
    const lastDayOfMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const day = Math.min(startDay, lastDayOfMonth);
    dates.push(
      `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
    );
  }
  return dates;
}

export function calculateFinancing(input: FinancingInput): FinancingResult {
  const devicePrice = round2(Number(input.devicePrice));
  const downPayment = round2(Number(input.downPayment));
  const installmentsCount = Math.trunc(Number(input.installmentsCount));
  const interestRatePercent = round2(Number(input.interestRatePercent));
  const rateMode: RateMode = input.rateMode ?? 'monthly';
  const interestMethod: InterestMethod = input.interestMethod;
  const costPrice =
    input.costPrice !== undefined && Number(input.costPrice) > 0
      ? round2(Number(input.costPrice))
      : round2(devicePrice * 0.72);

  if (!Number.isFinite(devicePrice) || devicePrice <= 0) {
    throw new Error('O valor do aparelho deve ser maior que zero.');
  }
  if (!Number.isFinite(downPayment) || downPayment < 0) {
    throw new Error('O valor da entrada não pode ser negativo.');
  }
  if (downPayment >= devicePrice) {
    throw new Error('A entrada deve ser menor que o valor do aparelho para parcelamento.');
  }
  if (!Number.isInteger(installmentsCount) || installmentsCount < 1 || installmentsCount > 60) {
    throw new Error('A quantidade de parcelas deve ser entre 1 e 60.');
  }
  if (!Number.isFinite(interestRatePercent) || interestRatePercent < 0 || interestRatePercent > 100) {
    throw new Error('A taxa de juros deve estar entre 0% e 100%.');
  }

  const remainingAfterDownPayment = round2(devicePrice - downPayment);
  const rate = interestRatePercent / 100;

  let financedTotal = remainingAfterDownPayment;
  if (rate > 0) {
    if (rateMode === 'total') {
      if (interestMethod === 'simple') {
        financedTotal = round2(remainingAfterDownPayment * (1 + rate));
      } else {
        // Compound method distributed across installments when user specifies period rate
        const perPeriodRate = Math.pow(1 + rate, 1 / installmentsCount) - 1;
        financedTotal = round2(remainingAfterDownPayment * Math.pow(1 + perPeriodRate, installmentsCount));
      }
    } else {
      if (interestMethod === 'simple') {
        financedTotal = round2(remainingAfterDownPayment * (1 + rate * installmentsCount));
      } else {
        financedTotal = round2(remainingAfterDownPayment * Math.pow(1 + rate, installmentsCount));
      }
    }
  }

  const interestAmount = round2(financedTotal - remainingAfterDownPayment);
  const totalClientPays = round2(downPayment + financedTotal);
  const baseInstallment = Math.floor((financedTotal / installmentsCount) * 100) / 100;
  const remainderCents = round2(financedTotal - baseInstallment * installmentsCount);

  const dates = generateInstallmentDates(input.firstDueDate, installmentsCount);
  const schedule: SimulatedInstallment[] = dates.map((dueDate, idx) => {
    const isLast = idx === installmentsCount - 1;
    const amount = isLast ? round2(baseInstallment + remainderCents) : round2(baseInstallment);
    return {
      installmentNumber: idx + 1,
      dueDate,
      amount,
    };
  });

  const installmentValue = round2(financedTotal / installmentsCount);
  const estimatedProfit = round2(totalClientPays - costPrice);

  return {
    devicePrice,
    costPrice,
    downPayment,
    remainingAfterDownPayment,
    interestRatePercent,
    interestMethod,
    rateMode,
    installmentsCount,
    interestAmount,
    financedTotal,
    installmentValue,
    totalClientPays,
    estimatedProfit,
    schedule,
  };
}
