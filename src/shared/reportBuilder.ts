import { parseValidClientIds, summarizeSelectedClients } from './clientSelection.js';
import { round2 } from './finance.js';
import type { Client, Contract, Installment } from './types.js';
import { formatBRL, formatCpf, formatDateBR, getEffectiveInstallmentStatus, getTodayIsoDate } from './validators.js';

export type ReportType = 'clientes' | 'vendas' | 'vencidas' | 'receber' | 'lucro' | 'cliente';

export interface ReportDataPayload {
  title: string;
  subtitle: string;
  columns: string[];
  rows: Array<Array<string | number>>;
  summary: Array<{ label: string; value: string }>;
}

export interface ReceiptPdfPayload {
  receipt_code: string;
  amount_paid: number;
  payment_method: string;
  paid_at: string;
  notes: string | null;
  installment_number: number;
  installment_amount: number;
  total_installment_paid: number;
  due_date: string;
  contract_code: string;
  installments_count: number;
  device_snapshot_name: string;
  client_name: string;
  client_cpf: string;
  client_phone: string;
}

export function buildReportDataFromCollections(params: {
  type: ReportType;
  clients: Client[];
  contracts: Contract[];
  installments: Installment[];
  clientId?: number;
  todayIso?: string;
}): ReportDataPayload {
  const { type, clients, contracts, installments, clientId } = params;
  const today = params.todayIso ?? getTodayIsoDate();

  const clientMap = new Map<number, Client>();
  clients.forEach((c) => clientMap.set(c.id, c));

  const contractMap = new Map<number, Contract>();
  contracts.forEach((ct) => contractMap.set(ct.id, ct));

  if (type === 'clientes') {
    const sorted = [...clients].sort((a, b) => a.full_name.localeCompare(b.full_name, 'pt-BR'));
    const enriched = sorted.map((c) => {
      const cContracts = contracts.filter((ct) => ct.client_id === c.id);
      const totalPurchased = round2(cContracts.reduce((sum, ct) => sum + ct.total_client_pays, 0));
      return {
        ...c,
        total_contracts: cContracts.length,
        total_purchased: totalPurchased,
      };
    });
    const totalPurchased = round2(enriched.reduce((sum, c) => sum + c.total_purchased, 0));

    return {
      title: 'Relatório de Clientes Cadastrados',
      subtitle: `Gerado em ${formatDateBR(today)} · Total de ${enriched.length} clientes`,
      columns: ['Nome Completo', 'CPF', 'Telefone', 'Data de Cadastro', 'Contratos', 'Total Comprado'],
      rows: enriched.map((c) => [
        c.full_name,
        formatCpf(c.cpf),
        c.phone,
        formatDateBR(c.created_at),
        c.total_contracts,
        formatBRL(c.total_purchased),
      ]),
      summary: [
        { label: 'Total de Clientes', value: String(enriched.length) },
        { label: 'Volume em Contratos', value: formatBRL(totalPurchased) },
      ],
    };
  }

  if (type === 'vendas') {
    const sorted = [...contracts].sort((a, b) => b.created_at.localeCompare(a.created_at));
    const totalVolume = round2(sorted.reduce((acc, ct) => acc + ct.total_client_pays, 0));
    const totalDown = round2(sorted.reduce((acc, ct) => acc + ct.down_payment, 0));

    return {
      title: 'Relatório de Vendas Realizadas (Crediário)',
      subtitle: `Desempenho detalhado de vendas · ${sorted.length} contratos registrados`,
      columns: [
        'Contrato',
        'Data',
        'Cliente',
        'Aparelho',
        'Entrada',
        'Parcelas',
        'Taxa / Método',
        'Total Final',
      ],
      rows: sorted.map((ct) => {
        const cli = clientMap.get(ct.client_id);
        return [
          ct.contract_code,
          formatDateBR(ct.created_at),
          ct.client_name ?? cli?.full_name ?? 'Cliente',
          ct.device_snapshot_name,
          formatBRL(ct.down_payment),
          `${ct.installments_count}x`,
          `${ct.interest_rate}% (${ct.interest_method === 'simple' ? 'Simples' : 'Compostos'})`,
          formatBRL(ct.total_client_pays),
        ];
      }),
      summary: [
        { label: 'Total de Vendas', value: String(sorted.length) },
        { label: 'Entradas Recebidas', value: formatBRL(totalDown) },
        { label: 'Total Vendido em Crediário', value: formatBRL(totalVolume) },
      ],
    };
  }

  if (type === 'vencidas') {
    const sorted = [...installments].sort((a, b) => a.due_date.localeCompare(b.due_date));
    const overdue = sorted.filter(
      (r) => getEffectiveInstallmentStatus(r.status, r.due_date, r.paid_amount, r.amount, today) === 'vencida',
    );
    const totalOverdue = round2(overdue.reduce((acc, r) => acc + Math.max(0, r.amount - r.paid_amount), 0));

    return {
      title: 'Crediaristas com Parcelas Vencidas',
      subtitle: `Referência ${formatDateBR(today)} · ${overdue.length} parcelas em atraso`,
      columns: ['Cliente', 'CPF', 'Telefone', 'Contrato', 'Parcela', 'Vencimento', 'Saldo em Atraso'],
      rows: overdue.map((r) => {
        const ct = contractMap.get(r.contract_id);
        const cli = ct ? clientMap.get(ct.client_id) : undefined;
        return [
          r.client_name ?? cli?.full_name ?? 'Cliente',
          formatCpf(r.client_cpf ?? cli?.cpf ?? ''),
          r.client_phone ?? cli?.phone ?? '',
          r.contract_code ?? ct?.contract_code ?? '',
          `#${r.installment_number}`,
          formatDateBR(r.due_date),
          formatBRL(Math.max(0, r.amount - r.paid_amount)),
        ];
      }),
      summary: [
        { label: 'Parcelas Vencidas', value: String(overdue.length) },
        { label: 'Montante Vencido', value: formatBRL(totalOverdue) },
      ],
    };
  }

  if (type === 'receber') {
    const sorted = [...installments].sort((a, b) => a.due_date.localeCompare(b.due_date));
    const open = sorted.filter(
      (r) => getEffectiveInstallmentStatus(r.status, r.due_date, r.paid_amount, r.amount, today) !== 'paga',
    );
    const totalOpen = round2(open.reduce((acc, r) => acc + Math.max(0, r.amount - r.paid_amount), 0));

    return {
      title: 'Relatório de Parcelas a Receber',
      subtitle: `Parcelas pendentes e vencidas · ${open.length} lançamentos em aberto`,
      columns: ['Vencimento', 'Situação', 'Cliente', 'Telefone', 'Contrato', 'Parcela', 'Valor Restante'],
      rows: open.map((r) => {
        const ct = contractMap.get(r.contract_id);
        const cli = ct ? clientMap.get(ct.client_id) : undefined;
        const eff = getEffectiveInstallmentStatus(r.status, r.due_date, r.paid_amount, r.amount, today);
        return [
          formatDateBR(r.due_date),
          eff === 'vencida' ? 'Vencida' : 'Pendente',
          r.client_name ?? cli?.full_name ?? 'Cliente',
          r.client_phone ?? cli?.phone ?? '',
          r.contract_code ?? ct?.contract_code ?? '',
          `#${r.installment_number}`,
          formatBRL(Math.max(0, r.amount - r.paid_amount)),
        ];
      }),
      summary: [
        { label: 'Parcelas em Aberto', value: String(open.length) },
        { label: 'Total a Receber', value: formatBRL(totalOpen) },
      ],
    };
  }

  if (type === 'lucro') {
    const sorted = [...contracts].sort((a, b) => b.created_at.localeCompare(a.created_at));
    const sumCost = round2(sorted.reduce((acc, ct) => acc + ct.cost_price, 0));
    const sumInterest = round2(sorted.reduce((acc, ct) => acc + ct.interest_amount, 0));
    const sumProfit = round2(sorted.reduce((acc, ct) => acc + ct.estimated_profit, 0));

    return {
      title: 'Relatório de Lucro Estimado',
      subtitle: `Análise de margem comercial + receita financeira de juros (${sorted.length} vendas)`,
      columns: [
        'Contrato',
        'Data',
        'Aparelho',
        'Custo Base',
        'Preço à Vista',
        'Juros Aplicados',
        'Total Cliente',
        'Lucro Estimado',
      ],
      rows: sorted.map((ct) => [
        ct.contract_code,
        formatDateBR(ct.created_at),
        ct.device_snapshot_name,
        formatBRL(ct.cost_price),
        formatBRL(ct.device_price),
        formatBRL(ct.interest_amount),
        formatBRL(ct.total_client_pays),
        formatBRL(ct.estimated_profit),
      ]),
      summary: [
        { label: 'Custo Total dos Aparelhos', value: formatBRL(sumCost) },
        { label: 'Receita de Juros', value: formatBRL(sumInterest) },
        { label: 'Lucro Bruto Estimado', value: formatBRL(sumProfit) },
      ],
    };
  }

  // type === 'cliente'
  const sortedClients = [...clients].sort((a, b) => a.id - b.id);
  const targetClientId = clientId ?? sortedClients[0]?.id;
  if (!targetClientId) {
    return {
      title: 'Histórico Financeiro por Cliente',
      subtitle: 'Nenhum cliente cadastrado',
      columns: ['Contrato', 'Aparelho', 'Parcela', 'Vencimento', 'Valor', 'Pago', 'Situação'],
      rows: [],
      summary: [{ label: 'Saldo Devedor', value: formatBRL(0) }],
    };
  }

  const client = clientMap.get(targetClientId);
  if (!client) {
    throw new Error('Cliente não encontrado para emissão do relatório.');
  }

  const clientContracts = contracts.filter((c) => c.client_id === targetClientId);
  const contractIds = new Set(clientContracts.map((c) => c.id));
  const insts = installments
    .filter((i) => contractIds.has(i.contract_id))
    .sort((a, b) => a.due_date.localeCompare(b.due_date));

  const totalPurchased = round2(clientContracts.reduce((acc, c) => acc + c.total_client_pays, 0));
  const totalPaid = round2(
    clientContracts.reduce((acc, c) => acc + c.down_payment, 0) +
      insts.reduce((acc, i) => acc + i.paid_amount, 0),
  );
  const balanceDue = round2(Math.max(0, totalPurchased - totalPaid));

  return {
    title: `Histórico Financeiro — ${client.full_name}`,
    subtitle: `CPF ${formatCpf(client.cpf)} · Tel. ${client.phone}`,
    columns: ['Contrato', 'Aparelho', 'Parcela', 'Vencimento', 'Valor', 'Pago', 'Situação'],
    rows: insts.map((i) => {
      const ct = contractMap.get(i.contract_id);
      const eff = getEffectiveInstallmentStatus(i.status, i.due_date, i.paid_amount, i.amount, today);
      return [
        i.contract_code ?? ct?.contract_code ?? '',
        i.device_snapshot_name ?? ct?.device_snapshot_name ?? '',
        `#${i.installment_number}`,
        formatDateBR(i.due_date),
        formatBRL(i.amount),
        formatBRL(i.paid_amount),
        eff === 'paga' ? 'Paga' : eff === 'vencida' ? 'Vencida' : 'Pendente',
      ];
    }),
    summary: [
      { label: 'Total em Compras', value: formatBRL(totalPurchased) },
      { label: 'Total Já Pago (c/ entradas)', value: formatBRL(totalPaid) },
      { label: 'Saldo Devedor Atual', value: formatBRL(balanceDue) },
    ],
  };
}

