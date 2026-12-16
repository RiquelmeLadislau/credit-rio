import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'credicell-usecases-test-'));
process.env.CREDICELL_DATA_DIR = tempDataDir;
delete process.env.ADMIN_PASSCODE;
delete process.env.ADMIN_RECOVERY_KEY;
delete process.env.SMTP_HOST;
delete process.env.SMTP_USER;
delete process.env.SMTP_PASS;

const { createApiApp } = await import('./app.js');
const { ensureDbInitialized } = await import('./db.js');

let server: http.Server;
let baseUrl = '';
let token = '';

let phoneId = 0;
let removablePhoneId = 0;
let productId = 0;
let clientId = 0;
let removableClientId = 0;
let contractId = 0;
let firstInstallmentId = 0;
let secondInstallmentId = 0;
let firstReceiptCode = '';

async function requestJson<T = Record<string, unknown>>(
  pathname: string,
  options: {
    method?: string;
    body?: unknown;
    authToken?: string;
  } = {},
): Promise<{ status: number; data: T }> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (options.authToken ?? token) {
    headers.Authorization = `Bearer ${options.authToken ?? token}`;
  }

  const res = await fetch(`${baseUrl}${pathname}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const text = await res.text();
  const data = (text ? JSON.parse(text) : {}) as T;
  return { status: res.status, data };
}

async function requestBuffer(
  pathname: string,
  options: { method?: string; body?: unknown } = {},
): Promise<{ status: number; contentType: string; buf: Buffer }> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
  };
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(`${baseUrl}${pathname}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const arr = await res.arrayBuffer();
  return {
    status: res.status,
    contentType: res.headers.get('content-type') ?? '',
    buf: Buffer.from(arr),
  };
}

before(async () => {
  await ensureDbInitialized();
  const app = createApiApp();
  server = http.createServer(app);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address();
  assert(addr && typeof addr === 'object');
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  fs.rmSync(tempDataDir, { recursive: true, force: true });
});

