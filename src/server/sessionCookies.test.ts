import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCookieString,
  isHttpsRequest,
  parseCookieHeader,
  validateCookieMutationCsrf,
} from './sessionCookies.js';

test('parseCookieHeader extracts multiple cookies safely and handles malformed encodings', () => {
  const parsed = parseCookieHeader('credicell_session=abc.123; credicell_vault=xyz%2E456; bad=%E0%A4%A');
  assert.equal(parsed.credicell_session, 'abc.123');
  assert.equal(parsed.credicell_vault, 'xyz.456');
  assert.equal(parsed.bad, '%E0%A4%A');
  assert.deepEqual(parseCookieHeader(undefined), {});
});

test('isHttpsRequest detects TLS directly and via x-forwarded-proto', () => {
  assert.equal(isHttpsRequest({ secure: true, headers: {} }), true);
  assert.equal(isHttpsRequest({ secure: false, headers: { 'x-forwarded-proto': 'https, http' } }), true);
  assert.equal(isHttpsRequest({ secure: false, headers: { 'x-forwarded-proto': 'http' } }), false);
});

test('buildCookieString sets HttpOnly, SameSite=None, Secure, Partitioned on HTTPS and SameSite=Lax on HTTP', () => {
  const httpsCookie = buildCookieString('credicell_session', 'tok.1', {
    maxAgeSeconds: 3600,
    secureSameSiteNone: true,
  });
  assert.ok(httpsCookie.includes('HttpOnly'));
  assert.ok(httpsCookie.includes('Secure'));
  assert.ok(httpsCookie.includes('SameSite=None'));
  assert.ok(httpsCookie.includes('Partitioned'));
  assert.ok(httpsCookie.includes('Max-Age=3600'));

  const httpCookie = buildCookieString('credicell_session', 'tok.1', {
    maxAgeSeconds: 0,
    secureSameSiteNone: false,
  });
  assert.ok(httpCookie.includes('HttpOnly'));
  assert.ok(httpCookie.includes('SameSite=Lax'));
  assert.ok(httpCookie.includes('Max-Age=0'));
  assert.equal(httpCookie.includes('Secure'), false);
});

test('validateCookieMutationCsrf allows GET, X-Requested-With, or matching Origin/Host and blocks cross-origin POSTs', () => {
  assert.equal(validateCookieMutationCsrf({ method: 'GET', headers: {} }), true);
  assert.equal(
    validateCookieMutationCsrf({
      method: 'POST',
      headers: { 'x-requested-with': 'CrediCell-SPA', host: 'localhost:3000' },
    }),
    true,
  );
  assert.equal(
    validateCookieMutationCsrf({
      method: 'POST',
      headers: { origin: 'https://credit-rio.vercel.app', 'x-forwarded-host': 'credit-rio.vercel.app' },
    }),
    true,
  );
  assert.equal(
    validateCookieMutationCsrf({
      method: 'POST',
      headers: { origin: 'https://evil.example', host: 'credit-rio.vercel.app' },
    }),
    false,
  );
  assert.equal(
    validateCookieMutationCsrf({
      method: 'DELETE',
      headers: { host: 'credit-rio.vercel.app' },
    }),
    false,
  );
});
