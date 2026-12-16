import dns from 'node:dns/promises';
import net from 'node:net';
import { normalizePhoneForChannel } from '../shared/collectionTemplates.js';
import type { WhatsappDispatchLogItem } from '../shared/types.js';
import { isSafePublicWebhookUrl } from '../shared/whatsappAutomation.js';
import { decryptSecret } from './secrets.js';

export interface WhatsappWebhookCredentials {
  webhookUrl?: string;
  token?: string;
  encryptedToken?: string;
}

export interface WhatsappOverdueItemInput {
  installmentId: number;
  contractCode: string;
  clientName: string;
  phone: string;
  daysOverdue: number;
  amountRemaining: number;
  dueDate: string;
  message: string;
}

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;
type LookupLike = (hostname: string) => Promise<Array<{ address: string; family: number }>>;

function isPrivateIpAddress(ip: string): boolean {
  const clean = ip.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!net.isIP(clean)) return true;

  if (net.isIPv4(clean)) {
    const parts = clean.split('.').map((n) => Number(n));
    const [a, b] = parts;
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
    return false;
  }

  return (
    clean === '::' ||
    clean === '::1' ||
    clean.startsWith('fe80:') ||
    clean.startsWith('fc') ||
    clean.startsWith('fd') ||
    clean.startsWith('::ffff:')
  );
}

async function assertPublicDestination(
  rawUrl: string,
  lookupFn?: LookupLike,
): Promise<string> {
  const trimmed = rawUrl.trim();
  if (!isSafePublicWebhookUrl(trimmed)) {
    throw new Error('A URL do Webhook precisa usar HTTPS em um domínio público válido.');
  }

  const parsed = new URL(trimmed);
  if (net.isIP(parsed.hostname)) {
    if (isPrivateIpAddress(parsed.hostname)) {
      throw new Error('Endereços IP privados ou locais não são permitidos no Webhook.');
    }
    return parsed.toString();
  }

  const resolver: LookupLike =
    lookupFn ??
    (async (hostname: string) => dns.lookup(hostname, { all: true }));

  try {
    const records = await resolver(parsed.hostname);
    if (!records.length || records.some((rec) => isPrivateIpAddress(rec.address))) {
      throw new Error('O domínio do Webhook resolve para um endereço IP privado ou inválido.');
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('IP privado')) {
      throw err;
    }
    throw new Error('Não foi possível resolver o domínio público do Webhook.');
  }

  return parsed.toString();
}

function resolveBearerToken(creds: WhatsappWebhookCredentials): string {
  const raw = creds.token?.trim();
  if (raw) return raw;
  const sealed = creds.encryptedToken?.trim();
  if (!sealed) return '';
  return decryptSecret(sealed);
}

async function postWebhookJson(params: {
  webhookUrl: string;
  token: string;
  payload: Record<string, unknown>;
  fetchFn?: FetchLike;
  lookupFn?: LookupLike;
}): Promise<{ ok: boolean; status: number; detail: string }> {
  const safeUrl = await assertPublicDestination(params.webhookUrl, params.lookupFn);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'User-Agent': 'CrediCell-WhatsappAutomation/1.0',
  };
  if (params.token) {
    headers.Authorization = `Bearer ${params.token}`;
  }

  const doFetch: FetchLike = params.fetchFn ?? ((url, init) => fetch(url, init));
  const res = await doFetch(safeUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify(params.payload),
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
  });

  const bodyText = await res.text().catch(() => '');
  const trimmedBody = bodyText.replace(/\s+/g, ' ').trim().slice(0, 160);
  return {
    ok: res.ok,
    status: res.status,
    detail: trimmedBody || `HTTP ${res.status}`,
  };
}

