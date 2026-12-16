import type { IncomingHttpHeaders } from 'node:http';

export const SESSION_COOKIE_NAME = 'credicell_session';
export const VAULT_COOKIE_NAME = 'credicell_vault';
export const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 30; // 30 dias
export const SESSION_TTL_SECONDS = Math.floor(SESSION_TTL_MS / 1000);
export const VAULT_TTL_SECONDS = 60 * 60 * 24 * 365; // 365 dias

export function parseCookieHeader(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;

  for (const part of cookieHeader.split(';')) {
    const eqIndex = part.indexOf('=');
    if (eqIndex <= 0) continue;
    const rawKey = part.slice(0, eqIndex).trim();
    const rawValue = part.slice(eqIndex + 1).trim();
    if (!rawKey) continue;
    try {
      result[rawKey] = decodeURIComponent(rawValue);
    } catch {
      result[rawKey] = rawValue;
    }
  }
  return result;
}

export function isHttpsRequest(req: {
  secure?: boolean;
  headers?: IncomingHttpHeaders;
}): boolean {
  if (req.secure) return true;
  const forwardedProto = req.headers?.['x-forwarded-proto'];
  const protoStr = Array.isArray(forwardedProto) ? forwardedProto[0] : forwardedProto;
  if (protoStr) {
    const first = protoStr.split(',')[0]?.trim().toLowerCase();
    if (first === 'https') return true;
  }
  return false;
}

export function buildCookieString(
  name: string,
  value: string,
  options: { maxAgeSeconds: number; secureSameSiteNone: boolean },
): string {
  const encodedVal = encodeURIComponent(value);
  const parts = [
    `${name}=${encodedVal}`,
    'Path=/',
    `Max-Age=${Math.max(0, Math.floor(options.maxAgeSeconds))}`,
    'HttpOnly',
  ];

  if (options.secureSameSiteNone) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }

  return parts.join('; ');
}

function extractHostFromUrl(rawUrl: string | undefined): string | null {
  if (!rawUrl) return null;
  try {
    return new URL(rawUrl).host.toLowerCase();
  } catch {
    return null;
  }
}

export function validateCookieMutationCsrf(req: {
  method: string;
  headers: IncomingHttpHeaders;
}): boolean {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return true;
  }

  const customHeader = req.headers['x-requested-with'];
  const headerVal = Array.isArray(customHeader) ? customHeader[0] : customHeader;
  if (headerVal && headerVal.trim() === 'CrediCell-SPA') {
    return true;
  }

  const rawFwdHost = req.headers['x-forwarded-host'];
  const fwdHost = Array.isArray(rawFwdHost) ? rawFwdHost[0] : rawFwdHost;
  const rawHost = req.headers.host;
  const host = (fwdHost?.split(',')[0] ?? rawHost ?? '').trim().toLowerCase();
  if (!host) return false;

  const rawOrigin = req.headers.origin;
  const originStr = Array.isArray(rawOrigin) ? rawOrigin[0] : rawOrigin;
  const originHost = extractHostFromUrl(originStr);
  if (originHost && originHost === host) {
    return true;
  }

  const rawReferer = req.headers.referer;
  const refererStr = Array.isArray(rawReferer) ? rawReferer[0] : rawReferer;
  const refererHost = extractHostFromUrl(refererStr);
  if (refererHost && refererHost === host) {
    return true;
  }

  return false;
}
