import { useEffect, useState, type FormEvent } from 'react';
import {
  EmailAuthProvider,
  reauthenticateWithCredential,
  sendPasswordResetEmail,
  updatePassword,
  type User,
} from 'firebase/auth';
import {
  CheckCircle2,
  Cloud,
  Database,
  Download,
  KeyRound,
  Mail,
  RefreshCw,
  Send,
  Server,
  Shield,
} from 'lucide-react';
import { apiRequest } from '../api/client';
import { auth } from '../firebase';
import {
  exportStoreBackupJson,
  recordEmailLogDoc,
  saveSmtpConfigInStore,
  updateStoreAccountInStore,
  type StoreSnapshot,
} from '../services/firestoreStore';
import type { EmailLogItem, EmailRealtimePreferences } from '../shared/types';
import { formatDateBR } from '../shared/validators';
import { CollectionTemplatesSection } from './CollectionTemplatesSection';
import { WhatsappAutomationSection } from './WhatsappAutomationSection';

interface SecurityViewProps {
  uid: string;
  firebaseUser: User;
  snapshot: StoreSnapshot;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

type AccountSubTab = 'account' | 'realtime' | 'outbox';

interface SmtpTestFeedback {
  ok: boolean;
  message: string;
  recipient?: string;
}

export function SecurityView({
  uid,
  firebaseUser,
  snapshot,
  onRefresh,
  onNotify,
}: SecurityViewProps) {
  const logs = snapshot.auditLogs;
  const recentEmails = snapshot.emailLogs;
  const [exportingBackup, setExportingBackup] = useState(false);
  const [subTab, setSubTab] = useState<AccountSubTab>('account');

  // Unified store account + email state
  const [nextStoreName, setNextStoreName] = useState(snapshot.storeConfig.storeName);
  const [adminEmail, setAdminEmail] = useState(snapshot.storeConfig.adminEmail);
  const [emailRealtimeEnabled, setEmailRealtimeEnabled] = useState(
    snapshot.storeConfig.emailRealtimeEnabled,
  );
  const [prefs, setPrefs] = useState<EmailRealtimePreferences>(snapshot.storeConfig.emailPrefs);

  // Cloud SMTP config state
  const [smtpHost, setSmtpHost] = useState(snapshot.smtpConfig.host);
  const [smtpPort, setSmtpPort] = useState(String(snapshot.smtpConfig.port || 465));
  const [smtpSecure, setSmtpSecure] = useState(snapshot.smtpConfig.secure);
  const [smtpUser, setSmtpUser] = useState(snapshot.smtpConfig.user);
  const [smtpPassword, setSmtpPassword] = useState('');
  const [smtpFrom, setSmtpFrom] = useState(snapshot.smtpConfig.from);
  const [smtpTestRecipient, setSmtpTestRecipient] = useState(
    snapshot.storeConfig.adminEmail || snapshot.smtpConfig.user || '',
  );
  const [savingSmtp, setSavingSmtp] = useState(false);
  const [testingSmtp, setTestingSmtp] = useState(false);
  const [smtpFeedback, setSmtpFeedback] = useState<SmtpTestFeedback | null>(null);

  const [savingAccount, setSavingAccount] = useState(false);

  // Firebase Auth password management
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);
  const [sendingResetEmail, setSendingResetEmail] = useState(false);

  useEffect(() => {
    setNextStoreName(snapshot.storeConfig.storeName);
    setAdminEmail(snapshot.storeConfig.adminEmail);
    setEmailRealtimeEnabled(snapshot.storeConfig.emailRealtimeEnabled);
    setPrefs(snapshot.storeConfig.emailPrefs);
    setSmtpHost(snapshot.smtpConfig.host);
    setSmtpPort(String(snapshot.smtpConfig.port || 465));
    setSmtpSecure(snapshot.smtpConfig.secure);
    setSmtpUser(snapshot.smtpConfig.user);
    setSmtpFrom(snapshot.smtpConfig.from);
    setSmtpTestRecipient(
      (prev) => prev || snapshot.storeConfig.adminEmail || snapshot.smtpConfig.user || '',
    );
  }, [snapshot]);