export async function testWhatsappWebhookConnection(params: {
  storeName: string;
  testPhone: string;
  countryCode?: string;
  customMessage?: string;
  credentials: WhatsappWebhookCredentials;
  fetchFn?: FetchLike;
  lookupFn?: LookupLike;
}): Promise<{
  ok: boolean;
  message: string;
  log: Omit<WhatsappDispatchLogItem, 'id'>;
}> {
  const normalizedPhone =
    normalizePhoneForChannel(params.testPhone, 'whatsapp', params.countryCode ?? '55') ?? '';
  const nowIso = new Date().toISOString();
  const cleanCustom = params.customMessage?.trim().slice(0, 1200) ?? '';
  const sampleMessage =
    cleanCustom ||
    `Teste de disparo automático WhatsApp da loja *${params.storeName.trim() || 'CrediCell'}*. Conexão validada com sucesso.`;

  if (!normalizedPhone) {
    return {
      ok: false,
      message: 'Informe um número de WhatsApp válido com DDD para testar o webhook.',
      log: {
        installment_id: 0,
        contract_code: 'TESTE',
        client_name: 'Teste de Conexão',
        phone: params.testPhone.trim().slice(0, 30) || '—',
        days_overdue: 0,
        channel_mode: 'test',
        status: 'erro',
        message_preview: sampleMessage.slice(0, 400),
        error_message: 'Telefone de teste inválido.',
        created_at: nowIso,
      },
    };
  }

  const token = resolveBearerToken(params.credentials);
  if (params.credentials.encryptedToken && !params.credentials.token && !token) {
    return {
      ok: false,
      message: 'Não foi possível descriptografar o token salvo. Informe o token novamente ou deixe em branco se o webhook não exigir.',
      log: {
        installment_id: 0,
        contract_code: 'TESTE',
        client_name: 'Teste de Conexão',
        phone: normalizedPhone,
        days_overdue: 0,
        channel_mode: 'test',
        status: 'erro',
        message_preview: sampleMessage.slice(0, 400),
        error_message: 'Falha ao ler token criptografado.',
        created_at: nowIso,
      },
    };
  }

  try {
    const result = await postWebhookJson({
      webhookUrl: params.credentials.webhookUrl ?? '',
      token,
      fetchFn: params.fetchFn,
      lookupFn: params.lookupFn,
      payload: {
        event: 'credicell.whatsapp.test',
        storeName: params.storeName,
        phone: normalizedPhone,
        message: sampleMessage,
        sentAt: nowIso,
      },
    });

    if (!result.ok) {
      return {
        ok: false,
        message: `O webhook respondeu com status ${result.status}: ${result.detail}`,
        log: {
          installment_id: 0,
          contract_code: 'TESTE',
          client_name: 'Teste de Conexão',
          phone: normalizedPhone,
          days_overdue: 0,
          channel_mode: 'test',
          status: 'erro',
          message_preview: sampleMessage.slice(0, 400),
          error_message: `HTTP ${result.status}: ${result.detail}`.slice(0, 280),
          created_at: nowIso,
        },
      };
    }

    return {
      ok: true,
      message: `Webhook respondeu com sucesso (HTTP ${result.status}) para +${normalizedPhone}.`,
      log: {
        installment_id: 0,
        contract_code: 'TESTE',
        client_name: 'Teste de Conexão',
        phone: normalizedPhone,
        days_overdue: 0,
        channel_mode: 'test',
        status: 'enviado',
        message_preview: sampleMessage.slice(0, 400),
        error_message: null,
        created_at: nowIso,
      },
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Erro ao conectar ao webhook HTTPS.';
    return {
      ok: false,
      message: msg,
      log: {
        installment_id: 0,
        contract_code: 'TESTE',
        client_name: 'Teste de Conexão',
        phone: normalizedPhone,
        days_overdue: 0,
        channel_mode: 'test',
        status: 'erro',
        message_preview: sampleMessage.slice(0, 400),
        error_message: msg.slice(0, 280),
        created_at: nowIso,
      },
    };
  }
}

export async function dispatchOverdueWhatsappBatch(params: {
  storeName: string;
  countryCode?: string;
  credentials: WhatsappWebhookCredentials;
  items: WhatsappOverdueItemInput[];
  fetchFn?: FetchLike;
  lookupFn?: LookupLike;
}): Promise<{
  sentCount: number;
  failedCount: number;
  logs: Array<Omit<WhatsappDispatchLogItem, 'id'>>;
}> {
  const safeItems = params.items.slice(0, 200);
  const webhookUrl = params.credentials.webhookUrl ?? '';
  const token = resolveBearerToken(params.credentials);

  if (params.credentials.encryptedToken && !params.credentials.token && !token) {
    throw new Error('Token do webhook indisponível. Regrave as credenciais do webhook em Configurações.');
  }

  // Validate webhook URL once before iterating batch
  await assertPublicDestination(webhookUrl, params.lookupFn);

  const logs: Array<Omit<WhatsappDispatchLogItem, 'id'>> = [];
  let sentCount = 0;
  let failedCount = 0;

  for (const item of safeItems) {
    const nowIso = new Date().toISOString();
    const cleanPhone =
      normalizePhoneForChannel(item.phone, 'whatsapp', params.countryCode ?? '55') ?? '';
    const cleanMsg = String(item.message ?? '').trim().slice(0, 1200);

    if (!cleanPhone || !cleanMsg) {
      failedCount++;
      logs.push({
        installment_id: Math.max(0, Math.trunc(Number(item.installmentId) || 0)),
        contract_code: String(item.contractCode ?? '').slice(0, 40) || 'CRD',
        client_name: String(item.clientName ?? 'Cliente').slice(0, 140),
        phone: String(item.phone ?? '—').slice(0, 30),
        days_overdue: Math.max(0, Math.trunc(Number(item.daysOverdue) || 0)),
        channel_mode: 'webhook',
        status: 'erro',
        message_preview: cleanMsg.slice(0, 400) || '(mensagem vazia)',
        error_message: 'Telefone ou mensagem inválidos para disparo.',
        created_at: nowIso,
      });
      continue;
    }

    try {
      const result = await postWebhookJson({
        webhookUrl,
        token,
        fetchFn: params.fetchFn,
        lookupFn: params.lookupFn,
        payload: {
          event: 'credicell.whatsapp.overdue_reminder',
          storeName: params.storeName,
          installmentId: item.installmentId,
          contractCode: item.contractCode,
          clientName: item.clientName,
          phone: cleanPhone,
          daysOverdue: item.daysOverdue,
          amountRemaining: item.amountRemaining,
          dueDate: item.dueDate,
          message: cleanMsg,
          sentAt: nowIso,
        },
      });

      if (result.ok) {
        sentCount++;
        logs.push({
          installment_id: Math.max(0, Math.trunc(Number(item.installmentId) || 0)),
          contract_code: String(item.contractCode ?? '').slice(0, 40) || 'CRD',
          client_name: String(item.clientName ?? 'Cliente').slice(0, 140),
          phone: cleanPhone,
          days_overdue: Math.max(0, Math.trunc(Number(item.daysOverdue) || 0)),
          channel_mode: 'webhook',
          status: 'enviado',
          message_preview: cleanMsg.slice(0, 400),
          error_message: null,
          created_at: nowIso,
        });
      } else {
        failedCount++;
        logs.push({
          installment_id: Math.max(0, Math.trunc(Number(item.installmentId) || 0)),
          contract_code: String(item.contractCode ?? '').slice(0, 40) || 'CRD',
          client_name: String(item.clientName ?? 'Cliente').slice(0, 140),
          phone: cleanPhone,
          days_overdue: Math.max(0, Math.trunc(Number(item.daysOverdue) || 0)),
          channel_mode: 'webhook',
          status: 'erro',
          message_preview: cleanMsg.slice(0, 400),
          error_message: `HTTP ${result.status}: ${result.detail}`.slice(0, 280),
          created_at: nowIso,
        });
      }
    } catch (err) {
      failedCount++;
      logs.push({
        installment_id: Math.max(0, Math.trunc(Number(item.installmentId) || 0)),
        contract_code: String(item.contractCode ?? '').slice(0, 40) || 'CRD',
        client_name: String(item.clientName ?? 'Cliente').slice(0, 140),
        phone: cleanPhone,
        days_overdue: Math.max(0, Math.trunc(Number(item.daysOverdue) || 0)),
        channel_mode: 'webhook',
        status: 'erro',
        message_preview: cleanMsg.slice(0, 400),
        error_message: (err instanceof Error ? err.message : 'Falha na requisição ao webhook.').slice(0, 280),
        created_at: nowIso,
      });
    }
  }

  return { sentCount, failedCount, logs };
}
