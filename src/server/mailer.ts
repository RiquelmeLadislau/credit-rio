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

export async function testSmtpConnectionAndSend(overrides?: {
  host?: string;
  port?: number;
  secure?: boolean;
  user?: string;
  password?: string;
  from?: string;
  to?: string;
}): Promise<{ ok: boolean; message: string; log: EmailLogItem }> {
  const db = getDb();
  const baseSmtp = getEffectiveSmtpConfig();
  const row = getAdminRow();
  const storeName = row?.store_name?.trim() || 'CrediCell Celulares';

  const host = baseSmtp.envManaged ? baseSmtp.host : overrides?.host?.trim() || baseSmtp.host;
  const portRaw = baseSmtp.envManaged
    ? baseSmtp.port
    : Number(overrides?.port ?? baseSmtp.port ?? 465);
  const port = Number.isInteger(portRaw) && portRaw > 0 && portRaw <= 65535 ? portRaw : 465;
  const secure = baseSmtp.envManaged
    ? baseSmtp.secure
    : overrides?.secure !== undefined
      ? Boolean(overrides.secure)
      : baseSmtp.secure;
  const user = baseSmtp.envManaged ? baseSmtp.user : overrides?.user?.trim() || baseSmtp.user;
  const pass = baseSmtp.envManaged
    ? baseSmtp.pass
    : overrides?.password?.trim() || baseSmtp.pass;
  const fromRaw = baseSmtp.envManaged
    ? baseSmtp.from
    : overrides?.from?.trim() || baseSmtp.from || user;

  const recipientCandidate = overrides?.to?.trim() || row?.admin_email?.trim() || user;
  const recipient = normalizeEmail(recipientCandidate);

  if (!host || !user || !pass) {
    return {
      ok: false,
      message: 'Preencha servidor SMTP, porta, usuário e senha antes de testar a conexão.',
      log: {
        id: 0,
        recipient: recipient || '',
        subject: 'Teste de Conexão SMTP',
        event_type: 'test',
        status: 'pendente_smtp',
        preview_text: 'Credenciais SMTP incompletas.',
        error_message: 'Informe host, porta, usuário e senha SMTP.',
        created_at: new Date().toISOString(),
      },
    };
  }

  if (!isValidEmail(recipient)) {
    return {
      ok: false,
      message: 'Informe um e-mail de destino válido para receber a verificação.',
      log: {
        id: 0,
        recipient,
        subject: 'Teste de Conexão SMTP',
        event_type: 'test',
        status: 'erro',
        preview_text: 'E-mail de destino inválido.',
        error_message: 'Endereço de e-mail de destino inválido.',
        created_at: new Date().toISOString(),
      },
    };
  }

  const content = buildEventEmailContent({
    storeName,
    eventType: 'test',
    title: 'Verificação de Conexão SMTP',
    summary:
      'Conexão SMTP validada com sucesso! Este e-mail confirma que os envios em tempo real da loja estão funcionando.',
    rows: [
      { label: 'Loja', value: storeName },
      { label: 'Servidor SMTP', value: `${host}:${port} (${secure ? 'SSL/TLS' : 'STARTTLS'})` },
      { label: 'Remetente', value: fromRaw },
      { label: 'Destinatário', value: recipient },
      { label: 'Horário', value: new Date().toLocaleString('pt-BR') },
    ],
  });

  const now = new Date().toISOString();
  const previewText = content.text.slice(0, 320);
  let status: 'enviado' | 'erro' = 'erro';
  let errorMessage: string | null = null;

  try {
    const transporter = nodemailer.createTransport({
      host,
      port,
      secure,
      auth: { user, pass },
      connectionTimeout: 8000,
      greetingTimeout: 8000,
      socketTimeout: 10000,
    });

    await transporter.verify();

    const fromAddress = fromRaw.includes('<')
      ? fromRaw
      : `"${storeName.replaceAll('"', '')}" <${fromRaw}>`;
    await transporter.sendMail({
      from: fromAddress,
      to: recipient,
      subject: content.subject,
      text: content.text,
      html: content.html,
    });
    status = 'enviado';
  } catch (err) {
    status = 'erro';
    errorMessage = (err as Error).message.slice(0, 220);
  }

  const info = db
    .prepare(
      `INSERT INTO email_logs (recipient, subject, event_type, status, preview_text, error_message, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(recipient, content.subject, 'test', status, previewText, errorMessage, now);

  const log: EmailLogItem = {
    id: Number(info.lastInsertRowid),
    recipient,
    subject: content.subject,
    event_type: 'test',
    status,
    preview_text: previewText,
    error_message: errorMessage,
    created_at: now,
  };

  return {
    ok: status === 'enviado',
    message:
      status === 'enviado'
        ? `Conexão SMTP validada e e-mail de verificação enviado para ${recipient}.`
        : errorMessage || 'Falha ao conectar ao servidor SMTP.',
    log,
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

export interface StatelessSmtpCredentials {
  host?: string;
  port?: number;
  secure?: boolean;
  user?: string;
  password?: string;
  encryptedPassword?: string;
  from?: string;
}

function resolveStatelessSmtp(input: StatelessSmtpCredentials): EffectiveSmtpConfig {
  const envHost = process.env.SMTP_HOST?.trim() ?? '';
  const envUser = process.env.SMTP_USER?.trim() ?? '';
  const envPass = process.env.SMTP_PASS?.trim() ?? '';
  if (envHost && envUser && envPass) {
    const port = Number(process.env.SMTP_PORT || 465);
    const secureRaw = (process.env.SMTP_SECURE ?? 'true').trim().toLowerCase();
    return {
      host: envHost,
      port: Number.isFinite(port) && port > 0 ? port : 465,
      secure: secureRaw !== 'false' && secureRaw !== '0',
      user: envUser,
      pass: envPass,
      from: process.env.SMTP_FROM?.trim() || envUser,
      envManaged: true,
      configured: true,
    };
  }

  const host = input.host?.trim() ?? '';
  const portRaw = Number(input.port ?? 465);
  const port = Number.isInteger(portRaw) && portRaw > 0 && portRaw <= 65535 ? portRaw : 465;
  const secure = input.secure !== false;
  const user = input.user?.trim() ?? '';
  const pass = input.password?.trim() || decryptSecret(input.encryptedPassword);
  const from = input.from?.trim() || user;

  return {
    host,
    port,
    secure,
    user,
    pass,
    from,
    envManaged: false,
    configured: Boolean(host && user && pass),
  };
}

export async function sendStatelessEmailNow(params: {
  storeName: string;
  smtp: StatelessSmtpCredentials;
  to: string;
  subject: string;
  text: string;
  html: string;
  eventType: EmailEventType;
}): Promise<Omit<EmailLogItem, 'id'>> {
  const recipient = normalizeEmail(params.to);
  const smtp = resolveStatelessSmtp(params.smtp);
  const storeName = params.storeName.trim() || 'CrediCell Celulares';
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
        auth: { user: smtp.user, pass: smtp.pass },
        connectionTimeout: 8000,
        greetingTimeout: 8000,
        socketTimeout: 10000,
      });
      const fromAddress = smtp.from.includes('<')
        ? smtp.from
        : `"${storeName.replaceAll('"', '')}" <${smtp.from}>`;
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

  return {
    recipient,
    subject: params.subject,
    event_type: params.eventType,
    status,
    preview_text: previewText,
    error_message: errorMessage,
    created_at: now,
  };
}

export async function testStatelessSmtpConnection(params: {
  storeName: string;
  adminEmail?: string;
  smtp: StatelessSmtpCredentials;
  to?: string;
}): Promise<{ ok: boolean; message: string; log: Omit<EmailLogItem, 'id'> }> {
  const smtp = resolveStatelessSmtp(params.smtp);
  const storeName = params.storeName.trim() || 'CrediCell Celulares';
  const recipient = normalizeEmail(params.to?.trim() || params.adminEmail?.trim() || smtp.user);
  const now = new Date().toISOString();

  if (!smtp.configured) {
    return {
      ok: false,
      message: 'Preencha servidor SMTP, porta, usuário e senha antes de testar a conexão.',
      log: {
        recipient: recipient || 'sem-destino@loja.local',
        subject: 'Teste de Conexão SMTP',
        event_type: 'test',
        status: 'pendente_smtp',
        preview_text: 'Credenciais SMTP incompletas.',
        error_message: 'Informe host, porta, usuário e senha SMTP.',
        created_at: now,
      },
    };
  }

  if (!isValidEmail(recipient)) {
    return {
      ok: false,
      message: 'Informe um e-mail de destino válido para receber a verificação.',
      log: {
        recipient: recipient || 'invalido',
        subject: 'Teste de Conexão SMTP',
        event_type: 'test',
        status: 'erro',
        preview_text: 'E-mail de destino inválido.',
        error_message: 'Endereço de e-mail de destino inválido.',
        created_at: now,
      },
    };
  }

  const content = buildEventEmailContent({
    storeName,
    eventType: 'test',
    title: 'Verificação de Conexão SMTP',
    summary:
      'Conexão SMTP validada com sucesso! Este e-mail confirma que os envios em tempo real da loja estão funcionando.',
    rows: [
      { label: 'Loja', value: storeName },
      { label: 'Servidor SMTP', value: `${smtp.host}:${smtp.port} (${smtp.secure ? 'SSL/TLS' : 'STARTTLS'})` },
      { label: 'Remetente', value: smtp.from },
      { label: 'Destinatário', value: recipient },
      { label: 'Horário', value: new Date().toLocaleString('pt-BR') },
    ],
  });

  let status: 'enviado' | 'erro' = 'erro';
  let errorMessage: string | null = null;
  try {
    const transporter = nodemailer.createTransport({
      host: smtp.host,
      port: smtp.port,
      secure: smtp.secure,
      auth: { user: smtp.user, pass: smtp.pass },
      connectionTimeout: 8000,
      greetingTimeout: 8000,
      socketTimeout: 10000,
    });
    await transporter.verify();
    const fromAddress = smtp.from.includes('<')
      ? smtp.from
      : `"${storeName.replaceAll('"', '')}" <${smtp.from}>`;
    await transporter.sendMail({
      from: fromAddress,
      to: recipient,
      subject: content.subject,
      text: content.text,
      html: content.html,
    });
    status = 'enviado';
  } catch (err) {
    status = 'erro';
    errorMessage = (err as Error).message.slice(0, 220);
  }

  return {
    ok: status === 'enviado',
    message:
      status === 'enviado'
        ? `Conexão SMTP validada e e-mail de verificação enviado para ${recipient}.`
        : errorMessage || 'Falha ao conectar ao servidor SMTP.',
    log: {
      recipient,
      subject: content.subject,
      event_type: 'test',
      status,
      preview_text: content.text.slice(0, 320),
      error_message: errorMessage,
      created_at: now,
    },
  };
}
