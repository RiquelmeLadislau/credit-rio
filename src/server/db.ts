import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const isServerless = Boolean(
  process.env.VERCEL || process.env.VERCEL_ENV || process.env.AWS_LAMBDA_FUNCTION_NAME,
);
const DATA_DIR = isServerless
  ? path.resolve(os.tmpdir(), 'credicell-data')
  : path.resolve(process.cwd(), 'data');
const BACKUP_DIR = path.resolve(DATA_DIR, 'backups');
const DB_PATH = path.resolve(DATA_DIR, 'crediario.db');

let dbInstance: DatabaseSync | null = null;

export function getDataPaths() {
  return { DATA_DIR, BACKUP_DIR, DB_PATH };
}

export function getDb(): DatabaseSync {
  if (dbInstance) return dbInstance;

  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(BACKUP_DIR, { recursive: true });

  const db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA journal_mode = WAL;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS admin_config (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      password_hash TEXT NOT NULL,
      store_name TEXT NOT NULL DEFAULT 'CrediCell Celulares',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS system_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS devices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      brand TEXT NOT NULL,
      storage TEXT NOT NULL,
      color TEXT NOT NULL,
      cash_price REAL NOT NULL,
      cost_price REAL NOT NULL DEFAULT 0,
      stock_qty INTEGER NOT NULL DEFAULT 0,
      photo_url TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS clients (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      full_name TEXT NOT NULL,
      cpf TEXT NOT NULL UNIQUE,
      phone TEXT NOT NULL,
      email TEXT,
      address TEXT,
      notes TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS contracts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      contract_code TEXT NOT NULL UNIQUE,
      client_id INTEGER NOT NULL REFERENCES clients(id),
      device_id INTEGER NOT NULL REFERENCES devices(id),
      device_snapshot_name TEXT NOT NULL,
      device_price REAL NOT NULL,
      cost_price REAL NOT NULL DEFAULT 0,
      down_payment REAL NOT NULL,
      financed_principal REAL NOT NULL,
      interest_rate REAL NOT NULL,
      interest_method TEXT NOT NULL,
      rate_mode TEXT NOT NULL DEFAULT 'monthly',
      interest_amount REAL NOT NULL,
      financed_total REAL NOT NULL,
      total_client_pays REAL NOT NULL,
      estimated_profit REAL NOT NULL,
      installments_count INTEGER NOT NULL,
      installment_value REAL NOT NULL,
      first_due_date TEXT NOT NULL,
      payment_method TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'ativo',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS installments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      contract_id INTEGER NOT NULL REFERENCES contracts(id) ON DELETE CASCADE,
      installment_number INTEGER NOT NULL,
      amount REAL NOT NULL,
      paid_amount REAL NOT NULL DEFAULT 0,
      due_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pendente',
      paid_at TEXT,
      payment_method TEXT,
      notes TEXT
    );

    CREATE TABLE IF NOT EXISTS payments_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      installment_id INTEGER NOT NULL REFERENCES installments(id) ON DELETE CASCADE,
      contract_id INTEGER NOT NULL REFERENCES contracts(id) ON DELETE CASCADE,
      amount_paid REAL NOT NULL,
      payment_method TEXT NOT NULL,
      paid_at TEXT NOT NULL,
      receipt_code TEXT NOT NULL UNIQUE,
      notes TEXT
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT,
      details TEXT NOT NULL,
      actor TEXT NOT NULL DEFAULT 'Administrador',
      created_at TEXT NOT NULL
    );
  `);

  dbInstance = db;
  seedDatabaseIfEmpty(db);
  return db;
}

export function logAudit(
  db: DatabaseSync,
  action: string,
  entityType: string,
  entityId: string | number | null,
  details: string,
  actor = 'Administrador',
): void {
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO audit_logs (action, entity_type, entity_id, details, actor, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(action, entityType, entityId !== null ? String(entityId) : null, details, actor, now);
}

function seedDatabaseIfEmpty(db: DatabaseSync): void {
  const auditCount = db.prepare('SELECT COUNT(*) as total FROM audit_logs').get() as { total: number };
  if (auditCount.total > 0) {
    return;
  }

  logAudit(
    db,
    'INICIALIZACAO',
    'sistema',
    null,
    'Sistema inicializado com banco de dados SQLite pronto para uso.',
    'Sistema',
  );
}

