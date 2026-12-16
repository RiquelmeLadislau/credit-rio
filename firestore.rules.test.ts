import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

/**
 * Security Rules Structural & "Dirty Dozen" Invariant Verification
 * Verifies that firestore.rules enforces every security invariant from security_spec.md.
 */
const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
const blueprintPath = path.resolve(process.cwd(), 'firebase-blueprint.json');
const rulesText = fs.readFileSync(rulesPath, 'utf8');
const blueprint = JSON.parse(fs.readFileSync(blueprintPath, 'utf8')) as {
  entities: Record<string, unknown>;
  firestore: Record<string, unknown>;
};

test('firestore.rules starts with rules_version = 2 and global default-deny catch-all', () => {
  assert.match(rulesText, /^rules_version\s*=\s*'2';/);
  assert.match(rulesText, /match\s+\/\{document=\*\*\}\s*\{\s*allow\s+read,\s*write:\s*if\s+false;\s*\}/);
});

test('every collection in firebase-blueprint.json has an explicit match block in firestore.rules', () => {
  const expectedMatches = [
    'match /stores/{storeUid}',
    'match /private/smtp',
    'match /devices/{deviceId}',
    'match /products/{productId}',
    'match /clients/{clientId}',
    'match /contracts/{contractId}',
    'match /installments/{installmentId}',
    'match /payments/{paymentId}',
    'match /auditLogs/{logId}',
    'match /emailLogs/{emailLogId}',
    'match /private/whatsappAutomation',
    'match /whatsappLogs/{whatsappLogId}',
  ];
  assert.equal(Object.keys(blueprint.firestore).length, expectedMatches.length);
  for (const snippet of expectedMatches) {
    assert.ok(rulesText.includes(snippet), `Missing rules block: ${snippet}`);
  }
});

test('Dirty Dozen 1-2: strict ownerUid match and email_verified == true enforced', () => {
  assert.ok(rulesText.includes('request.auth.token.email_verified == true'));
  assert.ok(rulesText.includes('isVerified() && request.auth.uid == storeUid'));
  assert.ok(rulesText.includes('data.ownerUid == storeUid'));
  assert.ok(rulesText.includes('data.ownerUid == request.auth.uid'));
});

test('Dirty Dozen 3-6: strict hasAll/hasOnly, isValidId regex, and request.time timestamp checks', () => {
  assert.ok(rulesText.includes("id.matches('^[a-zA-Z0-9_\\\\-]+$')"));
  assert.ok(rulesText.includes('incoming().createdAt == request.time'));
  assert.ok(rulesText.includes('incoming().updatedAt == request.time'));
  assert.ok(rulesText.includes('incoming().createdAt == existing().createdAt'));
  assert.ok(rulesText.includes('incoming().diff(existing()).affectedKeys().hasOnly('));
});

test('Dirty Dozen 7-12: referential atomicity, terminal state locking, immutability, and scoped lists', () => {
  assert.ok(rulesText.includes('getAfter(/databases/$(database)/documents/stores/$(storeUid)/devices/'));
  assert.ok(rulesText.includes('existsAfter(/databases/$(database)/documents/stores/$(storeUid)/contracts/'));
  assert.ok(rulesText.includes("existing().status != 'quitado'"));
  assert.ok(rulesText.includes("existing().status != 'paga'"));
  assert.ok(rulesText.includes('allow update, delete: if false;'));
  assert.ok(rulesText.includes('isValidWhatsappAutomation(incoming(), storeUid)'));
  assert.ok(rulesText.includes('isValidWhatsappLog(incoming(), storeUid)'));
  assert.ok(!/allow\s+(read|list)\s*:\s*if\s+isSignedIn\(\)\s*;/.test(rulesText));
});
