import { useCallback, useEffect, useState } from 'react';
import {
  BarChart3,
  Calculator,
  CalendarCheck,
  FileSpreadsheet,
  LogOut,
  Menu,
  Package,
  Plus,
  ShieldCheck,
  Smartphone,
  Users,
  X,
} from 'lucide-react';
import { apiRequest, setAuthToken } from './api/client';
import { AuthGate } from './components/AuthGate';
import { CatalogView } from './components/CatalogView';
import { ClientsView } from './components/ClientsView';
import { DashboardView } from './components/DashboardView';
import { InstallmentsView } from './components/InstallmentsView';
import { ProductsView } from './components/ProductsView';
import { ReportsView } from './components/ReportsView';
import { SecurityView } from './components/SecurityView';
import { SimulatorView } from './components/SimulatorView';
import { ThemeToggle } from './components/ThemeToggle';
import { ToastContainer } from './components/ToastContainer';
import { useTheme } from './hooks/useTheme';
import type { ClientSummaryRow, DashboardData, Device, Installment, Product } from './shared/types';
import {
  dismissToast,
  enqueueToast,
  pauseToast,
  pruneExpiredToasts,
  resumeToast,
  type ToastItem,
  type ToastOptions,
  type ToastTone,
} from './utils/toastQueue';

type NavTab =
  | 'dashboard'
  | 'catalog'
  | 'products'
  | 'simulator'
  | 'clients'
  | 'installments'
  | 'reports'
  | 'security';

const NAV_GROUPS: Array<{
  heading: string;
  items: Array<{ id: NavTab; label: string; subtitle: string; icon: typeof BarChart3 }>;
}> = [
  {
    heading: 'Operação da Loja',
    items: [
      { id: 'dashboard', label: 'Visão Geral', subtitle: 'Resumo financeiro e cobranças do mês', icon: BarChart3 },
      { id: 'simulator', label: 'Nova Venda', subtitle: 'Simulador de crediário e fechamento', icon: Calculator },
      { id: 'catalog', label: 'Aparelhos', subtitle: 'Catálogo de celulares e estoque', icon: Smartphone },
      { id: 'products', label: 'Produtos', subtitle: 'Acessórios, peças e controle de estoque', icon: Package },
      { id: 'clients', label: 'Clientes', subtitle: 'Cadastro, CPF e ficha individual', icon: Users },
      { id: 'installments', label: 'Parcelas', subtitle: 'Recebimentos, baixas e recibos', icon: CalendarCheck },
    ],
  },
  {
    heading: 'Gestão e Segurança',
    items: [
      { id: 'reports', label: 'Relatórios', subtitle: 'Exportação em PDF e Excel', icon: FileSpreadsheet },
      { id: 'security', label: 'Configurações', subtitle: 'Backup SQLite, senha e histórico', icon: ShieldCheck },
    ],
  },
];

const ALL_NAV_ITEMS = NAV_GROUPS.flatMap((g) => g.items);

