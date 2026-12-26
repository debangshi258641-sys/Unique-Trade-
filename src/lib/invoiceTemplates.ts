import QRCode from 'qrcode';
import type {
  BusinessProfile,
  DocumentType,
  Invoice,
  InvoiceTemplateSettings,
  PrintPaperSize,
} from '@/src/types/erp';

export const INVOICE_SETTINGS_STORAGE_KEY = 'tradenova_invoice_template_settings_v1';

export const DEFAULT_INVOICE_TEMPLATE_SETTINGS: InvoiceTemplateSettings = {
  logoDataUrl: '',
  businessName: '',
  address: '',
  phone: '',
  email: '',
  gstin: '',
  defaultTitle: 'TAX INVOICE',
  headerColor: '#1e40af',
  fontSize: 'md',
  paperSize: 'a4',
  showDiscountColumn: true,
  showHsnColumn: true,
  showUpiQr: true,
  bankName: '',
  accountName: '',
  accountNumber: '',
  ifscCode: '',
  branchName: '',
  upiId: '',
  upiPayeeName: '',
  termsAndConditions: [
    '1. Goods once sold will not be taken back or exchanged without prior approval.',
    '2. Interest @ 18% p.a. will be charged on overdue invoices beyond credit period.',
    '3. Subject to local jurisdiction only.',
  ].join('\n'),
  signatureLabel: 'Authorised Signatory',
  whatsappTemplate: [
    'Dear {{customerName}},',
    '',
    'Please find your invoice details from *{{businessName}}*:',
    'Invoice No: *{{invoiceNumber}}*',
    'Date: {{invoiceDate}}',
    'Grand Total: *{{grandTotal}}*',
    'Balance Due: *{{balanceDue}}*',
    '',
    'Thank you for your business!',
  ].join('\n'),
};

export const DOCUMENT_TYPE_LABELS: Record<DocumentType, string> = {
  tax_invoice: 'TAX INVOICE',
  non_gst_invoice: 'INVOICE (NON-GST)',
  bill_of_supply: 'BILL OF SUPPLY',
  proforma: 'PROFORMA INVOICE',
  quotation: 'QUOTATION',
  purchase_invoice: 'PURCHASE INVOICE',
  credit_note: 'CREDIT NOTE',
  debit_note: 'DEBIT NOTE',
  payment_receipt: 'PAYMENT RECEIPT',
  delivery_challan: 'DELIVERY CHALLAN',
};

export const PAPER_SIZE_META: Record<
  PrintPaperSize,
  { label: string; cssSize: string; widthMm: number; isThermal: boolean }
> = {
  a4: { label: 'A4 (210 × 297 mm)', cssSize: 'A4 portrait', widthMm: 210, isThermal: false },
  a5: { label: 'A5 (148 × 210 mm)', cssSize: 'A5 portrait', widthMm: 148, isThermal: false },
  thermal_80: { label: '80mm Thermal', cssSize: '80mm auto', widthMm: 80, isThermal: true },
  thermal_58: { label: '58mm Thermal', cssSize: '58mm auto', widthMm: 58, isThermal: true },
};

