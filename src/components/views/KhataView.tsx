import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Clock,
  FileText,
  MessageCircle,
  Plus,
  Receipt,
  Search,
  Wallet,
  X,
} from 'lucide-react';
import { useApp } from '@/src/contexts/AppContext';
import { formatINR } from '@/src/lib/format';
import {
  buildCustomerReminderMessage,
  buildSupplierReminderMessage,
  computeCustomerBalance,
  computeDaysOverdue,
  computeDueDate,
  computeSupplierBalance,
  todayIsoDate,
} from '@/src/lib/khataMath';
import { PartyVoucherModal } from '@/src/components/khata/PartyVoucherModal';
import { StatementPrintModal } from '@/src/components/khata/StatementPrintModal';
import { WhatsAppReminderModal } from '@/src/components/khata/WhatsAppReminderModal';
import { KhataAgingPanel } from '@/src/components/khata/KhataAgingPanel';
import { PaymentRegisterPanel } from '@/src/components/khata/PaymentRegisterPanel';
import type {
  Customer,
  CustomerVoucherKind,
  Supplier,
  SupplierVoucherKind,
  VoucherPartyType,
} from '@/src/types/erp';

type KhataTab = 'customers' | 'suppliers' | 'aging' | 'payments';

export function KhataView() {
  const {
    businessProfile,
    customers,
    suppliers,
    shops,
    invoices,
    purchases,
    customerLedger,
    supplierLedger,
    activeShopFilter,
  } = useApp();

  const [tab, setTab] = useState<KhataTab>('customers');
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'open' | 'overdue' | 'over_limit' | 'advance' | 'settled'>('all');

  // Voucher Modal
  const [voucherState, setVoucherState] = useState<{
    open: boolean;
    partyType: VoucherPartyType;
    partyId?: string;
    kind?: CustomerVoucherKind | SupplierVoucherKind;
  }>({ open: false, partyType: 'customer' });

  // Printable Statement Modal
  const [statementState, setStatementState] = useState<{
    open: boolean;
    partyType: VoucherPartyType;
    customer?: Customer;
    supplier?: Supplier;
  }>({ open: false, partyType: 'customer' });

  // WhatsApp Reminder Modal
  const [reminderState, setReminderState] = useState<{
    open: boolean;
    title: string;
    partyName: string;
    phone: string;
    message: string;
  }>({ open: false, title: '', partyName: '', phone: '', message: '' });

  // Party history slide-over modal
  const [historyParty, setHistoryParty] = useState<{
    partyType: VoucherPartyType;
    partyId: string;
  } | null>(null);

  const today = todayIsoDate();
  const defaultTerms = businessProfile?.defaultPaymentTermsDays ?? 15;
  const businessName = businessProfile?.tradeName || businessProfile?.legalName || 'TradeNova ERP';
  const shopMap = useMemo(() => new Map(shops.map((s) => [s.id, s.name])), [shops]);

  // Customer summaries
  const customerRows = useMemo(() => {
    return customers
      .filter((c) => activeShopFilter === 'all' || c.shopId === activeShopFilter)
      .map((c) => {
        const entries = customerLedger.filter(
          (l) => l.customerId === c.id && (activeShopFilter === 'all' || l.shopId === activeShopFilter)
        );
        const bal = computeCustomerBalance(
          activeShopFilter === 'all'
            ? c
            : { openingBalance: 0, openingBalanceType: 'receivable', creditLimit: c.creditLimit },
          entries
        );
        const openInvoices = invoices.filter(
          (inv) =>
            inv.customerId === c.id &&
            inv.status === 'finalized' &&
            inv.balanceDue > 0 &&
            (activeShopFilter === 'all' || inv.shopId === activeShopFilter)
        );
        const terms = c.paymentTermsDays ?? defaultTerms;
        let overdueAmount = 0;
        let maxOverdueDays = 0;
        let oldestDueDate: string | undefined;
        for (const inv of openInvoices) {
          const due = inv.dueDate || computeDueDate(inv.invoiceDate, terms);
          const ov = computeDaysOverdue(due, today);
          if (ov > 0) {
            overdueAmount += inv.balanceDue;
            if (ov > maxOverdueDays) maxOverdueDays = ov;
            if (!oldestDueDate || due < oldestDueDate) oldestDueDate = due;
          }
        }
        return {
          customer: c,
          shopName: shopMap.get(c.shopId) || '—',
          ...bal,
          openInvoiceCount: openInvoices.length,
          overdueAmount,
          maxOverdueDays,
          oldestDueDate,
        };
      })
      .sort((a, b) => b.netBalance - a.netBalance);
  }, [customers, customerLedger, invoices, activeShopFilter, defaultTerms, today, shopMap]);

  // Supplier summaries
  const supplierRows = useMemo(() => {
    return suppliers
      .filter((s) => activeShopFilter === 'all' || s.shopId === activeShopFilter)
      .map((s) => {
        const entries = supplierLedger.filter(
          (l) => l.supplierId === s.id && (activeShopFilter === 'all' || l.shopId === activeShopFilter)
        );
        const bal = computeSupplierBalance(
          activeShopFilter === 'all' ? s : { openingBalance: 0, openingBalanceType: 'payable' },
          entries
        );
        const openBills = purchases.filter(
          (p) =>
            p.supplierId === s.id &&
            p.status === 'finalized' &&
            p.balanceDue > 0 &&
            (activeShopFilter === 'all' || p.shopId === activeShopFilter)
        );
        const terms = s.paymentTermsDays ?? defaultTerms;
        let overdueAmount = 0;
        let maxOverdueDays = 0;
        let oldestDueDate: string | undefined;
        for (const p of openBills) {
          const due = p.dueDate || computeDueDate(p.purchaseDate, terms);
          const ov = computeDaysOverdue(due, today);
          if (ov > 0) {
            overdueAmount += p.balanceDue;
            if (ov > maxOverdueDays) maxOverdueDays = ov;
            if (!oldestDueDate || due < oldestDueDate) oldestDueDate = due;
          }
        }
        return {
          supplier: s,
          shopName: shopMap.get(s.shopId) || '—',
          ...bal,
          openBillCount: openBills.length,
          overdueAmount,
          maxOverdueDays,
          oldestDueDate,
        };
      })
      .sort((a, b) => b.netBalance - a.netBalance);
  }, [suppliers, supplierLedger, purchases, activeShopFilter, defaultTerms, today, shopMap]);

  const customerKpis = useMemo(() => {
    let totalReceivable = 0;
    let totalAdvance = 0;
    let totalOverdue = 0;
    let overLimitCount = 0;
    for (const r of customerRows) {
      if (r.netBalance > 0) totalReceivable += r.netBalance;
      if (r.netBalance < 0) totalAdvance += Math.abs(r.netBalance);
      totalOverdue += r.overdueAmount;
      if (r.isOverLimit) overLimitCount += 1;
    }
    return { totalReceivable, totalAdvance, totalOverdue, overLimitCount };
  }, [customerRows]);

  const supplierKpis = useMemo(() => {
    let totalPayable = 0;
    let totalAdvance = 0;
    let totalOverdue = 0;
    let openParties = 0;
    for (const r of supplierRows) {
      if (r.netBalance > 0) {
        totalPayable += r.netBalance;
        openParties += 1;
      }
      if (r.netBalance < 0) totalAdvance += Math.abs(r.netBalance);
      totalOverdue += r.overdueAmount;
    }
    return { totalPayable, totalAdvance, totalOverdue, openParties };
  }, [supplierRows]);

  const filteredCustomers = useMemo(() => {
    const q = query.trim().toLowerCase();
    return customerRows.filter((r) => {
      if (statusFilter === 'open' && r.netBalance <= 0) return false;
      if (statusFilter === 'overdue' && r.overdueAmount <= 0) return false;
      if (statusFilter === 'over_limit' && !r.isOverLimit) return false;
      if (statusFilter === 'advance' && r.netBalance >= 0) return false;
      if (statusFilter === 'settled' && r.netBalance !== 0) return false;
      if (q) {
        const hay = `${r.customer.name} ${r.customer.phone} ${r.customer.gstin} ${r.customer.city}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [customerRows, query, statusFilter]);

  const filteredSuppliers = useMemo(() => {
    const q = query.trim().toLowerCase();
    return supplierRows.filter((r) => {
      if (statusFilter === 'open' && r.netBalance <= 0) return false;
      if (statusFilter === 'overdue' && r.overdueAmount <= 0) return false;
      if (statusFilter === 'advance' && r.netBalance >= 0) return false;
      if (statusFilter === 'settled' && r.netBalance !== 0) return false;
      if (q) {
        const hay = `${r.supplier.name} ${r.supplier.phone} ${r.supplier.gstin} ${r.supplier.city}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [supplierRows, query, statusFilter]);

  const openCustomerReminder = (customerId: string) => {
    const row = customerRows.find((r) => r.customer.id === customerId);
    if (!row) return;
    setReminderState({
      open: true,
      title: 'Customer Payment Reminder',
      partyName: row.customer.name,
      phone: row.customer.phone,
      message: buildCustomerReminderMessage({
        businessName,
        customerName: row.customer.name,
        outstandingAmount: Math.max(0, row.netBalance),
        overdueAmount: row.overdueAmount,
        oldestDueDate: row.oldestDueDate,
        invoiceCount: row.openInvoiceCount,
        businessPhone: businessProfile?.phone,
      }),
    });
  };

  const openSupplierReminder = (supplierId: string) => {
    const row = supplierRows.find((r) => r.supplier.id === supplierId);
    if (!row) return;
    setReminderState({
      open: true,
      title: 'Supplier Due Reminder',
      partyName: row.supplier.name,
      phone: row.supplier.phone,
      message: buildSupplierReminderMessage({
        businessName,
        supplierName: row.supplier.name,
        payableAmount: Math.max(0, row.netBalance),
        overdueAmount: row.overdueAmount,
        oldestDueDate: row.oldestDueDate,
        billCount: row.openBillCount,
      }),
    });
  };

  const historyInvoices = useMemo(() => {
    if (!historyParty || historyParty.partyType !== 'customer') return [];
    return invoices
      .filter((i) => i.customerId === historyParty.partyId)
      .sort((a, b) => b.invoiceDate.localeCompare(a.invoiceDate));
  }, [historyParty, invoices]);

  const historyPurchases = useMemo(() => {
    if (!historyParty || historyParty.partyType !== 'supplier') return [];
    return purchases
      .filter((p) => p.supplierId === historyParty.partyId)
      .sort((a, b) => b.purchaseDate.localeCompare(a.purchaseDate));
  }, [historyParty, purchases]);

  const historyPartyName = useMemo(() => {
    if (!historyParty) return '';
    return historyParty.partyType === 'customer'
      ? customers.find((c) => c.id === historyParty.partyId)?.name || ''
      : suppliers.find((s) => s.id === historyParty.partyId)?.name || '';
  }, [historyParty, customers, suppliers]);

  const tabs: { id: KhataTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
    { id: 'customers', label: 'Customer Khata', icon: ArrowDownLeft },
    { id: 'suppliers', label: 'Supplier Khata', icon: ArrowUpRight },
    { id: 'aging', label: 'Aging & Overdue', icon: Clock },
    { id: 'payments', label: 'Payment Register', icon: Wallet },
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-50">
            Khata &amp; Accounting
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Customer &amp; supplier ledgers, advance receipts, credit limits, overdue aging, printable PDF statements, and payment vouchers.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setVoucherState({ open: true, partyType: 'customer', kind: 'receipt' })}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 px-3.5 py-2 text-xs font-medium text-white cursor-pointer whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            Receive Payment
          </button>
          <button
            type="button"
            onClick={() => setVoucherState({ open: true, partyType: 'supplier', kind: 'payment' })}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            Pay Supplier
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-1 overflow-x-auto rounded-lg bg-slate-200/70 dark:bg-slate-800/80 p-1 w-fit max-w-full">
        {tabs.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => {
              setTab(id);
              setStatusFilter('all');
            }}
            className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
              tab === id
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Icon className="h-3.5 w-3.5" />
            {label}
          </button>
        ))}
      </div>

      {/* ---------------- CUSTOMER KHATA TAB ---------------- */}
      {tab === 'customers' && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
              <p className="text-xs text-slate-500 dark:text-slate-400">Total receivables (Dr)</p>
              <p className="mt-1.5 font-mono text-xl font-semibold tabular-nums text-slate-900 dark:text-slate-50">
                {formatINR(customerKpis.totalReceivable)}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
              <p className="text-xs text-slate-500 dark:text-slate-400">Customer advances (Cr)</p>
              <p className="mt-1.5 font-mono text-xl font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                {formatINR(customerKpis.totalAdvance)}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
              <p className="text-xs text-slate-500 dark:text-slate-400">Overdue invoices</p>
              <p className="mt-1.5 font-mono text-xl font-semibold tabular-nums text-red-700 dark:text-red-400">
                {formatINR(customerKpis.totalOverdue)}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
              <p className="text-xs text-slate-500 dark:text-slate-400">Over credit limit</p>
              <p className="mt-1.5 font-mono text-xl font-semibold tabular-nums text-amber-700 dark:text-amber-400">
                {customerKpis.overLimitCount}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search customer, phone, GSTIN..."
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 pl-8 pr-3 py-1.5 text-xs focus:border-blue-600 focus:outline-none w-64"
              />
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'open', label: 'Receivable' },
                  { id: 'overdue', label: 'Overdue' },
                  { id: 'over_limit', label: 'Over Limit' },
                  { id: 'advance', label: 'Advance' },
                  { id: 'settled', label: 'Settled' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setStatusFilter(f.id)}
                  className={`rounded-md border px-2.5 py-1 font-medium cursor-pointer transition-colors ${
                    statusFilter === f.id
                      ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                      : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            {filteredCustomers.length === 0 ? (
              <div className="px-6 py-12 text-center text-sm text-slate-500 dark:text-slate-400">
                No customers match the current filter.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400">
                      <th className="py-2.5 px-4 font-medium">Customer</th>
                      <th className="py-2.5 px-3 font-medium">Credit Limit</th>
                      <th className="py-2.5 px-3 font-medium text-right">Due Status</th>
                      <th className="py-2.5 px-3 font-medium text-right">Net Balance</th>
                      <th className="py-2.5 px-4 font-medium text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {filteredCustomers.map((r) => (
                      <tr key={r.customer.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="py-3 px-4">
                          <p className="font-medium text-slate-900 dark:text-slate-100">{r.customer.name}</p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            {r.customer.phone || 'No phone'} · {r.shopName} · Terms {r.customer.paymentTermsDays ?? defaultTerms}d
                          </p>
                        </td>
                        <td className="py-3 px-3">
                          {r.creditLimit > 0 ? (
                            <div className="w-36">
                              <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
                                <span className={r.isOverLimit ? 'text-red-600 dark:text-red-400 font-semibold' : 'text-slate-600 dark:text-slate-400'}>
                                  {r.creditUtilizationPct}%
                                </span>
                                <span className="text-slate-500">{formatINR(r.creditLimit, false)}</span>
                              </div>
                              <div className="mt-1 h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                                <div
                                  className={`h-full rounded-full ${
                                    r.isOverLimit
                                      ? 'bg-red-600'
                                      : r.creditUtilizationPct >= 80
                                        ? 'bg-amber-500'
                                        : 'bg-blue-600'
                                  }`}
                                  style={{ width: `${Math.min(100, r.creditUtilizationPct)}%` }}
                                />
                              </div>
                              {r.isOverLimit && (
                                <p className="mt-0.5 flex items-center gap-1 text-[10px] text-red-600 dark:text-red-400">
                                  <AlertTriangle className="h-3 w-3" /> Limit exceeded
                                </p>
                              )}
                            </div>
                          ) : (
                            <span className="text-slate-400">No limit</span>
                          )}
                        </td>
                        <td className="py-3 px-3 text-right whitespace-nowrap">
                          {r.overdueAmount > 0 ? (
                            <div>
                              <p className="font-mono font-semibold tabular-nums text-red-600 dark:text-red-400">
                                {formatINR(r.overdueAmount, false)} overdue
                              </p>
                              <p className="text-[11px] text-slate-500">{r.maxOverdueDays}d past due</p>
                            </div>
                          ) : r.openInvoiceCount > 0 ? (
                            <span className="text-slate-600 dark:text-slate-400">
                              {r.openInvoiceCount} open invoice{r.openInvoiceCount === 1 ? '' : 's'}
                            </span>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="py-3 px-3 text-right whitespace-nowrap">
                          <p
                            className={`font-mono text-sm font-semibold tabular-nums ${
                              r.balanceType === 'receivable'
                                ? 'text-slate-900 dark:text-slate-100'
                                : r.balanceType === 'advance'
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : 'text-slate-400'
                            }`}
                          >
                            {formatINR(r.absBalance)}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            {r.balanceType === 'receivable'
                              ? 'To Receive (Dr)'
                              : r.balanceType === 'advance'
                                ? 'Advance (Cr)'
                                : 'Settled'}
                          </p>
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() =>
                                setVoucherState({
                                  open: true,
                                  partyType: 'customer',
                                  partyId: r.customer.id,
                                  kind: 'receipt',
                                })
                              }
                              className="rounded-md border border-slate-300 dark:border-slate-700 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                            >
                              Receive
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setStatementState({
                                  open: true,
                                  partyType: 'customer',
                                  customer: r.customer,
                                })
                              }
                              title="Statement & PDF"
                              className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-blue-700 dark:hover:text-blue-400 cursor-pointer"
                            >
                              <FileText className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setHistoryParty({ partyType: 'customer', partyId: r.customer.id })
                              }
                              title="Invoice history"
                              className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                            >
                              <Receipt className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => openCustomerReminder(r.customer.id)}
                              title="WhatsApp payment reminder"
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
        </div>
      )}

      {/* ---------------- SUPPLIER KHATA TAB ---------------- */}
      {tab === 'suppliers' && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
              <p className="text-xs text-slate-500 dark:text-slate-400">Total payables (Cr)</p>
              <p className="mt-1.5 font-mono text-xl font-semibold tabular-nums text-slate-900 dark:text-slate-50">
                {formatINR(supplierKpis.totalPayable)}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
              <p className="text-xs text-slate-500 dark:text-slate-400">Supplier advances (Dr)</p>
              <p className="mt-1.5 font-mono text-xl font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                {formatINR(supplierKpis.totalAdvance)}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
              <p className="text-xs text-slate-500 dark:text-slate-400">Overdue bills</p>
              <p className="mt-1.5 font-mono text-xl font-semibold tabular-nums text-red-700 dark:text-red-400">
                {formatINR(supplierKpis.totalOverdue)}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
              <p className="text-xs text-slate-500 dark:text-slate-400">Suppliers with balance</p>
              <p className="mt-1.5 font-mono text-xl font-semibold tabular-nums text-slate-900 dark:text-slate-50">
                {supplierKpis.openParties}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search supplier, phone, GSTIN..."
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 pl-8 pr-3 py-1.5 text-xs focus:border-blue-600 focus:outline-none w-64"
              />
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'open', label: 'Payable' },
                  { id: 'overdue', label: 'Overdue' },
                  { id: 'advance', label: 'Advance Paid' },
                  { id: 'settled', label: 'Settled' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setStatusFilter(f.id)}
                  className={`rounded-md border px-2.5 py-1 font-medium cursor-pointer transition-colors ${
                    statusFilter === f.id
                      ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                      : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            {filteredSuppliers.length === 0 ? (
              <div className="px-6 py-12 text-center text-sm text-slate-500 dark:text-slate-400">
                No suppliers match the current filter.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400">
                      <th className="py-2.5 px-4 font-medium">Supplier</th>
                      <th className="py-2.5 px-3 font-medium">Terms</th>
                      <th className="py-2.5 px-3 font-medium text-right">Due Status</th>
                      <th className="py-2.5 px-3 font-medium text-right">Net Balance</th>
                      <th className="py-2.5 px-4 font-medium text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {filteredSuppliers.map((r) => (
                      <tr key={r.supplier.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="py-3 px-4">
                          <p className="font-medium text-slate-900 dark:text-slate-100">{r.supplier.name}</p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            {r.supplier.phone || 'No phone'} · {r.shopName}
                          </p>
                        </td>
                        <td className="py-3 px-3 font-mono text-slate-600 dark:text-slate-400">
                          {r.supplier.paymentTermsDays ?? defaultTerms} days
                        </td>
                        <td className="py-3 px-3 text-right whitespace-nowrap">
                          {r.overdueAmount > 0 ? (
                            <div>
                              <p className="font-mono font-semibold tabular-nums text-red-600 dark:text-red-400">
                                {formatINR(r.overdueAmount, false)} overdue
                              </p>
                              <p className="text-[11px] text-slate-500">{r.maxOverdueDays}d past due</p>
                            </div>
                          ) : r.openBillCount > 0 ? (
                            <span className="text-slate-600 dark:text-slate-400">
                              {r.openBillCount} open bill{r.openBillCount === 1 ? '' : 's'}
                            </span>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="py-3 px-3 text-right whitespace-nowrap">
                          <p
                            className={`font-mono text-sm font-semibold tabular-nums ${
                              r.balanceType === 'payable'
                                ? 'text-slate-900 dark:text-slate-100'
                                : r.balanceType === 'advance'
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : 'text-slate-400'
                            }`}
                          >
                            {formatINR(r.absBalance)}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            {r.balanceType === 'payable'
                              ? 'To Pay (Cr)'
                              : r.balanceType === 'advance'
                                ? 'Advance (Dr)'
                                : 'Settled'}
                          </p>
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() =>
                                setVoucherState({
                                  open: true,
                                  partyType: 'supplier',
                                  partyId: r.supplier.id,
                                  kind: 'payment',
                                })
                              }
                              className="rounded-md border border-slate-300 dark:border-slate-700 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                            >
                              Pay
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setStatementState({
                                  open: true,
                                  partyType: 'supplier',
                                  supplier: r.supplier,
                                })
                              }
                              title="Statement & PDF"
                              className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-blue-700 dark:hover:text-blue-400 cursor-pointer"
                            >
                              <FileText className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setHistoryParty({ partyType: 'supplier', partyId: r.supplier.id })
                              }
                              title="Purchase history"
                              className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                            >
                              <Receipt className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => openSupplierReminder(r.supplier.id)}
                              title="Due payment reminder"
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
        </div>
      )}

      {/* ---------------- AGING & OVERDUE TAB ---------------- */}
      {tab === 'aging' && (
        <KhataAgingPanel
          onRemindCustomer={openCustomerReminder}
          onRemindSupplier={openSupplierReminder}
          onReceiveCustomer={(id) =>
            setVoucherState({ open: true, partyType: 'customer', partyId: id, kind: 'receipt' })
          }
          onPaySupplier={(id) =>
            setVoucherState({ open: true, partyType: 'supplier', partyId: id, kind: 'payment' })
          }
        />
      )}

      {/* ---------------- PAYMENT REGISTER TAB ---------------- */}
      {tab === 'payments' && (
        <PaymentRegisterPanel
          onNewCustomerVoucher={() =>
            setVoucherState({ open: true, partyType: 'customer', kind: 'receipt' })
          }
          onNewSupplierVoucher={() =>
            setVoucherState({ open: true, partyType: 'supplier', kind: 'payment' })
          }
        />
      )}

      {/* Party Invoice / Purchase History Modal */}
      {historyParty && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 no-print">
          <div className="w-full max-w-2xl rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xl overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-5 py-4">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
                  {historyParty.partyType === 'customer' ? 'Invoice History' : 'Purchase History'} — {historyPartyName}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  All recorded documents and settlement status.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setHistoryParty(null)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="max-h-96 overflow-y-auto">
              {historyParty.partyType === 'customer' ? (
                historyInvoices.length === 0 ? (
                  <p className="p-8 text-center text-xs text-slate-500">No invoices recorded for this customer yet.</p>
                ) : (
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400">
                        <th className="py-2 px-4 font-medium">Invoice #</th>
                        <th className="py-2 px-3 font-medium">Date</th>
                        <th className="py-2 px-3 font-medium">Status</th>
                        <th className="py-2 px-3 font-medium text-right">Total</th>
                        <th className="py-2 px-4 font-medium text-right">Due</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {historyInvoices.map((inv) => (
                        <tr key={inv.id}>
                          <td className="py-2.5 px-4 font-mono">{inv.invoiceNumber}</td>
                          <td className="py-2.5 px-3 font-mono">{inv.invoiceDate}</td>
                          <td className="py-2.5 px-3 capitalize">{inv.status === 'finalized' ? inv.paymentStatus : inv.status}</td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums">{formatINR(inv.totals.grandTotal)}</td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold">
                            {inv.status === 'finalized' ? formatINR(inv.balanceDue) : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )
              ) : historyPurchases.length === 0 ? (
                <p className="p-8 text-center text-xs text-slate-500">No purchase bills recorded for this supplier yet.</p>
              ) : (
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400">
                      <th className="py-2 px-4 font-medium">Ref / Bill #</th>
                      <th className="py-2 px-3 font-medium">Date</th>
                      <th className="py-2 px-3 font-medium">Status</th>
                      <th className="py-2 px-3 font-medium text-right">Total</th>
                      <th className="py-2 px-4 font-medium text-right">Due</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {historyPurchases.map((p) => (
                      <tr key={p.id}>
                        <td className="py-2.5 px-4 font-mono">{p.purchaseRef} · {p.supplierInvoiceNumber || '—'}</td>
                        <td className="py-2.5 px-3 font-mono">{p.purchaseDate}</td>
                        <td className="py-2.5 px-3 capitalize">{p.status === 'finalized' ? p.paymentStatus : p.status}</td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">{formatINR(p.totals.grandTotal)}</td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold">
                          {p.status === 'finalized' ? formatINR(p.balanceDue) : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modals */}
      <PartyVoucherModal
        isOpen={voucherState.open}
        onClose={() => setVoucherState((prev) => ({ ...prev, open: false }))}
        partyType={voucherState.partyType}
        initialPartyId={voucherState.partyId}
        initialKind={voucherState.kind}
      />

      <StatementPrintModal
        isOpen={statementState.open}
        onClose={() => setStatementState((prev) => ({ ...prev, open: false }))}
        partyType={statementState.partyType}
        customer={statementState.customer}
        supplier={statementState.supplier}
      />

      <WhatsAppReminderModal
        isOpen={reminderState.open}
        onClose={() => setReminderState((prev) => ({ ...prev, open: false }))}
        title={reminderState.title}
        partyName={reminderState.partyName}
        phone={reminderState.phone}
        defaultMessage={reminderState.message}
      />
    </div>
  );
}
