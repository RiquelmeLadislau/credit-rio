import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { parseValidClientIds, summarizeSelectedClients } from '../shared/clientSelection.js';
import { round2 } from '../shared/finance.js';
import { formatBRL, formatCpf, formatDateBR, getEffectiveInstallmentStatus } from '../shared/validators.js';
import { getDb } from './db.js';

export type ReportType = 'clientes' | 'vendas' | 'vencidas' | 'receber' | 'lucro' | 'cliente';

export interface ReportDataPayload {
  title: string;
  subtitle: string;
  columns: string[];
  rows: Array<Array<string | number>>;
  summary: Array<{ label: string; value: string }>;
}

export function buildReportData(type: ReportType, clientId?: number): ReportDataPayload {
  const db = getDb();
  const today = new Date().toISOString().slice(0, 10);

  if (type === 'clientes') {
    const clients = db
      .prepare(
        `SELECT c.*,
                COUNT(DISTINCT ct.id) as total_contracts,
                COALESCE(SUM(ct.total_client_pays), 0) as total_purchased
         FROM clients c
         LEFT JOIN contracts ct ON ct.client_id = c.id
         GROUP BY c.id
         ORDER BY c.full_name ASC`,
      )
      .all() as Array<{
      id: number;
      full_name: string;
      cpf: string;
      phone: string;
      created_at: string;
      total_contracts: number;
      total_purchased: number;
    }>;

    const totalPurchased = clients.reduce((sum, c) => sum + Number(c.total_purchased || 0), 0);

    return {
      title: 'Relatório de Clientes Cadastrados',
      subtitle: `Gerado em ${formatDateBR(today)} · Total de ${clients.length} clientes`,
      columns: ['Nome Completo', 'CPF', 'Telefone', 'Data de Cadastro', 'Contratos', 'Total Comprado'],
      rows: clients.map((c) => [
        c.full_name,
        formatCpf(c.cpf),
        c.phone,
        formatDateBR(c.created_at),
        c.total_contracts,
        formatBRL(c.total_purchased),
      ]),
      summary: [
        { label: 'Total de Clientes', value: String(clients.length) },
        { label: 'Volume em Contratos', value: formatBRL(totalPurchased) },
      ],
    };
  }

  if (type === 'vendas') {
    const contracts = db
      .prepare(
        `SELECT ct.*, c.full_name as client_name, c.cpf as client_cpf
         FROM contracts ct
         JOIN clients c ON c.id = ct.client_id
         ORDER BY ct.created_at DESC`,
      )
      .all() as Array<{
      contract_code: string;
      created_at: string;
      client_name: string;
      device_snapshot_name: string;
      device_price: number;
      down_payment: number;
      installments_count: number;
      interest_rate: number;
      interest_method: string;
      total_client_pays: number;
      payment_method: string;
    }>;

    const totalVolume = contracts.reduce((acc, ct) => acc + ct.total_client_pays, 0);
    const totalDown = contracts.reduce((acc, ct) => acc + ct.down_payment, 0);

    return {
      title: 'Relatório de Vendas Realizadas (Crediário)',
      subtitle: `Desempenho detalhado de vendas · ${contracts.length} contratos registrados`,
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
      rows: contracts.map((ct) => [
        ct.contract_code,
        formatDateBR(ct.created_at),
        ct.client_name,
        ct.device_snapshot_name,
        formatBRL(ct.down_payment),
        `${ct.installments_count}x`,
        `${ct.interest_rate}% (${ct.interest_method === 'simple' ? 'Simples' : 'Compostos'})`,
        formatBRL(ct.total_client_pays),
      ]),
      summary: [
        { label: 'Total de Vendas', value: String(contracts.length) },
        { label: 'Entradas Recebidas', value: formatBRL(totalDown) },
        { label: 'Total Vendido em Crediário', value: formatBRL(totalVolume) },
      ],
    };
  }

  if (type === 'vencidas') {
    const rows = db
      .prepare(
        `SELECT i.*, ct.contract_code, ct.device_snapshot_name, c.full_name as client_name, c.cpf as client_cpf, c.phone as client_phone
         FROM installments i
         JOIN contracts ct ON ct.id = i.contract_id
         JOIN clients c ON c.id = ct.client_id
         ORDER BY i.due_date ASC`,
      )
      .all() as Array<{
      installment_number: number;
      amount: number;
      paid_amount: number;
      due_date: string;
      status: string;
      contract_code: string;
      device_snapshot_name: string;
      client_name: string;
      client_cpf: string;
      client_phone: string;
    }>;

    const overdue = rows.filter(
      (r) => getEffectiveInstallmentStatus(r.status, r.due_date, r.paid_amount, r.amount, today) === 'vencida',
    );
    const totalOverdue = overdue.reduce((acc, r) => acc + Math.max(0, r.amount - r.paid_amount), 0);

    return {
      title: 'Crediaristas com Parcelas Vencidas',
      subtitle: `Referência ${formatDateBR(today)} · ${overdue.length} parcelas em atraso`,
      columns: ['Cliente', 'CPF', 'Telefone', 'Contrato', 'Parcela', 'Vencimento', 'Saldo em Atraso'],
      rows: overdue.map((r) => [
        r.client_name,
        formatCpf(r.client_cpf),
        r.client_phone,
        r.contract_code,
        `#${r.installment_number}`,
        formatDateBR(r.due_date),
        formatBRL(Math.max(0, r.amount - r.paid_amount)),
      ]),
      summary: [
        { label: 'Parcelas Vencidas', value: String(overdue.length) },
        { label: 'Montante Vencido', value: formatBRL(totalOverdue) },
      ],
    };
  }

  if (type === 'receber') {
    const rows = db
      .prepare(
        `SELECT i.*, ct.contract_code, ct.device_snapshot_name, c.full_name as client_name, c.phone as client_phone
         FROM installments i
         JOIN contracts ct ON ct.id = i.contract_id
         JOIN clients c ON c.id = ct.client_id
         ORDER BY i.due_date ASC`,
      )
      .all() as Array<{
      installment_number: number;
      amount: number;
      paid_amount: number;
      due_date: string;
      status: string;
      contract_code: string;
      device_snapshot_name: string;
      client_name: string;
      client_phone: string;
    }>;

    const open = rows.filter(
      (r) => getEffectiveInstallmentStatus(r.status, r.due_date, r.paid_amount, r.amount, today) !== 'paga',
    );
    const totalOpen = open.reduce((acc, r) => acc + Math.max(0, r.amount - r.paid_amount), 0);

    return {
      title: 'Relatório de Parcelas a Receber',
      subtitle: `Parcelas pendentes e vencidas · ${open.length} lançamentos em aberto`,
      columns: ['Vencimento', 'Situação', 'Cliente', 'Telefone', 'Contrato', 'Parcela', 'Valor Restante'],
      rows: open.map((r) => {
        const eff = getEffectiveInstallmentStatus(r.status, r.due_date, r.paid_amount, r.amount, today);
        return [
          formatDateBR(r.due_date),
          eff === 'vencida' ? 'Vencida' : 'Pendente',
          r.client_name,
          r.client_phone,
          r.contract_code,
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
    const contracts = db
      .prepare(
        `SELECT ct.*, c.full_name as client_name
         FROM contracts ct
         JOIN clients c ON c.id = ct.client_id
         ORDER BY ct.created_at DESC`,
      )
      .all() as Array<{
      contract_code: string;
      created_at: string;
      client_name: string;
      device_snapshot_name: string;
      cost_price: number;
      device_price: number;
      interest_amount: number;
      total_client_pays: number;
      estimated_profit: number;
    }>;

    const sumCost = contracts.reduce((acc, ct) => acc + ct.cost_price, 0);
    const sumInterest = contracts.reduce((acc, ct) => acc + ct.interest_amount, 0);
    const sumProfit = contracts.reduce((acc, ct) => acc + ct.estimated_profit, 0);

    return {
      title: 'Relatório de Lucro Estimado',
      subtitle: `Análise de margem comercial + receita financeira de juros (${contracts.length} vendas)`,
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
      rows: contracts.map((ct) => [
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
  const targetClientId = clientId ?? (db.prepare('SELECT id FROM clients ORDER BY id ASC LIMIT 1').get() as { id: number } | undefined)?.id;
  if (!targetClientId) {
    return {
      title: 'Histórico Financeiro por Cliente',
      subtitle: 'Nenhum cliente cadastrado',
      columns: ['Contrato', 'Aparelho', 'Parcela', 'Vencimento', 'Valor', 'Pago', 'Situação'],
      rows: [],
      summary: [{ label: 'Saldo Devedor', value: formatBRL(0) }],
    };
  }

  const client = db
    .prepare('SELECT * FROM clients WHERE id = ?')
    .get(targetClientId) as { id: number; full_name: string; cpf: string; phone: string } | undefined;

  if (!client) {
    throw new Error('Cliente não encontrado para emissão do relatório.');
  }

  const insts = db
    .prepare(
      `SELECT i.*, ct.contract_code, ct.device_snapshot_name, ct.down_payment
       FROM installments i
       JOIN contracts ct ON ct.id = i.contract_id
       WHERE ct.client_id = ?
       ORDER BY i.due_date ASC`,
    )
    .all(targetClientId) as Array<{
    contract_code: string;
    device_snapshot_name: string;
    down_payment: number;
    installment_number: number;
    due_date: string;
    amount: number;
    paid_amount: number;
    status: string;
    paid_at: string | null;
  }>;

  const contracts = db
    .prepare('SELECT * FROM contracts WHERE client_id = ?')
    .all(targetClientId) as Array<{ down_payment: number; total_client_pays: number }>;

  const totalPurchased = contracts.reduce((acc, c) => acc + c.total_client_pays, 0);
  const totalPaid =
    contracts.reduce((acc, c) => acc + c.down_payment, 0) +
    insts.reduce((acc, i) => acc + i.paid_amount, 0);
  const balanceDue = Math.max(0, totalPurchased - totalPaid);

  return {
    title: `Histórico Financeiro — ${client.full_name}`,
    subtitle: `CPF ${formatCpf(client.cpf)} · Tel. ${client.phone}`,
    columns: ['Contrato', 'Aparelho', 'Parcela', 'Vencimento', 'Valor', 'Pago', 'Situação'],
    rows: insts.map((i) => {
      const eff = getEffectiveInstallmentStatus(i.status, i.due_date, i.paid_amount, i.amount, today);
      return [
        i.contract_code,
        i.device_snapshot_name,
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

export function buildSelectedClientsReportData(rawClientIds: unknown): ReportDataPayload {
  const clientIds = parseValidClientIds(rawClientIds);
  const db = getDb();
  const today = new Date().toISOString().slice(0, 10);
  const placeholders = clientIds.map(() => '?').join(', ');

  const clients = db
    .prepare(`SELECT id, full_name, cpf, phone, created_at FROM clients WHERE id IN (${placeholders}) ORDER BY full_name ASC`)
    .all(...clientIds) as Array<{
    id: number;
    full_name: string;
    cpf: string;
    phone: string;
    created_at: string;
  }>;

  if (clients.length === 0) {
    throw new Error('Nenhum dos clientes selecionados foi encontrado no cadastro.');
  }

  const contracts = db
    .prepare(
      `SELECT id, client_id, down_payment, total_client_pays
       FROM contracts
       WHERE client_id IN (${placeholders})`,
    )
    .all(...clientIds) as Array<{
    id: number;
    client_id: number;
    down_payment: number;
    total_client_pays: number;
  }>;

  const installments = db
    .prepare(
      `SELECT i.contract_id, i.amount, i.paid_amount, i.due_date, i.status, ct.client_id
       FROM installments i
       JOIN contracts ct ON ct.id = i.contract_id
       WHERE ct.client_id IN (${placeholders})`,
    )
    .all(...clientIds) as Array<{
    contract_id: number;
    client_id: number;
    amount: number;
    paid_amount: number;
    due_date: string;
    status: string;
  }>;

  const enriched = clients.map((c) => {
    const cContracts = contracts.filter((ct) => ct.client_id === c.id);
    const cInsts = installments.filter((i) => i.client_id === c.id);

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

export async function generateReportExcel(payload: ReportDataPayload): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'CrediCell — Sistema de Crediário';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet('Relatório');

  sheet.mergeCells(1, 1, 1, Math.max(payload.columns.length, 4));
  const titleCell = sheet.getCell(1, 1);
  titleCell.value = payload.title;
  titleCell.font = { size: 14, bold: true, color: { argb: 'FF0F172A' } };

  sheet.mergeCells(2, 1, 2, Math.max(payload.columns.length, 4));
  const subCell = sheet.getCell(2, 1);
  subCell.value = payload.subtitle;
  subCell.font = { size: 10, color: { argb: 'FF475569' } };

  let currentRow = 4;
  if (payload.summary.length > 0) {
    payload.summary.forEach((s) => {
      sheet.getCell(currentRow, 1).value = s.label;
      sheet.getCell(currentRow, 1).font = { bold: true };
      sheet.getCell(currentRow, 2).value = s.value;
      currentRow++;
    });
    currentRow++;
  }

  const headerRow = sheet.getRow(currentRow);
  payload.columns.forEach((col, idx) => {
    const cell = headerRow.getCell(idx + 1);
    cell.value = col;
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
    cell.alignment = { vertical: 'middle', horizontal: 'left' };
  });
  headerRow.height = 24;
  currentRow++;

  payload.rows.forEach((r, rowIdx) => {
    const row = sheet.getRow(currentRow);
    r.forEach((val, colIdx) => {
      const cell = row.getCell(colIdx + 1);
      cell.value = val;
      if (rowIdx % 2 === 1) {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
      }
    });
    currentRow++;
  });

  sheet.columns.forEach((column) => {
    let maxLen = 14;
    column.eachCell?.({ includeEmpty: false }, (cell) => {
      const str = String(cell.value ?? '');
      if (str.length + 3 > maxLen) maxLen = Math.min(str.length + 3, 42);
    });
    column.width = maxLen;
  });

  const arrayBuffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}

export async function generateReportPdf(payload: ReportDataPayload): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 36 });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    doc.fontSize(16).fillColor('#0F172A').text(payload.title);
    doc.moveDown(0.25);
    doc.fontSize(9.5).fillColor('#475569').text(payload.subtitle);
    doc.moveDown(0.75);

    if (payload.summary.length > 0) {
      const summaryText = payload.summary.map((s) => `${s.label}: ${s.value}`).join('   |   ');
      doc
        .fontSize(9.5)
        .fillColor('#0F766E')
        .text(summaryText);
      doc.moveDown(0.75);
    }

    const usableWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;
    const colCount = Math.max(payload.columns.length, 1);
    const colWidth = usableWidth / colCount;

    const drawHeader = (yPos: number) => {
      doc.rect(doc.page.margins.left, yPos, usableWidth, 22).fill('#0F172A');
      doc.fontSize(8.5).fillColor('#FFFFFF');
      payload.columns.forEach((col, i) => {
        doc.text(col, doc.page.margins.left + i * colWidth + 5, yPos + 6, {
          width: colWidth - 10,
          ellipsis: true,
          lineBreak: false,
        });
      });
      return yPos + 24;
    };

    let y = drawHeader(doc.y);
    doc.fontSize(8.5);

    if (payload.rows.length === 0) {
      doc.fillColor('#64748B').text('Nenhum registro encontrado para este relatório.', doc.page.margins.left, y + 8);
    } else {
      payload.rows.forEach((row, idx) => {
        if (y > doc.page.height - 55) {
          doc.addPage({ size: 'A4', layout: 'landscape', margin: 36 });
          y = drawHeader(doc.page.margins.top);
        }
        if (idx % 2 === 1) {
          doc.rect(doc.page.margins.left, y, usableWidth, 20).fill('#F8FAFC');
        }
        doc.fillColor('#0F172A');
        row.forEach((val, colIdx) => {
          doc.text(String(val ?? ''), doc.page.margins.left + colIdx * colWidth + 5, y + 5, {
            width: colWidth - 10,
            ellipsis: true,
            lineBreak: false,
          });
        });
        y += 20;
      });
    }

    doc.end();
  });
}

export interface ReceiptPdfInput {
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

export async function generateReceiptPdfFromPayload(
  storeName: string,
  payment: ReceiptPdfInput,
): Promise<Buffer> {
  const cleanStoreName = storeName.trim() || 'CrediCell Celulares';
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A5', margin: 32 });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    doc.fontSize(15).fillColor('#0F172A').text(cleanStoreName);
    doc.fontSize(10).fillColor('#475569').text('RECIBO DE PAGAMENTO DE CREDIÁRIO');
    doc.moveDown(0.5);
    doc.moveTo(32, doc.y).lineTo(doc.page.width - 32, doc.y).strokeColor('#CBD5E1').stroke();
    doc.moveDown(0.8);

    const rows: Array<[string, string]> = [
      ['Código do Recibo', payment.receipt_code],
      ['Data do Pagamento', formatDateBR(payment.paid_at)],
      ['Cliente', payment.client_name],
      ['CPF', formatCpf(payment.client_cpf)],
      ['Telefone', payment.client_phone],
      ['Contrato', payment.contract_code],
      ['Aparelho', payment.device_snapshot_name],
      [
        'Parcela Referente',
        `${payment.installment_number} de ${payment.installments_count} (Venc. ${formatDateBR(payment.due_date)})`,
      ],
      ['Forma de Pagamento', payment.payment_method],
      ['Valor Recebido Neste Ato', formatBRL(payment.amount_paid)],
      [
        'Total Pago na Parcela',
        `${formatBRL(payment.total_installment_paid)} / ${formatBRL(payment.installment_amount)}`,
      ],
    ];

    rows.forEach(([label, val]) => {
      doc.fontSize(9).fillColor('#64748B').text(label, { continued: true });
      doc.fillColor('#0F172A').text(`:  ${val}`);
      doc.moveDown(0.35);
    });

    if (payment.notes) {
      doc.moveDown(0.4);
      doc.fontSize(8.5).fillColor('#475569').text(`Observações: ${payment.notes}`);
    }

    doc.moveDown(1.5);
    doc.moveTo(32, doc.y).lineTo(240, doc.y).strokeColor('#94A3B8').stroke();
    doc.moveDown(0.25);
    doc.fontSize(8.5).fillColor('#475569').text('Assinatura / Carimbo da Loja');

    doc.end();
  });
}

export async function generateReceiptPdf(receiptCode: string): Promise<Buffer> {
  const db = getDb();
  const payment = db
    .prepare(
      `SELECT p.*, i.installment_number, i.amount as installment_amount, i.paid_amount as total_installment_paid,
              i.due_date, ct.contract_code, ct.installments_count, ct.device_snapshot_name,
              c.full_name as client_name, c.cpf as client_cpf, c.phone as client_phone
       FROM payments_history p
       JOIN installments i ON i.id = p.installment_id
       JOIN contracts ct ON ct.id = p.contract_id
       JOIN clients c ON c.id = ct.client_id
       WHERE p.receipt_code = ?`,
    )
    .get(receiptCode) as ReceiptPdfInput | undefined;

  if (!payment) {
    throw new Error('Recibo não encontrado.');
  }

  const admin = db.prepare('SELECT store_name FROM admin_config WHERE id = 1').get() as
    | { store_name: string }
    | undefined;
  const storeName = admin?.store_name || 'CrediCell Celulares';

  return generateReceiptPdfFromPayload(storeName, payment);
}