export default function App() {
  const [authStatus, setAuthStatus] = useState<{
    checked: boolean;
    configured: boolean;
    envManaged: boolean;
    emailConfigured: boolean;
    maskedEmail: string;
    smtpConfigured: boolean;
    storeName: string;
    authenticated: boolean;
  }>({
    checked: false,
    configured: true,
    envManaged: false,
    emailConfigured: false,
    maskedEmail: '',
    smtpConfigured: false,
    storeName: 'CrediCell Celulares',
    authenticated: false,
  });

  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [dashboard, setDashboard] = useState<DashboardData | null>(null);
  const [devices, setDevices] = useState<Device[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [clients, setClients] = useState<ClientSummaryRow[]>([]);
  const [installments, setInstallments] = useState<Installment[]>([]);
  const [loadingData, setLoadingData] = useState(false);

  const [simulatorDeviceId, setSimulatorDeviceId] = useState<number | null>(null);
  const [selectedClientId, setSelectedClientId] = useState<number | null>(null);
  const [installmentsSearch, setInstallmentsSearch] = useState('');

  const { theme, isDark, toggleTheme } = useTheme();
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const notify = useCallback(
    (message: string, tone: ToastTone = 'success', options?: ToastOptions) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) =>
        enqueueToast(prev, {
          id,
          message,
          tone,
          options,
          now: Date.now(),
        }),
      );
    },
    [],
  );

  const handleDismissToast = useCallback((id: string) => {
    setToasts((prev) => dismissToast(prev, id));
  }, []);

  const handlePauseToast = useCallback((id: string) => {
    setToasts((prev) => pauseToast(prev, id, Date.now()));
  }, []);

  const handleResumeToast = useCallback((id: string) => {
    setToasts((prev) => resumeToast(prev, id, Date.now()));
  }, []);

  const handleExpireCheck = useCallback((now: number) => {
    setToasts((prev) => {
      if (prev.length === 0) return prev;
      const next = pruneExpiredToasts(prev, now);
      return next.length === prev.length ? prev : next;
    });
  }, []);

  useEffect(() => {
    async function checkAuth() {
      try {
        const res = await apiRequest<{
          configured: boolean;
          envManaged: boolean;
          emailConfigured: boolean;
          maskedEmail: string;
          smtpConfigured: boolean;
          storeName: string;
          authenticated?: boolean;
        }>('/api/auth/status');
        setAuthStatus({
          checked: true,
          configured: res.configured,
          envManaged: res.envManaged,
          emailConfigured: Boolean(res.emailConfigured),
          maskedEmail: res.maskedEmail ?? '',
          smtpConfigured: Boolean(res.smtpConfigured),
          storeName: res.storeName,
          authenticated: Boolean(res.authenticated),
        });
      } catch {
        setAuthStatus((prev) => ({ ...prev, checked: true }));
      }
    }
    void checkAuth();
  }, []);

  const loadAllData = useCallback(async () => {
    setLoadingData(true);
    try {
      const [dashData, devData, prodData, cliData, instData] = await Promise.all([
        apiRequest<DashboardData>('/api/dashboard'),
        apiRequest<Device[]>('/api/devices'),
        apiRequest<Product[]>('/api/products'),
        apiRequest<ClientSummaryRow[]>('/api/clients'),
        apiRequest<Installment[]>('/api/installments'),
      ]);
      setDashboard(dashData);
      setDevices(devData);
      setProducts(prodData);
      setClients(cliData);
      setInstallments(instData);
    } catch (err) {
      const e = err as Error & { status?: number };
      if (e.status === 401) {
        setAuthToken(null);
        setAuthStatus((prev) => ({ ...prev, authenticated: false }));
      } else {
        notify(e.message, 'error');
      }
    } finally {
      setLoadingData(false);
    }
  }, [notify]);

  useEffect(() => {
    if (authStatus.authenticated) {
      void loadAllData();
    }
  }, [authStatus.authenticated, loadAllData]);

  function handleAuthenticated(
    token: string,
    storeName: string,
    meta?: { emailConfigured?: boolean; maskedEmail?: string; smtpConfigured?: boolean },
  ) {
    setAuthToken(token);
    setAuthStatus((prev) => ({
      ...prev,
      configured: true,
      authenticated: true,
      storeName,
      emailConfigured: meta?.emailConfigured ?? prev.emailConfigured,
      maskedEmail: meta?.maskedEmail ?? prev.maskedEmail,
      smtpConfigured: meta?.smtpConfigured ?? prev.smtpConfigured,
    }));
    notify(`Sessão administrativa liberada para ${storeName}.`, 'info', {
      title: 'Bem-vindo ao sistema',
      iconKind: 'security',
      durationMs: 4000,
    });
  }

  async function handleLogout() {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore network error on logout
    }
    setAuthToken(null);
    setToasts([]);
    setActiveTab('dashboard');
    setAuthStatus((prev) => ({ ...prev, authenticated: false }));
  }

  if (!authStatus.checked) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F3F5F8] text-sm font-medium text-slate-600 dark:bg-[#070B14] dark:text-slate-300">
        Carregando sistema...
      </div>
    );
  }

  if (!authStatus.authenticated) {
    return (
      <AuthGate
        configured={authStatus.configured}
        envManaged={authStatus.envManaged}
        emailConfigured={authStatus.emailConfigured}
        maskedEmail={authStatus.maskedEmail}
        smtpConfigured={authStatus.smtpConfigured}
        storeName={authStatus.storeName}
        theme={theme}
        onToggleTheme={toggleTheme}
        onAuthenticated={handleAuthenticated}
      />
    );
  }

  const currentNav = ALL_NAV_ITEMS.find((n) => n.id === activeTab) ?? ALL_NAV_ITEMS[0];

  return (
    <div className="flex min-h-screen bg-[#F3F5F8] text-slate-900 dark:bg-[#070B14] dark:text-slate-100">
        {/* Mobile Sidebar Backdrop */}
        {mobileMenuOpen && (
          <div
            className="fixed inset-0 z-40 bg-slate-950/60 backdrop-blur-[1px] lg:hidden"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
        )}

        {/* Sidebar */}
        <aside
          className={`fixed inset-y-0 left-0 z-50 flex w-64 shrink-0 flex-col bg-[#090D16] text-white transition-transform duration-200 dark:border-r dark:border-white/[0.07] lg:static lg:translate-x-0 ${
            mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
          }`}
        >
          <div className="flex h-[4.25rem] items-center justify-between border-b border-white/[0.08] px-5">
            <div className="flex items-center gap-3 min-w-0">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-teal-500/15 text-teal-400 ring-1 ring-teal-400/25">
                <Smartphone className="h-4 w-4" />
              </div>
              <span className="truncate font-display text-base font-bold tracking-tight text-white">
                {authStatus.storeName}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              aria-label="Fechar menu lateral"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 lg:hidden"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <nav className="flex-1 space-y-7 overflow-y-auto px-3.5 py-5" aria-label="Navegação principal">
            {NAV_GROUPS.map((group) => (
              <div key={group.heading}>
                <p className="px-3 text-xs font-medium tracking-wide text-slate-400">{group.heading}</p>
                <div className="mt-2.5 space-y-1">
                  {group.items.map((item) => {
                    const Icon = item.icon;
                    const active = activeTab === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setActiveTab(item.id);
                          setMobileMenuOpen(false);
                        }}
                        className={`flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium whitespace-nowrap ${
                          active
                            ? 'bg-teal-700 text-white shadow-sm'
                            : 'text-slate-300 hover:bg-white/[0.06] hover:text-white'
                        }`}
                      >
                        <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-white' : 'text-slate-400'}`} />
                        <span>{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </nav>

          <div className="border-t border-white/[0.08] p-3.5">
            <button
              type="button"
              onClick={handleLogout}
              className="flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium text-slate-300 hover:bg-white/[0.06] hover:text-white"
            >
              <LogOut className="h-4 w-4 shrink-0 text-slate-400" />
              <span>Sair do Sistema</span>
            </button>
          </div>
        </aside>

        {/* Main Content */}
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-30 flex h-[4.25rem] items-center justify-between gap-4 border-b border-slate-200/80 bg-white/95 px-4 backdrop-blur-md dark:border-slate-800/80 dark:bg-[#0B111E]/90 sm:px-6 lg:px-8">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                aria-label="Abrir menu lateral"
                className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 lg:hidden"
              >
                <Menu className="h-5 w-5" />
              </button>
              <div className="min-w-0">
                <h1 className="truncate font-display text-lg font-semibold tracking-tight text-slate-900 dark:text-slate-100">
                  {currentNav.label}
                </h1>
                <p className="hidden truncate text-sm font-normal text-slate-600 dark:text-slate-400 sm:block">
                  {currentNav.subtitle}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              <ThemeToggle theme={theme} onToggle={toggleTheme} />
              <button
                type="button"
                onClick={() => setActiveTab('simulator')}
                className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-teal-800 whitespace-nowrap shrink-0"
              >
                <Plus className="h-4 w-4" />
                <span>Nova Venda</span>
              </button>
            </div>
          </header>

          <main className="flex-1 p-4 sm:p-6 lg:p-8">
            <div key={activeTab} className="mx-auto max-w-7xl animate-tab-in">
              {activeTab === 'dashboard' && (
                <DashboardView
                  data={dashboard}
                  devicesCount={devices.length}
                  loading={loadingData}
                  isDark={isDark}
                  onNavigate={(tab) => setActiveTab(tab)}
                  onSelectClient={(clientId) => {
                    setSelectedClientId(clientId);
                    setActiveTab('clients');
                  }}
                />
              )}

              {activeTab === 'catalog' && (
                <CatalogView
                  devices={devices}
                  onRefresh={loadAllData}
                  onSimulateDevice={(device) => {
                    setSimulatorDeviceId(device.id);
                    setActiveTab('simulator');
                  }}
                  onNotify={notify}
                />
              )}

              {activeTab === 'products' && (
                <ProductsView
                  products={products}
                  onRefresh={loadAllData}
                  onNotify={notify}
                />
              )}

              {activeTab === 'simulator' && (
                <SimulatorView
                  devices={devices}
                  clients={clients}
                  selectedDeviceId={simulatorDeviceId}
                  onSelectDeviceId={setSimulatorDeviceId}
                  onSaleConfirmed={async () => {
                    await loadAllData();
                    setActiveTab('installments');
                  }}
                  onRefreshData={loadAllData}
                  onGoToCatalog={() => setActiveTab('catalog')}
                  onNotify={notify}
                />
              )}

              {activeTab === 'clients' && (
                <ClientsView
                  clients={clients}
                  selectedClientId={selectedClientId}
                  onSelectClientId={setSelectedClientId}
                  onRefresh={loadAllData}
                  onGoToInstallments={(searchText) => {
                    setInstallmentsSearch(searchText);
                    setActiveTab('installments');
                  }}
                  onNotify={notify}
                />
              )}

              {activeTab === 'installments' && (
                <InstallmentsView
                  installments={installments}
                  storeName={authStatus.storeName}
                  initialSearch={installmentsSearch}
                  onRefresh={loadAllData}
                  onGoToSimulator={() => setActiveTab('simulator')}
                  onNotify={notify}
                />
              )}

              {activeTab === 'reports' && <ReportsView clients={clients} onNotify={notify} />}

              {activeTab === 'security' && (
                <SecurityView
                  storeName={authStatus.storeName}
                  envManaged={authStatus.envManaged}
                  onStoreNameChanged={(next) =>
                    setAuthStatus((prev) => ({ ...prev, storeName: next }))
                  }
                  onAccountUpdated={(meta) =>
                    setAuthStatus((prev) => ({
                      ...prev,
                      storeName: meta.storeName,
                      emailConfigured: meta.emailConfigured,
                      maskedEmail: meta.maskedEmail,
                      smtpConfigured: meta.smtpConfigured,
                    }))
                  }
                  onNotify={notify}
                />
              )}
            </div>
          </main>
        </div>

        <ToastContainer
          toasts={toasts}
          onDismiss={handleDismissToast}
          onPause={handlePauseToast}
          onResume={handleResumeToast}
          onExpireCheck={handleExpireCheck}
        />
      </div>
  );
}
