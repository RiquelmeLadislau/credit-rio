import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { buildDailySeries, buildMonthlySeries } from './src/shared/chartSeries';
import { calculateFinancing, round2 } from './src/shared/finance';
import {
  cleanCpf,
  cleanDigits,
  formatCpf,
  formatPhone,
  getEffectiveInstallmentStatus,
  getTodayIsoDate,
  isValidCpf,
} from './src/shared/validators';
import {
  authenticateAdmin,
  getAuthStatus,
  hashPassword,
  requireAuth,
  setupFirstAdminPassword,
  verifyPassword,
} from './src/server/auth';
import { getDataPaths, getDb, logAudit } from './src/server/db';
import {
  buildReportData,
  buildSelectedClientsReportData,
  generateReceiptPdf,
  generateReportExcel,
  generateReportPdf,
  type ReportType,
} from './src/server/reports';

const PORT = 3000;

function isSafeImageSrc(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('/src/assets/images/') && !trimmed.includes('..')) return true;
  if (/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/.test(trimmed)) {
    return trimmed.length <= 2_800_000;
  }
  return false;
}


async function startServer() {
  const app = express();
  app.use(express.json({ limit: '4mb' }));

  // Ensure DB is initialized on startup
  getDb();

  // ---------------- AUTH ROUTES ----------------
  app.get('/api/auth/status', (_req, res) => {
    res.json(getAuthStatus());
  });

  app.post('/api/auth/setup', (req, res) => {
    try {
      const { password, storeName } = req.body as { password?: string; storeName?: string };
      if (!password || typeof password !== 'string' || password.trim().length < 4) {
        res.status(400).json({ error: 'A senha administrativa deve ter pelo menos 4 caracteres.' });
        return;
      }
      const token = setupFirstAdminPassword(password.trim(), storeName);
      res.json({ token, ...getAuthStatus() });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/auth/login', (req, res) => {
    const { password } = req.body as { password?: string };
    if (!password || typeof password !== 'string') {
      res.status(400).json({ error: 'Informe a senha de administrador.' });
      return;
    }
    const token = authenticateAdmin(password.trim());
    if (!token) {
      res.status(401).json({ error: 'Senha incorreta. Tente novamente.' });
      return;
    }
    res.json({ token, ...getAuthStatus() });
  });

  app.post('/api/auth/change-password', requireAuth, (req, res) => {
    const { currentPassword, newPassword, storeName } = req.body as {
      currentPassword?: string;
      newPassword?: string;
      storeName?: string;
    };
    const status = getAuthStatus();
    if (status.envManaged) {
      res.status(400).json({
        error: 'A senha é gerenciada pela variável de ambiente ADMIN_PASSCODE.',
      });
      return;
    }

    const db = getDb();
    const row = db
      .prepare('SELECT password_hash, store_name FROM admin_config WHERE id = 1')
      .get() as { password_hash: string; store_name: string } | undefined;

    if (!row || !currentPassword || !verifyPassword(currentPassword.trim(), row.password_hash)) {
      res.status(401).json({ error: 'Senha atual inválida.' });
      return;
    }
    if (!newPassword || newPassword.trim().length < 4) {
      res.status(400).json({ error: 'A nova senha deve ter pelo menos 4 caracteres.' });
      return;
    }

    const newHash = hashPassword(newPassword.trim());
    const nextStoreName = storeName?.trim() || row.store_name;
    db.prepare('UPDATE admin_config SET password_hash = ?, store_name = ?, updated_at = ? WHERE id = 1').run(
      newHash,
      nextStoreName,
      new Date().toISOString(),
    );
    logAudit(db, 'ALTERACAO_SENHA', 'seguranca', 1, 'Senha administrativa e/ou nome da loja atualizados.');
    res.json({ ok: true, storeName: nextStoreName });
  });

  // ---------------- DASHBOARD ROUTE ----------------
  app.get('/api/dashboard', requireAuth, (_req, res) => {
    const db = getDb();
    const today = getTodayIsoDate();
    const currentMonth = today.slice(0, 7);

    const totalClients = (db.prepare('SELECT COUNT(*) as c FROM clients').get() as { c: number }).c;
    const contracts = db
      .prepare(
        `SELECT ct.*, c.full_name as client_name, c.cpf as client_cpf
         FROM contracts ct
         JOIN clients c ON c.id = ct.client_id
         ORDER BY ct.created_at DESC`,
      )
      .all() as Array<{
      id: number;
      contract_code: string;
      client_id: number;
      client_name: string;
      client_cpf: string;
      device_id: number;
      device_snapshot_name: string;
      device_price: number;
      cost_price: number;
      down_payment: number;
      financed_principal: number;
      interest_rate: number;
      interest_method: string;
      rate_mode: string;
      interest_amount: number;
      financed_total: number;
      total_client_pays: number;
      estimated_profit: number;
      installments_count: number;
      installment_value: number;
      first_due_date: string;
      payment_method: string;
      status: string;
      created_at: string;
    }>;

    const installments = db
      .prepare(
        `SELECT i.*, ct.contract_code, ct.device_snapshot_name, ct.installments_count,
                c.id as client_id, c.full_name as client_name, c.cpf as client_cpf, c.phone as client_phone
         FROM installments i
         JOIN contracts ct ON ct.id = i.contract_id
         JOIN clients c ON c.id = ct.client_id
         ORDER BY i.due_date ASC`,
      )
      .all() as Array<{
      id: number;
      contract_id: number;
      contract_code: string;
      client_id: number;
      client_name: string;
      client_cpf: string;
      client_phone: string;
      device_snapshot_name: string;
      installment_number: number;
      installments_count: number;
      amount: number;
      paid_amount: number;
      due_date: string;
      status: string;
      paid_at: string | null;
      payment_method: string | null;
      notes: string | null;
    }>;

    const payments = db
      .prepare('SELECT amount_paid, paid_at FROM payments_history')
      .all() as Array<{ amount_paid: number; paid_at: string }>;

    const totalDevicesSold = contracts.length;
    const totalCreditSold = round2(contracts.reduce((acc, c) => acc + c.total_client_pays, 0));
    const totalDownPayments = round2(contracts.reduce((acc, c) => acc + c.down_payment, 0));
    const totalInstallmentsPaid = round2(installments.reduce((acc, i) => acc + i.paid_amount, 0));
    const totalReceived = round2(totalDownPayments + totalInstallmentsPaid);

    let totalReceivable = 0;
    let overdueCount = 0;
    let overdueAmount = 0;
    const overdueList: typeof installments = [];

    installments.forEach((inst) => {
      const eff = getEffectiveInstallmentStatus(inst.status, inst.due_date, inst.paid_amount, inst.amount, today);
      const remaining = round2(Math.max(0, inst.amount - inst.paid_amount));
      if (eff !== 'paga') {
        totalReceivable = round2(totalReceivable + remaining);
      }
      if (eff === 'vencida') {
        overdueCount++;
        overdueAmount = round2(overdueAmount + remaining);
        overdueList.push({ ...inst, effective_status: eff } as typeof inst & { effective_status: string });
      }
    });

    const monthContracts = contracts.filter((c) => c.created_at.slice(0, 7) === currentMonth);
    const monthSalesTotal = round2(monthContracts.reduce((acc, c) => acc + c.total_client_pays, 0));

    const monthlySeries = buildMonthlySeries({
      contracts,
      payments,
      currentMonth,
      monthsCount: 6,
    });

    const dailySeries = buildDailySeries({
      contracts,
      payments,
      todayIso: today,
      daysCount: 30,
    });

    res.json({
      metrics: {
        total_clients: totalClients,
        total_devices_sold: totalDevicesSold,
        total_credit_sold: totalCreditSold,
        total_received: totalReceived,
        total_receivable: totalReceivable,
        overdue_installments_count: overdueCount,
        overdue_amount: overdueAmount,
        month_sales_count: monthContracts.length,
        month_sales_total: monthSalesTotal,
      },
      daily_series: dailySeries,
      monthly_series: monthlySeries,
      upcoming_overdue: overdueList.slice(0, 6),
      recent_contracts: contracts.slice(0, 5),
    });
  });

  // ---------------- DEVICES CATALOG ROUTES ----------------
  app.get('/api/devices', requireAuth, (req, res) => {
    const db = getDb();
    const search = String(req.query.search ?? '').trim().toLowerCase();
    const rows = db.prepare('SELECT * FROM devices ORDER BY name ASC').all() as Array<{
      id: number;
      name: string;
      brand: string;
      storage: string;
      color: string;
      cash_price: number;
      cost_price: number;
      stock_qty: number;
      photo_url: string | null;
      created_at: string;
      updated_at: string;
    }>;

    const filtered = search
      ? rows.filter(
          (d) =>
            d.name.toLowerCase().includes(search) ||
            d.brand.toLowerCase().includes(search) ||
            d.color.toLowerCase().includes(search) ||
            d.storage.toLowerCase().includes(search),
        )
      : rows;
    res.json(filtered);
  });

  app.post('/api/devices', requireAuth, (req, res) => {
    const db = getDb();
    const { name, brand, storage, color, cash_price, cost_price, stock_qty, photo_url } = req.body as Record<
      string,
      unknown
    >;

    const cleanName = String(name ?? '').trim();
    const cleanBrand = String(brand ?? '').trim();
    const cleanStorage = String(storage ?? '').trim();
    const cleanColor = String(color ?? '').trim();
    const price = Number(cash_price);
    const qty = Math.trunc(Number(stock_qty));

    if (!cleanName || !cleanBrand || !cleanStorage || !cleanColor) {
      res.status(400).json({ error: 'Preencha nome/modelo, marca, armazenamento e cor do aparelho.' });
      return;
    }
    if (!Number.isFinite(price) || price <= 0) {
      res.status(400).json({ error: 'Informe um preço à vista válido maior que zero.' });
      return;
    }
    if (!Number.isInteger(qty) || qty < 0) {
      res.status(400).json({ error: 'A quantidade em estoque deve ser zero ou maior.' });
      return;
    }

    const parsedCost = Number(cost_price);
    const finalCost = Number.isFinite(parsedCost) && parsedCost > 0 ? round2(parsedCost) : round2(price * 0.72);
    const safePhoto = isSafeImageSrc(photo_url) ? photo_url.trim() : null;

    const dup = db
      .prepare('SELECT id FROM devices WHERE LOWER(name) = LOWER(?) AND LOWER(storage) = LOWER(?) AND LOWER(color) = LOWER(?)')
      .get(cleanName, cleanStorage, cleanColor);
    if (dup) {
      res.status(409).json({ error: 'Já existe um aparelho cadastrado com este mesmo modelo, armazenamento e cor.' });
      return;
    }

    const now = new Date().toISOString();
    const info = db
      .prepare(
        `INSERT INTO devices (name, brand, storage, color, cash_price, cost_price, stock_qty, photo_url, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(cleanName, cleanBrand, cleanStorage, cleanColor, round2(price), finalCost, qty, safePhoto, now, now);

    logAudit(db, 'CADASTRO_APARELHO', 'aparelho', info.lastInsertRowid as number, `${cleanBrand} ${cleanName} (${cleanStorage}) cadastrado.`);
    const created = db.prepare('SELECT * FROM devices WHERE id = ?').get(info.lastInsertRowid);
    res.status(201).json(created);
  });

  app.put('/api/devices/:id', requireAuth, (req, res) => {
    const db = getDb();
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM devices WHERE id = ?').get(id);
    if (!existing) {
      res.status(404).json({ error: 'Aparelho não encontrado.' });
      return;
    }

    const { name, brand, storage, color, cash_price, cost_price, stock_qty, photo_url } = req.body as Record<
      string,
      unknown
    >;

    const cleanName = String(name ?? '').trim();
    const cleanBrand = String(brand ?? '').trim();
    const cleanStorage = String(storage ?? '').trim();
    const cleanColor = String(color ?? '').trim();
    const price = Number(cash_price);
    const qty = Math.trunc(Number(stock_qty));

    if (!cleanName || !cleanBrand || !cleanStorage || !cleanColor) {
      res.status(400).json({ error: 'Preencha todos os dados obrigatórios do aparelho.' });
      return;
    }
    if (!Number.isFinite(price) || price <= 0) {
      res.status(400).json({ error: 'Informe um preço à vista válido.' });
      return;
    }
    if (!Number.isInteger(qty) || qty < 0) {
      res.status(400).json({ error: 'Estoque inválido.' });
      return;
    }

    const parsedCost = Number(cost_price);
    const finalCost = Number.isFinite(parsedCost) && parsedCost > 0 ? round2(parsedCost) : round2(price * 0.72);
    const safePhoto = isSafeImageSrc(photo_url) ? photo_url.trim() : null;

    const dup = db
      .prepare(
        'SELECT id FROM devices WHERE LOWER(name) = LOWER(?) AND LOWER(storage) = LOWER(?) AND LOWER(color) = LOWER(?) AND id != ?',
      )
      .get(cleanName, cleanStorage, cleanColor, id);
    if (dup) {
      res.status(409).json({ error: 'Outro aparelho já utiliza esta combinação de modelo, armazenamento e cor.' });
      return;
    }

    const now = new Date().toISOString();
    db.prepare(
      `UPDATE devices
       SET name = ?, brand = ?, storage = ?, color = ?, cash_price = ?, cost_price = ?, stock_qty = ?, photo_url = ?, updated_at = ?
       WHERE id = ?`,
    ).run(cleanName, cleanBrand, cleanStorage, cleanColor, round2(price), finalCost, qty, safePhoto, now, id);

    logAudit(db, 'EDICAO_APARELHO', 'aparelho', id, `${cleanBrand} ${cleanName} atualizado (Estoque: ${qty}).`);
    res.json(db.prepare('SELECT * FROM devices WHERE id = ?').get(id));
  });

  app.delete('/api/devices/:id', requireAuth, (req, res) => {
    const db = getDb();
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM devices WHERE id = ?').get(id) as
      | { id: number; name: string; brand: string }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Aparelho não encontrado.' });
      return;
    }

    const usedInContracts = db.prepare('SELECT COUNT(*) as c FROM contracts WHERE device_id = ?').get(id) as {
      c: number;
    };
    if (usedInContracts.c > 0) {
      res.status(409).json({
        error:
          'Este aparelho possui vendas vinculadas no histórico. Zere o estoque em vez de excluí-lo para preservar os contratos.',
      });
      return;
    }

    db.prepare('DELETE FROM devices WHERE id = ?').run(id);
    logAudit(db, 'EXCLUSAO_APARELHO', 'aparelho', id, `Aparelho ${existing.brand} ${existing.name} excluído.`);
    res.json({ ok: true });
  });

  // ---------------- CLIENTS ROUTES ----------------
  app.get('/api/clients', requireAuth, (req, res) => {
    const db = getDb();
    const today = getTodayIsoDate();
    const search = String(req.query.search ?? '').trim().toLowerCase();
    const searchDigits = cleanDigits(search);

    const clients = db.prepare('SELECT * FROM clients ORDER BY full_name ASC').all() as Array<{
      id: number;
      full_name: string;
      cpf: string;
      phone: string;
      email: string | null;
      address: string | null;
      notes: string | null;
      created_at: string;
      updated_at: string;
    }>;

    const contracts = db.prepare('SELECT id, client_id, down_payment, total_client_pays FROM contracts').all() as Array<{
      id: number;
      client_id: number;
      down_payment: number;
      total_client_pays: number;
    }>;

    const installments = db
      .prepare(
        `SELECT i.contract_id, i.amount, i.paid_amount, i.due_date, i.status, ct.client_id
         FROM installments i
         JOIN contracts ct ON ct.id = i.contract_id`,
      )
      .all() as Array<{
      contract_id: number;
      client_id: number;
      amount: number;
      paid_amount: number;
      due_date: string;
      status: string;
    }>;

    const enriched = clients.map((c) => {
      const cContracts = contracts.filter((ct) => ct.client_id === c.id);
      const cInsts = installments.filter((i) => i.client_id === c.id);

      const totalPurchased = round2(cContracts.reduce((acc, ct) => acc + ct.total_client_pays, 0));
      const totalPaid = round2(
        cContracts.reduce((acc, ct) => acc + ct.down_payment, 0) +
          cInsts.reduce((acc, i) => acc + i.paid_amount, 0),
      );
      const balanceDue = round2(Math.max(0, totalPurchased - totalPaid));

      let paidCount = 0;
      let pendingCount = 0;
      let overdueCount = 0;
      cInsts.forEach((i) => {
        const eff = getEffectiveInstallmentStatus(i.status, i.due_date, i.paid_amount, i.amount, today);
        if (eff === 'paga') paidCount++;
        else if (eff === 'vencida') overdueCount++;
        else pendingCount++;
      });

      return {
        ...c,
        total_contracts: cContracts.length,
        total_purchased: totalPurchased,
        total_paid: totalPaid,
        balance_due: balanceDue,
        paid_installments: paidCount,
        pending_installments: pendingCount,
        overdue_installments: overdueCount,
      };
    });

    const filtered = search
      ? enriched.filter(
          (c) =>
            c.full_name.toLowerCase().includes(search) ||
            (searchDigits.length >= 2 && c.cpf.includes(searchDigits)) ||
            (searchDigits.length >= 2 && cleanDigits(c.phone).includes(searchDigits)),
        )
      : enriched;

    res.json(filtered);
  });

  app.get('/api/clients/:id', requireAuth, (req, res) => {
    const db = getDb();
    const id = Number(req.params.id);
    const today = getTodayIsoDate();

    const client = db.prepare('SELECT * FROM clients WHERE id = ?').get(id);
    if (!client) {
      res.status(404).json({ error: 'Cliente não encontrado.' });
      return;
    }

    const contracts = db
      .prepare('SELECT * FROM contracts WHERE client_id = ? ORDER BY created_at DESC')
      .all(id) as Array<{
      id: number;
      down_payment: number;
      total_client_pays: number;
    }>;

    const installments = db
      .prepare(
        `SELECT i.*, ct.contract_code, ct.device_snapshot_name, ct.installments_count
         FROM installments i
         JOIN contracts ct ON ct.id = i.contract_id
         WHERE ct.client_id = ?
         ORDER BY i.due_date ASC`,
      )
      .all(id) as Array<{
      id: number;
      contract_id: number;
      amount: number;
      paid_amount: number;
      due_date: string;
      status: string;
    }>;

    const payments = db
      .prepare(
        `SELECT p.*, ct.contract_code, ct.device_snapshot_name, i.installment_number
         FROM payments_history p
         JOIN contracts ct ON ct.id = p.contract_id
         JOIN installments i ON i.id = p.installment_id
         WHERE ct.client_id = ?
         ORDER BY p.paid_at DESC`,
      )
      .all(id);

    const totalPurchased = round2(contracts.reduce((acc, c) => acc + c.total_client_pays, 0));
    const totalPaid = round2(
      contracts.reduce((acc, c) => acc + c.down_payment, 0) +
        installments.reduce((acc, i) => acc + i.paid_amount, 0),
    );
    const balanceDue = round2(Math.max(0, totalPurchased - totalPaid));

    let paidCount = 0;
    let pendingCount = 0;
    let overdueCount = 0;
    const enrichedInstallments = installments.map((i) => {
      const eff = getEffectiveInstallmentStatus(i.status, i.due_date, i.paid_amount, i.amount, today);
      if (eff === 'paga') paidCount++;
      else if (eff === 'vencida') overdueCount++;
      else pendingCount++;
      return { ...i, effective_status: eff };
    });

    res.json({
      client,
      contracts,
      installments: enrichedInstallments,
      payments,
      summary: {
        total_purchased: totalPurchased,
        total_paid: totalPaid,
        balance_due: balanceDue,
        paid_installments: paidCount,
        pending_installments: pendingCount,
        overdue_installments: overdueCount,
        devices_count: contracts.length,
      },
    });
  });

  app.post('/api/clients', requireAuth, (req, res) => {
    const db = getDb();
    const { full_name, cpf, phone, email, address, notes } = req.body as Record<string, unknown>;

    const cleanName = String(full_name ?? '').trim();
    const digitsCpf = cleanCpf(String(cpf ?? ''));
    const formattedPhone = formatPhone(String(phone ?? ''));

    if (cleanName.length < 3) {
      res.status(400).json({ error: 'Informe o nome completo do cliente.' });
      return;
    }
    if (!isValidCpf(digitsCpf)) {
      res.status(400).json({ error: 'CPF inválido. Verifique os dígitos informados.' });
      return;
    }
    if (cleanDigits(formattedPhone).length < 10) {
      res.status(400).json({ error: 'Informe um telefone válido com DDD.' });
      return;
    }

    const dup = db.prepare('SELECT id, full_name FROM clients WHERE cpf = ?').get(digitsCpf) as
      | { id: number; full_name: string }
      | undefined;
    if (dup) {
      res.status(409).json({
        error: `CPF já cadastrado para o cliente "${dup.full_name}". Não são permitidos cadastros duplicados.`,
      });
      return;
    }

    const now = new Date().toISOString();
    const info = db
      .prepare(
        `INSERT INTO clients (full_name, cpf, phone, email, address, notes, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        cleanName,
        digitsCpf,
        formattedPhone,
        String(email ?? '').trim() || null,
        String(address ?? '').trim() || null,
        String(notes ?? '').trim() || null,
        now,
        now,
      );

    logAudit(db, 'CADASTRO_CLIENTE', 'cliente', info.lastInsertRowid as number, `${cleanName} (${formatCpf(digitsCpf)}) cadastrado.`);
    res.status(201).json(db.prepare('SELECT * FROM clients WHERE id = ?').get(info.lastInsertRowid));
  });

  app.put('/api/clients/:id', requireAuth, (req, res) => {
    const db = getDb();
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM clients WHERE id = ?').get(id);
    if (!existing) {
      res.status(404).json({ error: 'Cliente não encontrado.' });
      return;
    }

    const { full_name, cpf, phone, email, address, notes } = req.body as Record<string, unknown>;
    const cleanName = String(full_name ?? '').trim();
    const digitsCpf = cleanCpf(String(cpf ?? ''));
    const formattedPhone = formatPhone(String(phone ?? ''));

    if (cleanName.length < 3) {
      res.status(400).json({ error: 'Informe o nome completo do cliente.' });
      return;
    }
    if (!isValidCpf(digitsCpf)) {
      res.status(400).json({ error: 'CPF inválido.' });
      return;
    }
    if (cleanDigits(formattedPhone).length < 10) {
      res.status(400).json({ error: 'Informe um telefone válido com DDD.' });
      return;
    }

    const dup = db.prepare('SELECT id, full_name FROM clients WHERE cpf = ? AND id != ?').get(digitsCpf, id) as
      | { id: number; full_name: string }
      | undefined;
    if (dup) {
      res.status(409).json({ error: `CPF já pertence a "${dup.full_name}".` });
      return;
    }

    const now = new Date().toISOString();
    db.prepare(
      `UPDATE clients
       SET full_name = ?, cpf = ?, phone = ?, email = ?, address = ?, notes = ?, updated_at = ?
       WHERE id = ?`,
    ).run(
      cleanName,
      digitsCpf,
      formattedPhone,
      String(email ?? '').trim() || null,
      String(address ?? '').trim() || null,
      String(notes ?? '').trim() || null,
      now,
      id,
    );

    logAudit(db, 'EDICAO_CLIENTE', 'cliente', id, `Cadastro de ${cleanName} atualizado.`);
    res.json(db.prepare('SELECT * FROM clients WHERE id = ?').get(id));
  });

  app.delete('/api/clients/:id', requireAuth, (req, res) => {
    const db = getDb();
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT id, full_name FROM clients WHERE id = ?').get(id) as
      | { id: number; full_name: string }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Cliente não encontrado.' });
      return;
    }

    const hasContracts = db.prepare('SELECT COUNT(*) as c FROM contracts WHERE client_id = ?').get(id) as { c: number };
    if (hasContracts.c > 0) {
      res.status(409).json({
        error: 'Este cliente possui contratos de crediário registrados e não pode ser excluído.',
      });
      return;
    }

    db.prepare('DELETE FROM clients WHERE id = ?').run(id);
    logAudit(db, 'EXCLUSAO_CLIENTE', 'cliente', id, `Cliente ${existing.full_name} removido.`);
    res.json({ ok: true });
  });

  // ---------------- CONTRACTS / SALES ROUTES ----------------
  app.get('/api/contracts', requireAuth, (_req, res) => {
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT ct.*, c.full_name as client_name, c.cpf as client_cpf
         FROM contracts ct
         JOIN clients c ON c.id = ct.client_id
         ORDER BY ct.created_at DESC`,
      )
      .all();
    res.json(rows);
  });

  app.post('/api/contracts', requireAuth, (req, res) => {
    const db = getDb();
    const {
      client_id,
      device_id,
      down_payment,
      installments_count,
      interest_rate,
      interest_method,
      rate_mode,
      first_due_date,
      payment_method,
    } = req.body as Record<string, unknown>;

    const clientId = Number(client_id);
    const deviceId = Number(device_id);
    const cleanPaymentMethod = String(payment_method ?? '').trim();

    if (!Number.isInteger(clientId) || !Number.isInteger(deviceId)) {
      res.status(400).json({ error: 'Selecione um cliente e um aparelho válidos.' });
      return;
    }
    if (!cleanPaymentMethod) {
      res.status(400).json({ error: 'Selecione a forma de pagamento.' });
      return;
    }

    const client = db.prepare('SELECT id, full_name FROM clients WHERE id = ?').get(clientId) as
      | { id: number; full_name: string }
      | undefined;
    if (!client) {
      res.status(404).json({ error: 'Cliente selecionado não encontrado.' });
      return;
    }

    const device = db.prepare('SELECT * FROM devices WHERE id = ?').get(deviceId) as
      | {
          id: number;
          name: string;
          brand: string;
          storage: string;
          cash_price: number;
          cost_price: number;
          stock_qty: number;
        }
      | undefined;
    if (!device) {
      res.status(404).json({ error: 'Aparelho selecionado não encontrado.' });
      return;
    }
    if (device.stock_qty < 1) {
      res.status(409).json({ error: 'Aparelho sem estoque disponível para venda.' });
      return;
    }

    let calc;
    try {
      calc = calculateFinancing({
        devicePrice: device.cash_price,
        costPrice: device.cost_price,
        downPayment: Number(down_payment ?? 0),
        installmentsCount: Number(installments_count),
        interestRatePercent: Number(interest_rate ?? 0),
        interestMethod: interest_method === 'compound' ? 'compound' : 'simple',
        rateMode: rate_mode === 'total' ? 'total' : 'monthly',
        firstDueDate: String(first_due_date ?? ''),
      });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
      return;
    }

    const now = new Date().toISOString();
    const seqRow = db.prepare('SELECT COALESCE(MAX(id), 0) + 1 as next_id FROM contracts').get() as {
      next_id: number;
    };
    const contractCode = `CRD-${now.slice(0, 4)}-${String(seqRow.next_id).padStart(4, '0')}`;
    const snapshotName = `${device.name} ${device.storage}`;

    try {
      db.exec('BEGIN');

      const updateStock = db
        .prepare('UPDATE devices SET stock_qty = stock_qty - 1, updated_at = ? WHERE id = ? AND stock_qty >= 1')
        .run(now, device.id);
      if (updateStock.changes === 0) {
        throw new Error('Estoque insuficiente no momento da confirmação.');
      }

      const contractInfo = db
        .prepare(
          `INSERT INTO contracts (
            contract_code, client_id, device_id, device_snapshot_name, device_price, cost_price,
            down_payment, financed_principal, interest_rate, interest_method, rate_mode,
            interest_amount, financed_total, total_client_pays, estimated_profit,
            installments_count, installment_value, first_due_date, payment_method, status, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ativo', ?)`,
        )
        .run(
          contractCode,
          client.id,
          device.id,
          snapshotName,
          calc.devicePrice,
          calc.costPrice,
          calc.downPayment,
          calc.remainingAfterDownPayment,
          calc.interestRatePercent,
          calc.interestMethod,
          calc.rateMode,
          calc.interestAmount,
          calc.financedTotal,
          calc.totalClientPays,
          calc.estimatedProfit,
          calc.installmentsCount,
          calc.installmentValue,
          String(first_due_date).slice(0, 10),
          cleanPaymentMethod,
          now,
        );

      const contractId = contractInfo.lastInsertRowid as number;
      const insertInst = db.prepare(
        `INSERT INTO installments (contract_id, installment_number, amount, paid_amount, due_date, status)
         VALUES (?, ?, ?, 0, ?, 'pendente')`,
      );
      calc.schedule.forEach((s) => {
        insertInst.run(contractId, s.installmentNumber, s.amount, s.dueDate);
      });

      logAudit(
        db,
        'NOVA_VENDA_CREDIARIO',
        'contrato',
        contractCode,
        `Venda ${contractCode}: ${snapshotName} para ${client.full_name} em ${calc.installmentsCount}x de R$ ${calc.installmentValue.toFixed(2)}.`,
      );

      db.exec('COMMIT');

      const createdContract = db.prepare('SELECT * FROM contracts WHERE id = ?').get(contractId);
      res.status(201).json(createdContract);
    } catch (err) {
      db.exec('ROLLBACK');
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // ---------------- INSTALLMENTS & PAYMENTS ROUTES ----------------
  app.get('/api/installments', requireAuth, (req, res) => {
    const db = getDb();
    const today = getTodayIsoDate();
    const statusFilter = String(req.query.status ?? 'todas').toLowerCase();
    const search = String(req.query.search ?? '').trim().toLowerCase();
    const searchDigits = cleanDigits(search);

    const rows = db
      .prepare(
        `SELECT i.*, ct.contract_code, ct.device_snapshot_name, ct.installments_count,
                c.id as client_id, c.full_name as client_name, c.cpf as client_cpf, c.phone as client_phone
         FROM installments i
         JOIN contracts ct ON ct.id = i.contract_id
         JOIN clients c ON c.id = ct.client_id
         ORDER BY i.due_date ASC, i.installment_number ASC`,
      )
      .all() as Array<{
      id: number;
      contract_id: number;
      contract_code: string;
      client_id: number;
      client_name: string;
      client_cpf: string;
      client_phone: string;
      device_snapshot_name: string;
      installment_number: number;
      installments_count: number;
      amount: number;
      paid_amount: number;
      due_date: string;
      status: string;
      paid_at: string | null;
      payment_method: string | null;
      notes: string | null;
    }>;

    const enriched = rows.map((r) => ({
      ...r,
      effective_status: getEffectiveInstallmentStatus(r.status, r.due_date, r.paid_amount, r.amount, today),
    }));

    const filtered = enriched.filter((r) => {
      if (statusFilter !== 'todas' && r.effective_status !== statusFilter) return false;
      if (!search) return true;
      return (
        r.client_name.toLowerCase().includes(search) ||
        r.contract_code.toLowerCase().includes(search) ||
        r.device_snapshot_name.toLowerCase().includes(search) ||
        (searchDigits.length >= 2 && r.client_cpf.includes(searchDigits))
      );
    });

    res.json(filtered);
  });

  app.get('/api/installments/:id/payments', requireAuth, (req, res) => {
    const db = getDb();
    const id = Number(req.params.id);
    const payments = db
      .prepare(
        `SELECT p.*, ct.contract_code, ct.device_snapshot_name, i.installment_number,
                c.full_name as client_name, c.cpf as client_cpf
         FROM payments_history p
         JOIN contracts ct ON ct.id = p.contract_id
         JOIN installments i ON i.id = p.installment_id
         JOIN clients c ON c.id = ct.client_id
         WHERE p.installment_id = ?
         ORDER BY p.paid_at DESC`,
      )
      .all(id);
    res.json(payments);
  });

  app.post('/api/installments/:id/pay', requireAuth, (req, res) => {
    const db = getDb();
    const id = Number(req.params.id);
    const { amount_paid, payment_method, paid_at, notes, force_repay } = req.body as {
      amount_paid?: number;
      payment_method?: string;
      paid_at?: string;
      notes?: string;
      force_repay?: boolean;
    };

    const inst = db
      .prepare(
        `SELECT i.*, ct.contract_code, c.full_name as client_name
         FROM installments i
         JOIN contracts ct ON ct.id = i.contract_id
         JOIN clients c ON c.id = ct.client_id
         WHERE i.id = ?`,
      )
      .get(id) as
      | {
          id: number;
          contract_id: number;
          installment_number: number;
          amount: number;
          paid_amount: number;
          status: string;
          contract_code: string;
          client_name: string;
        }
      | undefined;

    if (!inst) {
      res.status(404).json({ error: 'Parcela não encontrada.' });
      return;
    }

    if (inst.status === 'paga' && !force_repay) {
      res.status(409).json({
        error: 'Esta parcela já está quitada. Confirme explicitamente caso deseje registrar um lançamento adicional.',
        requires_confirmation: true,
      });
      return;
    }

    const payValue = round2(Number(amount_paid));
    if (!Number.isFinite(payValue) || payValue <= 0) {
      res.status(400).json({ error: 'Informe um valor de pagamento maior que zero.' });
      return;
    }

    const remaining = round2(Math.max(0, inst.amount - inst.paid_amount));
    if (inst.status !== 'paga' && payValue > remaining + 0.01) {
      res.status(400).json({
        error: `O valor informado (${payValue.toFixed(2)}) excede o saldo restante da parcela (${remaining.toFixed(2)}).`,
      });
      return;
    }

    const cleanMethod = String(payment_method ?? '').trim();
    if (!cleanMethod) {
      res.status(400).json({ error: 'Selecione a forma de pagamento.' });
      return;
    }

    const payDateIso =
      paid_at && /^\d{4}-\d{2}-\d{2}/.test(paid_at) ? `${paid_at.slice(0, 10)}T12:00:00.000Z` : new Date().toISOString();
    const newPaidAmount = round2(inst.paid_amount + payValue);
    const nextStatus = newPaidAmount >= inst.amount - 0.005 ? 'paga' : 'pendente';

    const receiptSeq = db.prepare('SELECT COALESCE(MAX(id), 0) + 1 as next_id FROM payments_history').get() as {
      next_id: number;
    };
    const receiptCode = `REC-${new Date().getFullYear()}-${String(receiptSeq.next_id).padStart(5, '0')}`;

    try {
      db.exec('BEGIN');

      db.prepare(
        `UPDATE installments
         SET paid_amount = ?, status = ?, paid_at = ?, payment_method = ?, notes = ?
         WHERE id = ?`,
      ).run(newPaidAmount, nextStatus, payDateIso, cleanMethod, notes?.trim() || null, inst.id);

      db.prepare(
        `INSERT INTO payments_history (installment_id, contract_id, amount_paid, payment_method, paid_at, receipt_code, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(inst.id, inst.contract_id, payValue, cleanMethod, payDateIso, receiptCode, notes?.trim() || null);

      const openCount = db
        .prepare("SELECT COUNT(*) as c FROM installments WHERE contract_id = ? AND status != 'paga'")
        .get(inst.contract_id) as { c: number };
      if (openCount.c === 0) {
        db.prepare("UPDATE contracts SET status = 'quitado' WHERE id = ?").run(inst.contract_id);
      }

      logAudit(
        db,
        nextStatus === 'paga' ? 'PAGAMENTO_PARCELA' : 'PAGAMENTO_PARCIAL',
        'parcela',
        inst.id,
        `Parcela #${inst.installment_number} (${inst.contract_code} · ${inst.client_name}): R$ ${payValue.toFixed(2)} via ${cleanMethod}. Recibo ${receiptCode}.`,
      );

      db.exec('COMMIT');
      res.json({
        ok: true,
        receipt_code: receiptCode,
        status: nextStatus,
        paid_amount: newPaidAmount,
      });
    } catch (err) {
      db.exec('ROLLBACK');
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.get('/api/payments/:receiptCode/receipt.pdf', requireAuth, async (req, res) => {
    try {
      const pdfBuffer = await generateReceiptPdf(String(req.params.receiptCode));
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="recibo-${req.params.receiptCode}.pdf"`);
      res.send(pdfBuffer);
    } catch (err) {
      res.status(404).json({ error: (err as Error).message });
    }
  });

  // ---------------- REPORTS ROUTES ----------------
  app.get('/api/reports/preview', requireAuth, (req, res) => {
    const type = (String(req.query.type ?? 'vendas') as ReportType);
    const clientId = req.query.clientId ? Number(req.query.clientId) : undefined;
    try {
      const data = buildReportData(type, clientId);
      res.json(data);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/reports/export', requireAuth, async (req, res) => {
    const type = String(req.query.type ?? 'vendas') as ReportType;
    const format = String(req.query.format ?? 'pdf').toLowerCase();
    const clientId = req.query.clientId ? Number(req.query.clientId) : undefined;

    try {
      const payload = buildReportData(type, clientId);
      if (format === 'xlsx') {
        const buf = await generateReportExcel(payload);
        res.setHeader(
          'Content-Type',
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        );
        res.setHeader('Content-Disposition', `attachment; filename="relatorio-${type}.xlsx"`);
        res.send(buf);
        return;
      }
      const pdfBuf = await generateReportPdf(payload);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="relatorio-${type}.pdf"`);
      res.send(pdfBuf);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/clients/report/pdf', requireAuth, async (req, res) => {
    try {
      const payload = buildSelectedClientsReportData(req.body?.clientIds);
      const pdfBuf = await generateReportPdf(payload);
      const db = getDb();
      logAudit(
        db,
        'EXPORTACAO_PDF',
        'clients',
        null,
        `Relatório consolidado em PDF gerado para ${payload.rows.length} cliente(s) selecionado(s).`,
      );
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', 'attachment; filename="relatorio-clientes-selecionados.pdf"');
      res.send(pdfBuf);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // ---------------- BACKUP & AUDIT ROUTES ----------------
  app.get('/api/audit-logs', requireAuth, (_req, res) => {
    const db = getDb();
    const logs = db.prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 120').all();
    res.json(logs);
  });

  app.get('/api/backup/list', requireAuth, (_req, res) => {
    const { BACKUP_DIR } = getDataPaths();
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
    const files = fs
      .readdirSync(BACKUP_DIR)
      .filter((f) => f.endsWith('.db') || f.endsWith('.json'))
      .map((f) => {
        const stat = fs.statSync(path.join(BACKUP_DIR, f));
        return {
          name: f,
          size_bytes: stat.size,
          created_at: stat.mtime.toISOString(),
        };
      })
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
    res.json(files);
  });

  app.post('/api/backup/snapshot', requireAuth, (_req, res) => {
    const db = getDb();
    const { BACKUP_DIR, DB_PATH } = getDataPaths();
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const filename = `backup-crediario-${stamp}.db`;
    const targetPath = path.resolve(BACKUP_DIR, filename);

    if (!targetPath.startsWith(BACKUP_DIR + path.sep)) {
      res.status(400).json({ error: 'Caminho de backup inválido.' });
      return;
    }

    db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    fs.copyFileSync(DB_PATH, targetPath);
    logAudit(db, 'BACKUP_BANCO', 'sistema', filename, `Cópia de segurança gerada: ${filename}.`);
    res.status(201).json({ filename, created_at: new Date().toISOString() });
  });

  app.get('/api/backup/download', requireAuth, (_req, res) => {
    const db = getDb();
    const { DB_PATH } = getDataPaths();
    db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    logAudit(db, 'DOWNLOAD_BACKUP', 'sistema', null, 'Download direto do banco de dados SQLite.');
    res.download(DB_PATH, `crediario-backup-${getTodayIsoDate()}.db`);
  });

  app.get('/api/backup/file/:filename', requireAuth, (req, res) => {
    const { BACKUP_DIR } = getDataPaths();
    const rawName = String(req.params.filename ?? '');
    if (!/^[a-zA-Z0-9._-]+\.(db|json)$/.test(rawName)) {
      res.status(400).json({ error: 'Nome de arquivo inválido.' });
      return;
    }
    const resolved = path.resolve(BACKUP_DIR, rawName);
    if (!resolved.startsWith(BACKUP_DIR + path.sep) || !fs.existsSync(resolved)) {
      res.status(404).json({ error: 'Backup não encontrado.' });
      return;
    }
    res.download(resolved, rawName);
  });

  // ---------------- VITE / STATIC SERVING ----------------
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`CrediCell server running at http://localhost:${PORT}`);
  });
}

startServer();
