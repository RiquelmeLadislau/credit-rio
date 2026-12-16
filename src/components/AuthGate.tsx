import { useEffect, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Calculator,
  FileSpreadsheet,
  KeyRound,
  Lock,
  LogIn,
  Mail,
  RotateCcw,
  Send,
  ShieldCheck,
  Smartphone,
  UserPlus,
} from 'lucide-react';
import { apiRequest } from '../api/client';
import type { ThemeMode } from '../hooks/useTheme';
import { isValidEmail } from '../shared/emailAccount';
import { ThemeToggle } from './ThemeToggle';

interface AuthGateProps {
  configured: boolean;
  envManaged: boolean;
  emailConfigured: boolean;
  maskedEmail: string;
  smtpConfigured: boolean;
  storeName: string;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onAuthenticated: (
    token: string,
    storeName: string,
    meta?: { emailConfigured?: boolean; maskedEmail?: string; smtpConfigured?: boolean },
  ) => void;
}

type AuthScreenMode = 'auth' | 'reset';
type AuthTab = 'login' | 'register';
type ResetMethod = 'current' | 'email' | 'recovery';

interface AuthResponsePayload {
  token: string;
  storeName: string;
  emailConfigured?: boolean;
  maskedEmail?: string;
  smtpConfigured?: boolean;
}

