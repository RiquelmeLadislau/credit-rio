import { useState, type FormEvent } from 'react';
import { ArrowRight, Calculator, FileSpreadsheet, Lock, ShieldCheck, Smartphone } from 'lucide-react';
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

export function AuthGate({ configured, envManaged, storeName, theme, onToggleTheme, onAuthenticated }: AuthGateProps) {
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [customStoreName, setCustomStoreName] = useState(storeName || 'CrediCell Celulares');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');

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
              <Lock className="h-4 w-4" />
              <span>{configured ? 'Acesso Administrativo' : 'Configuração Inicial do Sistema'}</span>
            </div>

            <h2 className="mt-2 font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
              {configured ? 'Entrar no painel da loja' : 'Defina a senha de administrador'}
            </h2>
            <p className="mt-2 text-sm font-normal leading-relaxed text-slate-600 dark:text-slate-400">
              {configured
                ? envManaged
                  ? 'Digite a senha configurada no ambiente para acessar o sistema.'
                  : 'Digite sua senha administrativa para liberar vendas, cadastros e cobranças.'
                : 'No primeiro acesso, crie a senha que protegerá os cadastros, baixas de parcelas e backups da loja.'}
            </p>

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
                <label htmlFor="auth-password" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                  {configured ? 'Senha de Administrador' : 'Criar Senha Administrativa'}
                </label>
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
          </div>
        </div>
      </div>
    </div>
  );
}
