import React, { useMemo, useState } from 'react';
import { Download, FileDown, Printer, X } from 'lucide-react';
import { useApp } from '@/src/contexts/AppContext';
import { useToast } from '@/src/components/ui/ToastProvider';
import { exportToCsv, formatDate, formatINR } from '@/src/lib/format';
import { buildStatementWithRunningBalance } from '@/src/lib/khataMath';
import { generatePartyStatementPdf } from '@/src/lib/pdfGenerator';
import { printCurrentDocument } from '@/src/lib/printAdapter';
import type { Customer, Supplier, VoucherPartyType } from '@/src/types/erp';

interface StatementPrintModalProps {
  isOpen: boolean;
  onClose: () => void;
  partyType: VoucherPartyType;
  customer?: Customer;
  supplier?: Supplier;
}

export function StatementPrintModal({
  isOpen,
  onClose,
  partyType,
  customer,
  supplier,
}: StatementPrintModalProps) {
  const { businessProfile, shops, customerLedger, supplierLedger, invoiceSettings } = useApp();
  const toast = useToast();
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [shopFilter, setShopFilter] = useState('all');

  const partyName = partyType === 'customer' ? customer?.name || '' : supplier?.name || '';
  const partyPhone = partyType === 'customer' ? customer?.phone || '' : supplier?.phone || '';
  const partyGstin = partyType === 'customer' ? customer?.gstin || '' : supplier?.gstin || '';
  const partyAddress =
    partyType === 'customer'
      ? [customer?.address, customer?.city, customer?.state, customer?.pincode].filter(Boolean).join(', ')
      : [supplier?.address, supplier?.city, supplier?.state, supplier?.pincode].filter(Boolean).join(', ');

  const openingSigned = useMemo(() => {
    if (partyType === 'customer' && customer) {
      return customer.openingBalanceType === 'receivable'
        ? customer.openingBalance
        : -customer.openingBalance;
    }
    if (partyType === 'supplier' && supplier) {
      return supplier.openingBalanceType === 'payable'
        ? supplier.openingBalance
        : -supplier.openingBalance;
    }
    return 0;
  }, [partyType, customer, supplier]);

  const rawEntries = useMemo(() => {
    if (partyType === 'customer' && customer) {
      return customerLedger.filter(
        (l) => l.customerId === customer.id && (shopFilter === 'all' || l.shopId === shopFilter)
      );
    }
    if (partyType === 'supplier' && supplier) {
      return supplierLedger.filter(
        (l) => l.supplierId === supplier.id && (shopFilter === 'all' || l.shopId === shopFilter)
      );
    }
    return [];
  }, [partyType, customer, supplier, customerLedger, supplierLedger, shopFilter]);

  const statement = useMemo(
    () =>
      buildStatementWithRunningBalance({
        openingSignedBalance: shopFilter === 'all' ? openingSigned : 0,
        entries: rawEntries,
        normalSide: partyType === 'customer' ? 'debit' : 'credit',
        fromDate: fromDate || undefined,
        toDate: toDate || undefined,
      }),
    [openingSigned, rawEntries, partyType, fromDate, toDate, shopFilter]
  );

  if (!isOpen || (!customer && !supplier)) return null;

  const sideTag = (val: number) => {
    if (val === 0) return 'Settled';
    if (partyType === 'customer') return val > 0 ? 'Dr' : 'Cr (Adv)';
    return val > 0 ? 'Cr' : 'Dr (Adv)';
  };

  const handleExportCsv = () => {
    const safeName = partyName.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    exportToCsv(
      `tradenova-${partyType}-statement-${safeName}.csv`,
      ['Date', 'Reference', 'Type', 'Description', 'Debit (INR)', 'Credit (INR)', 'Running Balance (INR)', 'Balance Side'],
      [
        [
          fromDate || 'Opening',
          'OPENING',
          'brought_forward',
          'Opening / Brought Forward Balance',
          '',
          '',
          Math.abs(statement.broughtForward).toFixed(2),
          sideTag(statement.broughtForward),
        ],
        ...statement.rows.map((r) => [
          r.entryDate,
          r.referenceNumber,
          r.entryType,
          r.description,
          r.debit > 0 ? r.debit.toFixed(2) : '',
          r.credit > 0 ? r.credit.toFixed(2) : '',
          Math.abs(r.runningBalance).toFixed(2),
          sideTag(r.runningBalance),
        ]),
      ]
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-slate-950/60 p-4 overflow-y-auto">
      <div className="print-invoice-root w-full max-w-4xl rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xl my-6 overflow-hidden">
        {/* Controls bar (hidden in print/PDF) */}
        <div className="no-print flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-5 py-3.5">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <label className="flex items-center gap-1.5 text-slate-600 dark:text-slate-400">
              <span>From</span>
              <input
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 font-mono text-xs"
              />
            </label>
            <label className="flex items-center gap-1.5 text-slate-600 dark:text-slate-400">
              <span>To</span>
              <input
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 font-mono text-xs"
              />
            </label>
            <select
              value={shopFilter}
              onChange={(e) => setShopFilter(e.target.value)}
              className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs"
            >
              <option value="all">All shops</option>
              {shops.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              CSV
            </button>
            <button
              type="button"
              onClick={async () => {
                const filename = await generatePartyStatementPdf({
                  partyType,
                  partyName,
                  partyPhone,
                  partyGstin,
                  partyAddress,
                  businessProfile,
                  settings: invoiceSettings,
                  statement,
                  fromDate: fromDate || undefined,
                  toDate: toDate || undefined,
                });
                toast.success('Statement PDF downloaded', filename);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-blue-700 dark:border-blue-500 bg-blue-50 dark:bg-blue-950/60 px-3 py-1.5 text-xs font-medium text-blue-800 dark:text-blue-200 hover:bg-blue-100 dark:hover:bg-blue-900/60 cursor-pointer whitespace-nowrap"
            >
              <FileDown className="h-3.5 w-3.5" />
              PDF
            </button>
            <button
              type="button"
              onClick={() => printCurrentDocument('a4')}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 px-3 py-1.5 text-xs font-medium text-white cursor-pointer whitespace-nowrap"
            >
              <Printer className="h-3.5 w-3.5" />
              Print
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close statement"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-800 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Printable Statement Body */}
        <div className="p-6 sm:p-8 space-y-6 text-slate-900 dark:text-slate-100">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
            <div>
              <h2 className="font-display text-xl font-bold tracking-tight">
                {businessProfile?.tradeName || businessProfile?.legalName || 'TradeNova ERP'}
              </h2>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 max-w-md">
                {[businessProfile?.address, businessProfile?.city, businessProfile?.state, businessProfile?.pincode]
                  .filter(Boolean)
                  .join(', ') || 'Wholesale Business'}
              </p>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 font-mono">
                {businessProfile?.gstin ? `GSTIN: ${businessProfile.gstin}` : 'Unregistered'}
                {businessProfile?.phone ? ` · Ph: ${businessProfile.phone}` : ''}
              </p>
            </div>
            <div className="sm:text-right">
              <p className="text-xs font-semibold uppercase tracking-wider text-blue-700 dark:text-blue-400">
                {partyType === 'customer' ? 'Customer Account Statement' : 'Supplier Account Statement'}
              </p>
              <p className="mt-1 text-sm font-semibold">{partyName}</p>
              {partyPhone && <p className="text-xs font-mono text-slate-500 dark:text-slate-400">{partyPhone}</p>}
              {partyGstin && (
                <p className="text-xs font-mono text-slate-500 dark:text-slate-400">GSTIN: {partyGstin}</p>
              )}
              {partyAddress && (
                <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xs sm:ml-auto">{partyAddress}</p>
              )}
            </div>
          </div>

          {/* Period & Summary */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
              <p className="text-slate-500 dark:text-slate-400">Brought forward</p>
              <p className="mt-1 font-mono text-sm font-semibold tabular-nums">
                {formatINR(Math.abs(statement.broughtForward))}{' '}
                <span className="font-sans text-[10px] font-normal text-slate-500">
                  {sideTag(statement.broughtForward)}
                </span>
              </p>
            </div>
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
              <p className="text-slate-500 dark:text-slate-400">Total Debit</p>
              <p className="mt-1 font-mono text-sm font-semibold tabular-nums">
                {formatINR(statement.periodDebit)}
              </p>
            </div>
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
              <p className="text-slate-500 dark:text-slate-400">Total Credit</p>
              <p className="mt-1 font-mono text-sm font-semibold tabular-nums">
                {formatINR(statement.periodCredit)}
              </p>
            </div>
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3">
              <p className="text-slate-500 dark:text-slate-400">Closing balance</p>
              <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-blue-700 dark:text-blue-400">
                {formatINR(Math.abs(statement.closingBalance))}{' '}
                <span className="font-sans text-[10px] font-normal text-slate-500">
                  {sideTag(statement.closingBalance)}
                </span>
              </p>
            </div>
          </div>

          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Statement period: {fromDate ? formatDate(fromDate) : 'Beginning'} to{' '}
            {toDate ? formatDate(toDate) : 'Today'}
            {shopFilter !== 'all'
              ? ` · Shop: ${shops.find((s) => s.id === shopFilter)?.name || shopFilter} (opening balance excluded for single-branch filter)`
              : ' · All shops'}
          </p>

          {/* Transactions Table */}
          <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400">
                  <th className="py-2.5 px-3 font-medium">Date</th>
                  <th className="py-2.5 px-3 font-medium">Reference</th>
                  <th className="py-2.5 px-3 font-medium">Particulars</th>
                  <th className="py-2.5 px-3 font-medium text-right">Debit (₹)</th>
                  <th className="py-2.5 px-3 font-medium text-right">Credit (₹)</th>
                  <th className="py-2.5 px-3 font-medium text-right">Balance (₹)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                <tr className="bg-slate-50/50 dark:bg-slate-900/50">
                  <td className="py-2 px-3 font-mono text-slate-500">{fromDate || '—'}</td>
                  <td className="py-2 px-3 font-mono text-slate-500">OPENING</td>
                  <td className="py-2 px-3 font-medium">Balance brought forward</td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-400">—</td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-400">—</td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold">
                    {formatINR(Math.abs(statement.broughtForward))}{' '}
                    <span className="font-sans text-[10px] font-normal text-slate-500">
                      {sideTag(statement.broughtForward)}
                    </span>
                  </td>
                </tr>
                {statement.rows.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-500 dark:text-slate-400">
                      No transactions in this period.
                    </td>
                  </tr>
                ) : (
                  statement.rows.map((row) => (
                    <tr key={row.id}>
                      <td className="py-2 px-3 font-mono whitespace-nowrap">{row.entryDate}</td>
                      <td className="py-2 px-3 font-mono whitespace-nowrap text-slate-700 dark:text-slate-300">
                        {row.referenceNumber}
                      </td>
                      <td className="py-2 px-3 text-slate-700 dark:text-slate-300">{row.description}</td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums">
                        {row.debit > 0 ? formatINR(row.debit) : '—'}
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums">
                        {row.credit > 0 ? formatINR(row.credit) : '—'}
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums font-medium whitespace-nowrap">
                        {formatINR(Math.abs(row.runningBalance))}{' '}
                        <span className="font-sans text-[10px] font-normal text-slate-500">
                          {sideTag(row.runningBalance)}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 text-[11px] text-slate-500 dark:text-slate-400 border-t border-slate-100 dark:border-slate-800">
            <span>Generated by TradeNova ERP · Use Print / Save PDF to export a PDF statement.</span>
            <span className="font-mono">Printed {new Date().toLocaleDateString('en-IN')}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
