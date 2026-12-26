import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle } from 'lucide-react';
import { Modal } from '@/src/components/ui/Modal';
import { formatINR, formatNumber, getErrorMessage } from '@/src/lib/format';
import { fromPaise, toPaise } from '@/src/lib/billingMath';
import { roundQty } from '@/src/lib/inventoryMath';
import type { PurchaseInvoice, PurchaseReturn, PurchaseReturnLine, StockBatch } from '@/src/types/erp';

interface PurchaseReturnModalProps {
  purchase: PurchaseInvoice | null;
  existingReturns: PurchaseReturn[];
  stockBatches: StockBatch[];
  onClose: () => void;
  onSubmit: (payload: {
    originalPurchaseId: string;
    returnDate: string;
    reason: string;
    items: PurchaseReturnLine[];
  }) => Promise<void>;
}

export function PurchaseReturnModal({
  purchase,
  existingReturns,
  stockBatches,
  onClose,
  onSubmit,
}: PurchaseReturnModalProps) {
  const [returnDate, setReturnDate] = useState(new Date().toISOString().slice(0, 10));
  const [reason, setReason] = useState('');
  const [qtyMap, setQtyMap] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (purchase) {
      setReturnDate(new Date().toISOString().slice(0, 10));
      setReason('');
      setQtyMap({});
      setError(null);
    }
  }, [purchase]);

  const returnedSoFarMap = useMemo(() => {
    const map = new Map<string, number>();
    if (!purchase) return map;
    for (const r of existingReturns) {
      if (r.originalPurchaseId !== purchase.id) continue;
      for (const item of r.items) {
        map.set(item.lineId, (map.get(item.lineId) ?? 0) + item.returnedQty);
      }
    }
    return map;
  }, [purchase, existingReturns]);

  if (!purchase) return null;

  const computedLines: (PurchaseReturnLine & { maxReturnable: number; batchNumber?: string })[] =
    purchase.items.map((item) => {
      const already = returnedSoFarMap.get(item.lineId) ?? 0;
      const maxReturnable = Math.max(0, roundQty(item.quantity - already));
      const entered = Math.max(0, Number(qtyMap[item.lineId] || 0));
      const ratio = item.quantity > 0 ? Math.min(1, entered / item.quantity) : 0;
      const creditPaise = Math.round(toPaise(item.lineTotal) * ratio);
      const taxPaise = Math.round(toPaise(item.totalTaxAmount) * ratio);
      const baseQtyDeducted = roundQty(entered * item.conversionFactor);

      const matchingBatch = item.batchNumber
        ? stockBatches.find(
            (b) =>
              b.productId === item.productId &&
              b.shopId === purchase.shopId &&
              b.batchNumber.toUpperCase() === item.batchNumber?.toUpperCase()
          )
        : undefined;

      return {
        lineId: item.lineId,
        productId: item.productId,
        productName: item.productName,
        sku: item.sku,
        selectedUnit: item.selectedUnit,
        baseUnit: item.baseUnit,
        conversionFactor: item.conversionFactor,
        returnedQty: entered,
        baseQtyDeducted,
        creditAmount: fromPaise(creditPaise),
        taxReversed: fromPaise(taxPaise),
        batchId: matchingBatch?.id,
        batchNumber: item.batchNumber,
        maxReturnable,
      };
    });

  const totalCredit = fromPaise(computedLines.reduce((s, l) => s + toPaise(l.creditAmount), 0));
  const totalTaxReversed = fromPaise(computedLines.reduce((s, l) => s + toPaise(l.taxReversed), 0));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!reason.trim()) {
      setError('Please enter a reason for the purchase return / debit note.');
      return;
    }
    const activeLines = computedLines.filter((l) => l.returnedQty > 0);
    if (!activeLines.length) {
      setError('Enter return quantity greater than 0 for at least one line item.');
      return;
    }
    for (const line of activeLines) {
      if (line.returnedQty > line.maxReturnable) {
        setError(
          `Return qty (${line.returnedQty}) exceeds maximum returnable (${line.maxReturnable}) for "${line.productName}".`
        );
        return;
      }
    }

    setIsSaving(true);
    try {
      await onSubmit({
        originalPurchaseId: purchase.id,
        returnDate,
        reason: reason.trim(),
        items: activeLines.map(({ maxReturnable: _m, batchNumber: _b, ...rest }) => rest),
      });
      onClose();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Modal
      isOpen={Boolean(purchase)}
      onClose={onClose}
      title="Create purchase return / supplier debit note"
      description={`Deducts stock and adjusts supplier payable against ${purchase.purchaseRef} (Bill ${purchase.supplierInvoiceNumber}).`}
      size="lg"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-3.5 py-2.5 text-sm text-red-700 dark:text-red-300"
          >
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
              Return date
            </label>
            <input
              type="date"
              value={returnDate}
              onChange={(e) => setReturnDate(e.target.value)}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm tabular-nums focus:border-blue-600 focus:outline-none"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
              Reason for return *
            </label>
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Damaged in transit, expired batch, rate discrepancy, short supply..."
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
            />
          </div>
        </div>

        <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 dark:text-slate-400">
              <tr className="border-b border-slate-200 dark:border-slate-800">
                <th className="py-2.5 px-3">Product</th>
                <th className="py-2.5 px-3 text-right">Returnable</th>
                <th className="py-2.5 px-3 text-right w-28">Return Qty</th>
                <th className="py-2.5 px-3 text-right">Deduct Base</th>
                <th className="py-2.5 px-3 text-right">Debit Note (₹)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {computedLines.map((line) => (
                <tr key={line.lineId}>
                  <td className="py-2.5 px-3">
                    <p className="font-medium text-slate-900 dark:text-slate-100">{line.productName}</p>
                    <p className="font-mono text-[11px] text-slate-500">
                      {line.sku}
                      {line.batchNumber ? ` · Batch ${line.batchNumber}` : ''}
                    </p>
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                    {formatNumber(line.maxReturnable)} {line.selectedUnit}
                  </td>
                  <td className="py-2.5 px-3 text-right">
                    <input
                      type="number"
                      min="0"
                      max={line.maxReturnable}
                      step="any"
                      disabled={line.maxReturnable <= 0}
                      value={qtyMap[line.lineId] ?? ''}
                      onChange={(e) => setQtyMap((prev) => ({ ...prev, [line.lineId]: e.target.value }))}
                      placeholder="0"
                      className="w-24 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-right font-mono tabular-nums focus:border-blue-600 focus:outline-none disabled:opacity-40"
                    />
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                    {formatNumber(line.baseQtyDeducted)} {line.baseUnit}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                    {formatINR(line.creditAmount)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 px-4 py-3 text-xs">
          <div className="text-slate-600 dark:text-slate-400 tabular-nums">
            Tax reversed: <span className="font-mono font-medium text-slate-900 dark:text-slate-100">{formatINR(totalTaxReversed)}</span>
          </div>
          <div className="text-sm font-semibold text-slate-900 dark:text-slate-50 tabular-nums">
            Total debit note: <span className="font-mono">{formatINR(totalCredit)}</span>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2.5 border-t border-slate-200 dark:border-slate-800 pt-4">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={isSaving}
            className="rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 px-5 py-2 text-sm font-medium text-white cursor-pointer disabled:opacity-60"
          >
            {isSaving ? 'Processing...' : 'Issue debit note'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
