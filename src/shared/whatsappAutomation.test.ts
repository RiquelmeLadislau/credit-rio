import assert from 'node:assert/strict';
import test from 'node:test';
import { createDefaultCollectionTemplates } from './collectionTemplates';
import type { Installment, WhatsappDispatchLogItem } from './types';
import {
  buildSampleOverdueWhatsappReminder,
  createDefaultWhatsappAutomation,
  isAutoRunWindowOpen,
  isSafePublicWebhookUrl,
  selectOverdueInstallmentsForReminder,
  validateWhatsappAutomationPayload,
} from './whatsappAutomation';

test('isSafePublicWebhookUrl allows public HTTPS endpoints and blocks SSRF/local targets', () => {
  assert.equal(isSafePublicWebhookUrl('https://hooks.credicell.com.br/whatsapp'), true);
  assert.equal(isSafePublicWebhookUrl('https://api.example.com:8443/v1/send?src=app'), true);

  assert.equal(isSafePublicWebhookUrl('http://hooks.credicell.com.br/whatsapp'), false);
  assert.equal(isSafePublicWebhookUrl('https://localhost/hook'), false);
  assert.equal(isSafePublicWebhookUrl('https://127.0.0.1/hook'), false);
  assert.equal(isSafePublicWebhookUrl('https://10.0.0.5/hook'), false);
  assert.equal(isSafePublicWebhookUrl('https://192.168.1.25/hook'), false);
  assert.equal(isSafePublicWebhookUrl('https://169.254.169.254/latest/meta-data'), false);
  assert.equal(isSafePublicWebhookUrl('https://172.16.0.1/hook'), false);
  assert.equal(isSafePublicWebhookUrl('https://user:pass@hooks.example.com/hook'), false);
  assert.equal(isSafePublicWebhookUrl('https://service.internal/webhook'), false);
});

test('validateWhatsappAutomationPayload validates bounds, time, and webhook mode', () => {
  const valid = validateWhatsappAutomationPayload({
    enabled: true,
    dispatchMode: 'webhook',
    sendTime: '08:30',
    minDaysOverdue: 2,
    maxDaysOverdue: 45,
    cooldownDays: 4,
    maxDailyDispatches: 30,
    skipWeekends: true,
    webhookUrl: 'https://hooks.credicell.com.br/n8n/whatsapp',
  });

  assert.equal(valid.enabled, true);
  assert.equal(valid.dispatchMode, 'webhook');
  assert.equal(valid.minDaysOverdue, 2);
  assert.equal(valid.maxDaysOverdue, 45);

  assert.throws(() =>
    validateWhatsappAutomationPayload({
      enabled: true,
      dispatchMode: 'webhook',
      sendTime: '25:99',
      minDaysOverdue: 1,
      maxDaysOverdue: 30,
      cooldownDays: 3,
      maxDailyDispatches: 20,
      skipWeekends: false,
      webhookUrl: 'https://hooks.credicell.com.br/ok',
    }),
  );

  assert.throws(() =>
    validateWhatsappAutomationPayload({
      enabled: true,
      dispatchMode: 'webhook',
      sendTime: '09:00',
      minDaysOverdue: 20,
      maxDaysOverdue: 5,
      cooldownDays: 3,
      maxDailyDispatches: 20,
      skipWeekends: false,
      webhookUrl: 'https://hooks.credicell.com.br/ok',
    }),
  );

  assert.throws(() =>
    validateWhatsappAutomationPayload({
      enabled: true,
      dispatchMode: 'webhook',
      sendTime: '09:00',
      minDaysOverdue: 1,
      maxDaysOverdue: 30,
      cooldownDays: 3,
      maxDailyDispatches: 20,
      skipWeekends: false,
      webhookUrl: '',
    }),
  );
});

test('isAutoRunWindowOpen respects enabled, webhook, sendTime, lastAutoRunDate, and weekends', () => {
  const settings = {
    ...createDefaultWhatsappAutomation(),
    enabled: true,
    dispatchMode: 'webhook' as const,
    sendTime: '09:00',
    skipWeekends: true,
    webhookUrl: 'https://hooks.credicell.com.br/send',
    configured: true,
    lastAutoRunDate: '2026-12-15',
  };

  // Wednesday 2026-12-16 at 09:15 local
  const wedMorning = new Date(2026, 11, 16, 9, 15, 0);
  assert.equal(isAutoRunWindowOpen({ settings, todayIso: '2026-12-16', now: wedMorning }), true);

  // Before sendTime (08:30)
  const wedEarly = new Date(2026, 11, 16, 8, 30, 0);
  assert.equal(isAutoRunWindowOpen({ settings, todayIso: '2026-12-16', now: wedEarly }), false);

  // Already ran today
  assert.equal(
    isAutoRunWindowOpen({
      settings: { ...settings, lastAutoRunDate: '2026-12-16' },
      todayIso: '2026-12-16',
      now: wedMorning,
    }),
    false,
  );

  // Sunday with skipWeekends = true
  const sunday = new Date(2026, 11, 20, 10, 0, 0);
  assert.equal(isAutoRunWindowOpen({ settings, todayIso: '2026-12-20', now: sunday }), false);
});

