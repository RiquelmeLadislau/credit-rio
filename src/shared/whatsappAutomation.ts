import {
  buildWhatsAppBillingUrl,
  computeDaysOverdue,
  normalizePhoneForChannel,
  renderCollectionMessage,
} from './collectionTemplates.js';
import type {
  CollectionTemplatesSettings,
  Installment,
  WhatsappAutomationSettings,
  WhatsappDispatchLogItem,
  WhatsappDispatchMode,
  WhatsappOverdueCandidate,
} from './types.js';
import { formatBRL, formatDateBR } from './validators.js';

export const DEFAULT_SEND_TIME = '09:00';

export function createDefaultWhatsappAutomation(): WhatsappAutomationSettings {
  return {
    enabled: false,
    dispatchMode: 'assisted_wa',
    sendTime: DEFAULT_SEND_TIME,
    minDaysOverdue: 1,
    maxDaysOverdue: 60,
    cooldownDays: 3,
    maxDailyDispatches: 25,
    skipWeekends: true,
    webhookUrl: '',
    hasWebhookToken: false,
    configured: false,
    lastAutoRunDate: '',
  };
}

function isPrivateOrLocalHostname(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host === '::' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.lan')
  ) {
    return true;
  }

  // Block IPv6 ULA/link-local/loopback/mapped IPv4 addresses
  if (host.includes(':')) {
    if (
      host.startsWith('fe80:') ||
      host.startsWith('fc') ||
      host.startsWith('fd') ||
      host.startsWith('::ffff:')
    ) {
      return true;
    }
  }

  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const octets = ipv4Match.slice(1).map((n) => Number(n));
    if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b] = octets;
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    ) {
      return true;
    }
  }

  return false;
}

export function isSafePublicWebhookUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 500) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    if (!parsed.hostname || !parsed.hostname.includes('.')) return false;
    if (isPrivateOrLocalHostname(parsed.hostname)) return false;
    return true;
  } catch {
    return false;
  }
}

export function isValidSendTime(rawTime: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(rawTime.trim());
}

export interface ValidatedWhatsappAutomationInput {
  enabled: boolean;
  dispatchMode: WhatsappDispatchMode;
  sendTime: string;
  minDaysOverdue: number;
  maxDaysOverdue: number;
  cooldownDays: number;
  maxDailyDispatches: number;
  skipWeekends: boolean;
  webhookUrl: string;
}