  const hasPasswordProvider = firebaseUser.providerData.some((p) => p.providerId === 'password');
  const hasGoogleProvider = firebaseUser.providerData.some((p) => p.providerId === 'google.com');
  const smtpHasPassword = Boolean(snapshot.smtpConfig.encryptedPassword);
  const smtpConfigured = snapshot.smtpConfig.configured;

  async function handleExportCloudBackup() {
    setExportingBackup(true);
    try {
      const filename = await exportStoreBackupJson({ uid, snapshot });
      onNotify(`Backup em nuvem "${filename}" exportado com sucesso.`);
      await onRefresh();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setExportingBackup(false);
    }
  }

  async function saveUnifiedSettings(successMessage: string) {
    setSavingAccount(true);
    try {
      await updateStoreAccountInStore({
        uid,
        storeName: nextStoreName,
        adminEmail,
        emailRealtimeEnabled,
        emailPrefs: prefs,
      });
      onNotify(successMessage);
      await onRefresh();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSavingAccount(false);
    }
  }

  async function handleSaveAccount(e: FormEvent) {
    e.preventDefault();
    await saveUnifiedSettings('Dados da loja e e-mail de alertas atualizados.');
  }

  async function handleSaveRealtime(e: FormEvent) {
    e.preventDefault();
    await saveUnifiedSettings('Preferências de e-mail em tempo real salvas.');
  }

  async function handleSaveSmtp(e: FormEvent) {
    e.preventDefault();
    setSavingSmtp(true);
    setSmtpFeedback(null);
    try {
      const saved = await saveSmtpConfigInStore({
        uid,
        current: snapshot.smtpConfig,
        input: {
          host: smtpHost,
          port: Number(smtpPort) || 465,
          secure: smtpSecure,
          user: smtpUser,
          password: smtpPassword || undefined,
          from: smtpFrom,
        },
      });
      setSmtpPassword('');
      onNotify(
        saved.configured
          ? 'Credenciais SMTP criptografadas e salvas na nuvem.'
          : 'Configurações SMTP atualizadas.',
      );
      await onRefresh();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSavingSmtp(false);
    }
  }

  async function handleTestSmtpConnection() {
    setTestingSmtp(true);
    setSmtpFeedback(null);
    try {
      const res = await apiRequest<{
        ok: boolean;
        message: string;
        log: Omit<EmailLogItem, 'id'>;
      }>('/api/security/smtp/test-stateless', {
        method: 'POST',
        body: JSON.stringify({
          storeName: nextStoreName || snapshot.storeConfig.storeName,
          adminEmail,
          to: smtpTestRecipient || adminEmail || smtpUser || undefined,
          smtp: {
            host: smtpHost || undefined,
            port: Number(smtpPort) || 465,
            secure: smtpSecure,
            user: smtpUser || undefined,
            password: smtpPassword || undefined,
            encryptedPassword: !smtpPassword ? snapshot.smtpConfig.encryptedPassword : undefined,
            from: smtpFrom || undefined,
          },
        }),
      });
      await recordEmailLogDoc(uid, res.log).catch(() => {});
      setSmtpFeedback({
        ok: res.ok,
        message: res.message,
        recipient: res.log.recipient,
      });
      onNotify(res.message, res.ok ? 'success' : 'error');
      await onRefresh();
    } catch (err) {
      const msg = (err as Error).message;
      setSmtpFeedback({ ok: false, message: msg });
      onNotify(msg, 'error');
    } finally {
      setTestingSmtp(false);
    }
  }

  async function handleChangePassword(e: FormEvent) {
    e.preventDefault();
    if (!firebaseUser.email) {
      onNotify('Esta conta não possui um e-mail vinculado para alteração de senha.', 'error');
      return;
    }
    if (newPassword.trim().length < 6) {
      onNotify('A nova senha deve ter pelo menos 6 caracteres.', 'error');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      onNotify('A confirmação da nova senha não confere.', 'error');
      return;
    }

    setSavingPassword(true);
    try {
      const cred = EmailAuthProvider.credential(firebaseUser.email, currentPassword);
      await reauthenticateWithCredential(firebaseUser, cred);
      await updatePassword(firebaseUser, newPassword.trim());
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      onNotify('Senha da conta alterada com segurança.');
    } catch (err) {
      const code = typeof err === 'object' && err !== null && 'code' in err ? String((err as { code?: unknown }).code) : '';
      if (code === 'auth/wrong-password' || code === 'auth/invalid-credential') {
        onNotify('A senha atual informada está incorreta.', 'error');
      } else {
        onNotify((err as Error).message, 'error');
      }
    } finally {
      setSavingPassword(false);
    }
  }

