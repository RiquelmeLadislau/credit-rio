import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  Check,
  Copy,
  Database,
  Download,
  HardDriveDownload,
  KeyRound,
  Mail,
  RefreshCw,
  Send,
  Server,
  Shield,
} from 'lucide-react';
import { apiRequest, downloadProtectedFile, getAuthToken, setAuthToken } from '../api/client';
import { DEFAULT_EMAIL_PREFS, maskEmail } from '../shared/emailAccount';
import type {
  AuditLog,
  EmailAccountSettingsResponse,
  EmailLogItem,
  EmailRealtimePreferences,
} from '../shared/types';
import { formatDateBR } from '../shared/validators';
import { CollectionTemplatesSection } from './CollectionTemplatesSection';

interface BackupFile {
  name: string;
  size_bytes: number;
  created_at: string;
}

interface SecurityViewProps {
  storeName: string;
  envManaged: boolean;
  onStoreNameChanged: (nextName: string) => void;
  onAccountUpdated?: (meta: {
    storeName: string;
    emailConfigured: boolean;
    maskedEmail: string;
    smtpConfigured: boolean;
  }) => void;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

type AccountSubTab = 'account' | 'realtime' | 'outbox';

interface SmtpTestFeedback {
  ok: boolean;
  message: string;
  recipient?: string;
}

export function SecurityView({
  storeName,
  envManaged,
  onStoreNameChanged,
  onAccountUpdated,
  onNotify,
}: SecurityViewProps) {
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [backups, setBackups] = useState<BackupFile[]>([]);
  const [creatingBackup, setCreatingBackup] = useState(false);

  const [subTab, setSubTab] = useState<AccountSubTab>('account');

  // Unified store account + email state
  const [nextStoreName, setNextStoreName] = useState(storeName);
  const [adminEmail, setAdminEmail] = useState('');
  const [emailRealtimeEnabled, setEmailRealtimeEnabled] = useState(true);
  const [prefs, setPrefs] = useState<EmailRealtimePreferences>({ ...DEFAULT_EMAIL_PREFS });

  // Dedicated SMTP config state (/api/security/smtp)
  const [smtpHost, setSmtpHost] = useState('');
  const [smtpPort, setSmtpPort] = useState('465');
  const [smtpSecure, setSmtpSecure] = useState(true);
  const [smtpUser, setSmtpUser] = useState('');
  const [smtpPassword, setSmtpPassword] = useState('');
  const [smtpFrom, setSmtpFrom] = useState('');
  const [smtpTestRecipient, setSmtpTestRecipient] = useState('');
  const [smtpHasPassword, setSmtpHasPassword] = useState(false);
  const [smtpEnvManaged, setSmtpEnvManaged] = useState(false);
  const [smtpConfigured, setSmtpConfigured] = useState(false);
  const [savingSmtp, setSavingSmtp] = useState(false);
  const [testingSmtp, setTestingSmtp] = useState(false);
  const [smtpFeedback, setSmtpFeedback] = useState<SmtpTestFeedback | null>(null);

  const [recentEmails, setRecentEmails] = useState<EmailLogItem[]>([]);
  const [savingAccount, setSavingAccount] = useState(false);

  // Password & recovery key state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);
  const [generatedRecoveryKey, setGeneratedRecoveryKey] = useState('');
  const [generatingRecovery, setGeneratingRecovery] = useState(false);
  const [copiedRecovery, setCopiedRecovery] = useState(false);

  const loadSecurityData = useCallback(async () => {
    try {
      const [auditData, backupList, accountData, smtpData] = await Promise.all([
        apiRequest<AuditLog[]>('/api/audit-logs'),
        apiRequest<BackupFile[]>('/api/backup/list'),
        apiRequest<EmailAccountSettingsResponse>('/api/account/email-settings'),
        apiRequest<{
          host: string;
          port: number;
          secure: boolean;
          user: string;
          from: string;
          hasPassword: boolean;
          envManaged: boolean;
          configured: boolean;
          adminEmail: string;
        }>('/api/security/smtp'),
      ]);
      setLogs(auditData);
      setBackups(backupList);
      setNextStoreName(accountData.storeName);
      setAdminEmail(accountData.adminEmail);
      setEmailRealtimeEnabled(accountData.emailRealtimeEnabled);
      setPrefs(accountData.prefs);
      setSmtpHost(smtpData.host);
      setSmtpPort(String(smtpData.port || 465));
      setSmtpSecure(smtpData.secure);
      setSmtpUser(smtpData.user);
      setSmtpFrom(smtpData.from);
      setSmtpHasPassword(smtpData.hasPassword);
      setSmtpEnvManaged(smtpData.envManaged);
      setSmtpConfigured(smtpData.configured);
      setSmtpTestRecipient((prev) => prev || smtpData.adminEmail || smtpData.user || '');
      setRecentEmails(accountData.recentEmails);
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  }, [onNotify]);

  useEffect(() => {
    void loadSecurityData();
  }, [loadSecurityData]);

  async function handleCreateSnapshot() {
    setCreatingBackup(true);
    try {
      const res = await apiRequest<{ filename: string }>('/api/backup/snapshot', { method: 'POST' });
      onNotify(`Backup "${res.filename}" salvo com sucesso.`);
      await loadSecurityData();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setCreatingBackup(false);
    }
  }

  async function handleDownloadCurrentDb() {
    try {
      await downloadProtectedFile('/api/backup/download', 'crediario-backup.db');
      await loadSecurityData();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  }

  async function saveUnifiedSettings(successMessage: string) {
    setSavingAccount(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        token?: string;
        storeName: string;
        adminEmail: string;
        emailConfigured: boolean;
        smtpConfigured: boolean;
      }>('/api/account/email-settings', {
        method: 'PUT',
        body: JSON.stringify({
          storeName: nextStoreName,
          adminEmail,
          emailRealtimeEnabled,
          prefs,
          smtp: {
            host: smtpHost,
            port: Number(smtpPort) || 465,
            secure: smtpSecure,
            user: smtpUser,
            from: smtpFrom,
          },
        }),
      });
      if (res.token && getAuthToken()) {
        setAuthToken(res.token);
      }
      onStoreNameChanged(res.storeName);
      onAccountUpdated?.({
        storeName: res.storeName,
        emailConfigured: res.emailConfigured,
        maskedEmail: maskEmail(res.adminEmail),
        smtpConfigured: res.smtpConfigured,
      });
      onNotify(successMessage);
      await loadSecurityData();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSavingAccount(false);
    }
  }

  async function handleSaveAccount(e: FormEvent) {
    e.preventDefault();
    await saveUnifiedSettings('Dados da loja e e-mail principal atualizados.');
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
      const res = await apiRequest<{
        ok: boolean;
        configured: boolean;
        hasPassword: boolean;
      }>('/api/security/smtp', {
        method: 'PUT',
        body: JSON.stringify({
          host: smtpHost,
          port: Number(smtpPort) || 465,
          secure: smtpSecure,
          user: smtpUser,
          password: smtpPassword || undefined,
          from: smtpFrom,
        }),
      });
      setSmtpPassword('');
      setSmtpHasPassword(res.hasPassword);
      setSmtpConfigured(res.configured);
      onAccountUpdated?.({
        storeName: nextStoreName,
        emailConfigured: Boolean(adminEmail),
        maskedEmail: maskEmail(adminEmail),
        smtpConfigured: res.configured,
      });
      onNotify(
        res.configured
          ? 'Credenciais SMTP salvas com criptografia no servidor.'
          : 'Configurações SMTP atualizadas.',
      );
      await loadSecurityData();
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
      const res = await apiRequest<{ ok: boolean; message: string; log: EmailLogItem }>(
        '/api/security/smtp/test',
        {
          method: 'POST',
          body: JSON.stringify({
            host: smtpHost || undefined,
            port: Number(smtpPort) || 465,
            secure: smtpSecure,
            user: smtpUser || undefined,
            password: smtpPassword || undefined,
            from: smtpFrom || undefined,
            to: smtpTestRecipient || adminEmail || smtpUser || undefined,
          }),
        },
      );
      setSmtpFeedback({
        ok: res.ok,
        message: res.message,
        recipient: res.log.recipient,
      });
      onNotify(res.message, res.ok ? 'success' : 'error');
      await loadSecurityData();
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
    if (newPassword.trim().length < 4) {
      onNotify('A nova senha deve ter pelo menos 4 caracteres.', 'error');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      onNotify('A confirmação da nova senha não confere.', 'error');
      return;
    }

    setSavingPassword(true);
    try {
      const res = await apiRequest<{ storeName: string; token?: string }>('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({
          currentPassword,
          newPassword,
          storeName: nextStoreName,
        }),
      });
      if (res.token && getAuthToken()) {
        setAuthToken(res.token);
      }
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      onStoreNameChanged(res.storeName);
      onNotify('Senha administrativa alterada com segurança.');
      await loadSecurityData();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSavingPassword(false);
    }
  }

  async function handleGenerateRecoveryKey() {
    setGeneratingRecovery(true);
    setCopiedRecovery(false);
    try {
      const res = await apiRequest<{ recoveryKey: string }>('/api/auth/recovery-key', {
        method: 'POST',
      });
      setGeneratedRecoveryKey(res.recoveryKey);
      onNotify('Chave de recuperação gerada. Guarde-a em local seguro.');
      await loadSecurityData();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setGeneratingRecovery(false);
    }
  }

  async function handleCopyRecoveryKey() {
    if (!generatedRecoveryKey) return;
    try {
      await navigator.clipboard.writeText(generatedRecoveryKey);
      setCopiedRecovery(true);
      setTimeout(() => setCopiedRecovery(false), 2500);
    } catch {
      onNotify('Copie a chave manualmente antes de sair desta página.', 'error');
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
        {/* Backup Section */}
        <section className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800/90 dark:bg-[#0E1525] lg:col-span-5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-teal-50 text-teal-700 dark:bg-teal-500/15 dark:text-teal-400">
              <Database className="h-4 w-4" />
            </div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">Backup Permanente (SQLite)</h3>
          </div>
          <p className="mt-2 text-sm font-normal leading-relaxed text-slate-600 dark:text-slate-400">
            Gere cópias de segurança locais do banco de dados ou baixe o arquivo .db para armazenamento externo.
          </p>

          <div className="mt-4 flex flex-wrap gap-3">
            <button
              type="button"
              disabled={creatingBackup}
              onClick={() => void handleCreateSnapshot()}
              className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-teal-800 disabled:opacity-60 dark:bg-teal-600 dark:hover:bg-teal-500"
            >
              <HardDriveDownload className="h-4 w-4" />
              <span>{creatingBackup ? 'Gerando backup...' : 'Criar Backup Local'}</span>
            </button>

            <button
              type="button"
              onClick={() => void handleDownloadCurrentDb()}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-[#141D30] dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <Download className="h-4 w-4" />
              <span>Baixar Banco (.db)</span>
            </button>
          </div>

          <div className="mt-5">
            <h4 className="text-sm font-semibold text-slate-700 dark:text-slate-200">
              Cópias Salvas ({backups.length})
            </h4>
            {backups.length === 0 ? (
              <p className="mt-2 text-sm font-normal text-slate-600 dark:text-slate-400">
                Nenhuma cópia de backup gerada até o momento.
              </p>
            ) : (
              <div className="mt-2 max-h-60 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200/90 dark:divide-slate-800 dark:border-slate-800">
                {backups.map((b) => (
                  <div key={b.name} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                    <div className="min-w-0">
                      <p className="truncate font-mono text-xs font-medium text-slate-800 dark:text-slate-200">
                        {b.name}
                      </p>
                      <p className="text-xs text-slate-600 tabular-nums dark:text-slate-400">
                        {formatDateBR(b.created_at)} · {(b.size_bytes / 1024).toFixed(1)} KB
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void downloadProtectedFile(`/api/backup/file/${b.name}`, b.name)}
                      className="shrink-0 font-semibold text-teal-700 hover:underline dark:text-teal-400"
                    >
                      Baixar
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* Unified Single-Store Account, Password & Real-Time Email Space */}
        <section className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800/90 dark:bg-[#0E1525] lg:col-span-7">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-slate-100 text-slate-800 dark:bg-slate-800 dark:text-slate-200">
                <Mail className="h-4 w-4" />
              </div>
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Conta Única da Loja, Senha &amp; E-mail em Tempo Real
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Espaço único para alterar e-mail, senha e preferências de envio sempre que quiser.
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
              Conta e Senha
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
                      E-mail da Loja (Login e Alertas)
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
                    {savingAccount ? 'Salvando...' : 'Salvar Conta e E-mail'}
                  </button>
                </div>
              </form>

              <div className="border-t border-slate-100 pt-4 dark:border-slate-800">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-800 dark:text-slate-200">
                  <KeyRound className="h-4 w-4 text-teal-700 dark:text-teal-400" />
                  <span>Alterar Senha Administrativa</span>
                </div>

                {envManaged ? (
                  <p className="mt-3 rounded-xl bg-[#F8FAFC] p-3.5 text-sm text-slate-600 dark:bg-[#141D30] dark:text-slate-400">
                    A senha de acesso é gerenciada pela variável de ambiente do servidor.
                  </p>
                ) : (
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
                          placeholder="Mínimo 4 caracteres"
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
                        disabled={generatingRecovery}
                        onClick={() => void handleGenerateRecoveryKey()}
                        className="rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:bg-[#141D30] dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
                      >
                        {generatingRecovery ? 'Gerando...' : 'Gerar Chave de Recuperação'}
                      </button>
                    </div>
                  </form>
                )}

                {generatedRecoveryKey && (
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-teal-200 bg-teal-50/70 px-3.5 py-2.5 dark:border-teal-500/30 dark:bg-teal-950/35">
                    <code className="font-mono text-xs font-bold tracking-wider text-teal-900 dark:text-teal-200">
                      {generatedRecoveryKey}
                    </code>
                    <button
                      type="button"
                      onClick={() => void handleCopyRecoveryKey()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-white px-2.5 py-1 text-xs font-semibold text-teal-800 shadow-sm hover:bg-teal-50 dark:bg-[#0E1525] dark:text-teal-300"
                    >
                      {copiedRecovery ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                      <span>{copiedRecovery ? 'Copiada' : 'Copiar'}</span>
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
                    ['securityAndBackups', 'Senhas, recuperação e backups SQLite'],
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
                  Disparos gerados em tempo real para vendas, baixas, cadastros e segurança.
                </p>
                <button
                  type="button"
                  onClick={() => void loadSecurityData()}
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

      {/* Dedicated SMTP Configuration Section (/api/security/smtp) */}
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

          {!smtpEnvManaged && (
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
          )}
        </div>

        {smtpEnvManaged ? (
          <div className="mt-4 space-y-4">
            <div className="rounded-xl border border-slate-200/80 bg-[#F8FAFC] p-4 text-sm text-slate-700 dark:border-slate-800 dark:bg-[#141D30] dark:text-slate-300">
              As credenciais SMTP estão configuradas pelas variáveis de ambiente do servidor (
              <strong className="font-semibold">{smtpHost}</strong> · porta {smtpPort} · usuário{' '}
              <strong className="font-semibold">{smtpUser}</strong>).
            </div>

            <div className="flex flex-wrap items-end gap-3">
              <div className="min-w-[240px] flex-1 max-w-sm">
                <label
                  htmlFor="smtp-test-recipient"
                  className="block text-sm font-medium text-slate-700 dark:text-slate-300"
                >
                  E-mail para Receber Verificação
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
              <button
                type="button"
                disabled={testingSmtp}
                onClick={() => void handleTestSmtpConnection()}
                className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60 dark:bg-teal-600 dark:hover:bg-teal-500"
              >
                <Send className="h-4 w-4" />
                <span>{testingSmtp ? 'Testando conexão...' : 'Testar Conexão e Enviar E-mail'}</span>
              </button>
            </div>
          </div>
        ) : (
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
        )}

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
        storeName={nextStoreName || storeName}
        onNotify={onNotify}
        onChanged={() => void loadSecurityData()}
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
              Histórico automático de logins, vendas, pagamentos, alterações de cadastro e backups
            </p>
          </div>
        </div>

        <div className="mt-5 max-h-96 overflow-y-auto rounded-2xl border border-slate-200/90 dark:border-slate-800/90">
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
        </div>
      </section>
    </div>
  );
}