export function loadInvoiceTemplateSettings(): InvoiceTemplateSettings {
  if (typeof window === 'undefined') return { ...DEFAULT_INVOICE_TEMPLATE_SETTINGS };
  try {
    const raw = window.localStorage.getItem(INVOICE_SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_INVOICE_TEMPLATE_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<InvoiceTemplateSettings>;
    return {
      ...DEFAULT_INVOICE_TEMPLATE_SETTINGS,
      ...parsed,
    };
  } catch {
    return { ...DEFAULT_INVOICE_TEMPLATE_SETTINGS };
  }
}

export function saveInvoiceTemplateSettings(settings: InvoiceTemplateSettings): void {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(INVOICE_SETTINGS_STORAGE_KEY, JSON.stringify(settings));
}

export function resolveEffectiveDocumentTitle(
  docType: DocumentType,
  settings: InvoiceTemplateSettings
): string {
  if (docType === 'tax_invoice' && settings.defaultTitle.trim()) {
    return settings.defaultTitle.trim().toUpperCase();
  }
  return DOCUMENT_TYPE_LABELS[docType] || 'TAX INVOICE';
}

export function buildInvoicePdfFilename(invoiceNumber: string): string {
  const safe = (invoiceNumber || 'Draft')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `TradeNova-Invoice-${safe || 'Draft'}.pdf`;
}

/**
 * Formats INR for standard embedded PDF fonts (Helvetica) where U+20B9 (₹) lacks a glyph.
 * Uses Indian numbering grouping (en-IN) so PDFs remain 100% legible offline with zero CDN fonts.
 */
export function formatPdfINR(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  const abs = Math.abs(safe).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${safe < 0 ? '-' : ''}Rs. ${abs}`;
}

export function hexToRgb(hex: string): [number, number, number] {
  const clean = (hex || '#1e40af').replace('#', '').trim();
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return [30, 64, 175];
  return [
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16),
  ];
}

export function buildUpiPaymentUri(params: {
  upiId: string;
  payeeName: string;
  amount?: number;
  note?: string;
}): string | null {
  const pa = (params.upiId || '').trim();
  if (!pa || !pa.includes('@')) return null;
  const q = new URLSearchParams();
  q.set('pa', pa);
  q.set('pn', (params.payeeName || 'TradeNova ERP').trim().slice(0, 60));
  if (params.amount && Number.isFinite(params.amount) && params.amount > 0) {
    q.set('am', params.amount.toFixed(2));
  }
  q.set('cu', 'INR');
  if (params.note?.trim()) {
    q.set('tn', params.note.trim().slice(0, 50));
  }
  return `upi://pay?${q.toString()}`;
}

/**
 * Generates an offline PNG data URL for a UPI QR code using the local `qrcode` package.
 * Zero external API calls or internet access required.
 */
export async function generateUpiQrDataUrl(uri: string, widthPx = 160): Promise<string | null> {
  if (!uri) return null;
  try {
    return await QRCode.toDataURL(uri, {
      errorCorrectionLevel: 'M',
      margin: 1,
      width: widthPx,
      color: { dark: '#0f172a', light: '#ffffff' },
    });
  } catch {
    return null;
  }
}

export function resolveBusinessIdentity(
  profile: BusinessProfile | null,
  settings: InvoiceTemplateSettings,
  shopOverride?: { address?: string; city?: string; state?: string; pincode?: string; phone?: string; gstin?: string }
) {
  const fallbackAddress = [
    shopOverride?.address || profile?.address,
    shopOverride?.city || profile?.city,
    shopOverride?.state || profile?.state,
    shopOverride?.pincode || profile?.pincode,
  ]
    .filter(Boolean)
    .join(', ');

  return {
    name:
      settings.businessName.trim() ||
      profile?.legalName ||
      profile?.tradeName ||
      'TradeNova ERP',
    tradeName: profile?.tradeName || '',
    address: settings.address.trim() || fallbackAddress,
    phone: settings.phone.trim() || shopOverride?.phone || profile?.phone || '',
    email: settings.email.trim() || profile?.email || '',
    gstin: settings.gstin.trim() || shopOverride?.gstin || profile?.gstin || '',
    pan: profile?.pan || '',
  };
}

export function buildInvoiceWhatsAppMessage(params: {
  invoice: Invoice;
  businessName: string;
  template?: string;
  upiId?: string;
}): string {
  const tpl = params.template?.trim() || DEFAULT_INVOICE_TEMPLATE_SETTINGS.whatsappTemplate;
  const gt = formatPdfINR(params.invoice.totals.grandTotal).replace('Rs. ', '₹');
  const due = formatPdfINR(params.invoice.balanceDue).replace('Rs. ', '₹');
  const paid = formatPdfINR(params.invoice.amountPaid).replace('Rs. ', '₹');

  let msg = tpl
    .replace(/\{\{customerName\}\}/g, params.invoice.customerName)
    .replace(/\{\{businessName\}\}/g, params.businessName)
    .replace(/\{\{invoiceNumber\}\}/g, params.invoice.invoiceNumber)
    .replace(/\{\{invoiceDate\}\}/g, params.invoice.invoiceDate)
    .replace(/\{\{grandTotal\}\}/g, gt)
    .replace(/\{\{amountPaid\}\}/g, paid)
    .replace(/\{\{balanceDue\}\}/g, due);

  if (params.upiId?.trim() && params.invoice.balanceDue > 0) {
    msg += `\n\nUPI ID for payment: ${params.upiId.trim()}`;
  }
  return msg;
}
