import type { EmailEventType, EmailRealtimePreferences } from './types.js';

export const DEFAULT_EMAIL_PREFS: EmailRealtimePreferences = {
  sales: true,
  payments: true,
  clients: true,
  stockAlerts: true,
  securityAndBackups: true,
  clientReceipts: false,
};

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isValidEmail(email: string): boolean {
  const clean = normalizeEmail(email);
  if (clean.length < 5 || clean.length > 254) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(clean);
}

export function maskEmail(email: string): string {
  const clean = normalizeEmail(email);
  const atIndex = clean.indexOf('@');
  if (atIndex <= 0) return '';
  const local = clean.slice(0, atIndex);
  const domain = clean.slice(atIndex + 1);
  if (!domain) return '';
  const visiblePrefix = local.length <= 2 ? local.slice(0, 1) : local.slice(0, 2);
  return `${visiblePrefix}***@${domain}`;
}

export function escapeHtml(raw: string): string {
  return raw
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function parseEmailPrefs(rawJson: string | null | undefined): EmailRealtimePreferences {
  if (!rawJson) return { ...DEFAULT_EMAIL_PREFS };
  try {
    const parsed = JSON.parse(rawJson) as Partial<EmailRealtimePreferences>;
    return {
      sales: typeof parsed.sales === 'boolean' ? parsed.sales : DEFAULT_EMAIL_PREFS.sales,
      payments: typeof parsed.payments === 'boolean' ? parsed.payments : DEFAULT_EMAIL_PREFS.payments,
      clients: typeof parsed.clients === 'boolean' ? parsed.clients : DEFAULT_EMAIL_PREFS.clients,
      stockAlerts:
        typeof parsed.stockAlerts === 'boolean' ? parsed.stockAlerts : DEFAULT_EMAIL_PREFS.stockAlerts,
      securityAndBackups:
        typeof parsed.securityAndBackups === 'boolean'
          ? parsed.securityAndBackups
          : DEFAULT_EMAIL_PREFS.securityAndBackups,
      clientReceipts:
        typeof parsed.clientReceipts === 'boolean'
          ? parsed.clientReceipts
          : DEFAULT_EMAIL_PREFS.clientReceipts,
    };
  } catch {
    return { ...DEFAULT_EMAIL_PREFS };
  }
}

export interface EmailEventDetailRow {
  label: string;
  value: string;
}

export function buildEventEmailContent(params: {
  storeName: string;
  eventType: EmailEventType;
  title: string;
  summary: string;
  rows?: EmailEventDetailRow[];
  footerNote?: string;
}): { subject: string; text: string; html: string } {
  const store = params.storeName.trim() || 'CrediCell Celulares';
  const subject = `[${store}] ${params.title}`;
  const rows = params.rows ?? [];

  const textLines = [
    `${store} — Notificação em Tempo Real`,
    '',
    params.title,
    params.summary,
    '',
    ...rows.map((r) => `• ${r.label}: ${r.value}`),
  ];
  if (params.footerNote) {
    textLines.push('', params.footerNote);
  }
  const text = textLines.join('\n').trim();

  const rowsHtml = rows
    .map(
      (r) =>
        `<tr>
          <td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;color:#475569;font-size:13px;font-weight:600;">${escapeHtml(r.label)}</td>
          <td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;color:#0f172a;font-size:13px;">${escapeHtml(r.value)}</td>
        </tr>`,
    )
    .join('');

  const html = `<!doctype html>
<html lang="pt-BR">
  <body style="margin:0;padding:24px;background:#f8fafc;font-family:Arial,Helvetica,sans-serif;color:#0f172a;">
    <div style="max-width:580px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;overflow:hidden;">
      <div style="background:#0f172a;padding:20px 24px;color:#ffffff;">
        <div style="font-size:12px;letter-spacing:0.06em;text-transform:uppercase;color:#5eead4;font-weight:700;">${escapeHtml(store)}</div>
        <h1 style="margin:6px 0 0;font-size:18px;line-height:1.35;">${escapeHtml(params.title)}</h1>
      </div>
      <div style="padding:22px 24px;">
        <p style="margin:0 0 16px;font-size:14px;line-height:1.55;color:#334155;">${escapeHtml(params.summary)}</p>
        ${
          rowsHtml
            ? `<table style="width:100%;border-collapse:collapse;border:1px solid #e2e8f0;border-radius:10px;overflow:hidden;">${rowsHtml}</table>`
            : ''
        }
        ${
          params.footerNote
            ? `<p style="margin:16px 0 0;font-size:12px;line-height:1.5;color:#64748b;">${escapeHtml(params.footerNote)}</p>`
            : ''
        }
      </div>
    </div>
  </body>
</html>`;

  return { subject, text, html };
}
