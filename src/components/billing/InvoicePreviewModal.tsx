import React, { useEffect, useState } from 'react';
import {
  Ban,
  CreditCard,
  Download,
  History,
  Loader2,
  MessageCircle,
  Printer,
  RotateCcw,
  Settings2,
  X,
} from 'lucide-react';
import { useApp } from '@/src/contexts/AppContext';
import { amountInWordsINR } from '@/src/lib/billingMath';
import { formatDate, formatDateTime, formatINR, formatNumber } from '@/src/lib/format';
import {
  DOCUMENT_TYPE_LABELS,
  buildInvoiceWhatsAppMessage,
  buildUpiPaymentUri,
  generateUpiQrDataUrl,
  resolveBusinessIdentity,
  resolveEffectiveDocumentTitle,
} from '@/src/lib/invoiceTemplates';
import { generateInvoicePdf } from '@/src/lib/pdfGenerator';
import { printCurrentDocument } from '@/src/lib/printAdapter';
import { WhatsAppReminderModal } from '@/src/components/khata/WhatsAppReminderModal';
import { useToast } from '@/src/components/ui/ToastProvider';
import type {
  DocumentType,
  Invoice,
  InvoiceAuditEntry,
  PrintCopyLabel,
  PrintPaperSize,
} from '@/src/types/erp';

interface InvoicePreviewModalProps {
  invoice: Invoice | null;
  onClose: () => void;
  onRecordPayment?: (invoice: Invoice) => void;
  onCreateReturn?: (invoice: Invoice) => void;
  onCancel?: (invoice: Invoice) => void;
}

const PREVIEW_DOC_TYPES: DocumentType[] = [
  'tax_invoice',
  'non_gst_invoice',
  'bill_of_supply',
  'proforma',
  'quotation',
  'delivery_challan',
  'credit_note',
  'debit_note',
];

