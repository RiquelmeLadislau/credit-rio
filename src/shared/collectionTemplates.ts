import type {
  CollectionChannel,
  CollectionChannelTemplates,
  CollectionScenarioKey,
  CollectionTemplatesSettings,
} from './types.js';

export interface TemplateVariableSpec {
  token: string;
  label: string;
  sample: string;
}

export const COLLECTION_TEMPLATE_VARIABLES: readonly TemplateVariableSpec[] = [
  { token: '{{cliente}}', label: 'Cliente', sample: 'Maria Clara Oliveira' },
  { token: '{{valor}}', label: 'Valor', sample: 'R$ 425,00' },
  { token: '{{vencimento}}', label: 'Vencimento', sample: '18/12/2026' },
  { token: '{{parcela}}', label: 'Parcela', sample: '2/6' },
  { token: '{{contrato}}', label: 'Contrato', sample: 'CRD-2026-0008' },
  { token: '{{aparelho}}', label: 'Aparelho', sample: 'iPhone 15 128GB' },
  { token: '{{dias_atraso}}', label: 'Dias de atraso', sample: '4 dias' },
  { token: '{{loja}}', label: 'Loja', sample: 'CrediCell Celulares' },
  { token: '{{pix}}', label: 'Chave PIX', sample: 'financeiro@credicell.com.br' },
  { token: '{{assinatura}}', label: 'Assinatura', sample: 'Equipe CrediCell · (11) 99999-0000' },
];

export const COLLECTION_SCENARIOS: ReadonlyArray<{
  key: CollectionScenarioKey;
  label: string;
  description: string;
}> = [
  {
    key: 'upcoming',
    label: 'Pré-vencimento',
    description: 'Lembrete preventivo enviado dias antes do vencimento da parcela.',
  },
  {
    key: 'dueToday',
    label: 'Vence hoje',
    description: 'Aviso objetivo no dia exato do vencimento com opção de pagamento.',
  },
  {
    key: 'overdue',
    label: 'Em atraso',
    description: 'Cobrança para parcelas vencidas informando dias em atraso e regularização.',
  },
  {
    key: 'renegotiation',
    label: 'Negociação',
    description: 'Abordagem cordial para propor acordo, parcelamento ou atualização de data.',
  },
];

export const MAX_WHATSAPP_TEMPLATE_LENGTH = 1200;
export const MAX_SMS_TEMPLATE_LENGTH = 480;

export function createDefaultCollectionTemplates(
  storeName = 'CrediCell Celulares',
): CollectionTemplatesSettings {
  const cleanStore = storeName.trim() || 'CrediCell Celulares';
  return {
    whatsappEnabled: true,
    smsEnabled: true,
    countryCode: '55',
    daysBeforeDue: 3,
    pixKey: '',
    signature: `Equipe ${cleanStore}`,
    includeDeviceDetails: true,
    whatsapp: {
      upcoming:
        'Olá, {{cliente}}! Lembrete da *{{loja}}*: sua parcela {{parcela}} ({{contrato}} · {{aparelho}}) no valor de *{{valor}}* vence em *{{vencimento}}*.\n\nChave PIX: {{pix}}\n{{assinatura}}',
      dueToday:
        'Olá, {{cliente}}! Hoje (*{{vencimento}}*) vence a parcela {{parcela}} do contrato {{contrato}} ({{aparelho}}) no valor de *{{valor}}*.\n\nPara agilizar sua baixa, envie o comprovante após pagar via PIX: {{pix}}\n{{assinatura}}',
      overdue:
        'Olá, {{cliente}}! Identificamos que a parcela {{parcela}} ({{contrato}}) no valor de *{{valor}}*, com vencimento em {{vencimento}} ({{dias_atraso}}), ainda está em aberto.\n\nRegularize pelo PIX: {{pix}} ou responda esta mensagem.\n{{assinatura}}',
      renegotiation:
        'Olá, {{cliente}}! Aqui é da *{{loja}}*. Queremos facilitar a regularização da parcela {{parcela}} ({{contrato}} · {{valor}}). Podemos combinar uma nova data ou condição especial hoje?\n\n{{assinatura}}',
    },
    sms: {
      upcoming:
        '{{loja}}: Ola {{cliente}}, sua parcela {{parcela}} de {{valor}} vence em {{vencimento}}. PIX: {{pix}}',
      dueToday:
        '{{loja}}: Sua parcela {{parcela}} ({{contrato}}) de {{valor}} vence HOJE ({{vencimento}}). PIX: {{pix}}',
      overdue:
        '{{loja}}: Parcela {{parcela}} ({{valor}}) vencida em {{vencimento}} ({{dias_atraso}}). Regularize via PIX: {{pix}}',
      renegotiation:
        '{{loja}}: {{cliente}}, fale conosco para negociar sua parcela {{parcela}} de {{valor}} ({{contrato}}).',
    },
  };
}

