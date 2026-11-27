import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildEventEmailContent,
  DEFAULT_EMAIL_PREFS,
  escapeHtml,
  isValidEmail,
  maskEmail,
  normalizeEmail,
  parseEmailPrefs,
} from './emailAccount.js';

test('normalizeEmail and isValidEmail validate real email addresses cleanly', () => {
  assert.equal(normalizeEmail('  Loja@CrediCell.COM.BR '), 'loja@credicell.com.br');
  assert.equal(isValidEmail('loja@credicell.com.br'), true);
  assert.equal(isValidEmail('a@b.co'), true);
  assert.equal(isValidEmail('sem-arroba.com'), false);
  assert.equal(isValidEmail('loja@localhost'), false);
  assert.equal(isValidEmail(''), false);
});

test('maskEmail hides local characters while keeping domain legible', () => {
  assert.equal(maskEmail('raykakak42@gmail.com'), 'ra***@gmail.com');
  assert.equal(maskEmail('a@loja.com'), 'a***@loja.com');
  assert.equal(maskEmail('invalido'), '');
});

test('escapeHtml neutralizes HTML injection characters', () => {
  assert.equal(
    escapeHtml('<script>alert("xss")</script> & \'test\''),
    '&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt; &amp; &#39;test&#39;',
  );
});

test('parseEmailPrefs falls back safely on malformed JSON and merges partial overrides', () => {
  assert.deepEqual(parseEmailPrefs(null), DEFAULT_EMAIL_PREFS);
  assert.deepEqual(parseEmailPrefs('{broken'), DEFAULT_EMAIL_PREFS);
  assert.deepEqual(parseEmailPrefs(JSON.stringify({ sales: false, clientReceipts: true })), {
    ...DEFAULT_EMAIL_PREFS,
    sales: false,
    clientReceipts: true,
  });
});

test('buildEventEmailContent creates subject, text, and escaped HTML body', () => {
  const result = buildEventEmailContent({
    storeName: 'CrediCell <Loja>',
    eventType: 'sale',
    title: 'Nova Venda Realizada',
    summary: 'Contrato emitido para <Ana>.',
    rows: [{ label: 'Valor', value: 'R$ 1.200,00' }],
    footerNote: 'Enviado em tempo real.',
  });

  assert.equal(result.subject, '[CrediCell <Loja>] Nova Venda Realizada');
  assert.match(result.text, /Valor: R\$ 1\.200,00/);
  assert.match(result.html, /&lt;Ana&gt;/);
  assert.equal(result.html.includes('<Ana>'), false);
});
