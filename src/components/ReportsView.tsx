import { useEffect, useState } from 'react';
import { Download, FileSpreadsheet, FileText } from 'lucide-react';
import { apiRequest, downloadProtectedFile } from '../api/client';
import type { ClientSummaryRow } from '../shared/types';

type ReportKey = 'vendas' | 'clientes' | 'vencidas' | 'receber' | 'lucro' | 'cliente';

interface ReportPayload {
  title: string;
  subtitle: string;
  columns: string[];
  rows: Array<Array<string | number>>;
  summary: Array<{ label: string; value: string }>;
}

interface ReportsViewProps {
  clients: ClientSummaryRow[];
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

const REPORT_TYPES: Array<{ key: ReportKey; label: string }> = [
  { key: 'vendas', label: 'Vendas Realizadas' },
  { key: 'clientes', label: 'Clientes Cadastrados' },
  { key: 'vencidas', label: 'Parcelas Vencidas' },
  { key: 'receber', label: 'Parcelas a Receber' },
  { key: 'lucro', label: 'Lucro Estimado' },
  { key: 'cliente', label: 'Histórico por Cliente' },
];

export function ReportsView({ clients, onNotify }: ReportsViewProps) {
  const [reportType, setReportType] = useState<ReportKey>('vendas');
  const [clientId, setClientId] = useState<string>(clients[0] ? String(clients[0].id) : '');
  const [preview, setPreview] = useState<ReportPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState<'pdf' | 'xlsx' | null>(null);

  useEffect(() => {
    if (!clientId && clients[0]) {
      setClientId(String(clients[0].id));
    }
  }, [clients, clientId]);

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      try {
        const query =
          reportType === 'cliente' && clientId
            ? `?type=${reportType}&clientId=${clientId}`
            : `?type=${reportType}`;
        const data = await apiRequest<ReportPayload>(`/api/reports/preview${query}`);
        if (active) setPreview(data);
      } catch (err) {
        if (active) onNotify((err as Error).message, 'error');
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [reportType, clientId]);

  async function handleExport(format: 'pdf' | 'xlsx') {
    setExporting(format);
    try {
      const query =
        reportType === 'cliente' && clientId
          ? `?type=${reportType}&format=${format}&clientId=${clientId}`
          : `?type=${reportType}&format=${format}`;
      await downloadProtectedFile(`/api/reports/export${query}`, `relatorio-${reportType}.${format}`);
      onNotify(`Relatório exportado em ${format.toUpperCase()} com sucesso.`);
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setExporting(null);
    }
  }

  return (
    <div className="space-y-6">
      {/* Selector & Export Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200/90 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800/90 dark:bg-[#0E1525]">
        <div className="flex flex-wrap items-center gap-1.5 rounded-xl bg-slate-100 p-1 dark:bg-[#141D30]">
          {REPORT_TYPES.map((rt) => (
            <button
              key={rt.key}
              type="button"
              onClick={() => setReportType(rt.key)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                reportType === rt.key
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-[#0E1525] dark:text-slate-100'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              {rt.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={exporting !== null}
            onClick={() => void handleExport('pdf')}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#090D16] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-slate-800 disabled:opacity-60 whitespace-nowrap dark:bg-slate-800 dark:hover:bg-slate-700"
          >
            <FileText className="h-3.5 w-3.5" />
            <span>{exporting === 'pdf' ? 'Gerando PDF...' : 'Exportar PDF'}</span>
          </button>
          <button
            type="button"
            disabled={exporting !== null}
            onClick={() => void handleExport('xlsx')}
            className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-teal-800 disabled:opacity-60 whitespace-nowrap dark:bg-teal-600 dark:hover:bg-teal-500"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            <span>{exporting === 'xlsx' ? 'Gerando Excel...' : 'Exportar Excel (.xlsx)'}</span>
          </button>
        </div>
      </div>

      {reportType === 'cliente' && (
        <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-slate-200/90 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800/90 dark:bg-[#0E1525]">
          <label htmlFor="report-client-select" className="text-sm font-medium text-slate-700 dark:text-slate-300">
            Selecionar Cliente para Histórico Individual:
          </label>
          <select
            id="report-client-select"
            value={clientId}
            onChange={(e) => setClientId(e.target.value)}
            className="min-w-[260px] rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 dark:border-slate-700 dark:bg-[#0B111E] dark:text-slate-100"
          >
            {clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.full_name}
              </option>
            ))}
          </select>
        </div>
      )}

      {/* Report Preview */}
      <section className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800/90 dark:bg-[#0E1525]">
        {loading && !preview ? (
          <p className="text-sm text-slate-600 dark:text-slate-400">Carregando prévia do relatório...</p>
        ) : (
          preview && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4 dark:border-slate-800">
                <div>
                  <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">{preview.title}</h3>
                  <p className="mt-1 text-sm font-normal text-slate-600 dark:text-slate-400">{preview.subtitle}</p>
                </div>
                <div className="flex flex-wrap gap-6">
                  {preview.summary.map((s) => (
                    <div key={s.label} className="text-right">
                      <p className="text-sm font-normal text-slate-600 dark:text-slate-400">{s.label}</p>
                      <p className="mt-0.5 font-display text-base font-bold text-slate-900 tabular-nums dark:text-slate-100">
                        {s.value}
                      </p>
                    </div>
                  ))}
                </div>
              </div>

              <div className="overflow-x-auto rounded-2xl border border-slate-200/90 dark:border-slate-800/90">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-slate-200 bg-[#F8FAFC] text-xs font-semibold text-slate-600 dark:border-slate-800 dark:bg-[#121A2B] dark:text-slate-400">
                    <tr>
                      {preview.columns.map((col) => (
                        <th key={col} className="px-4 py-3.5 whitespace-nowrap">
                          {col}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                    {preview.rows.length === 0 ? (
                      <tr>
                        <td
                          colSpan={preview.columns.length}
                          className="px-4 py-8 text-center text-sm text-slate-600 dark:text-slate-400"
                        >
                          Nenhum registro encontrado neste relatório.
                        </td>
                      </tr>
                    ) : (
                      preview.rows.map((row, rIdx) => (
                        <tr key={rIdx} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
                          {row.map((cell, cIdx) => (
                            <td key={cIdx} className="px-4 py-3.5 text-slate-700 tabular-nums dark:text-slate-300">
                              {String(cell)}
                            </td>
                          ))}
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              <div className="flex items-center justify-end gap-2 text-sm font-normal text-slate-600 dark:text-slate-400">
                <Download className="h-4 w-4" />
                <span>Os arquivos PDF e Excel são gerados diretamente com os dados atualizados do banco local.</span>
              </div>
            </div>
          )
        )}
      </section>
    </div>
  );
}
