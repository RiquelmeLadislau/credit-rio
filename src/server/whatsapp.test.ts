import assert from 'node:assert/strict';
import test from 'node:test';
import { encryptSecret } from './secrets';
import { dispatchOverdueWhatsappBatch, testWhatsappWebhookConnection } from './whatsapp';

const publicLookup = async () => [{ address: '93.184.216.34', family: 4 }];
const privateLookup = async () => [{ address: '192.168.1.50', family: 4 }];

test('testWhatsappWebhookConnection dispatches verified payload with decrypted bearer token', async () => {
  let capturedAuth = '';
  let capturedBody: Record<string, unknown> = {};
  const sealed = encryptSecret('whsec_secret_token_99');

  const result = await testWhatsappWebhookConnection({
    storeName: 'CrediCell Teste',
    testPhone: '(11) 99999-8888',
    credentials: {
      webhookUrl: 'https://hooks.credicell.com.br/wa',
      encryptedToken: sealed,
    },
    lookupFn: publicLookup,
    fetchFn: async (_url, init) => {
      const headers = (init.headers ?? {}) as Record<string, string>;
      capturedAuth = headers.Authorization ?? '';
      capturedBody = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>;
      return new Response(JSON.stringify({ accepted: true }), { status: 200 });
    },
  });

  assert.equal(result.ok, true);
  assert.equal(capturedAuth, 'Bearer whsec_secret_token_99');
  assert.equal(capturedBody.event, 'credicell.whatsapp.test');
  assert.equal(capturedBody.phone, '5511999998888');
  assert.equal(result.log.status, 'enviado');
});

test('testWhatsappWebhookConnection blocks DNS resolving to private IPs (SSRF)', async () => {
  const result = await testWhatsappWebhookConnection({
    storeName: 'CrediCell Teste',
    testPhone: '(11) 99999-8888',
    credentials: {
      webhookUrl: 'https://rebind.attacker.example/hook',
    },
    lookupFn: privateLookup,
    fetchFn: async () => {
      throw new Error('fetch should not be called for private IPs');
    },
  });

  assert.equal(result.ok, false);
  assert.equal(result.log.status, 'erro');
  assert.match(result.message, /IP privado/i);
});

test('dispatchOverdueWhatsappBatch sends eligible items and captures per-item HTTP results', async () => {
  let calls = 0;
  const result = await dispatchOverdueWhatsappBatch({
    storeName: 'CrediCell Loja',
    credentials: {
      webhookUrl: 'https://hooks.credicell.com.br/overdue',
      token: 'plain_runtime_tok',
    },
    lookupFn: publicLookup,
    items: [
      {
        installmentId: 101,
        contractCode: 'CRD-001',
        clientName: 'Maria Silva',
        phone: '(11) 91234-5678',
        daysOverdue: 4,
        amountRemaining: 350,
        dueDate: '2026-12-12',
        message: 'Olá Maria, sua parcela está vencida.',
      },
      {
        installmentId: 102,
        contractCode: 'CRD-002',
        clientName: 'João Souza',
        phone: '(11) 98765-4321',
        daysOverdue: 7,
        amountRemaining: 420,
        dueDate: '2026-12-09',
        message: 'Olá João, regularize sua parcela.',
      },
    ],
    fetchFn: async () => {
      calls++;
      if (calls === 1) {
        return new Response('ok', { status: 202 });
      }
      return new Response('gateway unavailable', { status: 503 });
    },
  });

  assert.equal(result.sentCount, 1);
  assert.equal(result.failedCount, 1);
  assert.equal(result.logs.length, 2);
  assert.equal(result.logs[0]?.status, 'enviado');
  assert.equal(result.logs[0]?.installment_id, 101);
  assert.equal(result.logs[1]?.status, 'erro');
  assert.match(result.logs[1]?.error_message ?? '', /HTTP 503/);
});
