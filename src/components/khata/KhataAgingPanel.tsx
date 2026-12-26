import React, { useMemo, useState } from 'react';
import { AlertTriangle, Download, MessageCircle } from 'lucide-react';
import { useApp } from '@/src/contexts/AppContext';
import { exportToCsv, formatINR } from '@/src/lib/format';
import {
  computeAgingBuckets,
  computeDaysOverdue,
  computeDueDate,
  resolveAgingBucket,
  todayIsoDate,
} from '@/src/lib/khataMath';

interface KhataAgingPanelProps {
  onRemindCustomer: (customerId: string) => void;
  onRemindSupplier: (supplierId: string) => void;
  onReceiveCustomer: (customerId: string) => void;
  onPaySupplier: (supplierId: string) => void;
}

interface PartyAgingRow {
  partyId: string;
  partyName: string;
  phone: string;
  openCount: number;
  oldestDueDate: string;
  maxOverdueDays: number;
  current: number;
  days_1_30: number;
  days_31_60: number;
  days_61_90: number;
  days_90_plus: number;
  totalDue: number;
}

export function KhataAgingPanel({
  onRemindCustomer,
  onRemindSupplier,
  onReceiveCustomer,
  onPaySupplier,
}: KhataAgingPanelProps) {
  const {
    businessProfile,
    customers,
    suppliers,
    invoices,
    purchases,
    activeShopFilter,
  } = useApp();

  const [mode, setMode] = useState<'receivables' | 'payables'>('receivables');
  const today = todayIsoDate();
  const defaultTerms = businessProfile?.defaultPaymentTermsDays ?? 15;

  const docItems = useMemo(() => {
    if (mode === 'receivables') {
      return invoices
        .filter(
          (inv) =>
            inv.status === 'finalized' &&
            inv.balanceDue > 0 &&
            (activeShopFilter === 'all' || inv.shopId === activeShopFilter)
        )
        .map((inv) => {
          const cust = customers.find((c) => c.id === inv.customerId);
          const terms = cust?.paymentTermsDays ?? defaultTerms;
          const dueDate = inv.dueDate || computeDueDate(inv.invoiceDate, terms);
          const daysOverdue = computeDaysOverdue(dueDate, today);
          return {
            id: inv.id,
            partyId: inv.customerId,
            partyName: inv.customerName,
            phone: cust?.phone || inv.customerPhone || '',
            docRef: inv.invoiceNumber,
            docDate: inv.invoiceDate,
            dueDate,
            daysOverdue,
            balanceDue: inv.balanceDue,
          };
        });
    }

    return purchases
      .filter(
        (p) =>
          p.status === 'finalized' &&
          p.balanceDue > 0 &&
          (activeShopFilter === 'all' || p.shopId === activeShopFilter)
      )
      .map((p) => {
        const sup = suppliers.find((s) => s.id === p.supplierId);
        const terms = sup?.paymentTermsDays ?? defaultTerms;
        const dueDate = p.dueDate || computeDueDate(p.purchaseDate, terms);
        const daysOverdue = computeDaysOverdue(dueDate, today);
        return {
          id: p.id,
          partyId: p.supplierId,
          partyName: p.supplierName,
          phone: sup?.phone || p.supplierPhone || '',
          docRef: p.purchaseRef,
          docDate: p.purchaseDate,
          dueDate,
          daysOverdue,
          balanceDue: p.balanceDue,
        };
      });
  }, [mode, invoices, purchases, customers, suppliers, activeShopFilter, defaultTerms, today]);

  const totals = useMemo(() => computeAgingBuckets(docItems), [docItems]);

  const partyRows = useMemo<PartyAgingRow[]>(() => {
    const map = new Map<string, PartyAgingRow>();
    for (const d of docItems) {
      const existing = map.get(d.partyId) ?? {
        partyId: d.partyId,
        partyName: d.partyName,
        phone: d.phone,
        openCount: 0,
        oldestDueDate: d.dueDate,
        maxOverdueDays: 0,
        current: 0,
        days_1_30: 0,
        days_31_60: 0,
        days_61_90: 0,
        days_90_plus: 0,
        totalDue: 0,
      };
      existing.openCount += 1;
      if (d.dueDate < existing.oldestDueDate) existing.oldestDueDate = d.dueDate;
      if (d.daysOverdue > existing.maxOverdueDays) existing.maxOverdueDays = d.daysOverdue;
      const bucket = resolveAgingBucket(d.daysOverdue);
      existing[bucket] += d.balanceDue;
      existing.totalDue += d.balanceDue;
      map.set(d.partyId, existing);
    }
    return Array.from(map.values()).sort((a, b) => b.maxOverdueDays - a.maxOverdueDays || b.totalDue - a.totalDue);
  }, [docItems]);

  const overdueDocs = useMemo(
    () => docItems.filter((d) => d.daysOverdue > 0).sort((a, b) => b.daysOverdue - a.daysOverdue),
    [docItems]
  );

  const handleExport = () => {
    exportToCsv(
      `tradenova-aging-${mode}-${today}.csv`,
      [
        'Party',
        'Phone',
        'Open Docs',
        'Oldest Due Date',
        'Max Overdue Days',
        'Not Due (INR)',
        '1-30 Days (INR)',
        '31-60 Days (INR)',
        '61-90 Days (INR)',
        '90+ Days (INR)',
        'Total Due (INR)',
      ],
      partyRows.map((r) => [
        r.partyName,
        r.phone,
        r.openCount,
        r.oldestDueDate,
        r.maxOverdueDays,
        r.current.toFixed(2),
        r.days_1_30.toFixed(2),
        r.days_31_60.toFixed(2),
        r.days_61_90.toFixed(2),
        r.days_90_plus.toFixed(2),
        r.totalDue.toFixed(2),
      ])
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 rounded-lg bg-slate-200/70 dark:bg-slate-800/80 p-1 w-fit">
          <button
            type="button"
            onClick={() => setMode('receivables')}
            className={`rounded-md px-3.5 py-1.5 text-xs font-medium cursor-pointer transition-colors ${
              mode === 'receivables'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Customer Receivables Aging
          </button>
          <button
            type="button"
            onClick={() => setMode('payables')}
            className={`rounded-md px-3.5 py-1.5 text-xs font-medium cursor-pointer transition-colors ${
              mode === 'payables'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Supplier Payables Aging
          </button>
        </div>

        <button
          type="button"
          onClick={handleExport}
          disabled={partyRows.length === 0}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50 w-fit"
        >
          <Download className="h-3.5 w-3.5" />
          Export aging CSV
        </button>
      </div>

      {/* Aging Bucket Summary */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {[
          { label: 'Not yet due', value: totals.current, tone: 'text-slate-900 dark:text-slate-100' },
          { label: '1–30 days', value: totals.days_1_30, tone: 'text-amber-700 dark:text-amber-400' },
          { label: '31–60 days', value: totals.days_31_60, tone: 'text-amber-700 dark:text-amber-400' },
          { label: '61–90 days', value: totals.days_61_90, tone: 'text-red-700 dark:text-red-400' },
          { label: '90+ days', value: totals.days_90_plus, tone: 'text-red-700 dark:text-red-400' },
          { label: 'Total open', value: totals.grandTotal, tone: 'text-blue-700 dark:text-blue-400' },
        ].map((b) => (
          <div
            key={b.label}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4"
          >
            <p className="text-xs text-slate-500 dark:text-slate-400">{b.label}</p>
            <p className={`mt-1.5 font-mono text-base font-semibold tabular-nums ${b.tone}`}>
              {formatINR(b.value, false)}
            </p>
          </div>
        ))}
      </div>

      {/* Party-wise Aging Table */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="border-b border-slate-200 dark:border-slate-800 px-5 py-3.5">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
            Party-wise aging schedule
          </h3>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Calculated from open finalized {mode === 'receivables' ? 'sales invoices' : 'purchase bills'} using party payment terms (default {defaultTerms} days).
          </p>
        </div>

        {partyRows.length === 0 ? (
          <div className="px-6 py-12 text-center text-sm text-slate-500 dark:text-slate-400">
            No open {mode === 'receivables' ? 'customer invoices' : 'supplier bills'} found in this shop scope.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400">
                  <th className="py-2.5 px-4 font-medium">Party</th>
                  <th className="py-2.5 px-3 font-medium text-right">Open</th>
                  <th className="py-2.5 px-3 font-medium text-right">Not Due</th>
                  <th className="py-2.5 px-3 font-medium text-right">1–30d</th>
                  <th className="py-2.5 px-3 font-medium text-right">31–60d</th>
                  <th className="py-2.5 px-3 font-medium text-right">61–90d</th>
                  <th className="py-2.5 px-3 font-medium text-right">90+d</th>
                  <th className="py-2.5 px-3 font-medium text-right">Total</th>
                  <th className="py-2.5 px-4 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {partyRows.map((row) => (
                  <tr key={row.partyId} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="py-3 px-4">
                      <p className="font-medium text-slate-900 dark:text-slate-100">{row.partyName}</p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                        Oldest due {row.oldestDueDate}
                        {row.maxOverdueDays > 0 ? ` · ${row.maxOverdueDays}d overdue` : ''}
                      </p>
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums">{row.openCount}</td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                      {row.current > 0 ? formatINR(row.current, false) : '—'}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-amber-700 dark:text-amber-400">
                      {row.days_1_30 > 0 ? formatINR(row.days_1_30, false) : '—'}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-amber-700 dark:text-amber-400">
                      {row.days_31_60 > 0 ? formatINR(row.days_31_60, false) : '—'}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-red-700 dark:text-red-400">
                      {row.days_61_90 > 0 ? formatINR(row.days_61_90, false) : '—'}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-red-700 dark:text-red-400 font-semibold">
                      {row.days_90_plus > 0 ? formatINR(row.days_90_plus, false) : '—'}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                      {formatINR(row.totalDue)}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            mode === 'receivables'
                              ? onReceiveCustomer(row.partyId)
                              : onPaySupplier(row.partyId)
                          }
                          className="rounded-md border border-slate-300 dark:border-slate-700 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          {mode === 'receivables' ? 'Receive' : 'Pay'}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            mode === 'receivables'
                              ? onRemindCustomer(row.partyId)
                              : onRemindSupplier(row.partyId)
                          }
                          title="Payment reminder"
                          className="rounded-md p-1.5 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 cursor-pointer"
                        >
                          <MessageCircle className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Overdue Document Alerts */}
      {overdueDocs.length > 0 && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 px-5 py-3.5">
            <AlertTriangle className="h-4 w-4 text-red-600 dark:text-red-400 shrink-0" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
              Overdue {mode === 'receivables' ? 'invoice' : 'bill'} alerts ({overdueDocs.length})
            </h3>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-80 overflow-y-auto">
            {overdueDocs.map((doc) => (
              <div
                key={doc.id}
                className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-xs"
              >
                <div className="min-w-0">
                  <p className="font-medium text-slate-900 dark:text-slate-100">
                    {doc.partyName}{' '}
                    <span className="font-mono font-normal text-slate-500">· {doc.docRef}</span>
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                    Dated {doc.docDate} · Due {doc.dueDate} ·{' '}
                    <span className="text-red-600 dark:text-red-400 font-semibold">
                      {doc.daysOverdue} days overdue
                    </span>
                  </p>
                </div>
                <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                  {formatINR(doc.balanceDue)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
