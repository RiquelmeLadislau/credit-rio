import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { getDb, logAudit } from './db.js';

const RUNTIME_SECRET = crypto.randomBytes(32);

function getSigningKey(): Buffer {
  const envSecret = process.env.SESSION_SECRET?.trim();
  if (envSecret && envSecret.length >= 16) {
    return crypto.createHash('sha256').update(envSecret).digest();
  }
  try {
    const db = getDb();
    const row = db
      .prepare("SELECT value FROM system_meta WHERE key = 'session_secret'")
      .get() as { value: string } | undefined;
    if (row?.value) {
      return Buffer.from(row.value, 'hex');
    }
    const generatedHex = crypto.randomBytes(32).toString('hex');
    db.prepare("INSERT OR IGNORE INTO system_meta (key, value) VALUES ('session_secret', ?)").run(
      generatedHex,
    );
    const saved = db
      .prepare("SELECT value FROM system_meta WHERE key = 'session_secret'")
      .get() as { value: string } | undefined;
    if (saved?.value) {
      return Buffer.from(saved.value, 'hex');
    }
  } catch {
    // Fallback to in-memory runtime secret
  }
  return RUNTIME_SECRET;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;

  const actualBuf = crypto.scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

export function verifyEnvPasscode(candidate: string): boolean {
  const envPass = process.env.ADMIN_PASSCODE;
  if (!envPass) return false;
  const a = crypto.createHash('sha256').update(candidate).digest();
  const b = crypto.createHash('sha256').update(envPass).digest();
  return crypto.timingSafeEqual(a, b);
}

export function createSessionToken(role = 'admin'): string {
  const payload = {
    role,
    iat: Date.now(),
    exp: Date.now() + 1000 * 60 * 60 * 12, // 12 hours
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSigningKey())
    .update(encodedPayload)
    .digest('base64url');
  return `${encodedPayload}.${sig}`;
}

export function verifySessionToken(token: string): { role: string; exp: number } | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encodedPayload, providedSig] = parts;
  if (!encodedPayload || !providedSig) return null;

  const expectedSig = crypto
    .createHmac('sha256', getSigningKey())
    .update(encodedPayload)
    .digest('base64url');

  const a = Buffer.from(providedSig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }

  try {
    const decoded = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8')) as {
      role?: string;
      exp?: number;
    };
    if (!decoded.exp || decoded.exp < Date.now()) {
      return null;
    }
    return { role: decoded.role ?? 'admin', exp: decoded.exp };
  } catch {
    return null;
  }
}

export function verifyEnvRecoveryKey(candidate: string): boolean {
  const envKey = process.env.ADMIN_RECOVERY_KEY?.trim();
  if (!envKey) return false;
  const a = crypto.createHash('sha256').update(candidate).digest();
  const b = crypto.createHash('sha256').update(envKey).digest();
  return crypto.timingSafeEqual(a, b);
}

export function getAuthStatus(): {
  configured: boolean;
  envManaged: boolean;
  storeName: string;
  hasRecoveryKey: boolean;
} {
  const db = getDb();
  const row = db
    .prepare('SELECT password_hash, recovery_hash, store_name FROM admin_config WHERE id = 1')
    .get() as { password_hash: string; recovery_hash: string | null; store_name: string } | undefined;

  const envManaged = Boolean(process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim().length > 0);
  const configured = envManaged || Boolean(row?.password_hash);
  const hasRecoveryKey = Boolean(row?.recovery_hash || process.env.ADMIN_RECOVERY_KEY?.trim());
  return {
    configured,
    envManaged,
    storeName: row?.store_name ?? 'CrediCell Celulares',
    hasRecoveryKey,
  };
}

