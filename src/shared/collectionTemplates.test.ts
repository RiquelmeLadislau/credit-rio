import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSmsBillingUrl,
  buildWhatsAppBillingUrl,
  computeDaysOverdue,
  countSmsSegments,
  createDefaultCollectionTemplates,
  inferCollectionScenario,
  MAX_SMS_TEMPLATE_LENGTH,
  normalizePhoneForChannel,
  parseCollectionTemplates,
  renderCollectionMessage,
  validateCollectionTemplatesPayload,
} from './collectionTemplates.js';

test('parseCollectionTemplates falls back cleanly on malformed JSON and preserves valid fields', () => {
  const fallback = parseCollectionTemplates('{invalido', 'Loja Teste');
  assert.equal(fallback.whatsappEnabled, true);
  assert.equal(fallback.countryCode, '55');
  assert.equal(fallback.signature, 'Equipe Loja Teste');

  const partial = parseCollectionTemplates(
    JSON.stringify({
      whatsappEnabled: false,
      countryCode: '+55 ',
      daysBeforeDue: 5,
      pixKey: 'pix@loja.com',
      whatsapp: { overdue: 'Parcela {{parcela}} vencida!' },
    }),
    'Loja Teste',
  );
  assert.equal(partial.whatsappEnabled, false);
  assert.equal(partial.smsEnabled, true);
  assert.equal(partial.countryCode, '55');
  assert.equal(partial.daysBeforeDue, 5);
  assert.equal(partial.pixKey, 'pix@loja.com');
  assert.equal(partial.whatsapp.overdue, 'Parcela {{parcela}} vencida!');
  assert.ok(partial.whatsapp.upcoming.includes('{{cliente}}'));
});

test('validateCollectionTemplatesPayload rejects invalid DDI, daysBeforeDue, empty or oversized templates', () => {
  const base = createDefaultCollectionTemplates('CrediCell');

  assert.throws(() =>
    validateCollectionTemplatesPayload({ ...base, countryCode: 'abc' }, 'CrediCell'),
  );
  assert.throws(() =>
    validateCollectionTemplatesPayload({ ...base, daysBeforeDue: 45 }, 'CrediCell'),
  );
  assert.throws(() =>
    validateCollectionTemplatesPayload(
      { ...base, whatsapp: { ...base.whatsapp, upcoming: '   ' } },
      'CrediCell',
    ),
  );
  assert.throws(() =>
    validateCollectionTemplatesPayload(
      { ...base, sms: { ...base.sms, overdue: 'x'.repeat(MAX_SMS_TEMPLATE_LENGTH + 1) } },
      'CrediCell',
    ),
  );

  const valid = validateCollectionTemplatesPayload(
    { ...base, countryCode: '+55', pixKey: ' 11999998888 ', daysBeforeDue: 2 },
    'CrediCell',
  );
  assert.equal(valid.countryCode, '55');
  assert.equal(valid.pixKey, '11999998888');
  assert.equal(valid.daysBeforeDue, 2);
});

test('renderCollectionMessage replaces all tokens cleanly and respects includeDeviceDetails flag', () => {
  const rendered = renderCollectionMessage(
    'Olá {{cliente}}, parcela {{parcela}} ({{aparelho}}) de {{valor}} ({{dias_atraso}}) - PIX {{pix}} / {{assinatura}}',
    {
      clientName: 'Carlos Eduardo',
      amountFormatted: 'R$ 320,00',
      dueDateFormatted: '10/12/2026',
      installmentLabel: '2/6',
      contractCode: 'CRD-2026-0002',
      deviceName: 'Galaxy S24',
      daysOverdue: 3,
      storeName: 'CrediCell',
      pixKey: 'cnpj@credicell.com',
      signature: 'Equipe CrediCell',
      includeDeviceDetails: true,
    },
  );
  assert.equal(
    rendered,
    'Olá Carlos Eduardo, parcela 2/6 (Galaxy S24) de R$ 320,00 (3 dias em atraso) - PIX cnpj@credicell.com / Equipe CrediCell',
  );

  const maskedDevice = renderCollectionMessage('Item: {{aparelho}} | PIX: {{pix}}', {
    clientName: 'Ana',
    amountFormatted: 'R$ 100,00',
    dueDateFormatted: '16/12/2026',
    installmentLabel: '1/1',
    contractCode: 'CRD-1',
    deviceName: 'iPhone 15',
    daysOverdue: 0,
    storeName: 'CrediCell',
    includeDeviceDetails: false,
  });
  assert.equal(maskedDevice, 'Item: compra na loja | PIX: Solicitar chave PIX nesta conversa');
});

test('countSmsSegments accurately detects GSM-7 vs Unicode and multi-part counts', () => {
  const gsmShort = countSmsSegments('CrediCell: Sua parcela vence hoje. PIX: loja@pix.br');
  assert.equal(gsmShort.encoding, 'GSM-7');
  assert.equal(gsmShort.segments, 1);
  assert.equal(gsmShort.perSegmentLimit, 160);

  const gsmLong = countSmsSegments('A'.repeat(161));
  assert.equal(gsmLong.encoding, 'GSM-7');
  assert.equal(gsmLong.segments, 2);
  assert.equal(gsmLong.perSegmentLimit, 153);

  const unicodeMsg = countSmsSegments('Olá Maria, sua parcela está vencida!');
  assert.equal(unicodeMsg.encoding, 'Unicode');
  assert.equal(unicodeMsg.segments, 1);
  assert.equal(unicodeMsg.perSegmentLimit, 70);
});

test('phone normalization and billing URLs build valid wa.me and sms: links and reject bad numbers', () => {
  assert.equal(normalizePhoneForChannel('(11) 99999-8888', 'whatsapp', '55'), '5511999998888');
  assert.equal(normalizePhoneForChannel('011999998888', 'whatsapp', '55'), '5511999998888');
  assert.equal(normalizePhoneForChannel('5511999998888', 'whatsapp', '55'), '5511999998888');
  assert.equal(normalizePhoneForChannel('12345', 'whatsapp', '55'), null);

  const wa = buildWhatsAppBillingUrl('(11) 99999-8888', 'Olá Maria!', '55');
  assert.equal(wa, 'https://wa.me/5511999998888?text=Ol%C3%A1%20Maria!');

  const sms = buildSmsBillingUrl('(11) 99999-8888', 'Parcela em aberto');
  assert.equal(sms, 'sms:11999998888?body=Parcela%20em%20aberto');
  assert.equal(buildSmsBillingUrl('999', 'Oi'), null);
});

test('computeDaysOverdue and inferCollectionScenario classify upcoming, dueToday, and overdue correctly', () => {
  assert.equal(inferCollectionScenario('2026-12-20', '2026-12-16'), 'upcoming');
  assert.equal(inferCollectionScenario('2026-12-16', '2026-12-16'), 'dueToday');
  assert.equal(inferCollectionScenario('2026-12-10', '2026-12-16'), 'overdue');
  assert.equal(computeDaysOverdue('2026-12-10', '2026-12-16'), 6);
  assert.equal(computeDaysOverdue('2026-12-20', '2026-12-16'), 0);
});
