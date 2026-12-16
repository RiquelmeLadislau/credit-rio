import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import {
  buildEventEmailContent,
  DEFAULT_EMAIL_PREFS,
  isValidEmail,
  maskEmail,
  normalizeEmail,
} from '../shared/emailAccount.js';
import { getDb, isServerlessRuntime, logAudit } from './db.js';
import { getEffectiveSmtpConfig, notifyStoreEventRealtime, sendEmailNow } from './mailer.js';
import { decryptSecret, encryptSecret, getSigningKey } from './secrets.js';
import {
  parseCookieHeader,
  SESSION_COOKIE_NAME,
  SESSION_TTL_MS,
  validateCookieMutationCsrf,
} from './sessionCookies.js';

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

function getCurrentCredentialFingerprint(): string | null {
  const envManaged = Boolean(process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim().length > 0);
  if (envManaged) return 'env';

  try {
    const db = getDb();
    const row = db
      .prepare('SELECT password_hash, admin_email FROM admin_config WHERE id = 1')
      .get() as { password_hash: string; admin_email: string | null } | undefined;
    if (!row?.password_hash) return null;
    return crypto
      .createHash('sha256')
      .update(`${row.password_hash}|${row.admin_email ?? ''}`)
      .digest('hex')
      .slice(0, 16);
  } catch {
    return null;
  }
}

export function createSessionToken(role = 'admin', ttlMs = SESSION_TTL_MS): string {
  const payload = {
    role,
    ver: getCurrentCredentialFingerprint() ?? 'setup',
    iat: Date.now(),
    exp: Date.now() + ttlMs,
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
      ver?: string;
      exp?: number;
    };
    if (!decoded.exp || decoded.exp < Date.now()) {
      return null;
    }

    const currentFingerprint = getCurrentCredentialFingerprint();
    if (!currentFingerprint) {
      return null;
    }
    if (decoded.ver && decoded.ver !== currentFingerprint) {
      return null;
    }

    return { role: decoded.role ?? 'admin', exp: decoded.exp };
  } catch {
    return null;
  }
}

export function sealAdminVault(): string | null {
  try {
    const db = getDb();
    const row = db
      .prepare(
        `SELECT password_hash, recovery_hash, admin_email, email_realtime_enabled, email_prefs_json,
                smtp_host, smtp_port, smtp_secure, smtp_user, smtp_pass_enc, smtp_from,
                collection_templates_json, store_name, updated_at
         FROM admin_config WHERE id = 1`,
      )
      .get() as Record<string, unknown> | undefined;

    if (!row || typeof row.password_hash !== 'string' || !row.password_hash) {
      return null;
    }

    return encryptSecret(JSON.stringify({ v: 1, ...row }));
  } catch {
    return null;
  }
}

