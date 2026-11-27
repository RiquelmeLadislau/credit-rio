import { round2 } from './finance.js';

export interface ClientConsolidatedMetrics {
  total_contracts: number;
  total_purchased: number;
  total_paid: number;
  balance_due: number;
  paid_installments: number;
  pending_installments: number;
  overdue_installments: number;
}

export interface ConsolidatedClientTotals {
  clients_count: number;
  total_contracts: number;
  total_purchased: number;
  total_paid: number;
  balance_due: number;
  paid_installments: number;
  pending_installments: number;
  overdue_installments: number;
}

export function toggleClientSelection(selectedIds: number[], clientId: number): number[] {
  if (selectedIds.includes(clientId)) {
    return selectedIds.filter((id) => id !== clientId);
  }
  return [...selectedIds, clientId];
}

export function toggleSelectAllVisible(selectedIds: number[], visibleIds: number[]): number[] {
  if (visibleIds.length === 0) return selectedIds;
  const allVisibleSelected = visibleIds.every((id) => selectedIds.includes(id));
  if (allVisibleSelected) {
    const visibleSet = new Set(visibleIds);
    return selectedIds.filter((id) => !visibleSet.has(id));
  }
  const merged = new Set(selectedIds);
  for (const id of visibleIds) {
    merged.add(id);
  }
  return Array.from(merged);
}

export function areAllVisibleSelected(selectedIds: number[], visibleIds: number[]): boolean {
  if (visibleIds.length === 0) return false;
  const selectedSet = new Set(selectedIds);
  return visibleIds.every((id) => selectedSet.has(id));
}

export function areSomeVisibleSelected(selectedIds: number[], visibleIds: number[]): boolean {
  if (visibleIds.length === 0) return false;
  const selectedSet = new Set(selectedIds);
  const selectedVisibleCount = visibleIds.filter((id) => selectedSet.has(id)).length;
  return selectedVisibleCount > 0 && selectedVisibleCount < visibleIds.length;
}

export function pruneMissingSelection(selectedIds: number[], existingIds: number[]): number[] {
  const existingSet = new Set(existingIds);
  return selectedIds.filter((id) => existingSet.has(id));
}

export function parseValidClientIds(input: unknown): number[] {
  if (!Array.isArray(input)) {
    throw new Error('Selecione pelo menos um cliente para exportar o relatório.');
  }

  const unique = new Set<number>();
  for (const raw of input) {
    const num = typeof raw === 'number' ? raw : Number(raw);
    if (!Number.isInteger(num) || num <= 0) {
      throw new Error('Identificador de cliente inválido na seleção.');
    }
    unique.add(num);
  }

  const ids = Array.from(unique);
  if (ids.length === 0) {
    throw new Error('Selecione pelo menos um cliente para exportar o relatório.');
  }
  return ids;
}

export function summarizeSelectedClients(
  rows: ReadonlyArray<ClientConsolidatedMetrics>,
): ConsolidatedClientTotals {
  return rows.reduce<ConsolidatedClientTotals>(
    (acc, row) => ({
      clients_count: acc.clients_count + 1,
      total_contracts: acc.total_contracts + row.total_contracts,
      total_purchased: round2(acc.total_purchased + row.total_purchased),
      total_paid: round2(acc.total_paid + row.total_paid),
      balance_due: round2(acc.balance_due + row.balance_due),
      paid_installments: acc.paid_installments + row.paid_installments,
      pending_installments: acc.pending_installments + row.pending_installments,
      overdue_installments: acc.overdue_installments + row.overdue_installments,
    }),
    {
      clients_count: 0,
      total_contracts: 0,
      total_purchased: 0,
      total_paid: 0,
      balance_due: 0,
      paid_installments: 0,
      pending_installments: 0,
      overdue_installments: 0,
    },
  );
}
