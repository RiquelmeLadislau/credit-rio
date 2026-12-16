import { useEffect, useState, type FormEvent } from 'react';
import {
  createUserWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import {
  ArrowLeft,
  ArrowRight,
  Calculator,
  CheckCircle2,
  FileSpreadsheet,
  KeyRound,
  Lock,
  LogIn,
  LogOut,
  Mail,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldCheck,
  Smartphone,
  UserPlus,
} from 'lucide-react';
import { auth, googleProvider } from '../firebase';
import type { ThemeMode } from '../hooks/useTheme';
import { isValidEmail } from '../shared/emailAccount';
import { ThemeToggle } from './ThemeToggle';

export const PENDING_STORE_NAME_KEY = 'credicell_pending_store_name';

interface AuthGateProps {
  pendingVerificationUser?: User | null;
  onVerifiedRefresh?: () => Promise<void> | void;
  theme: ThemeMode;
  onToggleTheme: () => void;
}

type AuthScreenMode = 'auth' | 'reset';
type AuthTab = 'login' | 'register';

function formatFirebaseAuthError(err: unknown): string {
  const code = typeof err === 'object' && err !== null && 'code' in err ? String((err as { code?: unknown }).code) : '';
  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'E-mail ou senha incorretos. Confira seus dados ou use "Entrar com Google".';
    case 'auth/invalid-email':
      return 'Informe um endereço de e-mail válido.';
    case 'auth/email-already-in-use':
      return 'Este e-mail já possui cadastro. Use a aba "Entrar" ou recupere a senha.';
    case 'auth/weak-password':
      return 'A senha deve ter pelo menos 6 caracteres.';
    case 'auth/too-many-requests':
      return 'Muitas tentativas seguidas. Aguarde alguns instantes e tente novamente.';
    case 'auth/popup-closed-by-user':
      return 'Login com Google cancelado antes da conclusão.';
    case 'auth/popup-blocked':
      return 'O navegador bloqueou a janela do Google. Permita pop-ups e tente novamente.';
    case 'auth/operation-not-allowed':
      return 'Este método de login ainda não está ativado no Firebase Authentication. Use "Entrar com Google" ou ative E-mail/Senha no Console Firebase.';
    case 'auth/unauthorized-domain':
      return 'Este domínio ainda não está autorizado no Firebase Authentication (Authentication → Settings → Authorized domains).';
    case 'auth/network-request-failed':
      return 'Falha de conexão com o servidor de autenticação. Verifique sua internet.';
    default:
      return err instanceof Error && err.message ? err.message : 'Não foi possível concluir a autenticação.';
  }
}

