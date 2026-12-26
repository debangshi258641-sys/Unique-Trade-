import React, { useEffect, useState } from 'react';
import { AlertCircle } from 'lucide-react';
import { Modal } from '@/src/components/ui/Modal';
import { generateId } from '@/src/lib/crypto';
import { formatINR, getErrorMessage } from '@/src/lib/format';
import { computeInvoiceBalanceSummary } from '@/src/lib/billingMath';
import type { PaymentMethod, PurchaseInvoice } from '@/src/types/erp';

interface PurchasePaymentModalProps {
  purchase: PurchaseInvoice | null;
  onClose: () => void;
  onSubmit: (
    purchaseId: string,
    payment: { id: string; method: PaymentMethod; amount: number; reference: string; paidAt: string; notes?: string }
  ) => Promise<void>;
}

export function PurchasePaymentModal({ purchase, onClose, onSubmit }: PurchasePaymentModalProps) {
  const summary = purchase ? computeInvoiceBalanceSummary(purchase) : null;
  const [method, setMethod] = useState<Exclude<PaymentMethod, 'credit'>>('bank_transfer');
  const [amount, setAmount] = useState(summary ? summary.balanceDue.toFixed(2) : '');
  const [reference, setReference] = useState('');
  const [paidDate, setPaidDate] = useState(new Date().toISOString().slice(0, 10));
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (purchase) {
      const s = computeInvoiceBalanceSummary(purchase);
      setAmount(s.balanceDue.toFixed(2));
      setReference('');
      setNotes('');
      setError(null);
      setPaidDate(new Date().toISOString().slice(0, 10));
    }
  }, [purchase]);

  if (!purchase || !summary) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const num = Number(amount);
    if (!Number.isFinite(num) || num <= 0) {
      setError('Enter a payment amount greater than ₹0.00.');
      return;
    }
    if (num > summary.balanceDue + 0.001) {
      setError(`Payment cannot exceed the remaining payable (${formatINR(summary.balanceDue)}).`);
      return;
    }
    setIsSaving(true);
    try {
      await onSubmit(purchase.id, {
        id: generateId('ppay'),
        method,
        amount: num,
        reference: reference.trim(),
        paidAt: `${paidDate}T${new Date().toISOString().slice(11)}`,
        notes: notes.trim() || undefined,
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
      title="Record supplier payment"
      description={`${purchase.purchaseRef} · Bill ${purchase.supplierInvoiceNumber || 'Draft'} · ${purchase.supplierName}`}
      size="sm"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3.5 text-xs space-y-1">
          <div className="flex justify-between">
            <span className="text-slate-500 dark:text-slate-400">Net payable</span>
            <span className="font-mono tabular-nums font-medium">{formatINR(summary.netPayable)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-500 dark:text-slate-400">Paid so far</span>
            <span className="font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
              {formatINR(summary.amountPaid)}
            </span>
          </div>
          <div className="flex justify-between border-t border-slate-200 dark:border-slate-800 pt-1.5 font-semibold">
            <span>Outstanding due</span>
            <span className="font-mono tabular-nums">{formatINR(summary.balanceDue)}</span>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs text-red-700 dark:text-red-300"
          >
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <div>
          <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
            Payment mode
          </label>
          <div className="grid grid-cols-3 gap-1.5">
            {(
              [
                { id: 'cash', label: 'Cash' },
                { id: 'upi', label: 'UPI' },
                { id: 'bank_transfer', label: 'Bank' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setMethod(opt.id)}
                className={`rounded-lg border py-2 text-xs font-medium cursor-pointer transition-colors ${
                  method === opt.id
                    ? 'border-blue-700 bg-blue-50 dark:border-blue-500 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                    : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
              Amount (₹) *
            </label>
            <input
              type="number"
              step="0.01"
              min="0.01"
              max={summary.balanceDue}
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono tabular-nums focus:border-blue-600 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
              Date
            </label>
            <input
              type="date"
              value={paidDate}
              onChange={(e) => setPaidDate(e.target.value)}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm tabular-nums focus:border-blue-600 focus:outline-none"
            />
          </div>
        </div>

        <div>
          <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
            UTR / Cheque / Receipt No.
          </label>
          <input
            type="text"
            value={reference}
            onChange={(e) => setReference(e.target.value)}
            placeholder={method === 'cash' ? 'Optional voucher number' : 'UTR / bank reference'}
            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono focus:border-blue-600 focus:outline-none"
          />
        </div>

        <div>
          <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
            Notes
          </label>
          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
          />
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
            className="rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 px-4 py-2 text-sm font-medium text-white cursor-pointer disabled:opacity-60"
          >
            {isSaving ? 'Recording...' : 'Save payment'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