export function restoreAdminVaultIfMissing(vaultCookie: string | undefined): boolean {
  const allowVaultRestore =
    isServerlessRuntime() || process.env.CREDICELL_ENABLE_VAULT_RESTORE === '1';
  if (!allowVaultRestore || !vaultCookie) {
    return false;
  }

  try {
    const db = getDb();
    const existing = db.prepare('SELECT id FROM admin_config WHERE id = 1').get();
    if (existing) {
      return false;
    }

    const rawJson = decryptSecret(vaultCookie);
    if (!rawJson) return false;

    const data = JSON.parse(rawJson) as Record<string, unknown>;
    if (data.v !== 1) return false;

    const passwordHash = typeof data.password_hash === 'string' ? data.password_hash : '';
    if (!passwordHash || !passwordHash.includes(':')) return false;

    const adminEmail =
      typeof data.admin_email === 'string' && isValidEmail(data.admin_email)
        ? normalizeEmail(data.admin_email)
        : null;
    const recoveryHash = typeof data.recovery_hash === 'string' ? data.recovery_hash : null;
    const emailRealtimeEnabled = Number(data.email_realtime_enabled ?? 1) ? 1 : 0;
    const emailPrefsJson =
      typeof data.email_prefs_json === 'string'
        ? data.email_prefs_json
        : JSON.stringify(DEFAULT_EMAIL_PREFS);
    const smtpHost = typeof data.smtp_host === 'string' ? data.smtp_host : null;
    const smtpPort = Number.isInteger(Number(data.smtp_port)) ? Number(data.smtp_port) : 465;
    const smtpSecure = Number(data.smtp_secure ?? 1) ? 1 : 0;
    const smtpUser = typeof data.smtp_user === 'string' ? data.smtp_user : null;
    const smtpPassEnc = typeof data.smtp_pass_enc === 'string' ? data.smtp_pass_enc : null;
    const smtpFrom = typeof data.smtp_from === 'string' ? data.smtp_from : null;
    const collectionTemplatesJson =
      typeof data.collection_templates_json === 'string' ? data.collection_templates_json : null;
    const storeName =
      typeof data.store_name === 'string' && data.store_name.trim()
        ? data.store_name.trim()
        : 'CrediCell Celulares';
    const updatedAt =
      typeof data.updated_at === 'string' && data.updated_at
        ? data.updated_at
        : new Date().toISOString();

    db.prepare(
      `INSERT OR IGNORE INTO admin_config (
        id, password_hash, recovery_hash, admin_email, email_realtime_enabled, email_prefs_json,
        smtp_host, smtp_port, smtp_secure, smtp_user, smtp_pass_enc, smtp_from,
        collection_templates_json, store_name, updated_at
      ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      passwordHash,
      recoveryHash,
      adminEmail,
      emailRealtimeEnabled,
      emailPrefsJson,
      smtpHost,
      smtpPort,
      smtpSecure,
      smtpUser,
      smtpPassEnc,
      smtpFrom,
      collectionTemplatesJson,
      storeName,
      updatedAt,
    );

    return true;
  } catch {
    return false;
  }
}

export function extractAuthToken(req: Request): { token: string | null; via: 'bearer' | 'cookie' | null } {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice('Bearer '.length).trim();
    if (bearer) return { token: bearer, via: 'bearer' };
  }

  const cookies = parseCookieHeader(req.headers.cookie);
  const cookieToken = cookies[SESSION_COOKIE_NAME];
  if (cookieToken) {
    return { token: cookieToken, via: 'cookie' };
  }

  return { token: null, via: null };
}

export function verifyEnvRecoveryKey(candidate: string): boolean {
  const envKey = process.env.ADMIN_RECOVERY_KEY?.trim();
  if (!envKey) return false;
  const a = crypto.createHash('sha256').update(candidate).digest();
  const b = crypto.createHash('sha256').update(envKey).digest();
  return crypto.timingSafeEqual(a, b);
}

export function getAuthStatus(req?: Request): {
  configured: boolean;
  envManaged: boolean;
  emailConfigured: boolean;
  maskedEmail: string;
  storeName: string;
  hasRecoveryKey: boolean;
  smtpConfigured: boolean;
  authenticated: boolean;
} {
  const db = getDb();
  const row = db
    .prepare('SELECT password_hash, recovery_hash, admin_email, store_name FROM admin_config WHERE id = 1')
    .get() as
    | {
        password_hash: string;
        recovery_hash: string | null;
        admin_email: string | null;
        store_name: string;
      }
    | undefined;

  const envManaged = Boolean(process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim().length > 0);
  const configured = envManaged || Boolean(row?.password_hash);
  const hasRecoveryKey = Boolean(row?.recovery_hash || process.env.ADMIN_RECOVERY_KEY?.trim());
  const cleanEmail = row?.admin_email ? normalizeEmail(row.admin_email) : '';
  const emailConfigured = !envManaged && Boolean(cleanEmail && isValidEmail(cleanEmail));
  const smtp = getEffectiveSmtpConfig();

  let authenticated = false;
  if (req && configured) {
    const { token } = extractAuthToken(req);
    if (token && verifySessionToken(token)) {
      authenticated = true;
    }
  }

  return {
    configured,
    envManaged,
    emailConfigured,
    maskedEmail: emailConfigured ? maskEmail(cleanEmail) : '',
    storeName: row?.store_name ?? 'CrediCell Celulares',
    hasRecoveryKey,
    smtpConfigured: smtp.configured,
    authenticated,
  };
}

export function setupFirstAdminPassword(
  password: string,
  storeName?: string,
  adminEmail?: string,
): string {
  const db = getDb();
  const envManaged = Boolean(process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim().length > 0);
  if (envManaged) {
    throw new Error('A senha de administrador é gerenciada pela variável de ambiente ADMIN_PASSCODE.');
  }

  const existing = db.prepare('SELECT id FROM admin_config WHERE id = 1').get();
  if (existing) {
    throw new Error('O cadastro único da loja já foi configurado.');
  }

  const cleanEmail = adminEmail ? normalizeEmail(adminEmail) : '';
  if (!isValidEmail(cleanEmail)) {
    throw new Error('Informe um endereço de e-mail válido para a conta da loja.');
  }

  const passwordHash = hashPassword(password);
  const cleanStoreName = storeName?.trim() || 'CrediCell Celulares';
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO admin_config (
      id, password_hash, admin_email, email_realtime_enabled, email_prefs_json, store_name, updated_at
    ) VALUES (1, ?, ?, 1, ?, ?, ?)`,
  ).run(passwordHash, cleanEmail, JSON.stringify(DEFAULT_EMAIL_PREFS), cleanStoreName, now);

  logAudit(
    db,
    'CONFIGURACAO_ADMIN',
    'seguranca',
    1,
    `Cadastro único da loja configurado com o e-mail ${cleanEmail}.`,
  );

  notifyStoreEventRealtime({
    eventType: 'security',
    title: 'Conta da Loja Cadastrada',
    summary: `O acesso administrativo de ${cleanStoreName} foi vinculado a este e-mail com notificações em tempo real ativas.`,
    rows: [
      { label: 'Loja', value: cleanStoreName },
      { label: 'E-mail Principal', value: cleanEmail },
    ],
  });

  return createSessionToken('admin');
}

export function authenticateAdmin(password: string, email?: string): string | null {
  const db = getDb();
  if (process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim().length > 0) {
    if (!verifyEnvPasscode(password)) return null;
    logAudit(db, 'LOGIN', 'seguranca', null, 'Acesso administrativo autenticado.');
    return createSessionToken('admin');
  }

  const row = db
    .prepare('SELECT password_hash, admin_email FROM admin_config WHERE id = 1')
    .get() as { password_hash: string; admin_email: string | null } | undefined;

  if (!row) return null;

  if (row.admin_email && isValidEmail(row.admin_email)) {
    const providedEmail = email ? normalizeEmail(email) : '';
    const storedEmail = normalizeEmail(row.admin_email);
    const a = crypto.createHash('sha256').update(providedEmail).digest();
    const b = crypto.createHash('sha256').update(storedEmail).digest();
    if (!providedEmail || !crypto.timingSafeEqual(a, b)) {
      return null;
    }
  }

  if (!verifyPassword(password, row.password_hash)) {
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
    throw new Error('Configure o cadastro da loja primeiro.');
  }

  const rawHex = crypto.randomBytes(6).toString('hex').toUpperCase();
  const formattedKey = `CRED-${rawHex.slice(0, 4)}-${rawHex.slice(4, 8)}-${rawHex.slice(8, 12)}`;
  const recoveryHash = hashPassword(formattedKey);
  const now = new Date().toISOString();

  db.prepare('UPDATE admin_config SET recovery_hash = ?, updated_at = ? WHERE id = 1').run(recoveryHash, now);
  logAudit(db, 'CHAVE_RECUPERACAO', 'seguranca', 1, 'Nova chave de recuperação administrativa gerada.');
  notifyStoreEventRealtime({
    eventType: 'security',
    title: 'Nova Chave de Recuperação Gerada',
    summary: 'Uma nova chave de recuperação de emergência foi gerada para o acesso da loja.',
  });
  return formattedKey;
}

export async function requestPasswordResetEmailCode(email: string): Promise<
  | { ok: true; message: string; error?: never; status?: never }
  | { ok?: never; error: string; status: number }
> {
  const envManaged = Boolean(process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim().length > 0);
  if (envManaged) {
    return {
      error: 'A senha é gerenciada pela variável de ambiente ADMIN_PASSCODE.',
      status: 400,
    };
  }

  const cleanCandidate = normalizeEmail(email);
  if (!isValidEmail(cleanCandidate)) {
    return { error: 'Informe um endereço de e-mail válido.', status: 400 };
  }

  const smtp = getEffectiveSmtpConfig();
  if (!smtp.configured) {
    return {
      error:
        'O envio SMTP ainda não está configurado. Use sua senha atual, chave de recuperação ou configure o SMTP em Configurações.',
      status: 400,
    };
  }

  const db = getDb();
  const row = db
    .prepare('SELECT admin_email, store_name FROM admin_config WHERE id = 1')
    .get() as { admin_email: string | null; store_name: string } | undefined;

  if (!row || !row.admin_email || !isValidEmail(row.admin_email)) {
    return {
      error: 'Nenhum e-mail cadastrado para esta loja ainda.',
      status: 400,
    };
  }

  const storedEmail = normalizeEmail(row.admin_email);
  const a = crypto.createHash('sha256').update(cleanCandidate).digest();
  const b = crypto.createHash('sha256').update(storedEmail).digest();

  if (!crypto.timingSafeEqual(a, b)) {
    return {
      ok: true,
      message: 'Se o e-mail corresponder ao cadastro da loja, o código de verificação foi enviado.',
    };
  }

  const code = String(crypto.randomInt(100000, 1000000));
  const codeHash = hashPassword(code);
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();

  db.prepare(
    `UPDATE admin_config
     SET email_reset_hash = ?, email_reset_expires_at = ?, email_reset_attempts = 0
     WHERE id = 1`,
  ).run(codeHash, expiresAt);

  const content = buildEventEmailContent({
    storeName: row.store_name,
    eventType: 'password_reset',
    title: 'Código para Redefinir Senha',
    summary:
      'Recebemos uma solicitação para redefinir a senha administrativa da loja no menu inicial.',
    rows: [
      { label: 'Código de Verificação', value: code },
      { label: 'Validade', value: '15 minutos' },
    ],
    footerNote: 'Se você não solicitou esta alteração, ignore este e-mail e mantenha sua senha atual.',
  });

  const mailResult = await sendEmailNow({
    to: storedEmail,
    subject: content.subject,
    text: content.text,
    html: content.html,
    eventType: 'password_reset',
  });

  if (mailResult.status !== 'enviado') {
    return {
      error: mailResult.error_message || 'Não foi possível enviar o e-mail com o código agora.',
      status: 502,
    };
  }

  logAudit(
    db,
    'SOLICITACAO_CODIGO_EMAIL',
    'seguranca',
    1,
    `Código de redefinição enviado para ${maskEmail(storedEmail)}.`,
  );

  return {
    ok: true,
    message: 'Se o e-mail corresponder ao cadastro da loja, o código de verificação foi enviado.',
  };
}

export function resetAdminPassword(params: {
  currentPassword?: string;
  recoveryKey?: string;
  email?: string;
  emailCode?: string;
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
    .prepare(
      `SELECT password_hash, recovery_hash, admin_email, email_reset_hash, email_reset_expires_at, email_reset_attempts
       FROM admin_config WHERE id = 1`,
    )
    .get() as
    | {
        password_hash: string;
        recovery_hash: string | null;
        admin_email: string | null;
        email_reset_hash: string | null;
        email_reset_expires_at: string | null;
        email_reset_attempts: number;
      }
    | undefined;

  if (!row) {
    return { error: 'Sistema ainda não inicializado.', status: 400 };
  }

  const currentCandidate = params.currentPassword?.trim() ?? '';
  const recoveryCandidate = params.recoveryKey?.trim() ?? '';
  const emailCodeCandidate = params.emailCode?.trim() ?? '';

  let verified = false;
  let methodLabel = '';

  if (currentCandidate) {
    verified = verifyPassword(currentCandidate, row.password_hash);
    methodLabel = 'senha atual';
  } else if (emailCodeCandidate) {
    const emailCandidate = params.email ? normalizeEmail(params.email) : '';
    const storedEmail = row.admin_email ? normalizeEmail(row.admin_email) : '';
    if (!storedEmail || !emailCandidate || emailCandidate !== storedEmail) {
      return { error: 'E-mail ou código inválido.', status: 401 };
    }
    if (!row.email_reset_hash || !row.email_reset_expires_at) {
      return { error: 'Solicite um código por e-mail antes de redefinir.', status: 401 };
    }
    if (Date.parse(row.email_reset_expires_at) < Date.now()) {
      return { error: 'O código expirou. Solicite um novo código por e-mail.', status: 401 };
    }
    if ((row.email_reset_attempts ?? 0) >= 5) {
      return { error: 'Limite de tentativas excedido. Solicite um novo código.', status: 429 };
    }

    verified = verifyPassword(emailCodeCandidate, row.email_reset_hash);
    if (!verified) {
      db.prepare('UPDATE admin_config SET email_reset_attempts = email_reset_attempts + 1 WHERE id = 1').run();
      return { error: 'Código de verificação inválido.', status: 401 };
    }
    methodLabel = 'código por e-mail';
  } else if (recoveryCandidate) {
    const matchesEnv = verifyEnvRecoveryKey(recoveryCandidate);
    const matchesDb = Boolean(
      row.recovery_hash && verifyPassword(recoveryCandidate.toUpperCase(), row.recovery_hash),
    );
    verified = matchesEnv || matchesDb;
    methodLabel = 'chave de recuperação';
  } else {
    return {
      error: 'Informe a senha atual, o código recebido por e-mail ou uma chave de recuperação válida.',
      status: 400,
    };
  }

  if (!verified) {
    return {
      error: currentCandidate ? 'Senha atual incorreta.' : 'Chave de recuperação inválida.',
      status: 401,
    };
  }

  const newHash = hashPassword(nextPassword);
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE admin_config
     SET password_hash = ?, email_reset_hash = NULL, email_reset_expires_at = NULL, email_reset_attempts = 0, updated_at = ?
     WHERE id = 1`,
  ).run(newHash, now);

  logAudit(
    db,
    'REDEFINICAO_SENHA',
    'seguranca',
    1,
    `Senha administrativa redefinida no acesso inicial utilizando ${methodLabel}.`,
  );

  notifyStoreEventRealtime({
    eventType: 'security',
    title: 'Senha Administrativa Redefinida',
    summary: `A senha de acesso da loja foi redefinida no menu inicial usando ${methodLabel}.`,
  });

  return { token: createSessionToken('admin') };
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const { token, via } = extractAuthToken(req);
  if (!token) {
    res.status(401).json({ error: 'Autenticação necessária. Faça login para continuar.' });
    return;
  }

  const session = verifySessionToken(token);
  if (!session) {
    res.status(401).json({ error: 'Sessão expirada ou inválida. Entre novamente.' });
    return;
  }

  if (via === 'cookie' && !validateCookieMutationCsrf(req)) {
    res.status(403).json({ error: 'Solicitação bloqueada por verificação de origem (CSRF).' });
    return;
  }

  next();
}
