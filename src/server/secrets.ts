import crypto from 'node:crypto';
import { getDb } from './db.js';

const RUNTIME_SECRET = crypto.randomBytes(32);

export function getSigningKey(): Buffer {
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

function getCipherKey(): Buffer {
  return crypto
    .createHash('sha256')
    .update(Buffer.concat([getSigningKey(), Buffer.from('credicell-smtp-aes-v1', 'utf8')]))
    .digest();
}

export function encryptSecret(plaintext: string): string {
  const clean = plaintext.trim();
  if (!clean) return '';
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getCipherKey(), iv);
  const encrypted = Buffer.concat([cipher.update(clean, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

export function decryptSecret(encoded: string | null | undefined): string {
  if (!encoded) return '';
  const parts = encoded.split('.');
  if (parts.length !== 3) return '';
  const [ivB64, tagB64, dataB64] = parts;
  if (!ivB64 || !tagB64 || !dataB64) return '';
  try {
    const iv = Buffer.from(ivB64, 'base64url');
    const tag = Buffer.from(tagB64, 'base64url');
    const data = Buffer.from(dataB64, 'base64url');
    const decipher = crypto.createDecipheriv('aes-256-gcm', getCipherKey(), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}
