import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

export interface DbStatement {
  get(...params: unknown[]): unknown;
  all(...params: unknown[]): unknown[];
  run(...params: unknown[]): { changes: number; lastInsertRowid: number | bigint };
}

export interface DbLike {
  exec(sql: string): void;
  prepare(sql: string): DbStatement;
}

const customDataDir = process.env.CREDICELL_DATA_DIR?.trim();
const isServerless = Boolean(
  process.env.VERCEL || process.env.VERCEL_ENV || process.env.AWS_LAMBDA_FUNCTION_NAME,
);
const DATA_DIR = customDataDir
  ? path.resolve(customDataDir)
  : isServerless
    ? path.resolve(os.tmpdir(), 'credicell-data')
    : path.resolve(process.cwd(), 'data');
const BACKUP_DIR = path.resolve(DATA_DIR, 'backups');
const DB_PATH = path.resolve(DATA_DIR, 'crediario.db');

let dbInstance: DbLike | null = null;
let initPromise: Promise<DbLike> | null = null;

export function isServerlessRuntime(): boolean {
  return isServerless;
}

export function getDataPaths() {
  return { DATA_DIR, BACKUP_DIR, DB_PATH };
}

function normalizeSqlParams(params: unknown[]): Array<string | number | Uint8Array | null> {
  return params.map((p) => {
    if (p === undefined || p === null) return null;
    if (typeof p === 'bigint') return Number(p);
    if (typeof p === 'boolean') return p ? 1 : 0;
    if (typeof p === 'number' || typeof p === 'string' || p instanceof Uint8Array) return p;
    return String(p);
  });
}

async function createSqlJsAdapter(dbFilePath: string): Promise<DbLike> {
  const require = createRequire(import.meta.url);
  const sqlJsMod = await import('sql.js');
  const initSqlJs = (sqlJsMod.default ?? sqlJsMod) as (config?: {
    wasmBinary?: Uint8Array | ArrayBuffer;
  }) => Promise<{
    Database: new (data?: ArrayLike<number> | Buffer | null) => {
      exec(sql: string): unknown[];
      prepare(sql: string): {
        bind(values?: unknown[]): boolean;
        step(): boolean;
        getAsObject(): Record<string, unknown>;
        run(values?: unknown[]): void;
        free(): void;
      };
      getRowsModified(): number;
      export(): Uint8Array;
    };
  }>;

  let wasmBinary: Buffer | undefined;
  try {
    const wasmPath = require.resolve('sql.js/dist/sql-wasm.wasm');
    wasmBinary = fs.readFileSync(wasmPath);
  } catch {
    // Fallback to default sql.js resolution if bundled differently
  }

  const SQL = await initSqlJs(wasmBinary ? { wasmBinary } : undefined);
  const initialBuffer = fs.existsSync(dbFilePath) ? fs.readFileSync(dbFilePath) : undefined;
  const rawDb = new SQL.Database(initialBuffer);

  let inTransaction = false;
  const persist = () => {
    fs.mkdirSync(path.dirname(dbFilePath), { recursive: true });
    fs.writeFileSync(dbFilePath, Buffer.from(rawDb.export()));
  };

  return {
    exec(sql: string) {
      const trimmed = sql.trim().toUpperCase();
      if (trimmed === 'BEGIN' || trimmed === 'BEGIN TRANSACTION') {
        inTransaction = true;
        rawDb.exec('BEGIN;');
        return;
      }
      if (trimmed === 'COMMIT') {
        rawDb.exec('COMMIT;');
        inTransaction = false;
        persist();
        return;
      }
      if (trimmed === 'ROLLBACK') {
        if (inTransaction) {
          try {
            rawDb.exec('ROLLBACK;');
          } catch {
            // ignore if already rolled back
          }
          inTransaction = false;
        }
        return;
      }
      if (trimmed.startsWith('PRAGMA WAL_CHECKPOINT')) {
        persist();
        return;
      }
      if (trimmed.startsWith('PRAGMA JOURNAL_MODE')) {
        return;
      }
      rawDb.exec(sql);
      if (!inTransaction && /\b(CREATE|INSERT|UPDATE|DELETE|ALTER|DROP)\b/i.test(sql)) {
        persist();
      }
    },
    prepare(sql: string): DbStatement {
      return {
        get(...params: unknown[]) {
          const stmt = rawDb.prepare(sql);
          try {
            const bound = normalizeSqlParams(params);
            if (bound.length > 0) stmt.bind(bound);
            return stmt.step() ? stmt.getAsObject() : undefined;
          } finally {
            stmt.free();
          }
        },
        all(...params: unknown[]) {
          const stmt = rawDb.prepare(sql);
          try {
            const bound = normalizeSqlParams(params);
            if (bound.length > 0) stmt.bind(bound);
            const rows: unknown[] = [];
            while (stmt.step()) {
              rows.push(stmt.getAsObject());
            }
            return rows;
          } finally {
            stmt.free();
          }
        },
        run(...params: unknown[]) {
          const stmt = rawDb.prepare(sql);
          try {
            const bound = normalizeSqlParams(params);
            stmt.run(bound.length > 0 ? bound : undefined);
          } finally {
            stmt.free();
          }
          const changes = rawDb.getRowsModified();
          const idStmt = rawDb.prepare('SELECT last_insert_rowid() as id');
          let lastInsertRowid = 0;
          try {
            if (idStmt.step()) {
              lastInsertRowid = Number(idStmt.getAsObject().id ?? 0);
            }
          } finally {
            idStmt.free();
          }
          if (!inTransaction) {
            persist();
          }
          return { changes, lastInsertRowid };
        },
      };
    },
  };
}

