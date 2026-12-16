import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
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
import { setAuthToken } from './api/client';
import { AuthGate, PENDING_STORE_NAME_KEY } from './components/AuthGate';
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
import { auth } from './firebase';
import { useTheme } from './hooks/useTheme';
import {
  ensureStoreProfile,
  loadStoreSnapshot,
  runOverdueWhatsappBatchInStore,
  type StoreSnapshot,
} from './services/firestoreStore';
import { getTodayIsoDate } from './shared/validators';
import { isAutoRunWindowOpen } from './shared/whatsappAutomation';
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
      { id: 'security', label: 'Configurações', subtitle: 'Backup, e-mail e disparo WhatsApp', icon: ShieldCheck },
    ],
  },
];

const ALL_NAV_ITEMS = NAV_GROUPS.flatMap((g) => g.items);

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [verifiedNonce, setVerifiedNonce] = useState(0);
  const welcomedUidRef = useRef<string | null>(null);
  const autoWhatsappRunKeyRef = useRef<string | null>(null);

  const [snapshot, setSnapshot] = useState<StoreSnapshot | null>(null);
  const [loadingData, setLoadingData] = useState(false);

  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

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
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
      if (!user) {
        setAuthToken(null);
        setSnapshot(null);
        welcomedUidRef.current = null;
      }
    });
    return unsubscribe;
  }, []);

  const loadAllData = useCallback(async () => {
    const activeUser = auth.currentUser;
    if (!activeUser || !activeUser.emailVerified) return;

    setLoadingData(true);
    try {
      let preferredName: string | undefined;
      try {
        const stored = sessionStorage.getItem(PENDING_STORE_NAME_KEY);
        if (stored) {
          preferredName = stored;
        }
      } catch {
        // ignore storage restriction
      }

      if (preferredName) {
        await ensureStoreProfile(activeUser, preferredName);
        try {
          sessionStorage.removeItem(PENDING_STORE_NAME_KEY);
        } catch {
          // ignore
        }
      }

      const nextSnapshot = await loadStoreSnapshot(activeUser);
      setSnapshot(nextSnapshot);

      if (welcomedUidRef.current !== activeUser.uid) {
        welcomedUidRef.current = activeUser.uid;
        notify(`Sessão liberada para ${nextSnapshot.storeConfig.storeName}.`, 'info', {
          title: 'Bem-vindo ao sistema',
          iconKind: 'security',
          durationMs: 4000,
        });
      }

      const todayIso = getTodayIsoDate();
      const autoRunKey = `${activeUser.uid}:${todayIso}`;
      if (
        autoWhatsappRunKeyRef.current !== autoRunKey &&
        isAutoRunWindowOpen({
          settings: nextSnapshot.whatsappAutomation,
          todayIso,
        })
      ) {
        autoWhatsappRunKeyRef.current = autoRunKey;
        void runOverdueWhatsappBatchInStore({
          uid: activeUser.uid,
          snapshot: nextSnapshot,
          isAutomaticRun: true,
        })
          .then(async (res) => {
            if (res.candidatesCount > 0) {
              notify(
                `Disparo automático WhatsApp: ${res.sentCount} lembrete(s) enviado(s) para parcelas vencidas.`,
                res.failedCount > 0 && res.sentCount === 0 ? 'error' : 'success',
              );
            }
            const refreshed = await loadStoreSnapshot(activeUser).catch(() => null);
            if (refreshed) setSnapshot(refreshed);
          })
          .catch(() => {
            // keep session smooth even if external webhook temporarily unreachable
          });
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao carregar dados da loja.', 'error');
    } finally {
      setLoadingData(false);
    }
  }, [notify]);

  const isEmailVerified = Boolean(firebaseUser?.emailVerified);

  useEffect(() => {
    if (authReady && firebaseUser && isEmailVerified) {
      void loadAllData();
    }
  }, [authReady, firebaseUser, isEmailVerified, verifiedNonce, loadAllData]);

  async function handleLogout() {
    try {
      await signOut(auth);
    } catch {
      // ignore error on signout
    }
    setAuthToken(null);
    setSnapshot(null);
    setToasts([]);
    setActiveTab('dashboard');
    welcomedUidRef.current = null;
    autoWhatsappRunKeyRef.current = null;
  }

  if (!authReady) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F3F5F8] text-sm font-medium text-slate-600 dark:bg-[#070B14] dark:text-slate-300">
        Carregando sistema...
      </div>
    );
  }

  if (!firebaseUser || !firebaseUser.emailVerified) {
    return (
      <AuthGate
        pendingVerificationUser={firebaseUser && !firebaseUser.emailVerified ? firebaseUser : null}
        onVerifiedRefresh={() => setVerifiedNonce((n) => n + 1)}
        theme={theme}
        onToggleTheme={toggleTheme}
      />
    );
  }

  const currentNav = ALL_NAV_ITEMS.find((n) => n.id === activeTab) ?? ALL_NAV_ITEMS[0];
  const activeStoreName =
    snapshot?.storeConfig.storeName || firebaseUser.displayName || 'CrediCell Celulares';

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
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-teal-500/15 text-teal-400 ring-1 ring-teal-400/25">
              <Smartphone className="h-4 w-4" />
            </div>
            <span className="truncate font-display text-base font-bold tracking-tight text-white">
              {activeStoreName}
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
            onClick={() => void handleLogout()}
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
          <div className="flex min-w-0 items-center gap-3">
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

          <div className="flex shrink-0 items-center gap-2.5">
            <ThemeToggle theme={theme} onToggle={toggleTheme} />
            <button
              type="button"
              onClick={() => setActiveTab('simulator')}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-teal-800 whitespace-nowrap"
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
                data={snapshot?.dashboard ?? null}
                devicesCount={snapshot?.devices.length ?? 0}
                loading={loadingData}
                isDark={isDark}
                onNavigate={(tab) => setActiveTab(tab)}
                onSelectClient={(clientId) => {
                  setSelectedClientId(clientId);
                  setActiveTab('clients');
                }}
              />
            )}

            {activeTab !== 'dashboard' && !snapshot && (
              <div className="rounded-2xl border border-slate-200/90 bg-white p-10 text-center text-sm font-medium text-slate-600 dark:border-slate-800/90 dark:bg-[#0E1525] dark:text-slate-300">
                Carregando dados da nuvem...
              </div>
            )}

            {snapshot && activeTab === 'catalog' && (
              <CatalogView
                uid={firebaseUser.uid}
                storeConfig={snapshot.storeConfig}
                smtpConfig={snapshot.smtpConfig}
                devices={snapshot.devices}
                contracts={snapshot.contracts}
                onRefresh={loadAllData}
                onSimulateDevice={(device) => {
                  setSimulatorDeviceId(device.id);
                  setActiveTab('simulator');
                }}
                onNotify={notify}
              />
            )}

            {snapshot && activeTab === 'products' && (
              <ProductsView
                uid={firebaseUser.uid}
                storeConfig={snapshot.storeConfig}
                smtpConfig={snapshot.smtpConfig}
                products={snapshot.products}
                onRefresh={loadAllData}
                onNotify={notify}
              />
            )}

            {snapshot && activeTab === 'simulator' && (
              <SimulatorView
                uid={firebaseUser.uid}
                storeConfig={snapshot.storeConfig}
                smtpConfig={snapshot.smtpConfig}
                contractsCount={snapshot.contracts.length}
                devices={snapshot.devices}
                clients={snapshot.clients}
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

            {snapshot && activeTab === 'clients' && (
              <ClientsView
                uid={firebaseUser.uid}
                snapshot={snapshot}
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

            {snapshot && activeTab === 'installments' && (
              <InstallmentsView
                uid={firebaseUser.uid}
                snapshot={snapshot}
                initialSearch={installmentsSearch}
                onRefresh={loadAllData}
                onGoToSimulator={() => setActiveTab('simulator')}
                onNotify={notify}
              />
            )}

            {snapshot && activeTab === 'reports' && (
              <ReportsView snapshot={snapshot} onNotify={notify} />
            )}

            {snapshot && activeTab === 'security' && (
              <SecurityView
                uid={firebaseUser.uid}
                firebaseUser={firebaseUser}
                snapshot={snapshot}
                onRefresh={loadAllData}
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