function clampString(val: unknown, fallback: string, maxLen: number): string {
  if (typeof val !== 'string') return fallback;
  const trimmed = val.trim();
  return trimmed ? trimmed.slice(0, maxLen) : fallback;
}

function sanitizeChannelTemplates(
  raw: unknown,
  defaults: CollectionChannelTemplates,
  maxLen: number,
): CollectionChannelTemplates {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    upcoming: clampString(obj.upcoming, defaults.upcoming, maxLen),
    dueToday: clampString(obj.dueToday, defaults.dueToday, maxLen),
    overdue: clampString(obj.overdue, defaults.overdue, maxLen),
    renegotiation: clampString(obj.renegotiation, defaults.renegotiation, maxLen),
  };
}

export function normalizeCountryCode(raw: unknown): string {
  const digits = String(raw ?? '').replace(/\D/g, '');
  if (!digits || digits.length > 4) return '55';
  return digits;
}

export function parseCollectionTemplates(
  rawJson: string | null | undefined,
  storeName = 'CrediCell Celulares',
): CollectionTemplatesSettings {
  const defaults = createDefaultCollectionTemplates(storeName);
  if (!rawJson) return defaults;
  try {
    const parsed = JSON.parse(rawJson) as Record<string, unknown>;
    const daysRaw = Number(parsed.daysBeforeDue);
    const daysBeforeDue =
      Number.isInteger(daysRaw) && daysRaw >= 0 && daysRaw <= 30 ? daysRaw : defaults.daysBeforeDue;

    return {
      whatsappEnabled: parsed.whatsappEnabled !== false,
      smsEnabled: parsed.smsEnabled !== false,
      countryCode: normalizeCountryCode(parsed.countryCode),
      daysBeforeDue,
      pixKey: typeof parsed.pixKey === 'string' ? parsed.pixKey.trim().slice(0, 140) : '',
      signature:
        typeof parsed.signature === 'string' && parsed.signature.trim()
          ? parsed.signature.trim().slice(0, 120)
          : defaults.signature,
      includeDeviceDetails: parsed.includeDeviceDetails !== false,
      whatsapp: sanitizeChannelTemplates(
        parsed.whatsapp,
        defaults.whatsapp,
        MAX_WHATSAPP_TEMPLATE_LENGTH,
      ),
      sms: sanitizeChannelTemplates(parsed.sms, defaults.sms, MAX_SMS_TEMPLATE_LENGTH),
    };
  } catch {
    return defaults;
  }
}