export function setupFirstAdminPassword(password: string, storeName?: string): string {
  const db = getDb();
  const envManaged = Boolean(process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim().length > 0);
  if (envManaged) {
    throw new Error('A senha de administrador é gerenciada pela variável de ambiente ADMIN_PASSCODE.');
  }

  const existing = db.prepare('SELECT id FROM admin_config WHERE id = 1').get();
  if (existing) {
    throw new Error('A senha de administrador já foi configurada.');
  }

  const passwordHash = hashPassword(password);
  const cleanStoreName = storeName?.trim() || 'CrediCell Celulares';
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO admin_config (id, password_hash, store_name, updated_at)
     VALUES (1, ?, ?, ?)`,
  ).run(passwordHash, cleanStoreName, now);

  logAudit(db, 'CONFIGURACAO_ADMIN', 'seguranca', 1, 'Senha administrativa inicial configurada.');
  return createSessionToken('admin');
}

export function authenticateAdmin(password: string): string | null {
  const db = getDb();
  if (process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim().length > 0) {
    if (!verifyEnvPasscode(password)) return null;
    logAudit(db, 'LOGIN', 'seguranca', null, 'Acesso administrativo autenticado.');
    return createSessionToken('admin');
  }

  const row = db
    .prepare('SELECT password_hash FROM admin_config WHERE id = 1')
    .get() as { password_hash: string } | undefined;

  if (!row || !verifyPassword(password, row.password_hash)) {
    return null;
  }

  logAudit(db, 'LOGIN', 'seguranca', null, 'Acesso administrativo autenticado.');
  return createSessionToken('admin');
}

export function generateAdminRecoveryKey(): string {
  const db = getDb();
  const envManaged = Boolean(process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim().length > 0);
  if (envManaged) {
    throw new Error('A senha de administrador é gerenciada pela variável de ambiente ADMIN_PASSCODE.');
  }

  const row = db.prepare('SELECT id FROM admin_config WHERE id = 1').get();
  if (!row) {
    throw new Error('Configure a senha administrativa primeiro.');
  }

  const rawHex = crypto.randomBytes(6).toString('hex').toUpperCase();
  const formattedKey = `CRED-${rawHex.slice(0, 4)}-${rawHex.slice(4, 8)}-${rawHex.slice(8, 12)}`;
  const recoveryHash = hashPassword(formattedKey);
  const now = new Date().toISOString();

  db.prepare('UPDATE admin_config SET recovery_hash = ?, updated_at = ? WHERE id = 1').run(recoveryHash, now);
  logAudit(db, 'CHAVE_RECUPERACAO', 'seguranca', 1, 'Nova chave de recuperação administrativa gerada.');
  return formattedKey;
}

export function resetAdminPassword(params: {
  currentPassword?: string;
  recoveryKey?: string;
  newPassword: string;
}): { token: string; error?: never } | { token?: never; error: string; status: number } {
  const envManaged = Boolean(process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim().length > 0);
  if (envManaged) {
    return {
      error: 'A senha é gerenciada pela variável de ambiente ADMIN_PASSCODE.',
      status: 400,
    };
  }

  const nextPassword = params.newPassword.trim();
  if (nextPassword.length < 4) {
    return {
      error: 'A nova senha deve ter pelo menos 4 caracteres.',
      status: 400,
    };
  }

  const db = getDb();
  const row = db
    .prepare('SELECT password_hash, recovery_hash FROM admin_config WHERE id = 1')
    .get() as { password_hash: string; recovery_hash: string | null } | undefined;

  if (!row) {
    return { error: 'Sistema ainda não inicializado.', status: 400 };
  }

  const currentCandidate = params.currentPassword?.trim() ?? '';
  const recoveryCandidate = params.recoveryKey?.trim() ?? '';

  let verified = false;
  let methodLabel = '';

  if (currentCandidate) {
    verified = verifyPassword(currentCandidate, row.password_hash);
    methodLabel = 'senha atual';
  } else if (recoveryCandidate) {
    const matchesEnv = verifyEnvRecoveryKey(recoveryCandidate);
    const matchesDb = Boolean(
      row.recovery_hash && verifyPassword(recoveryCandidate.toUpperCase(), row.recovery_hash),
    );
    verified = matchesEnv || matchesDb;
    methodLabel = 'chave de recuperação';
  } else {
    return {
      error: 'Informe a senha atual ou uma chave de recuperação válida.',
      status: 400,
    };
  }

  if (!verified) {
    return {
      error: currentCandidate
        ? 'Senha atual incorreta.'
        : 'Chave de recuperação inválida.',
      status: 401,
    };
  }

  const newHash = hashPassword(nextPassword);
  const now = new Date().toISOString();
  db.prepare('UPDATE admin_config SET password_hash = ?, updated_at = ? WHERE id = 1').run(newHash, now);
  logAudit(
    db,
    'REDEFINICAO_SENHA',
    'seguranca',
    1,
    `Senha administrativa redefinida no acesso inicial utilizando ${methodLabel}.`,
  );

  return { token: createSessionToken('admin') };
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Autenticação necessária. Faça login para continuar.' });
    return;
  }
  const token = authHeader.slice('Bearer '.length).trim();
  const session = verifySessionToken(token);
  if (!session) {
    res.status(401).json({ error: 'Sessão expirada ou inválida. Entre novamente.' });
    return;
  }
  next();
}
