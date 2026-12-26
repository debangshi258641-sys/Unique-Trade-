import React, { useMemo, useState } from 'react';
import { Download, FileDown, Plus, Search } from 'lucide-react';
import { useApp } from '@/src/contexts/AppContext';
import { useToast } from '@/src/components/ui/ToastProvider';
import { exportToCsv, formatINR } from '@/src/lib/format';
import { PAYMENT_METHOD_LABELS } from '@/src/lib/khataMath';
import { generatePaymentReceiptPdf } from '@/src/lib/pdfGenerator';
import type { PaymentMethod, VoucherPartyType } from '@/src/types/erp';

interface PaymentRegisterPanelProps {
  onNewCustomerVoucher: () => void;
  onNewSupplierVoucher: () => void;
}

interface UnifiedPaymentRow {
  id: string;
  date: string;
  createdAt: string;
  voucherOrDocRef: string;
  partyType: VoucherPartyType;
  partyName: string;
  shopName: string;
  source: string;
  method: Exclude<PaymentMethod, 'credit'>;
  direction: 'in' | 'out' | 'adjustment';
  amount: number;
  reference: string;
  notes: string;
}

export function PaymentRegisterPanel({
  onNewCustomerVoucher,
  onNewSupplierVoucher,
}: PaymentRegisterPanelProps) {
  const {
    paymentVouchers,
    invoices,
    purchases,
    shops,
    activeShopFilter,
    businessProfile,
    invoiceSettings,
  } = useApp();
  const toast = useToast();

  const [query, setQuery] = useState('');
  const [partyFilter, setPartyFilter] = useState<'all' | VoucherPartyType>('all');
  const [methodFilter, setMethodFilter] = useState<'all' | Exclude<PaymentMethod, 'credit'>>('all');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  const shopMap = useMemo(() => new Map(shops.map((s) => [s.id, s.name])), [shops]);

  // Combine standalone PaymentVouchers + direct invoice/purchase payments without double counting voucher-linked refs
  const allRows = useMemo<UnifiedPaymentRow[]>(() => {
    const rows: UnifiedPaymentRow[] = [];
    const voucherRefs = new Set<string>();

    for (const v of paymentVouchers) {
      if (activeShopFilter !== 'all' && v.shopId !== activeShopFilter) continue;
      voucherRefs.add(v.voucherNumber);
      const isJournal =
        v.kind === 'credit_note' ||
        v.kind === 'debit_note' ||
        v.kind === 'debit_adjustment' ||
        v.kind === 'credit_adjustment';
      const direction: UnifiedPaymentRow['direction'] = isJournal
        ? 'adjustment'
        : v.partyType === 'customer'
          ? 'in'
          : 'out';

      rows.push({
        id: `vch-${v.id}`,
        date: v.voucherDate,
        createdAt: v.createdAt,
        voucherOrDocRef: v.linkedReference ? `${v.voucherNumber} / ${v.linkedReference}` : v.voucherNumber,
        partyType: v.partyType,
        partyName: v.partyName,
        shopName: v.shopName || shopMap.get(v.shopId) || '—',
        source: v.kind.replace(/_/g, ' '),
        method: v.paymentMethod,
        direction,
        amount: v.amount,
        reference: v.reference,
        notes: v.notes,
      });
    }

    for (const inv of invoices) {
      if (inv.status === 'draft') continue;
      if (activeShopFilter !== 'all' && inv.shopId !== activeShopFilter) continue;
      for (const p of inv.payments) {
        if (p.method === 'credit' || p.amount <= 0) continue;
        // Skip payments already created via a Khata receipt voucher
        if (p.reference && voucherRefs.has(p.reference)) continue;
        rows.push({
          id: `invpay-${inv.id}-${p.id}`,
          date: (p.paidAt || inv.invoiceDate).slice(0, 10),
          createdAt: p.paidAt || inv.createdAt,
          voucherOrDocRef: inv.invoiceNumber,
          partyType: 'customer',
          partyName: inv.customerName,
          shopName: inv.shopName || shopMap.get(inv.shopId) || '—',
          source: 'invoice receipt',
          method: p.method,
          direction: 'in',
          amount: p.amount,
          reference: p.reference,
          notes: p.notes || '',
        });
      }
    }

    for (const pur of purchases) {
      if (pur.status === 'draft') continue;
      if (activeShopFilter !== 'all' && pur.shopId !== activeShopFilter) continue;
      for (const p of pur.payments) {
        if (p.method === 'credit' || p.amount <= 0) continue;
        if (p.reference && voucherRefs.has(p.reference)) continue;
        rows.push({
          id: `purpay-${pur.id}-${p.id}`,
          date: (p.paidAt || pur.purchaseDate).slice(0, 10),
          createdAt: p.paidAt || pur.createdAt,
          voucherOrDocRef: pur.purchaseRef,
          partyType: 'supplier',
          partyName: pur.supplierName,
          shopName: pur.shopName || shopMap.get(pur.shopId) || '—',
          source: 'purchase payment',
          method: p.method,
          direction: 'out',
          amount: p.amount,
          reference: p.reference,
          notes: p.notes || '',
        });
      }
    }

    return rows.sort((a, b) => {
      const d = b.date.localeCompare(a.date);
      return d !== 0 ? d : b.createdAt.localeCompare(a.createdAt);
    });
  }, [paymentVouchers, invoices, purchases, activeShopFilter, shopMap]);

  const filteredRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return allRows.filter((r) => {
      if (partyFilter !== 'all' && r.partyType !== partyFilter) return false;
      if (methodFilter !== 'all' && r.method !== methodFilter) return false;
      if (fromDate && r.date < fromDate) return false;
      if (toDate && r.date > toDate) return false;
      if (q) {
        const hay = `${r.partyName} ${r.voucherOrDocRef} ${r.reference} ${r.source} ${r.notes}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allRows, query, partyFilter, methodFilter, fromDate, toDate]);

  const summary = useMemo(() => {
    let totalIn = 0;
    let totalOut = 0;
    const byMethod: Record<Exclude<PaymentMethod, 'credit'>, number> = {
      cash: 0,
      upi: 0,
      bank_transfer: 0,
      cheque: 0,
      card: 0,
    };
    for (const r of filteredRows) {
      if (r.direction === 'in') {
        totalIn += r.amount;
        byMethod[r.method] += r.amount;
      } else if (r.direction === 'out') {
        totalOut += r.amount;
        byMethod[r.method] += r.amount;
      }
    }
    return { totalIn, totalOut, netCashflow: totalIn - totalOut, byMethod };
  }, [filteredRows]);

  const handleExport = () => {
    exportToCsv(
      `tradenova-payment-register-${new Date().toISOString().slice(0, 10)}.csv`,
      ['Date', 'Ref / Voucher', 'Party Type', 'Party Name', 'Shop', 'Type', 'Mode', 'Direction', 'Amount (INR)', 'UTR / Ref', 'Notes'],
      filteredRows.map((r) => [
        r.date,
        r.voucherOrDocRef,
        r.partyType,
        r.partyName,
        r.shopName,
        r.source,
        PAYMENT_METHOD_LABELS[r.method],
        r.direction,
        r.amount.toFixed(2),
        r.reference,
        r.notes,
      ])
    );
  };

  return (
    <div className="space-y-5">
      {/* Totals Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:col-span-1 lg:col-span-2">
          <p className="text-xs text-slate-500 dark:text-slate-400">Cashflow (In / Out / Net)</p>
          <p className="mt-1.5 font-mono text-base font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
            +{formatINR(summary.totalIn, false)}
            <span className="mx-2 text-slate-400 font-normal">/</span>
            <span className="text-red-700 dark:text-red-400">-{formatINR(summary.totalOut, false)}</span>
          </p>
          <p className="mt-1 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
            Net: {formatINR(summary.netCashflow)}
          </p>
        </div>
        {(['cash', 'upi', 'bank_transfer', 'cheque'] as Exclude<PaymentMethod, 'credit'>[]).map((m) => (
          <div
            key={m}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4"
          >
            <p className="text-xs text-slate-500 dark:text-slate-400">{PAYMENT_METHOD_LABELS[m]}</p>
            <p className="mt-1.5 font-mono text-base font-semibold tabular-nums text-slate-900 dark:text-slate-100">
              {formatINR(summary.byMethod[m], false)}
            </p>
          </div>
        ))}
      </div>

      {/* Filters & Quick Actions */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search party, voucher, UTR..."
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 pl-8 pr-3 py-1.5 text-xs focus:border-blue-600 focus:outline-none w-56"
            />
          </div>
          <select
            value={partyFilter}
            onChange={(e) => setPartyFilter(e.target.value as 'all' | VoucherPartyType)}
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs"
          >
            <option value="all">All parties</option>
            <option value="customer">Customer receipts</option>
            <option value="supplier">Supplier payments</option>
          </select>
          <select
            value={methodFilter}
            onChange={(e) => setMethodFilter(e.target.value as 'all' | Exclude<PaymentMethod, 'credit'>)}
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs"
          >
            <option value="all">All modes</option>
            <option value="cash">Cash</option>
            <option value="upi">UPI</option>
            <option value="bank_transfer">Bank Transfer</option>
            <option value="cheque">Cheque</option>
            <option value="card">Card</option>
          </select>
          <input
            type="date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            aria-label="From date"
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-mono"
          />
          <input
            type="date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            aria-label="To date"
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-mono"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onNewCustomerVoucher}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 px-3 py-1.5 text-xs font-medium text-white cursor-pointer whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            Receive payment
          </button>
          <button
            type="button"
            onClick={onNewSupplierVoucher}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            Pay supplier
          </button>
          <button
            type="button"
            onClick={handleExport}
            disabled={filteredRows.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50 whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            CSV
          </button>
        </div>
      </div>

      {/* Unified Register Table */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        {filteredRows.length === 0 ? (
          <div className="px-6 py-12 text-center text-sm text-slate-500 dark:text-slate-400">
            No payment transactions match your filters yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400">
                  <th className="py-2.5 px-4 font-medium">Date</th>
                  <th className="py-2.5 px-3 font-medium">Voucher / Ref</th>
                  <th className="py-2.5 px-3 font-medium">Party</th>
                  <th className="py-2.5 px-3 font-medium">Type</th>
                  <th className="py-2.5 px-3 font-medium">Mode</th>
                  <th className="py-2.5 px-3 font-medium">UTR / Slip</th>
                  <th className="py-2.5 px-3 font-medium text-right">Amount</th>
                  <th className="py-2.5 px-4 font-medium text-right">Receipt</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredRows.map((row) => (
                  <tr key={row.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="py-2.5 px-4 font-mono whitespace-nowrap">{row.date}</td>
                    <td className="py-2.5 px-3 font-mono whitespace-nowrap text-slate-700 dark:text-slate-300">
                      {row.voucherOrDocRef}
                    </td>
                    <td className="py-2.5 px-3">
                      <p className="font-medium text-slate-900 dark:text-slate-100">{row.partyName}</p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 capitalize">
                        {row.partyType} · {row.shopName}
                      </p>
                    </td>
                    <td className="py-2.5 px-3 capitalize text-slate-600 dark:text-slate-300">
                      {row.source}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap text-slate-700 dark:text-slate-300">
                      {row.direction === 'adjustment' ? 'Journal' : PAYMENT_METHOD_LABELS[row.method]}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-500 dark:text-slate-400">
                      {row.reference || '—'}
                    </td>
                    <td
                      className={`py-2.5 px-3 text-right font-mono tabular-nums font-semibold whitespace-nowrap ${
                        row.direction === 'in'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : row.direction === 'out'
                            ? 'text-red-700 dark:text-red-400'
                            : 'text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {row.direction === 'in' ? '+' : row.direction === 'out' ? '-' : ''}
                      {formatINR(row.amount)}
                    </td>
                    <td className="py-2.5 px-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        title="Download Receipt PDF"
                        onClick={async () => {
                          const filename = await generatePaymentReceiptPdf({
                            receiptNumber: row.voucherOrDocRef,
                            receiptDate: row.date,
                            partyType: row.partyType,
                            partyName: row.partyName,
                            shopName: row.shopName,
                            paymentMode: row.direction === 'adjustment' ? 'Journal' : PAYMENT_METHOD_LABELS[row.method],
                            reference: row.reference,
                            amount: row.amount,
                            notes: row.notes,
                            businessProfile,
                            settings: invoiceSettings,
                          });
                          toast.success('Receipt PDF downloaded', filename);
                        }}
                        className="inline-flex items-center gap-1 rounded-md p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-blue-700 dark:hover:text-blue-400 cursor-pointer"
                      >
                        <FileDown className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
