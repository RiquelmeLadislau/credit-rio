export type InterestMethod = 'simple' | 'compound';
export type RateMode = 'monthly' | 'total';
export type InstallmentStatus = 'pendente' | 'paga' | 'vencida';

export const PAYMENT_METHODS = [
  'PIX',
  'Dinheiro',
  'Cartão de Débito',
  'Cartão de Crédito',
  'Boleto Bancário',
  'Carnê da Loja',
] as const;

export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export interface Device {
  id: number;
  name: string;
  brand: string;
  storage: string;
  color: string;
  cash_price: number;
  cost_price: number;
  stock_qty: number;
  photo_url: string | null;
  created_at: string;
  updated_at: string;
}

export const PRODUCT_CATEGORIES = [
  'Capinhas e Proteção',
  'Películas',
  'Carregadores e Cabos',
  'Fones e Áudio',
  'Smartwatches',
  'Baterias e Power Banks',
  'Acessórios Gerais',
] as const;

export type ProductCategory = (typeof PRODUCT_CATEGORIES)[number];
export type ProductStockStatus = 'normal' | 'baixo' | 'esgotado';

export interface Product {
  id: number;
  name: string;
  category: string;
  brand: string;
  sku: string | null;
  cash_price: number;
  cost_price: number;
  stock_qty: number;
  min_stock: number;
  photo_url: string | null;
  description: string | null;
  created_at: string;
  updated_at: string;
}

export interface Client {
  id: number;
  full_name: string;
  cpf: string;
  phone: string;
  email: string | null;
  address: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface ClientSummaryRow extends Client {
  total_contracts: number;
  total_purchased: number;
  total_paid: number;
  balance_due: number;
  paid_installments: number;
  pending_installments: number;
  overdue_installments: number;
}

export interface Contract {
  id: number;
  contract_code: string;
  client_id: number;
  client_name?: string;
  client_cpf?: string;
  device_id: number;
  device_snapshot_name: string;
  device_price: number;
  cost_price: number;
  down_payment: number;
  financed_principal: number;
  interest_rate: number;
  interest_method: InterestMethod;
  rate_mode: RateMode;
  interest_amount: number;
  financed_total: number;
  total_client_pays: number;
  estimated_profit: number;
  installments_count: number;
  installment_value: number;
  first_due_date: string;
  payment_method: string;
  status: string;
  created_at: string;
}

export interface Installment {
  id: number;
  contract_id: number;
  contract_code?: string;
  client_id?: number;
  client_name?: string;
  client_cpf?: string;
  client_phone?: string;
  device_snapshot_name?: string;
  installment_number: number;
  installments_count?: number;
  amount: number;
  paid_amount: number;
  due_date: string;
  status: InstallmentStatus;
  effective_status?: InstallmentStatus;
  paid_at: string | null;
  payment_method: string | null;
  notes: string | null;
}

export interface PaymentHistoryItem {
  id: number;
  installment_id: number;
  contract_id: number;
  contract_code?: string;
  installment_number?: number;
  client_name?: string;
  client_cpf?: string;
  device_snapshot_name?: string;
  amount_paid: number;
  payment_method: string;
  paid_at: string;
  receipt_code: string;
  notes: string | null;
}

export interface AuditLog {
  id: number;
  action: string;
  entity_type: string;
  entity_id: string | null;
  details: string;
  actor: string;
  created_at: string;
}

export interface ClientProfileDetail {
  client: Client;
  contracts: Contract[];
  installments: Installment[];
  payments: PaymentHistoryItem[];
  summary: {
    total_purchased: number;
    total_paid: number;
    balance_due: number;
    paid_installments: number;
    pending_installments: number;
    overdue_installments: number;
    devices_count: number;
  };
}

export interface DailyChartPoint {
  date: string; // YYYY-MM-DD
  label: string; // DD/MM
  full_label: string; // DD/MM/YYYY
  sales_total: number;
  sales_count: number;
  received_total: number;
  estimated_profit: number;
}

export interface MonthlyChartPoint {
  month: string; // YYYY-MM
  label: string; // e.g. Nov/26
  sales_total: number;
  sales_count: number;
  received_total: number;
  estimated_profit: number;
}

export interface DashboardData {
  metrics: {
    total_clients: number;
    total_devices_sold: number;
    total_credit_sold: number;
    total_received: number;
    total_receivable: number;
    overdue_installments_count: number;
    overdue_amount: number;
    month_sales_count: number;
    month_sales_total: number;
  };
  daily_series: DailyChartPoint[];
  monthly_series: MonthlyChartPoint[];
  upcoming_overdue: Installment[];
  recent_contracts: Contract[];
}

export type EmailEventType =
  | 'sale'
  | 'payment'
  | 'client'
  | 'stock_alert'
  | 'security'
  | 'backup'
  | 'test'
  | 'password_reset';

export interface EmailRealtimePreferences {
  sales: boolean;
  payments: boolean;
  clients: boolean;
  stockAlerts: boolean;
  securityAndBackups: boolean;
  clientReceipts: boolean;
}

export interface EmailLogItem {
  id: number;
  recipient: string;
  subject: string;
  event_type: EmailEventType | string;
  status: 'enviado' | 'pendente_smtp' | 'erro' | string;
  preview_text: string;
  error_message: string | null;
  created_at: string;
}

export interface EmailAccountSettingsResponse {
  storeName: string;
  adminEmail: string;
  envManaged: boolean;
  hasRecoveryKey: boolean;
  emailRealtimeEnabled: boolean;
  prefs: EmailRealtimePreferences;
  smtp: {
    host: string;
    port: number;
    secure: boolean;
    user: string;
    from: string;
    hasPassword: boolean;
    envManaged: boolean;
    configured: boolean;
  };
  recentEmails: EmailLogItem[];
}

export type CollectionChannel = 'whatsapp' | 'sms';
export type CollectionScenarioKey = 'upcoming' | 'dueToday' | 'overdue' | 'renegotiation';

export interface CollectionChannelTemplates {
  upcoming: string;
  dueToday: string;
  overdue: string;
  renegotiation: string;
}

export interface CollectionTemplatesSettings {
  whatsappEnabled: boolean;
  smsEnabled: boolean;
  countryCode: string;
  daysBeforeDue: number;
  pixKey: string;
  signature: string;
  includeDeviceDetails: boolean;
  whatsapp: CollectionChannelTemplates;
  sms: CollectionChannelTemplates;
}

export type WhatsappDispatchMode = 'webhook' | 'assisted_wa';

export interface WhatsappAutomationSettings {
  enabled: boolean;
  dispatchMode: WhatsappDispatchMode;
  sendTime: string;
  minDaysOverdue: number;
  maxDaysOverdue: number;
  cooldownDays: number;
  maxDailyDispatches: number;
  skipWeekends: boolean;
  webhookUrl: string;
  hasWebhookToken: boolean;
  configured: boolean;
  lastAutoRunDate: string;
}

export interface WhatsappDispatchLogItem {
  id: number;
  installment_id: number;
  contract_code: string;
  client_name: string;
  phone: string;
  days_overdue: number;
  channel_mode: WhatsappDispatchMode | 'test';
  status: 'enviado' | 'aberto_wa' | 'erro';
  message_preview: string;
  error_message: string | null;
  created_at: string;
}

export interface WhatsappOverdueCandidate {
  installmentId: number;
  contractCode: string;
  clientName: string;
  rawPhone: string;
  normalizedPhone: string;
  dueDate: string;
  daysOverdue: number;
  amountRemaining: number;
  message: string;
  whatsappUrl: string;
  inCooldown: boolean;
  lastSentAt: string | null;
}