export function buildSelectedClientsReportDataFromCollections(params: {
  rawClientIds: unknown;
  clients: Client[];
  contracts: Contract[];
  installments: Installment[];
  todayIso?: string;
}): ReportDataPayload {
  const clientIds = parseValidClientIds(params.rawClientIds);
  const idSet = new Set(clientIds);
  const today = params.todayIso ?? getTodayIsoDate();

  const selectedClients = params.clients
    .filter((c) => idSet.has(c.id))
    .sort((a, b) => a.full_name.localeCompare(b.full_name, 'pt-BR'));

  if (selectedClients.length === 0) {
    throw new Error('Nenhum dos clientes selecionados foi encontrado no cadastro.');
  }

  const enriched = selectedClients.map((c) => {
    const cContracts = params.contracts.filter((ct) => ct.client_id === c.id);
    const cContractIds = new Set(cContracts.map((ct) => ct.id));
    const cInsts = params.installments.filter((i) => cContractIds.has(i.contract_id));

    const totalPurchased = round2(cContracts.reduce((acc, ct) => acc + ct.total_client_pays, 0));
    const totalPaid = round2(
      cContracts.reduce((acc, ct) => acc + ct.down_payment, 0) +
        cInsts.reduce((acc, i) => acc + i.paid_amount, 0),
    );
    const balanceDue = round2(Math.max(0, totalPurchased - totalPaid));

    let paidCount = 0;
    let pendingCount = 0;
    let overdueCount = 0;
    cInsts.forEach((i) => {
      const eff = getEffectiveInstallmentStatus(i.status, i.due_date, i.paid_amount, i.amount, today);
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

  const totals = summarizeSelectedClients(enriched);

  return {
    title: 'Relatório Consolidado de Clientes Selecionados',
    subtitle: `Gerado em ${formatDateBR(today)} · ${enriched.length} cliente(s) selecionado(s)`,
    columns: [
      'Cliente',
      'CPF',
      'Telefone',
      'Contratos',
      'Total Comprado',
      'Total Pago',
      'Saldo Devedor',
      'Parcelas (Pg/Pd/Vc)',
    ],
    rows: enriched.map((c) => [
      c.full_name,
      formatCpf(c.cpf),
      c.phone,
      c.total_contracts,
      formatBRL(c.total_purchased),
      formatBRL(c.total_paid),
      formatBRL(c.balance_due),
      `${c.paid_installments} / ${c.pending_installments} / ${c.overdue_installments}`,
    ]),
    summary: [
      { label: 'Clientes Selecionados', value: String(totals.clients_count) },
      { label: 'Contratos', value: String(totals.total_contracts) },
      { label: 'Total Comprado', value: formatBRL(totals.total_purchased) },
      { label: 'Total Pago', value: formatBRL(totals.total_paid) },
      { label: 'Saldo Devedor', value: formatBRL(totals.balance_due) },
    ],
  };
}
