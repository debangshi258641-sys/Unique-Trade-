import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, CheckCircle2, Loader2, X } from 'lucide-react';
import { useApp } from '@/src/contexts/AppContext';
import { generateId } from '@/src/lib/crypto';
import { formatINR, getErrorMessage } from '@/src/lib/format';
import {
  PAYMENT_METHOD_LABELS,
  computeCustomerBalance,
  computeSupplierBalance,
  todayIsoDate,
} from '@/src/lib/khataMath';
import type {
  Customer,
  CustomerVoucherKind,
  PaymentMethod,
  Supplier,
  SupplierVoucherKind,
  VoucherPartyType,
} from '@/src/types/erp';

type NonCreditMethod = Exclude<PaymentMethod, 'credit'>;

const PAYMENT_METHODS: NonCreditMethod[] = ['cash', 'upi', 'bank_transfer', 'cheque', 'card'];

const CUSTOMER_KINDS: { value: CustomerVoucherKind; label: string; hint: string; direction: 'credit' | 'debit' }[] = [
  { value: 'receipt', label: 'Payment Received', hint: 'Reduces customer receivable (optional invoice allocation)', direction: 'credit' },
  { value: 'advance_received', label: 'Advance Received', hint: 'Unallocated advance held against future sales', direction: 'credit' },
  { value: 'credit_note', label: 'Credit Note', hint: 'Reduces customer receivable (rebate / price adjustment)', direction: 'credit' },
  { value: 'debit_note', label: 'Debit Note', hint: 'Increases customer receivable (extra charge / interest)', direction: 'debit' },
  { value: 'debit_adjustment', label: 'Debit Adjustment', hint: 'Manual opening/ledger upward adjustment', direction: 'debit' },
  { value: 'credit_adjustment', label: 'Credit Adjustment', hint: 'Manual write-off or rounding adjustment', direction: 'credit' },
];

const SUPPLIER_KINDS: { value: SupplierVoucherKind; label: string; hint: string; direction: 'debit' | 'credit' }[] = [
  { value: 'payment', label: 'Supplier Payment', hint: 'Reduces payable balance (optional bill allocation)', direction: 'debit' },
  { value: 'advance_paid', label: 'Advance Paid', hint: 'Unallocated advance paid to supplier', direction: 'debit' },
  { value: 'debit_note', label: 'Debit Note', hint: 'Reduces payable (claim / discount / return adjustment)', direction: 'debit' },
  { value: 'credit_note', label: 'Credit Note / Charge', hint: 'Increases payable (additional supplier bill charge)', direction: 'credit' },
  { value: 'debit_adjustment', label: 'Debit Adjustment', hint: 'Manual reduction to supplier payable', direction: 'debit' },
  { value: 'credit_adjustment', label: 'Credit Adjustment', hint: 'Manual increase to supplier payable', direction: 'credit' },
];

interface PartyVoucherModalProps {
  isOpen: boolean;
  onClose: () => void;
  partyType: VoucherPartyType;
  initialPartyId?: string;
  initialKind?: CustomerVoucherKind | SupplierVoucherKind;
}

