import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { buildDailySeries, buildMonthlySeries } from '../shared/chartSeries.js';
import {
  createDefaultCollectionTemplates,
  parseCollectionTemplates,
  validateCollectionTemplatesPayload,
} from '../shared/collectionTemplates.js';
import {
  buildEventEmailContent,
  isValidEmail,
  normalizeEmail,
  parseEmailPrefs,
} from '../shared/emailAccount.js';
import { calculateFinancing, round2 } from '../shared/finance.js';
import type { EmailRealtimePreferences } from '../shared/types.js';
import {
  cleanCpf,
  cleanDigits,
  formatCpf,
  formatPhone,
  getEffectiveInstallmentStatus,
  getTodayIsoDate,
  isValidCpf,
} from '../shared/validators.js';
import {
  authenticateAdmin,
  createSessionToken,
  generateAdminRecoveryKey,
  getAuthStatus,
  hashPassword,
  requestPasswordResetEmailCode,
  requireAuth,
  resetAdminPassword,
  restoreAdminVaultIfMissing,
  sealAdminVault,
  setupFirstAdminPassword,
  verifyPassword,
} from './auth.js';
import { ensureDbInitialized, getDataPaths, getDb, logAudit } from './db.js';
import {
  buildCookieString,
  isHttpsRequest,
  parseCookieHeader,
  SESSION_COOKIE_NAME,
  SESSION_TTL_SECONDS,
  validateCookieMutationCsrf,
  VAULT_COOKIE_NAME,
  VAULT_TTL_SECONDS,
} from './sessionCookies.js';
import {
  getEffectiveSmtpConfig,
  listRecentEmailLogs,
  notifyStoreEventRealtime,
  sendEmailNow,
  sendStatelessEmailNow,
  testSmtpConnectionAndSend,
  testStatelessSmtpConnection,
  type StatelessSmtpCredentials,
} from './mailer.js';
import {
  buildReportData,
  buildSelectedClientsReportData,
  generateReceiptPdf,
  generateReceiptPdfFromPayload,
  generateReportExcel,
  generateReportPdf,
  type ReceiptPdfInput,
  type ReportDataPayload,
  type ReportType,
} from './reports.js';
import { encryptSecret } from './secrets.js';
import { requireFirebaseAuth } from './firebaseAuth.js';
import {
  dispatchOverdueWhatsappBatch,
  testWhatsappWebhookConnection,
  type WhatsappOverdueItemInput,
  type WhatsappWebhookCredentials,
} from './whatsapp.js';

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

function attachAuthCookies(req: Request, res: Response, token: string): void {
  const secureSameSiteNone = isHttpsRequest(req);
  const cookies = [
    buildCookieString(SESSION_COOKIE_NAME, token, {
      maxAgeSeconds: SESSION_TTL_SECONDS,
      secureSameSiteNone,
    }),
  ];
  const sealedVault = sealAdminVault();
  if (sealedVault) {
    cookies.push(
      buildCookieString(VAULT_COOKIE_NAME, sealedVault, {
        maxAgeSeconds: VAULT_TTL_SECONDS,
        secureSameSiteNone,
      }),
    );
  }
  res.setHeader('Set-Cookie', cookies);
}

function refreshVaultCookie(req: Request, res: Response): void {
  const sealedVault = sealAdminVault();
  if (!sealedVault) return;
  res.setHeader(
    'Set-Cookie',
    buildCookieString(VAULT_COOKIE_NAME, sealedVault, {
      maxAgeSeconds: VAULT_TTL_SECONDS,
      secureSameSiteNone: isHttpsRequest(req),
    }),
  );
}

function clearSessionCookie(req: Request, res: Response): void {
  res.setHeader(
    'Set-Cookie',
    buildCookieString(SESSION_COOKIE_NAME, '', {
      maxAgeSeconds: 0,
      secureSameSiteNone: isHttpsRequest(req),
    }),
  );
}

