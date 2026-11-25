import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDailySeries,
  buildMonthlySeries,
  formatCompactAxisBRL,
} from './chartSeries';

test('buildDailySeries generates contiguous calendar days and aggregates sales + down payments + installment payments', () => {
  const series = buildDailySeries({
    todayIso: '2026-11-25',
    daysCount: 5,
    contracts: [
      {
        created_at: '2026-11-23T14:20:00Z',
        total_client_pays: 1290,
        down_payment: 300,
        estimated_profit: 390,
      },
      {
        created_at: '2026-11-25 10:00:00',
        total_client_pays: 2000,
        down_payment: 500,
        estimated_profit: 600,
      },
    ],
    payments: [
      { paid_at: '2026-11-24', amount_paid: 165 },
      { paid_at: '2026-11-25', amount_paid: 165 },
    ],
  });

  assert.equal(series.length, 5);
  assert.deepEqual(
    series.map((d) => d.date),
    ['2026-11-21', '2026-11-22', '2026-11-23', '2026-11-24', '2026-11-25'],
  );

  // Day with contract only
  assert.equal(series[2].label, '23/11');
  assert.equal(series[2].full_label, '23/11/2026');
  assert.equal(series[2].sales_total, 1290);
  assert.equal(series[2].sales_count, 1);
  assert.equal(series[2].received_total, 300);
  assert.equal(series[2].estimated_profit, 390);

  // Day with installment payment only
  assert.equal(series[3].sales_total, 0);
  assert.equal(series[3].received_total, 165);

  // Day with contract + down payment + installment payment
  assert.equal(series[4].sales_total, 2000);
  assert.equal(series[4].received_total, 665);
  assert.equal(series[4].estimated_profit, 600);
});

test('buildMonthlySeries spans month boundaries cleanly', () => {
  const series = buildMonthlySeries({
    currentMonth: '2026-02',
    monthsCount: 4,
    contracts: [
      {
        created_at: '2025-12-10T10:00:00Z',
        total_client_pays: 1500,
        down_payment: 250,
        estimated_profit: 400,
      },
    ],
    payments: [{ paid_at: '2026-01-15', amount_paid: 200 }],
  });

  assert.deepEqual(
    series.map((m) => m.month),
    ['2025-11', '2025-12', '2026-01', '2026-02'],
  );
  assert.equal(series[1].label, 'Dez/25');
  assert.equal(series[1].sales_total, 1500);
  assert.equal(series[1].received_total, 250);
  assert.equal(series[2].label, 'Jan/26');
  assert.equal(series[2].received_total, 200);
});

test('formatCompactAxisBRL formats zero, hundreds, and thousands cleanly', () => {
  assert.equal(formatCompactAxisBRL(0), 'R$ 0');
  assert.equal(formatCompactAxisBRL(750), 'R$ 750');
  assert.equal(formatCompactAxisBRL(1500), 'R$ 1,5k');
  assert.equal(formatCompactAxisBRL(2000), 'R$ 2k');
});
