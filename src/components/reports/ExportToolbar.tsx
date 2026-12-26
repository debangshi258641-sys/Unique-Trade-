import React, { useState } from 'react';
import { Check, Copy, FileSpreadsheet, FileText, Printer } from 'lucide-react';
import type { BusinessProfile, InvoiceTemplateSettings } from '@/src/types/erp';
import { printCurrentDocument } from '@/src/lib/printAdapter';
import {
  copyReportSummary,
  exportReportCsv,
  exportReportPdf,
  exportReportXlsx,
  type ReportExportMeta,
  type ReportSheetData,
} from '@/src/lib/reportExport';

interface ExportToolbarProps {
  filename: string;
  meta: ReportExportMeta;
  sheet: ReportSheetData;
  extraSheets?: ReportSheetData[];
  businessProfile: BusinessProfile | null;
  invoiceSettings: InvoiceTemplateSettings;
  currencyColumns?: number[];
  disabled?: boolean;
}

export function ExportToolbar({
  filename,
  meta,
  sheet,
  extraSheets,
  businessProfile,
  invoiceSettings,
  currencyColumns,
  disabled,
}: ExportToolbarProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    const ok = await copyReportSummary(meta, sheet);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-1.5 print:hidden">
      <button
        type="button"
        disabled={disabled}
        onClick={() =>
          exportReportPdf({
            filename,
            meta,
            sheet,
            businessProfile,
            invoiceSettings,
            currencyColumns,
          })
        }
        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap cursor-pointer"
      >
        <FileText className="h-3.5 w-3.5 text-red-600 dark:text-red-400" />
        PDF
      </button>
      <button
        type="button"
        disabled={disabled}
        onClick={() => exportReportXlsx(filename, meta, extraSheets ? [sheet, ...extraSheets] : [sheet])}
        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap cursor-pointer"
      >
        <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
        XLSX
      </button>
      <button
        type="button"
        disabled={disabled}
        onClick={() => exportReportCsv(filename, meta, sheet)}
        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap cursor-pointer"
      >
        <FileSpreadsheet className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
        CSV
      </button>
      <button
        type="button"
        disabled={disabled}
        onClick={() => printCurrentDocument('a4')}
        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap cursor-pointer"
      >
        <Printer className="h-3.5 w-3.5 text-slate-600 dark:text-slate-300" />
        Print
      </button>
      <button
        type="button"
        disabled={disabled}
        onClick={() => void handleCopy()}
        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap cursor-pointer"
      >
        {copied ? (
          <>
            <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
            Copied
          </>
        ) : (
          <>
            <Copy className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" />
            Copy summary
          </>
        )}
      </button>
    </div>
  );
}