describe('Casos de Uso Completos da Operação CrediCell', () => {
  test('1. Cadastro inicial e painel zerado após banco resetado', async () => {
    const statusBefore = await requestJson<{ configured: boolean }>('/api/auth/status', { authToken: '' });
    assert.equal(statusBefore.status, 200);
    assert.equal(statusBefore.data.configured, false);

    const setup = await requestJson<{ token: string; storeName: string }>('/api/auth/setup', {
      method: 'POST',
      authToken: '',
      body: {
        storeName: 'CrediCell Testes',
        adminEmail: 'operacao@credicell.com.br',
        password: 'teste1234',
      },
    });
    assert.equal(setup.status, 200);
    assert.ok(setup.data.token.includes('.'));
    token = setup.data.token;

    const dash = await requestJson<{
      metrics: {
        total_clients: number;
        total_devices_sold: number;
        total_credit_sold: number;
        total_received: number;
        total_receivable: number;
        overdue_installments_count: number;
      };
    }>('/api/dashboard');
    assert.equal(dash.status, 200);
    assert.equal(dash.data.metrics.total_clients, 0);
    assert.equal(dash.data.metrics.total_devices_sold, 0);
    assert.equal(dash.data.metrics.total_credit_sold, 0);
    assert.equal(dash.data.metrics.total_received, 0);
    assert.equal(dash.data.metrics.total_receivable, 0);
    assert.equal(dash.data.metrics.overdue_installments_count, 0);
  });

  test('2. Aparelhos: cadastro, validações, bloqueio de duplicidade, edição e exclusão', async () => {
    const badPrice = await requestJson('/api/devices', {
      method: 'POST',
      body: {
        name: 'Galaxy S24',
        brand: 'Samsung',
        storage: '256GB',
        color: 'Preto',
        cash_price: 0,
        stock_qty: 2,
      },
    });
    assert.equal(badPrice.status, 400);

    const created = await requestJson<{ id: number; name: string; stock_qty: number }>('/api/devices', {
      method: 'POST',
      body: {
        name: 'iPhone 15',
        brand: 'Apple',
        storage: '128GB',
        color: 'Preto',
        cash_price: 4500,
        cost_price: 3400,
        stock_qty: 1,
      },
    });
    assert.equal(created.status, 201);
    phoneId = created.data.id;
    assert.equal(created.data.stock_qty, 1);

    const dup = await requestJson('/api/devices', {
      method: 'POST',
      body: {
        name: 'iPhone 15',
        brand: 'Apple',
        storage: '128GB',
        color: 'Preto',
        cash_price: 4500,
        stock_qty: 3,
      },
    });
    assert.equal(dup.status, 409);

    const extra = await requestJson<{ id: number }>('/api/devices', {
      method: 'POST',
      body: {
        name: 'Redmi Note 13',
        brand: 'Xiaomi',
        storage: '256GB',
        color: 'Azul',
        cash_price: 1600,
        stock_qty: 5,
      },
    });
    assert.equal(extra.status, 201);
    removablePhoneId = extra.data.id;

    const updated = await requestJson<{ cash_price: number }>(`/api/devices/${removablePhoneId}`, {
      method: 'PUT',
      body: {
        name: 'Redmi Note 13',
        brand: 'Xiaomi',
        storage: '256GB',
        color: 'Azul',
        cash_price: 1550,
        cost_price: 1050,
        stock_qty: 4,
      },
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.data.cash_price, 1550);

    const deletedUnused = await requestJson<{ ok: boolean }>(`/api/devices/${removablePhoneId}`, {
      method: 'DELETE',
    });
    assert.equal(deletedUnused.status, 200);
    assert.equal(deletedUnused.data.ok, true);
  });

  test('3. Produtos e Estoque: cadastro, unicidade de SKU, filtros e ajuste rápido (+/-)', async () => {
    const createdProd = await requestJson<{ id: number; stock_qty: number; sku: string }>('/api/products', {
      method: 'POST',
      body: {
        name: 'Carregador Turbo USB-C 30W',
        category: 'Carregadores',
        brand: 'Anker',
        sku: 'ANK-30W-01',
        cash_price: 129.9,
        cost_price: 65,
        stock_qty: 10,
        min_stock: 3,
        description: 'Carga rápida Power Delivery',
      },
    });
    assert.equal(createdProd.status, 201);
    productId = createdProd.data.id;
    assert.equal(createdProd.data.stock_qty, 10);

    const dupSku = await requestJson('/api/products', {
      method: 'POST',
      body: {
        name: 'Outro Cabo',
        category: 'Cabos',
        brand: 'Baseus',
        sku: 'ank-30w-01',
        cash_price: 59,
        stock_qty: 4,
      },
    });
    assert.equal(dupSku.status, 409);

    const filtered = await requestJson<Array<{ id: number }>>('/api/products?category=Carregadores&search=Anker');
    assert.equal(filtered.status, 200);
    assert.equal(filtered.data.length, 1);

    const adjustDown = await requestJson<{ stock_qty: number }>(`/api/products/${productId}/stock`, {
      method: 'PATCH',
      body: { delta: -8 },
    });
    assert.equal(adjustDown.status, 200);
    assert.equal(adjustDown.data.stock_qty, 2);

    const negativeBlocked = await requestJson(`/api/products/${productId}/stock`, {
      method: 'PATCH',
      body: { delta: -5 },
    });
    assert.equal(negativeBlocked.status, 400);

    const updatedProd = await requestJson<{ cash_price: number; stock_qty: number }>(`/api/products/${productId}`, {
      method: 'PUT',
      body: {
        name: 'Carregador Turbo USB-C 30W',
        category: 'Carregadores',
        brand: 'Anker',
        sku: 'ANK-30W-01',
        cash_price: 139.9,
        cost_price: 65,
        stock_qty: 6,
        min_stock: 2,
      },
    });
    assert.equal(updatedProd.status, 200);
    assert.equal(updatedProd.data.cash_price, 139.9);
    assert.equal(updatedProd.data.stock_qty, 6);
  });

  test('4. Clientes: validação de CPF, bloqueio de duplicidade, edição e exclusão', async () => {
    const invalidCpf = await requestJson('/api/clients', {
      method: 'POST',
      body: {
        full_name: 'Cliente Inválido',
        cpf: '111.111.111-11',
        phone: '(11) 99999-8888',
      },
    });
    assert.equal(invalidCpf.status, 400);

    const createdClient = await requestJson<{ id: number; cpf: string }>('/api/clients', {
      method: 'POST',
      body: {
        full_name: 'Maria Clara Oliveira',
        cpf: '52998224725',
        phone: '11988887777',
        email: 'maria@exemplo.com',
        address: 'Rua das Flores, 120',
      },
    });
    assert.equal(createdClient.status, 201);
    clientId = createdClient.data.id;
    assert.equal(createdClient.data.cpf, '52998224725');

    const dupCpf = await requestJson('/api/clients', {
      method: 'POST',
      body: {
        full_name: 'Outra Pessoa',
        cpf: '529.982.247-25',
        phone: '11977776666',
      },
    });
    assert.equal(dupCpf.status, 409);

    const tempClient = await requestJson<{ id: number }>('/api/clients', {
      method: 'POST',
      body: {
        full_name: 'Cliente Temporário',
        cpf: '39053344705',
        phone: '11912345678',
      },
    });
    assert.equal(tempClient.status, 201);
    removableClientId = tempClient.data.id;

    const deletedTemp = await requestJson<{ ok: boolean }>(`/api/clients/${removableClientId}`, {
      method: 'DELETE',
    });
    assert.equal(deletedTemp.status, 200);
    assert.equal(deletedTemp.data.ok, true);
  });

  test('5. Venda no Crediário: gera contrato, baixa estoque, cria parcelas e protege integridade', async () => {
    const sale = await requestJson<{
      id: number;
      contract_code: string;
      financed_total: number;
      installments_count: number;
      status: string;
    }>('/api/contracts', {
      method: 'POST',
      body: {
        client_id: clientId,
        device_id: phoneId,
        down_payment: 1500,
        installments_count: 2,
        interest_rate: 5,
        interest_method: 'simple',
        rate_mode: 'monthly',
        first_due_date: '2026-12-20',
        payment_method: 'PIX',
      },
    });
    assert.equal(sale.status, 201);
    contractId = sale.data.id;
    assert.match(sale.data.contract_code, /^CRD-\d{4}-\d{4}$/);
    assert.equal(sale.data.installments_count, 2);
    assert.equal(sale.data.status, 'ativo');
    // Principal 3000 + 5%/mes * 2 meses (10% = 300) => 3300
    assert.equal(sale.data.financed_total, 3300);

    // Estoque do iPhone era 1 -> deve ter zerado e impedir segunda venda
    const devices = await requestJson<Array<{ id: number; stock_qty: number }>>('/api/devices?search=iPhone');
    assert.equal(devices.status, 200);
    assert.equal(devices.data[0].stock_qty, 0);

    const outOfStockSale = await requestJson('/api/contracts', {
      method: 'POST',
      body: {
        client_id: clientId,
        device_id: phoneId,
        down_payment: 500,
        installments_count: 2,
        interest_rate: 0,
        interest_method: 'simple',
        rate_mode: 'monthly',
        first_due_date: '2026-12-20',
        payment_method: 'PIX',
      },
    });
    assert.equal(outOfStockSale.status, 409);

    // Aparelho e cliente vinculados a contrato não podem ser removidos
    const blockedDeleteDevice = await requestJson(`/api/devices/${phoneId}`, { method: 'DELETE' });
    assert.equal(blockedDeleteDevice.status, 409);

    const blockedDeleteClient = await requestJson(`/api/clients/${clientId}`, { method: 'DELETE' });
    assert.equal(blockedDeleteClient.status, 409);

    const insts = await requestJson<Array<{ id: number; contract_id: number; installment_number: number; amount: number }>>(
      '/api/installments',
    );
    assert.equal(insts.status, 200);
    const mine = insts.data.filter((i) => i.contract_id === contractId);
    assert.equal(mine.length, 2);
    assert.equal(mine[0].amount, 1650);
    assert.equal(mine[1].amount, 1650);
    firstInstallmentId = mine[0].id;
    secondInstallmentId = mine[1].id;
  });

  test('6. Recebimento de Parcelas: pagamento parcial, quitação total, recibo PDF e quitação do contrato', async () => {
    const overpay = await requestJson(`/api/installments/${firstInstallmentId}/pay`, {
      method: 'POST',
      body: { amount_paid: 2000, payment_method: 'PIX' },
    });
    assert.equal(overpay.status, 400);

    const partialPay = await requestJson<{
      ok: boolean;
      receipt_code: string;
      status: string;
      paid_amount: number;
    }>(`/api/installments/${firstInstallmentId}/pay`, {
      method: 'POST',
      body: { amount_paid: 650, payment_method: 'Dinheiro', notes: 'Adiantamento parcial' },
    });
    assert.equal(partialPay.status, 200);
    assert.equal(partialPay.data.status, 'pendente');
    assert.equal(partialPay.data.paid_amount, 650);
    assert.match(partialPay.data.receipt_code, /^REC-\d{4}-\d{5}$/);
    firstReceiptCode = partialPay.data.receipt_code;

    const completeFirst = await requestJson<{ status: string; paid_amount: number }>(
      `/api/installments/${firstInstallmentId}/pay`,
      {
        method: 'POST',
        body: { amount_paid: 1000, payment_method: 'PIX' },
      },
    );
    assert.equal(completeFirst.status, 200);
    assert.equal(completeFirst.data.status, 'paga');
    assert.equal(completeFirst.data.paid_amount, 1650);

    // Nova tentativa em parcela já paga sem force_repay exige confirmação (409)
    const doublePay = await requestJson<{ requires_confirmation: boolean }>(
      `/api/installments/${firstInstallmentId}/pay`,
      {
        method: 'POST',
        body: { amount_paid: 10, payment_method: 'PIX' },
      },
    );
    assert.equal(doublePay.status, 409);
    assert.equal(doublePay.data.requires_confirmation, true);

    // Quita a segunda e última parcela -> contrato passa para quitado
    const completeSecond = await requestJson<{ status: string }>(`/api/installments/${secondInstallmentId}/pay`, {
      method: 'POST',
      body: { amount_paid: 1650, payment_method: 'Cartão' },
    });
    assert.equal(completeSecond.status, 200);
    assert.equal(completeSecond.data.status, 'paga');

    const contracts = await requestJson<Array<{ id: number; status: string }>>('/api/contracts');
    assert.equal(contracts.status, 200);
    assert.equal(contracts.data.find((c) => c.id === contractId)?.status, 'quitado');

    // Gera recibo PDF válido
    const receiptPdf = await requestBuffer(`/api/payments/${firstReceiptCode}/receipt.pdf`);
    assert.equal(receiptPdf.status, 200);
    assert.match(receiptPdf.contentType, /application\/pdf/);
    assert.equal(receiptPdf.buf.subarray(0, 5).toString('ascii'), '%PDF-');
  });

  test('7. Dashboard, Relatórios (Preview, PDF, Excel) e Backup/Auditoria', async () => {
    const dash = await requestJson<{
      metrics: {
        total_clients: number;
        total_devices_sold: number;
        total_credit_sold: number;
        total_received: number;
        total_receivable: number;
        overdue_installments_count: number;
      };
      daily_series: unknown[];
      monthly_series: unknown[];
      recent_contracts: unknown[];
    }>('/api/dashboard');
    assert.equal(dash.status, 200);
    assert.equal(dash.data.metrics.total_clients, 1);
    assert.equal(dash.data.metrics.total_devices_sold, 1);
    assert.equal(dash.data.metrics.total_credit_sold, 4800); // 1500 entrada + 3300 financiado
    assert.equal(dash.data.metrics.total_received, 4800); // 1500 entrada + 3300 parcelas quitadas
    assert.equal(dash.data.metrics.total_receivable, 0);
    assert.equal(dash.data.metrics.overdue_installments_count, 0);
    assert.equal(dash.data.daily_series.length, 30);
    assert.equal(dash.data.monthly_series.length, 6);
    assert.equal(dash.data.recent_contracts.length, 1);

    const preview = await requestJson<{ rows: unknown[] }>('/api/reports/preview?type=vendas');
    assert.equal(preview.status, 200);
    assert.equal(preview.data.rows.length, 1);

    const pdfReport = await requestBuffer('/api/reports/export?type=vendas&format=pdf');
    assert.equal(pdfReport.status, 200);
    assert.equal(pdfReport.buf.subarray(0, 5).toString('ascii'), '%PDF-');

    const xlsxReport = await requestBuffer('/api/reports/export?type=clientes&format=xlsx');
    assert.equal(xlsxReport.status, 200);
    assert.equal(xlsxReport.buf.subarray(0, 2).toString('ascii'), 'PK');

    const selectedClientsPdf = await requestBuffer('/api/clients/report/pdf', {
      method: 'POST',
      body: { clientIds: [clientId] },
    });
    assert.equal(selectedClientsPdf.status, 200);
    assert.equal(selectedClientsPdf.buf.subarray(0, 5).toString('ascii'), '%PDF-');

    const snap = await requestJson<{ filename: string }>('/api/backup/snapshot', { method: 'POST' });
    assert.equal(snap.status, 201);
    assert.match(snap.data.filename, /^backup-crediario-.*\.db$/);

    const backupList = await requestJson<Array<{ name: string }>>('/api/backup/list');
    assert.equal(backupList.status, 200);
    assert.ok(backupList.data.some((b) => b.name === snap.data.filename));

    const traversalBlocked = await requestJson('/api/backup/file/..%2Fcrediario.db');
    assert.equal(traversalBlocked.status, 400);

    const logs = await requestJson<Array<{ action: string }>>('/api/audit-logs');
    assert.equal(logs.status, 200);
    assert.ok(logs.data.some((l) => l.action === 'NOVA_VENDA_CREDIARIO'));
    assert.ok(logs.data.some((l) => l.action === 'PAGAMENTO_PARCELA'));
    assert.ok(logs.data.some((l) => l.action === 'BACKUP_BANCO'));
  });

  test('8. Templates avançados de cobrança (WhatsApp e SMS) em Configurações (/api/security/collection-templates)', async () => {
    const unauth = await requestJson('/api/security/collection-templates', { authToken: '' });
    assert.equal(unauth.status, 401);

    const initial = await requestJson<{
      storeName: string;
      templates: {
        whatsappEnabled: boolean;
        smsEnabled: boolean;
        countryCode: string;
        daysBeforeDue: number;
        pixKey: string;
        whatsapp: { overdue: string };
        sms: { upcoming: string };
      };
    }>('/api/security/collection-templates');
    assert.equal(initial.status, 200);
    assert.equal(initial.data.templates.whatsappEnabled, true);
    assert.equal(initial.data.templates.smsEnabled, true);
    assert.equal(initial.data.templates.countryCode, '55');
    assert.ok(initial.data.templates.whatsapp.overdue.includes('{{cliente}}'));

    // Rejeita DDI inválido ou template em branco
    const badUpdate = await requestJson('/api/security/collection-templates', {
      method: 'PUT',
      body: {
        ...initial.data.templates,
        countryCode: 'xyz',
      },
    });
    assert.equal(badUpdate.status, 400);

    const emptyTemplate = await requestJson('/api/security/collection-templates', {
      method: 'PUT',
      body: {
        ...initial.data.templates,
        sms: { ...initial.data.templates.sms, upcoming: '   ' },
      },
    });
    assert.equal(emptyTemplate.status, 400);

    // Salva templates customizados, chave PIX e assinatura
    const updatedPayload = {
      ...initial.data.templates,
      countryCode: '+55',
      daysBeforeDue: 5,
      pixKey: 'pix@credicelltestes.com.br',
      signature: 'Atendimento CrediCell',
      includeDeviceDetails: false,
      whatsapp: {
        ...initial.data.templates.whatsapp,
        overdue: 'Oi {{cliente}}, sua parcela {{parcela}} de {{valor}} venceu ({{dias_atraso}}). PIX: {{pix}}',
      },
      sms: {
        ...initial.data.templates.sms,
        upcoming: '{{loja}}: Lembrete parcela {{parcela}} {{valor}} vence {{vencimento}}.',
      },
    };

    const saved = await requestJson<{
      ok: boolean;
      templates: {
        countryCode: string;
        daysBeforeDue: number;
        pixKey: string;
        includeDeviceDetails: boolean;
        whatsapp: { overdue: string };
        sms: { upcoming: string };
      };
    }>('/api/security/collection-templates', {
      method: 'PUT',
      body: updatedPayload,
    });
    assert.equal(saved.status, 200);
    assert.equal(saved.data.ok, true);
    assert.equal(saved.data.templates.countryCode, '55');
    assert.equal(saved.data.templates.daysBeforeDue, 5);
    assert.equal(saved.data.templates.pixKey, 'pix@credicelltestes.com.br');
    assert.equal(saved.data.templates.includeDeviceDetails, false);

    // Confirma persistência em nova leitura
    const reloaded = await requestJson<{
      templates: {
        pixKey: string;
        whatsapp: { overdue: string };
      };
    }>('/api/security/collection-templates');
    assert.equal(reloaded.status, 200);
    assert.equal(reloaded.data.templates.pixKey, 'pix@credicelltestes.com.br');
    assert.ok(reloaded.data.templates.whatsapp.overdue.includes('{{dias_atraso}}'));

    // Restaura padrões e valida auditoria
    const resetRes = await requestJson<{
      ok: boolean;
      templates: { pixKey: string; daysBeforeDue: number };
    }>('/api/security/collection-templates/reset', { method: 'POST' });
    assert.equal(resetRes.status, 200);
    assert.equal(resetRes.data.ok, true);
    assert.equal(resetRes.data.templates.pixKey, '');
    assert.equal(resetRes.data.templates.daysBeforeDue, 3);

    const logs = await requestJson<Array<{ action: string }>>('/api/audit-logs');
    assert.equal(logs.status, 200);
    assert.ok(logs.data.some((l) => l.action === 'ATUALIZACAO_TEMPLATES_COBRANCA'));
    assert.ok(logs.data.some((l) => l.action === 'RESTAURACAO_TEMPLATES_COBRANCA'));
  });
});