export function validateWhatsappAutomationPayload(raw: unknown): ValidatedWhatsappAutomationInput {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Dados de automação WhatsApp inválidos.');
  }
  const obj = raw as Record<string, unknown>;
  const enabled = Boolean(obj.enabled);
  const dispatchMode: WhatsappDispatchMode =
    obj.dispatchMode === 'webhook' ? 'webhook' : 'assisted_wa';

  const sendTime = typeof obj.sendTime === 'string' ? obj.sendTime.trim() : DEFAULT_SEND_TIME;
  if (!isValidSendTime(sendTime)) {
    throw new Error('Informe um horário válido no formato HH:MM (ex.: 09:00).');
  }

  const minDaysOverdue = Math.trunc(Number(obj.minDaysOverdue ?? 1));
  if (!Number.isInteger(minDaysOverdue) || minDaysOverdue < 1 || minDaysOverdue > 90) {
    throw new Error('Os dias mínimos de atraso devem estar entre 1 e 90.');
  }

  const maxDaysOverdue = Math.trunc(Number(obj.maxDaysOverdue ?? 60));
  if (!Number.isInteger(maxDaysOverdue) || maxDaysOverdue < 1 || maxDaysOverdue > 365) {
    throw new Error('Os dias máximos de atraso devem estar entre 1 e 365.');
  }
  if (maxDaysOverdue < minDaysOverdue) {
    throw new Error('O limite máximo de dias em atraso não pode ser menor que o mínimo.');
  }

  const cooldownDays = Math.trunc(Number(obj.cooldownDays ?? 3));
  if (!Number.isInteger(cooldownDays) || cooldownDays < 1 || cooldownDays > 30) {
    throw new Error('O intervalo mínimo entre lembretes deve estar entre 1 e 30 dias.');
  }

  const maxDailyDispatches = Math.trunc(Number(obj.maxDailyDispatches ?? 25));
  if (!Number.isInteger(maxDailyDispatches) || maxDailyDispatches < 1 || maxDailyDispatches > 200) {
    throw new Error('O limite diário de disparos deve estar entre 1 e 200.');
  }

  const skipWeekends = Boolean(obj.skipWeekends);
  const webhookUrl = typeof obj.webhookUrl === 'string' ? obj.webhookUrl.trim() : '';

  if (dispatchMode === 'webhook') {
    if (!webhookUrl && enabled) {
      throw new Error('Informe a URL HTTPS do Webhook/API WhatsApp para ativar o disparo automático.');
    }
    if (webhookUrl && !isSafePublicWebhookUrl(webhookUrl)) {
      throw new Error(
        'Informe uma URL pública válida usando HTTPS (endereços locais ou privados não são permitidos).',
      );
    }
  } else if (webhookUrl && !isSafePublicWebhookUrl(webhookUrl)) {
    throw new Error(
      'A URL do Webhook informada deve ser um endereço público HTTPS válido.',
    );
  }

  return {
    enabled,
    dispatchMode,
    sendTime,
    minDaysOverdue,
    maxDaysOverdue,
    cooldownDays,
    maxDailyDispatches,
    skipWeekends,
    webhookUrl: webhookUrl.slice(0, 500),
  };
}

export function normalizeWhatsappAutomationDoc(raw: unknown): WhatsappAutomationSettings {
  const defaults = createDefaultWhatsappAutomation();
  if (!raw || typeof raw !== 'object') return defaults;
  const obj = raw as Record<string, unknown>;

  const minRaw = Math.trunc(Number(obj.minDaysOverdue));
  const minDaysOverdue = Number.isInteger(minRaw) && minRaw >= 1 && minRaw <= 90 ? minRaw : defaults.minDaysOverdue;

  const maxRaw = Math.trunc(Number(obj.maxDaysOverdue));
  const maxDaysOverdue =
    Number.isInteger(maxRaw) && maxRaw >= minDaysOverdue && maxRaw <= 365
      ? maxRaw
      : Math.max(minDaysOverdue, defaults.maxDaysOverdue);

  const cooldownRaw = Math.trunc(Number(obj.cooldownDays));
  const cooldownDays =
    Number.isInteger(cooldownRaw) && cooldownRaw >= 1 && cooldownRaw <= 30
      ? cooldownRaw
      : defaults.cooldownDays;

  const maxDailyRaw = Math.trunc(Number(obj.maxDailyDispatches));
  const maxDailyDispatches =
    Number.isInteger(maxDailyRaw) && maxDailyRaw >= 1 && maxDailyRaw <= 200
      ? maxDailyRaw
      : defaults.maxDailyDispatches;

  const dispatchMode: WhatsappDispatchMode =
    obj.dispatchMode === 'webhook' ? 'webhook' : 'assisted_wa';

  const sendTime =
    typeof obj.sendTime === 'string' && isValidSendTime(obj.sendTime)
      ? obj.sendTime.trim()
      : defaults.sendTime;

  const webhookUrl =
    typeof obj.webhookUrl === 'string' && isSafePublicWebhookUrl(obj.webhookUrl)
      ? obj.webhookUrl.trim()
      : '';

  const lastAutoRunDate =
    typeof obj.lastAutoRunDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(obj.lastAutoRunDate)
      ? obj.lastAutoRunDate
      : '';

  return {
    enabled: Boolean(obj.enabled),
    dispatchMode,
    sendTime,
    minDaysOverdue,
    maxDaysOverdue,
    cooldownDays,
    maxDailyDispatches,
    skipWeekends: obj.skipWeekends !== false,
    webhookUrl,
    hasWebhookToken: Boolean(obj.encryptedWebhookToken),
    configured: dispatchMode === 'webhook' ? Boolean(webhookUrl) : true,
    lastAutoRunDate,
  };
}

