import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'credicell-auth-test-'));
process.env.CREDICELL_DATA_DIR = tempDataDir;
delete process.env.ADMIN_PASSCODE;
delete process.env.ADMIN_RECOVERY_KEY;
delete process.env.SMTP_HOST;
delete process.env.SMTP_USER;
delete process.env.SMTP_PASS;

const { createApiApp } = await import('./app.js');
const { hashPassword } = await import('./auth.js');
const { ensureDbInitialized, getDb } = await import('./db.js');

let server: http.Server;
let baseUrl = '';
let currentToken = '';
let recoveryKey = '';

async function requestJson<T = Record<string, unknown>>(
  pathname: string,
  options: {
    method?: string;
    body?: unknown;
    token?: string;
  } = {},
): Promise<{ status: number; data: T }> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }

  const res = await fetch(`${baseUrl}${pathname}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const text = await res.text();
  const data = (text ? JSON.parse(text) : {}) as T;
  return { status: res.status, data };
}

before(async () => {
  await ensureDbInitialized();
  const app = createApiApp();
  server = http.createServer(app);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address();
  assert(addr && typeof addr === 'object');
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  fs.rmSync(tempDataDir, { recursive: true, force: true });
});

describe('Casos de Uso de Login, Cadastro Único por E-mail e Redefinição de Senha', () => {
  test('1. Primeiro acesso: rejeita dados inválidos e conclui cadastro único da loja por e-mail', async () => {
    const initialStatus = await requestJson<{
      configured: boolean;
      emailConfigured: boolean;
      maskedEmail: string;
    }>('/api/auth/status');
    assert.equal(initialStatus.status, 200);
    assert.equal(initialStatus.data.configured, false);
    assert.equal(initialStatus.data.emailConfigured, false);
    assert.equal(initialStatus.data.maskedEmail, '');

    const badEmail = await requestJson<{ error: string }>('/api/auth/setup', {
      method: 'POST',
      body: { storeName: 'Loja Teste', adminEmail: 'email-invalido', password: 'admin123' },
    });
    assert.equal(badEmail.status, 400);

    const shortPw = await requestJson<{ error: string }>('/api/auth/setup', {
      method: 'POST',
      body: { storeName: 'Loja Teste', adminEmail: 'loja@credicell.com.br', password: '123' },
    });
    assert.equal(shortPw.status, 400);

    const okSetup = await requestJson<{
      token: string;
      configured: boolean;
      emailConfigured: boolean;
      maskedEmail: string;
      storeName: string;
    }>('/api/auth/setup', {
      method: 'POST',
      body: {
        storeName: 'CrediCell Centro',
        adminEmail: '  Loja@CrediCell.COM.BR ',
        password: 'admin123',
      },
    });
    assert.equal(okSetup.status, 200);
    assert.ok(okSetup.data.token.includes('.'));
    assert.equal(okSetup.data.configured, true);
    assert.equal(okSetup.data.emailConfigured, true);
    assert.equal(okSetup.data.maskedEmail, 'lo***@credicell.com.br');
    assert.equal(okSetup.data.storeName, 'CrediCell Centro');
    currentToken = okSetup.data.token;

    // Sistema único não permite segundo cadastro inicial
    const secondSetup = await requestJson<{ error: string }>('/api/auth/setup', {
      method: 'POST',
      body: {
        storeName: 'Outra Loja',
        adminEmail: 'outra@credicell.com.br',
        password: 'outra123',
      },
    });
    assert.equal(secondSetup.status, 400);

    // Status público nunca expõe o e-mail completo antes do login
    const statusAfter = await requestJson<Record<string, unknown>>('/api/auth/status');
    assert.equal(statusAfter.status, 200);
    assert.equal(statusAfter.data.maskedEmail, 'lo***@credicell.com.br');
    assert.equal(JSON.stringify(statusAfter.data).includes('loja@credicell.com.br'), false);
  });

  test('2. Proteção de rotas: rejeita acesso sem token ou com token inválido e libera com token válido', async () => {
    for (const route of ['/api/dashboard', '/api/clients', '/api/products', '/api/account/email-settings']) {
      const noAuth = await requestJson(route);
      assert.equal(noAuth.status, 401, `${route} deve exigir autenticação`);

      const tamperedAuth = await requestJson(route, { token: `${currentToken}tamper` });
      assert.equal(tamperedAuth.status, 401, `${route} deve rejeitar token adulterado`);
    }

    const validAccount = await requestJson<{ adminEmail: string; storeName: string }>(
      '/api/account/email-settings',
      { token: currentToken },
    );
    assert.equal(validAccount.status, 200);
    assert.equal(validAccount.data.adminEmail, 'loja@credicell.com.br');
    assert.equal(validAccount.data.storeName, 'CrediCell Centro');
  });

  test('3. Login com e-mail e senha: valida credenciais, normaliza maiúsculas/espaços e bloqueia erros', async () => {
    const missingEmail = await requestJson('/api/auth/login', {
      method: 'POST',
      body: { password: 'admin123' },
    });
    assert.equal(missingEmail.status, 400);

    const missingPassword = await requestJson('/api/auth/login', {
      method: 'POST',
      body: { email: 'loja@credicell.com.br' },
    });
    assert.equal(missingPassword.status, 400);

    const wrongEmail = await requestJson('/api/auth/login', {
      method: 'POST',
      body: { email: 'intruso@credicell.com.br', password: 'admin123' },
    });
    assert.equal(wrongEmail.status, 401);

    const wrongPassword = await requestJson('/api/auth/login', {
      method: 'POST',
      body: { email: 'loja@credicell.com.br', password: 'errada' },
    });
    assert.equal(wrongPassword.status, 401);

    const validLogin = await requestJson<{ token: string; storeName: string }>('/api/auth/login', {
      method: 'POST',
      body: { email: '  LOJA@CrediCell.com.br ', password: 'admin123' },
    });
    assert.equal(validLogin.status, 200);
    assert.ok(validLogin.data.token.includes('.'));
    assert.equal(validLogin.data.storeName, 'CrediCell Centro');
    currentToken = validLogin.data.token;
  });

  test('4. Alteração de e-mail da conta única e troca de senha pelo painel de Configurações', async () => {
    const updateAccount = await requestJson<{
      ok: boolean;
      storeName: string;
      adminEmail: string;
    }>('/api/account/email-settings', {
      method: 'PUT',
      token: currentToken,
      body: {
        storeName: 'CrediCell Prime',
        adminEmail: 'novo@credicell.com.br',
        emailRealtimeEnabled: true,
      },
    });
    assert.equal(updateAccount.status, 200);
    assert.equal(updateAccount.data.storeName, 'CrediCell Prime');
    assert.equal(updateAccount.data.adminEmail, 'novo@credicell.com.br');

    // E-mail antigo deixa de autenticar; novo e-mail autentica
    const oldEmailLogin = await requestJson('/api/auth/login', {
      method: 'POST',
      body: { email: 'loja@credicell.com.br', password: 'admin123' },
    });
    assert.equal(oldEmailLogin.status, 401);

    const newEmailLogin = await requestJson<{ token: string }>('/api/auth/login', {
      method: 'POST',
      body: { email: 'novo@credicell.com.br', password: 'admin123' },
    });
    assert.equal(newEmailLogin.status, 200);
    currentToken = newEmailLogin.data.token;

    // Troca de senha rejeita senha atual incorreta
    const badChange = await requestJson('/api/auth/change-password', {
      method: 'POST',
      token: currentToken,
      body: { currentPassword: 'errada', newPassword: 'senha456' },
    });
    assert.equal(badChange.status, 401);

    // Troca de senha válida atualiza credencial
    const okChange = await requestJson<{ ok: boolean }>('/api/auth/change-password', {
      method: 'POST',
      token: currentToken,
      body: { currentPassword: 'admin123', newPassword: 'senha456', storeName: 'CrediCell Prime' },
    });
    assert.equal(okChange.status, 200);
    assert.equal(okChange.data.ok, true);

    const oldPwLogin = await requestJson('/api/auth/login', {
      method: 'POST',
      body: { email: 'novo@credicell.com.br', password: 'admin123' },
    });
    assert.equal(oldPwLogin.status, 401);

    const newPwLogin = await requestJson<{ token: string }>('/api/auth/login', {
      method: 'POST',
      body: { email: 'novo@credicell.com.br', password: 'senha456' },
    });
    assert.equal(newPwLogin.status, 200);
    currentToken = newPwLogin.data.token;
  });

  test('5. Refazer senha no menu inicial: via senha atual e via chave de recuperação', async () => {
    // 5a. Redefinição via senha atual
    const wrongCurrent = await requestJson('/api/auth/reset-password', {
      method: 'POST',
      body: { currentPassword: 'errada', newPassword: 'nova789' },
    });
    assert.equal(wrongCurrent.status, 401);

    const resetByCurrent = await requestJson<{ token: string }>('/api/auth/reset-password', {
      method: 'POST',
      body: { currentPassword: 'senha456', newPassword: 'nova789' },
    });
    assert.equal(resetByCurrent.status, 200);
    assert.ok(resetByCurrent.data.token.includes('.'));
    currentToken = resetByCurrent.data.token;

    // 5b. Geração de chave de recuperação e redefinição por chave
    const genKey = await requestJson<{ recoveryKey: string }>('/api/auth/recovery-key', {
      method: 'POST',
      token: currentToken,
    });
    assert.equal(genKey.status, 200);
    assert.match(genKey.data.recoveryKey, /^CRED-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}$/);
    recoveryKey = genKey.data.recoveryKey;

    const wrongKey = await requestJson('/api/auth/reset-password', {
      method: 'POST',
      body: { recoveryKey: 'CRED-0000-0000-0000', newPassword: 'chave999' },
    });
    assert.equal(wrongKey.status, 401);

    const resetByKey = await requestJson<{ token: string }>('/api/auth/reset-password', {
      method: 'POST',
      body: { recoveryKey: recoveryKey.toLowerCase(), newPassword: 'chave999' },
    });
    assert.equal(resetByKey.status, 200);
    assert.ok(resetByKey.data.token.includes('.'));
    currentToken = resetByKey.data.token;

    const verifyKeyLogin = await requestJson('/api/auth/login', {
      method: 'POST',
      body: { email: 'novo@credicell.com.br', password: 'chave999' },
    });
    assert.equal(verifyKeyLogin.status, 200);
  });

  test('6. Refazer senha por código de e-mail (OTP): exige SMTP no envio, bloqueia expirado/tentativas e invalida reuso', async () => {
    // Sem SMTP configurado, solicitação de código orienta o usuário com HTTP 400
    const noSmtpRequest = await requestJson<{ error: string }>('/api/auth/request-email-code', {
      method: 'POST',
      body: { email: 'novo@credicell.com.br' },
    });
    assert.equal(noSmtpRequest.status, 400);

    const db = getDb();

    // Código expirado deve ser rejeitado
    db.prepare(
      `UPDATE admin_config
       SET email_reset_hash = ?, email_reset_expires_at = ?, email_reset_attempts = 0
       WHERE id = 1`,
    ).run(hashPassword('123456'), new Date(Date.now() - 60_000).toISOString());

    const expiredReset = await requestJson('/api/auth/reset-password', {
      method: 'POST',
      body: { email: 'novo@credicell.com.br', emailCode: '123456', newPassword: 'otp888' },
    });
    assert.equal(expiredReset.status, 401);

    // Código válido na janela de 15 min: testa limite de 5 tentativas erradas
    db.prepare(
      `UPDATE admin_config
       SET email_reset_hash = ?, email_reset_expires_at = ?, email_reset_attempts = 0
       WHERE id = 1`,
    ).run(hashPassword('654321'), new Date(Date.now() + 10 * 60_000).toISOString());

    const wrongEmailOtp = await requestJson('/api/auth/reset-password', {
      method: 'POST',
      body: { email: 'outro@credicell.com.br', emailCode: '654321', newPassword: 'otp888' },
    });
    assert.equal(wrongEmailOtp.status, 401);

    for (let i = 0; i < 5; i += 1) {
      const badCode = await requestJson('/api/auth/reset-password', {
        method: 'POST',
        body: { email: 'novo@credicell.com.br', emailCode: '000000', newPassword: 'otp888' },
      });
      assert.equal(badCode.status, 401);
    }

    const lockedAfterFive = await requestJson('/api/auth/reset-password', {
      method: 'POST',
      body: { email: 'novo@credicell.com.br', emailCode: '654321', newPassword: 'otp888' },
    });
    assert.equal(lockedAfterFive.status, 429);

    // Novo código válido redefine senha e limpa OTP para impedir reutilização
    db.prepare(
      `UPDATE admin_config
       SET email_reset_hash = ?, email_reset_expires_at = ?, email_reset_attempts = 0
       WHERE id = 1`,
    ).run(hashPassword('778899'), new Date(Date.now() + 10 * 60_000).toISOString());

    const okOtpReset = await requestJson<{ token: string }>('/api/auth/reset-password', {
      method: 'POST',
      body: { email: 'novo@credicell.com.br', emailCode: '778899', newPassword: 'otp888' },
    });
    assert.equal(okOtpReset.status, 200);
    assert.ok(okOtpReset.data.token.includes('.'));

    const replayOtp = await requestJson('/api/auth/reset-password', {
      method: 'POST',
      body: { email: 'novo@credicell.com.br', emailCode: '778899', newPassword: 'otp999' },
    });
    assert.equal(replayOtp.status, 401);

    const loginWithOtpPw = await requestJson('/api/auth/login', {
      method: 'POST',
      body: { email: 'novo@credicell.com.br', password: 'otp888' },
    });
    assert.equal(loginWithOtpPw.status, 200);
  });

  test('7. Modo gerenciado por ADMIN_PASSCODE no ambiente sobrescreve banco e bloqueia alterações', async () => {
    process.env.ADMIN_PASSCODE = 'env-secreta-99';
    try {
      const envStatus = await requestJson<{
        configured: boolean;
        envManaged: boolean;
        emailConfigured: boolean;
      }>('/api/auth/status');
      assert.equal(envStatus.status, 200);
      assert.equal(envStatus.data.configured, true);
      assert.equal(envStatus.data.envManaged, true);
      assert.equal(envStatus.data.emailConfigured, false);

      const wrongEnvLogin = await requestJson('/api/auth/login', {
        method: 'POST',
        body: { password: 'otp888' },
      });
      assert.equal(wrongEnvLogin.status, 401);

      const okEnvLogin = await requestJson<{ token: string }>('/api/auth/login', {
        method: 'POST',
        body: { password: 'env-secreta-99' },
      });
      assert.equal(okEnvLogin.status, 200);
      assert.ok(okEnvLogin.data.token.includes('.'));

      const blockedReset = await requestJson('/api/auth/reset-password', {
        method: 'POST',
        body: { currentPassword: 'env-secreta-99', newPassword: 'outra' },
      });
      assert.equal(blockedReset.status, 400);
    } finally {
      delete process.env.ADMIN_PASSCODE;
    }
  });

  test('8. Configurações (/api/security/smtp) e estabilidade da chave de sessão em ambiente serverless', async () => {
    const { getSigningKey } = await import('./secrets.js');

    // Sem autenticação, rotas SMTP devem retornar 401
    const unauthGet = await requestJson('/api/security/smtp');
    assert.equal(unauthGet.status, 401);

    const unauthPut = await requestJson('/api/security/smtp', {
      method: 'PUT',
      body: { host: 'smtp.gmail.com', port: 465, user: 'loja@gmail.com' },
    });
    assert.equal(unauthPut.status, 401);

    // Faz login com a conta atual para obter token válido
    const loginRes = await requestJson<{ token: string }>('/api/auth/login', {
      method: 'POST',
      body: { email: 'novo@credicell.com.br', password: 'otp888' },
    });
    assert.equal(loginRes.status, 200);
    currentToken = loginRes.data.token;

    // GET inicial não expõe senha e mostra estado não configurado
    const initialSmtp = await requestJson<{
      host: string;
      port: number;
      hasPassword: boolean;
      configured: boolean;
      smtp_pass_enc?: string;
    }>('/api/security/smtp', { token: currentToken });
    assert.equal(initialSmtp.status, 200);
    assert.equal(initialSmtp.data.hasPassword, false);
    assert.equal(initialSmtp.data.configured, false);
    assert.equal(initialSmtp.data.smtp_pass_enc, undefined);

    // Validação de porta inválida (400)
    const badPort = await requestJson('/api/security/smtp', {
      method: 'PUT',
      token: currentToken,
      body: { host: 'smtp.gmail.com', port: 99999, secure: true, user: 'loja@gmail.com' },
    });
    assert.equal(badPort.status, 400);

    // Salva credenciais SMTP com senha criptografada em repouso
    const saveSmtp = await requestJson<{
      ok: boolean;
      host: string;
      port: number;
      secure: boolean;
      user: string;
      from: string;
      hasPassword: boolean;
      configured: boolean;
    }>('/api/security/smtp', {
      method: 'PUT',
      token: currentToken,
      body: {
        host: '127.0.0.1',
        port: 1,
        secure: false,
        user: 'loja@credicell.com.br',
        password: 'smtp-app-password-secreta',
        from: 'CrediCell <loja@credicell.com.br>',
      },
    });
    assert.equal(saveSmtp.status, 200);
    assert.equal(saveSmtp.data.ok, true);
    assert.equal(saveSmtp.data.hasPassword, true);
    assert.equal(saveSmtp.data.configured, true);

    // Reenvio sem informar senha preserva hasPassword=true e nunca vaza senha
    const updateWithoutPw = await requestJson<{
      hasPassword: boolean;
      from: string;
      password?: string;
    }>('/api/security/smtp', {
      method: 'PUT',
      token: currentToken,
      body: {
        host: '127.0.0.1',
        port: 1,
        secure: false,
        user: 'loja@credicell.com.br',
        from: 'CrediCell Alertas <loja@credicell.com.br>',
      },
    });
    assert.equal(updateWithoutPw.status, 200);
    assert.equal(updateWithoutPw.data.hasPassword, true);
    assert.equal(updateWithoutPw.data.from, 'CrediCell Alertas <loja@credicell.com.br>');
    assert.equal(updateWithoutPw.data.password, undefined);

    // Teste com destinatário inválido retorna 400
    const badRecipient = await requestJson<{ ok: boolean }>('/api/security/smtp/test', {
      method: 'POST',
      token: currentToken,
      body: { to: 'invalido' },
    });
    assert.equal(badRecipient.status, 400);

    // Teste contra porta local fechada registra erro no email_logs e auditoria
    const testFail = await requestJson<{
      ok: boolean;
      log: { id: number; status: string; recipient: string; error_message: string };
    }>('/api/security/smtp/test', {
      method: 'POST',
      token: currentToken,
      body: { to: 'admin@credicell.com.br' },
    });
    assert.equal(testFail.status, 200);
    assert.equal(testFail.data.ok, false);
    assert.equal(testFail.data.log.status, 'erro');
    assert.equal(testFail.data.log.recipient, 'admin@credicell.com.br');
    assert.ok(testFail.data.log.id > 0);
    assert.ok(testFail.data.log.error_message.length > 0);

    // Garante que instâncias serverless na Vercel derivam a mesma chave HMAC entre lambdas
    const prevVercel = process.env.VERCEL;
    const prevProj = process.env.VERCEL_PROJECT_ID;
    const prevSession = process.env.SESSION_SECRET;
    try {
      delete process.env.SESSION_SECRET;
      process.env.VERCEL = '1';
      process.env.VERCEL_PROJECT_ID = 'prj_credicell_test';
      const keyLambdaA = getSigningKey();
      const keyLambdaB = getSigningKey();
      assert.equal(Buffer.compare(keyLambdaA, keyLambdaB), 0);
    } finally {
      if (prevVercel === undefined) delete process.env.VERCEL;
      else process.env.VERCEL = prevVercel;
      if (prevProj === undefined) delete process.env.VERCEL_PROJECT_ID;
      else process.env.VERCEL_PROJECT_ID = prevProj;
      if (prevSession === undefined) delete process.env.SESSION_SECRET;
      else process.env.SESSION_SECRET = prevSession;
    }
  });

  test('9. Sessão persistente em cookie HttpOnly, logout, CSRF e recuperação automática em ambiente serverless após fechar o site', async () => {
    // 1. Login emite cookies HttpOnly credicell_session e credicell_vault
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'CrediCell-SPA' },
      body: JSON.stringify({ email: 'novo@credicell.com.br', password: 'otp888' }),
    });
    assert.equal(loginRes.status, 200);
    const setCookies = loginRes.headers.getSetCookie();
    const sessionPair = setCookies.find((c) => c.startsWith('credicell_session='))?.split(';')[0] ?? '';
    const vaultPair = setCookies.find((c) => c.startsWith('credicell_vault='))?.split(';')[0] ?? '';
    assert.ok(sessionPair.includes('='), 'Cookie credicell_session deve ser emitido');
    assert.ok(vaultPair.includes('='), 'Cookie credicell_vault deve ser emitido');
    assert.ok(setCookies.some((c) => c.includes('HttpOnly')));

    // 2. Ao reabrir o site com apenas os cookies (sem Bearer token), usuário continua autenticado
    const statusWithCookie = await fetch(`${baseUrl}/api/auth/status`, {
      headers: { Cookie: `${sessionPair}; ${vaultPair}` },
    });
    assert.equal(statusWithCookie.status, 200);
    const statusJson = (await statusWithCookie.json()) as { configured: boolean; authenticated: boolean };
    assert.equal(statusJson.configured, true);
    assert.equal(statusJson.authenticated, true);

    const dashWithCookie = await fetch(`${baseUrl}/api/dashboard`, {
      headers: { Cookie: `${sessionPair}; ${vaultPair}` },
    });
    assert.equal(dashWithCookie.status, 200);

    // 3. Mutação via cookie sem X-Requested-With nem Origin correspondente é bloqueada (403 CSRF)
    const csrfBlocked = await fetch(`${baseUrl}/api/backup/snapshot`, {
      method: 'POST',
      headers: { Cookie: sessionPair },
    });
    assert.equal(csrfBlocked.status, 403);

    const csrfAllowed = await fetch(`${baseUrl}/api/backup/snapshot`, {
      method: 'POST',
      headers: { Cookie: sessionPair, 'X-Requested-With': 'CrediCell-SPA' },
    });
    assert.equal(csrfAllowed.status, 201);

    // 4. Logout limpa credicell_session e preserva credicell_vault
    const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Cookie: `${sessionPair}; ${vaultPair}`, 'X-Requested-With': 'CrediCell-SPA' },
    });
    assert.equal(logoutRes.status, 200);
    const logoutCookies = logoutRes.headers.getSetCookie();
    assert.ok(logoutCookies.some((c) => c.startsWith('credicell_session=;') && c.includes('Max-Age=0')));

    // 5. Simula cold start serverless (/tmp SQLite vazio) enviando apenas credicell_vault após sair do sistema
    const db = getDb();
    db.prepare('DELETE FROM admin_config WHERE id = 1').run();
    process.env.CREDICELL_ENABLE_VAULT_RESTORE = '1';
    try {
      const statusAfterColdStart = await fetch(`${baseUrl}/api/auth/status`, {
        headers: { Cookie: vaultPair },
      });
      assert.equal(statusAfterColdStart.status, 200);
      const restoredStatus = (await statusAfterColdStart.json()) as {
        configured: boolean;
        emailConfigured: boolean;
        authenticated: boolean;
      };
      assert.equal(restoredStatus.configured, true);
      assert.equal(restoredStatus.emailConfigured, true);
      assert.equal(restoredStatus.authenticated, false);

      // Login volta a funcionar normalmente com e-mail e senha mesmo após /tmp zerado
      const loginAfterRestore = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'CrediCell-SPA',
          Cookie: vaultPair,
        },
        body: JSON.stringify({ email: 'novo@credicell.com.br', password: 'otp888' }),
      });
      assert.equal(loginAfterRestore.status, 200);
    } finally {
      delete process.env.CREDICELL_ENABLE_VAULT_RESTORE;
    }
  });
});