function initializeSchema(db: DbLike): void {
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA journal_mode = WAL;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS admin_config (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      password_hash TEXT NOT NULL,
      recovery_hash TEXT,
      admin_email TEXT,
      email_reset_hash TEXT,
      email_reset_expires_at TEXT,
      email_reset_attempts INTEGER NOT NULL DEFAULT 0,
      email_realtime_enabled INTEGER NOT NULL DEFAULT 1,
      email_prefs_json TEXT,
      smtp_host TEXT,
      smtp_port INTEGER NOT NULL DEFAULT 465,
      smtp_secure INTEGER NOT NULL DEFAULT 1,
      smtp_user TEXT,
      smtp_pass_enc TEXT,
      smtp_from TEXT,
      collection_templates_json TEXT,
      store_name TEXT NOT NULL DEFAULT 'CrediCell Celulares',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS email_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      recipient TEXT NOT NULL,
      subject TEXT NOT NULL,
      event_type TEXT NOT NULL,
      status TEXT NOT NULL,
      preview_text TEXT NOT NULL,
      error_message TEXT,
      created_at TEXT NOT NULL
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

    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      brand TEXT NOT NULL,
      sku TEXT,
      cash_price REAL NOT NULL,
      cost_price REAL NOT NULL DEFAULT 0,
      stock_qty INTEGER NOT NULL DEFAULT 0,
      min_stock INTEGER NOT NULL DEFAULT 3,
      photo_url TEXT,
      description TEXT,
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

  const adminCols = db.prepare('PRAGMA table_info(admin_config)').all() as Array<{ name: string }>;
  const existingAdminCols = new Set(adminCols.map((c) => c.name));
  const missingAdminCols: Array<[string, string]> = [
    ['recovery_hash', 'TEXT'],
    ['admin_email', 'TEXT'],
    ['email_reset_hash', 'TEXT'],
    ['email_reset_expires_at', 'TEXT'],
    ['email_reset_attempts', 'INTEGER NOT NULL DEFAULT 0'],
    ['email_realtime_enabled', 'INTEGER NOT NULL DEFAULT 1'],
    ['email_prefs_json', 'TEXT'],
    ['smtp_host', 'TEXT'],
    ['smtp_port', 'INTEGER NOT NULL DEFAULT 465'],
    ['smtp_secure', 'INTEGER NOT NULL DEFAULT 1'],
    ['smtp_user', 'TEXT'],
    ['smtp_pass_enc', 'TEXT'],
    ['smtp_from', 'TEXT'],
    ['collection_templates_json', 'TEXT'],
  ];
  for (const [colName, colDef] of missingAdminCols) {
    if (!existingAdminCols.has(colName)) {
      db.exec(`ALTER TABLE admin_config ADD COLUMN ${colName} ${colDef};`);
    }
  }

  seedDatabaseIfEmpty(db);
}

export async function ensureDbInitialized(): Promise<DbLike> {
  if (dbInstance) return dbInstance;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.mkdirSync(BACKUP_DIR, { recursive: true });

    let db: DbLike;
    try {
      const sqlite = await import('node:sqlite');
      db = new sqlite.DatabaseSync(DB_PATH) as unknown as DbLike;
    } catch {
      db = await createSqlJsAdapter(DB_PATH);
    }

    initializeSchema(db);
    dbInstance = db;
    return db;
  })();

  try {
    return await initPromise;
  } catch (err) {
    initPromise = null;
    throw err;
  }
}

export function getDb(): DbLike {
  if (!dbInstance) {
    throw new Error('Banco de dados ainda não inicializado.');
  }
  return dbInstance;
}

export function logAudit(
  db: DbLike,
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

function seedDatabaseIfEmpty(db: DbLike): void {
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