export function InvoicePreviewModal({
  invoice,
  onClose,
  onRecordPayment,
  onCreateReturn,
  onCancel,
}: InvoicePreviewModalProps) {
  const {
    businessProfile,
    shops,
    salesReturns,
    listInvoiceAudit,
    invoiceSettings,
    setActiveModule,
  } = useApp();
  const toast = useToast();

  const [auditEntries, setAuditEntries] = useState<InvoiceAuditEntry[]>([]);
  const [showAudit, setShowAudit] = useState(false);
  const [docType, setDocType] = useState<DocumentType>('tax_invoice');
  const [paperSize, setPaperSize] = useState<PrintPaperSize>(invoiceSettings.paperSize || 'a4');
  const [copyLabel, setCopyLabel] = useState<PrintCopyLabel>('ORIGINAL FOR RECIPIENT');
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [isGeneratingPdf, setIsGeneratingPdf] = useState(false);
  const [showWhatsApp, setShowWhatsApp] = useState(false);

  useEffect(() => {
    if (!invoice) return;
    setDocType(invoice.mode === 'gst' ? 'tax_invoice' : 'non_gst_invoice');
    setPaperSize(invoiceSettings.paperSize || 'a4');
    let cancelled = false;
    void listInvoiceAudit(invoice.id).then((rows) => {
      if (!cancelled) setAuditEntries(rows);
    });
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    document.body.style.overflow = 'hidden';
    return () => {
      cancelled = true;
      window.removeEventListener('keydown', handleKey);
      document.body.style.overflow = '';
    };
  }, [invoice, listInvoiceAudit, onClose, invoiceSettings.paperSize]);

  const shop = invoice ? shops.find((s) => s.id === invoice.shopId) : undefined;
  const identity = resolveBusinessIdentity(businessProfile, invoiceSettings, shop);

  useEffect(() => {
    if (!invoice || !invoiceSettings.showUpiQr || !invoiceSettings.upiId.trim()) {
      setQrDataUrl(null);
      return;
    }
    let active = true;
    const uri = buildUpiPaymentUri({
      upiId: invoiceSettings.upiId,
      payeeName: invoiceSettings.upiPayeeName || identity.name,
      amount: invoice.balanceDue > 0 ? invoice.balanceDue : invoice.totals.grandTotal,
      note: invoice.invoiceNumber,
    });
    if (!uri) {
      setQrDataUrl(null);
      return;
    }
    void generateUpiQrDataUrl(uri, 160).then((url) => {
      if (active) setQrDataUrl(url);
    });
    return () => {
      active = false;
    };
  }, [invoice, invoiceSettings.showUpiQr, invoiceSettings.upiId, invoiceSettings.upiPayeeName, identity.name]);

  if (!invoice) return null;

  const linkedReturns = salesReturns.filter((r) => r.originalInvoiceId === invoice.id);
  const netPayable = Math.max(0, invoice.totals.grandTotal - (invoice.returnedAmount ?? 0));
  const title = resolveEffectiveDocumentTitle(docType, invoiceSettings);
  const isThermal = paperSize === 'thermal_80' || paperSize === 'thermal_58';
  const showGstColumns = invoice.mode === 'gst' && docType !== 'delivery_challan';

  const handleDownloadPdf = async () => {
    setIsGeneratingPdf(true);
    try {
      const { filename } = await generateInvoicePdf({
        invoice,
        businessProfile,
        shop,
        settings: invoiceSettings,
        documentType: docType,
        paperSize,
        copyLabel,
      });
      toast.success('PDF downloaded', filename);
    } catch {
      toast.error('PDF failed', 'Could not generate PDF offline. Please try again.');
    } finally {
      setIsGeneratingPdf(false);
    }
  };

  const paperClass =
    paperSize === 'thermal_80'
      ? 'paper-thermal-80 max-w-[330px] mx-auto'
      : paperSize === 'thermal_58'
        ? 'paper-thermal-58 max-w-[260px] mx-auto'
        : paperSize === 'a5'
          ? 'paper-a5 max-w-[620px] mx-auto'
          : '';

  const waMessage = buildInvoiceWhatsAppMessage({
    invoice,
    businessName: identity.name,
    template: invoiceSettings.whatsappTemplate,
    upiId: invoiceSettings.upiId,
  });

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label={`Invoice preview ${invoice.invoiceNumber}`}
    >
      <div
        className="no-print fixed inset-0 bg-slate-950/60 backdrop-blur-[1px]"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        className={`print-invoice-root ${paperClass} relative z-10 flex max-h-[95vh] w-full max-w-5xl flex-col rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden`}
      >
        {/* Top Action Toolbar (Hidden when printing) */}
        <div className="no-print flex flex-col gap-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className="font-mono text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                {invoice.invoiceNumber}
              </span>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                · {invoice.status.charAt(0).toUpperCase() + invoice.status.slice(1)}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {invoice.status === 'finalized' && invoice.balanceDue > 0 && onRecordPayment && (
                <button
                  type="button"
                  onClick={() => onRecordPayment(invoice)}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
                >
                  <CreditCard className="h-3.5 w-3.5" />
                  Payment
                </button>
              )}
              {invoice.status === 'finalized' && onCreateReturn && (
                <button
                  type="button"
                  onClick={() => onCreateReturn(invoice)}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Return
                </button>
              )}
              {invoice.status === 'finalized' && linkedReturns.length === 0 && onCancel && (
                <button
                  type="button"
                  onClick={() => onCancel(invoice)}
                  className="inline-flex items-center gap-1 rounded-lg border border-red-200 dark:border-red-900/60 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                >
                  <Ban className="h-3.5 w-3.5" />
                  Cancel
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowAudit((v) => !v)}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
              >
                <History className="h-3.5 w-3.5" />
                Audit ({auditEntries.length})
              </button>
              <button
                type="button"
                onClick={() => setShowWhatsApp(true)}
                className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 px-2.5 py-1.5 text-xs font-medium text-white cursor-pointer"
              >
                <MessageCircle className="h-3.5 w-3.5" />
                WhatsApp
              </button>
              <button
                type="button"
                onClick={handleDownloadPdf}
                disabled={isGeneratingPdf}
                className="inline-flex items-center gap-1 rounded-lg border border-blue-700 dark:border-blue-500 bg-blue-50 dark:bg-blue-950/60 px-2.5 py-1.5 text-xs font-medium text-blue-800 dark:text-blue-200 hover:bg-blue-100 dark:hover:bg-blue-900/60 cursor-pointer disabled:opacity-60"
              >
                {isGeneratingPdf ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Download className="h-3.5 w-3.5" />
                )}
                PDF
              </button>
              <button
                type="button"
                onClick={() => printCurrentDocument(paperSize)}
                className="inline-flex items-center gap-1 rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 px-3 py-1.5 text-xs font-medium text-white cursor-pointer"
              >
                <Printer className="h-3.5 w-3.5" />
                Print
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close preview"
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Template / Paper / Copy selectors */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={docType}
                onChange={(e) => setDocType(e.target.value as DocumentType)}
                aria-label="Document type"
                className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-[11px] font-medium"
              >
                {PREVIEW_DOC_TYPES.map((dt) => (
                  <option key={dt} value={dt}>
                    {DOCUMENT_TYPE_LABELS[dt]}
                  </option>
                ))}
              </select>
              <select
                value={paperSize}
                onChange={(e) => setPaperSize(e.target.value as PrintPaperSize)}
                aria-label="Paper size"
                className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-[11px] font-medium"
              >
                <option value="a4">A4 Sheet</option>
                <option value="a5">A5 Sheet</option>
                <option value="thermal_80">80mm Thermal</option>
                <option value="thermal_58">58mm Thermal</option>
              </select>
              <select
                value={copyLabel}
                onChange={(e) => setCopyLabel(e.target.value as PrintCopyLabel)}
                aria-label="Print copy label"
                className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-[11px] font-medium"
              >
                <option value="ORIGINAL FOR RECIPIENT">Original Copy</option>
                <option value="DUPLICATE FOR TRANSPORTER">Duplicate Copy</option>
                <option value="TRIPLICATE FOR SUPPLIER">Triplicate Copy</option>
                <option value="">No Copy Label</option>
              </select>
            </div>
            <button
              type="button"
              onClick={() => {
                onClose();
                setActiveModule('settings');
              }}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-700 dark:text-blue-400 hover:underline cursor-pointer"
            >
              <Settings2 className="h-3 w-3" />
              Customize template
            </button>
          </div>
        </div>

        {/* Printable Invoice Canvas */}
        <div className="overflow-y-auto bg-white text-slate-900">
          {!isThermal && (
            <div className="h-1.5 w-full" style={{ backgroundColor: invoiceSettings.headerColor }} />
          )}

          {isThermal ? (
            /* Thermal Receipt Layout (80mm / 58mm) */
            <div className="p-4 font-mono text-[11px] leading-snug space-y-2.5 text-slate-900">
              <div className="text-center space-y-0.5">
                {invoiceSettings.logoDataUrl && (
                  <img
                    src={invoiceSettings.logoDataUrl}
                    alt="Logo"
                    className="h-9 mx-auto mb-1 object-contain"
                  />
                )}
                <p className="font-bold text-xs">{identity.name}</p>
                {identity.address && <p className="text-[10px] text-slate-600">{identity.address}</p>}
                {identity.phone && <p className="text-[10px]">Ph: {identity.phone}</p>}
                {invoice.mode === 'gst' && identity.gstin && (
                  <p className="text-[10px] font-semibold">GSTIN: {identity.gstin}</p>
                )}
              </div>

              <div className="border-y border-dashed border-slate-400 py-1.5 text-center">
                <p className="font-bold text-xs">{title}</p>
                {copyLabel && <p className="text-[9px] text-slate-600">{copyLabel}</p>}
              </div>

              <div className="text-[10px] space-y-0.5">
                <p>No: {invoice.invoiceNumber}</p>
                <p>Date: {formatDate(invoice.invoiceDate)} · FY {invoice.financialYear}</p>
                <p>Cust: {invoice.customerName}</p>
                {invoice.customerPhone && <p>Ph: {invoice.customerPhone}</p>}
              </div>

              <div className="border-t border-dashed border-slate-400 pt-2 space-y-1.5">
                {invoice.items.map((item) => (
                  <div key={item.lineId} className="text-[10px]">
                    <p className="font-semibold">{item.productName}</p>
                    <div className="flex justify-between tabular-nums">
                      <span>
                        {formatNumber(item.quantity)} {item.selectedUnit} × {item.unitPrice.toFixed(2)}
                      </span>
                      <span>{item.lineTotal.toFixed(2)}</span>
                    </div>
                  </div>
                ))}
              </div>

              <div className="border-t border-dashed border-slate-400 pt-2 space-y-0.5 text-[10px] tabular-nums">
                <div className="flex justify-between">
                  <span>Taxable</span>
                  <span>{formatINR(invoice.totals.taxableSubtotal)}</span>
                </div>
                {showGstColumns && (
                  invoice.totals.isInterState ? (
                    <div className="flex justify-between">
                      <span>IGST</span>
                      <span>{formatINR(invoice.totals.igstTotal)}</span>
                    </div>
                  ) : (
                    <>
                      <div className="flex justify-between">
                        <span>CGST</span>
                        <span>{formatINR(invoice.totals.cgstTotal)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span>SGST</span>
                        <span>{formatINR(invoice.totals.sgstTotal)}</span>
                      </div>
                    </>
                  )
                )}
                {invoice.totals.roundOff !== 0 && (
                  <div className="flex justify-between">
                    <span>Round-off</span>
                    <span>{formatINR(invoice.totals.roundOff)}</span>
                  </div>
                )}
                <div className="flex justify-between font-bold text-xs border-t border-slate-400 pt-1">
                  <span>TOTAL</span>
                  <span>{formatINR(invoice.totals.grandTotal)}</span>
                </div>
                <div className="flex justify-between">
                  <span>Paid</span>
                  <span>{formatINR(invoice.amountPaid)}</span>
                </div>
                <div className="flex justify-between font-bold">
                  <span>Balance</span>
                  <span>{formatINR(invoice.balanceDue)}</span>
                </div>
              </div>

              {qrDataUrl && (
                <div className="pt-2 text-center">
                  <img src={qrDataUrl} alt="UPI QR" className="h-24 w-24 mx-auto border border-slate-200 p-0.5" />
                  <p className="text-[9px] mt-1">Scan to pay · {invoiceSettings.upiId}</p>
                </div>
              )}

              <p className="text-center text-[10px] border-t border-dashed border-slate-400 pt-2">
                Thank you for your business!
              </p>
            </div>
          ) : (
            /* A4 / A5 Sheet Layout */
            <div className="p-6 sm:p-8 space-y-6">
              {invoice.status === 'cancelled' && (
                <div className="rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800">
                  <strong>CANCELLED INVOICE</strong> — Cancelled on {formatDateTime(invoice.cancelledAt)} by{' '}
                  {invoice.cancelledBy}. Reason: {invoice.cancellationReason}
                </div>
              )}
              {invoice.status === 'draft' && (
                <div className="no-print rounded-lg border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs text-amber-800">
                  Draft preview — stock has not been deducted and this document is not finalized.
                </div>
              )}

              {/* Letterhead */}
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b border-slate-300 pb-5">
                <div className="flex items-start gap-3.5">
                  {invoiceSettings.logoDataUrl && (
                    <img
                      src={invoiceSettings.logoDataUrl}
                      alt="Business logo"
                      className="h-14 w-14 object-contain rounded border border-slate-200 shrink-0"
                    />
                  )}
                  <div>
                    <h2 className="text-xl font-bold tracking-tight text-slate-900">
                      {identity.name}
                    </h2>
                    {identity.address && (
                      <p className="mt-1 text-xs text-slate-600 max-w-md">{identity.address}</p>
                    )}
                    <p className="mt-1 text-xs text-slate-600 font-mono">
                      Phone: {identity.phone || '—'}
                      {identity.email ? ` · ${identity.email}` : ''}
                    </p>
                    {invoice.mode === 'gst' && identity.gstin && (
                      <p className="mt-1 text-xs font-mono font-semibold text-slate-900">
                        GSTIN: {identity.gstin}
                        {identity.pan ? ` · PAN: ${identity.pan}` : ''}
                      </p>
                    )}
                  </div>
                </div>

                <div className="sm:text-right">
                  <p
                    className="text-sm font-bold uppercase tracking-wide"
                    style={{ color: invoiceSettings.headerColor }}
                  >
                    {title}
                  </p>
                  {copyLabel && (
                    <p className="text-[10px] font-medium text-slate-500 mt-0.5">{copyLabel}</p>
                  )}
                  <p className="mt-1 font-mono text-sm font-semibold text-slate-900">
                    {invoice.invoiceNumber}
                  </p>
                  <p className="mt-1 text-xs text-slate-600 tabular-nums">
                    Date: {formatDate(invoice.invoiceDate)}
                  </p>
                  <p className="text-xs text-slate-600 tabular-nums">
                    FY: {invoice.financialYear} · Branch: {invoice.shopName}
                  </p>
                </div>
              </div>

              {/* Parties */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 text-xs">
                <div>
                  <p className="font-semibold uppercase tracking-wide text-slate-500 mb-1">Bill To</p>
                  <p className="text-sm font-semibold text-slate-900">{invoice.customerName}</p>
                  {invoice.billingAddress && (
                    <p className="mt-1 text-slate-600 whitespace-pre-line">{invoice.billingAddress}</p>
                  )}
                  <p className="mt-1 font-mono text-slate-700">Phone: {invoice.customerPhone || '—'}</p>
                  {invoice.mode === 'gst' && (
                    <p className="font-mono text-slate-800">
                      GSTIN: {invoice.customerGstin || 'Unregistered'}
                    </p>
                  )}
                </div>
                <div>
                  <p className="font-semibold uppercase tracking-wide text-slate-500 mb-1">
                    Ship To &amp; Place of Supply
                  </p>
                  <p className="text-slate-700 whitespace-pre-line">
                    {invoice.shippingAddress || invoice.billingAddress || 'Same as billing address'}
                  </p>
                  <p className="mt-2 text-slate-800">
                    <span className="font-medium">Place of Supply:</span> {invoice.placeOfSupply}
                  </p>
                  {showGstColumns && (
                    <p className="text-slate-600">
                      Tax Type: {invoice.totals.isInterState ? 'Inter-State (IGST)' : 'Intra-State (CGST + SGST)'}
                    </p>
                  )}
                </div>
              </div>

              {/* Items Table */}
              <div className="overflow-x-auto border border-slate-300 rounded-md">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="text-white" style={{ backgroundColor: invoiceSettings.headerColor }}>
                    <tr>
                      <th className="py-2 px-2.5">#</th>
                      <th className="py-2 px-2.5">
                        Item{invoiceSettings.showHsnColumn ? ' & HSN' : ''}
                      </th>
                      <th className="py-2 px-2.5 text-right">Qty</th>
                      <th className="py-2 px-2.5 text-right">Rate (₹)</th>
                      {invoiceSettings.showDiscountColumn && (
                        <th className="py-2 px-2.5 text-right">Disc (₹)</th>
                      )}
                      {showGstColumns && (
                        <>
                          <th className="py-2 px-2.5 text-right">Taxable</th>
                          <th className="py-2 px-2.5 text-right">GST</th>
                        </>
                      )}
                      <th className="py-2 px-2.5 text-right">Amount (₹)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {invoice.items.map((item, idx) => (
                      <tr key={item.lineId}>
                        <td className="py-2 px-2.5 font-mono tabular-nums text-slate-500">{idx + 1}</td>
                        <td className="py-2 px-2.5">
                          <p className="font-medium text-slate-900">{item.productName}</p>
                          <p className="font-mono text-[11px] text-slate-500">
                            {item.sku}
                            {invoiceSettings.showHsnColumn && item.hsnCode ? ` · HSN ${item.hsnCode}` : ''}
                            {item.conversionFactor !== 1
                              ? ` · 1 ${item.selectedUnit} = ${item.conversionFactor} ${item.baseUnit}`
                              : ''}
                          </p>
                        </td>
                        <td className="py-2 px-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                          {formatNumber(item.quantity)} {item.selectedUnit}
                        </td>
                        <td className="py-2 px-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                          {item.unitPrice.toFixed(2)}
                        </td>
                        {invoiceSettings.showDiscountColumn && (
                          <td className="py-2 px-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                            {item.discountAmount.toFixed(2)}
                          </td>
                        )}
                        {showGstColumns && (
                          <>
                            <td className="py-2 px-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                              {item.taxableAmount.toFixed(2)}
                            </td>
                            <td className="py-2 px-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                              {item.gstRate}% ({item.totalTaxAmount.toFixed(2)})
                            </td>
                          </>
                        )}
                        <td className="py-2 px-2.5 text-right font-mono tabular-nums font-medium whitespace-nowrap">
                          {item.lineTotal.toFixed(2)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Bottom Summary Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-6 items-start">
                <div className="sm:col-span-7 space-y-4">
                  <div>
                    <p className="text-[11px] uppercase tracking-wide text-slate-500 font-semibold">
                      Amount in Words
                    </p>
                    <p className="mt-1 text-xs font-medium text-slate-900">
                      {amountInWordsINR(invoice.totals.grandTotal)}
                    </p>
                  </div>

                  {showGstColumns && invoice.hsnSummary.length > 0 && (
                    <div className="border border-slate-200 rounded-md overflow-hidden">
                      <table className="w-full text-[11px] text-left border-collapse">
                        <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                          <tr>
                            <th className="py-1.5 px-2.5">HSN</th>
                            <th className="py-1.5 px-2.5 text-right">GST%</th>
                            <th className="py-1.5 px-2.5 text-right">Taxable</th>
                            {invoice.totals.isInterState ? (
                              <th className="py-1.5 px-2.5 text-right">IGST</th>
                            ) : (
                              <>
                                <th className="py-1.5 px-2.5 text-right">CGST</th>
                                <th className="py-1.5 px-2.5 text-right">SGST</th>
                              </>
                            )}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                          {invoice.hsnSummary.map((h) => (
                            <tr key={`${h.hsnCode}_${h.gstRate}`}>
                              <td className="py-1.5 px-2.5">{h.hsnCode}</td>
                              <td className="py-1.5 px-2.5 text-right">{h.gstRate}%</td>
                              <td className="py-1.5 px-2.5 text-right">{h.taxableAmount.toFixed(2)}</td>
                              {invoice.totals.isInterState ? (
                                <td className="py-1.5 px-2.5 text-right">{h.igstAmount.toFixed(2)}</td>
                              ) : (
                                <>
                                  <td className="py-1.5 px-2.5 text-right">{h.cgstAmount.toFixed(2)}</td>
                                  <td className="py-1.5 px-2.5 text-right">{h.sgstAmount.toFixed(2)}</td>
                                </>
                              )}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {(invoiceSettings.bankName || invoiceSettings.accountNumber || invoiceSettings.upiId || qrDataUrl) && (
                    <div className="flex items-start justify-between gap-4 rounded-md border border-slate-200 bg-slate-50/60 p-3 text-[11px]">
                      <div className="space-y-0.5 text-slate-700">
                        <p className="font-semibold uppercase tracking-wide text-slate-500 text-[10px] mb-1">
                          Bank &amp; UPI Payment Details
                        </p>
                        {invoiceSettings.bankName && <p>Bank: {invoiceSettings.bankName}</p>}
                        {invoiceSettings.accountName && <p>A/c Name: {invoiceSettings.accountName}</p>}
                        {invoiceSettings.accountNumber && (
                          <p className="font-mono">A/c No: {invoiceSettings.accountNumber}</p>
                        )}
                        {invoiceSettings.ifscCode && (
                          <p className="font-mono">IFSC: {invoiceSettings.ifscCode}</p>
                        )}
                        {invoiceSettings.upiId && (
                          <p className="font-mono font-semibold">UPI: {invoiceSettings.upiId}</p>
                        )}
                      </div>
                      {qrDataUrl && (
                        <div className="text-center shrink-0">
                          <img
                            src={qrDataUrl}
                            alt="UPI QR code"
                            className="h-20 w-20 rounded border border-slate-200 bg-white p-0.5"
                          />
                          <p className="text-[9px] text-slate-500 mt-0.5">Scan to pay</p>
                        </div>
                      )}
                    </div>
                  )}

                  {invoice.payments.length > 0 && (
                    <div className="text-xs">
                      <p className="font-semibold text-slate-700 mb-1">Payments recorded</p>
                      <ul className="space-y-1 text-slate-600">
                        {invoice.payments.map((p) => (
                          <li key={p.id} className="font-mono tabular-nums">
                            {formatDate(p.paidAt)} · {p.method.replace('_', ' ').toUpperCase()} ·{' '}
                            {formatINR(p.amount)}
                            {p.reference ? ` · Ref: ${p.reference}` : ''}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {linkedReturns.length > 0 && (
                    <div className="text-xs rounded-md border border-amber-200 bg-amber-50 p-3 text-amber-900">
                      <p className="font-semibold mb-1">Sales returns / credit notes</p>
                      <ul className="space-y-1 font-mono tabular-nums">
                        {linkedReturns.map((ret) => (
                          <li key={ret.id}>
                            {ret.returnNumber} · {formatDate(ret.returnDate)} · -{formatINR(ret.totalRefundAmount)} ({ret.reason})
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>

                <div className="sm:col-span-5 rounded-md border border-slate-300 p-4 text-xs space-y-2">
                  <div className="flex justify-between">
                    <span className="text-slate-600">Gross subtotal</span>
                    <span className="font-mono tabular-nums">{formatINR(invoice.totals.grossSubtotal)}</span>
                  </div>
                  {invoice.totals.totalDiscount > 0 && (
                    <div className="flex justify-between text-emerald-700">
                      <span>Total discount</span>
                      <span className="font-mono tabular-nums">-{formatINR(invoice.totals.totalDiscount)}</span>
                    </div>
                  )}
                  <div className="flex justify-between">
                    <span className="text-slate-600">Taxable value</span>
                    <span className="font-mono tabular-nums">{formatINR(invoice.totals.taxableSubtotal)}</span>
                  </div>
                  {showGstColumns && !invoice.totals.isInterState && (
                    <>
                      <div className="flex justify-between">
                        <span className="text-slate-600">CGST</span>
                        <span className="font-mono tabular-nums">{formatINR(invoice.totals.cgstTotal)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-600">SGST</span>
                        <span className="font-mono tabular-nums">{formatINR(invoice.totals.sgstTotal)}</span>
                      </div>
                    </>
                  )}
                  {showGstColumns && invoice.totals.isInterState && (
                    <div className="flex justify-between">
                      <span className="text-slate-600">IGST</span>
                      <span className="font-mono tabular-nums">{formatINR(invoice.totals.igstTotal)}</span>
                    </div>
                  )}
                  {invoice.totals.freightCharge > 0 && (
                    <div className="flex justify-between">
                      <span className="text-slate-600">Freight charges</span>
                      <span className="font-mono tabular-nums">{formatINR(invoice.totals.freightCharge)}</span>
                    </div>
                  )}
                  {invoice.totals.packingCharge > 0 && (
                    <div className="flex justify-between">
                      <span className="text-slate-600">Packing charges</span>
                      <span className="font-mono tabular-nums">{formatINR(invoice.totals.packingCharge)}</span>
                    </div>
                  )}
                  {invoice.totals.roundOff !== 0 && (
                    <div className="flex justify-between">
                      <span className="text-slate-600">Round-off</span>
                      <span className="font-mono tabular-nums">
                        {invoice.totals.roundOff > 0 ? '+' : ''}
                        {formatINR(invoice.totals.roundOff)}
                      </span>
                    </div>
                  )}
                  <div
                    className="flex justify-between border-t border-slate-300 pt-2 text-sm font-bold"
                    style={{ color: invoiceSettings.headerColor }}
                  >
                    <span>Grand Total</span>
                    <span className="font-mono tabular-nums">{formatINR(invoice.totals.grandTotal)}</span>
                  </div>
                  {(invoice.returnedAmount ?? 0) > 0 && (
                    <>
                      <div className="flex justify-between text-amber-800">
                        <span>Less: Sales Returns</span>
                        <span className="font-mono tabular-nums">-{formatINR(invoice.returnedAmount)}</span>
                      </div>
                      <div className="flex justify-between font-medium">
                        <span>Net Payable</span>
                        <span className="font-mono tabular-nums">{formatINR(netPayable)}</span>
                      </div>
                    </>
                  )}
                  <div className="flex justify-between border-t border-slate-200 pt-2 text-emerald-800">
                    <span>Amount Paid</span>
                    <span className="font-mono tabular-nums">{formatINR(invoice.amountPaid)}</span>
                  </div>
                  <div className="flex justify-between font-semibold text-slate-900">
                    <span>Balance Due</span>
                    <span className="font-mono tabular-nums">{formatINR(invoice.balanceDue)}</span>
                  </div>
                </div>
              </div>

              {invoice.mode === 'non_gst' && (
                <p className="text-[11px] text-slate-500 border-t border-slate-200 pt-3">
                  Note: Issued in Non-GST mode — not a GST Tax Invoice.
                </p>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 items-end border-t border-slate-200 pt-5 text-xs text-slate-600">
                <div>
                  {invoiceSettings.termsAndConditions.trim() && (
                    <>
                      <p className="font-semibold text-[10px] uppercase tracking-wide text-slate-500 mb-1">
                        Terms &amp; Conditions
                      </p>
                      <p className="text-[10px] whitespace-pre-line leading-relaxed">
                        {invoiceSettings.termsAndConditions}
                      </p>
                    </>
                  )}
                  <p className="mt-2 text-[10px] text-slate-400">Prepared by: {invoice.createdBy}</p>
                </div>
                <div className="sm:text-right">
                  <p className="font-semibold text-slate-800">For {identity.name}</p>
                  <p className="mt-10 text-[11px] text-slate-500">
                    {invoiceSettings.signatureLabel || 'Authorised Signatory'}
                  </p>
                </div>
              </div>

              {/* Audit Timeline (Screen Only) */}
              {showAudit && (
                <div className="no-print border-t border-slate-200 pt-5">
                  <h3 className="text-sm font-semibold text-slate-900 mb-3">Audit history</h3>
                  {auditEntries.length === 0 ? (
                    <p className="text-xs text-slate-500">No audit entries recorded yet.</p>
                  ) : (
                    <ol className="space-y-2.5 text-xs">
                      {auditEntries.map((entry) => (
                        <li key={entry.id} className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold text-slate-900 capitalize">
                              {entry.action.replace(/_/g, ' ')}
                            </span>
                            <span className="font-mono text-[11px] text-slate-500">
                              {formatDateTime(entry.timestamp)} · {entry.actorName}
                            </span>
                          </div>
                          <p className="mt-1 text-slate-600">{entry.details}</p>
                        </li>
                      ))}
                    </ol>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      <WhatsAppReminderModal
        isOpen={showWhatsApp}
        onClose={() => setShowWhatsApp(false)}
        title={`Share ${title} via WhatsApp`}
        partyName={invoice.customerName}
        phone={invoice.customerPhone}
        defaultMessage={waMessage}
      />
    </div>
  );
}
