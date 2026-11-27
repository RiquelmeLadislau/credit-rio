import { useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Calculator,
  FileSpreadsheet,
  KeyRound,
  Lock,
  RotateCcw,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import { apiRequest } from '../api/client';
import type { ThemeMode } from '../hooks/useTheme';
import { ThemeToggle } from './ThemeToggle';

interface AuthGateProps {
  configured: boolean;
  envManaged: boolean;
  storeName: string;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onAuthenticated: (token: string, storeName: string) => void;
}

type AuthScreenMode = 'auth' | 'reset';
type ResetMethod = 'current' | 'recovery';

export function AuthGate({
  configured,
  envManaged,
  storeName,
  theme,
  onToggleTheme,
  onAuthenticated,
}: AuthGateProps) {
  const [mode, setMode] = useState<AuthScreenMode>('auth');
  const [resetMethod, setResetMethod] = useState<ResetMethod>('current');

  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [customStoreName, setCustomStoreName] = useState(storeName || 'CrediCell Celulares');

  const [currentPassword, setCurrentPassword] = useState('');
  const [recoveryKey, setRecoveryKey] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');

  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  function enterResetMode() {
    setMode('reset');
    setResetMethod('current');
    setCurrentPassword('');
    setRecoveryKey('');
    setNewPassword('');
    setConfirmNewPassword('');
    setError('');
  }

  function backToLogin() {
    setMode('auth');
    setError('');
    setCurrentPassword('');
    setRecoveryKey('');
    setNewPassword('');
    setConfirmNewPassword('');
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');

    if (mode === 'reset') {
      if (resetMethod === 'current' && !currentPassword.trim()) {
        setError('Informe a senha atual para validar a redefinição.');
        return;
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
        const res = await apiRequest<{ token: string; storeName: string }>('/api/auth/reset-password', {
          method: 'POST',
          body: JSON.stringify({
            currentPassword: resetMethod === 'current' ? currentPassword.trim() : undefined,
            recoveryKey: resetMethod === 'recovery' ? recoveryKey.trim() : undefined,
            newPassword: newPassword.trim(),
          }),
        });
        onAuthenticated(res.token, res.storeName);
      } catch (err) {
        setError((err as Error).message);
      } finally {
        setLoading(false);
      }
      return;
    }

    if (!password.trim()) {
      setError('Informe a senha administrativa.');
      return;
    }

    if (!configured) {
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
      const endpoint = configured ? '/api/auth/login' : '/api/auth/setup';
      const payload = configured
        ? { password: password.trim() }
        : { password: password.trim(), storeName: customStoreName.trim() || 'CrediCell Celulares' };

      const res = await apiRequest<{ token: string; storeName: string }>(endpoint, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      onAuthenticated(res.token, res.storeName);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  const isResetView = configured && mode === 'reset';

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
              Administre aparelhos em estoque, simule parcelamentos com precisão, acompanhe fichas de clientes e gere recibos e relatórios profissionais.
            </p>

            <div className="mt-8 space-y-4 border-t border-white/10 pt-6">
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

          <div className="mt-10 border-t border-white/10 pt-5">
            <div className="flex items-center gap-2 text-sm font-medium text-slate-200">
              <ShieldCheck className="h-4 w-4 text-teal-400" />
              <span>Banco SQLite local permanente</span>
            </div>
            <p className="mt-1 text-xs text-slate-400">
              Operação offline com registro automático de alterações e backups locais.
            </p>
          </div>
        </div>

        {/* Right Auth Panel */}
        <div className="flex flex-col justify-center p-8 sm:p-12 lg:col-span-7">
          <div className="mx-auto w-full max-w-md">
            <div className="flex items-center gap-2 text-sm font-semibold text-teal-700 dark:text-teal-400">
              {isResetView ? <KeyRound className="h-4 w-4" /> : <Lock className="h-4 w-4" />}
              <span>
                {isResetView
                  ? 'Redefinição de Acesso'
                  : configured
                    ? 'Acesso Administrativo'
                    : 'Configuração Inicial do Sistema'}
              </span>
            </div>

            <h2 className="mt-2 font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
              {isResetView
                ? 'Refazer senha administrativa'
                : configured
                  ? 'Entrar no painel da loja'
                  : 'Defina a senha de administrador'}
            </h2>
            <p className="mt-2 text-sm font-normal leading-relaxed text-slate-600 dark:text-slate-400">
              {isResetView
                ? 'Valide com sua senha atual ou chave de recuperação para cadastrar uma nova senha e acessar o painel.'
                : configured
                  ? envManaged
                    ? 'Digite a senha configurada no ambiente para acessar o sistema.'
                    : 'Digite sua senha administrativa para liberar vendas, cadastros e cobranças.'
                  : 'No primeiro acesso, crie a senha que protegerá os cadastros, baixas de parcelas e backups da loja.'}
            </p>

            {isResetView ? (
              <form onSubmit={handleSubmit} className="mt-6 space-y-4">
                <div className="grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1 dark:bg-[#141D30]">
                  <button
                    type="button"
                    onClick={() => {
                      setResetMethod('current');
                      setError('');
                    }}
                    className={`rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${
                      resetMethod === 'current'
                        ? 'bg-white text-slate-900 shadow-sm dark:bg-[#090D16] dark:text-white'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                    }`}
                  >
                    Usar senha atual
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setResetMethod('recovery');
                      setError('');
                    }}
                    className={`rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${
                      resetMethod === 'recovery'
                        ? 'bg-white text-slate-900 shadow-sm dark:bg-[#090D16] dark:text-white'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                    }`}
                  >
                    Chave de recuperação
                  </button>
                </div>

                {resetMethod === 'current' ? (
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
                ) : (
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
            ) : (
              <form onSubmit={handleSubmit} className="mt-7 space-y-5">
                {!configured && (
                  <div>
                    <label htmlFor="auth-store-name" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                      Nome da Loja
                    </label>
                    <input
                      id="auth-store-name"
                      type="text"
                      value={customStoreName}
                      onChange={(e) => setCustomStoreName(e.target.value)}
                      className="mt-2 w-full rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
                      placeholder="Ex.: CrediCell Celulares"
                      required
                    />
                  </div>
                )}

                <div>
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="auth-password" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                      {configured ? 'Senha de Administrador' : 'Criar Senha Administrativa'}
                    </label>
                    {configured && !envManaged && (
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
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="mt-2 w-full rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100 dark:placeholder:text-slate-500"
                    placeholder="Mínimo de 4 caracteres"
                    autoFocus
                    required
                  />
                </div>

                {!configured && (
                  <div>
                    <label htmlFor="auth-password-confirm" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                      Confirmar Senha
                    </label>
                    <input
                      id="auth-password-confirm"
                      type="password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      className="mt-2 w-full rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100 dark:placeholder:text-slate-500"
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
                      : configured
                        ? 'Acessar Sistema'
                        : 'Salvar Senha e Iniciar'}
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