export function validateCollectionTemplatesPayload(
  payload: unknown,
  storeName = 'CrediCell Celulares',
): CollectionTemplatesSettings {
  if (!payload || typeof payload !== 'object') {
    throw new Error('Dados de templates inválidos.');
  }
  const obj = payload as Record<string, unknown>;
  const defaults = createDefaultCollectionTemplates(storeName);

  const countryDigits = String(obj.countryCode ?? '55').replace(/\D/g, '');
  if (countryDigits.length < 1 || countryDigits.length > 4) {
    throw new Error('Informe um DDI válido (entre 1 e 4 dígitos, ex.: 55).');
  }

  const daysBeforeDue = Number(obj.daysBeforeDue ?? defaults.daysBeforeDue);
  if (!Number.isInteger(daysBeforeDue) || daysBeforeDue < 0 || daysBeforeDue > 30) {
    throw new Error('Os dias de aviso prévio devem estar entre 0 e 30.');
  }

  const pixKey = typeof obj.pixKey === 'string' ? obj.pixKey.trim() : '';
  if (pixKey.length > 140) {
    throw new Error('A chave PIX deve ter no máximo 140 caracteres.');
  }

  const signature = typeof obj.signature === 'string' ? obj.signature.trim() : '';
  if (signature.length > 120) {
    throw new Error('A assinatura da loja deve ter no máximo 120 caracteres.');
  }

  const validateGroup = (
    rawGroup: unknown,
    channelLabel: string,
    maxLen: number,
  ): CollectionChannelTemplates => {
    if (!rawGroup || typeof rawGroup !== 'object') {
      throw new Error(`Templates de ${channelLabel} inválidos.`);
    }
    const g = rawGroup as Record<string, unknown>;
    const result = {} as CollectionChannelTemplates;
    for (const scenario of COLLECTION_SCENARIOS) {
      const rawField = g[scenario.key];
      const value = typeof rawField === 'string' ? rawField.trim() : '';
      if (!value) {
        throw new Error(
          `Preencha o template "${scenario.label}" de ${channelLabel} antes de salvar.`,
        );
      }
      if (value.length > maxLen) {
        throw new Error(
          `O template "${scenario.label}" de ${channelLabel} excede o limite de ${maxLen} caracteres.`,
        );
      }
      result[scenario.key] = value;
    }
    return result;
  };

  return {
    whatsappEnabled: obj.whatsappEnabled !== false,
    smsEnabled: obj.smsEnabled !== false,
    countryCode: countryDigits,
    daysBeforeDue,
    pixKey,
    signature: signature || defaults.signature,
    includeDeviceDetails: obj.includeDeviceDetails !== false,
    whatsapp: validateGroup(obj.whatsapp, 'WhatsApp', MAX_WHATSAPP_TEMPLATE_LENGTH),
    sms: validateGroup(obj.sms, 'SMS', MAX_SMS_TEMPLATE_LENGTH),
  };
}

export interface CollectionRenderVariables {
  clientName: string;
  amountFormatted: string;
  dueDateFormatted: string;
  installmentLabel: string;
  contractCode: string;
  deviceName?: string;
  daysOverdue?: number;
  storeName: string;
  pixKey?: string;
  signature?: string;
  includeDeviceDetails?: boolean;
}

export function renderCollectionMessage(
  template: string,
  vars: CollectionRenderVariables,
): string {
  const days = Math.max(0, Math.trunc(vars.daysOverdue ?? 0));
  const daysLabel = days === 0 ? 'vence hoje' : days === 1 ? '1 dia em atraso' : `${days} dias em atraso`;
  const deviceText =
    vars.includeDeviceDetails === false ? 'compra na loja' : vars.deviceName?.trim() || 'aparelho';
  const pixText = vars.pixKey?.trim() || 'Solicitar chave PIX nesta conversa';
  const signatureText = vars.signature?.trim() || `Equipe ${vars.storeName.trim() || 'CrediCell'}`;

  const map: Record<string, string> = {
    '{{cliente}}': vars.clientName.trim() || 'Cliente',
    '{{valor}}': vars.amountFormatted.trim() || 'R$ 0,00',
    '{{vencimento}}': vars.dueDateFormatted.trim() || '',
    '{{parcela}}': vars.installmentLabel.trim() || '1/1',
    '{{contrato}}': vars.contractCode.trim() || 'CRD',
    '{{aparelho}}': deviceText,
    '{{dias_atraso}}': daysLabel,
    '{{loja}}': vars.storeName.trim() || 'CrediCell Celulares',
    '{{pix}}': pixText,
    '{{assinatura}}': signatureText,
  };

  let output = template;
  for (const [token, value] of Object.entries(map)) {
    output = output.split(token).join(value);
  }
  return output.replace(/\n{3,}/g, '\n\n').trim();
}