export function AuthGate({
  pendingVerificationUser,
  onVerifiedRefresh,
  theme,
  onToggleTheme,
}: AuthGateProps) {
  const [mode, setMode] = useState<AuthScreenMode>('auth');
  const [authTab, setAuthTab] = useState<AuthTab>('login');

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [customStoreName, setCustomStoreName] = useState('CrediCell Celulares');

  const [resetEmail, setResetEmail] = useState('');
  const [resetFeedback, setResetFeedback] = useState('');

  const [error, setError] = useState('');
  const [infoMessage, setInfoMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [checkingVerify, setCheckingVerify] = useState(false);
  const [resendingVerify, setResendingVerify] = useState(false);

  useEffect(() => {
    setError('');
    setInfoMessage('');
  }, [pendingVerificationUser?.uid]);

  function selectAuthTab(nextTab: AuthTab) {
    setAuthTab(nextTab);
    setError('');
    setInfoMessage('');
  }

  function enterResetMode() {
    setMode('reset');
    setResetEmail(email);
    setResetFeedback('');
    setError('');
    setInfoMessage('');
  }

  function backToLogin() {
    setMode('auth');
    setAuthTab('login');
    setResetFeedback('');
    setError('');
  }

  async function handleGoogleSignIn() {
    setError('');
    setInfoMessage('');
    setGoogleLoading(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setError(formatFirebaseAuthError(err));
    } finally {
      setGoogleLoading(false);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setInfoMessage('');

    if (mode === 'reset') {
      if (!isValidEmail(resetEmail)) {
        setError('Informe um endereço de e-mail válido.');
        return;
      }
      setLoading(true);
      try {
        await sendPasswordResetEmail(auth, resetEmail.trim());
        setResetFeedback(
          `Enviamos um link de redefinição para ${resetEmail.trim()}. Verifique sua caixa de entrada e spam.`,
        );
      } catch (err) {
        setError(formatFirebaseAuthError(err));
      } finally {
        setLoading(false);
      }
      return;
    }

    if (!isValidEmail(email)) {
      setError('Informe um endereço de e-mail válido da loja.');
      return;
    }
    if (!password.trim()) {
      setError('Informe a senha de acesso.');
      return;
    }

    const isRegisterFlow = authTab === 'register';
    if (isRegisterFlow) {
      if (password.trim().length < 6) {
        setError('A senha deve ter pelo menos 6 caracteres.');
        return;
      }
      if (password !== confirmPassword) {
        setError('A confirmação de senha não confere.');
        return;
      }
      if (!customStoreName.trim()) {
        setError('Informe o nome da sua loja.');
        return;
      }
    }

    setLoading(true);
    try {
      if (isRegisterFlow) {
        const cleanName = customStoreName.trim().slice(0, 120);
        try {
          sessionStorage.setItem(PENDING_STORE_NAME_KEY, cleanName);
        } catch {
          // ignore storage restriction
        }
        const cred = await createUserWithEmailAndPassword(auth, email.trim(), password.trim());
        await updateProfile(cred.user, { displayName: cleanName }).catch(() => {});
        if (!cred.user.emailVerified) {
          await sendEmailVerification(cred.user).catch(() => {});
        }
      } else {
        await signInWithEmailAndPassword(auth, email.trim(), password.trim());
      }
    } catch (err) {
      setError(formatFirebaseAuthError(err));
    } finally {
      setLoading(false);
    }
  }

  async function handleCheckVerified() {
    if (!pendingVerificationUser) return;
    setError('');
    setInfoMessage('');
    setCheckingVerify(true);
    try {
      await pendingVerificationUser.reload();
      await pendingVerificationUser.getIdToken(true);
      if (!pendingVerificationUser.emailVerified) {
        setError('O e-mail ainda consta como não verificado. Clique no link enviado na sua caixa de entrada e tente novamente.');
        return;
      }
      await onVerifiedRefresh?.();
    } catch (err) {
      setError(formatFirebaseAuthError(err));
    } finally {
      setCheckingVerify(false);
    }
  }

  async function handleResendVerification() {
    if (!pendingVerificationUser) return;
    setError('');
    setInfoMessage('');
    setResendingVerify(true);
    try {
      await sendEmailVerification(pendingVerificationUser);
      setInfoMessage(`Novo link de confirmação enviado para ${pendingVerificationUser.email}.`);
    } catch (err) {
      setError(formatFirebaseAuthError(err));
    } finally {
      setResendingVerify(false);
    }
  }

  async function handleSwitchAccount() {
    setError('');
    setInfoMessage('');
    await signOut(auth);
  }

  const isResetView = !pendingVerificationUser && mode === 'reset';
  const isRegisterView = !pendingVerificationUser && !isResetView && authTab === 'register';

  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center gap-3 bg-[#F3F5F8] px-4 py-5 dark:bg-[#070B14] lg:py-10">
      <div className="flex w-full max-w-5xl justify-end lg:absolute lg:right-6 lg:top-6 lg:w-auto">
        <ThemeToggle theme={theme} onToggle={onToggleTheme} />
      </div>

      <div className="grid w-full max-w-5xl overflow-hidden rounded-3xl border border-slate-200/80 bg-white shadow-[0_20px_50px_-12px_rgba(15,23,42,0.12)] dark:border-slate-800/90 dark:bg-[#0E1525] dark:shadow-[0_24px_60px_-12px_rgba(0,0,0,0.55)] lg:grid-cols-12">
        {/* Left Brand Showcase */}
        <div
          className="relative order-2 flex flex-col justify-between overflow-hidden bg-[#090D16] p-8 text-white sm:p-10 lg:order-1 lg:col-span-5"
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
              Seus clientes, contratos, parcelas e alertas em nuvem sincronizados com segurança em qualquer computador ou celular.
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
              <span>Conta persistente na nuvem</span>
            </div>
            <p className="mt-1 text-xs text-slate-400">
              Entre novamente quando quiser sem perder nenhum dado ao fechar o site ou trocar de dispositivo.
            </p>
          </div>
        </div>

        {/* Right Auth Panel */}
        <div className="order-1 flex flex-col justify-center p-6 sm:p-10 lg:order-2 lg:col-span-7 lg:p-12">
          <div className="mx-auto w-full max-w-md">
            <div className="mb-5 flex items-center gap-2.5 lg:hidden">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-teal-500/15 text-teal-600 ring-1 ring-teal-500/25 dark:text-teal-400">
                <Smartphone className="h-4 w-4" />
              </div>
              <span className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100">
                CrediCell
              </span>
            </div>
            {pendingVerificationUser ? (
              <div>
                <div className="flex items-center gap-2 text-sm font-semibold text-teal-700 dark:text-teal-400">
                  <Mail className="h-4 w-4" />
                  <span>Confirmação de E-mail</span>
                </div>
                <h2 className="mt-3 font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
                  Verifique seu e-mail para continuar
                </h2>
                <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
                  Enviamos um link de confirmação para{' '}
                  <strong className="font-semibold text-slate-900 dark:text-slate-100">
                    {pendingVerificationUser.email}
                  </strong>
                  . Abra seu e-mail, clique no link e confirme abaixo para liberar o painel da loja.
                </p>

                {error && (
                  <div
                    role="alert"
                    className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300"
                  >
                    {error}
                  </div>
                )}

                {infoMessage && (
                  <div
                    role="status"
                    className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-200"
                  >
                    {infoMessage}
                  </div>
                )}

                <div className="mt-6 space-y-2.5">
                  <button
                    type="button"
                    disabled={checkingVerify}
                    onClick={() => void handleCheckVerified()}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-teal-700 px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-teal-800 disabled:opacity-60"
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    <span>{checkingVerify ? 'Verificando...' : 'Já verifiquei meu e-mail'}</span>
                  </button>

                  <button
                    type="button"
                    disabled={resendingVerify}
                    onClick={() => void handleResendVerification()}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:bg-[#141D30] dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    <RefreshCw className="h-4 w-4" />
                    <span>{resendingVerify ? 'Reenviando...' : 'Reenviar e-mail de confirmação'}</span>
                  </button>

                  <button
                    type="button"
                    disabled={googleLoading}
                    onClick={() => void handleGoogleSignIn()}
                    className="inline-flex w-full items-center justify-center gap-2.5 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 transition-colors hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:bg-[#141D30] dark:text-slate-100 dark:hover:bg-slate-800"
                  >
                    <GoogleMark />
                    <span>{googleLoading ? 'Conectando...' : 'Entrar com Google'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleSwitchAccount()}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    <span>Sair / Trocar conta</span>
                  </button>
                </div>
              </div>
            ) : (
              <>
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
                      ? 'Recuperação de Senha'
                      : isRegisterView
                        ? 'Criar Conta da Loja'
                        : 'Acesso à Loja'}
                  </span>
                </div>

                {!isResetView && (
                  <>
                    <div className="mt-4">
                      <button
                        type="button"
                        disabled={googleLoading}
                        onClick={() => void handleGoogleSignIn()}
                        className="inline-flex w-full items-center justify-center gap-3 rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm font-semibold text-slate-800 shadow-sm transition-colors hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 disabled:opacity-60 dark:border-slate-700 dark:bg-[#141D30] dark:text-slate-100 dark:hover:bg-slate-800"
                      >
                        <GoogleMark />
                        <span>{googleLoading ? 'Conectando ao Google...' : 'Entrar com Google'}</span>
                      </button>
                    </div>

                    <div className="relative my-5 flex items-center">
                      <div className="flex-grow border-t border-slate-200 dark:border-slate-800" />
                      <span className="mx-3 shrink-0 text-xs font-medium text-slate-500 dark:text-slate-400">
                        ou use e-mail e senha
                      </span>
                      <div className="flex-grow border-t border-slate-200 dark:border-slate-800" />
                    </div>

                    <div
                      role="tablist"
                      aria-label="Escolher entre entrar ou cadastrar"
                      className="grid grid-cols-2 gap-1.5 rounded-xl bg-slate-100 p-1 dark:bg-[#141D30]"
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
                  </>
                )}

                <h2 className="mt-4 font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
                  {isResetView
                    ? 'Redefinir senha por e-mail'
                    : isRegisterView
                      ? 'Cadastre sua conta na nuvem'
                      : 'Entrar no painel da loja'}
                </h2>
                <p className="mt-1.5 text-sm font-normal leading-relaxed text-slate-600 dark:text-slate-400">
                  {isResetView
                    ? 'Informe o e-mail da conta para receber um link seguro de redefinição de senha.'
                    : isRegisterView
                      ? 'Crie seu acesso para salvar vendas, clientes e parcelas na nuvem com login garantido.'
                      : 'Entre com seu e-mail e senha para acessar vendas, estoque e recebimentos.'}
                </p>

                {isResetView ? (
                  <form onSubmit={handleSubmit} className="mt-6 space-y-4">
                    <div>
                      <label htmlFor="reset-email" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                        E-mail Cadastrado
                      </label>
                      <input
                        id="reset-email"
                        type="email"
                        value={resetEmail}
                        onChange={(e) => setResetEmail(e.target.value)}
                        className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
                        placeholder="loja@email.com"
                        autoFocus
                        required
                      />
                    </div>

                    {resetFeedback && (
                      <div
                        role="status"
                        className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-200"
                      >
                        {resetFeedback}
                      </div>
                    )}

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
                        className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-teal-700 px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-teal-800 disabled:opacity-60"
                      >
                        <Send className="h-4 w-4" />
                        <span>{loading ? 'Enviando...' : 'Enviar e-mail de redefinição'}</span>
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
                ) : (
                  <form onSubmit={handleSubmit} className="mt-5 space-y-4">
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

                    <div>
                      <label htmlFor="auth-email" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                        E-mail da Loja
                      </label>
                      <input
                        id="auth-email"
                        name="email"
                        type="email"
                        autoComplete="username"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100 dark:placeholder:text-slate-500"
                        placeholder="contato@sualoja.com"
                        required
                      />
                    </div>

                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <label htmlFor="auth-password" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                          {isRegisterView ? 'Criar Senha' : 'Senha'}
                        </label>
                        {!isRegisterView && (
                          <button
                            type="button"
                            onClick={enterResetMode}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 transition-colors hover:text-teal-800 hover:underline dark:text-teal-400 dark:hover:text-teal-300"
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                            <span>Esqueci minha senha</span>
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
                        placeholder={isRegisterView ? 'Mínimo de 6 caracteres' : 'Digite sua senha'}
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
                      <div
                        role="alert"
                        className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300"
                      >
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
                            ? 'Criar Conta e Iniciar'
                            : 'Acessar Sistema'}
                      </span>
                      {!loading && <ArrowRight className="h-4 w-4" />}
                    </button>
                  </form>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function GoogleMark() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.3 0 6.08-1.09 8.11-2.96l-3.88-3.05c-1.08.73-2.47 1.16-4.23 1.16-3.26 0-6.02-2.2-7-5.16H.99v3.14C3.01 21.14 7.17 24 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5 13.99c-.25-.73-.39-1.51-.39-2.32s.14-1.59.39-2.32V6.21H.99C.36 7.47 0 8.89 0 10.67s.36 3.2.99 4.46l4.01-3.14Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.78c1.8 0 3.41.62 4.68 1.84l3.51-3.51C18.07 1.19 15.3 0 12 0 7.17 0 3.01 2.86.99 6.86l4.01 3.13C5.98 6.98 8.74 4.78 12 4.78Z"
      />
    </svg>
  );
}
