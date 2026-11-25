import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateFinancing, generateInstallmentDates, round2 } from './finance';
import { formatCpf, getEffectiveInstallmentStatus, isValidCpf } from './validators';

test('juros simples mensal: calculo exato conforme exemplo base', () => {
  // Aparelho: R$ 1.200,00 | Entrada: R$ 300,00 | Financiado: R$ 900,00 | Juros: 10% | 6x
  const result = calculateFinancing({
    devicePrice: 1200,
    costPrice: 850,
    downPayment: 300,
    installmentsCount: 6,
    interestRatePercent: 10,
    interestMethod: 'simple',
    rateMode: 'monthly',
    firstDueDate: '2026-12-10',
  });

  assert.equal(result.remainingAfterDownPayment, 900);
  assert.equal(result.interestAmount, 540);
  assert.equal(result.financedTotal, 1440);
  assert.equal(result.installmentValue, 240);
  assert.equal(result.totalClientPays, 1740);
  assert.equal(result.estimatedProfit, 890); // 1740 - 850
  assert.equal(result.schedule.length, 6);
  const scheduleSum = round2(result.schedule.reduce((acc, s) => acc + s.amount, 0));
  assert.equal(scheduleSum, result.financedTotal);
});

test('juros simples sobre taxa total fixa (10% no periodo)', () => {
  const result = calculateFinancing({
    devicePrice: 1200,
    costPrice: 850,
    downPayment: 300,
    installmentsCount: 6,
    interestRatePercent: 10,
    interestMethod: 'simple',
    rateMode: 'total',
    firstDueDate: '2026-12-10',
  });

  assert.equal(result.remainingAfterDownPayment, 900);
  assert.equal(result.interestAmount, 90);
  assert.equal(result.financedTotal, 990);
  assert.equal(result.installmentValue, 165);
  assert.equal(result.totalClientPays, 1290);
});

test('juros compostos mensal: capitalizacao exponencial e reconciliacao de centavos', () => {
  const result = calculateFinancing({
    devicePrice: 1200,
    costPrice: 850,
    downPayment: 300,
    installmentsCount: 6,
    interestRatePercent: 10,
    interestMethod: 'compound',
    rateMode: 'monthly',
    firstDueDate: '2026-12-10',
  });

  // 900 * (1.1)^6 = 1594.4049 -> 1594.40
  assert.equal(result.financedTotal, 1594.4);
  assert.equal(result.interestAmount, 694.4);
  assert.equal(result.totalClientPays, 1894.4);
  const scheduleSum = round2(result.schedule.reduce((acc, s) => acc + s.amount, 0));
  assert.equal(scheduleSum, 1594.4);
});

test('sem entrada e sem juros (0%) divide o valor integral igualmente', () => {
  const result = calculateFinancing({
    devicePrice: 1500,
    downPayment: 0,
    installmentsCount: 3,
    interestRatePercent: 0,
    interestMethod: 'compound',
    rateMode: 'monthly',
    firstDueDate: '2026-12-05',
  });

  assert.equal(result.remainingAfterDownPayment, 1500);
  assert.equal(result.interestAmount, 0);
  assert.equal(result.financedTotal, 1500);
  assert.equal(result.installmentValue, 500);
  assert.equal(result.totalClientPays, 1500);
});

test('geracao de datas respeita fim de mes e anos bissextos', () => {
  const dates = generateInstallmentDates('2027-01-31', 4);
  assert.deepEqual(dates, ['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30']);

  const leapDates = generateInstallmentDates('2028-01-31', 2);
  assert.deepEqual(leapDates, ['2028-01-31', '2028-02-29']);
});

test('validacao de entradas invalidas no simulador', () => {
  assert.throws(() =>
    calculateFinancing({
      devicePrice: 1200,
      downPayment: 1200,
      installmentsCount: 6,
      interestRatePercent: 5,
      interestMethod: 'simple',
      firstDueDate: '2026-12-10',
    }),
  );
  assert.throws(() =>
    calculateFinancing({
      devicePrice: 1200,
      downPayment: -50,
      installmentsCount: 6,
      interestRatePercent: 5,
      interestMethod: 'simple',
      firstDueDate: '2026-12-10',
    }),
  );
});

test('validacao e formatacao de CPF brasileiro', () => {
  assert.equal(isValidCpf('52998224725'), true);
  assert.equal(isValidCpf('529.982.247-25'), true);
  assert.equal(isValidCpf('111.111.111-11'), false);
  assert.equal(isValidCpf('52998224720'), false);
  assert.equal(formatCpf('52998224725'), '529.982.247-25');
});

test('classificacao efetiva de parcela vencida, pendente e paga', () => {
  assert.equal(getEffectiveInstallmentStatus('pendente', '2026-11-20', 0, 200, '2026-11-25'), 'vencida');
  assert.equal(getEffectiveInstallmentStatus('pendente', '2026-11-30', 0, 200, '2026-11-25'), 'pendente');
  assert.equal(getEffectiveInstallmentStatus('paga', '2026-11-20', 200, 200, '2026-11-25'), 'paga');
});
