import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { apiRequest } from '../api/client';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { buildDailySeries, buildMonthlySeries } from '../shared/chartSeries';
import {
  createDefaultCollectionTemplates,
  parseCollectionTemplates,
  validateCollectionTemplatesPayload,
} from '../shared/collectionTemplates';
import {
  buildEventEmailContent,
  DEFAULT_EMAIL_PREFS,
  isValidEmail,
  normalizeEmail,
  parseEmailPrefs,
  type EmailEventDetailRow,
} from '../shared/emailAccount';
import { calculateFinancing, round2 } from '../shared/finance';
import type {
  AuditLog,
  Client,
  ClientProfileDetail,
  ClientSummaryRow,
  CollectionTemplatesSettings,
  Contract,
  DashboardData,
  Device,
  EmailEventType,
  EmailLogItem,
  EmailRealtimePreferences,
  Installment,
  InterestMethod,
  PaymentHistoryItem,
  Product,
  RateMode,
  WhatsappAutomationSettings,
  WhatsappDispatchLogItem,
  WhatsappOverdueCandidate,
} from '../shared/types';
import {
  cleanCpf,
  cleanDigits,
  formatCpf,
  formatPhone,
  getEffectiveInstallmentStatus,
  getTodayIsoDate,
  isValidCpf,
} from '../shared/validators';
import {
  createDefaultWhatsappAutomation,
  normalizeWhatsappAutomationDoc,
  selectOverdueInstallmentsForReminder,
  validateWhatsappAutomationPayload,
} from '../shared/whatsappAutomation';

let idSeq = 0;
let lastIdMs = 0;

export function nextNumericId(): number {
  const now = Date.now();
  if (now === lastIdMs) {
    idSeq = (idSeq + 1) % 100;
    if (idSeq === 0) {
      lastIdMs = now + 1;
    }
  } else {
    lastIdMs = now > lastIdMs ? now : lastIdMs;
    idSeq = 0;
  }
  return lastIdMs * 100 + idSeq;
}

export interface StoreConfigDoc {
  ownerUid: string;
  storeName: string;
  adminEmail: string;
  emailRealtimeEnabled: boolean;
  emailPrefs: EmailRealtimePreferences;
  collectionTemplates: CollectionTemplatesSettings;
}

export interface SmtpConfigDoc {
  ownerUid: string;
  host: string;
  port: number;
  secure: boolean;
  user: string;
  from: string;
  encryptedPassword: string;
  configured: boolean;
}

export interface WhatsappAutomationConfigDoc extends WhatsappAutomationSettings {
  ownerUid: string;
  encryptedWebhookToken: string;
}

export interface StoreSnapshot {
  storeConfig: StoreConfigDoc;
  smtpConfig: SmtpConfigDoc;
  whatsappAutomation: WhatsappAutomationConfigDoc;
  devices: Device[];
  products: Product[];
  rawClients: Client[];
  clients: ClientSummaryRow[];
  contracts: Contract[];
  installments: Installment[];
  payments: PaymentHistoryItem[];
  auditLogs: AuditLog[];
  emailLogs: EmailLogItem[];
  whatsappLogs: WhatsappDispatchLogItem[];
  dashboard: DashboardData;
}

function normalizePhotoUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('/src/assets/images/') && !trimmed.includes('..') && trimmed.length <= 350_000) {
    return trimmed;
  }
  if (
    /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/.test(trimmed) &&
    trimmed.length <= 350_000
  ) {
    return trimmed;
  }
  return null;
}

function defaultSmtpConfig(uid: string): SmtpConfigDoc {
  return {
    ownerUid: uid,
    host: '',
    port: 465,
    secure: true,
    user: '',
    from: '',
    encryptedPassword: '',
    configured: false,
  };
}

function defaultWhatsappAutomationDoc(uid: string): WhatsappAutomationConfigDoc {
  return {
    ...createDefaultWhatsappAutomation(),
    ownerUid: uid,
    encryptedWebhookToken: '',
  };
}

function normalizeStoreConfig(uid: string, data: Record<string, unknown>, fallbackEmail: string): StoreConfigDoc {
  const storeName =
    typeof data.storeName === 'string' && data.storeName.trim()
      ? data.storeName.trim().slice(0, 120)
      : 'CrediCell Celulares';
  const adminEmail =
    typeof data.adminEmail === 'string' && isValidEmail(data.adminEmail)
      ? normalizeEmail(data.adminEmail)
      : normalizeEmail(fallbackEmail) || 'contato@credicell.local';

  const emailPrefs = parseEmailPrefs(
    data.emailPrefs && typeof data.emailPrefs === 'object' ? JSON.stringify(data.emailPrefs) : null,
  );
  const collectionTemplates = parseCollectionTemplates(
    data.collectionTemplates && typeof data.collectionTemplates === 'object'
      ? JSON.stringify(data.collectionTemplates)
      : null,
    storeName,
  );

  return {
    ownerUid: uid,
    storeName,
    adminEmail,
    emailRealtimeEnabled: data.emailRealtimeEnabled !== false,
    emailPrefs,
    collectionTemplates,
  };
}

