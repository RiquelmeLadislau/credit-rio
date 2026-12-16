import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  BellRing,
  CheckCircle2,
  Clock,
  ExternalLink,
  History,
  ListChecks,
  MessageCircle,
  Play,
  RefreshCw,
  Save,
  Send,
  Settings2,
} from 'lucide-react';
import { apiRequest } from '../api/client';
import {
  logAssistedWhatsappDispatch,
  logSampleWhatsappTest,
  recordWhatsappLogDoc,
  runOverdueWhatsappBatchInStore,
  saveWhatsappAutomationInStore,
  type StoreSnapshot,
} from '../services/firestoreStore';
import type { WhatsappDispatchLogItem, WhatsappDispatchMode, WhatsappOverdueCandidate } from '../shared/types';
import { formatBRL, formatDateBR, getTodayIsoDate } from '../shared/validators';
import {
  buildSampleOverdueWhatsappReminder,
  selectOverdueInstallmentsForReminder,
} from '../shared/whatsappAutomation';

interface WhatsappAutomationSectionProps {
  uid: string;
  snapshot: StoreSnapshot;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

type AutomationSubTab = 'config' | 'queue' | 'logs';

interface WebhookTestFeedback {
  ok: boolean;
  message: string;
}

export function WhatsappAutomationSection({
  uid,
  snapshot,
  onRefresh,
  onNotify,
}: WhatsappAutomationSectionProps) {
  const savedSettings = snapshot.whatsappAutomation;
  const templates = snapshot.storeConfig.collectionTemplates;
  const storeName = snapshot.storeConfig.storeName;

  const [subTab, setSubTab] = useState<AutomationSubTab>('config');
  const [enabled, setEnabled] = useState(savedSettings.enabled);
  const [dispatchMode, setDispatchMode] = useState<WhatsappDispatchMode>(savedSettings.dispatchMode);
  const [sendTime, setSendTime] = useState(savedSettings.sendTime);
  const [minDaysOverdue, setMinDaysOverdue] = useState(String(savedSettings.minDaysOverdue));
  const [maxDaysOverdue, setMaxDaysOverdue] = useState(String(savedSettings.maxDaysOverdue));
  const [cooldownDays, setCooldownDays] = useState(String(savedSettings.cooldownDays));
  const [maxDailyDispatches, setMaxDailyDispatches] = useState(
    String(savedSettings.maxDailyDispatches),
  );
  const [skipWeekends, setSkipWeekends] = useState(savedSettings.skipWeekends);
  const [webhookUrl, setWebhookUrl] = useState(savedSettings.webhookUrl);
  const [webhookToken, setWebhookToken] = useState('');
  const [clearSavedToken, setClearSavedToken] = useState(false);

  const testPhoneInputRef = useRef<HTMLInputElement | null>(null);
  const [testPhone, setTestPhone] = useState('');
  const [saving, setSaving] = useState(false);
  const [testingWebhook, setTestingWebhook] = useState(false);
  const [runningBatch, setRunningBatch] = useState(false);
  const [webhookFeedback, setWebhookFeedback] = useState<WebhookTestFeedback | null>(null);

  useEffect(() => {
    setEnabled(savedSettings.enabled);
    setDispatchMode(savedSettings.dispatchMode);
    setSendTime(savedSettings.sendTime);
    setMinDaysOverdue(String(savedSettings.minDaysOverdue));
    setMaxDaysOverdue(String(savedSettings.maxDaysOverdue));
    setCooldownDays(String(savedSettings.cooldownDays));
    setMaxDailyDispatches(String(savedSettings.maxDailyDispatches));
    setSkipWeekends(savedSettings.skipWeekends);
    setWebhookUrl(savedSettings.webhookUrl);
    setWebhookToken('');
    setClearSavedToken(false);
  }, [savedSettings]);

  const liveSettingsPreview = useMemo(() => {
    const minVal = Math.max(1, Math.min(90, Math.trunc(Number(minDaysOverdue) || 1)));
    const maxVal = Math.max(minVal, Math.min(365, Math.trunc(Number(maxDaysOverdue) || 60)));
    const cdVal = Math.max(1, Math.min(30, Math.trunc(Number(cooldownDays) || 3)));
    const capVal = Math.max(1, Math.min(200, Math.trunc(Number(maxDailyDispatches) || 25)));
    return {
      ...savedSettings,
      enabled,
      dispatchMode,
      sendTime,
      minDaysOverdue: minVal,
      maxDaysOverdue: maxVal,
      cooldownDays: cdVal,
      maxDailyDispatches: capVal,
      skipWeekends,
      webhookUrl,
    };
  }, [
    cooldownDays,
    dispatchMode,
    enabled,
    maxDailyDispatches,
    maxDaysOverdue,
    minDaysOverdue,
    savedSettings,
    sendTime,
    skipWeekends,
    webhookUrl,
  ]);

  const overdueSelection = useMemo(() => {
    return selectOverdueInstallmentsForReminder({
      installments: snapshot.installments,
      templates,
      settings: liveSettingsPreview,
      recentLogs: snapshot.whatsappLogs,
      storeName,
      todayIso: getTodayIsoDate(),
    });
  }, [liveSettingsPreview, snapshot.installments, snapshot.whatsappLogs, storeName, templates]);

  const sampleReminder = useMemo(() => {
    return buildSampleOverdueWhatsappReminder({
      phone: testPhone,
      templates,
      storeName,
      todayIso: getTodayIsoDate(),
      daysOverdue: Math.max(4, liveSettingsPreview.minDaysOverdue),
    });
  }, [liveSettingsPreview.minDaysOverdue, storeName, templates, testPhone]);

  async function handleSaveAutomation(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setWebhookFeedback(null);
    try {
      await saveWhatsappAutomationInStore({
        uid,
        current: savedSettings,
        input: {
          enabled,
          dispatchMode,
          sendTime,
          minDaysOverdue: Number(minDaysOverdue),
          maxDaysOverdue: Number(maxDaysOverdue),
          cooldownDays: Number(cooldownDays),
          maxDailyDispatches: Number(maxDailyDispatches),
          skipWeekends,
          webhookUrl,
          webhookToken: webhookToken || undefined,
          clearToken: clearSavedToken,
        },
      });
      setWebhookToken('');
      setClearSavedToken(false);
      onNotify('Regras de disparo automático WhatsApp salvas na nuvem.');
      await onRefresh();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  }

  async function handleTestWebhook() {
    setTestingWebhook(true);
    setWebhookFeedback(null);
    try {
      const res = await apiRequest<{
        ok: boolean;
        message: string;
        log: Omit<WhatsappDispatchLogItem, 'id'>;
      }>('/api/security/whatsapp/test', {
        method: 'POST',
        body: JSON.stringify({
          storeName,
          testPhone,
          countryCode: templates.countryCode,
          customMessage: sampleReminder.message,
          credentials: {
            webhookUrl,
            token: webhookToken || undefined,
            encryptedToken:
              !webhookToken && !clearSavedToken ? savedSettings.encryptedWebhookToken : undefined,
          },
        }),
      });
      await recordWhatsappLogDoc(uid, res.log).catch(() => {});
      setWebhookFeedback({ ok: res.ok, message: res.message });
      onNotify(res.message, res.ok ? 'success' : 'error');
      await onRefresh();
    } catch (err) {
      const msg = (err as Error).message;
      setWebhookFeedback({ ok: false, message: msg });
      onNotify(msg, 'error');
    } finally {
      setTestingWebhook(false);
    }
  }

  async function handleRunBatchNow() {
    setRunningBatch(true);
    try {
      const res = await runOverdueWhatsappBatchInStore({
        uid,
        snapshot,
        isAutomaticRun: false,
      });
      if (res.candidatesCount === 0) {
        onNotify('Nenhuma parcela vencida elegível para envio no momento.');
      } else {
        onNotify(
          `Disparo em lote concluído: ${res.sentCount} enviado(s), ${res.failedCount} erro(s).`,
          res.failedCount > 0 && res.sentCount === 0 ? 'error' : 'success',
        );
      }
      await onRefresh();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setRunningBatch(false);
    }
  }

  async function handleLogAssistedSend(candidate: WhatsappOverdueCandidate) {
    try {
      await logAssistedWhatsappDispatch({ uid, candidate });
      onNotify(`Lembrete registrado na fila WhatsApp para ${candidate.clientName}.`);
      await onRefresh();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  }

  async function handleLogSampleWhatsapp() {
    if (!sampleReminder.normalizedPhone) return;
    try {
      await logSampleWhatsappTest({
        uid,
        phone: sampleReminder.normalizedPhone,
        daysOverdue: sampleReminder.daysOverdue,
        message: sampleReminder.message,
      });
      onNotify(`Exemplo enviado para +${sampleReminder.normalizedPhone} e registrado no Histórico.`);
      await onRefresh();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  }

  function jumpToSampleTest() {
    setSubTab('config');
    setTimeout(() => {
      testPhoneInputRef.current?.focus();
      testPhoneInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 60);
  }

  const lastAutoRunText = savedSettings.lastAutoRunDate
    ? `Último disparo automático: ${formatDateBR(savedSettings.lastAutoRunDate)}`
    : 'Nenhum disparo automático diário executado ainda';

  return (
    <section
      aria-labelledby="wa-auto-heading"
      className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800/90 dark:bg-[#0E1525]"
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-teal-50 text-teal-700 dark:bg-teal-500/15 dark:text-teal-400">
            <BellRing className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <h3
              id="wa-auto-heading"
              className="text-base font-semibold text-slate-900 dark:text-slate-100"
            >
              Disparo Automático WhatsApp (Parcelas Vencidas)
            </h3>
            <p className="mt-0.5 text-sm font-normal text-slate-600 dark:text-slate-400">
              Gerencie regras de atraso, intervalo de carência e envios automáticos usando o template{' '}
              <strong className="font-semibold text-slate-800 dark:text-slate-200">Em atraso</strong>.
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span className="font-medium text-slate-700 dark:text-slate-300">
                {enabled ? 'Automação ativa' : 'Automação pausada'}
              </span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">
                {overdueSelection.eligibleToSend.length} elegível(is) de{' '}
                {overdueSelection.totalOverdueInstallments} vencida(s)
              </span>
              <span aria-hidden="true">·</span>
              <span>{lastAutoRunText}</span>
            </div>
          </div>
        </div>

        <div
          role="tablist"
          aria-label="Gerenciar automação WhatsApp"
          className="grid grid-cols-3 gap-1 rounded-xl bg-slate-100 p-1 dark:bg-[#141D30]"
        >
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'config'}
            onClick={() => setSubTab('config')}
            className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              subTab === 'config'
                ? 'bg-white text-slate-900 shadow-sm dark:bg-[#090D16] dark:text-white'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            <Settings2 className="h-3.5 w-3.5" />
            <span>Regras</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'queue'}
            onClick={() => setSubTab('queue')}
            className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 tabular-nums ${
              subTab === 'queue'
                ? 'bg-white text-slate-900 shadow-sm dark:bg-[#090D16] dark:text-white'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            <ListChecks className="h-3.5 w-3.5" />
            <span>Fila ({overdueSelection.eligibleToSend.length})</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'logs'}
            onClick={() => setSubTab('logs')}
            className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 tabular-nums ${
              subTab === 'logs'
                ? 'bg-white text-slate-900 shadow-sm dark:bg-[#090D16] dark:text-white'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            <History className="h-3.5 w-3.5" />
            <span>Histórico ({snapshot.whatsappLogs.length})</span>
          </button>
        </div>
      </div>

      {subTab === 'config' && (
        <form onSubmit={handleSaveAutomation} className="mt-6 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-100 pt-5 dark:border-slate-800/80">
            <label className="inline-flex cursor-pointer items-center gap-2.5 text-sm font-medium text-slate-800 dark:text-slate-200">
              <input
                id="wa-auto-enabled"
                type="checkbox"
                checked={enabled}
                onChange={(e) => setEnabled(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
              />
              <span>Ativar disparo automático de lembretes para parcelas vencidas</span>
            </label>

            <label className="inline-flex cursor-pointer items-center gap-2.5 text-xs font-medium text-slate-600 dark:text-slate-300">
              <input
                id="wa-auto-weekends"
                type="checkbox"
                checked={skipWeekends}
                onChange={(e) => setSkipWeekends(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
              />
              <span>Pausar envios aos sábados e domingos</span>
            </label>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <button
              type="button"
              onClick={() => setDispatchMode('assisted_wa')}
              aria-pressed={dispatchMode === 'assisted_wa'}
              className={`rounded-xl border p-4 text-left transition-colors ${
                dispatchMode === 'assisted_wa'
                  ? 'border-teal-600 bg-teal-50/60 dark:border-teal-500 dark:bg-teal-500/10'
                  : 'border-slate-200 bg-[#F8FAFC] hover:border-slate-300 dark:border-slate-800 dark:bg-[#141D30] dark:hover:border-slate-700'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Fila Assistida WhatsApp Web
                </span>
                <MessageCircle
                  className={`h-4 w-4 shrink-0 ${
                    dispatchMode === 'assisted_wa'
                      ? 'text-teal-700 dark:text-teal-400'
                      : 'text-slate-400'
                  }`}
                />
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                Não exige servidor externo. Seleciona automaticamente as parcelas vencidas dentro das regras e carência para envio rápido em 1 clique pelo WhatsApp.
              </p>
            </button>

            <button
              type="button"
              onClick={() => setDispatchMode('webhook')}
              aria-pressed={dispatchMode === 'webhook'}
              className={`rounded-xl border p-4 text-left transition-colors ${
                dispatchMode === 'webhook'
                  ? 'border-teal-600 bg-teal-50/60 dark:border-teal-500 dark:bg-teal-500/10'
                  : 'border-slate-200 bg-[#F8FAFC] hover:border-slate-300 dark:border-slate-800 dark:bg-[#141D30] dark:hover:border-slate-700'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Webhook / API WhatsApp (Segundo Plano)
                </span>
                <Send
                  className={`h-4 w-4 shrink-0 ${
                    dispatchMode === 'webhook'
                      ? 'text-teal-700 dark:text-teal-400'
                      : 'text-slate-400'
                  }`}
                />
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                Dispara automaticamente no horário definido ao abrir o painel via gateway HTTPS (n8n, Make, Evolution API ou Z-API).
              </p>
            </button>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
            <div>
              <label
                htmlFor="wa-send-time"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Horário do Disparo
              </label>
              <input
                id="wa-send-time"
                type="time"
                value={sendTime}
                onChange={(e) => setSendTime(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm tabular-nums text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
                required
              />
            </div>

            <div>
              <label
                htmlFor="wa-min-days"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Atraso Mínimo (dias)
              </label>
              <input
                id="wa-min-days"
                type="number"
                min={1}
                max={90}
                value={minDaysOverdue}
                onChange={(e) => setMinDaysOverdue(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm tabular-nums text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
                required
              />
            </div>

            <div>
              <label
                htmlFor="wa-max-days"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Atraso Máximo (dias)
              </label>
              <input
                id="wa-max-days"
                type="number"
                min={1}
                max={365}
                value={maxDaysOverdue}
                onChange={(e) => setMaxDaysOverdue(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm tabular-nums text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
                required
              />
            </div>

            <div>
              <label
                htmlFor="wa-cooldown-days"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Intervalo Mínimo (dias)
              </label>
              <input
                id="wa-cooldown-days"
                type="number"
                min={1}
                max={30}
                value={cooldownDays}
                onChange={(e) => setCooldownDays(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm tabular-nums text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
                required
              />
            </div>

            <div>
              <label
                htmlFor="wa-max-daily"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Limite por Lote
              </label>
              <input
                id="wa-max-daily"
                type="number"
                min={1}
                max={200}
                value={maxDailyDispatches}
                onChange={(e) => setMaxDailyDispatches(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm tabular-nums text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
                required
              />
            </div>
          </div>

          {dispatchMode === 'webhook' && (
            <div className="space-y-4 border-t border-slate-100 pt-5 dark:border-slate-800/80">
              <div>
                <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Credenciais do Gateway / Webhook WhatsApp
                </h4>
                <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                  O sistema envia requisições <code className="font-mono">POST</code> JSON assinadas para sua URL HTTPS pública com telefone, contrato, dias de atraso e texto formatado.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-12">
                <div className="sm:col-span-7">
                  <label
                    htmlFor="wa-webhook-url"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    URL HTTPS do Webhook
                  </label>
                  <input
                    id="wa-webhook-url"
                    type="url"
                    value={webhookUrl}
                    onChange={(e) => setWebhookUrl(e.target.value)}
                    placeholder="https://seu-webhook.com/whatsapp-cobranca"
                    className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
                    required={enabled}
                  />
                </div>

                <div className="sm:col-span-5">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="wa-webhook-token"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                    >
                      Bearer Token {savedSettings.hasWebhookToken && !clearSavedToken ? '(salvo)' : '(Opcional)'}
                    </label>
                    {savedSettings.hasWebhookToken && !clearSavedToken && (
                      <button
                        type="button"
                        onClick={() => setClearSavedToken(true)}
                        className="text-[11px] font-medium text-slate-500 hover:text-red-600 dark:text-slate-400"
                      >
                        Limpar token
                      </button>
                    )}
                  </div>
                  <input
                    id="wa-webhook-token"
                    type="password"
                    value={webhookToken}
                    onChange={(e) => {
                      setWebhookToken(e.target.value);
                      setClearSavedToken(false);
                    }}
                    placeholder={
                      savedSettings.hasWebhookToken && !clearSavedToken
                        ? '•••••• (manter token salvo)'
                        : 'Token secreto da API'
                    }
                    className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
                  />
                </div>
              </div>

              {webhookFeedback && (
                <div
                  role="status"
                  className={`flex items-center gap-2 rounded-xl border px-4 py-3 text-sm ${
                    webhookFeedback.ok
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-200'
                      : 'border-red-200 bg-red-50 text-red-700 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300'
                  }`}
                >
                  {webhookFeedback.ok ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                  ) : (
                    <AlertCircle className="h-4 w-4 shrink-0" />
                  )}
                  <span>{webhookFeedback.message}</span>
                </div>
              )}
            </div>
          )}

          <div className="space-y-4 rounded-xl border border-slate-200/90 bg-[#F8FAFC] p-4 dark:border-slate-800 dark:bg-[#141D30]">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Testar Exemplo no Meu Número
                </h4>
                <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                  Simula o contrato <span className="font-semibold">{sampleReminder.contractCode}</span> · Parcela 2/6 de{' '}
                  <span className="font-semibold tabular-nums">{formatBRL(sampleReminder.amount)}</span> ({sampleReminder.daysOverdue} dias de atraso) sem alterar seu financeiro.
                </p>
              </div>
              {sampleReminder.normalizedPhone && (
                <span className="text-xs font-semibold tabular-nums text-teal-700 dark:text-teal-400">
                  Destino: +{sampleReminder.normalizedPhone}
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
              <div className="space-y-3 lg:col-span-5">
                <div>
                  <label
                    htmlFor="wa-test-phone"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    Seu WhatsApp com DDD (DDI +{templates.countryCode})
                  </label>
                  <input
                    ref={testPhoneInputRef}
                    id="wa-test-phone"
                    type="tel"
                    value={testPhone}
                    onChange={(e) => setTestPhone(e.target.value)}
                    placeholder="Ex.: (11) 99999-8888"
                    className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm tabular-nums text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
                  />
                  {testPhone.trim().length > 0 && !sampleReminder.isValidPhone && (
                    <p className="mt-1 text-[11px] font-medium text-amber-700 dark:text-amber-400">
                      Digite DDD + número completo (mínimo 10 dígitos) para liberar o envio.
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {sampleReminder.whatsappUrl ? (
                    <a
                      href={sampleReminder.whatsappUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => void handleLogSampleWhatsapp()}
                      className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-xs font-semibold text-white shadow-sm hover:bg-teal-800 whitespace-nowrap dark:bg-teal-600 dark:hover:bg-teal-500"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      <span>Enviar Exemplo no WhatsApp</span>
                    </a>
                  ) : (
                    <button
                      type="button"
                      disabled
                      className="inline-flex items-center gap-2 rounded-xl bg-teal-700/50 px-4 py-2.5 text-xs font-semibold text-white opacity-60 whitespace-nowrap"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      <span>Enviar Exemplo no WhatsApp</span>
                    </button>
                  )}

                  {dispatchMode === 'webhook' && (
                    <button
                      type="button"
                      disabled={testingWebhook || !webhookUrl.trim() || !sampleReminder.isValidPhone}
                      onClick={() => void handleTestWebhook()}
                      className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-200 dark:hover:bg-slate-800"
                    >
                      <Send className="h-3.5 w-3.5" />
                      <span>{testingWebhook ? 'Enviando Webhook...' : 'Disparar Teste via Webhook'}</span>
                    </button>
                  )}
                </div>
              </div>

              <div className="lg:col-span-7">
                <p className="mb-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
                  Prévia da mensagem que será enviada para o seu número
                </p>
                <div className="rounded-xl border border-slate-200 bg-white p-3.5 text-xs leading-relaxed whitespace-pre-wrap text-slate-700 dark:border-slate-800 dark:bg-[#0B111E] dark:text-slate-200">
                  {sampleReminder.message}
                </div>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-5 dark:border-slate-800/80">
            <p className="text-xs text-slate-500 tabular-nums dark:text-slate-400">
              Em carência ({liveSettingsPreview.cooldownDays}d):{' '}
              <strong className="font-semibold text-slate-700 dark:text-slate-200">
                {overdueSelection.skippedCooldown.length}
              </strong>
              {' · '}
              Fora da faixa de dias:{' '}
              <strong className="font-semibold text-slate-700 dark:text-slate-200">
                {overdueSelection.skippedOutOfRangeCount}
              </strong>
              {' · '}
              Sem WhatsApp válido:{' '}
              <strong className="font-semibold text-slate-700 dark:text-slate-200">
                {overdueSelection.skippedInvalidPhoneCount}
              </strong>
            </p>

            <div className="flex flex-wrap items-center gap-2.5">

              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-teal-800 disabled:opacity-60 whitespace-nowrap dark:bg-teal-600 dark:hover:bg-teal-500"
              >
                <Save className="h-4 w-4" />
                <span>{saving ? 'Salvando...' : 'Salvar Regras de Disparo'}</span>
              </button>
            </div>
          </div>
        </form>
      )}

      {subTab === 'queue' && (
        <div className="mt-6 space-y-4 border-t border-slate-100 pt-5 dark:border-slate-800/80">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Parcelas vencidas entre <strong className="font-semibold">{liveSettingsPreview.minDaysOverdue}</strong> e{' '}
              <strong className="font-semibold">{liveSettingsPreview.maxDaysOverdue}</strong> dia(s) sem envio recente nos últimos{' '}
              <strong className="font-semibold">{liveSettingsPreview.cooldownDays}</strong> dia(s).
            </p>

            {dispatchMode === 'webhook' && (
              <button
                type="button"
                disabled={runningBatch || overdueSelection.eligibleToSend.length === 0 || !savedSettings.webhookUrl}
                onClick={() => void handleRunBatchNow()}
                className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-60 whitespace-nowrap dark:bg-teal-600 dark:hover:bg-teal-500"
              >
                <Play className="h-3.5 w-3.5" />
                <span>
                  {runningBatch
                    ? 'Disparando lote...'
                    : `Executar Lote Agora (${overdueSelection.eligibleToSend.length})`}
                </span>
              </button>
            )}
          </div>

          {overdueSelection.eligibleToSend.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2.5 rounded-xl border border-slate-200/80 bg-[#F8FAFC] p-8 text-center dark:border-slate-800 dark:bg-[#141D30]">
              <Clock className="h-5 w-5 text-slate-400" />
              <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                Nenhuma parcela vencida aguardando lembrete neste momento
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {overdueSelection.skippedCooldown.length > 0
                  ? `${overdueSelection.skippedCooldown.length} parcela(s) vencida(s) estão dentro do intervalo de carência de ${liveSettingsPreview.cooldownDays} dia(s).`
                  : 'Quando houver parcelas vencidas dentro da faixa configurada, elas aparecerão prontas nesta fila.'}
              </p>
              <button
                type="button"
                onClick={jumpToSampleTest}
                className="mt-1 inline-flex items-center gap-2 rounded-xl border border-teal-600/40 bg-white px-4 py-2 text-xs font-semibold text-teal-800 hover:bg-teal-50 dark:border-teal-500/40 dark:bg-[#0B111E] dark:text-teal-300 dark:hover:bg-teal-500/10"
              >
                <MessageCircle className="h-3.5 w-3.5" />
                <span>Testar exemplo no meu número</span>
              </button>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 rounded-xl border border-slate-200/90 dark:divide-slate-800 dark:border-slate-800">
              {overdueSelection.eligibleToSend.map((item) => (
                <div
                  key={item.installmentId}
                  className="flex flex-col justify-between gap-4 p-4 sm:flex-row sm:items-center"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        {item.clientName}
                      </span>
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        {item.contractCode} · {item.daysOverdue} dia(s) em atraso · Venc.{' '}
                        {formatDateBR(item.dueDate)}
                      </span>
                    </div>
                    <p className="text-xs font-medium text-slate-700 tabular-nums dark:text-slate-300">
                      Saldo: {formatBRL(item.amountRemaining)} · WhatsApp: {item.rawPhone}
                    </p>
                    <p className="line-clamp-2 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                      {item.message}
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <a
                      href={item.whatsappUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => void handleLogAssistedSend(item)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-teal-600/30 bg-teal-50 px-3.5 py-2 text-xs font-semibold text-teal-800 hover:bg-teal-100 whitespace-nowrap dark:border-teal-500/30 dark:bg-teal-500/15 dark:text-teal-300 dark:hover:bg-teal-500/25"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      <span>Cobrar no WhatsApp</span>
                    </a>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {subTab === 'logs' && (
        <div className="mt-6 space-y-3 border-t border-slate-100 pt-5 dark:border-slate-800/80">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Registro auditável dos lembretes via Webhook, WhatsApp Web e testes de conexão.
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

          {snapshot.whatsappLogs.length === 0 ? (
            <div className="rounded-xl border border-slate-200/80 bg-[#F8FAFC] p-6 text-center text-sm text-slate-600 dark:border-slate-800 dark:bg-[#141D30] dark:text-slate-400">
              Nenhum disparo WhatsApp registrado ainda. Salve as regras acima, teste o webhook ou envie um lembrete na fila de vencidas.
            </div>
          ) : (
            <div className="max-h-80 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200/90 dark:divide-slate-800 dark:border-slate-800">
              {snapshot.whatsappLogs.map((log) => (
                <div key={log.id} className="space-y-1 px-4 py-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      {log.client_name} · {log.contract_code}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 font-semibold ${
                        log.status === 'enviado'
                          ? 'text-emerald-700 dark:text-emerald-300'
                          : log.status === 'aberto_wa'
                            ? 'text-teal-700 dark:text-teal-300'
                            : 'text-red-700 dark:text-red-300'
                      }`}
                    >
                      {log.status === 'enviado' ? (
                        <CheckCircle2 className="h-3.5 w-3.5" />
                      ) : log.status === 'aberto_wa' ? (
                        <ExternalLink className="h-3.5 w-3.5" />
                      ) : (
                        <AlertCircle className="h-3.5 w-3.5" />
                      )}
                      <span>
                        {log.status === 'enviado'
                          ? 'Enviado (Webhook)'
                          : log.status === 'aberto_wa'
                            ? 'Aberto no WhatsApp'
                            : 'Erro'}
                      </span>
                    </span>
                  </div>
                  <p className="text-slate-500 tabular-nums dark:text-slate-400">
                    Tel: {log.phone} · {log.days_overdue} dia(s) atraso ·{' '}
                    {formatDateBR(log.created_at)} {log.created_at.slice(11, 16)}
                  </p>
                  <p className="line-clamp-2 text-slate-600 dark:text-slate-300">
                    {log.message_preview}
                  </p>
                  {log.error_message && (
                    <p className="text-[11px] text-red-700 dark:text-red-300">{log.error_message}</p>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