export function createApiApp(): express.Express {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '4mb' }));

  // ---------------- STATELESS FIREBASE-AUTHENTICATED ROUTES ----------------
  app.post('/api/reports/export', requireFirebaseAuth, async (req, res) => {
    const { format, filenameBase, report } = (req.body ?? {}) as {
      format?: string;
      filenameBase?: string;
      report?: ReportDataPayload;
    };

    if (
      !report ||
      typeof report.title !== 'string' ||
      !Array.isArray(report.columns) ||
      !Array.isArray(report.rows)
    ) {
      res.status(400).json({ error: 'Dados do relatório inválidos para exportação.' });
      return;
    }

    const safeReport: ReportDataPayload = {
      title: report.title.slice(0, 180),
      subtitle: String(report.subtitle ?? '').slice(0, 260),
      columns: report.columns.slice(0, 20).map((c) => String(c ?? '')),
      rows: report.rows.slice(0, 5000).map((r) => (Array.isArray(r) ? r.slice(0, 20) : [])),
      summary: Array.isArray(report.summary)
        ? report.summary.slice(0, 20).map((s) => ({
            label: String(s?.label ?? ''),
            value: String(s?.value ?? ''),
          }))
        : [],
    };
    const safeName = String(filenameBase ?? 'relatorio').replace(/[^a-zA-Z0-9_-]/g, '') || 'relatorio';

    try {
      if (String(format ?? 'pdf').toLowerCase() === 'xlsx') {
        const buf = await generateReportExcel(safeReport);
        res.setHeader(
          'Content-Type',
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        );
        res.setHeader('Content-Disposition', `attachment; filename="${safeName}.xlsx"`);
        res.send(buf);
        return;
      }
      const pdfBuf = await generateReportPdf(safeReport);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${safeName}.pdf"`);
      res.send(pdfBuf);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/reports/receipt.pdf', requireFirebaseAuth, async (req, res) => {
    const { storeName, payment } = (req.body ?? {}) as {
      storeName?: string;
      payment?: ReceiptPdfInput;
    };

    if (!payment || typeof payment.receipt_code !== 'string' || !payment.receipt_code.trim()) {
      res.status(400).json({ error: 'Dados do recibo inválidos.' });
      return;
    }

    const safeCode = payment.receipt_code.replace(/[^a-zA-Z0-9_-]/g, '') || 'recibo';
    try {
      const pdfBuf = await generateReceiptPdfFromPayload(
        typeof storeName === 'string' ? storeName : 'CrediCell Celulares',
        payment,
      );
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="recibo-${safeCode}.pdf"`);
      res.send(pdfBuf);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/security/smtp/seal', requireFirebaseAuth, (req, res) => {
    const { password } = (req.body ?? {}) as { password?: string };
    if (typeof password !== 'string' || !password.trim()) {
      res.status(400).json({ error: 'Informe a senha SMTP para criptografar.' });
      return;
    }
    res.json({ encryptedPassword: encryptSecret(password.trim()) });
  });

  app.post('/api/security/smtp/test-stateless', requireFirebaseAuth, async (req, res) => {
    const { storeName, adminEmail, to, smtp } = (req.body ?? {}) as {
      storeName?: string;
      adminEmail?: string;
      to?: string;
      smtp?: StatelessSmtpCredentials;
    };

    const result = await testStatelessSmtpConnection({
      storeName: typeof storeName === 'string' ? storeName : 'CrediCell Celulares',
      adminEmail: typeof adminEmail === 'string' ? adminEmail : undefined,
      to: typeof to === 'string' ? to : undefined,
      smtp: smtp ?? {},
    });

    res.json(result);
  });

  app.post('/api/email/dispatch', requireFirebaseAuth, async (req, res) => {
    const { storeName, smtp, message } = (req.body ?? {}) as {
      storeName?: string;
      smtp?: StatelessSmtpCredentials;
      message?: {
        to?: string;
        subject?: string;
        text?: string;
        html?: string;
        eventType?: string;
      };
    };

    if (!message || typeof message.to !== 'string' || typeof message.subject !== 'string') {
      res.status(400).json({ error: 'Parâmetros de envio inválidos.' });
      return;
    }

    const log = await sendStatelessEmailNow({
      storeName: typeof storeName === 'string' ? storeName : 'CrediCell Celulares',
      smtp: smtp ?? {},
      to: message.to,
      subject: message.subject,
      text: String(message.text ?? ''),
      html: String(message.html ?? ''),
      eventType: (message.eventType ?? 'info') as Parameters<typeof sendStatelessEmailNow>[0]['eventType'],
    });
    res.json({ ok: log.status === 'enviado', log });
  });

  app.post('/api/security/whatsapp/seal', requireFirebaseAuth, (req, res) => {
    const { token } = (req.body ?? {}) as { token?: string };
    if (typeof token !== 'string' || !token.trim()) {
      res.status(400).json({ error: 'Informe o token do webhook para criptografar.' });
      return;
    }
    res.json({ encryptedToken: encryptSecret(token.trim()) });
  });

  app.post('/api/security/whatsapp/test', requireFirebaseAuth, async (req, res) => {
    const { storeName, testPhone, countryCode, customMessage, credentials } = (req.body ?? {}) as {
      storeName?: string;
      testPhone?: string;
      countryCode?: string;
      customMessage?: string;
      credentials?: WhatsappWebhookCredentials;
    };

    const result = await testWhatsappWebhookConnection({
      storeName: typeof storeName === 'string' ? storeName : 'CrediCell Celulares',
      testPhone: typeof testPhone === 'string' ? testPhone : '',
      countryCode: typeof countryCode === 'string' ? countryCode : '55',
      customMessage: typeof customMessage === 'string' ? customMessage : undefined,
      credentials: credentials ?? {},
    });

    res.json(result);
  });

  app.post('/api/whatsapp/dispatch-overdue', requireFirebaseAuth, async (req, res) => {
    const { storeName, countryCode, credentials, items } = (req.body ?? {}) as {
      storeName?: string;
      countryCode?: string;
      credentials?: WhatsappWebhookCredentials;
      items?: WhatsappOverdueItemInput[];
    };

    if (!Array.isArray(items)) {
      res.status(400).json({ error: 'Lista de parcelas vencidas inválida para disparo.' });
      return;
    }

    try {
      const result = await dispatchOverdueWhatsappBatch({
        storeName: typeof storeName === 'string' ? storeName : 'CrediCell Celulares',
        countryCode: typeof countryCode === 'string' ? countryCode : '55',
        credentials: credentials ?? {},
        items,
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.use('/api', async (req, _res, next) => {
    try {
      await ensureDbInitialized();
      const cookies = parseCookieHeader(req.headers.cookie);
      restoreAdminVaultIfMissing(cookies[VAULT_COOKIE_NAME]);
      next();
    } catch (err) {
      next(err);
    }
  });

  // ---------------- AUTH ROUTES ----------------
  app.get('/api/auth/status', (req, res) => {
    const status = getAuthStatus(req);
    const cookies = parseCookieHeader(req.headers.cookie);
    if (!status.authenticated && cookies[SESSION_COOKIE_NAME]) {
      clearSessionCookie(req, res);
    }
    res.json(status);
  });

  app.post('/api/auth/setup', (req, res) => {
    try {
      const { password, storeName, adminEmail } = req.body as {
        password?: string;
        storeName?: string;
        adminEmail?: string;
      };
      if (!adminEmail || typeof adminEmail !== 'string' || !isValidEmail(adminEmail)) {
        res.status(400).json({ error: 'Informe um endereço de e-mail válido para cadastrar a loja.' });
        return;
      }
      if (!password || typeof password !== 'string' || password.trim().length < 4) {
        res.status(400).json({ error: 'A senha administrativa deve ter pelo menos 4 caracteres.' });
        return;
      }
      const token = setupFirstAdminPassword(password.trim(), storeName, adminEmail);
      attachAuthCookies(req, res, token);
      res.json({ token, ...getAuthStatus(), authenticated: true });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/auth/login', (req, res) => {
    const { password, email } = req.body as { password?: string; email?: string };
    const status = getAuthStatus();
    if (status.emailConfigured && (!email || typeof email !== 'string' || !email.trim())) {
      res.status(400).json({ error: 'Informe o e-mail cadastrado da loja.' });
      return;
    }
    if (!password || typeof password !== 'string') {
      res.status(400).json({ error: 'Informe a senha de administrador.' });
      return;
    }
    const token = authenticateAdmin(password.trim(), typeof email === 'string' ? email : undefined);
    if (!token) {
      res.status(401).json({
        error: status.emailConfigured
          ? 'E-mail ou senha incorretos. Verifique os dados e tente novamente.'
          : 'Senha incorreta. Tente novamente.',
      });
      return;
    }
    attachAuthCookies(req, res, token);
    res.json({ token, ...getAuthStatus(), authenticated: true });
  });

  app.post('/api/auth/logout', (req, res) => {
    if (!validateCookieMutationCsrf(req)) {
      res.status(403).json({ error: 'Solicitação bloqueada por verificação de origem (CSRF).' });
      return;
    }
    clearSessionCookie(req, res);
    res.json({ ok: true });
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
    notifyStoreEventRealtime({
      eventType: 'security',
      title: 'Senha Administrativa Alterada',
      summary: 'A senha administrativa da loja foi atualizada pelo painel de configurações.',
      rows: [{ label: 'Loja', value: nextStoreName }],
    });
    const nextToken = createSessionToken('admin');
    attachAuthCookies(req, res, nextToken);
    res.json({ ok: true, storeName: nextStoreName, token: nextToken });
  });

  app.post('/api/auth/request-email-code', async (req, res) => {
    const { email } = req.body as { email?: string };
    if (!email || typeof email !== 'string') {
      res.status(400).json({ error: 'Informe o e-mail cadastrado da loja.' });
      return;
    }
    const result = await requestPasswordResetEmailCode(email);
    if (result.error !== undefined) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({ ok: true, message: result.message });
  });

  app.post('/api/auth/reset-password', (req, res) => {
    const { currentPassword, recoveryKey, email, emailCode, newPassword } = req.body as {
      currentPassword?: string;
      recoveryKey?: string;
      email?: string;
      emailCode?: string;
      newPassword?: string;
    };

    if (!newPassword || typeof newPassword !== 'string') {
      res.status(400).json({ error: 'Informe a nova senha administrativa.' });
      return;
    }

    const result = resetAdminPassword({
      currentPassword: typeof currentPassword === 'string' ? currentPassword : undefined,
      recoveryKey: typeof recoveryKey === 'string' ? recoveryKey : undefined,
      email: typeof email === 'string' ? email : undefined,
      emailCode: typeof emailCode === 'string' ? emailCode : undefined,
      newPassword,
    });

    if (result.error !== undefined) {
      res.status(result.status).json({ error: result.error });
      return;
    }

    attachAuthCookies(req, res, result.token);
    res.json({ token: result.token, ...getAuthStatus(), authenticated: true });
  });

  app.post('/api/auth/recovery-key', requireAuth, (req, res) => {
    try {
      const recoveryKey = generateAdminRecoveryKey();
      refreshVaultCookie(req, res);
      res.json({ recoveryKey, ...getAuthStatus(req) });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/account/email-settings', requireAuth, (_req, res) => {
    const db = getDb();
    const status = getAuthStatus();
    const row = db
      .prepare(
        `SELECT store_name, admin_email, email_realtime_enabled, email_prefs_json,
                smtp_host, smtp_port, smtp_secure, smtp_user, smtp_pass_enc, smtp_from
         FROM admin_config WHERE id = 1`,
      )
      .get() as
      | {
          store_name: string;
          admin_email: string | null;
          email_realtime_enabled: number | null;
          email_prefs_json: string | null;
          smtp_host: string | null;
          smtp_port: number | null;
          smtp_secure: number | null;
          smtp_user: string | null;
          smtp_pass_enc: string | null;
          smtp_from: string | null;
        }
      | undefined;

    const smtp = getEffectiveSmtpConfig();
    res.json({
      storeName: row?.store_name ?? status.storeName,
      adminEmail: row?.admin_email ?? '',
      envManaged: status.envManaged,
      hasRecoveryKey: status.hasRecoveryKey,
      emailRealtimeEnabled: row ? row.email_realtime_enabled !== 0 : true,
      prefs: parseEmailPrefs(row?.email_prefs_json),
      smtp: {
        host: smtp.envManaged ? smtp.host : row?.smtp_host ?? '',
        port: smtp.envManaged ? smtp.port : Number(row?.smtp_port ?? 465),
        secure: smtp.envManaged ? smtp.secure : row?.smtp_secure !== 0,
        user: smtp.envManaged ? smtp.user : row?.smtp_user ?? '',
        from: smtp.envManaged ? smtp.from : row?.smtp_from ?? '',
        hasPassword: smtp.envManaged ? true : Boolean(row?.smtp_pass_enc),
        envManaged: smtp.envManaged,
        configured: smtp.configured,
      },
      recentEmails: listRecentEmailLogs(25),
    });
  });

  app.put('/api/account/email-settings', requireAuth, (req, res) => {
    const db = getDb();
    const status = getAuthStatus();
    const existing = db
      .prepare('SELECT id, store_name, admin_email, smtp_pass_enc FROM admin_config WHERE id = 1')
      .get() as
      | { id: number; store_name: string; admin_email: string | null; smtp_pass_enc: string | null }
      | undefined;

    if (!existing && !status.envManaged) {
      res.status(400).json({ error: 'Configure o cadastro da loja antes de alterar estas opções.' });
      return;
    }

    const {
      storeName,
      adminEmail,
      emailRealtimeEnabled,
      prefs,
      smtp,
    } = req.body as {
      storeName?: string;
      adminEmail?: string;
      emailRealtimeEnabled?: boolean;
      prefs?: Partial<EmailRealtimePreferences>;
      smtp?: {
        host?: string;
        port?: number;
        secure?: boolean;
        user?: string;
        password?: string;
        clearPassword?: boolean;
        from?: string;
      };
    };

    const cleanStoreName = storeName?.trim() || existing?.store_name || status.storeName;
    const cleanEmail = adminEmail ? normalizeEmail(adminEmail) : '';
    if (!isValidEmail(cleanEmail)) {
      res.status(400).json({ error: 'Informe um endereço de e-mail válido para a loja.' });
      return;
    }

    const normalizedPrefs = parseEmailPrefs(JSON.stringify(prefs ?? {}));
    const now = new Date().toISOString();
    const emailChanged = normalizeEmail(existing?.admin_email ?? '') !== cleanEmail;

    const smtpHost = smtp?.host?.trim() || null;
    const smtpPortRaw = Number(smtp?.port ?? 465);
    const smtpPort = Number.isInteger(smtpPortRaw) && smtpPortRaw > 0 && smtpPortRaw <= 65535 ? smtpPortRaw : 465;
    const smtpSecure = smtp?.secure === false ? 0 : 1;
    const smtpUser = smtp?.user?.trim() || null;
    const smtpFrom = smtp?.from?.trim() || null;

    let nextPassEnc = existing?.smtp_pass_enc ?? null;
    if (smtp?.clearPassword) {
      nextPassEnc = null;
    } else if (typeof smtp?.password === 'string' && smtp.password.trim().length > 0) {
      nextPassEnc = encryptSecret(smtp.password.trim());
    }

    if (existing) {
      db.prepare(
        `UPDATE admin_config
         SET store_name = ?, admin_email = ?, email_realtime_enabled = ?, email_prefs_json = ?,
             smtp_host = ?, smtp_port = ?, smtp_secure = ?, smtp_user = ?, smtp_pass_enc = ?, smtp_from = ?,
             updated_at = ?
         WHERE id = 1`,
      ).run(
        cleanStoreName,
        cleanEmail,
        emailRealtimeEnabled === false ? 0 : 1,
        JSON.stringify(normalizedPrefs),
        smtpHost,
        smtpPort,
        smtpSecure,
        smtpUser,
        nextPassEnc,
        smtpFrom,
        now,
      );
    } else {
      db.prepare(
        `INSERT INTO admin_config (
          id, password_hash, admin_email, email_realtime_enabled, email_prefs_json,
          smtp_host, smtp_port, smtp_secure, smtp_user, smtp_pass_enc, smtp_from,
          store_name, updated_at
        ) VALUES (1, '', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        cleanEmail,
        emailRealtimeEnabled === false ? 0 : 1,
        JSON.stringify(normalizedPrefs),
        smtpHost,
        smtpPort,
        smtpSecure,
        smtpUser,
        nextPassEnc,
        smtpFrom,
        cleanStoreName,
        now,
      );
    }

    logAudit(
      db,
      'ATUALIZACAO_CONTA_EMAIL',
      'seguranca',
      1,
      `Conta da loja e notificações por e-mail atualizadas (${cleanEmail}).`,
    );

    if (emailChanged) {
      notifyStoreEventRealtime({
        eventType: 'security',
        title: 'E-mail Principal Atualizado',
        summary: `Este e-mail foi definido como endereço principal da loja ${cleanStoreName} para login e notificações em tempo real.`,
        rows: [
          { label: 'Loja', value: cleanStoreName },
          { label: 'Novo E-mail', value: cleanEmail },
        ],
      });
    }

    const updatedSmtp = getEffectiveSmtpConfig();
    if (emailChanged) {
      const nextToken = createSessionToken('admin');
      attachAuthCookies(req, res, nextToken);
      res.json({
        ok: true,
        token: nextToken,
        storeName: cleanStoreName,
        adminEmail: cleanEmail,
        emailConfigured: !status.envManaged && isValidEmail(cleanEmail),
        smtpConfigured: updatedSmtp.configured,
      });
      return;
    }
    refreshVaultCookie(req, res);
    res.json({
      ok: true,
      storeName: cleanStoreName,
      adminEmail: cleanEmail,
      emailConfigured: !status.envManaged && isValidEmail(cleanEmail),
      smtpConfigured: updatedSmtp.configured,
    });
  });

  app.post('/api/account/test-email', requireAuth, async (_req, res) => {
    const db = getDb();
    const row = db
      .prepare('SELECT store_name, admin_email FROM admin_config WHERE id = 1')
      .get() as { store_name: string; admin_email: string | null } | undefined;

    if (!row?.admin_email || !isValidEmail(row.admin_email)) {
      res.status(400).json({ error: 'Cadastre um e-mail válido na conta da loja antes de testar o envio.' });
      return;
    }

    const content = buildEventEmailContent({
      storeName: row.store_name,
      eventType: 'test',
      title: 'Teste de Envio em Tempo Real',
      summary: 'Confirmação de que o painel único da loja está conectado ao sistema de notificações por e-mail.',
      rows: [
        { label: 'Loja', value: row.store_name },
        { label: 'Destinatário', value: row.admin_email },
        { label: 'Horário', value: new Date().toLocaleString('pt-BR') },
      ],
    });

    const log = await sendEmailNow({
      to: row.admin_email,
      subject: content.subject,
      text: content.text,
      html: content.html,
      eventType: 'test',
    });

    logAudit(
      db,
      'TESTE_EMAIL',
      'seguranca',
      1,
      `Teste de envio em tempo real para ${row.admin_email} (${log.status}).`,
    );

    res.json({ ok: log.status === 'enviado', log });
  });

  app.get('/api/security/smtp', requireAuth, (_req, res) => {
    const db = getDb();
    const row = db
      .prepare(
        `SELECT admin_email, smtp_host, smtp_port, smtp_secure, smtp_user, smtp_pass_enc, smtp_from
         FROM admin_config WHERE id = 1`,
      )
      .get() as
      | {
          admin_email: string | null;
          smtp_host: string | null;
          smtp_port: number | null;
          smtp_secure: number | null;
          smtp_user: string | null;
          smtp_pass_enc: string | null;
          smtp_from: string | null;
        }
      | undefined;

    const smtp = getEffectiveSmtpConfig();
    res.json({
      host: smtp.envManaged ? smtp.host : row?.smtp_host ?? '',
      port: smtp.envManaged ? smtp.port : Number(row?.smtp_port ?? 465),
      secure: smtp.envManaged ? smtp.secure : row?.smtp_secure !== 0,
      user: smtp.envManaged ? smtp.user : row?.smtp_user ?? '',
      from: smtp.envManaged ? smtp.from : row?.smtp_from ?? '',
      hasPassword: smtp.envManaged ? true : Boolean(row?.smtp_pass_enc),
      envManaged: smtp.envManaged,
      configured: smtp.configured,
      adminEmail: row?.admin_email ?? '',
    });
  });

  app.put('/api/security/smtp', requireAuth, (req, res) => {
    const db = getDb();
    const status = getAuthStatus();
    const effective = getEffectiveSmtpConfig();

    if (effective.envManaged) {
      res.status(400).json({
        error: 'As credenciais SMTP são gerenciadas pelas variáveis de ambiente do servidor.',
      });
      return;
    }

    const existing = db
      .prepare('SELECT id, smtp_pass_enc FROM admin_config WHERE id = 1')
      .get() as { id: number; smtp_pass_enc: string | null } | undefined;

    if (!existing && !status.envManaged) {
      res.status(400).json({ error: 'Configure o cadastro da loja antes de salvar o SMTP.' });
      return;
    }

    const { host, port, secure, user, password, clearPassword, from } = req.body as {
      host?: string;
      port?: number | string;
      secure?: boolean;
      user?: string;
      password?: string;
      clearPassword?: boolean;
      from?: string;
    };

    const cleanHost = typeof host === 'string' ? host.trim() : '';
    const parsedPort = Number(port ?? 465);
    if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
      res.status(400).json({ error: 'Informe uma porta SMTP válida (entre 1 e 65535).' });
      return;
    }
    const cleanUser = typeof user === 'string' ? user.trim() : '';
    const cleanFrom = typeof from === 'string' ? from.trim() : '';
    const nextSecure = secure === false ? 0 : 1;

    if ((cleanHost || cleanUser) && (!cleanHost || !cleanUser)) {
      res.status(400).json({ error: 'Informe o host SMTP e o usuário de autenticação.' });
      return;
    }

    let nextPassEnc = existing?.smtp_pass_enc ?? null;
    if (clearPassword) {
      nextPassEnc = null;
    } else if (typeof password === 'string' && password.trim().length > 0) {
      nextPassEnc = encryptSecret(password.trim());
    }

    const now = new Date().toISOString();
    if (existing) {
      db.prepare(
        `UPDATE admin_config
         SET smtp_host = ?, smtp_port = ?, smtp_secure = ?, smtp_user = ?, smtp_pass_enc = ?, smtp_from = ?, updated_at = ?
         WHERE id = 1`,
      ).run(
        cleanHost || null,
        parsedPort,
        nextSecure,
        cleanUser || null,
        nextPassEnc,
        cleanFrom || null,
        now,
      );
    } else {
      db.prepare(
        `INSERT INTO admin_config (
          id, password_hash, smtp_host, smtp_port, smtp_secure, smtp_user, smtp_pass_enc, smtp_from, store_name, updated_at
        ) VALUES (1, '', ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        cleanHost || null,
        parsedPort,
        nextSecure,
        cleanUser || null,
        nextPassEnc,
        cleanFrom || null,
        status.storeName,
        now,
      );
    }

    logAudit(
      db,
      'ATUALIZACAO_SMTP',
      'seguranca',
      1,
      cleanHost
        ? `Credenciais SMTP atualizadas (${cleanHost}:${parsedPort}).`
        : 'Credenciais SMTP limpas no painel.',
    );

    const updatedSmtp = getEffectiveSmtpConfig();
    refreshVaultCookie(req, res);
    res.json({
      ok: true,
      host: cleanHost,
      port: parsedPort,
      secure: nextSecure === 1,
      user: cleanUser,
      from: cleanFrom,
      hasPassword: Boolean(nextPassEnc),
      envManaged: false,
      configured: updatedSmtp.configured,
    });
  });

  app.post('/api/security/smtp/test', requireAuth, async (req, res) => {
    const db = getDb();
    const { host, port, secure, user, password, from, to } = (req.body ?? {}) as {
      host?: string;
      port?: number | string;
      secure?: boolean;
      user?: string;
      password?: string;
      from?: string;
      to?: string;
    };

    const result = await testSmtpConnectionAndSend({
      host: typeof host === 'string' ? host : undefined,
      port: port !== undefined ? Number(port) : undefined,
      secure: typeof secure === 'boolean' ? secure : undefined,
      user: typeof user === 'string' ? user : undefined,
      password: typeof password === 'string' ? password : undefined,
      from: typeof from === 'string' ? from : undefined,
      to: typeof to === 'string' ? to : undefined,
    });

    logAudit(
      db,
      'TESTE_SMTP',
      'seguranca',
      1,
      `Teste de conexão SMTP (${result.log.status}) para ${result.log.recipient || 'sem destino'}.`,
    );

    if (!result.ok && result.log.id === 0) {
      res.status(400).json({ ok: false, error: result.message, log: result.log });
      return;
    }

    res.json(result);
  });

  app.get('/api/security/collection-templates', requireAuth, (_req, res) => {
    const db = getDb();
    const status = getAuthStatus();
    const row = db
      .prepare('SELECT store_name, collection_templates_json FROM admin_config WHERE id = 1')
      .get() as { store_name: string; collection_templates_json: string | null } | undefined;

    const storeName = row?.store_name?.trim() || status.storeName;
    const templates = parseCollectionTemplates(row?.collection_templates_json, storeName);
    res.json({ storeName, templates });
  });

  app.put('/api/security/collection-templates', requireAuth, (req, res) => {
    const db = getDb();
    const status = getAuthStatus();
    const existing = db
      .prepare('SELECT id, store_name FROM admin_config WHERE id = 1')
      .get() as { id: number; store_name: string } | undefined;

    if (!existing && !status.envManaged) {
      res.status(400).json({ error: 'Configure o cadastro da loja antes de salvar os templates.' });
      return;
    }

    const storeName = existing?.store_name?.trim() || status.storeName;
    let validated;
    try {
      validated = validateCollectionTemplatesPayload(req.body, storeName);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
      return;
    }

    const serialized = JSON.stringify(validated);
    const now = new Date().toISOString();

    if (existing) {
      db.prepare('UPDATE admin_config SET collection_templates_json = ?, updated_at = ? WHERE id = 1').run(
        serialized,
        now,
      );
    } else {
      db.prepare(
        `INSERT INTO admin_config (id, password_hash, collection_templates_json, store_name, updated_at)
         VALUES (1, '', ?, ?, ?)`,
      ).run(serialized, storeName, now);
    }

    logAudit(
      db,
      'ATUALIZACAO_TEMPLATES_COBRANCA',
      'seguranca',
      1,
      `Templates de cobrança WhatsApp (${validated.whatsappEnabled ? 'ativo' : 'inativo'}) e SMS (${validated.smsEnabled ? 'ativo' : 'inativo'}) atualizados.`,
    );

    refreshVaultCookie(req, res);
    res.json({ ok: true, storeName, templates: validated });
  });

  app.post('/api/security/collection-templates/reset', requireAuth, (req, res) => {
    const db = getDb();
    const status = getAuthStatus();
    const existing = db
      .prepare('SELECT id, store_name FROM admin_config WHERE id = 1')
      .get() as { id: number; store_name: string } | undefined;

    if (!existing && !status.envManaged) {
      res.status(400).json({ error: 'Configure o cadastro da loja antes de restaurar os templates.' });
      return;
    }

    const storeName = existing?.store_name?.trim() || status.storeName;
    const defaults = createDefaultCollectionTemplates(storeName);
    const now = new Date().toISOString();

    if (existing) {
      db.prepare('UPDATE admin_config SET collection_templates_json = ?, updated_at = ? WHERE id = 1').run(
        JSON.stringify(defaults),
        now,
      );
    } else {
      db.prepare(
        `INSERT INTO admin_config (id, password_hash, collection_templates_json, store_name, updated_at)
         VALUES (1, '', ?, ?, ?)`,
      ).run(JSON.stringify(defaults), storeName, now);
    }

    logAudit(
      db,
      'RESTAURACAO_TEMPLATES_COBRANCA',
      'seguranca',
      1,
      'Templates de cobrança WhatsApp e SMS restaurados para os textos padrão.',
    );

    refreshVaultCookie(req, res);
    res.json({ ok: true, storeName, templates: defaults });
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
    if (qty <= 1) {
      notifyStoreEventRealtime({
        eventType: 'stock_alert',
        title: qty === 0 ? 'Aparelho Sem Estoque' : 'Aparelho com Estoque Baixo',
        summary: `${cleanBrand} ${cleanName} (${cleanStorage}) foi cadastrado com apenas ${qty} unidade(s).`,
        rows: [
          { label: 'Aparelho', value: `${cleanBrand} ${cleanName} (${cleanStorage})` },
          { label: 'Preço à Vista', value: `R$ ${round2(price).toFixed(2)}` },
          { label: 'Estoque Atual', value: `${qty} un.` },
        ],
      });
    }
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
    if (qty <= 1) {
      notifyStoreEventRealtime({
        eventType: 'stock_alert',
        title: qty === 0 ? 'Aparelho Esgotado no Estoque' : 'Alerta de Estoque de Aparelho',
        summary: `${cleanBrand} ${cleanName} (${cleanStorage}) está com ${qty} unidade(s) em estoque.`,
        rows: [
          { label: 'Aparelho', value: `${cleanBrand} ${cleanName} (${cleanStorage})` },
          { label: 'Estoque Atual', value: `${qty} un.` },
        ],
      });
    }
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

  // ---------------- PRODUCTS CATALOG ROUTES ----------------
  app.get('/api/products', requireAuth, (req, res) => {
    const db = getDb();
    const search = String(req.query.search ?? '').trim().toLowerCase();
    const category = String(req.query.category ?? '').trim();

    const rows = db.prepare('SELECT * FROM products ORDER BY name ASC').all() as Array<{
      id: number;
      name: string;
      category: string;
      brand: string;
      sku: string | null;
      cash_price: number;
      cost_price: number;
      stock_qty: number;
      min_stock: number;
      photo_url: string | null;
      description: string | null;
      created_at: string;
      updated_at: string;
    }>;

    const filtered = rows.filter((p) => {
      if (category && category !== 'todas' && p.category !== category) return false;
      if (!search) return true;
      return (
        p.name.toLowerCase().includes(search) ||
        p.brand.toLowerCase().includes(search) ||
        p.category.toLowerCase().includes(search) ||
        (p.sku ?? '').toLowerCase().includes(search) ||
        (p.description ?? '').toLowerCase().includes(search)
      );
    });
    res.json(filtered);
  });

  app.post('/api/products', requireAuth, (req, res) => {
    const db = getDb();
    const {
      name,
      category,
      brand,
      sku,
      cash_price,
      cost_price,
      stock_qty,
      min_stock,
      photo_url,
      description,
    } = req.body as Record<string, unknown>;

    const cleanName = String(name ?? '').trim();
    const cleanCategory = String(category ?? '').trim();
    const cleanBrand = String(brand ?? '').trim();
    const cleanSku = String(sku ?? '').trim() || null;
    const cleanDescription = String(description ?? '').trim() || null;
    const price = Number(cash_price);
    const qty = Math.trunc(Number(stock_qty));
    const parsedMinStock = min_stock !== undefined && min_stock !== null && min_stock !== '' ? Math.trunc(Number(min_stock)) : 3;

    if (!cleanName || !cleanCategory || !cleanBrand) {
      res.status(400).json({ error: 'Preencha nome do produto, categoria e marca.' });
      return;
    }
    if (!Number.isFinite(price) || price <= 0) {
      res.status(400).json({ error: 'Informe um preço de venda válido maior que zero.' });
      return;
    }
    if (!Number.isInteger(qty) || qty < 0) {
      res.status(400).json({ error: 'A quantidade em estoque deve ser zero ou maior.' });
      return;
    }
    if (!Number.isInteger(parsedMinStock) || parsedMinStock < 0) {
      res.status(400).json({ error: 'O estoque mínimo deve ser zero ou maior.' });
      return;
    }

    const parsedCost = Number(cost_price);
    const finalCost = Number.isFinite(parsedCost) && parsedCost >= 0 && cost_price !== '' && cost_price !== undefined
      ? round2(parsedCost)
      : round2(price * 0.6);
    const safePhoto = isSafeImageSrc(photo_url) ? photo_url.trim() : null;

    const dupName = db
      .prepare('SELECT id FROM products WHERE LOWER(name) = LOWER(?) AND LOWER(brand) = LOWER(?)')
      .get(cleanName, cleanBrand);
    if (dupName) {
      res.status(409).json({ error: 'Já existe um produto cadastrado com este nome e marca.' });
      return;
    }
    if (cleanSku) {
      const dupSku = db.prepare('SELECT id FROM products WHERE LOWER(sku) = LOWER(?)').get(cleanSku);
      if (dupSku) {
        res.status(409).json({ error: `O código SKU "${cleanSku}" já está vinculado a outro produto.` });
        return;
      }
    }

    const now = new Date().toISOString();
    const info = db
      .prepare(
        `INSERT INTO products (name, category, brand, sku, cash_price, cost_price, stock_qty, min_stock, photo_url, description, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        cleanName,
        cleanCategory,
        cleanBrand,
        cleanSku,
        round2(price),
        finalCost,
        qty,
        parsedMinStock,
        safePhoto,
        cleanDescription,
        now,
        now,
      );

    logAudit(
      db,
      'CADASTRO_PRODUTO',
      'produto',
      info.lastInsertRowid as number,
      `${cleanBrand} ${cleanName} (${cleanCategory}) cadastrado com ${qty} un.`,
    );
    if (qty <= parsedMinStock) {
      notifyStoreEventRealtime({
        eventType: 'stock_alert',
        title: qty === 0 ? 'Produto Cadastrado Sem Estoque' : 'Produto Abaixo do Estoque Mínimo',
        summary: `${cleanBrand} ${cleanName} (${cleanCategory}) foi registrado com ${qty} un. (mínimo: ${parsedMinStock} un.).`,
        rows: [
          { label: 'Produto', value: `${cleanBrand} ${cleanName}` },
          { label: 'Categoria', value: cleanCategory },
          { label: 'Estoque Atual', value: `${qty} un.` },
        ],
      });
    }
    res.status(201).json(db.prepare('SELECT * FROM products WHERE id = ?').get(info.lastInsertRowid));
  });

  app.put('/api/products/:id', requireAuth, (req, res) => {
    const db = getDb();
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
    if (!existing) {
      res.status(404).json({ error: 'Produto não encontrado.' });
      return;
    }

    const {
      name,
      category,
      brand,
      sku,
      cash_price,
      cost_price,
      stock_qty,
      min_stock,
      photo_url,
      description,
    } = req.body as Record<string, unknown>;

    const cleanName = String(name ?? '').trim();
    const cleanCategory = String(category ?? '').trim();
    const cleanBrand = String(brand ?? '').trim();
    const cleanSku = String(sku ?? '').trim() || null;
    const cleanDescription = String(description ?? '').trim() || null;
    const price = Number(cash_price);
    const qty = Math.trunc(Number(stock_qty));
    const parsedMinStock = min_stock !== undefined && min_stock !== null && min_stock !== '' ? Math.trunc(Number(min_stock)) : 3;

    if (!cleanName || !cleanCategory || !cleanBrand) {
      res.status(400).json({ error: 'Preencha nome do produto, categoria e marca.' });
      return;
    }
    if (!Number.isFinite(price) || price <= 0) {
      res.status(400).json({ error: 'Informe um preço de venda válido maior que zero.' });
      return;
    }
    if (!Number.isInteger(qty) || qty < 0) {
      res.status(400).json({ error: 'Quantidade em estoque inválida.' });
      return;
    }
    if (!Number.isInteger(parsedMinStock) || parsedMinStock < 0) {
      res.status(400).json({ error: 'Estoque mínimo inválido.' });
      return;
    }

    const parsedCost = Number(cost_price);
    const finalCost = Number.isFinite(parsedCost) && parsedCost >= 0 && cost_price !== '' && cost_price !== undefined
      ? round2(parsedCost)
      : round2(price * 0.6);
    const safePhoto = isSafeImageSrc(photo_url) ? photo_url.trim() : null;

    const dupName = db
      .prepare('SELECT id FROM products WHERE LOWER(name) = LOWER(?) AND LOWER(brand) = LOWER(?) AND id != ?')
      .get(cleanName, cleanBrand, id);
    if (dupName) {
      res.status(409).json({ error: 'Outro produto já utiliza este nome e marca.' });
      return;
    }
    if (cleanSku) {
      const dupSku = db.prepare('SELECT id FROM products WHERE LOWER(sku) = LOWER(?) AND id != ?').get(cleanSku, id);
      if (dupSku) {
        res.status(409).json({ error: `O código SKU "${cleanSku}" já pertence a outro produto.` });
        return;
      }
    }

    const now = new Date().toISOString();
    db.prepare(
      `UPDATE products
       SET name = ?, category = ?, brand = ?, sku = ?, cash_price = ?, cost_price = ?, stock_qty = ?, min_stock = ?, photo_url = ?, description = ?, updated_at = ?
       WHERE id = ?`,
    ).run(
      cleanName,
      cleanCategory,
      cleanBrand,
      cleanSku,
      round2(price),
      finalCost,
      qty,
      parsedMinStock,
      safePhoto,
      cleanDescription,
      now,
      id,
    );

    logAudit(db, 'EDICAO_PRODUTO', 'produto', id, `${cleanBrand} ${cleanName} atualizado (Estoque: ${qty}).`);
    if (qty <= parsedMinStock) {
      notifyStoreEventRealtime({
        eventType: 'stock_alert',
        title: qty === 0 ? 'Produto Esgotado' : 'Produto com Estoque Baixo',
        summary: `${cleanBrand} ${cleanName} (${cleanCategory}) atingiu ${qty} un. (mínimo: ${parsedMinStock} un.).`,
        rows: [
          { label: 'Produto', value: `${cleanBrand} ${cleanName}` },
          { label: 'Estoque Atual', value: `${qty} un.` },
        ],
      });
    }
    res.json(db.prepare('SELECT * FROM products WHERE id = ?').get(id));
  });

  app.patch('/api/products/:id/stock', requireAuth, (req, res) => {
    const db = getDb();
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM products WHERE id = ?').get(id) as
      | { id: number; name: string; brand: string; stock_qty: number }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Produto não encontrado.' });
      return;
    }

    const { delta, stock_qty } = req.body as { delta?: unknown; stock_qty?: unknown };
    let nextQty: number;
    if (delta !== undefined && delta !== null) {
      const parsedDelta = Math.trunc(Number(delta));
      if (!Number.isInteger(parsedDelta) || parsedDelta === 0) {
        res.status(400).json({ error: 'Informe uma variação de estoque válida.' });
        return;
      }
      nextQty = existing.stock_qty + parsedDelta;
    } else {
      nextQty = Math.trunc(Number(stock_qty));
    }

    if (!Number.isInteger(nextQty) || nextQty < 0) {
      res.status(400).json({ error: 'O estoque não pode ficar negativo.' });
      return;
    }

    const now = new Date().toISOString();
    db.prepare('UPDATE products SET stock_qty = ?, updated_at = ? WHERE id = ?').run(nextQty, now, id);
    logAudit(
      db,
      'AJUSTE_ESTOQUE_PRODUTO',
      'produto',
      id,
      `Estoque de ${existing.brand} ${existing.name} alterado de ${existing.stock_qty} para ${nextQty} un.`,
    );
    const updatedProduct = db.prepare('SELECT * FROM products WHERE id = ?').get(id) as {
      brand: string;
      name: string;
      stock_qty: number;
      min_stock: number;
    };
    if (updatedProduct.stock_qty <= updatedProduct.min_stock) {
      notifyStoreEventRealtime({
        eventType: 'stock_alert',
        title: updatedProduct.stock_qty === 0 ? 'Produto Esgotado após Ajuste' : 'Alerta de Reposição de Produto',
        summary: `${updatedProduct.brand} ${updatedProduct.name} passou para ${updatedProduct.stock_qty} un. (mínimo: ${updatedProduct.min_stock} un.).`,
        rows: [
          { label: 'Produto', value: `${updatedProduct.brand} ${updatedProduct.name}` },
          { label: 'Estoque Atual', value: `${updatedProduct.stock_qty} un.` },
        ],
      });
    }
    res.json(updatedProduct);
  });

  app.delete('/api/products/:id', requireAuth, (req, res) => {
    const db = getDb();
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT id, name, brand FROM products WHERE id = ?').get(id) as
      | { id: number; name: string; brand: string }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Produto não encontrado.' });
      return;
    }

    db.prepare('DELETE FROM products WHERE id = ?').run(id);
    logAudit(db, 'EXCLUSAO_PRODUTO', 'produto', id, `Produto ${existing.brand} ${existing.name} excluído.`);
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
    notifyStoreEventRealtime({
      eventType: 'client',
      title: 'Novo Cliente Cadastrado',
      summary: `${cleanName} foi cadastrado(a) no sistema de crediário da loja.`,
      rows: [
        { label: 'Cliente', value: cleanName },
        { label: 'CPF', value: formatCpf(digitsCpf) },
        { label: 'Telefone', value: formattedPhone },
        { label: 'E-mail do Cliente', value: String(email ?? '').trim() || 'Não informado' },
      ],
    });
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
    notifyStoreEventRealtime({
      eventType: 'client',
      title: 'Cadastro de Cliente Atualizado',
      summary: `Os dados de ${cleanName} (${formatCpf(digitsCpf)}) foram atualizados.`,
      rows: [
        { label: 'Cliente', value: cleanName },
        { label: 'Telefone', value: formattedPhone },
      ],
    });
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

      const clientEmailRow = db
        .prepare('SELECT email FROM clients WHERE id = ?')
        .get(Number(client_id)) as { email: string | null } | undefined;

      notifyStoreEventRealtime({
        eventType: 'sale',
        title: `Nova Venda · ${contractCode}`,
        summary: `Venda realizada para ${client.full_name} (${snapshotName}).`,
        rows: [
          { label: 'Contrato', value: contractCode },
          { label: 'Cliente', value: client.full_name },
          { label: 'Aparelho', value: snapshotName },
          { label: 'Entrada', value: `R$ ${calc.downPayment.toFixed(2)}` },
          { label: 'Parcelamento', value: `${calc.installmentsCount}x de R$ ${calc.installmentValue.toFixed(2)}` },
          { label: 'Total do Contrato', value: `R$ ${calc.totalClientPays.toFixed(2)}` },
        ],
        clientEmail: clientEmailRow?.email ?? null,
        clientTitle: `Resumo da Compra · ${contractCode}`,
        clientSummary: `Olá, ${client.full_name}! Seu contrato ${contractCode} referente a ${snapshotName} foi registrado.`,
      });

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

      const clientEmailRow = db
        .prepare(
          `SELECT c.email
           FROM contracts ct
           JOIN clients c ON c.id = ct.client_id
           WHERE ct.id = ?`,
        )
        .get(inst.contract_id) as { email: string | null } | undefined;

      notifyStoreEventRealtime({
        eventType: 'payment',
        title: `Recebimento · ${receiptCode}`,
        summary: `Pagamento registrado na parcela #${inst.installment_number} do contrato ${inst.contract_code} (${inst.client_name}).`,
        rows: [
          { label: 'Recibo', value: receiptCode },
          { label: 'Contrato', value: inst.contract_code },
          { label: 'Cliente', value: inst.client_name },
          { label: 'Parcela', value: `#${inst.installment_number} (${nextStatus === 'paga' ? 'Quitada' : 'Parcial'})` },
          { label: 'Valor Recebido', value: `R$ ${payValue.toFixed(2)}` },
          { label: 'Forma de Pagamento', value: cleanMethod },
        ],
        clientEmail: clientEmailRow?.email ?? null,
        clientTitle: `Comprovante de Pagamento · ${receiptCode}`,
        clientSummary: `Olá, ${inst.client_name}! Confirmamos o pagamento de R$ ${payValue.toFixed(2)} referente à parcela #${inst.installment_number}.`,
      });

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
    notifyStoreEventRealtime({
      eventType: 'backup',
      title: 'Backup SQLite Gerado',
      summary: `Uma cópia de segurança do banco da loja foi criada (${filename}).`,
      rows: [{ label: 'Arquivo', value: filename }],
    });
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

  app.use('/api/*', (_req, res) => {
    res.status(404).json({ error: 'Rota da API não encontrada.' });
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error('Unhandled API error:', err);
    if (res.headersSent) return;
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Erro interno no servidor.',
    });
  });

  return app;
}
