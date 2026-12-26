import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import type { BusinessProfile, InvoiceTemplateSettings } from '@/src/types/erp';
import { formatPdfINR, hexToRgb, resolveBusinessIdentity } from './invoiceTemplates';

export interface ReportExportMeta {
  reportTitle: string;
  businessName: string;
  dateRangeLabel: string;
  shopLabel: string;
  generatedAt?: string;
  note?: string;
}

export interface ReportSheetData {
  sheetName: string;
  headers: string[];
  rows: (string | number)[][];
  totalsRow?: (string | number)[];
}

function sanitizeFilename(name: string): string {
  return (name || 'TradeNova-Report')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

function safeSheetName(name: string): string {
  // Excel sheet names max 31 chars, no : \ / ? * [ ]
  return (name || 'Report').replace(/[:\\/?*[\]]/g, ' ').trim().slice(0, 31) || 'Report';
}

export function escapeCsvCell(cell: string | number): string {
  const str = String(cell ?? '');
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildReportCsvString(meta: ReportExportMeta, sheet: ReportSheetData): string {
  const generated = meta.generatedAt || new Date().toLocaleString('en-IN');
  const lines: string[] = [
    escapeCsvCell(meta.businessName),
    escapeCsvCell(meta.reportTitle),
    `${escapeCsvCell('Period')},${escapeCsvCell(meta.dateRangeLabel)}`,
    `${escapeCsvCell('Shop Scope')},${escapeCsvCell(meta.shopLabel)}`,
    `${escapeCsvCell('Generated')},${escapeCsvCell(generated)}`,
  ];
  if (meta.note) lines.push(escapeCsvCell(meta.note));
  lines.push('');
  lines.push(sheet.headers.map(escapeCsvCell).join(','));
  for (const r of sheet.rows) {
    lines.push(r.map(escapeCsvCell).join(','));
  }
  if (sheet.totalsRow && sheet.totalsRow.length > 0) {
    lines.push(sheet.totalsRow.map(escapeCsvCell).join(','));
  }
  return lines.join('\r\n');
}

export function exportReportCsv(filename: string, meta: ReportExportMeta, sheet: ReportSheetData): void {
  const csv = buildReportCsvString(meta, sheet);
  const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${sanitizeFilename(filename)}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function buildReportWorkbook(meta: ReportExportMeta, sheets: ReportSheetData[]): XLSX.WorkBook {
  const wb = XLSX.utils.book_new();
  const generated = meta.generatedAt || new Date().toLocaleString('en-IN');

  for (const sheet of sheets) {
    const aoa: (string | number)[][] = [
      [meta.businessName],
      [meta.reportTitle],
      ['Period:', meta.dateRangeLabel, 'Shop Scope:', meta.shopLabel],
      ['Generated:', generated],
    ];
    if (meta.note) aoa.push([meta.note]);
    aoa.push([]);
    aoa.push(sheet.headers);
    for (const row of sheet.rows) aoa.push(row);
    if (sheet.totalsRow && sheet.totalsRow.length > 0) aoa.push(sheet.totalsRow);

    const ws = XLSX.utils.aoa_to_sheet(aoa);
    // Compute readable column widths
    const colWidths = sheet.headers.map((h, idx) => {
      let maxLen = String(h).length;
      for (const r of sheet.rows) {
        const len = String(r[idx] ?? '').length;
        if (len > maxLen) maxLen = len;
      }
      if (sheet.totalsRow && sheet.totalsRow[idx] !== undefined) {
        maxLen = Math.max(maxLen, String(sheet.totalsRow[idx]).length);
      }
      return { wch: Math.min(40, Math.max(12, maxLen + 3)) };
    });
    ws['!cols'] = colWidths;

    XLSX.utils.book_append_sheet(wb, ws, safeSheetName(sheet.sheetName));
  }

  return wb;
}

export function buildReportXlsxBytes(meta: ReportExportMeta, sheets: ReportSheetData[]): Uint8Array {
  const wb = buildReportWorkbook(meta, sheets);
  const raw = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
  return new Uint8Array(raw);
}

export function exportReportXlsx(filename: string, meta: ReportExportMeta, sheets: ReportSheetData[]): void {
  const wb = buildReportWorkbook(meta, sheets);
  XLSX.writeFile(wb, `${sanitizeFilename(filename)}.xlsx`);
}

export function buildReportPdfDoc(params: {
  meta: ReportExportMeta;
  sheet: ReportSheetData;
  businessProfile: BusinessProfile | null;
  invoiceSettings: InvoiceTemplateSettings;
  currencyColumns?: number[]; // 0-based column indices to format as Rs.
}): jsPDF {
  const { meta, sheet, businessProfile, invoiceSettings, currencyColumns = [] } = params;
  const orientation = sheet.headers.length > 7 ? 'landscape' : 'portrait';
  const JsPdfCtor =
    typeof jsPDF === 'function'
      ? jsPDF
      : (jsPDF as unknown as { jsPDF?: typeof jsPDF }).jsPDF || jsPDF;
  const doc = new JsPdfCtor({ orientation, unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const identity = resolveBusinessIdentity(businessProfile, invoiceSettings);
  const accent = hexToRgb(invoiceSettings.headerColor);

  // Header accent bar
  doc.setFillColor(accent[0], accent[1], accent[2]);
  doc.rect(0, 0, pageWidth, 4, 'F');

  let textX = 12;
  if (invoiceSettings.logoDataUrl && invoiceSettings.logoDataUrl.startsWith('data:image/')) {
    try {
      const fmt = invoiceSettings.logoDataUrl.includes('image/png') ? 'PNG' : 'JPEG';
      doc.addImage(invoiceSettings.logoDataUrl, fmt, 12, 8, 16, 16, undefined, 'FAST');
      textX = 32;
    } catch {
      textX = 12;
    }
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(15, 23, 42);
  doc.text(identity.name || meta.businessName, textX, 14);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  if (identity.gstin) doc.text(`GSTIN: ${identity.gstin}`, textX, 19);
  if (identity.phone) doc.text(`Ph: ${identity.phone}`, textX, 23.5);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(accent[0], accent[1], accent[2]);
  doc.text(meta.reportTitle, pageWidth - 12, 14, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text(`Period: ${meta.dateRangeLabel}`, pageWidth - 12, 19, { align: 'right' });
  doc.text(`Scope: ${meta.shopLabel}`, pageWidth - 12, 23.5, { align: 'right' });

  const generated = meta.generatedAt || new Date().toLocaleString('en-IN');
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text(`Generated: ${generated}`, 12, 30);
  if (meta.note) {
    doc.text(meta.note, 12, 34, { maxWidth: pageWidth - 24 });
  }

  const formatCell = (val: string | number, colIdx: number) => {
    if (typeof val === 'number' && currencyColumns.includes(colIdx)) {
      return formatPdfINR(val);
    }
    return String(val ?? '');
  };

  const bodyRows = sheet.rows.map((r) => r.map((v, i) => formatCell(v, i)));
  const footRows =
    sheet.totalsRow && sheet.totalsRow.length > 0
      ? [sheet.totalsRow.map((v, i) => formatCell(v, i))]
      : undefined;

  const runAutoTable =
    typeof autoTable === 'function'
      ? autoTable
      : (autoTable as unknown as { default: typeof autoTable }).default;
  runAutoTable(doc, {
    startY: meta.note ? 39 : 34,
    head: [sheet.headers],
    body: bodyRows,
    foot: footRows,
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 7.5,
      cellPadding: 2,
      textColor: [30, 41, 59],
      lineColor: [226, 232, 240],
      lineWidth: 0.2,
    },
    headStyles: {
      fillColor: [accent[0], accent[1], accent[2]],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
    },
    footStyles: {
      fillColor: [241, 245, 249],
      textColor: [15, 23, 42],
      fontStyle: 'bold',
    },
    margin: { left: 12, right: 12, bottom: 14 },
  });

  const totalPages = doc.getNumberOfPages();
  for (let i = 1; i <= totalPages; i += 1) {
    doc.setPage(i);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(`${identity.name || meta.businessName} · TradeNova ERP Report`, 12, pageHeight - 7);
    doc.text(`Page ${i} of ${totalPages}`, pageWidth - 12, pageHeight - 7, { align: 'right' });
  }

  return doc;
}

export function exportReportPdf(params: {
  filename: string;
  meta: ReportExportMeta;
  sheet: ReportSheetData;
  businessProfile: BusinessProfile | null;
  invoiceSettings: InvoiceTemplateSettings;
  currencyColumns?: number[];
}): void {
  const doc = buildReportPdfDoc(params);
  doc.save(`${sanitizeFilename(params.filename)}.pdf`);
}

export function buildTextSummary(meta: ReportExportMeta, sheet: ReportSheetData): string {
  const lines = [
    `${meta.businessName} — ${meta.reportTitle}`,
    `Period: ${meta.dateRangeLabel} | Scope: ${meta.shopLabel}`,
    `Rows: ${sheet.rows.length}`,
  ];
  if (sheet.totalsRow && sheet.totalsRow.length > 0) {
    lines.push(
      `Totals: ${sheet.headers
        .map((h, i) => `${h}: ${sheet.totalsRow?.[i] ?? ''}`)
        .filter((s) => !s.endsWith(': '))
        .join(' | ')}`
    );
  }
  if (meta.note) lines.push(`Note: ${meta.note}`);
  return lines.join('\n');
}

export async function copyReportSummary(meta: ReportExportMeta, sheet: ReportSheetData): Promise<boolean> {
  const text = buildTextSummary(meta, sheet);
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}
