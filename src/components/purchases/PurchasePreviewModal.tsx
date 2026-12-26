import { Download, Printer } from 'lucide-react';
import { Modal } from '@/src/components/ui/Modal';
import { useApp } from '@/src/contexts/AppContext';
import { useToast } from '@/src/components/ui/ToastProvider';
import { formatDate, formatINR, formatNumber } from '@/src/lib/format';
import { amountInWordsINR } from '@/src/lib/billingMath';
import { generatePurchaseInvoicePdf } from '@/src/lib/pdfGenerator';
import { printCurrentDocument } from '@/src/lib/printAdapter';
import type { BusinessProfile, PurchaseInvoice, PurchaseReturn } from '@/src/types/erp';

interface PurchasePreviewModalProps {
  purchase: PurchaseInvoice | null;
  businessProfile: BusinessProfile | null;
  returns: PurchaseReturn[];
  onClose: () => void;
}

export function PurchasePreviewModal({
  purchase,
  businessProfile,
  returns,
  onClose,
}: PurchasePreviewModalProps) {
  const { invoiceSettings } = useApp();
  const toast = useToast();
  if (!purchase) return null;

  const relatedReturns = returns.filter((r) => r.originalPurchaseId === purchase.id);

  const handleDownloadPdf = async () => {
    const filename = await generatePurchaseInvoicePdf({
      purchase,
      businessProfile,
      settings: invoiceSettings,
    });
    toast.success('Purchase PDF downloaded', filename);
  };

  return (
    <Modal
      isOpen={Boolean(purchase)}
      onClose={onClose}
      title={`Purchase Voucher · ${purchase.purchaseRef}`}
      description={`Supplier Bill ${purchase.supplierInvoiceNumber || 'N/A'} · ${formatDate(purchase.purchaseDate)}`}
      size="xl"
    >
      <div className="space-y-5 text-xs print-invoice-root">
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
          <div>
            <p className="text-sm font-semibold text-slate-900 dark:text-slate-50">
              {businessProfile?.tradeName || businessProfile?.legalName || 'TradeNova ERP'}
            </p>
            <p className="text-slate-500 dark:text-slate-400">
              Receiving Location: {purchase.shopName} ({purchase.businessState || '—'})
            </p>
            {businessProfile?.gstin && (
              <p className="font-mono text-slate-500 dark:text-slate-400">
                GSTIN: {businessProfile.gstin}
              </p>
            )}
          </div>
          <div className="text-right space-y-0.5">
            <p className="font-mono font-semibold text-slate-900 dark:text-slate-50">
              {purchase.purchaseRef}
            </p>
            <p className="text-slate-500 dark:text-slate-400">
              Mode: {purchase.mode === 'gst' ? 'GST Purchase' : 'Non-GST Purchase'} ·{' '}
              {purchase.taxPricingMode === 'inclusive' ? 'Tax Inclusive' : 'Tax Exclusive'}
            </p>
            <p className="text-slate-500 dark:text-slate-400">
              FY {purchase.financialYear} · Status: {purchase.status.toUpperCase()}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3.5">
          <div>
            <p className="text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">Supplier</p>
            <p className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5">{purchase.supplierName}</p>
            {purchase.supplierPhone && (
              <p className="text-slate-600 dark:text-slate-400 font-mono">{purchase.supplierPhone}</p>
            )}
            {purchase.supplierGstin && (
              <p className="text-slate-600 dark:text-slate-400 font-mono">GSTIN: {purchase.supplierGstin}</p>
            )}
            <p className="text-slate-500 dark:text-slate-400">State: {purchase.supplierState || '—'}</p>
          </div>
          <div className="sm:text-right">
            <p className="text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Supplier Invoice
            </p>
            <p className="font-mono font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
              {purchase.supplierInvoiceNumber || 'Draft'}
            </p>
            <p className="text-slate-600 dark:text-slate-400">
              Tax Supply: {purchase.totals.isInterState ? 'Inter-State (IGST)' : 'Intra-State (CGST/SGST)'}
            </p>
            <p className="text-slate-500 dark:text-slate-400">
              Payment Status: {purchase.paymentStatus.toUpperCase()}
            </p>
          </div>
        </div>

        <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
          <table className="w-full text-left border-collapse">
            <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-2 px-3">Item / Batch</th>
                <th className="py-2 px-3 text-right">Qty</th>
                <th className="py-2 px-3 text-right">Rate</th>
                <th className="py-2 px-3 text-right">Disc</th>
                <th className="py-2 px-3 text-right">Taxable</th>
                <th className="py-2 px-3 text-right">GST</th>
                <th className="py-2 px-3 text-right">Landed/Base</th>
                <th className="py-2 px-3 text-right">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {purchase.items.map((item) => (
                <tr key={item.lineId}>
                  <td className="py-2 px-3">
                    <p className="font-medium text-slate-900 dark:text-slate-100">{item.productName}</p>
                    <p className="font-mono text-[11px] text-slate-500">
                      {item.sku}
                      {item.hsnCode ? ` · HSN ${item.hsnCode}` : ''}
                      {item.batchNumber ? ` · Batch ${item.batchNumber}` : ''}
                      {item.expiryDate ? ` · Exp ${item.expiryDate}` : ''}
                    </p>
                  </td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                    {formatNumber(item.quantity)} {item.selectedUnit}
                    {item.conversionFactor !== 1 && (
                      <div className="text-[10px] text-slate-500">
                        ({formatNumber(item.baseQtyDeducted)} {item.baseUnit})
                      </div>
                    )}
                  </td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums">{formatINR(item.unitPrice)}</td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums">{formatINR(item.discountAmount)}</td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums">{formatINR(item.taxableAmount)}</td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums">
                    {purchase.mode === 'gst' ? `${item.gstRate}% (${formatINR(item.totalTaxAmount)})` : '—'}
                  </td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                    {formatINR(item.landedUnitCostBase)}/{item.baseUnit}
                  </td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold">
                    {formatINR(item.lineTotal)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-3">
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
              <p className="text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
                Amount in words
              </p>
              <p className="font-medium text-slate-800 dark:text-slate-200">
                {amountInWordsINR(purchase.totals.grandTotal)}
              </p>
            </div>
            {purchase.payments.length > 0 && (
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                <p className="text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1.5">
                  Payment history
                </p>
                <div className="space-y-1">
                  {purchase.payments.map((pay) => (
                    <div key={pay.id} className="flex justify-between font-mono tabular-nums">
                      <span className="text-slate-600 dark:text-slate-400">
                        {pay.paidAt.slice(0, 10)} · {pay.method.replace('_', ' ').toUpperCase()}
                        {pay.reference ? ` (${pay.reference})` : ''}
                      </span>
                      <span>{formatINR(pay.amount)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {relatedReturns.length > 0 && (
              <div className="rounded-lg border border-amber-200 dark:border-amber-900/50 bg-amber-50/50 dark:bg-amber-950/20 p-3">
                <p className="text-[11px] uppercase tracking-wider text-amber-800 dark:text-amber-300 mb-1.5">
                  Supplier Debit Notes / Returns
                </p>
                <div className="space-y-1">
                  {relatedReturns.map((r) => (
                    <div key={r.id} className="flex justify-between font-mono tabular-nums">
                      <span>{r.returnNumber} · {formatDate(r.returnDate)}</span>
                      <span>-{formatINR(r.totalCreditAmount)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5 space-y-1.5">
            <div className="flex justify-between">
              <span className="text-slate-500">Taxable subtotal</span>
              <span className="font-mono tabular-nums">{formatINR(purchase.totals.taxableSubtotal)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Total discount</span>
              <span className="font-mono tabular-nums">-{formatINR(purchase.totals.totalDiscount)}</span>
            </div>
            {purchase.mode === 'gst' && (
              <>
                {!purchase.totals.isInterState ? (
                  <>
                    <div className="flex justify-between">
                      <span className="text-slate-500">CGST</span>
                      <span className="font-mono tabular-nums">{formatINR(purchase.totals.cgstTotal)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">SGST</span>
                      <span className="font-mono tabular-nums">{formatINR(purchase.totals.sgstTotal)}</span>
                    </div>
                  </>
                ) : (
                  <div className="flex justify-between">
                    <span className="text-slate-500">IGST</span>
                    <span className="font-mono tabular-nums">{formatINR(purchase.totals.igstTotal)}</span>
                  </div>
                )}
              </>
            )}
            <div className="flex justify-between">
              <span className="text-slate-500">Freight & packing</span>
              <span className="font-mono tabular-nums">
                {formatINR(purchase.totals.freightCharge + purchase.totals.packingCharge)}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Round off</span>
              <span className="font-mono tabular-nums">{formatINR(purchase.totals.roundOff)}</span>
            </div>
            <div className="flex justify-between border-t border-slate-200 dark:border-slate-800 pt-2 text-sm font-semibold">
              <span>Grand Total</span>
              <span className="font-mono tabular-nums">{formatINR(purchase.totals.grandTotal)}</span>
            </div>
            <div className="flex justify-between text-emerald-700 dark:text-emerald-400">
              <span>Paid amount</span>
              <span className="font-mono tabular-nums">{formatINR(purchase.amountPaid)}</span>
            </div>
            {purchase.returnedAmount > 0 && (
              <div className="flex justify-between text-amber-700 dark:text-amber-400">
                <span>Returned / Debit notes</span>
                <span className="font-mono tabular-nums">-{formatINR(purchase.returnedAmount)}</span>
              </div>
            )}
            <div className="flex justify-between font-semibold">
              <span>Outstanding due</span>
              <span className="font-mono tabular-nums">{formatINR(purchase.balanceDue)}</span>
            </div>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2.5 border-t border-slate-200 dark:border-slate-800 pt-3 no-print">
          <button
            type="button"
            onClick={() => void handleDownloadPdf()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-blue-700 dark:border-blue-500 bg-blue-50 dark:bg-blue-950/60 px-3.5 py-2 text-xs font-medium text-blue-800 dark:text-blue-200 hover:bg-blue-100 dark:hover:bg-blue-900/60 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            Download PDF
          </button>
          <button
            type="button"
            onClick={() => printCurrentDocument('a4')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            <Printer className="h-3.5 w-3.5" />
            Print voucher
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 px-4 py-2 text-xs font-medium text-white cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </Modal>
  );
}