const GSM7_BASIC =
  "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞ ÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà";
const GSM7_EXTENDED = '^{}\\[~]|€';

export interface SmsSegmentInfo {
  characters: number;
  segments: number;
  encoding: 'GSM-7' | 'Unicode';
  perSegmentLimit: number;
}

export function countSmsSegments(text: string): SmsSegmentInfo {
  let gsmUnits = 0;
  let isUnicode = false;

  for (const ch of text) {
    if (GSM7_BASIC.includes(ch)) {
      gsmUnits += 1;
    } else if (GSM7_EXTENDED.includes(ch)) {
      gsmUnits += 2;
    } else {
      isUnicode = true;
      break;
    }
  }

  if (isUnicode) {
    const characters = text.length;
    if (characters === 0) {
      return { characters: 0, segments: 0, encoding: 'Unicode', perSegmentLimit: 70 };
    }
    const perSegmentLimit = characters <= 70 ? 70 : 67;
    return {
      characters,
      segments: Math.ceil(characters / perSegmentLimit),
      encoding: 'Unicode',
      perSegmentLimit,
    };
  }

  if (gsmUnits === 0) {
    return { characters: 0, segments: 0, encoding: 'GSM-7', perSegmentLimit: 160 };
  }
  const perSegmentLimit = gsmUnits <= 160 ? 160 : 153;
  return {
    characters: gsmUnits,
    segments: Math.ceil(gsmUnits / perSegmentLimit),
    encoding: 'GSM-7',
    perSegmentLimit,
  };
}

export function normalizePhoneForChannel(
  phone: string,
  channel: CollectionChannel,
  countryCode = '55',
): string | null {
  let digits = String(phone ?? '').replace(/\D/g, '');
  if (digits.length < 10) return null;

  const ddi = normalizeCountryCode(countryCode);
  if (digits.startsWith('0') && digits.length >= 11) {
    digits = digits.slice(1);
  }

  if (channel === 'whatsapp') {
    const withCountry =
      digits.length <= 11 && !digits.startsWith(ddi) ? `${ddi}${digits}` : digits;
    if (withCountry.length < 11 || withCountry.length > 15) return null;
    return withCountry;
  }

  // SMS: keep clean local or international digits safely
  if (digits.length > 15) return null;
  return digits;
}

export function buildWhatsAppBillingUrl(
  phone: string,
  message: string,
  countryCode = '55',
): string | null {
  const normalized = normalizePhoneForChannel(phone, 'whatsapp', countryCode);
  if (!normalized) return null;
  const cleanText = message.trim();
  if (!cleanText) return null;
  return `https://wa.me/${normalized}?text=${encodeURIComponent(cleanText)}`;
}

export function buildSmsBillingUrl(phone: string, message: string): string | null {
  const normalized = normalizePhoneForChannel(phone, 'sms');
  if (!normalized) return null;
  const cleanText = message.trim();
  if (!cleanText) return null;
  return `sms:${normalized}?body=${encodeURIComponent(cleanText)}`;
}

export function computeDaysOverdue(dueDateIso: string, todayIso: string): number {
  const due = new Date(`${dueDateIso.slice(0, 10)}T00:00:00Z`).getTime();
  const today = new Date(`${todayIso.slice(0, 10)}T00:00:00Z`).getTime();
  if (!Number.isFinite(due) || !Number.isFinite(today)) return 0;
  return Math.max(0, Math.round((today - due) / 86_400_000));
}

export function inferCollectionScenario(
  dueDateIso: string,
  todayIso: string,
): CollectionScenarioKey {
  const dueStr = dueDateIso.slice(0, 10);
  const todayStr = todayIso.slice(0, 10);
  if (dueStr < todayStr) return 'overdue';
  if (dueStr === todayStr) return 'dueToday';
  return 'upcoming';
}
