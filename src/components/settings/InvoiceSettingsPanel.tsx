import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Download,
  Image as ImageIcon,
  Printer,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { useApp } from '@/src/contexts/AppContext';
import {
  DEFAULT_INVOICE_TEMPLATE_SETTINGS,
  PAPER_SIZE_META,
  buildUpiPaymentUri,
  generateUpiQrDataUrl,
  resolveBusinessIdentity,
} from '@/src/lib/invoiceTemplates';
import { generateTestPagePdf } from '@/src/lib/pdfGenerator';
import { getActivePrintAdapter, printCurrentDocument } from '@/src/lib/printAdapter';
import { useToast } from '@/src/components/ui/ToastProvider';
import type { InvoiceTemplateSettings, PrintPaperSize } from '@/src/types/erp';

const COLOR_PRESETS = ['#1e40af', '#0f172a', '#047857', '#7c2d12', '#6d28d9', '#be123c'];

export function InvoiceSettingsPanel() {
  const { businessProfile, invoiceSettings, updateInvoiceSettings } = useApp();
  const toast = useToast();
  const [draft, setDraft] = useState<InvoiceTemplateSettings>(invoiceSettings);
  const [qrPreview, setQrPreview] = useState<string | null>(null);
  const [savedFlag, setSavedFlag] = useState(false);
  const logoInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setDraft(invoiceSettings);
  }, [invoiceSettings]);

  useEffect(() => {
    let active = true;
    const uri =
      draft.showUpiQr && draft.upiId.trim()
        ? buildUpiPaymentUri({
            upiId: draft.upiId,
            payeeName: draft.upiPayeeName || draft.businessName || businessProfile?.tradeName || 'TradeNova ERP',
            amount: 100,
            note: 'Sample Test',
          })
        : null;
    if (!uri) {
      setQrPreview(null);
      return;
    }
    void generateUpiQrDataUrl(uri, 128).then((url) => {
      if (active) setQrPreview(url);
    });
    return () => {
      active = false;
    };
  }, [draft.showUpiQr, draft.upiId, draft.upiPayeeName, draft.businessName, businessProfile?.tradeName]);

  const setField = <K extends keyof InvoiceTemplateSettings>(key: K, val: InvoiceTemplateSettings[K]) => {
    setDraft((prev) => ({ ...prev, [key]: val }));
    setSavedFlag(false);
  };

  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      toast.error('Invalid file', 'Please select a PNG or JPEG image for the business logo.');
      return;
    }
    if (file.size > 450 * 1024) {
      toast.error('Logo too large', 'Keep the logo image under 450 KB for fast offline PDF embedding.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setField('logoDataUrl', reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSave = () => {
    updateInvoiceSettings(draft);
    setSavedFlag(true);
    toast.success('Template saved', 'Invoice PDF, print, and WhatsApp settings updated locally.');
  };

  const handleReset = () => {
    setDraft({ ...DEFAULT_INVOICE_TEMPLATE_SETTINGS });
    updateInvoiceSettings({ ...DEFAULT_INVOICE_TEMPLATE_SETTINGS });
    toast.info('Reset complete', 'Invoice template restored to default settings.');
  };

  const handleTestPdf = () => {
    const filename = generateTestPagePdf(businessProfile, draft);
    toast.success('Test PDF downloaded', filename);
  };

  const identity = resolveBusinessIdentity(businessProfile, draft);
  const printAdapter = getActivePrintAdapter();

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Form Controls */}
        <div className="xl:col-span-7 space-y-5">
          {/* Identity & Logo */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
                  Letterhead &amp; Business Logo
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Optional overrides; blank fields automatically inherit your Business Profile.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <input
                  ref={logoInputRef}
                  type="file"
                  accept="image/png,image/jpeg"
                  onChange={handleLogoUpload}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => logoInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer"
                >
                  <ImageIcon className="h-3.5 w-3.5" />
                  {draft.logoDataUrl ? 'Change logo' : 'Upload logo'}
                </button>
                {draft.logoDataUrl && (
                  <button
                    type="button"
                    onClick={() => setField('logoDataUrl', '')}
                    aria-label="Remove logo"
                    className="rounded-lg p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Business name override</label>
                <input
                  type="text"
                  value={draft.businessName}
                  onChange={(e) => setField('businessName', e.target.value)}
                  placeholder={businessProfile?.legalName || 'Inherited from Business Profile'}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs focus:border-blue-600 focus:outline-none"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Default invoice title</label>
                <input
                  type="text"
                  value={draft.defaultTitle}
                  onChange={(e) => setField('defaultTitle', e.target.value)}
                  placeholder="TAX INVOICE"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs focus:border-blue-600 focus:outline-none"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">GSTIN override</label>
                <input
                  type="text"
                  value={draft.gstin}
                  onChange={(e) => setField('gstin', e.target.value.toUpperCase())}
                  placeholder={businessProfile?.gstin || 'Optional'}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono focus:border-blue-600 focus:outline-none"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Phone override</label>
                <input
                  type="tel"
                  value={draft.phone}
                  onChange={(e) => setField('phone', e.target.value)}
                  placeholder={businessProfile?.phone || 'Optional'}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono focus:border-blue-600 focus:outline-none"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Email override</label>
                <input
                  type="email"
                  value={draft.email}
                  onChange={(e) => setField('email', e.target.value)}
                  placeholder={businessProfile?.email || 'Optional'}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs focus:border-blue-600 focus:outline-none"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Address override</label>
                <input
                  type="text"
                  value={draft.address}
                  onChange={(e) => setField('address', e.target.value)}
                  placeholder="Inherited from shop / business profile"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs focus:border-blue-600 focus:outline-none"
                />
              </div>
            </div>
          </div>

          {/* Layout & Style */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
              Layout, Paper Size &amp; Columns
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Default paper size</label>
                <select
                  value={draft.paperSize}
                  onChange={(e) => setField('paperSize', e.target.value as PrintPaperSize)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs focus:border-blue-600 focus:outline-none"
                >
                  {(Object.keys(PAPER_SIZE_META) as PrintPaperSize[]).map((sz) => (
                    <option key={sz} value={sz}>
                      {PAPER_SIZE_META[sz].label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Font scale</label>
                <select
                  value={draft.fontSize}
                  onChange={(e) => setField('fontSize', e.target.value as InvoiceTemplateSettings['fontSize'])}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs focus:border-blue-600 focus:outline-none"
                >
                  <option value="sm">Compact</option>
                  <option value="md">Standard</option>
                  <option value="lg">Large</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Header accent color</label>
                <div className="flex items-center gap-1.5">
                  {COLOR_PRESETS.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      onClick={() => setField('headerColor', hex)}
                      aria-label={`Select color ${hex}`}
                      className={`h-6 w-6 rounded-full cursor-pointer border-2 ${
                        draft.headerColor.toLowerCase() === hex ? 'border-slate-900 dark:border-white scale-110' : 'border-transparent'
                      }`}
                      style={{ backgroundColor: hex }}
                    />
                  ))}
                  <input
                    type="color"
                    value={draft.headerColor}
                    onChange={(e) => setField('headerColor', e.target.value)}
                    className="h-6 w-6 rounded cursor-pointer border-0 bg-transparent"
                  />
                </div>
              </div>
            </div>

            <div className="flex flex-wrap gap-5 pt-1 text-xs">
              <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={draft.showDiscountColumn}
                  onChange={(e) => setField('showDiscountColumn', e.target.checked)}
                  className="rounded border-slate-300"
                />
                Show discount column
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={draft.showHsnColumn}
                  onChange={(e) => setField('showHsnColumn', e.target.checked)}
                  className="rounded border-slate-300"
                />
                Show HSN column (where permitted)
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={draft.showUpiQr}
                  onChange={(e) => setField('showUpiQr', e.target.checked)}
                  className="rounded border-slate-300"
                />
                Show offline UPI QR code
              </label>
            </div>
          </div>

          {/* Bank & UPI Details */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
              Bank Details &amp; UPI QR Configuration
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Bank name</label>
                <input
                  type="text"
                  value={draft.bankName}
                  onChange={(e) => setField('bankName', e.target.value)}
                  placeholder="HDFC Bank"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs focus:border-blue-600 focus:outline-none"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Account holder name</label>
                <input
                  type="text"
                  value={draft.accountName}
                  onChange={(e) => setField('accountName', e.target.value)}
                  placeholder={identity.name}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs focus:border-blue-600 focus:outline-none"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Account number</label>
                <input
                  type="text"
                  value={draft.accountNumber}
                  onChange={(e) => setField('accountNumber', e.target.value)}
                  placeholder="000000000000"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono focus:border-blue-600 focus:outline-none"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">IFSC code</label>
                <input
                  type="text"
                  value={draft.ifscCode}
                  onChange={(e) => setField('ifscCode', e.target.value.toUpperCase())}
                  placeholder="HDFC0000123"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono focus:border-blue-600 focus:outline-none"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">UPI ID (VPA)</label>
                <input
                  type="text"
                  value={draft.upiId}
                  onChange={(e) => setField('upiId', e.target.value.trim())}
                  placeholder="business@okhdfcbank"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono focus:border-blue-600 focus:outline-none"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">UPI payee name</label>
                <input
                  type="text"
                  value={draft.upiPayeeName}
                  onChange={(e) => setField('upiPayeeName', e.target.value)}
                  placeholder={identity.name}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs focus:border-blue-600 focus:outline-none"
                />
              </div>
            </div>
          </div>

          {/* Terms, Signature & WhatsApp */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4 text-xs">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
              Terms, Signature &amp; WhatsApp Message Template
            </h3>
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Terms &amp; conditions</label>
              <textarea
                rows={3}
                value={draft.termsAndConditions}
                onChange={(e) => setField('termsAndConditions', e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Signature label</label>
              <input
                type="text"
                value={draft.signatureLabel}
                onChange={(e) => setField('signatureLabel', e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                WhatsApp share template
              </label>
              <textarea
                rows={4}
                value={draft.whatsappTemplate}
                onChange={(e) => setField('whatsappTemplate', e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono text-[11px] focus:border-blue-600 focus:outline-none"
              />
              <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                Placeholders: {'{{customerName}}'}, {'{{businessName}}'}, {'{{invoiceNumber}}'}, {'{{invoiceDate}}'}, {'{{grandTotal}}'}, {'{{balanceDue}}'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={handleReset}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Restore defaults
            </button>
            <button
              type="button"
              onClick={handleSave}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 px-4 py-2 text-xs font-medium text-white cursor-pointer"
            >
              <Check className="h-3.5 w-3.5" />
              {savedFlag ? 'Saved' : 'Save invoice settings'}
            </button>
          </div>
        </div>

        {/* Live Mini Preview & Print Test */}
        <div className="xl:col-span-5 space-y-4">
          <div className="print-invoice-root rounded-xl border border-slate-200 dark:border-slate-800 bg-white text-slate-900 overflow-hidden shadow-sm">
            <div className="h-2 w-full" style={{ backgroundColor: draft.headerColor }} />
            <div className="p-5 space-y-4 text-xs">
              <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-3">
                <div className="flex items-start gap-2.5 min-w-0">
                  {draft.logoDataUrl && (
                    <img
                      src={draft.logoDataUrl}
                      alt="Business logo preview"
                      className="h-10 w-10 object-contain rounded border border-slate-200 shrink-0"
                    />
                  )}
                  <div className="min-w-0">
                    <p className="font-bold text-sm truncate">{identity.name}</p>
                    <p className="text-[11px] text-slate-500 line-clamp-2">{identity.address || 'Address preview'}</p>
                    {identity.gstin && <p className="font-mono text-[10px] text-slate-700">GSTIN: {identity.gstin}</p>}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <p className="font-bold text-xs uppercase" style={{ color: draft.headerColor }}>
                    {draft.defaultTitle || 'TAX INVOICE'}
                  </p>
                  <p className="font-mono text-[11px] text-slate-700">TN/2026-27/0001</p>
                </div>
              </div>

              <div className="grid grid-cols-12 gap-1 border border-slate-200 rounded overflow-hidden text-[10px]">
                <div className="col-span-5 px-2 py-1.5 font-semibold text-white" style={{ backgroundColor: draft.headerColor }}>
                  Item{draft.showHsnColumn ? ' / HSN' : ''}
                </div>
                <div className="col-span-2 px-1 py-1.5 font-semibold text-white text-right" style={{ backgroundColor: draft.headerColor }}>
                  Qty
                </div>
                {draft.showDiscountColumn && (
                  <div className="col-span-2 px-1 py-1.5 font-semibold text-white text-right" style={{ backgroundColor: draft.headerColor }}>
                    Disc
                  </div>
                )}
                <div
                  className={`${draft.showDiscountColumn ? 'col-span-3' : 'col-span-5'} px-2 py-1.5 font-semibold text-white text-right`}
                  style={{ backgroundColor: draft.headerColor }}
                >
                  Amount
                </div>
                <div className="col-span-5 px-2 py-1.5 border-t border-slate-100">
                  Sample Wholesale SKU{draft.showHsnColumn ? ' · 1512' : ''}
                </div>
                <div className="col-span-2 px-1 py-1.5 border-t border-slate-100 text-right font-mono">10 box</div>
                {draft.showDiscountColumn && (
                  <div className="col-span-2 px-1 py-1.5 border-t border-slate-100 text-right font-mono">₹50</div>
                )}
                <div className={`${draft.showDiscountColumn ? 'col-span-3' : 'col-span-5'} px-2 py-1.5 border-t border-slate-100 text-right font-mono font-semibold`}>
                  ₹11,800.00
                </div>
              </div>

              <div className="flex items-end justify-between gap-3 pt-1">
                <div className="space-y-1 text-[10px] text-slate-600">
                  {draft.bankName && <p>Bank: {draft.bankName}</p>}
                  {draft.accountNumber && <p className="font-mono">A/c: {draft.accountNumber}</p>}
                  {draft.upiId && <p className="font-mono">UPI: {draft.upiId}</p>}
                </div>
                {qrPreview && (
                  <img
                    src={qrPreview}
                    alt="Offline UPI QR preview"
                    className="h-16 w-16 rounded border border-slate-200 p-0.5 bg-white shrink-0"
                  />
                )}
              </div>

              <div className="flex items-end justify-between border-t border-slate-200 pt-2 text-[10px] text-slate-500">
                <span className="truncate max-w-[60%]">{draft.termsAndConditions.split('\n')[0]}</span>
                <span className="font-semibold text-slate-800 whitespace-nowrap">{draft.signatureLabel || 'Authorised Signatory'}</span>
              </div>
            </div>
          </div>

          <div className="no-print rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleTestPdf}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 px-3 py-1.5 text-xs font-medium text-white cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                Download test PDF
              </button>
              <button
                type="button"
                onClick={() => printCurrentDocument(draft.paperSize)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer"
              >
                <Printer className="h-3.5 w-3.5" />
                Print test page
              </button>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
              Active adapter: <strong>{printAdapter.adapterName}</strong>. PDF generation runs 100% offline using embedded fonts (formatted as <span className="font-mono">Rs.</span> for universal viewer support) and a local QR code encoder. Browser preview uses the standard browser print dialog; silent/native printer selection is prepared for a future Electron desktop build.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