test('selectOverdueInstallmentsForReminder filters overdue bounds, phones, cooldowns, and daily cap', () => {
  const templates = {
    ...createDefaultCollectionTemplates('Loja Teste'),
    pixKey: 'pix@lojateste.com',
  };
  const settings = {
    ...createDefaultWhatsappAutomation(),
    enabled: true,
    minDaysOverdue: 2,
    maxDaysOverdue: 30,
    cooldownDays: 3,
    maxDailyDispatches: 5,
  };

  const installments: Installment[] = [
    // Eligible: 5 days overdue
    {
      id: 1,
      contract_id: 10,
      contract_code: 'CRD-001',
      client_name: 'Ana Silva',
      client_phone: '(11) 99999-1111',
      device_snapshot_name: 'iPhone 15',
      installment_number: 2,
      installments_count: 6,
      amount: 450,
      paid_amount: 0,
      due_date: '2026-12-11',
      status: 'pendente',
      effective_status: 'vencida',
      paid_at: null,
      payment_method: null,
      notes: null,
    },
    // In cooldown: sent 1 day ago (cooldown = 3)
    {
      id: 2,
      contract_id: 11,
      contract_code: 'CRD-002',
      client_name: 'Bruno Costa',
      client_phone: '(11) 98888-2222',
      device_snapshot_name: 'Galaxy S24',
      installment_number: 1,
      installments_count: 4,
      amount: 320,
      paid_amount: 0,
      due_date: '2026-12-10',
      status: 'pendente',
      effective_status: 'vencida',
      paid_at: null,
      payment_method: null,
      notes: null,
    },
    // Out of range: 1 day overdue (< minDaysOverdue=2)
    {
      id: 3,
      contract_id: 12,
      contract_code: 'CRD-003',
      client_name: 'Carlos Dias',
      client_phone: '(11) 97777-3333',
      device_snapshot_name: 'Redmi Note 13',
      installment_number: 1,
      installments_count: 3,
      amount: 200,
      paid_amount: 0,
      due_date: '2026-12-15',
      status: 'pendente',
      effective_status: 'vencida',
      paid_at: null,
      payment_method: null,
      notes: null,
    },
    // Invalid phone
    {
      id: 4,
      contract_id: 13,
      contract_code: 'CRD-004',
      client_name: 'Sem Telefone',
      client_phone: '123',
      device_snapshot_name: 'Moto G84',
      installment_number: 1,
      installments_count: 3,
      amount: 250,
      paid_amount: 0,
      due_date: '2026-12-12',
      status: 'pendente',
      effective_status: 'vencida',
      paid_at: null,
      payment_method: null,
      notes: null,
    },
    // Paid (should never be included)
    {
      id: 5,
      contract_id: 14,
      contract_code: 'CRD-005',
      client_name: 'Quitada',
      client_phone: '(11) 96666-4444',
      device_snapshot_name: 'iPhone 13',
      installment_number: 1,
      installments_count: 2,
      amount: 500,
      paid_amount: 500,
      due_date: '2026-12-01',
      status: 'paga',
      effective_status: 'paga',
      paid_at: '2026-12-01',
      payment_method: 'PIX',
      notes: null,
    },
  ];

  const recentLogs: WhatsappDispatchLogItem[] = [
    {
      id: 90,
      installment_id: 2,
      contract_code: 'CRD-002',
      client_name: 'Bruno Costa',
      phone: '5511988882222',
      days_overdue: 5,
      channel_mode: 'webhook',
      status: 'enviado',
      message_preview: 'Teste',
      error_message: null,
      created_at: '2026-12-15T12:00:00.000Z',
    },
  ];

  const result = selectOverdueInstallmentsForReminder({
    installments,
    templates,
    settings,
    recentLogs,
    storeName: 'Loja Teste',
    todayIso: '2026-12-16',
  });

  assert.equal(result.totalOverdueInstallments, 4);
  assert.equal(result.eligibleToSend.length, 1);
  assert.equal(result.eligibleToSend[0]?.installmentId, 1);
  assert.equal(result.eligibleToSend[0]?.daysOverdue, 5);
  assert.match(result.eligibleToSend[0]?.message ?? '', /Ana Silva/);
  assert.match(result.eligibleToSend[0]?.message ?? '', /pix@lojateste\.com/);
  assert.match(result.eligibleToSend[0]?.whatsappUrl ?? '', /^https:\/\/wa\.me\/5511999991111\?text=/);
  assert.equal(result.skippedCooldown.length, 1);
  assert.equal(result.skippedCooldown[0]?.installmentId, 2);
  assert.equal(result.skippedOutOfRangeCount, 1);
  assert.equal(result.skippedInvalidPhoneCount, 1);
});

test('buildSampleOverdueWhatsappReminder renders template and wa.me URL for valid phone and rejects invalid', () => {
  const templates = {
    ...createDefaultCollectionTemplates('Loja Modelo'),
    pixKey: '11999998888',
  };

  const valid = buildSampleOverdueWhatsappReminder({
    phone: '(11) 98765-4321',
    templates,
    storeName: 'Loja Modelo',
    todayIso: '2026-12-16',
    daysOverdue: 4,
  });

  assert.equal(valid.isValidPhone, true);
  assert.equal(valid.normalizedPhone, '5511987654321');
  assert.equal(valid.dueDateIso, '2026-12-12');
  assert.match(valid.message, /Cliente Exemplo/);
  assert.match(valid.message, /12\/12\/2026/);
  assert.match(valid.message, /11999998888/);
  assert.match(valid.whatsappUrl ?? '', /^https:\/\/wa\.me\/5511987654321\?text=/);

  const invalid = buildSampleOverdueWhatsappReminder({
    phone: '123',
    templates,
    storeName: 'Loja Modelo',
    todayIso: '2026-12-16',
  });

  assert.equal(invalid.isValidPhone, false);
  assert.equal(invalid.normalizedPhone, null);
  assert.equal(invalid.whatsappUrl, null);
});

