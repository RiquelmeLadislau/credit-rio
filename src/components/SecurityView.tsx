import { useEffect, useState, type FormEvent } from 'react';
import { Check, Copy, Database, Download, HardDriveDownload, KeyRound, Shield } from 'lucide-react';
import { apiRequest, downloadProtectedFile } from '../api/client';
import type { AuditLog } from '../shared/types';
import { formatDateBR } from '../shared/validators';

interface BackupFile {
  name: string;
  size_bytes: number;
  created_at: string;
}

interface SecurityViewProps {
  storeName: string;
  envManaged: boolean;
  onStoreNameChanged: (nextName: string) => void;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

export function SecurityView({ storeName, envManaged, onStoreNameChanged, onNotify }: SecurityViewProps) {
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [backups, setBackups] = useState<BackupFile[]>([]);
  const [creatingBackup, setCreatingBackup] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [nextStoreName, setNextStoreName] = useState(storeName);
  const [savingPassword, setSavingPassword] = useState(false);
  const [generatedRecoveryKey, setGeneratedRecoveryKey] = useState('');
  const [generatingRecovery, setGeneratingRecovery] = useState(false);
  const [copiedRecovery, setCopiedRecovery] = useState(false);

  async function loadSecurityData() {
    try {
      const [auditData, backupList] = await Promise.all([
        apiRequest<AuditLog[]>('/api/audit-logs'),
        apiRequest<BackupFile[]>('/api/backup/list'),
      ]);
      setLogs(auditData);
      setBackups(backupList);
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  }

  useEffect(() => {
    void loadSecurityData();
  }, []);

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

  async function handleChangePassword(e: FormEvent) {
    e.preventDefault();
    setSavingPassword(true);
    try {
      const res = await apiRequest<{ storeName: string }>('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({
          currentPassword,
          newPassword,
          storeName: nextStoreName,
        }),
      });
      setCurrentPassword('');
      setNewPassword('');
      onStoreNameChanged(res.storeName);
      onNotify('Credenciais administrativas atualizadas com segurança.');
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

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Backup Section */}
        <section className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800/90 dark:bg-[#0E1525]">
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
              <div className="mt-2 max-h-48 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200/90 dark:divide-slate-800 dark:border-slate-800">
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

        {/* Admin Password Section */}
        <section className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800/90 dark:bg-[#0E1525]">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-slate-100 text-slate-800 dark:bg-slate-800 dark:text-slate-200">
              <KeyRound className="h-4 w-4" />
            </div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">Senha Administrativa e Loja</h3>
          </div>
          <p className="mt-2 text-sm font-normal leading-relaxed text-slate-600 dark:text-slate-400">
            Proteja o acesso ao sistema de crediário e personalize o nome exibido nos recibos.
          </p>

          {envManaged ? (
            <p className="mt-4 rounded-xl bg-[#F8FAFC] p-4 text-sm text-slate-600 dark:bg-[#141D30] dark:text-slate-400">
              A senha de acesso é gerenciada pela variável de ambiente do servidor.
            </p>
          ) : (
            <form onSubmit={handleChangePassword} className="mt-4 space-y-4">
              <div>
                <label htmlFor="sec-store" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                  Nome da Loja nos Recibos
                </label>
                <input
                  id="sec-store"
                  type="text"
                  value={nextStoreName}
                  onChange={(e) => setNextStoreName(e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
                  required
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="sec-cur-pw" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                    Senha Atual
                  </label>
                  <input
                    id="sec-cur-pw"
                    type="password"
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
                    required
                  />
                </div>
                <div>
                  <label htmlFor="sec-new-pw" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                    Nova Senha
                  </label>
                  <input
                    id="sec-new-pw"
                    type="password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Mínimo 4 caracteres"
                    className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100 dark:placeholder:text-slate-500"
                    required
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={savingPassword}
                className="rounded-xl bg-[#090D16] px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60 dark:bg-teal-600 dark:hover:bg-teal-500"
              >
                {savingPassword ? 'Atualizando...' : 'Atualizar Senha e Nome'}
              </button>

              <div className="border-t border-slate-100 pt-4 dark:border-slate-800">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                      Chave de Recuperação (Menu Inicial)
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Permite refazer a senha no menu inicial caso esqueça a atual.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={generatingRecovery}
                    onClick={() => void handleGenerateRecoveryKey()}
                    className="rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:bg-[#141D30] dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    {generatingRecovery ? 'Gerando...' : 'Gerar Chave de Recuperação'}
                  </button>
                </div>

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
            </form>
          )}
        </section>
      </div>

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