export function AuthGate({
  configured,
  envManaged,
  emailConfigured,
  maskedEmail,
  smtpConfigured,
  storeName,
  theme,
  onToggleTheme,
  onAuthenticated,
}: AuthGateProps) {
  const [mode, setMode] = useState<AuthScreenMode>('auth');
  const [authTab, setAuthTab] = useState<AuthTab>(configured ? 'login' : 'register');
  const [userPickedTab, setUserPickedTab] = useState(false);
  const [resetMethod, setResetMethod] = useState<ResetMethod>('current');

  useEffect(() => {
    if (!userPickedTab) {
      setAuthTab(configured ? 'login' : 'register');
    }
  }, [configured, userPickedTab]);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [customStoreName, setCustomStoreName] = useState(storeName || 'CrediCell Celulares');

  const [currentPassword, setCurrentPassword] = useState('');
  const [recoveryKey, setRecoveryKey] = useState('');
  const [resetEmail, setResetEmail] = useState('');
  const [emailCode, setEmailCode] = useState('');
  const [sendingCode, setSendingCode] = useState(false);
  const [codeMessage, setCodeMessage] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');

  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  function selectAuthTab(nextTab: AuthTab) {
    setUserPickedTab(true);
    setAuthTab(nextTab);
    setError('');
  }

  function enterResetMode() {
    setMode('reset');
    setResetMethod(smtpConfigured && emailConfigured ? 'email' : 'current');
    setCurrentPassword('');
    setRecoveryKey('');
    setResetEmail(email);
    setEmailCode('');
    setCodeMessage('');
    setNewPassword('');
    setConfirmNewPassword('');
    setError('');
  }

  function backToLogin() {
    setMode('auth');
    setAuthTab('login');
    setError('');
    setCodeMessage('');
    setCurrentPassword('');
    setRecoveryKey('');
    setEmailCode('');
    setNewPassword('');
    setConfirmNewPassword('');
  }

  async function handleRequestEmailCode() {
    setError('');
    setCodeMessage('');
    if (!isValidEmail(resetEmail)) {
      setError('Informe o e-mail cadastrado da loja para receber o código.');
      return;
    }

    setSendingCode(true);
    try {
      const res = await apiRequest<{ ok: boolean; message: string }>('/api/auth/request-email-code', {
        method: 'POST',
        body: JSON.stringify({ email: resetEmail.trim() }),
      });
      setCodeMessage(res.message);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSendingCode(false);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');

    if (mode === 'reset') {
      if (resetMethod === 'current' && !currentPassword.trim()) {
        setError('Informe a senha atual para validar a redefinição.');
        return;
      }
      if (resetMethod === 'email') {
        if (!isValidEmail(resetEmail)) {
          setError('Informe o e-mail cadastrado da loja.');
          return;
        }
        if (!emailCode.trim()) {
          setError('Informe o código de 6 dígitos enviado para o e-mail.');
          return;
        }
      }
      if (resetMethod === 'recovery' && !recoveryKey.trim()) {
        setError('Informe a chave de recuperação.');
        return;
      }
      if (newPassword.trim().length < 4) {
        setError('A nova senha deve ter pelo menos 4 caracteres.');
        return;
      }
      if (newPassword !== confirmNewPassword) {
        setError('A confirmação da nova senha não confere.');
        return;
      }

      setLoading(true);
      try {
        const res = await apiRequest<AuthResponsePayload>('/api/auth/reset-password', {
          method: 'POST',
          body: JSON.stringify({
            currentPassword: resetMethod === 'current' ? currentPassword.trim() : undefined,
            recoveryKey: resetMethod === 'recovery' ? recoveryKey.trim() : undefined,
            email: resetMethod === 'email' ? resetEmail.trim() : undefined,
            emailCode: resetMethod === 'email' ? emailCode.trim() : undefined,
            newPassword: newPassword.trim(),
          }),
        });
        onAuthenticated(res.token, res.storeName, {
          emailConfigured: res.emailConfigured,
          maskedEmail: res.maskedEmail,
          smtpConfigured: res.smtpConfigured,
        });
      } catch (err) {
        setError((err as Error).message);
      } finally {
        setLoading(false);
      }
      return;
    }

    const isRegisterFlow = authTab === 'register';

    if (isRegisterFlow && configured) {
      setError('Esta loja já possui um cadastro único. Entre com sua conta ou redefina a senha.');
      return;
    }
    if (!isRegisterFlow && !configured) {
      setError('Nenhum cadastro encontrado ainda. Clique em "Cadastrar" para criar o acesso da loja.');
      return;
    }

    if (isRegisterFlow || emailConfigured) {
      if (!isValidEmail(email)) {
        setError('Informe um endereço de e-mail válido da loja.');
        return;
      }
    }

    if (!password.trim()) {
      setError('Informe a senha administrativa.');
      return;
    }

    if (isRegisterFlow) {
      if (password.trim().length < 4) {
        setError('A senha deve ter pelo menos 4 caracteres.');
        return;
      }
      if (password !== confirmPassword) {
        setError('A confirmação de senha não confere.');
        return;
      }
    }

    setLoading(true);
    try {
      const endpoint = isRegisterFlow ? '/api/auth/setup' : '/api/auth/login';
      const payload = isRegisterFlow
        ? {
            storeName: customStoreName.trim() || 'CrediCell Celulares',
            adminEmail: email.trim(),
            password: password.trim(),
          }
        : {
            email: emailConfigured ? email.trim() : undefined,
            password: password.trim(),
          };

      const res = await apiRequest<AuthResponsePayload>(endpoint, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      onAuthenticated(res.token, res.storeName, {
        emailConfigured: res.emailConfigured,
        maskedEmail: res.maskedEmail,
        smtpConfigured: res.smtpConfigured,
      });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  const isResetView = configured && mode === 'reset';
  const isRegisterView = !isResetView && !envManaged && authTab === 'register';

  return (
    <div className="relative flex min-h-screen items-center justify-center bg-[#F3F5F8] px-4 py-10 dark:bg-[#070B14]">
      <div className="absolute right-4 top-4 sm:right-6 sm:top-6">
        <ThemeToggle theme={theme} onToggle={onToggleTheme} />
      </div>

      <div className="grid w-full max-w-5xl overflow-hidden rounded-3xl border border-slate-200/80 bg-white shadow-[0_20px_50px_-12px_rgba(15,23,42,0.12)] dark:border-slate-800/90 dark:bg-[#0E1525] dark:shadow-[0_24px_60px_-12px_rgba(0,0,0,0.55)] lg:grid-cols-12">
        {/* Left Brand Showcase */}
        <div
          className="relative flex flex-col justify-between overflow-hidden bg-[#090D16] p-8 text-white sm:p-10 lg:col-span-5"
          style={{
            backgroundImage:
              'radial-gradient(circle at 85% 15%, rgba(13, 148, 136, 0.22), transparent 55%), radial-gradient(circle at 15% 90%, rgba(15, 118, 110, 0.14), transparent 50%)',
          }}
        >
          <div>
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-500/15 text-teal-400 ring-1 ring-teal-400/25">
                <Smartphone className="h-5 w-5" />
              </div>
              <span className="font-display text-xl font-bold tracking-tight text-white">CrediCell</span>
            </div>

            <h1 className="mt-8 font-display text-2xl font-bold leading-snug tracking-tight text-white sm:text-[1.7rem]">
              Gestão de crediário com clareza e controle total
            </h1>
            <p className="mt-3 text-sm font-normal leading-relaxed text-slate-300">
              Conta única da loja com alertas e comprovantes enviados em tempo real por e-mail, controle de estoque e crediário completo.
            </p>

            <div className="mt-8 space-y-4 border-t border-white/10 pt-6">
              <div className="flex items-start gap-3">
                <Mail className="mt-0.5 h-4 w-4 shrink-0 text-teal-400" />
                <div>
                  <p className="text-sm font-semibold text-white">Notificações por e-mail em tempo real</p>
                  <p className="text-xs leading-relaxed text-slate-400">
                    Vendas, baixas de parcelas, novos clientes e alertas de estoque enviados no instante em que acontecem.
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <Calculator className="mt-0.5 h-4 w-4 shrink-0 text-teal-400" />
                <div>
                  <p className="text-sm font-semibold text-white">Simulador em tempo real</p>
                  <p className="text-xs leading-relaxed text-slate-400">
                    Juros simples ou compostos com cronograma instantâneo de parcelas.
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <FileSpreadsheet className="mt-0.5 h-4 w-4 shrink-0 text-teal-400" />
                <div>
                  <p className="text-sm font-semibold text-white">Recibos e exportação PDF/Excel</p>
                  <p className="text-xs leading-relaxed text-slate-400">
                    Emita comprovantes de pagamento e relatórios gerenciais completos.
                  </p>
                </div>
              </div>
            </div>
          </div>

          <div className="mt-8 border-t border-white/10 pt-5">
            <div className="flex items-center gap-2 text-sm font-medium text-slate-200">
              <ShieldCheck className="h-4 w-4 text-teal-400" />
              <span>Cadastro único e protegido para a loja</span>
            </div>
            <p className="mt-1 text-xs text-slate-400">
              Altere e-mail, senha e preferências de envio a qualquer momento.
            </p>
          </div>
        </div>

        {/* Right Auth Panel */}
        <div className="flex flex-col justify-center p-8 sm:p-12 lg:col-span-7">
          <div className="mx-auto w-full max-w-md">
            <div className="flex items-center gap-2 text-sm font-semibold text-teal-700 dark:text-teal-400">
              {isResetView ? (
                <KeyRound className="h-4 w-4" />
              ) : isRegisterView ? (
                <UserPlus className="h-4 w-4" />
              ) : (
                <Lock className="h-4 w-4" />
              )}
              <span>
                {isResetView
                  ? 'Redefinição de Acesso'
                  : isRegisterView
                    ? 'Cadastro Único da Loja'
                    : 'Acesso Único da Loja'}
              </span>
            </div>

            {!isResetView && !envManaged && (
              <div
                role="tablist"
                aria-label="Escolher entre entrar ou cadastrar"
                className="mt-4 grid grid-cols-2 gap-1.5 rounded-xl bg-slate-100 p-1 dark:bg-[#141D30]"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={authTab === 'login'}
                  onClick={() => selectAuthTab('login')}
                  className={`inline-flex items-center justify-center gap-2 rounded-lg px-3 py-2.5 text-xs font-semibold transition-colors ${
                    authTab === 'login'
                      ? 'bg-white text-slate-900 shadow-sm dark:bg-[#090D16] dark:text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  <LogIn className="h-3.5 w-3.5" />
                  <span>Entrar</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={authTab === 'register'}
                  onClick={() => selectAuthTab('register')}
                  className={`inline-flex items-center justify-center gap-2 rounded-lg px-3 py-2.5 text-xs font-semibold transition-colors ${
                    authTab === 'register'
                      ? 'bg-white text-slate-900 shadow-sm dark:bg-[#090D16] dark:text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  <span>Cadastrar</span>
                </button>
              </div>
            )}

            <h2 className="mt-4 font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
              {isResetView
                ? 'Refazer senha administrativa'
                : isRegisterView
                  ? 'Cadastre o e-mail e a senha da loja'
                  : 'Entrar no painel da loja'}
            </h2>
            <p className="mt-2 text-sm font-normal leading-relaxed text-slate-600 dark:text-slate-400">
              {isResetView
                ? 'Escolha uma das formas abaixo para validar sua identidade e definir uma nova senha.'
                : isRegisterView
                  ? 'Sistema único para a sua loja: informe o e-mail que receberá todos os avisos em tempo real e crie sua senha.'
                  : envManaged
                    ? 'Digite a senha configurada no ambiente para acessar o sistema.'
                    : emailConfigured
                      ? 'Entre com o e-mail e a senha da loja para acessar vendas, estoque e notificações.'
                      : 'Digite sua senha administrativa para liberar vendas, cadastros e cobranças.'}
            </p>

            {isResetView ? (
              <form onSubmit={handleSubmit} className="mt-6 space-y-4">
                <div className="grid grid-cols-3 gap-1 rounded-xl bg-slate-100 p-1 dark:bg-[#141D30]">
                  <button
                    type="button"
                    onClick={() => {
                      setResetMethod('current');
                      setError('');
                      setCodeMessage('');
                    }}
                    className={`rounded-lg px-2 py-2 text-xs font-semibold transition-colors ${
                      resetMethod === 'current'
                        ? 'bg-white text-slate-900 shadow-sm dark:bg-[#090D16] dark:text-white'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                    }`}
                  >
                    Senha atual
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setResetMethod('email');
                      setError('');
                      setCodeMessage('');
                    }}
                    className={`rounded-lg px-2 py-2 text-xs font-semibold transition-colors ${
                      resetMethod === 'email'
                        ? 'bg-white text-slate-900 shadow-sm dark:bg-[#090D16] dark:text-white'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                    }`}
                  >
                    Por e-mail
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setResetMethod('recovery');
                      setError('');
                      setCodeMessage('');
                    }}
                    className={`rounded-lg px-2 py-2 text-xs font-semibold transition-colors ${
                      resetMethod === 'recovery'
                        ? 'bg-white text-slate-900 shadow-sm dark:bg-[#090D16] dark:text-white'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                    }`}
                  >
                    Chave
                  </button>
                </div>

                {resetMethod === 'current' && (
                  <div>
                    <label
                      htmlFor="reset-current-password"
                      className="block text-sm font-medium text-slate-700 dark:text-slate-300"
                    >
                      Senha Atual
                    </label>
                    <input
                      id="reset-current-password"
                      type="password"
                      value={currentPassword}
                      onChange={(e) => setCurrentPassword(e.target.value)}
                      className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
                      placeholder="Digite a senha atual"
                      autoFocus
                      required
                    />
                  </div>
                )}

                {resetMethod === 'email' && (
                  <div className="space-y-3">
                    <div>
                      <label
                        htmlFor="reset-email"
                        className="block text-sm font-medium text-slate-700 dark:text-slate-300"
                      >
                        E-mail Cadastrado
                      </label>
                      <div className="mt-1.5 flex gap-2">
                        <input
                          id="reset-email"
                          type="email"
                          value={resetEmail}
                          onChange={(e) => setResetEmail(e.target.value)}
                          className="min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
                          placeholder={maskedEmail || 'loja@email.com'}
                          autoFocus
                          required
                        />
                        <button
                          type="button"
                          disabled={sendingCode}
                          onClick={() => void handleRequestEmailCode()}
                          className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-teal-600/30 bg-teal-50 px-3.5 py-2.5 text-xs font-semibold text-teal-800 transition-colors hover:bg-teal-100 disabled:opacity-60 dark:border-teal-500/30 dark:bg-teal-950/50 dark:text-teal-300 dark:hover:bg-teal-950"
                        >
                          <Send className="h-3.5 w-3.5" />
                          <span>{sendingCode ? 'Enviando...' : 'Enviar código'}</span>
                        </button>
                      </div>
                      {maskedEmail && (
                        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                          E-mail vinculado: {maskedEmail}
                        </p>
                      )}
                    </div>

                    <div>
                      <label
                        htmlFor="reset-email-code"
                        className="block text-sm font-medium text-slate-700 dark:text-slate-300"
                      >
                        Código Recebido por E-mail
                      </label>
                      <input
                        id="reset-email-code"
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        value={emailCode}
                        onChange={(e) => setEmailCode(e.target.value)}
                        className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-4 py-2.5 font-mono text-sm tracking-widest text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
                        placeholder="000000"
                        required
                      />
                    </div>

                    {codeMessage && (
                      <div className="rounded-xl border border-teal-200 bg-teal-50 px-3.5 py-2.5 text-xs font-medium text-teal-800 dark:border-teal-800/60 dark:bg-teal-950/40 dark:text-teal-300">
                        {codeMessage}
                      </div>
                    )}
                  </div>
                )}

                {resetMethod === 'recovery' && (
                  <div>
                    <label
                      htmlFor="reset-recovery-key"
                      className="block text-sm font-medium text-slate-700 dark:text-slate-300"
                    >
                      Chave de Recuperação
                    </label>
                    <input
                      id="reset-recovery-key"
                      type="text"
                      value={recoveryKey}
                      onChange={(e) => setRecoveryKey(e.target.value)}
                      className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-4 py-2.5 font-mono text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
                      placeholder="Ex.: CRED-XXXX-XXXX-XXXX"
                      autoFocus
                      required
                    />
                    <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                      Gerada na aba Configurações ou definida na variável do servidor.
                    </p>
                  </div>
                )}

                <div>
                  <label
                    htmlFor="reset-new-password"
                    className="block text-sm font-medium text-slate-700 dark:text-slate-300"
                  >
                    Nova Senha
                  </label>
                  <input
                    id="reset-new-password"
                    type="password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100 dark:placeholder:text-slate-500"
                    placeholder="Mínimo de 4 caracteres"
                    required
                  />
                </div>

                <div>
                  <label
                    htmlFor="reset-confirm-new-password"
                    className="block text-sm font-medium text-slate-700 dark:text-slate-300"
                  >
                    Confirmar Nova Senha
                  </label>
                  <input
                    id="reset-confirm-new-password"
                    type="password"
                    value={confirmNewPassword}
                    onChange={(e) => setConfirmNewPassword(e.target.value)}
                    className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100 dark:placeholder:text-slate-500"
                    placeholder="Repita a nova senha"
                    required
                  />
                </div>

                {error && (
                  <div
                    role="alert"
                    className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300"
                  >
                    {error}
                  </div>
                )}

                <div className="space-y-2.5 pt-1">
                  <button
                    type="submit"
                    disabled={loading}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-teal-700 px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-teal-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 disabled:opacity-60"
                  >
                    <span>{loading ? 'Salvando...' : 'Salvar Nova Senha e Entrar'}</span>
                    {!loading && <ArrowRight className="h-4 w-4" />}
                  </button>
                  <button
                    type="button"
                    onClick={backToLogin}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-[#141D30] dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    <ArrowLeft className="h-4 w-4" />
                    <span>Voltar para o login</span>
                  </button>
                </div>
              </form>
            ) : isRegisterView && configured ? (
              <div className="mt-6 space-y-4">
                <div className="rounded-2xl border border-teal-200/80 bg-teal-50/70 p-4 text-sm text-teal-900 dark:border-teal-500/30 dark:bg-teal-950/35 dark:text-teal-200">
                  <p className="font-semibold">Cadastro único já realizado</p>
                  <p className="mt-1 text-xs leading-relaxed text-teal-800 dark:text-teal-300">
                    Este painel é exclusivo para uma única loja e já está vinculado{' '}
                    {maskedEmail ? `ao e-mail ${maskedEmail}` : 'à conta administrativa'}. Entre no sistema para
                    alterar o e-mail, ou use “Refazer senha”.
                  </p>
                </div>

                <div className="space-y-2.5">
                  <button
                    type="button"
                    onClick={() => selectAuthTab('login')}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-teal-700 px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-teal-800"
                  >
                    <LogIn className="h-4 w-4" />
                    <span>Ir para Entrar</span>
                  </button>
                  <button
                    type="button"
                    onClick={enterResetMode}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-[#141D30] dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    <RotateCcw className="h-4 w-4" />
                    <span>Refazer senha</span>
                  </button>
                </div>
              </div>
            ) : !isRegisterView && !configured && !envManaged ? (
              <div className="mt-6 space-y-4">
                <div className="rounded-2xl border border-amber-200 bg-amber-50/80 p-4 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-950/30 dark:text-amber-200">
                  <p className="font-semibold">Primeiro acesso da loja</p>
                  <p className="mt-1 text-xs leading-relaxed text-amber-800 dark:text-amber-300">
                    Ainda não há e-mail e senha cadastrados neste servidor. Clique em <strong>Cadastrar</strong> para
                    configurar o acesso único da loja.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => selectAuthTab('register')}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-teal-700 px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-teal-800"
                >
                  <UserPlus className="h-4 w-4" />
                  <span>Ir para Cadastrar</span>
                </button>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="mt-6 space-y-4">
                {isRegisterView && (
                  <div>
                    <label htmlFor="auth-store-name" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                      Nome da Loja
                    </label>
                    <input
                      id="auth-store-name"
                      name="organization"
                      type="text"
                      autoComplete="organization"
                      value={customStoreName}
                      onChange={(e) => setCustomStoreName(e.target.value)}
                      className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
                      placeholder="Ex.: CrediCell Celulares"
                      required
                    />
                  </div>
                )}

                {(isRegisterView || emailConfigured) && (
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <label htmlFor="auth-email" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                        E-mail da Loja
                      </label>
                      {!isRegisterView && maskedEmail && (
                        <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                          {maskedEmail}
                        </span>
                      )}
                    </div>
                    <input
                      id="auth-email"
                      name="email"
                      type="email"
                      autoComplete="username"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100 dark:placeholder:text-slate-500"
                      placeholder="contato@sualoja.com"
                      autoFocus={isRegisterView || emailConfigured}
                      required
                    />
                  </div>
                )}

                <div>
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="auth-password" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                      {isRegisterView ? 'Criar Senha Administrativa' : 'Senha de Administrador'}
                    </label>
                    {configured && !envManaged && !isRegisterView && (
                      <button
                        type="button"
                        onClick={enterResetMode}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 transition-colors hover:text-teal-800 hover:underline dark:text-teal-400 dark:hover:text-teal-300"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        <span>Refazer senha</span>
                      </button>
                    )}
                  </div>
                  <input
                    id="auth-password"
                    name="password"
                    type="password"
                    autoComplete={isRegisterView ? 'new-password' : 'current-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100 dark:placeholder:text-slate-500"
                    placeholder="Mínimo de 4 caracteres"
                    autoFocus={!isRegisterView && !emailConfigured}
                    required
                  />
                </div>

                {isRegisterView && (
                  <div>
                    <label htmlFor="auth-password-confirm" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                      Confirmar Senha
                    </label>
                    <input
                      id="auth-password-confirm"
                      name="confirm-password"
                      type="password"
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100 dark:placeholder:text-slate-500"
                      placeholder="Repita a senha"
                      required
                    />
                  </div>
                )}

                {error && (
                  <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300">
                    {error}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={loading}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-teal-700 px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-teal-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 disabled:opacity-60"
                >
                  <span>
                    {loading
                      ? 'Validando...'
                      : isRegisterView
                        ? 'Cadastrar Loja e Iniciar'
                        : 'Acessar Sistema'}
                  </span>
                  {!loading && <ArrowRight className="h-4 w-4" />}
                </button>
              </form>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