export function isAutoRunWindowOpen(params: {
  settings: WhatsappAutomationSettings;
  todayIso: string;
  now?: Date;
}): boolean {
  const { settings, todayIso } = params;
  const now = params.now ?? new Date();

  if (!settings.enabled) return false;
  if (settings.dispatchMode !== 'webhook') return false;
  if (!settings.webhookUrl || !isSafePublicWebhookUrl(settings.webhookUrl)) return false;
  if (settings.lastAutoRunDate === todayIso) return false;

  if (settings.skipWeekends) {
    const day = now.getDay();
    if (day === 0 || day === 6) return false;
  }

  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const currentHm = `${hh}:${mm}`;
  return currentHm >= settings.sendTime;
}

export interface OverdueSelectionSummary {
  totalOverdueInstallments: number;
  eligibleToSend: WhatsappOverdueCandidate[];
  skippedCooldown: WhatsappOverdueCandidate[];
  skippedInvalidPhoneCount: number;
  skippedOutOfRangeCount: number;
}

export function selectOverdueInstallmentsForReminder(params: {
  installments: Installment[];
  templates: CollectionTemplatesSettings;
  settings: WhatsappAutomationSettings;
  recentLogs: WhatsappDispatchLogItem[];
  storeName: string;
  todayIso: string;
}): OverdueSelectionSummary {
  const { installments, templates, settings, recentLogs, storeName, todayIso } = params;
  const todayMs = new Date(`${todayIso.slice(0, 10)}T00:00:00Z`).getTime();

  const lastSuccessByInstallment = new Map<number, string>();
  for (const log of recentLogs) {
    if (log.status !== 'enviado' && log.status !== 'aberto_wa') continue;
    const prev = lastSuccessByInstallment.get(log.installment_id);
    if (!prev || log.created_at > prev) {
      lastSuccessByInstallment.set(log.installment_id, log.created_at);
    }
  }

  let totalOverdueInstallments = 0;
  let skippedInvalidPhoneCount = 0;
  let skippedOutOfRangeCount = 0;
  const eligiblePool: WhatsappOverdueCandidate[] = [];
  const skippedCooldown: WhatsappOverdueCandidate[] = [];

  for (const inst of installments) {
    const eff = inst.effective_status ?? inst.status;
    if (eff !== 'vencida') continue;
    const remaining = Math.max(0, inst.amount - inst.paid_amount);
    if (remaining <= 0) continue;

    totalOverdueInstallments++;
    const daysOverdue = computeDaysOverdue(inst.due_date, todayIso);
    if (daysOverdue < settings.minDaysOverdue || daysOverdue > settings.maxDaysOverdue) {
      skippedOutOfRangeCount++;
      continue;
    }

    const rawPhone = inst.client_phone ?? '';
    const normalizedPhone = normalizePhoneForChannel(rawPhone, 'whatsapp', templates.countryCode);
    if (!normalizedPhone) {
      skippedInvalidPhoneCount++;
      continue;
    }

    const message = renderCollectionMessage(templates.whatsapp.overdue, {
      clientName: inst.client_name ?? 'Cliente',
      amountFormatted: formatBRL(remaining),
      dueDateFormatted: formatDateBR(inst.due_date),
      installmentLabel: `${inst.installment_number}/${inst.installments_count ?? 1}`,
      contractCode: inst.contract_code ?? '',
      deviceName: inst.device_snapshot_name ?? '',
      daysOverdue,
      storeName,
      pixKey: templates.pixKey,
      signature: templates.signature,
      includeDeviceDetails: templates.includeDeviceDetails,
    });

    const whatsappUrl =
      buildWhatsAppBillingUrl(rawPhone, message, templates.countryCode) ??
      `https://wa.me/${normalizedPhone}`;

    const lastSentAt = lastSuccessByInstallment.get(inst.id) ?? null;
    let inCooldown = false;
    if (lastSentAt) {
      const lastDayMs = new Date(`${lastSentAt.slice(0, 10)}T00:00:00Z`).getTime();
      if (Number.isFinite(lastDayMs) && Number.isFinite(todayMs)) {
        const diffDays = Math.round((todayMs - lastDayMs) / 86_400_000);
        if (diffDays < settings.cooldownDays) {
          inCooldown = true;
        }
      }
    }

    const candidate: WhatsappOverdueCandidate = {
      installmentId: inst.id,
      contractCode: inst.contract_code ?? '',
      clientName: inst.client_name ?? 'Cliente',
      rawPhone,
      normalizedPhone,
      dueDate: inst.due_date,
      daysOverdue,
      amountRemaining: remaining,
      message,
      whatsappUrl,
      inCooldown,
      lastSentAt,
    };

    if (inCooldown) {
      skippedCooldown.push(candidate);
    } else {
      eligiblePool.push(candidate);
    }
  }

  eligiblePool.sort(
    (a, b) => a.dueDate.localeCompare(b.dueDate) || a.installmentId - b.installmentId,
  );

  return {
    totalOverdueInstallments,
    eligibleToSend: eligiblePool.slice(0, settings.maxDailyDispatches),
    skippedCooldown,
    skippedInvalidPhoneCount,
    skippedOutOfRangeCount,
  };
}