export async function ensureStoreProfile(
  user: User,
  preferredStoreName?: string,
): Promise<StoreConfigDoc> {
  const storePath = `stores/${user.uid}`;
  const storeRef = doc(db, 'stores', user.uid);
  const fallbackEmail = normalizeEmail(user.email || 'contato@credicell.local');
  const fallbackName =
    preferredStoreName?.trim().slice(0, 120) ||
    user.displayName?.trim().slice(0, 120) ||
    'CrediCell Celulares';

  try {
    const snap = await getDoc(storeRef);
    if (snap.exists()) {
      return normalizeStoreConfig(user.uid, snap.data() as Record<string, unknown>, fallbackEmail);
    }

    const initialConfig: StoreConfigDoc = {
      ownerUid: user.uid,
      storeName: fallbackName,
      adminEmail: fallbackEmail,
      emailRealtimeEnabled: true,
      emailPrefs: { ...DEFAULT_EMAIL_PREFS },
      collectionTemplates: createDefaultCollectionTemplates(fallbackName),
    };

    await setDoc(storeRef, {
      ...initialConfig,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    return initialConfig;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, storePath);
  }
}

async function listOwnerSubcollection<T>(uid: string, subName: string): Promise<T[]> {
  const path = `stores/${uid}/${subName}`;
  try {
    const q = query(
      collection(db, 'stores', uid, subName),
      where('ownerUid', '==', uid),
      limit(500),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as T);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

async function createAuditEntry(
  uid: string,
  action: string,
  entityType: string,
  entityId: string | number | null,
  details: string,
  actor = 'admin',
): Promise<void> {
  const id = nextNumericId();
  const path = `stores/${uid}/auditLogs/${id}`;
  const nowIso = new Date().toISOString();
  try {
    await setDoc(doc(db, 'stores', uid, 'auditLogs', String(id)), {
      id,
      ownerUid: uid,
      action: action.slice(0, 80),
      entity_type: entityType.slice(0, 60),
      entity_id: entityId !== null && entityId !== undefined ? String(entityId).slice(0, 80) : null,
      details: details.slice(0, 500) || action,
      actor: actor.slice(0, 120),
      created_at: nowIso,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function recordEmailLogDoc(uid: string, item: Omit<EmailLogItem, 'id'> & { id?: number }): Promise<EmailLogItem> {
  const id = item.id && item.id > 0 ? item.id : nextNumericId();
  const path = `stores/${uid}/emailLogs/${id}`;
  const createdAtIso = item.created_at || new Date().toISOString();
  const payload: EmailLogItem = {
    id,
    recipient: item.recipient.slice(0, 200),
    subject: item.subject.slice(0, 200),
    event_type: String(item.event_type || 'info').slice(0, 40),
    status: String(item.status || 'pendente_smtp'),
    preview_text: (item.preview_text || '').slice(0, 500),
    error_message: item.error_message ? item.error_message.slice(0, 300) : null,
    created_at: createdAtIso,
  };
  try {
    await setDoc(doc(db, 'stores', uid, 'emailLogs', String(id)), {
      ...payload,
      ownerUid: uid,
      createdAt: serverTimestamp(),
    });
    return payload;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

function shouldSendStoreEvent(eventType: EmailEventType, prefs: EmailRealtimePreferences): boolean {
  switch (eventType) {
    case 'sale':
      return prefs.sales;
    case 'payment':
      return prefs.payments;
    case 'client':
      return prefs.clients;
    case 'stock_alert':
      return prefs.stockAlerts;
    case 'security':
    case 'backup':
      return prefs.securityAndBackups;
    default:
      return true;
  }
}

export async function dispatchRealtimeEmail(params: {
  uid: string;
  storeConfig: StoreConfigDoc;
  smtpConfig: SmtpConfigDoc;
  eventType: EmailEventType;
  title: string;
  summary: string;
  rows?: EmailEventDetailRow[];
  footerNote?: string;
  clientEmail?: string | null;
  clientTitle?: string;
  clientSummary?: string;
}): Promise<void> {
  const { uid, storeConfig, smtpConfig } = params;
  if (!storeConfig.emailRealtimeEnabled) return;

  const jobs: Array<{ to: string; title: string; summary: string; footer: string }> = [];
  if (
    storeConfig.adminEmail &&
    isValidEmail(storeConfig.adminEmail) &&
    shouldSendStoreEvent(params.eventType, storeConfig.emailPrefs)
  ) {
    jobs.push({
      to: storeConfig.adminEmail,
      title: params.title,
      summary: params.summary,
      footer: params.footerNote ?? 'Notificação automática enviada em tempo real pelo sistema da loja.',
    });
  }

  if (
    storeConfig.emailPrefs.clientReceipts &&
    params.clientEmail &&
    isValidEmail(params.clientEmail) &&
    (params.eventType === 'sale' || params.eventType === 'payment')
  ) {
    jobs.push({
      to: params.clientEmail,
      title: params.clientTitle ?? params.title,
      summary: params.clientSummary ?? params.summary,
      footer: `Comprovante automático emitido por ${storeConfig.storeName}.`,
    });
  }

  for (const job of jobs) {
    const content = buildEventEmailContent({
      storeName: storeConfig.storeName,
      eventType: params.eventType,
      title: job.title,
      summary: job.summary,
      rows: params.rows,
      footerNote: job.footer,
    });

    if (!smtpConfig.configured) {
      await recordEmailLogDoc(uid, {
        recipient: normalizeEmail(job.to),
        subject: content.subject,
        event_type: params.eventType,
        status: 'pendente_smtp',
        preview_text: content.text.slice(0, 320),
        error_message: 'SMTP ainda não configurado — evento registrado na fila em tempo real.',
        created_at: new Date().toISOString(),
      }).catch(() => {});
      continue;
    }

    try {
      const res = await apiRequest<{ log: Omit<EmailLogItem, 'id'> }>('/api/email/dispatch', {
        method: 'POST',
        body: JSON.stringify({
          storeName: storeConfig.storeName,
          smtp: {
            host: smtpConfig.host,
            port: smtpConfig.port,
            secure: smtpConfig.secure,
            user: smtpConfig.user,
            from: smtpConfig.from,
            encryptedPassword: smtpConfig.encryptedPassword,
          },
          message: {
            to: job.to,
            subject: content.subject,
            text: content.text,
            html: content.html,
            eventType: params.eventType,
          },
        }),
      });
      await recordEmailLogDoc(uid, res.log).catch(() => {});
    } catch {
      await recordEmailLogDoc(uid, {
        recipient: normalizeEmail(job.to),
        subject: content.subject,
        event_type: params.eventType,
        status: 'erro',
        preview_text: content.text.slice(0, 320),
        error_message: 'Falha ao acionar serviço de envio de e-mail.',
        created_at: new Date().toISOString(),
      }).catch(() => {});
    }
  }
}

export function computeStoreDerivedState(params: {
  storeConfig: StoreConfigDoc;
  smtpConfig: SmtpConfigDoc;
  whatsappAutomation: WhatsappAutomationConfigDoc;
  devices: Device[];
  products: Product[];
  rawClients: Client[];
  rawContracts: Contract[];
  rawInstallments: Installment[];
  rawPayments: PaymentHistoryItem[];
  auditLogs: AuditLog[];
  emailLogs: EmailLogItem[];
  whatsappLogs: WhatsappDispatchLogItem[];
}): StoreSnapshot {
  const today = getTodayIsoDate();
  const currentMonth = today.slice(0, 7);

  const devices = [...params.devices].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  const products = [...params.products].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  const rawClients = [...params.rawClients].sort((a, b) => a.full_name.localeCompare(b.full_name, 'pt-BR'));

  const clientMap = new Map<number, Client>();
  rawClients.forEach((c) => clientMap.set(c.id, c));

  const contracts: Contract[] = [...params.rawContracts]
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .map((ct) => {
      const cli = clientMap.get(ct.client_id);
      return {
        ...ct,
        client_name: cli?.full_name ?? ct.client_name ?? 'Cliente',
        client_cpf: cli?.cpf ?? ct.client_cpf ?? '',
      };
    });

  const contractMap = new Map<number, Contract>();
  contracts.forEach((ct) => contractMap.set(ct.id, ct));

  const installments: Installment[] = [...params.rawInstallments]
    .sort((a, b) => a.due_date.localeCompare(b.due_date) || a.installment_number - b.installment_number)
    .map((inst) => {
      const ct = contractMap.get(inst.contract_id);
      const cli = ct ? clientMap.get(ct.client_id) : undefined;
      const eff = getEffectiveInstallmentStatus(
        inst.status,
        inst.due_date,
        inst.paid_amount,
        inst.amount,
        today,
      );
      return {
        ...inst,
        contract_code: ct?.contract_code ?? inst.contract_code ?? '',
        client_id: ct?.client_id ?? inst.client_id,
        client_name: cli?.full_name ?? inst.client_name ?? 'Cliente',
        client_cpf: cli?.cpf ?? inst.client_cpf ?? '',
        client_phone: cli?.phone ?? inst.client_phone ?? '',
        device_snapshot_name: ct?.device_snapshot_name ?? inst.device_snapshot_name ?? '',
        installments_count: ct?.installments_count ?? inst.installments_count ?? 1,
        effective_status: eff,
      };
    });

  const instMap = new Map<number, Installment>();
  installments.forEach((i) => instMap.set(i.id, i));

  const payments: PaymentHistoryItem[] = [...params.rawPayments]
    .sort((a, b) => b.id - a.id)
    .map((p) => {
      const ct = contractMap.get(p.contract_id);
      const inst = instMap.get(p.installment_id);
      const cli = ct ? clientMap.get(ct.client_id) : undefined;
      return {
        ...p,
        contract_code: ct?.contract_code ?? p.contract_code ?? '',
        installment_number: inst?.installment_number ?? p.installment_number ?? 1,
        client_name: cli?.full_name ?? p.client_name ?? 'Cliente',
        client_cpf: cli?.cpf ?? p.client_cpf ?? '',
        device_snapshot_name: ct?.device_snapshot_name ?? p.device_snapshot_name ?? '',
      };
    });

  const clients: ClientSummaryRow[] = rawClients.map((c) => {
    const cContracts = contracts.filter((ct) => ct.client_id === c.id);
    const cContractIds = new Set(cContracts.map((ct) => ct.id));
    const cInsts = installments.filter((i) => cContractIds.has(i.contract_id));

    const totalPurchased = round2(cContracts.reduce((sum, ct) => sum + ct.total_client_pays, 0));
    const totalPaid = round2(
      cContracts.reduce((sum, ct) => sum + ct.down_payment, 0) +
        cInsts.reduce((sum, i) => sum + i.paid_amount, 0),
    );
    const balanceDue = round2(Math.max(0, totalPurchased - totalPaid));

    let paidCount = 0;
    let pendingCount = 0;
    let overdueCount = 0;
    cInsts.forEach((i) => {
      const eff = i.effective_status ?? i.status;
      if (eff === 'paga') paidCount++;
      else if (eff === 'vencida') overdueCount++;
      else pendingCount++;
    });

    return {
      ...c,
      total_contracts: cContracts.length,
      total_purchased: totalPurchased,
      total_paid: totalPaid,
      balance_due: balanceDue,
      paid_installments: paidCount,
      pending_installments: pendingCount,
      overdue_installments: overdueCount,
    };
  });

  const totalCreditSold = round2(contracts.reduce((acc, c) => acc + c.total_client_pays, 0));
  const totalDownPayments = round2(contracts.reduce((acc, c) => acc + c.down_payment, 0));
  const totalInstallmentsPaid = round2(installments.reduce((acc, i) => acc + i.paid_amount, 0));
  const totalReceived = round2(totalDownPayments + totalInstallmentsPaid);

  let totalReceivable = 0;
  let overdueCount = 0;
  let overdueAmount = 0;
  const overdueList: Installment[] = [];

  installments.forEach((inst) => {
    const eff = inst.effective_status ?? inst.status;
    const remaining = round2(Math.max(0, inst.amount - inst.paid_amount));
    if (eff !== 'paga') {
      totalReceivable = round2(totalReceivable + remaining);
    }
    if (eff === 'vencida') {
      overdueCount++;
      overdueAmount = round2(overdueAmount + remaining);
      overdueList.push(inst);
    }
  });

  const monthContracts = contracts.filter((c) => c.created_at.slice(0, 7) === currentMonth);
  const monthSalesTotal = round2(monthContracts.reduce((acc, c) => acc + c.total_client_pays, 0));

  const dailySeries = buildDailySeries({
    contracts,
    payments: payments.map((p) => ({ amount_paid: p.amount_paid, paid_at: p.paid_at })),
    todayIso: today,
    daysCount: 30,
  });

  const monthlySeries = buildMonthlySeries({
    contracts,
    payments: payments.map((p) => ({ amount_paid: p.amount_paid, paid_at: p.paid_at })),
    currentMonth,
    monthsCount: 6,
  });

  const dashboard: DashboardData = {
    metrics: {
      total_clients: rawClients.length,
      total_devices_sold: contracts.length,
      total_credit_sold: totalCreditSold,
      total_received: totalReceived,
      total_receivable: totalReceivable,
      overdue_installments_count: overdueCount,
      overdue_amount: overdueAmount,
      month_sales_count: monthContracts.length,
      month_sales_total: monthSalesTotal,
    },
    daily_series: dailySeries,
    monthly_series: monthlySeries,
    upcoming_overdue: overdueList.slice(0, 6),
    recent_contracts: contracts.slice(0, 5),
  };

  return {
    storeConfig: params.storeConfig,
    smtpConfig: params.smtpConfig,
    whatsappAutomation: params.whatsappAutomation,
    devices,
    products,
    rawClients,
    clients,
    contracts,
    installments,
    payments,
    auditLogs: [...params.auditLogs].sort((a, b) => b.id - a.id).slice(0, 120),
    emailLogs: [...params.emailLogs].sort((a, b) => b.id - a.id).slice(0, 30),
    whatsappLogs: [...params.whatsappLogs].sort((a, b) => b.id - a.id).slice(0, 80),
    dashboard,
  };
}

export async function loadStoreSnapshot(user: User): Promise<StoreSnapshot> {
  const uid = user.uid;
  const storeConfig = await ensureStoreProfile(user);

  let smtpConfig = defaultSmtpConfig(uid);
  try {
    const smtpSnap = await getDoc(doc(db, 'stores', uid, 'private', 'smtp'));
    if (smtpSnap.exists()) {
      const d = smtpSnap.data() as Record<string, unknown>;
      smtpConfig = {
        ownerUid: uid,
        host: typeof d.host === 'string' ? d.host : '',
        port: Number.isInteger(Number(d.port)) ? Number(d.port) : 465,
        secure: d.secure !== false,
        user: typeof d.user === 'string' ? d.user : '',
        from: typeof d.from === 'string' ? d.from : '',
        encryptedPassword: typeof d.encryptedPassword === 'string' ? d.encryptedPassword : '',
        configured: Boolean(d.configured),
      };
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `stores/${uid}/private/smtp`);
  }

  let whatsappAutomation = defaultWhatsappAutomationDoc(uid);
  try {
    const waSnap = await getDoc(doc(db, 'stores', uid, 'private', 'whatsappAutomation'));
    if (waSnap.exists()) {
      const d = waSnap.data() as Record<string, unknown>;
      const normalized = normalizeWhatsappAutomationDoc(d);
      whatsappAutomation = {
        ...normalized,
        ownerUid: uid,
        encryptedWebhookToken:
          typeof d.encryptedWebhookToken === 'string' ? d.encryptedWebhookToken : '',
      };
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `stores/${uid}/private/whatsappAutomation`);
  }

  const [
    devices,
    products,
    rawClients,
    rawContracts,
    rawInstallments,
    rawPayments,
    auditLogs,
    emailLogs,
    whatsappLogs,
  ] = await Promise.all([
    listOwnerSubcollection<Device>(uid, 'devices'),
    listOwnerSubcollection<Product>(uid, 'products'),
    listOwnerSubcollection<Client>(uid, 'clients'),
    listOwnerSubcollection<Contract>(uid, 'contracts'),
    listOwnerSubcollection<Installment>(uid, 'installments'),
    listOwnerSubcollection<PaymentHistoryItem>(uid, 'payments'),
    listOwnerSubcollection<AuditLog>(uid, 'auditLogs'),
    listOwnerSubcollection<EmailLogItem>(uid, 'emailLogs'),
    listOwnerSubcollection<WhatsappDispatchLogItem>(uid, 'whatsappLogs'),
  ]);

  return computeStoreDerivedState({
    storeConfig,
    smtpConfig,
    whatsappAutomation,
    devices,
    products,
    rawClients,
    rawContracts,
    rawInstallments,
    rawPayments,
    auditLogs,
    emailLogs,
    whatsappLogs,
  });
}

export function buildClientProfileDetail(snapshot: StoreSnapshot, clientId: number): ClientProfileDetail {
  const client = snapshot.rawClients.find((c) => c.id === clientId);
  if (!client) {
    throw new Error('Cliente não encontrado.');
  }
  const contracts = snapshot.contracts.filter((c) => c.client_id === clientId);
  const contractIds = new Set(contracts.map((c) => c.id));
  const installments = snapshot.installments.filter((i) => contractIds.has(i.contract_id));
  const payments = snapshot.payments.filter((p) => contractIds.has(p.contract_id));

  const totalPurchased = round2(contracts.reduce((acc, c) => acc + c.total_client_pays, 0));
  const totalPaid = round2(
    contracts.reduce((acc, c) => acc + c.down_payment, 0) +
      installments.reduce((acc, i) => acc + i.paid_amount, 0),
  );
  const balanceDue = round2(Math.max(0, totalPurchased - totalPaid));

  let paidCount = 0;
  let pendingCount = 0;
  let overdueCount = 0;
  installments.forEach((i) => {
    const eff = i.effective_status ?? i.status;
    if (eff === 'paga') paidCount++;
    else if (eff === 'vencida') overdueCount++;
    else pendingCount++;
  });

  return {
    client,
    contracts,
    installments,
    payments,
    summary: {
      total_purchased: totalPurchased,
      total_paid: totalPaid,
      balance_due: balanceDue,
      paid_installments: paidCount,
      pending_installments: pendingCount,
      overdue_installments: overdueCount,
      devices_count: contracts.length,
    },
  };
}

export async function saveDeviceInStore(params: {
  uid: string;
  storeConfig: StoreConfigDoc;
  smtpConfig: SmtpConfigDoc;
  existingDevices: Device[];
  editingDevice?: Device | null;
  input: {
    name: string;
    brand: string;
    storage: string;
    color: string;
    cash_price: number;
    cost_price?: number;
    stock_qty: number;
    photo_url?: string | null;
  };
}): Promise<Device> {
  const { uid, storeConfig, smtpConfig, existingDevices, editingDevice, input } = params;
  const cleanName = input.name.trim().slice(0, 120);
  const cleanBrand = input.brand.trim().slice(0, 80);
  const cleanStorage = input.storage.trim().slice(0, 40);
  const cleanColor = input.color.trim().slice(0, 40);
  const price = Number(input.cash_price);
  const qty = Math.trunc(Number(input.stock_qty));

  if (!cleanName || !cleanBrand || !cleanStorage || !cleanColor) {
    throw new Error('Preencha nome/modelo, marca, armazenamento e cor do aparelho.');
  }
  if (!Number.isFinite(price) || price <= 0) {
    throw new Error('Informe um preço à vista válido maior que zero.');
  }
  if (!Number.isInteger(qty) || qty < 0 || qty > 100_000) {
    throw new Error('A quantidade em estoque deve ser entre 0 e 100.000.');
  }

  const parsedCost = Number(input.cost_price);
  const finalCost =
    Number.isFinite(parsedCost) && parsedCost > 0 ? round2(parsedCost) : round2(price * 0.72);
  const safePhoto = normalizePhotoUrl(input.photo_url);

  const dup = existingDevices.find(
    (d) =>
      d.id !== editingDevice?.id &&
      d.name.toLowerCase() === cleanName.toLowerCase() &&
      d.storage.toLowerCase() === cleanStorage.toLowerCase() &&
      d.color.toLowerCase() === cleanColor.toLowerCase(),
  );
  if (dup) {
    throw new Error('Já existe um aparelho cadastrado com este mesmo modelo, armazenamento e cor.');
  }

  const nowIso = new Date().toISOString();
  const id = editingDevice ? editingDevice.id : nextNumericId();
  const docPath = `stores/${uid}/devices/${id}`;
  const docRef = doc(db, 'stores', uid, 'devices', String(id));

  try {
    if (editingDevice) {
      await updateDoc(docRef, {
        name: cleanName,
        brand: cleanBrand,
        storage: cleanStorage,
        color: cleanColor,
        cash_price: round2(price),
        cost_price: finalCost,
        stock_qty: qty,
        photo_url: safePhoto,
        updated_at: nowIso,
        updatedAt: serverTimestamp(),
      });
      await createAuditEntry(
        uid,
        'EDICAO_APARELHO',
        'aparelho',
        id,
        `${cleanBrand} ${cleanName} atualizado (Estoque: ${qty}).`,
      );
    } else {
      await setDoc(docRef, {
        id,
        ownerUid: uid,
        name: cleanName,
        brand: cleanBrand,
        storage: cleanStorage,
        color: cleanColor,
        cash_price: round2(price),
        cost_price: finalCost,
        stock_qty: qty,
        photo_url: safePhoto,
        created_at: nowIso,
        updated_at: nowIso,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await createAuditEntry(
        uid,
        'CADASTRO_APARELHO',
        'aparelho',
        id,
        `${cleanBrand} ${cleanName} (${cleanStorage}) cadastrado.`,
      );
    }
  } catch (err) {
    handleFirestoreError(err, editingDevice ? OperationType.UPDATE : OperationType.CREATE, docPath);
  }

  if (qty <= 1) {
    void dispatchRealtimeEmail({
      uid,
      storeConfig,
      smtpConfig,
      eventType: 'stock_alert',
      title: qty === 0 ? 'Aparelho Sem Estoque' : 'Alerta de Estoque de Aparelho',
      summary: `${cleanBrand} ${cleanName} (${cleanStorage}) está com ${qty} unidade(s) em estoque.`,
      rows: [
        { label: 'Aparelho', value: `${cleanBrand} ${cleanName} (${cleanStorage})` },
        { label: 'Preço à Vista', value: `R$ ${round2(price).toFixed(2)}` },
        { label: 'Estoque Atual', value: `${qty} un.` },
      ],
    });
  }

  return {
    id,
    name: cleanName,
    brand: cleanBrand,
    storage: cleanStorage,
    color: cleanColor,
    cash_price: round2(price),
    cost_price: finalCost,
    stock_qty: qty,
    photo_url: safePhoto,
    created_at: editingDevice?.created_at ?? nowIso,
    updated_at: nowIso,
  };
}

export async function deleteDeviceInStore(params: {
  uid: string;
  device: Device;
  contracts: Contract[];
}): Promise<void> {
  const { uid, device, contracts } = params;
  if (contracts.some((c) => c.device_id === device.id)) {
    throw new Error(
      'Este aparelho possui vendas vinculadas no histórico. Zere o estoque em vez de excluí-lo para preservar os contratos.',
    );
  }
  const path = `stores/${uid}/devices/${device.id}`;
  try {
    await deleteDoc(doc(db, 'stores', uid, 'devices', String(device.id)));
    await createAuditEntry(
      uid,
      'EXCLUSAO_APARELHO',
      'aparelho',
      device.id,
      `Aparelho ${device.brand} ${device.name} excluído.`,
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function saveProductInStore(params: {
  uid: string;
  storeConfig: StoreConfigDoc;
  smtpConfig: SmtpConfigDoc;
  existingProducts: Product[];
  editingProduct?: Product | null;
  input: {
    name: string;
    category: string;
    brand: string;
    sku?: string | null;
    cash_price: number;
    cost_price?: number;
    stock_qty: number;
    min_stock: number;
    description?: string | null;
    photo_url?: string | null;
  };
}): Promise<Product> {
  const { uid, storeConfig, smtpConfig, existingProducts, editingProduct, input } = params;
  const cleanName = input.name.trim().slice(0, 120);
  const cleanCategory = input.category.trim().slice(0, 80);
  const cleanBrand = input.brand.trim().slice(0, 80);
  const cleanSku = input.sku?.trim().slice(0, 64) || null;
  const cleanDesc = input.description?.trim().slice(0, 400) || null;
  const price = Number(input.cash_price);
  const qty = Math.trunc(Number(input.stock_qty));
  const minStock = Math.trunc(Number(input.min_stock ?? 3));

  if (!cleanName || !cleanCategory || !cleanBrand) {
    throw new Error('Preencha nome do produto, categoria e marca.');
  }
  if (!Number.isFinite(price) || price <= 0) {
    throw new Error('Informe um preço de venda válido maior que zero.');
  }
  if (!Number.isInteger(qty) || qty < 0 || qty > 100_000) {
    throw new Error('A quantidade em estoque deve ser entre 0 e 100.000.');
  }
  if (!Number.isInteger(minStock) || minStock < 0 || minStock > 10_000) {
    throw new Error('O estoque mínimo deve ser entre 0 e 10.000.');
  }

  const parsedCost = Number(input.cost_price);
  const finalCost =
    Number.isFinite(parsedCost) && parsedCost >= 0 && input.cost_price !== undefined
      ? round2(parsedCost)
      : round2(price * 0.6);
  const safePhoto = normalizePhotoUrl(input.photo_url);

  const dupName = existingProducts.find(
    (p) =>
      p.id !== editingProduct?.id &&
      p.name.toLowerCase() === cleanName.toLowerCase() &&
      p.brand.toLowerCase() === cleanBrand.toLowerCase(),
  );
  if (dupName) {
    throw new Error('Já existe um produto cadastrado com este nome e marca.');
  }
  if (cleanSku) {
    const dupSku = existingProducts.find(
      (p) => p.id !== editingProduct?.id && (p.sku ?? '').toLowerCase() === cleanSku.toLowerCase(),
    );
    if (dupSku) {
      throw new Error(`O código SKU "${cleanSku}" já está vinculado a outro produto.`);
    }
  }

  const nowIso = new Date().toISOString();
  const id = editingProduct ? editingProduct.id : nextNumericId();
  const path = `stores/${uid}/products/${id}`;
  const docRef = doc(db, 'stores', uid, 'products', String(id));

  try {
    if (editingProduct) {
      await updateDoc(docRef, {
        name: cleanName,
        category: cleanCategory,
        brand: cleanBrand,
        sku: cleanSku,
        cash_price: round2(price),
        cost_price: finalCost,
        stock_qty: qty,
        min_stock: minStock,
        photo_url: safePhoto,
        description: cleanDesc,
        updated_at: nowIso,
        updatedAt: serverTimestamp(),
      });
      await createAuditEntry(
        uid,
        'EDICAO_PRODUTO',
        'produto',
        id,
        `${cleanBrand} ${cleanName} atualizado (Estoque: ${qty}).`,
      );
    } else {
      await setDoc(docRef, {
        id,
        ownerUid: uid,
        name: cleanName,
        category: cleanCategory,
        brand: cleanBrand,
        sku: cleanSku,
        cash_price: round2(price),
        cost_price: finalCost,
        stock_qty: qty,
        min_stock: minStock,
        photo_url: safePhoto,
        description: cleanDesc,
        created_at: nowIso,
        updated_at: nowIso,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await createAuditEntry(
        uid,
        'CADASTRO_PRODUTO',
        'produto',
        id,
        `${cleanBrand} ${cleanName} (${cleanCategory}) cadastrado com ${qty} un.`,
      );
    }
  } catch (err) {
    handleFirestoreError(err, editingProduct ? OperationType.UPDATE : OperationType.CREATE, path);
  }

  if (qty <= minStock) {
    void dispatchRealtimeEmail({
      uid,
      storeConfig,
      smtpConfig,
      eventType: 'stock_alert',
      title: qty === 0 ? 'Produto Sem Estoque' : 'Produto Abaixo do Estoque Mínimo',
      summary: `${cleanBrand} ${cleanName} (${cleanCategory}) está com ${qty} un. (mínimo: ${minStock} un.).`,
      rows: [
        { label: 'Produto', value: `${cleanBrand} ${cleanName}` },
        { label: 'Categoria', value: cleanCategory },
        { label: 'Estoque Atual', value: `${qty} un.` },
      ],
    });
  }

  return {
    id,
    name: cleanName,
    category: cleanCategory,
    brand: cleanBrand,
    sku: cleanSku,
    cash_price: round2(price),
    cost_price: finalCost,
    stock_qty: qty,
    min_stock: minStock,
    photo_url: safePhoto,
    description: cleanDesc,
    created_at: editingProduct?.created_at ?? nowIso,
    updated_at: nowIso,
  };
}

export async function adjustProductStockInStore(params: {
  uid: string;
  storeConfig: StoreConfigDoc;
  smtpConfig: SmtpConfigDoc;
  product: Product;
  delta: number;
}): Promise<Product> {
  const { uid, storeConfig, smtpConfig, product, delta } = params;
  const nextQty = Math.trunc(product.stock_qty + delta);
  if (nextQty < 0 || nextQty > 100_000) {
    throw new Error('O estoque resultante não pode ficar negativo.');
  }
  const nowIso = new Date().toISOString();
  const path = `stores/${uid}/products/${product.id}`;
  try {
    await updateDoc(doc(db, 'stores', uid, 'products', String(product.id)), {
      stock_qty: nextQty,
      updated_at: nowIso,
      updatedAt: serverTimestamp(),
    });
    await createAuditEntry(
      uid,
      'AJUSTE_ESTOQUE_PRODUTO',
      'produto',
      product.id,
      `Estoque de ${product.name} ajustado (${product.stock_qty} → ${nextQty} un.).`,
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }

  if (nextQty <= product.min_stock) {
    void dispatchRealtimeEmail({
      uid,
      storeConfig,
      smtpConfig,
      eventType: 'stock_alert',
      title: nextQty === 0 ? 'Produto Esgotado' : 'Reposição Necessária',
      summary: `${product.name} atingiu ${nextQty} unidade(s) após movimentação de estoque.`,
      rows: [
        { label: 'Produto', value: product.name },
        { label: 'Estoque Atual', value: `${nextQty} un.` },
        { label: 'Estoque Mínimo', value: `${product.min_stock} un.` },
      ],
    });
  }

  return { ...product, stock_qty: nextQty, updated_at: nowIso };
}

export async function deleteProductInStore(params: { uid: string; product: Product }): Promise<void> {
  const { uid, product } = params;
  const path = `stores/${uid}/products/${product.id}`;
  try {
    await deleteDoc(doc(db, 'stores', uid, 'products', String(product.id)));
    await createAuditEntry(
      uid,
      'EXCLUSAO_PRODUTO',
      'produto',
      product.id,
      `Produto ${product.brand} ${product.name} excluído.`,
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function saveClientInStore(params: {
  uid: string;
  storeConfig: StoreConfigDoc;
  smtpConfig: SmtpConfigDoc;
  existingClients: Client[];
  editingClient?: Client | null;
  input: {
    full_name: string;
    cpf: string;
    phone: string;
    email?: string | null;
    address?: string | null;
    notes?: string | null;
  };
}): Promise<Client> {
  const { uid, storeConfig, smtpConfig, existingClients, editingClient, input } = params;
  const cleanName = input.full_name.trim().slice(0, 140);
  const cpfDigits = cleanCpf(input.cpf);
  const phoneDigits = cleanDigits(input.phone);

  if (cleanName.length < 3) {
    throw new Error('Informe o nome completo do cliente (mínimo 3 letras).');
  }
  if (!isValidCpf(cpfDigits)) {
    throw new Error('CPF inválido. Confira os 11 dígitos informados.');
  }
  if (phoneDigits.length < 10 || phoneDigits.length > 11) {
    throw new Error('Informe um telefone/WhatsApp válido com DDD.');
  }
  const formattedPhone = formatPhone(phoneDigits).slice(0, 30);

  const dup = existingClients.find((c) => c.cpf === cpfDigits && c.id !== editingClient?.id);
  if (dup) {
    throw new Error('Já existe outro cliente cadastrado com este mesmo CPF.');
  }

  const cleanEmail = input.email?.trim().slice(0, 200) || null;
  const cleanAddress = input.address?.trim().slice(0, 300) || null;
  const cleanNotes = input.notes?.trim().slice(0, 600) || null;
  const nowIso = new Date().toISOString();
  const id = editingClient ? editingClient.id : nextNumericId();
  const path = `stores/${uid}/clients/${id}`;
  const docRef = doc(db, 'stores', uid, 'clients', String(id));

  try {
    if (editingClient) {
      await updateDoc(docRef, {
        full_name: cleanName,
        cpf: cpfDigits,
        phone: formattedPhone,
        email: cleanEmail,
        address: cleanAddress,
        notes: cleanNotes,
        updated_at: nowIso,
        updatedAt: serverTimestamp(),
      });
      await createAuditEntry(
        uid,
        'EDICAO_CLIENTE',
        'cliente',
        id,
        `Cadastro do cliente ${cleanName} atualizado.`,
      );
    } else {
      await setDoc(docRef, {
        id,
        ownerUid: uid,
        full_name: cleanName,
        cpf: cpfDigits,
        phone: formattedPhone,
        email: cleanEmail,
        address: cleanAddress,
        notes: cleanNotes,
        created_at: nowIso,
        updated_at: nowIso,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await createAuditEntry(
        uid,
        'CADASTRO_CLIENTE',
        'cliente',
        id,
        `Cliente ${cleanName} (CPF ${formatCpf(cpfDigits)}) cadastrado.`,
      );
    }
  } catch (err) {
    handleFirestoreError(err, editingClient ? OperationType.UPDATE : OperationType.CREATE, path);
  }

  if (!editingClient) {
    void dispatchRealtimeEmail({
      uid,
      storeConfig,
      smtpConfig,
      eventType: 'client',
      title: `Novo Cliente · ${cleanName}`,
      summary: 'Novo cliente registrado no sistema de crediário.',
      rows: [
        { label: 'Nome', value: cleanName },
        { label: 'CPF', value: formatCpf(cpfDigits) },
        { label: 'Telefone', value: formattedPhone },
      ],
    });
  }

  return {
    id,
    full_name: cleanName,
    cpf: cpfDigits,
    phone: formattedPhone,
    email: cleanEmail,
    address: cleanAddress,
    notes: cleanNotes,
    created_at: editingClient?.created_at ?? nowIso,
    updated_at: nowIso,
  };
}

export async function deleteClientInStore(params: {
  uid: string;
  client: Client;
  contracts: Contract[];
}): Promise<void> {
  const { uid, client, contracts } = params;
  if (contracts.some((c) => c.client_id === client.id)) {
    throw new Error('Não é possível excluir cliente com compras ou contratos registrados.');
  }
  const path = `stores/${uid}/clients/${client.id}`;
  try {
    await deleteDoc(doc(db, 'stores', uid, 'clients', String(client.id)));
    await createAuditEntry(
      uid,
      'EXCLUSAO_CLIENTE',
      'cliente',
      client.id,
      `Cliente ${client.full_name} excluído.`,
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function createContractSaleInStore(params: {
  uid: string;
  storeConfig: StoreConfigDoc;
  smtpConfig: SmtpConfigDoc;
  client: Client;
  device: Device;
  existingContractsCount: number;
  input: {
    down_payment: number;
    installments_count: number;
    interest_rate: number;
    interest_method: InterestMethod;
    rate_mode: RateMode;
    first_due_date: string;
    payment_method: string;
  };
}): Promise<{ id: number; contract_code: string }> {
  const { uid, storeConfig, smtpConfig, client, device, existingContractsCount, input } = params;
  if (device.stock_qty < 1) {
    throw new Error(`O aparelho "${device.name}" está sem estoque disponível.`);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.first_due_date)) {
    throw new Error('Informe uma data válida para a primeira parcela.');
  }

  const simulation = calculateFinancing({
    devicePrice: device.cash_price,
    costPrice: device.cost_price,
    downPayment: Number(input.down_payment || 0),
    installmentsCount: Math.trunc(Number(input.installments_count)),
    interestRatePercent: Number(input.interest_rate || 0),
    interestMethod: input.interest_method,
    rateMode: input.rate_mode,
    firstDueDate: input.first_due_date,
  });

  const nowIso = new Date().toISOString();
  const year = nowIso.slice(0, 4);
  const contractId = nextNumericId();
  const contractCode = `CRD-${year}-${String(existingContractsCount + 1).padStart(4, '0')}`;
  const snapshotName = `${device.name} (${device.storage} · ${device.color})`.slice(0, 160);
  const cleanMethod = input.payment_method.trim().slice(0, 60) || 'Carnê da Loja';

  const batch = writeBatch(db);
  const deviceRef = doc(db, 'stores', uid, 'devices', String(device.id));
  const contractRef = doc(db, 'stores', uid, 'contracts', String(contractId));

  batch.update(deviceRef, {
    stock_qty: device.stock_qty - 1,
    updated_at: nowIso,
    updatedAt: serverTimestamp(),
  });

  batch.set(contractRef, {
    id: contractId,
    ownerUid: uid,
    contract_code: contractCode,
    client_id: client.id,
    device_id: device.id,
    device_snapshot_name: snapshotName,
    device_price: device.cash_price,
    cost_price: device.cost_price,
    down_payment: round2(Number(input.down_payment || 0)),
    financed_principal: simulation.remainingAfterDownPayment,
    interest_rate: Number(input.interest_rate || 0),
    interest_method: input.interest_method,
    rate_mode: input.rate_mode,
    interest_amount: simulation.interestAmount,
    financed_total: simulation.financedTotal,
    total_client_pays: simulation.totalClientPays,
    estimated_profit: simulation.estimatedProfit,
    installments_count: simulation.installmentsCount,
    installment_value: simulation.installmentValue,
    first_due_date: input.first_due_date,
    payment_method: cleanMethod,
    status: 'ativo',
    created_at: nowIso,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  for (const item of simulation.schedule) {
    const instId = nextNumericId();
    const instRef = doc(db, 'stores', uid, 'installments', String(instId));
    batch.set(instRef, {
      id: instId,
      ownerUid: uid,
      contract_id: contractId,
      installment_number: item.installmentNumber,
      amount: item.amount,
      paid_amount: 0,
      due_date: item.dueDate,
      status: 'pendente',
      paid_at: null,
      payment_method: null,
      notes: null,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  const auditId = nextNumericId();
  batch.set(doc(db, 'stores', uid, 'auditLogs', String(auditId)), {
    id: auditId,
    ownerUid: uid,
    action: 'NOVA_VENDA_CREDIARIO',
    entity_type: 'contrato',
    entity_id: String(contractId),
    details: `Contrato ${contractCode} para ${client.full_name} — ${snapshotName} (${simulation.installmentsCount}x de R$ ${simulation.installmentValue.toFixed(2)}).`.slice(
      0,
      500,
    ),
    actor: 'admin',
    created_at: nowIso,
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `stores/${uid}/contracts/${contractId}`);
  }

  void dispatchRealtimeEmail({
    uid,
    storeConfig,
    smtpConfig,
    eventType: 'sale',
    title: `Nova Venda · ${contractCode}`,
    summary: `Venda no crediário confirmada para ${client.full_name}.`,
    rows: [
      { label: 'Contrato', value: contractCode },
      { label: 'Cliente', value: client.full_name },
      { label: 'Aparelho', value: snapshotName },
      { label: 'Parcelamento', value: `${simulation.installmentsCount}x de R$ ${simulation.installmentValue.toFixed(2)}` },
      { label: 'Total Final', value: `R$ ${simulation.totalClientPays.toFixed(2)}` },
    ],
    clientEmail: client.email,
    clientTitle: `Resumo da Compra · ${contractCode}`,
    clientSummary: `Olá, ${client.full_name}! Sua compra de ${snapshotName} foi registrada em ${simulation.installmentsCount}x de R$ ${simulation.installmentValue.toFixed(2)}.`,
  });

  if (device.stock_qty - 1 <= 1) {
    const remainingStock = device.stock_qty - 1;
    void dispatchRealtimeEmail({
      uid,
      storeConfig,
      smtpConfig,
      eventType: 'stock_alert',
      title: remainingStock === 0 ? 'Estoque Zerado Após Venda' : 'Estoque Baixo Após Venda',
      summary: `${device.brand} ${device.name} (${device.storage}) ficou com ${remainingStock} unidade(s) após o contrato ${contractCode}.`,
      rows: [
        { label: 'Aparelho', value: `${device.brand} ${device.name} (${device.storage})` },
        { label: 'Estoque Restante', value: `${remainingStock} un.` },
      ],
    });
  }

  return { id: contractId, contract_code: contractCode };
}

export async function payInstallmentInStore(params: {
  uid: string;
  storeConfig: StoreConfigDoc;
  smtpConfig: SmtpConfigDoc;
  installment: Installment;
  contractInstallments: Installment[];
  clientEmail?: string | null;
  input: {
    amount_paid: number;
    payment_method: string;
    paid_at: string;
    notes?: string;
  };
}): Promise<{ receipt_code: string; status: 'pendente' | 'paga'; paid_amount: number }> {
  const { uid, storeConfig, smtpConfig, installment, contractInstallments, clientEmail, input } = params;
  if (installment.status === 'paga') {
    throw new Error('Esta parcela já foi quitada e está bloqueada contra lançamentos duplicados.');
  }

  const payValue = round2(Number(input.amount_paid));
  if (!Number.isFinite(payValue) || payValue <= 0) {
    throw new Error('Informe um valor pago maior que zero.');
  }

  const remaining = round2(Math.max(0, installment.amount - installment.paid_amount));
  if (payValue > remaining + 0.01) {
    throw new Error(
      `O valor informado (R$ ${payValue.toFixed(2)}) excede o saldo restante da parcela (R$ ${remaining.toFixed(2)}).`,
    );
  }

  const cleanPaidAt = input.paid_at.trim().slice(0, 40) || getTodayIsoDate();
  const cleanMethod = input.payment_method.trim().slice(0, 60) || 'PIX';
  const cleanNotes = input.notes?.trim().slice(0, 400) || null;
  const newPaidAmount = round2(Math.min(installment.amount, installment.paid_amount + payValue));
  const nextStatus: 'pendente' | 'paga' = newPaidAmount >= installment.amount - 0.005 ? 'paga' : 'pendente';

  const nowIso = new Date().toISOString();
  const payId = nextNumericId();
  const receiptCode = `REC-${cleanDigits(cleanPaidAt).slice(0, 8) || nowIso.slice(0, 10).replaceAll('-', '')}-${String(payId).slice(-5)}`;

  const batch = writeBatch(db);
  batch.update(doc(db, 'stores', uid, 'installments', String(installment.id)), {
    paid_amount: newPaidAmount,
    status: nextStatus,
    paid_at: cleanPaidAt,
    payment_method: cleanMethod,
    notes: cleanNotes,
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'stores', uid, 'payments', String(payId)), {
    id: payId,
    ownerUid: uid,
    installment_id: installment.id,
    contract_id: installment.contract_id,
    amount_paid: payValue,
    payment_method: cleanMethod,
    paid_at: cleanPaidAt,
    receipt_code: receiptCode,
    notes: cleanNotes,
    createdAt: serverTimestamp(),
  });

  const allPaidAfter =
    nextStatus === 'paga' &&
    contractInstallments.every((i) => i.id === installment.id || i.status === 'paga');
  if (allPaidAfter) {
    batch.update(doc(db, 'stores', uid, 'contracts', String(installment.contract_id)), {
      status: 'quitado',
      updatedAt: serverTimestamp(),
    });
  }

  const auditId = nextNumericId();
  batch.set(doc(db, 'stores', uid, 'auditLogs', String(auditId)), {
    id: auditId,
    ownerUid: uid,
    action: 'RECEBIMENTO_PARCELA',
    entity_type: 'parcela',
    entity_id: String(installment.id),
    details: `Recibo ${receiptCode}: parcela #${installment.installment_number} de ${installment.contract_code ?? ''} (${installment.client_name ?? ''}) — R$ ${payValue.toFixed(2)} via ${cleanMethod}.`.slice(
      0,
      500,
    ),
    actor: 'admin',
    created_at: nowIso,
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `stores/${uid}/installments/${installment.id}`);
  }

  void dispatchRealtimeEmail({
    uid,
    storeConfig,
    smtpConfig,
    eventType: 'payment',
    title: `Recebimento · ${receiptCode}`,
    summary: `Pagamento registrado na parcela #${installment.installment_number} do contrato ${installment.contract_code ?? ''} (${installment.client_name ?? ''}).`,
    rows: [
      { label: 'Recibo', value: receiptCode },
      { label: 'Contrato', value: installment.contract_code ?? '' },
      { label: 'Cliente', value: installment.client_name ?? '' },
      { label: 'Parcela', value: `#${installment.installment_number} (${nextStatus === 'paga' ? 'Quitada' : 'Parcial'})` },
      { label: 'Valor Recebido', value: `R$ ${payValue.toFixed(2)}` },
      { label: 'Forma de Pagamento', value: cleanMethod },
    ],
    clientEmail: clientEmail ?? null,
    clientTitle: `Comprovante de Pagamento · ${receiptCode}`,
    clientSummary: `Olá, ${installment.client_name ?? 'Cliente'}! Confirmamos o pagamento de R$ ${payValue.toFixed(2)} referente à parcela #${installment.installment_number}.`,
  });

  return { receipt_code: receiptCode, status: nextStatus, paid_amount: newPaidAmount };
}

export async function updateStoreAccountInStore(params: {
  uid: string;
  storeName: string;
  adminEmail: string;
  emailRealtimeEnabled: boolean;
  emailPrefs: EmailRealtimePreferences;
}): Promise<StoreConfigDoc> {
  const cleanStoreName = params.storeName.trim().slice(0, 120);
  const cleanEmail = normalizeEmail(params.adminEmail);
  if (!cleanStoreName) {
    throw new Error('Informe o nome da loja.');
  }
  if (!isValidEmail(cleanEmail)) {
    throw new Error('Informe um endereço de e-mail válido para a loja.');
  }

  const normalizedPrefs = parseEmailPrefs(JSON.stringify(params.emailPrefs));
  const path = `stores/${params.uid}`;
  try {
    await updateDoc(doc(db, 'stores', params.uid), {
      storeName: cleanStoreName,
      adminEmail: cleanEmail,
      emailRealtimeEnabled: Boolean(params.emailRealtimeEnabled),
      emailPrefs: normalizedPrefs,
      updatedAt: serverTimestamp(),
    });
    await createAuditEntry(
      params.uid,
      'ATUALIZACAO_CONTA_EMAIL',
      'seguranca',
      1,
      `Conta da loja e notificações por e-mail atualizadas (${cleanEmail}).`,
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }

  const snap = await getDoc(doc(db, 'stores', params.uid));
  return normalizeStoreConfig(params.uid, (snap.data() ?? {}) as Record<string, unknown>, cleanEmail);
}

export async function saveCollectionTemplatesInStore(params: {
  uid: string;
  storeName: string;
  payload: unknown;
}): Promise<CollectionTemplatesSettings> {
  const validated = validateCollectionTemplatesPayload(params.payload, params.storeName);
  const path = `stores/${params.uid}`;
  try {
    await updateDoc(doc(db, 'stores', params.uid), {
      collectionTemplates: validated,
      updatedAt: serverTimestamp(),
    });
    await createAuditEntry(
      params.uid,
      'ATUALIZACAO_TEMPLATES_COBRANCA',
      'seguranca',
      1,
      `Templates de cobrança WhatsApp (${validated.whatsappEnabled ? 'ativo' : 'inativo'}) e SMS (${validated.smsEnabled ? 'ativo' : 'inativo'}) atualizados.`,
    );
    return validated;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function resetCollectionTemplatesInStore(params: {
  uid: string;
  storeName: string;
}): Promise<CollectionTemplatesSettings> {
  const defaults = createDefaultCollectionTemplates(params.storeName);
  const path = `stores/${params.uid}`;
  try {
    await updateDoc(doc(db, 'stores', params.uid), {
      collectionTemplates: defaults,
      updatedAt: serverTimestamp(),
    });
    await createAuditEntry(
      params.uid,
      'RESTAURACAO_TEMPLATES_COBRANCA',
      'seguranca',
      1,
      'Templates de cobrança WhatsApp e SMS restaurados para os textos padrão.',
    );
    return defaults;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function saveSmtpConfigInStore(params: {
  uid: string;
  current: SmtpConfigDoc;
  input: {
    host: string;
    port: number;
    secure: boolean;
    user: string;
    password?: string;
    clearPassword?: boolean;
    from: string;
  };
}): Promise<SmtpConfigDoc> {
  const cleanHost = params.input.host.trim().slice(0, 200);
  const parsedPort = Math.trunc(Number(params.input.port || 465));
  if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
    throw new Error('Informe uma porta SMTP válida (entre 1 e 65535).');
  }
  const cleanUser = params.input.user.trim().slice(0, 200);
  const cleanFrom = params.input.from.trim().slice(0, 200);
  const secure = Boolean(params.input.secure);

  if ((cleanHost || cleanUser) && (!cleanHost || !cleanUser)) {
    throw new Error('Informe o host SMTP e o usuário de autenticação.');
  }

  let encryptedPassword = params.current.encryptedPassword || '';
  if (params.input.clearPassword) {
    encryptedPassword = '';
  } else if (typeof params.input.password === 'string' && params.input.password.trim().length > 0) {
    const sealed = await apiRequest<{ encryptedPassword: string }>('/api/security/smtp/seal', {
      method: 'POST',
      body: JSON.stringify({ password: params.input.password.trim() }),
    });
    encryptedPassword = sealed.encryptedPassword;
  }

  const configured = Boolean(cleanHost && cleanUser && encryptedPassword);
  const nextDoc: SmtpConfigDoc = {
    ownerUid: params.uid,
    host: cleanHost,
    port: parsedPort,
    secure,
    user: cleanUser,
    from: cleanFrom,
    encryptedPassword,
    configured,
  };

  const smtpRef = doc(db, 'stores', params.uid, 'private', 'smtp');
  const path = `stores/${params.uid}/private/smtp`;
  try {
    const existing = await getDoc(smtpRef);
    if (existing.exists()) {
      await updateDoc(smtpRef, {
        host: cleanHost,
        port: parsedPort,
        secure,
        user: cleanUser,
        from: cleanFrom,
        encryptedPassword,
        configured,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(smtpRef, {
        ...nextDoc,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await createAuditEntry(
      params.uid,
      'ATUALIZACAO_SMTP',
      'seguranca',
      1,
      cleanHost
        ? `Credenciais SMTP salvas na nuvem (${cleanHost}:${parsedPort}).`
        : 'Credenciais SMTP limpas no painel.',
    );

    return nextDoc;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function recordWhatsappLogDoc(
  uid: string,
  item: Omit<WhatsappDispatchLogItem, 'id'> & { id?: number },
): Promise<WhatsappDispatchLogItem> {
  const id = item.id && item.id > 0 ? item.id : nextNumericId();
  const path = `stores/${uid}/whatsappLogs/${id}`;
  const createdAtIso = item.created_at || new Date().toISOString();
  const payload: WhatsappDispatchLogItem = {
    id,
    installment_id: Math.max(0, Math.trunc(Number(item.installment_id) || 0)),
    contract_code: String(item.contract_code || 'CRD').slice(0, 40),
    client_name: String(item.client_name || 'Cliente').slice(0, 140),
    phone: String(item.phone || '—').slice(0, 30),
    days_overdue: Math.max(0, Math.min(10000, Math.trunc(Number(item.days_overdue) || 0))),
    channel_mode: item.channel_mode,
    status: item.status,
    message_preview: String(item.message_preview || '').slice(0, 500),
    error_message: item.error_message ? String(item.error_message).slice(0, 300) : null,
    created_at: createdAtIso,
  };
  try {
    await setDoc(doc(db, 'stores', uid, 'whatsappLogs', String(id)), {
      ...payload,
      ownerUid: uid,
      createdAt: serverTimestamp(),
    });
    return payload;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function saveWhatsappAutomationInStore(params: {
  uid: string;
  current: WhatsappAutomationConfigDoc;
  input: {
    enabled: boolean;
    dispatchMode: 'webhook' | 'assisted_wa';
    sendTime: string;
    minDaysOverdue: number;
    maxDaysOverdue: number;
    cooldownDays: number;
    maxDailyDispatches: number;
    skipWeekends: boolean;
    webhookUrl: string;
    webhookToken?: string;
    clearToken?: boolean;
  };
}): Promise<WhatsappAutomationConfigDoc> {
  const validated = validateWhatsappAutomationPayload(params.input);

  let encryptedWebhookToken = params.current.encryptedWebhookToken || '';
  if (params.input.clearToken) {
    encryptedWebhookToken = '';
  } else if (typeof params.input.webhookToken === 'string' && params.input.webhookToken.trim().length > 0) {
    const sealed = await apiRequest<{ encryptedToken: string }>('/api/security/whatsapp/seal', {
      method: 'POST',
      body: JSON.stringify({ token: params.input.webhookToken.trim() }),
    });
    encryptedWebhookToken = sealed.encryptedToken;
  }

  const configured =
    validated.dispatchMode === 'webhook' ? Boolean(validated.webhookUrl) : true;
  const lastAutoRunDate = params.current.lastAutoRunDate || '';

  const nextDoc: WhatsappAutomationConfigDoc = {
    ownerUid: params.uid,
    enabled: validated.enabled,
    dispatchMode: validated.dispatchMode,
    sendTime: validated.sendTime,
    minDaysOverdue: validated.minDaysOverdue,
    maxDaysOverdue: validated.maxDaysOverdue,
    cooldownDays: validated.cooldownDays,
    maxDailyDispatches: validated.maxDailyDispatches,
    skipWeekends: validated.skipWeekends,
    webhookUrl: validated.webhookUrl,
    hasWebhookToken: Boolean(encryptedWebhookToken),
    encryptedWebhookToken,
    configured,
    lastAutoRunDate,
  };

  const waRef = doc(db, 'stores', params.uid, 'private', 'whatsappAutomation');
  const path = `stores/${params.uid}/private/whatsappAutomation`;

  try {
    const existing = await getDoc(waRef);
    if (existing.exists()) {
      await updateDoc(waRef, {
        enabled: nextDoc.enabled,
        dispatchMode: nextDoc.dispatchMode,
        sendTime: nextDoc.sendTime,
        minDaysOverdue: nextDoc.minDaysOverdue,
        maxDaysOverdue: nextDoc.maxDaysOverdue,
        cooldownDays: nextDoc.cooldownDays,
        maxDailyDispatches: nextDoc.maxDailyDispatches,
        skipWeekends: nextDoc.skipWeekends,
        webhookUrl: nextDoc.webhookUrl,
        encryptedWebhookToken: nextDoc.encryptedWebhookToken,
        configured: nextDoc.configured,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(waRef, {
        ownerUid: nextDoc.ownerUid,
        enabled: nextDoc.enabled,
        dispatchMode: nextDoc.dispatchMode,
        sendTime: nextDoc.sendTime,
        minDaysOverdue: nextDoc.minDaysOverdue,
        maxDaysOverdue: nextDoc.maxDaysOverdue,
        cooldownDays: nextDoc.cooldownDays,
        maxDailyDispatches: nextDoc.maxDailyDispatches,
        skipWeekends: nextDoc.skipWeekends,
        webhookUrl: nextDoc.webhookUrl,
        encryptedWebhookToken: nextDoc.encryptedWebhookToken,
        configured: nextDoc.configured,
        lastAutoRunDate: nextDoc.lastAutoRunDate,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await createAuditEntry(
      params.uid,
      'ATUALIZACAO_COBRANCA_WHATSAPP_AUTO',
      'seguranca',
      1,
      `Disparo automático WhatsApp para vencidas ${nextDoc.enabled ? 'ativado' : 'pausado'} (modo: ${
        nextDoc.dispatchMode === 'webhook' ? 'Webhook HTTPS' : 'Fila Assistida'
      }, atraso ${nextDoc.minDaysOverdue}-${nextDoc.maxDaysOverdue}d, carência ${nextDoc.cooldownDays}d).`,
    );

    return nextDoc;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function runOverdueWhatsappBatchInStore(params: {
  uid: string;
  snapshot: StoreSnapshot;
  isAutomaticRun?: boolean;
}): Promise<{
  sentCount: number;
  failedCount: number;
  candidatesCount: number;
}> {
  const { uid, snapshot, isAutomaticRun = false } = params;
  const wa = snapshot.whatsappAutomation;
  if (wa.dispatchMode !== 'webhook' || !wa.webhookUrl) {
    throw new Error('Configure uma URL HTTPS de Webhook/API WhatsApp antes de executar disparos em lote.');
  }

  const todayIso = getTodayIsoDate();
  const selection = selectOverdueInstallmentsForReminder({
    installments: snapshot.installments,
    templates: snapshot.storeConfig.collectionTemplates,
    settings: wa,
    recentLogs: snapshot.whatsappLogs,
    storeName: snapshot.storeConfig.storeName,
    todayIso,
  });

  if (selection.eligibleToSend.length === 0) {
    if (isAutomaticRun) {
      const waRef = doc(db, 'stores', uid, 'private', 'whatsappAutomation');
      const existing = await getDoc(waRef);
      if (existing.exists()) {
        await updateDoc(waRef, {
          lastAutoRunDate: todayIso,
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      }
    }
    return { sentCount: 0, failedCount: 0, candidatesCount: 0 };
  }

  const res = await apiRequest<{
    sentCount: number;
    failedCount: number;
    logs: Array<Omit<WhatsappDispatchLogItem, 'id'>>;
  }>('/api/whatsapp/dispatch-overdue', {
    method: 'POST',
    body: JSON.stringify({
      storeName: snapshot.storeConfig.storeName,
      countryCode: snapshot.storeConfig.collectionTemplates.countryCode,
      credentials: {
        webhookUrl: wa.webhookUrl,
        encryptedToken: wa.encryptedWebhookToken || undefined,
      },
      items: selection.eligibleToSend.map((c) => ({
        installmentId: c.installmentId,
        contractCode: c.contractCode,
        clientName: c.clientName,
        phone: c.normalizedPhone,
        daysOverdue: c.daysOverdue,
        amountRemaining: c.amountRemaining,
        dueDate: c.dueDate,
        message: c.message,
      })),
    }),
  });

  for (const logItem of res.logs) {
    await recordWhatsappLogDoc(uid, logItem).catch(() => {});
  }

  if (isAutomaticRun) {
    const waRef = doc(db, 'stores', uid, 'private', 'whatsappAutomation');
    const existing = await getDoc(waRef);
    if (existing.exists()) {
      await updateDoc(waRef, {
        lastAutoRunDate: todayIso,
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    }
  }

  await createAuditEntry(
    uid,
    isAutomaticRun ? 'DISPARO_AUTO_WHATSAPP_VENCIDAS' : 'DISPARO_LOTE_WHATSAPP_VENCIDAS',
    'cobranca',
    null,
    `Lote WhatsApp (${isAutomaticRun ? 'automático' : 'manual'}): ${res.sentCount} enviado(s), ${res.failedCount} erro(s).`,
  ).catch(() => {});

  return {
    sentCount: res.sentCount,
    failedCount: res.failedCount,
    candidatesCount: selection.eligibleToSend.length,
  };
}

export async function logAssistedWhatsappDispatch(params: {
  uid: string;
  candidate: WhatsappOverdueCandidate;
}): Promise<WhatsappDispatchLogItem> {
  const { uid, candidate } = params;
  const log = await recordWhatsappLogDoc(uid, {
    installment_id: candidate.installmentId,
    contract_code: candidate.contractCode || 'CRD',
    client_name: candidate.clientName,
    phone: candidate.normalizedPhone,
    days_overdue: candidate.daysOverdue,
    channel_mode: 'assisted_wa',
    status: 'aberto_wa',
    message_preview: candidate.message.slice(0, 400),
    error_message: null,
    created_at: new Date().toISOString(),
  });

  await createAuditEntry(
    uid,
    'ENVIO_ASSISTIDO_WHATSAPP',
    'parcela',
    candidate.installmentId,
    `Lembrete WhatsApp iniciado para ${candidate.clientName} (${candidate.contractCode} · ${candidate.daysOverdue}d em atraso).`,
  ).catch(() => {});

  return log;
}

export async function logSampleWhatsappTest(params: {
  uid: string;
  phone: string;
  daysOverdue: number;
  message: string;
}): Promise<WhatsappDispatchLogItem> {
  const { uid, phone, daysOverdue, message } = params;
  const log = await recordWhatsappLogDoc(uid, {
    installment_id: 0,
    contract_code: 'CRD-TESTE-01',
    client_name: 'Teste no Meu Número',
    phone: phone.slice(0, 30),
    days_overdue: Math.max(0, Math.trunc(daysOverdue)),
    channel_mode: 'test',
    status: 'aberto_wa',
    message_preview: message.slice(0, 400),
    error_message: null,
    created_at: new Date().toISOString(),
  });

  await createAuditEntry(
    uid,
    'TESTE_EXEMPLO_WHATSAPP',
    'seguranca',
    0,
    `Exemplo de cobrança em atraso aberto no WhatsApp Web para ${phone}.`,
  ).catch(() => {});

  return log;
}

export async function exportStoreBackupJson(params: {
  uid: string;
  snapshot: StoreSnapshot;
}): Promise<string> {
  const { uid, snapshot } = params;
  const { encryptedWebhookToken: _omitToken, ...safeWhatsappAutomation } =
    snapshot.whatsappAutomation;
  const exportPayload = {
    exportedAt: new Date().toISOString(),
    store: {
      storeName: snapshot.storeConfig.storeName,
      adminEmail: snapshot.storeConfig.adminEmail,
      emailRealtimeEnabled: snapshot.storeConfig.emailRealtimeEnabled,
      emailPrefs: snapshot.storeConfig.emailPrefs,
      collectionTemplates: snapshot.storeConfig.collectionTemplates,
      whatsappAutomation: safeWhatsappAutomation,
    },
    devices: snapshot.devices,
    products: snapshot.products,
    clients: snapshot.rawClients,
    contracts: snapshot.contracts,
    installments: snapshot.installments,
    payments: snapshot.payments,
    whatsappLogs: snapshot.whatsappLogs,
  };

  const json = JSON.stringify(exportPayload, null, 2);
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const filename = `credicell-backup-${getTodayIsoDate()}.json`;
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);

  await createAuditEntry(uid, 'BACKUP_CLOUD_EXPORT', 'sistema', filename, `Cópia completa exportada: ${filename}.`);
  return filename;
}
