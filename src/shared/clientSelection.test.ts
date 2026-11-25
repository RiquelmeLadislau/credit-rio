import test from 'node:test';
import assert from 'node:assert/strict';
import {
  areAllVisibleSelected,
  areSomeVisibleSelected,
  parseValidClientIds,
  pruneMissingSelection,
  summarizeSelectedClients,
  toggleClientSelection,
  toggleSelectAllVisible,
} from './clientSelection';

test('toggleClientSelection adds and removes individual client IDs without duplicates', () => {
  let selected: number[] = [];
  selected = toggleClientSelection(selected, 10);
  selected = toggleClientSelection(selected, 20);
  assert.deepEqual(selected, [10, 20]);

  selected = toggleClientSelection(selected, 10);
  assert.deepEqual(selected, [20]);
});

test('toggleSelectAllVisible preserves off-filter selections and handles partial/full states', () => {
  // Client 99 is selected outside current search filter [1, 2]
  let selected = [99, 1];
  assert.equal(areAllVisibleSelected(selected, [1, 2]), false);
  assert.equal(areSomeVisibleSelected(selected, [1, 2]), true);

  selected = toggleSelectAllVisible(selected, [1, 2]);
  assert.deepEqual(selected, [99, 1, 2]);
  assert.equal(areAllVisibleSelected(selected, [1, 2]), true);
  assert.equal(areSomeVisibleSelected(selected, [1, 2]), false);

  // Clicking select-all again clears only visible [1, 2], keeping 99
  selected = toggleSelectAllVisible(selected, [1, 2]);
  assert.deepEqual(selected, [99]);
});

test('pruneMissingSelection removes deleted client IDs', () => {
  assert.deepEqual(pruneMissingSelection([1, 2, 3], [2, 3, 4]), [2, 3]);
});

test('parseValidClientIds validates positive integer IDs and deduplicates', () => {
  assert.deepEqual(parseValidClientIds([3, '5', 3]), [3, 5]);
  assert.throws(() => parseValidClientIds([]), /Selecione pelo menos um cliente/);
  assert.throws(() => parseValidClientIds([1, -2]), /inválido/);
  assert.throws(() => parseValidClientIds('1,2'), /Selecione pelo menos um cliente/);
});

test('summarizeSelectedClients aggregates totals accurately', () => {
  const totals = summarizeSelectedClients([
    {
      total_contracts: 1,
      total_purchased: 1290,
      total_paid: 465,
      balance_due: 825,
      paid_installments: 1,
      pending_installments: 5,
      overdue_installments: 0,
    },
    {
      total_contracts: 2,
      total_purchased: 3000.5,
      total_paid: 1000.25,
      balance_due: 2000.25,
      paid_installments: 2,
      pending_installments: 4,
      overdue_installments: 1,
    },
  ]);

  assert.equal(totals.clients_count, 2);
  assert.equal(totals.total_contracts, 3);
  assert.equal(totals.total_purchased, 4290.5);
  assert.equal(totals.total_paid, 1465.25);
  assert.equal(totals.balance_due, 2825.25);
  assert.equal(totals.paid_installments, 3);
  assert.equal(totals.pending_installments, 9);
  assert.equal(totals.overdue_installments, 1);
});
