import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  MessageSquare,
  MessageSquareText,
  RotateCcw,
  Save,
  Smartphone,
} from 'lucide-react';
import { apiRequest } from '../api/client';
import {
  buildSmsBillingUrl,
  buildWhatsAppBillingUrl,
  COLLECTION_SCENARIOS,
  COLLECTION_TEMPLATE_VARIABLES,
  countSmsSegments,
  createDefaultCollectionTemplates,
  MAX_SMS_TEMPLATE_LENGTH,
  MAX_WHATSAPP_TEMPLATE_LENGTH,
  renderCollectionMessage,
} from '../shared/collectionTemplates';
import type {
  CollectionChannel,
  CollectionScenarioKey,
  CollectionTemplatesSettings,
} from '../shared/types';

interface CollectionTemplatesSectionProps {
  storeName: string;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
  onChanged?: () => void;
}

export function CollectionTemplatesSection({
  storeName,
  onNotify,
  onChanged,
}: CollectionTemplatesSectionProps) {
  const [settings, setSettings] = useState<CollectionTemplatesSettings>(() =>
    createDefaultCollectionTemplates(storeName),
  );
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState(false);

  const [channel, setChannel] = useState<CollectionChannel>('whatsapp');
  const [scenario, setScenario] = useState<CollectionScenarioKey>('upcoming');
  const [testPhone, setTestPhone] = useState('(11) 99999-8888');
  const [copiedPreview, setCopiedPreview] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const res = await apiRequest<{
          storeName: string;
          templates: CollectionTemplatesSettings;
        }>('/api/security/collection-templates');
        if (active) {
          setSettings(res.templates);
        }
      } catch (err) {
        if (active) {
          onNotify((err as Error).message, 'error');
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [onNotify]);

  const currentTemplate = settings[channel][scenario];
  const maxChars = channel === 'whatsapp' ? MAX_WHATSAPP_TEMPLATE_LENGTH : MAX_SMS_TEMPLATE_LENGTH;
  const activeScenarioMeta =
    COLLECTION_SCENARIOS.find((item) => item.key === scenario) ?? COLLECTION_SCENARIOS[0];

  const previewMessage = useMemo(() => {
    const sampleOverdueDays = scenario === 'overdue' ? 4 : 0;
    const sampleDueDate = scenario === 'dueToday' ? '16/12/2026' : scenario === 'overdue' ? '12/12/2026' : '19/12/2026';
    return renderCollectionMessage(currentTemplate, {
      clientName: 'Maria Clara Oliveira',
      amountFormatted: 'R$ 425,00',
      dueDateFormatted: sampleDueDate,
      installmentLabel: '2/6',
      contractCode: 'CRD-2026-0008',
      deviceName: 'iPhone 15 128GB',
      daysOverdue: sampleOverdueDays,
      storeName,
      pixKey: settings.pixKey,
      signature: settings.signature,
      includeDeviceDetails: settings.includeDeviceDetails,
    });
  }, [currentTemplate, scenario, settings.includeDeviceDetails, settings.pixKey, settings.signature, storeName]);

  const smsInfo = useMemo(() => countSmsSegments(previewMessage), [previewMessage]);

  const testActionUrl = useMemo(() => {
    if (channel === 'whatsapp') {
      return buildWhatsAppBillingUrl(testPhone, previewMessage, settings.countryCode);
    }
    return buildSmsBillingUrl(testPhone, previewMessage);
  }, [channel, previewMessage, settings.countryCode, testPhone]);

  function updateTemplateText(nextValue: string) {
    setSettings((prev) => ({
      ...prev,
      [channel]: {
        ...prev[channel],
        [scenario]: nextValue,
      },
    }));
  }

  function insertVariableAtCursor(token: string) {
    const el = textareaRef.current;
    if (!el) {
      updateTemplateText(`${currentTemplate}${currentTemplate.endsWith(' ') || !currentTemplate ? '' : ' '}${token}`);
      return;
    }

    const start = el.selectionStart ?? currentTemplate.length;
    const end = el.selectionEnd ?? currentTemplate.length;
    const updated = `${currentTemplate.slice(0, start)}${token}${currentTemplate.slice(end)}`;
    updateTemplateText(updated);

    requestAnimationFrame(() => {
      el.focus();
      const nextPos = start + token.length;
      el.setSelectionRange(nextPos, nextPos);
    });
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        templates: CollectionTemplatesSettings;
      }>('/api/security/collection-templates', {
        method: 'PUT',
        body: JSON.stringify(settings),
      });
      setSettings(res.templates);
      onNotify('Templates de cobrança para WhatsApp e SMS salvos com sucesso.');
      onChanged?.();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  }

  async function handleRestoreDefaults() {
    setResetting(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        templates: CollectionTemplatesSettings;
      }>('/api/security/collection-templates/reset', {
        method: 'POST',
      });
      setSettings(res.templates);
      onNotify('Templates padrão de WhatsApp e SMS restaurados.');
      onChanged?.();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setResetting(false);
    }
  }

  async function handleCopyPreview() {
    try {
      await navigator.clipboard.writeText(previewMessage);
      setCopiedPreview(true);
      onNotify('Prévia da mensagem copiada para a área de transferência.');
      setTimeout(() => setCopiedPreview(false), 2200);
    } catch {
      onNotify('Não foi possível copiar automaticamente.', 'error');
    }
  }

  return (
    <section className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800/90 dark:bg-[#0E1525]">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-teal-50 text-teal-700 dark:bg-teal-500/15 dark:text-teal-400">
            <MessageSquareText className="h-4 w-4" />
          </div>
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Templates de Cobrança (WhatsApp e SMS)
            </h3>
            <p className="mt-0.5 text-sm font-normal text-slate-600 dark:text-slate-400">
              Personalize mensagens automáticas por etapa de vencimento, variáveis dinâmicas, DDI e chave PIX.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div
            role="tablist"
            aria-label="Selecionar canal de cobrança"
            className="grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1 dark:bg-[#141D30]"
          >
            <button
              type="button"
              role="tab"
              aria-selected={channel === 'whatsapp'}
              onClick={() => setChannel('whatsapp')}
              className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                channel === 'whatsapp'
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-[#090D16] dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              <MessageSquare className="h-3.5 w-3.5" />
              <span>WhatsApp</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={channel === 'sms'}
              onClick={() => setChannel('sms')}
              className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                channel === 'sms'
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-[#090D16] dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              <Smartphone className="h-3.5 w-3.5" />
              <span>SMS</span>
            </button>
          </div>

          <button
            type="button"
            disabled={resetting || loading}
            onClick={() => void handleRestoreDefaults()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-[#141D30] dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>{resetting ? 'Restaurando...' : 'Restaurar Padrões'}</span>
          </button>
        </div>
      </div>

      {loading ? (
        <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="h-64 animate-pulse rounded-xl bg-slate-100 dark:bg-[#141D30] lg:col-span-7" />
          <div className="h-64 animate-pulse rounded-xl bg-slate-100 dark:bg-[#141D30] lg:col-span-5" />
        </div>
      ) : (
        <form onSubmit={handleSave} className="mt-6 space-y-6">
          <div className="grid grid-cols-1 gap-7 lg:grid-cols-12 lg:items-start">
            {/* Left Column: Scenario Tabs, Variables & Template Editor */}
            <div className="space-y-4 lg:col-span-7">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div
                  role="tablist"
                  aria-label="Etapa de cobrança"
                  className="grid w-full grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1 sm:grid-cols-4 dark:bg-[#141D30]"
                >
                  {COLLECTION_SCENARIOS.map((item) => (
                    <button
                      key={item.key}
                      type="button"
                      role="tab"
                      aria-selected={scenario === item.key}
                      onClick={() => setScenario(item.key)}
                      className={`rounded-lg px-2.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                        scenario === item.key
                          ? 'bg-white text-slate-900 shadow-sm dark:bg-[#090D16] dark:text-white'
                          : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400">
                <span>{activeScenarioMeta.description}</span>
                <label className="inline-flex cursor-pointer items-center gap-2 font-medium text-slate-700 dark:text-slate-300 whitespace-nowrap">
                  <input
                    id={`tpl-toggle-${channel}`}
                    type="checkbox"
                    checked={channel === 'whatsapp' ? settings.whatsappEnabled : settings.smsEnabled}
                    onChange={(e) =>
                      setSettings((prev) =>
                        channel === 'whatsapp'
                          ? { ...prev, whatsappEnabled: e.target.checked }
                          : { ...prev, smsEnabled: e.target.checked },
                      )
                    }
                    className="h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                  />
                  <span>{channel === 'whatsapp' ? 'WhatsApp ativo nas parcelas' : 'SMS ativo nas parcelas'}</span>
                </label>
              </div>

              <div>
                <p className="text-xs font-medium text-slate-600 dark:text-slate-400">
                  Variáveis disponíveis (clique para inserir no texto):
                </p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {COLLECTION_TEMPLATE_VARIABLES.map((v) => (
                    <button
                      key={v.token}
                      type="button"
                      onClick={() => insertVariableAtCursor(v.token)}
                      title={`${v.label}: ex. ${v.sample}`}
                      className="rounded-lg border border-slate-200 bg-[#F8FAFC] px-2.5 py-1 font-mono text-xs font-medium text-slate-700 transition-colors hover:border-teal-500 hover:bg-teal-50 hover:text-teal-800 whitespace-nowrap dark:border-slate-700 dark:bg-[#141D30] dark:text-slate-300 dark:hover:border-teal-500 dark:hover:bg-teal-500/15 dark:hover:text-teal-300"
                    >
                      + {v.token}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="collection-template-textarea"
                    className="block text-sm font-medium text-slate-700 dark:text-slate-300"
                  >
                    Mensagem de {channel === 'whatsapp' ? 'WhatsApp' : 'SMS'} · {activeScenarioMeta.label}
                  </label>
                  <span className="font-mono text-xs text-slate-500 tabular-nums dark:text-slate-400">
                    {currentTemplate.length}/{maxChars}
                  </span>
                </div>
                <textarea
                  ref={textareaRef}
                  id="collection-template-textarea"
                  rows={5}
                  maxLength={maxChars}
                  value={currentTemplate}
                  onChange={(e) => updateTemplateText(e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm leading-relaxed text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
                  required
                />
                {channel === 'sms' ? (
                  <p className="mt-1.5 text-xs text-slate-500 tabular-nums dark:text-slate-400">
                    Prévia estimada: <strong className="font-semibold text-slate-700 dark:text-slate-200">{smsInfo.characters}</strong> caracteres
                    {' · '}
                    <strong className="font-semibold text-slate-700 dark:text-slate-200">{smsInfo.segments}</strong> parte(s) SMS
                    {' · '}
                    Codificação {smsInfo.encoding === 'Unicode' ? 'Unicode (com acentos, 70/67 chars)' : 'Padrão GSM-7 (160/153 chars)'}
                  </p>
                ) : (
                  <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                    Dica: use <code className="font-mono">*texto*</code> para destacar valores ou datas em negrito no WhatsApp.
                  </p>
                )}
              </div>
            </div>

            {/* Right Column: Live Rendered Message Preview */}
            <div className="space-y-4 border-t border-slate-100 pt-5 lg:col-span-5 lg:border-t-0 lg:border-l lg:border-slate-100 lg:pl-7 lg:pt-0 dark:border-slate-800/80">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Pré-visualização em Tempo Real
                </h4>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  {channel === 'whatsapp' ? 'WhatsApp' : 'SMS'} · {activeScenarioMeta.label}
                </span>
              </div>

              <div className="rounded-xl border border-slate-200/80 bg-[#F8FAFC] p-4 dark:border-slate-800 dark:bg-[#141D30]">
                <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-800 dark:text-slate-100">
                  {previewMessage}
                </p>
              </div>

              <div className="space-y-3">
                <div>
                  <label
                    htmlFor="tpl-test-phone"
                    className="block text-xs font-medium text-slate-600 dark:text-slate-400"
                  >
                    Telefone de Teste (WhatsApp / SMS)
                  </label>
                  <input
                    id="tpl-test-phone"
                    type="tel"
                    value={testPhone}
                    onChange={(e) => setTestPhone(e.target.value)}
                    placeholder="(11) 99999-8888"
                    className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm tabular-nums text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => void handleCopyPreview()}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap dark:border-slate-700 dark:bg-[#141D30] dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    {copiedPreview ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                    <span>{copiedPreview ? 'Copiado' : 'Copiar Mensagem'}</span>
                  </button>

                  {testActionUrl ? (
                    <a
                      href={testActionUrl}
                      target={channel === 'whatsapp' ? '_blank' : undefined}
                      rel={channel === 'whatsapp' ? 'noopener noreferrer' : undefined}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-teal-600/30 bg-teal-50 px-3.5 py-2 text-xs font-semibold text-teal-800 hover:bg-teal-100 whitespace-nowrap dark:border-teal-500/30 dark:bg-teal-500/15 dark:text-teal-300 dark:hover:bg-teal-500/25"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      <span>{channel === 'whatsapp' ? 'Testar no WhatsApp' : 'Testar no app SMS'}</span>
                    </a>
                  ) : (
                    <span className="text-xs text-amber-700 dark:text-amber-300">
                      Informe um telefone com DDD para testar o link.
                    </span>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Advanced Parameters Row */}
          <div className="border-t border-slate-100 pt-5 dark:border-slate-800/80">
            <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Parâmetros Avançados de Envio
            </h4>
            <div className="mt-3.5 grid grid-cols-1 gap-4 sm:grid-cols-12">
              <div className="sm:col-span-2">
                <label htmlFor="tpl-ddi" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                  DDI Padrão
                </label>
                <input
                  id="tpl-ddi"
                  type="text"
                  value={settings.countryCode}
                  onChange={(e) =>
                    setSettings((prev) => ({
                      ...prev,
                      countryCode: e.target.value.replace(/\D/g, '').slice(0, 4),
                    }))
                  }
                  placeholder="55"
                  className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm tabular-nums text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
                  required
                />
              </div>

              <div className="sm:col-span-2">
                <label htmlFor="tpl-days-before" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                  Aviso Prévio (dias)
                </label>
                <input
                  id="tpl-days-before"
                  type="number"
                  min={0}
                  max={30}
                  value={settings.daysBeforeDue}
                  onChange={(e) =>
                    setSettings((prev) => ({
                      ...prev,
                      daysBeforeDue: Math.max(0, Math.min(30, Number(e.target.value) || 0)),
                    }))
                  }
                  className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm tabular-nums text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
                  required
                />
              </div>

              <div className="sm:col-span-4">
                <label htmlFor="tpl-pix" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                  Chave PIX de Cobrança ({'{{pix}}'})
                </label>
                <input
                  id="tpl-pix"
                  type="text"
                  maxLength={140}
                  value={settings.pixKey}
                  onChange={(e) => setSettings((prev) => ({ ...prev, pixKey: e.target.value }))}
                  placeholder="CNPJ, telefone, e-mail ou chave aleatória"
                  className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
                />
              </div>

              <div className="sm:col-span-4">
                <label htmlFor="tpl-signature" className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                  Assinatura ({'{{assinatura}}'})
                </label>
                <input
                  id="tpl-signature"
                  type="text"
                  maxLength={120}
                  value={settings.signature}
                  onChange={(e) => setSettings((prev) => ({ ...prev, signature: e.target.value }))}
                  placeholder="Equipe CrediCell · (11) 99999-0000"
                  className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
                />
              </div>
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-4">
              <label className="inline-flex cursor-pointer items-center gap-2.5 text-sm font-medium text-slate-700 dark:text-slate-300">
                <input
                  id="tpl-include-device"
                  type="checkbox"
                  checked={settings.includeDeviceDetails}
                  onChange={(e) =>
                    setSettings((prev) => ({ ...prev, includeDeviceDetails: e.target.checked }))
                  }
                  className="h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                />
                <span>Exibir nome do aparelho comprado na variável {'{{aparelho}}'} (desmarque para mais privacidade em SMS)</span>
              </label>

              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-teal-800 disabled:opacity-60 whitespace-nowrap dark:bg-teal-600 dark:hover:bg-teal-500"
              >
                <Save className="h-4 w-4" />
                <span>{saving ? 'Salvando templates...' : 'Salvar Templates de Cobrança'}</span>
              </button>
            </div>
          </div>
        </form>
      )}
    </section>
  );
}
