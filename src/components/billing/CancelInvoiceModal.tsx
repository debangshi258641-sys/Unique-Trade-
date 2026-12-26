import React, { useState, useEffect } from 'react';
import { AlertTriangle, AlertCircle } from 'lucide-react';
import { Modal } from '@/src/components/ui/Modal';
import { formatINR, getErrorMessage } from '@/src/lib/format';
import type { Invoice } from '@/src/types/erp';

interface CancelInvoiceModalProps {
  invoice: Invoice | null;
  onClose: () => void;
  onConfirm: (invoiceId: string, reason: string) => Promise<void>;
}

export function CancelInvoiceModal({ invoice, onClose, onConfirm }: CancelInvoiceModalProps) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (invoice) {
      setReason('');
      setError(null);
    }
  }, [invoice]);

  if (!invoice) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (reason.trim().length < 3) {
      setError('Please enter a cancellation reason (at least 3 characters) for the audit trail.');
      return;
    }
    setIsSaving(true);
    try {
      await onConfirm(invoice.id, reason.trim());
      onClose();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Modal
      isOpen={Boolean(invoice)}
      onClose={onClose}
      title="Cancel invoice"
      description={`${invoice.invoiceNumber} · ${formatINR(invoice.totals.grandTotal)}`}
      size="sm"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="flex items-start gap-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 p-3 text-xs text-red-800 dark:text-red-300 leading-relaxed">
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>
            {invoice.status === 'finalized'
              ? 'Cancelling this finalized invoice restores all deducted stock quantities, posts a reversing entry in the customer ledger, and retains the invoice permanently in the audit log.'
              : 'This draft invoice will be marked as cancelled in the audit history.'}
          </span>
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
            Cancellation reason *
          </label>
          <textarea
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. Entered wrong customer GSTIN, order cancelled before dispatch..."
            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm focus:border-red-600 focus:outline-none"
          />
        </div>

        <div className="flex items-center justify-end gap-2.5 border-t border-slate-200 dark:border-slate-800 pt-4">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
          >
            Keep invoice
          </button>
          <button
            type="submit"
            disabled={isSaving}
            className="rounded-lg bg-red-600 hover:bg-red-700 px-4 py-2 text-sm font-medium text-white cursor-pointer disabled:opacity-60"
          >
            {isSaving ? 'Cancelling...' : 'Cancel invoice'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