export interface SampleOverdueWhatsappReminder {
  isValidPhone: boolean;
  normalizedPhone: string | null;
  dueDateIso: string;
  daysOverdue: number;
  amount: number;
  contractCode: string;
  clientName: string;
  message: string;
  whatsappUrl: string | null;
}

function subtractDaysIso(todayIso: string, days: number): string {
  const base = new Date(`${todayIso.slice(0, 10)}T12:00:00Z`);
  if (!Number.isFinite(base.getTime())) return todayIso.slice(0, 10);
  base.setUTCDate(base.getUTCDate() - Math.max(0, Math.trunc(days)));
  return base.toISOString().slice(0, 10);
}

export function buildSampleOverdueWhatsappReminder(params: {
  phone: string;
  templates: CollectionTemplatesSettings;
  storeName: string;
  todayIso: string;
  daysOverdue?: number;
}): SampleOverdueWhatsappReminder {
  const daysOverdue = Math.max(1, Math.min(90, Math.trunc(params.daysOverdue ?? 4)));
  const dueDateIso = subtractDaysIso(params.todayIso, daysOverdue);
  const amount = 350;
  const contractCode = 'CRD-TESTE-01';
  const clientName = 'Cliente Exemplo (Teste)';

  const message = renderCollectionMessage(params.templates.whatsapp.overdue, {
    clientName,
    amountFormatted: formatBRL(amount),
    dueDateFormatted: formatDateBR(dueDateIso),
    installmentLabel: '2/6',
    contractCode,
    deviceName: 'iPhone 15 128GB',
    daysOverdue,
    storeName: params.storeName,
    pixKey: params.templates.pixKey,
    signature: params.templates.signature,
    includeDeviceDetails: params.templates.includeDeviceDetails,
  });

  const normalizedPhone = normalizePhoneForChannel(
    params.phone,
    'whatsapp',
    params.templates.countryCode,
  );
  const whatsappUrl = normalizedPhone
    ? buildWhatsAppBillingUrl(params.phone, message, params.templates.countryCode)
    : null;

  return {
    isValidPhone: Boolean(normalizedPhone && whatsappUrl),
    normalizedPhone,
    dueDateIso,
    daysOverdue,
    amount,
    contractCode,
    clientName,
    message,
    whatsappUrl,
  };
}

