import nodemailer from 'nodemailer';
import {
  buildEventEmailContent,
  isValidEmail,
  normalizeEmail,
  parseEmailPrefs,
  type EmailEventDetailRow,
} from '../shared/emailAccount.js';
import type { EmailEventType, EmailLogItem, EmailRealtimePreferences } from '../shared/types.js';
import { getDb } from './db.js';
import { decryptSecret } from './secrets.js';

interface AdminEmailRow {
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

export interface EffectiveSmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  from: string;
  envManaged: boolean;
  configured: boolean;
}

function getAdminRow(): AdminEmailRow | undefined {
  const db = getDb();
  return db
    .prepare(
      `SELECT store_name, admin_email, email_realtime_enabled, email_prefs_json,
              smtp_host, smtp_port, smtp_secure, smtp_user, smtp_pass_enc, smtp_from
       FROM admin_config WHERE id = 1`,
    )
    .get() as AdminEmailRow | undefined;
}

export function getEffectiveSmtpConfig(): EffectiveSmtpConfig {
  const envHost = process.env.SMTP_HOST?.trim() ?? '';
  const envUser = process.env.SMTP_USER?.trim() ?? '';
  const envPass = process.env.SMTP_PASS?.trim() ?? '';
  if (envHost && envUser && envPass) {
    const port = Number(process.env.SMTP_PORT || 465);
    const secureRaw = (process.env.SMTP_SECURE ?? 'true').trim().toLowerCase();
    const secure = secureRaw !== 'false' && secureRaw !== '0';
    return {
      host: envHost,
      port: Number.isFinite(port) && port > 0 ? port : 465,
      secure,
      user: envUser,
      pass: envPass,
      from: process.env.SMTP_FROM?.trim() || envUser,
      envManaged: true,
      configured: true,
    };
  }

  const row = getAdminRow();
  const host = row?.smtp_host?.trim() ?? '';
  const port = Number(row?.smtp_port ?? 465);
  const secure = row?.smtp_secure !== 0;
  const user = row?.smtp_user?.trim() ?? '';
  const pass = decryptSecret(row?.smtp_pass_enc);
  const from = row?.smtp_from?.trim() || user;

  return {
    host,
    port: Number.isFinite(port) && port > 0 ? port : 465,
    secure,
    user,
    pass,
    from,
    envManaged: false,
    configured: Boolean(host && user && pass),
  };
}

export function listRecentEmailLogs(limit = 30): EmailLogItem[] {
  const db = getDb();
  return db
    .prepare(
      `SELECT id, recipient, subject, event_type, status, preview_text, error_message, created_at
       FROM email_logs
       ORDER BY id DESC
       LIMIT ?`,
    )
    .all(limit) as EmailLogItem[];
}

export async function sendEmailNow(params: {
  to: string;
  subject: string;
  text: string;
  html: string;
  eventType: EmailEventType;
}): Promise<EmailLogItem> {
  const db = getDb();
  const recipient = normalizeEmail(params.to);
  const smtp = getEffectiveSmtpConfig();
  const row = getAdminRow();
  const storeName = row?.store_name?.trim() || 'CrediCell Celulares';
  const now = new Date().toISOString();
  const previewText = params.text.slice(0, 320);

  let status: 'enviado' | 'pendente_smtp' | 'erro' = 'pendente_smtp';
  let errorMessage: string | null = null;

  if (!isValidEmail(recipient)) {
    status = 'erro';
    errorMessage = 'Endereço de e-mail do destinatário inválido.';
  } else if (smtp.configured) {
    try {
      const transporter = nodemailer.createTransport({
        host: smtp.host,
        port: smtp.port,
        secure: smtp.secure,
        auth: {
          user: smtp.user,
          pass: smtp.pass,
        },
        connectionTimeout: 8000,
        greetingTimeout: 8000,
        socketTimeout: 10000,
      });

      const fromAddress = smtp.from.includes('<') ? smtp.from : `"${storeName.replaceAll('"', '')}" <${smtp.from}>`;
      await transporter.sendMail({
        from: fromAddress,
        to: recipient,
        subject: params.subject,
        text: params.text,
        html: params.html,
      });
      status = 'enviado';
    } catch (err) {
      status = 'erro';
      errorMessage = (err as Error).message.slice(0, 220);
    }
  } else {
    errorMessage = 'SMTP ainda não configurado — evento registrado na fila em tempo real.';
  }

  const info = db
    .prepare(
      `INSERT INTO email_logs (recipient, subject, event_type, status, preview_text, error_message, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(recipient, params.subject, params.eventType, status, previewText, errorMessage, now);

  return {
    id: Number(info.lastInsertRowid),
    recipient,
    subject: params.subject,
    event_type: params.eventType,
    status,
    preview_text: previewText,
    error_message: errorMessage,
    created_at: now,
  };
}

function shouldSendStoreEvent(
  eventType: EmailEventType,
  prefs: EmailRealtimePreferences,
): boolean {
  switch (eventType) {
    case 'sale':
      return prefs.sales;
    case 'payment':
      return prefs.payments;
    case 'client':
      return prefs.clients;
    case 'stock_alert':
      return prefs.stockAlerts;
    case 'security':
    case 'backup':
      return prefs.securityAndBackups;
    case 'test':
    case 'password_reset':
      return true;
    default:
      return true;
  }
}

export function notifyStoreEventRealtime(params: {
  eventType: EmailEventType;
  title: string;
  summary: string;
  rows?: EmailEventDetailRow[];
  footerNote?: string;
  clientEmail?: string | null;
  clientTitle?: string;
  clientSummary?: string;
}): void {
  try {
    const row = getAdminRow();
    if (!row) return;

    const storeName = row.store_name?.trim() || 'CrediCell Celulares';
    const realtimeEnabled = row.email_realtime_enabled !== 0;
    const prefs = parseEmailPrefs(row.email_prefs_json);

    if (realtimeEnabled && row.admin_email && isValidEmail(row.admin_email) && shouldSendStoreEvent(params.eventType, prefs)) {
      const content = buildEventEmailContent({
        storeName,
        eventType: params.eventType,
        title: params.title,
        summary: params.summary,
        rows: params.rows,
        footerNote: params.footerNote ?? 'Notificação automática enviada em tempo real pelo sistema da loja.',
      });
      void sendEmailNow({
        to: row.admin_email,
        subject: content.subject,
        text: content.text,
        html: content.html,
        eventType: params.eventType,
      }).catch(() => {
        // Logged inside sendEmailNow; never crash caller
      });
    }

    if (
      realtimeEnabled &&
      prefs.clientReceipts &&
      params.clientEmail &&
      isValidEmail(params.clientEmail) &&
      (params.eventType === 'sale' || params.eventType === 'payment')
    ) {
      const clientContent = buildEventEmailContent({
        storeName,
        eventType: params.eventType,
        title: params.clientTitle ?? params.title,
        summary: params.clientSummary ?? params.summary,
        rows: params.rows,
        footerNote: `Comprovante automático emitido por ${storeName}.`,
      });
      void sendEmailNow({
        to: params.clientEmail,
        subject: clientContent.subject,
        text: clientContent.text,
        html: clientContent.html,
        eventType: params.eventType,
      }).catch(() => {
        // Logged inside sendEmailNow
      });
    }
  } catch {
    // Non-blocking real-time dispatcher
  }
}
