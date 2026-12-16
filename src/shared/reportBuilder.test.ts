import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildReportDataFromCollections,
  buildSelectedClientsReportDataFromCollections,
} from './reportBuilder.js';
import type { Client, Contract, Installment } from './types.js';

const CLIENTS: Client[] = [
  {
    id: 1,
    full_name: 'Ana Souza',
    cpf: '12345678909',
    phone: '(11) 99999-1111',
    email: 'ana@example.com',
    address: 'Rua A, 10',
    notes: null,
    created_at: '2026-10-01T10:00:00.000Z',
    updated_at: '2026-10-01T10:00:00.000Z',
  },
  {
    id: 2,
    full_name: 'Bruno Lima',
    cpf: '98765432100',
    phone: '(11) 98888-2222',
    email: null,
    address: null,
    notes: null,
    created_at: '2026-10-05T12:00:00.000Z',
    updated_at: '2026-10-05T12:00:00.000Z',
  },
];

const CONTRACTS: Contract[] = [
  {
    id: 100,
    contract_code: 'CRD-2026-0001',
    client_id: 1,
    device_id: 10,
    device_snapshot_name: 'Galaxy A15 (128 GB · Preto)',
    device_price: 1200,
    cost_price: 850,
    down_payment: 200,
    financed_principal: 1000,
    interest_rate: 5,
    interest_method: 'simple',
    rate_mode: 'monthly',
    interest_amount: 100,
    financed_total: 1100,
    total_client_pays: 1300,
    estimated_profit: 450,
    installments_count: 2,
    installment_value: 550,
    first_due_date: '2026-11-10',
    payment_method: 'PIX',
    status: 'ativo',
    created_at: '2026-10-10T10:00:00.000Z',
  },
];

const INSTALLMENTS: Installment[] = [
  {
    id: 201,
    contract_id: 100,
    installment_number: 1,
    amount: 550,
    paid_amount: 550,
    due_date: '2026-11-10',
    status: 'paga',
    paid_at: '2026-11-09',
    payment_method: 'PIX',
    notes: null,
  },
  {
    id: 202,
    contract_id: 100,
    installment_number: 2,
    amount: 550,
    paid_amount: 0,
    due_date: '2026-12-10',
    status: 'pendente',
    paid_at: null,
    payment_method: null,
    notes: null,
  },
];

test('buildReportDataFromCollections covers all 6 report types accurately', () => {
  const today = '2026-12-16';

  const clientes = buildReportDataFromCollections({
    type: 'clientes',
    clients: CLIENTS,
    contracts: CONTRACTS,
    installments: INSTALLMENTS,
    todayIso: today,
  });
  assert.equal(clientes.rows.length, 2);
  assert.equal(clientes.summary[0].value, '2');

  const vendas = buildReportDataFromCollections({
    type: 'vendas',
    clients: CLIENTS,
    contracts: CONTRACTS,
    installments: INSTALLMENTS,
    todayIso: today,
  });
  assert.equal(vendas.rows.length, 1);
  assert.equal(vendas.rows[0][0], 'CRD-2026-0001');

  const vencidas = buildReportDataFromCollections({
    type: 'vencidas',
    clients: CLIENTS,
    contracts: CONTRACTS,
    installments: INSTALLMENTS,
    todayIso: today,
  });
  assert.equal(vencidas.rows.length, 1);
  assert.equal(vencidas.rows[0][4], '#2');

  const receber = buildReportDataFromCollections({
    type: 'receber',
    clients: CLIENTS,
    contracts: CONTRACTS,
    installments: INSTALLMENTS,
    todayIso: today,
  });
  assert.equal(receber.rows.length, 1);
  assert.equal(receber.rows[0][1], 'Vencida');

  const lucro = buildReportDataFromCollections({
    type: 'lucro',
    clients: CLIENTS,
    contracts: CONTRACTS,
    installments: INSTALLMENTS,
    todayIso: today,
  });
  assert.equal(lucro.rows.length, 1);
  assert.equal(lucro.summary.length, 3);

  const cliente = buildReportDataFromCollections({
    type: 'cliente',
    clients: CLIENTS,
    contracts: CONTRACTS,
    installments: INSTALLMENTS,
    clientId: 1,
    todayIso: today,
  });
  assert.equal(cliente.rows.length, 2);
  assert.match(cliente.title, /Ana Souza/);
});

test('buildSelectedClientsReportDataFromCollections summarizes selected clients and rejects invalid input', () => {
  const report = buildSelectedClientsReportDataFromCollections({
    rawClientIds: [1, 2],
    clients: CLIENTS,
    contracts: CONTRACTS,
    installments: INSTALLMENTS,
    todayIso: '2026-12-16',
  });
  assert.equal(report.rows.length, 2);
  assert.equal(report.summary[0].value, '2');
  assert.equal(report.summary[1].value, '1');

  assert.throws(() =>
    buildSelectedClientsReportDataFromCollections({
      rawClientIds: [9999],
      clients: CLIENTS,
      contracts: CONTRACTS,
      installments: INSTALLMENTS,
    }),
  );
});