export function PartyVoucherModal({
  isOpen,
  onClose,
  partyType,
  initialPartyId,
  initialKind,
}: PartyVoucherModalProps) {
  const {
    customers,
    suppliers,
    shops,
    invoices,
    purchases,
    customerLedger,
    supplierLedger,
    recordCustomerVoucher,
    recordSupplierVoucher,
  } = useApp();

  const [partyId, setPartyId] = useState(initialPartyId || '');
  const [kind, setKind] = useState<string>(
    initialKind || (partyType === 'customer' ? 'receipt' : 'payment')
  );
  const [shopId, setShopId] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<NonCreditMethod>('upi');
  const [amount, setAmount] = useState('');
  const [voucherDate, setVoucherDate] = useState(todayIsoDate());
  const [reference, setReference] = useState('');
  const [linkedDocId, setLinkedDocId] = useState('');
  const [notes, setNotes] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState(() => generateId('vch_idem'));
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const defaultParty =
      initialPartyId || (partyType === 'customer' ? customers[0]?.id || '' : suppliers[0]?.id || '');
    setPartyId(defaultParty);
    setKind(initialKind || (partyType === 'customer' ? 'receipt' : 'payment'));
    const partyObj =
      partyType === 'customer'
        ? customers.find((c) => c.id === defaultParty)
        : suppliers.find((s) => s.id === defaultParty);
    setShopId(partyObj?.shopId || shops.find((s) => s.isPrimary)?.id || shops[0]?.id || '');
    setPaymentMethod('upi');
    setAmount('');
    setVoucherDate(todayIsoDate());
    setReference('');
    setLinkedDocId('');
    setNotes('');
    setIdempotencyKey(generateId('vch_idem'));
    setError(null);
  }, [isOpen, partyType, initialPartyId, initialKind, customers, suppliers, shops]);

  const selectedCustomer: Customer | undefined = useMemo(
    () => (partyType === 'customer' ? customers.find((c) => c.id === partyId) : undefined),
    [partyType, customers, partyId]
  );

  const selectedSupplier: Supplier | undefined = useMemo(
    () => (partyType === 'supplier' ? suppliers.find((s) => s.id === partyId) : undefined),
    [partyType, suppliers, partyId]
  );

  const currentBalance = useMemo(() => {
    if (partyType === 'customer' && selectedCustomer) {
      const entries = customerLedger.filter((l) => l.customerId === selectedCustomer.id);
      return computeCustomerBalance(selectedCustomer, entries).netBalance;
    }
    if (partyType === 'supplier' && selectedSupplier) {
      const entries = supplierLedger.filter((l) => l.supplierId === selectedSupplier.id);
      return computeSupplierBalance(selectedSupplier, entries).netBalance;
    }
    return 0;
  }, [partyType, selectedCustomer, selectedSupplier, customerLedger, supplierLedger]);

  const openDocuments = useMemo(() => {
    if (partyType === 'customer' && kind === 'receipt' && partyId) {
      return invoices
        .filter((inv) => inv.customerId === partyId && inv.status === 'finalized' && inv.balanceDue > 0)
        .map((inv) => ({
          id: inv.id,
          label: `${inv.invoiceNumber} · ${inv.invoiceDate} · Due ${formatINR(inv.balanceDue)}`,
          balanceDue: inv.balanceDue,
        }));
    }
    if (partyType === 'supplier' && kind === 'payment' && partyId) {
      return purchases
        .filter((p) => p.supplierId === partyId && p.status === 'finalized' && p.balanceDue > 0)
        .map((p) => ({
          id: p.id,
          label: `${p.purchaseRef} (${p.supplierInvoiceNumber || 'Bill'}) · Due ${formatINR(p.balanceDue)}`,
          balanceDue: p.balanceDue,
        }));
    }
    return [];
  }, [partyType, kind, partyId, invoices, purchases]);

  const isJournalKind =
    kind === 'credit_note' ||
    kind === 'debit_note' ||
    kind === 'debit_adjustment' ||
    kind === 'credit_adjustment';

  const parsedAmount = Number(amount);
  const validAmount = Number.isFinite(parsedAmount) && parsedAmount > 0 ? parsedAmount : 0;

  const projectedBalance = useMemo(() => {
    if (partyType === 'customer') {
      const increases = kind === 'debit_note' || kind === 'debit_adjustment';
      return increases ? currentBalance + validAmount : currentBalance - validAmount;
    }
    const increases = kind === 'credit_note' || kind === 'credit_adjustment';
    return increases ? currentBalance + validAmount : currentBalance - validAmount;
  }, [partyType, kind, currentBalance, validAmount]);

  if (!isOpen) return null;

  const activeKindMeta =
    partyType === 'customer'
      ? CUSTOMER_KINDS.find((k) => k.value === kind)
      : SUPPLIER_KINDS.find((k) => k.value === kind);

  const handleSelectDocument = (docId: string) => {
    setLinkedDocId(docId);
    const doc = openDocuments.find((d) => d.id === docId);
    if (doc && (!amount || Number(amount) <= 0)) {
      setAmount(doc.balanceDue.toFixed(2));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!partyId) {
      setError(`Select a ${partyType}.`);
      return;
    }
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setError('Enter a valid amount greater than ₹0.00.');
      return;
    }
    if (!voucherDate) {
      setError('Select a voucher date.');
      return;
    }

    setIsSubmitting(true);
    try {
      if (partyType === 'customer') {
        await recordCustomerVoucher({
          idempotencyKey,
          customerId: partyId,
          shopId,
          kind: kind as CustomerVoucherKind,
          amount: parsedAmount,
          paymentMethod,
          reference,
          voucherDate,
          linkedInvoiceId: kind === 'receipt' && linkedDocId ? linkedDocId : undefined,
          notes,
        });
      } else {
        await recordSupplierVoucher({
          idempotencyKey,
          supplierId: partyId,
          shopId,
          kind: kind as SupplierVoucherKind,
          amount: parsedAmount,
          paymentMethod,
          reference,
          voucherDate,
          linkedPurchaseId: kind === 'payment' && linkedDocId ? linkedDocId : undefined,
          notes,
        });
      }
      onClose();
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to post voucher to ledger.'));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 overflow-y-auto no-print">
      <div
        role="dialog"
        aria-modal="true"
        className="w-full max-w-xl rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xl my-8"
      >
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-6 py-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50">
              {partyType === 'customer' ? 'Record Customer Voucher' : 'Record Supplier Voucher'}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Atomically posts to the party Khata ledger with duplicate-submission protection.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300"
            >
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {partyType === 'customer' ? 'Customer' : 'Supplier'}
              </label>
              <select
                value={partyId}
                onChange={(e) => {
                  setPartyId(e.target.value);
                  setLinkedDocId('');
                }}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
              >
                <option value="">Select {partyType}...</option>
                {(partyType === 'customer' ? customers : suppliers).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                    {p.phone ? ` · ${p.phone}` : ''}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Transaction type
              </label>
              <select
                value={kind}
                onChange={(e) => {
                  setKind(e.target.value);
                  setLinkedDocId('');
                }}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
              >
                {(partyType === 'customer' ? CUSTOMER_KINDS : SUPPLIER_KINDS).map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
              {activeKindMeta && (
                <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">{activeKindMeta.hint}</p>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Voucher date
              </label>
              <input
                type="date"
                value={voucherDate}
                onChange={(e) => setVoucherDate(e.target.value)}
                required
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono focus:border-blue-600 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Amount (INR)
              </label>
              <input
                type="number"
                min="0.01"
                step="0.01"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="0.00"
                required
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono tabular-nums focus:border-blue-600 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Shop / Branch
              </label>
              <select
                value={shopId}
                onChange={(e) => setShopId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
              >
                {shops.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.code})
                  </option>
                ))}
              </select>
            </div>

            {!isJournalKind && (
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Payment mode
                </label>
                <select
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value as NonCreditMethod)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                >
                  {PAYMENT_METHODS.map((m) => (
                    <option key={m} value={m}>
                      {PAYMENT_METHOD_LABELS[m]}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className={isJournalKind ? 'sm:col-span-2' : ''}>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {paymentMethod === 'cheque' && !isJournalKind
                  ? 'Cheque number / Bank'
                  : 'Reference / UTR / Note #'}
              </label>
              <input
                type="text"
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                placeholder={isJournalKind ? 'Reason / ref number' : 'UTR, Cheque #, or slip ref'}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono focus:border-blue-600 focus:outline-none"
              />
            </div>

            {openDocuments.length > 0 && (
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Allocate to open {partyType === 'customer' ? 'invoice' : 'purchase bill'} (optional)
                </label>
                <select
                  value={linkedDocId}
                  onChange={(e) => handleSelectDocument(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono focus:border-blue-600 focus:outline-none"
                >
                  <option value="">Unallocated (party ledger level only)</option>
                  {openDocuments.map((doc) => (
                    <option key={doc.id} value={doc.id}>
                      {doc.label}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Remarks / Narration
              </label>
              <textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Optional note for party statement..."
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none resize-none"
              />
            </div>
          </div>

          {/* Balance Impact Preview */}
          {partyId && (
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-4 py-3 grid grid-cols-2 gap-4 text-xs">
              <div>
                <p className="text-slate-500 dark:text-slate-400">
                  Current {partyType === 'customer' ? 'receivable' : 'payable'}
                </p>
                <p className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                  {formatINR(Math.abs(currentBalance))}{' '}
                  <span className="font-sans text-[11px] font-normal text-slate-500">
                    {currentBalance > 0
                      ? partyType === 'customer'
                        ? 'Dr'
                        : 'Cr'
                      : currentBalance < 0
                        ? 'Adv'
                        : 'Settled'}
                  </span>
                </p>
              </div>
              <div className="text-right">
                <p className="text-slate-500 dark:text-slate-400">After posting</p>
                <p className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-blue-700 dark:text-blue-400">
                  {formatINR(Math.abs(projectedBalance))}{' '}
                  <span className="font-sans text-[11px] font-normal text-slate-500">
                    {projectedBalance > 0
                      ? partyType === 'customer'
                        ? 'Dr'
                        : 'Cr'
                      : projectedBalance < 0
                        ? 'Adv'
                        : 'Settled'}
                  </span>
                </p>
              </div>
            </div>
          )}

          <div className="flex items-center justify-end gap-2.5 border-t border-slate-200 dark:border-slate-800 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting || !partyId}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 px-4 py-2 text-sm font-medium text-white cursor-pointer disabled:opacity-60"
            >
              {isSubmitting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <CheckCircle2 className="h-4 w-4" />
              )}
              {isSubmitting ? 'Posting...' : 'Post voucher'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