  async function handleSendPasswordResetEmail() {
    if (!firebaseUser.email) return;
    setSendingResetEmail(true);
    try {
      await sendPasswordResetEmail(auth, firebaseUser.email);
      onNotify(`Enviamos um link para redefinir/definir senha em ${firebaseUser.email}.`);
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSendingResetEmail(false);
    }
  }

  function applySmtpPreset(preset: 'gmail' | 'outlook' | 'custom') {
    if (preset === 'gmail') {
      setSmtpHost('smtp.gmail.com');
      setSmtpPort('465');
      setSmtpSecure(true);
      if (!smtpUser && adminEmail) setSmtpUser(adminEmail);
    } else if (preset === 'outlook') {
      setSmtpHost('smtp-mail.outlook.com');
      setSmtpPort('587');
      setSmtpSecure(false);
      if (!smtpUser && adminEmail) setSmtpUser(adminEmail);
    } else {
      setSmtpHost('');
      setSmtpPort('587');
      setSmtpSecure(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Cloud Backup Section */}
        <section className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800/90 dark:bg-[#0E1525] lg:col-span-5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-teal-50 text-teal-700 dark:bg-teal-500/15 dark:text-teal-400">
              <Cloud className="h-4 w-4" />
            </div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Backup em Nuvem (Firestore / JSON)
            </h3>
          </div>
          <p className="mt-2 text-sm font-normal leading-relaxed text-slate-600 dark:text-slate-400">
            Seus dados ficam sincronizados continuamente na nuvem por conta. Exporte uma cópia completa em JSON quando quiser.
          </p>

          <div className="mt-4 flex flex-wrap gap-3">
            <button
              type="button"
              disabled={exportingBackup}
              onClick={() => void handleExportCloudBackup()}
              className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-teal-800 disabled:opacity-60 dark:bg-teal-600 dark:hover:bg-teal-500"
            >
              <Download className="h-4 w-4" />
              <span>{exportingBackup ? 'Exportando JSON...' : 'Exportar Backup Completo (.json)'}</span>
            </button>
          </div>

          <div className="mt-5 rounded-xl border border-slate-200/90 bg-[#F8FAFC] p-4 dark:border-slate-800 dark:bg-[#141D30]">
            <div className="flex items-center gap-2 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
              <CheckCircle2 className="h-4 w-4" />
              <span>Banco em Nuvem Sincronizado</span>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2 text-xs text-slate-600 dark:text-slate-300">
              <div className="flex items-center justify-between rounded-lg bg-white px-3 py-2 dark:bg-[#0E1525]">
                <span>Aparelhos</span>
                <strong className="font-mono">{snapshot.devices.length}</strong>
              </div>
              <div className="flex items-center justify-between rounded-lg bg-white px-3 py-2 dark:bg-[#0E1525]">
                <span>Produtos</span>
                <strong className="font-mono">{snapshot.products.length}</strong>
              </div>
              <div className="flex items-center justify-between rounded-lg bg-white px-3 py-2 dark:bg-[#0E1525]">
                <span>Clientes</span>
                <strong className="font-mono">{snapshot.clients.length}</strong>
              </div>
              <div className="flex items-center justify-between rounded-lg bg-white px-3 py-2 dark:bg-[#0E1525]">
                <span>Contratos</span>
                <strong className="font-mono">{snapshot.contracts.length}</strong>
              </div>
              <div className="flex items-center justify-between rounded-lg bg-white px-3 py-2 dark:bg-[#0E1525]">
                <span>Parcelas</span>
                <strong className="font-mono">{snapshot.installments.length}</strong>
              </div>
              <div className="flex items-center justify-between rounded-lg bg-white px-3 py-2 dark:bg-[#0E1525]">
                <span>Pagamentos</span>
                <strong className="font-mono">{snapshot.payments.length}</strong>
              </div>
            </div>
          </div>
        </section>

        {/* Store Account, Firebase Password & Real-Time Email Space */}
        <section className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800/90 dark:bg-[#0E1525] lg:col-span-7">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-slate-100 text-slate-800 dark:bg-slate-800 dark:text-slate-200">
                <Mail className="h-4 w-4" />
              </div>
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Conta da Loja, Acesso &amp; E-mail em Tempo Real
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Gerencie o nome da loja nos recibos, o e-mail de alertas e as credenciais de login.
                </p>
              </div>
            </div>

            <span
              className={`inline-flex items-center rounded-lg px-2.5 py-1 text-xs font-semibold ${
                smtpConfigured
                  ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
                  : 'bg-amber-50 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300'
              }`}
            >
              {smtpConfigured ? 'SMTP Conectado' : 'SMTP Pendente'}
            </span>
          </div>

          <div className="mt-4 grid grid-cols-3 gap-1 rounded-xl bg-slate-100 p-1 dark:bg-[#141D30]">
            <button
              type="button"
              onClick={() => setSubTab('account')}
              className={`rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${
                subTab === 'account'
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-[#090D16] dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              Conta e Acesso
            </button>
            <button
              type="button"
              onClick={() => setSubTab('realtime')}
              className={`rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${
                subTab === 'realtime'
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-[#090D16] dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              Preferências de Envio
            </button>
            <button
              type="button"
              onClick={() => setSubTab('outbox')}
              className={`rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${
                subTab === 'outbox'
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-[#090D16] dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              Envios ({recentEmails.length})
            </button>
          </div>

          {subTab === 'account' && (
            <div className="mt-5 space-y-5">
              <form onSubmit={handleSaveAccount} className="space-y-3.5">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="sec-store" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                      Nome da Loja nos Recibos
                    </label>
                    <input
                      id="sec-store"
                      type="text"
                      value={nextStoreName}
                      onChange={(e) => setNextStoreName(e.target.value)}
                      className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
                      required
                    />
                  </div>
                  <div>
                    <label htmlFor="sec-email" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                      E-mail para Receber Alertas
                    </label>
                    <input
                      id="sec-email"
                      type="email"
                      value={adminEmail}
                      onChange={(e) => setAdminEmail(e.target.value)}
                      placeholder="loja@email.com"
                      className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
                      required
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={emailRealtimeEnabled}
                      onChange={(e) => setEmailRealtimeEnabled(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                    />
                    <span>Enviar movimentações em tempo real para este e-mail</span>
                  </label>

                  <button
                    type="submit"
                    disabled={savingAccount}
                    className="rounded-xl bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-60 dark:bg-teal-600 dark:hover:bg-teal-500"
                  >
                    {savingAccount ? 'Salvando...' : 'Salvar Dados da Loja'}
                  </button>
                </div>
              </form>

              <div className="border-t border-slate-100 pt-4 dark:border-slate-800">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-semibold text-slate-800 dark:text-slate-200">
                    <KeyRound className="h-4 w-4 text-teal-700 dark:text-teal-400" />
                    <span>Segurança da Conta</span>
                  </div>
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    Conectado como <strong className="text-slate-700 dark:text-slate-200">{firebaseUser.email}</strong>
                    {hasGoogleProvider ? ' (Google)' : hasPasswordProvider ? ' (E-mail e senha)' : ''}
                  </span>
                </div>

                {hasPasswordProvider ? (
                  <form onSubmit={handleChangePassword} className="mt-3 space-y-3">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <div>
                        <label htmlFor="sec-cur-pw" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                          Senha Atual
                        </label>
                        <input
                          id="sec-cur-pw"
                          type="password"
                          value={currentPassword}
                          onChange={(e) => setCurrentPassword(e.target.value)}
                          className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
                          required
                        />
                      </div>
                      <div>
                        <label htmlFor="sec-new-pw" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                          Nova Senha
                        </label>
                        <input
                          id="sec-new-pw"
                          type="password"
                          value={newPassword}
                          onChange={(e) => setNewPassword(e.target.value)}
                          placeholder="Mínimo 6 caracteres"
                          className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100 dark:placeholder:text-slate-500"
                          required
                        />
                      </div>
                      <div>
                        <label htmlFor="sec-confirm-pw" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                          Confirmar Nova Senha
                        </label>
                        <input
                          id="sec-confirm-pw"
                          type="password"
                          value={confirmNewPassword}
                          onChange={(e) => setConfirmNewPassword(e.target.value)}
                          placeholder="Repita a senha"
                          className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100 dark:placeholder:text-slate-500"
                          required
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <button
                        type="submit"
                        disabled={savingPassword}
                        className="rounded-xl bg-[#090D16] px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60 dark:bg-teal-600 dark:hover:bg-teal-500"
                      >
                        {savingPassword ? 'Alterando...' : 'Alterar Senha'}
                      </button>

                      <button
                        type="button"
                        disabled={sendingResetEmail}
                        onClick={() => void handleSendPasswordResetEmail()}
                        className="rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:bg-[#141D30] dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
                      >
                        {sendingResetEmail ? 'Enviando...' : 'Enviar E-mail de Redefinição de Senha'}
                      </button>
                    </div>
                  </form>
                ) : (
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-[#F8FAFC] p-3.5 text-sm text-slate-600 dark:bg-[#141D30] dark:text-slate-300">
                    <p className="text-xs leading-relaxed">
                      Sua conta está protegida pelo login com Google. Caso deseje definir uma senha adicional para o mesmo e-mail, solicite um link por e-mail.
                    </p>
                    <button
                      type="button"
                      disabled={sendingResetEmail}
                      onClick={() => void handleSendPasswordResetEmail()}
                      className="rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:bg-[#0E1525] dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
                    >
                      {sendingResetEmail ? 'Enviando...' : 'Enviar E-mail de Redefinição de Senha'}
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {subTab === 'realtime' && (
            <form onSubmit={handleSaveRealtime} className="mt-5 space-y-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Eventos Enviados em Tempo Real
                </p>
                <div className="mt-2.5 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {[
                    ['sales', 'Novas vendas e contratos'],
                    ['payments', 'Baixas e recebimentos de parcelas'],
                    ['clients', 'Cadastro e edição de clientes'],
                    ['stockAlerts', 'Alertas de estoque baixo ou esgotado'],
                    ['securityAndBackups', 'Alterações de segurança e backups'],
                    ['clientReceipts', 'Enviar cópia ao e-mail do cliente'],
                  ].map(([key, label]) => (
                    <label
                      key={key}
                      className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-slate-200/80 bg-[#F8FAFC] px-3.5 py-2.5 text-xs font-medium text-slate-700 dark:border-slate-800 dark:bg-[#141D30] dark:text-slate-200"
                    >
                      <input
                        type="checkbox"
                        checked={prefs[key as keyof EmailRealtimePreferences]}
                        onChange={(e) =>
                          setPrefs((prev) => ({
                            ...prev,
                            [key]: e.target.checked,
                          }))
                        }
                        className="h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                      />
                      <span>{label}</span>
                    </label>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-4 dark:border-slate-800">
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Configure o servidor de envio na seção <strong>Servidor SMTP</strong> logo abaixo.
                </p>
                <button
                  type="submit"
                  disabled={savingAccount}
                  className="rounded-xl bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-60 dark:bg-teal-600 dark:hover:bg-teal-500"
                >
                  {savingAccount ? 'Salvando...' : 'Salvar Preferências'}
                </button>
              </div>
            </form>
          )}

          {subTab === 'outbox' && (
            <div className="mt-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  Disparos gerados em tempo real para vendas, baixas, cadastros e testes SMTP.
                </p>
                <button
                  type="button"
                  onClick={() => void onRefresh()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>Atualizar</span>
                </button>
              </div>

              {recentEmails.length === 0 ? (
                <p className="rounded-xl border border-slate-200/80 bg-[#F8FAFC] p-4 text-sm text-slate-600 dark:border-slate-800 dark:bg-[#141D30] dark:text-slate-400">
                  Nenhum envio registrado ainda. Cadastre um cliente, faça uma venda ou teste a conexão SMTP abaixo.
                </p>
              ) : (
                <div className="max-h-72 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200/90 dark:divide-slate-800 dark:border-slate-800">
                  {recentEmails.map((mail) => (
                    <div key={mail.id} className="space-y-1 px-4 py-3 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-slate-900 dark:text-slate-100">
                          {mail.subject}
                        </span>
                        <span
                          className={`rounded-md px-2 py-0.5 font-semibold ${
                            mail.status === 'enviado'
                              ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
                              : mail.status === 'pendente_smtp'
                                ? 'bg-amber-50 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300'
                                : 'bg-red-50 text-red-700 dark:bg-red-500/15 dark:text-red-300'
                          }`}
                        >
                          {mail.status === 'enviado'
                            ? 'Enviado'
                            : mail.status === 'pendente_smtp'
                              ? 'Aguardando SMTP'
                              : 'Erro'}
                        </span>
                      </div>
                      <p className="text-slate-500 dark:text-slate-400">
                        Para: <span className="font-medium text-slate-700 dark:text-slate-300">{mail.recipient}</span> ·{' '}
                        {formatDateBR(mail.created_at)} {mail.created_at.slice(11, 16)}
                      </p>
                      <p className="line-clamp-2 text-slate-600 dark:text-slate-300">{mail.preview_text}</p>
                      {mail.error_message && (
                        <p className="text-[11px] text-amber-700 dark:text-amber-300">{mail.error_message}</p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      {/* Dedicated SMTP Configuration Section */}
      <section className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800/90 dark:bg-[#0E1525]">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-teal-50 text-teal-700 dark:bg-teal-500/15 dark:text-teal-400">
              <Server className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Servidor de E-mail (SMTP)
              </h3>
              <p className="mt-0.5 text-sm font-normal text-slate-600 dark:text-slate-400">
                Defina ou atualize o servidor SMTP da loja e valide a conexão com um e-mail real de verificação.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => applySmtpPreset('gmail')}
              className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              Gmail
            </button>
            <button
              type="button"
              onClick={() => applySmtpPreset('outlook')}
              className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              Outlook
            </button>
            <button
              type="button"
              onClick={() => applySmtpPreset('custom')}
              className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              Personalizado
            </button>
          </div>
        </div>

        <form onSubmit={handleSaveSmtp} className="mt-5 space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-12">
            <div className="sm:col-span-5">
              <label htmlFor="smtp-host" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                Host SMTP
              </label>
              <input
                id="smtp-host"
                type="text"
                value={smtpHost}
                onChange={(e) => setSmtpHost(e.target.value)}
                placeholder="smtp.gmail.com"
                className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
                required
              />
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="smtp-port" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                Porta
              </label>
              <input
                id="smtp-port"
                type="number"
                min={1}
                max={65535}
                value={smtpPort}
                onChange={(e) => setSmtpPort(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm tabular-nums focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
                required
              />
            </div>

            <div className="flex items-end pb-2 sm:col-span-5">
              <label className="inline-flex cursor-pointer items-center gap-2.5 text-sm font-medium text-slate-700 dark:text-slate-300">
                <input
                  id="smtp-secure"
                  type="checkbox"
                  checked={smtpSecure}
                  onChange={(e) => setSmtpSecure(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                />
                <span>Conexão segura SSL / TLS (recomendado na porta 465)</span>
              </label>
            </div>

            <div className="sm:col-span-4">
              <label htmlFor="smtp-user" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                Usuário SMTP
              </label>
              <input
                id="smtp-user"
                type="text"
                value={smtpUser}
                onChange={(e) => setSmtpUser(e.target.value)}
                placeholder="contato@sualoja.com"
                className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
                required
              />
            </div>

            <div className="sm:col-span-4">
              <label htmlFor="smtp-pass" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                Senha SMTP {smtpHasPassword ? '(salva)' : ''}
              </label>
              <input
                id="smtp-pass"
                type="password"
                value={smtpPassword}
                onChange={(e) => setSmtpPassword(e.target.value)}
                placeholder={smtpHasPassword ? '•••••• (manter senha salva)' : 'Senha de aplicativo'}
                className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100 dark:placeholder:text-slate-500"
                required={!smtpHasPassword}
              />
            </div>

            <div className="sm:col-span-4">
              <label htmlFor="smtp-from" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                Remetente (Opcional)
              </label>
              <input
                id="smtp-from"
                type="text"
                value={smtpFrom}
                onChange={(e) => setSmtpFrom(e.target.value)}
                placeholder="CrediCell <contato@sualoja.com>"
                className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
              />
            </div>

            <div className="sm:col-span-5">
              <label
                htmlFor="smtp-test-recipient"
                className="block text-sm font-medium text-slate-700 dark:text-slate-300"
              >
                E-mail de Destino para Teste de Verificação
              </label>
              <input
                id="smtp-test-recipient"
                type="email"
                value={smtpTestRecipient}
                onChange={(e) => setSmtpTestRecipient(e.target.value)}
                placeholder={adminEmail || 'contato@sualoja.com'}
                className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button
              type="submit"
              disabled={savingSmtp}
              className="rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-teal-800 disabled:opacity-60 dark:bg-teal-600 dark:hover:bg-teal-500"
            >
              {savingSmtp ? 'Salvando SMTP...' : 'Salvar Credenciais SMTP'}
            </button>

            <button
              type="button"
              disabled={testingSmtp}
              onClick={() => void handleTestSmtpConnection()}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:bg-[#141D30] dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <Send className="h-4 w-4" />
              <span>{testingSmtp ? 'Testando conexão...' : 'Testar Conexão e Enviar E-mail'}</span>
            </button>
          </div>
        </form>

        {smtpFeedback && (
          <div
            role="status"
            className={`mt-4 rounded-xl border px-4 py-3 text-sm ${
              smtpFeedback.ok
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-200'
                : 'border-red-200 bg-red-50 text-red-700 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300'
            }`}
          >
            {smtpFeedback.message}
          </div>
        )}
      </section>

      {/* Dedicated WhatsApp & SMS Billing Templates Section */}
      <CollectionTemplatesSection
        uid={uid}
        storeName={nextStoreName || snapshot.storeConfig.storeName}
        initialTemplates={snapshot.storeConfig.collectionTemplates}
        onNotify={onNotify}
        onChanged={onRefresh}
      />

      {/* Dedicated WhatsApp Automatic Overdue Reminders Section */}
      <WhatsappAutomationSection
        uid={uid}
        snapshot={snapshot}
        onRefresh={onRefresh}
        onNotify={onNotify}
      />

      {/* Audit Log */}
      <section className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800/90 dark:bg-[#0E1525]">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300">
            <Shield className="h-4 w-4" />
          </div>
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Registro de Alterações Importantes
            </h3>
            <p className="mt-0.5 text-sm font-normal text-slate-600 dark:text-slate-400">
              Histórico automático de vendas, pagamentos, alterações de cadastro, templates e backups
            </p>
          </div>
        </div>

        <div className="mt-5 max-h-96 overflow-y-auto rounded-2xl border border-slate-200/90 dark:border-slate-800/90">
          {logs.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 p-8 text-center text-sm text-slate-500 dark:text-slate-400">
              <Database className="h-5 w-5 text-slate-400" />
              <span>Nenhuma movimentação registrada ainda nesta conta.</span>
            </div>
          ) : (
            <table className="w-full text-left text-sm">
              <thead className="sticky top-0 border-b border-slate-200 bg-[#F8FAFC] text-xs font-semibold text-slate-600 dark:border-slate-800 dark:bg-[#121A2B] dark:text-slate-400">
                <tr>
                  <th className="px-4 py-3.5">Data / Hora</th>
                  <th className="px-4 py-3.5">Evento</th>
                  <th className="px-4 py-3.5">Descrição</th>
                  <th className="px-4 py-3.5">Responsável</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {logs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-3.5 text-slate-600 tabular-nums whitespace-nowrap dark:text-slate-400">
                      {formatDateBR(log.created_at)} {log.created_at.slice(11, 16)}
                    </td>
                    <td className="px-4 py-3.5 font-mono text-xs font-semibold text-slate-800 whitespace-nowrap dark:text-slate-200">
                      {log.action}
                    </td>
                    <td className="px-4 py-3.5 text-slate-700 dark:text-slate-300">{log.details}</td>
                    <td className="px-4 py-3.5 text-slate-600 whitespace-nowrap dark:text-slate-400">{log.actor}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>
    </div>
  );
}
