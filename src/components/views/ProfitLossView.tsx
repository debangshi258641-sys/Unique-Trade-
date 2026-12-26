import React, { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Plus, ShieldAlert, Trash2, X } from 'lucide-react';
import { useApp } from '@/src/contexts/AppContext';
import { useToast } from '@/src/components/ui/ToastProvider';
import { ExportToolbar } from '@/src/components/reports/ExportToolbar';
import {
  EXPENSE_CATEGORIES,
  OTHER_INCOME_CATEGORIES,
  calcPctChange,
  computeProfitAndLoss,
  getDateRangePresetBounds,
  getPreviousEquivalentPeriod,
  isDateInRange,
  type DateRangePreset,
} from '@/src/lib/analyticsMath';
import { formatDate, formatINR, getErrorMessage } from '@/src/lib/format';
import { todayIsoDate } from '@/src/lib/khataMath';
import type {
  AccountingEntryCategory,
  AccountingEntryKind,
  PaymentMethod,
} from '@/src/types/erp';

const PNL_PRESETS: { value: DateRangePreset; label: string }[] = [
  { value: 'today', label: 'Today' },
  { value: 'this_month', label: 'This Month' },
  { value: 'last_month', label: 'Last Month' },
  { value: 'this_quarter', label: 'This Quarter' },
  { value: 'current_fy', label: 'Financial Year' },
  { value: 'previous_fy', label: 'Previous FY' },
  { value: 'custom', label: 'Custom Range' },
];

export function ProfitLossView() {
  const {
    hasUserPermission,
    businessProfile,
    invoiceSettings,
    shops,
    products,
    customers,
    suppliers,
    invoices,
    salesReturns,
    customerLedger,
    purchases,
    purchaseReturns,
    supplierLedger,
    stockMovements,
    stockBatches,
    stockTransfers,
    paymentVouchers,
    accountingEntries,
    accountingOpeningConfig,
    activeShopFilter,
    createAccountingEntry,
    deleteAccountingEntry,
    resolvedTheme,
  } = useApp();
  const toast = useToast();

  const [preset, setPreset] = useState<DateRangePreset>('current_fy');
  const [customFrom, setCustomFrom] = useState(() => `${todayIsoDate().slice(0, 7)}-01`);
  const [customTo, setCustomTo] = useState(() => todayIsoDate());
  const [viewMode, setViewMode] = useState<'consolidated' | 'shop_wise'>('consolidated');

  // Expense / Other Income modal
  const [modalOpen, setModalOpen] = useState(false);
  const [entryKind, setEntryKind] = useState<AccountingEntryKind>('expense');
  const [category, setCategory] = useState<AccountingEntryCategory>('Rent');
  const [amount, setAmount] = useState('');
  const [entryDate, setEntryDate] = useState(() => todayIsoDate());
  const [entryShopId, setEntryShopId] = useState(() => (activeShopFilter !== 'all' ? activeShopFilter : shops[0]?.id || ''));
  const [paymentMethod, setPaymentMethod] = useState<Exclude<PaymentMethod, 'credit'>>('cash');
  const [partyOrVendor, setPartyOrVendor] = useState('');
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const isAuthorized = hasUserPermission('view_profit_loss');

  const dataset = useMemo(
    () => ({
      shops,
      products,
      customers,
      suppliers,
      invoices,
      salesReturns,
      customerLedger,
      purchases,
      purchaseReturns,
      supplierLedger,
      stockMovements,
      stockBatches,
      stockTransfers,
      paymentVouchers,
      accountingEntries,
      openingConfig: accountingOpeningConfig,
    }),
    [
      shops,
      products,
      customers,
      suppliers,
      invoices,
      salesReturns,
      customerLedger,
      purchases,
      purchaseReturns,
      supplierLedger,
      stockMovements,
      stockBatches,
      stockTransfers,
      paymentVouchers,
      accountingEntries,
      accountingOpeningConfig,
    ]
  );

  const bounds = useMemo(
    () => getDateRangePresetBounds(preset, undefined, customFrom, customTo),
    [preset, customFrom, customTo]
  );
  const prevBounds = useMemo(() => getPreviousEquivalentPeriod(bounds), [bounds]);

  const currentPnl = useMemo(
    () => computeProfitAndLoss(dataset, bounds, activeShopFilter),
    [dataset, bounds, activeShopFilter]
  );
  const prevPnl = useMemo(
    () => computeProfitAndLoss(dataset, prevBounds, activeShopFilter),
    [dataset, prevBounds, activeShopFilter]
  );

  const shopWiseRows = useMemo(
    () =>
      shops.map((s) => ({
        shop: s,
        pnl: computeProfitAndLoss(dataset, bounds, s.id),
      })),
    [shops, dataset, bounds]
  );

  const periodEntries = useMemo(
    () =>
      accountingEntries.filter(
        (e) =>
          !e.isDeleted &&
          isDateInRange(e.entryDate, bounds) &&
          (activeShopFilter === 'all' || e.shopId === activeShopFilter)
      ),
    [accountingEntries, bounds, activeShopFilter]
  );

  const isDark = resolvedTheme === 'dark';
  const gridStroke = isDark ? '#1e293b' : '#e2e8f0';
  const axisTick = isDark ? '#94a3b8' : '#64748b';
  const tooltipStyle = {
    backgroundColor: isDark ? '#0f172a' : '#ffffff',
    borderColor: isDark ? '#334155' : '#cbd5e1',
    borderRadius: '8px',
    fontSize: '12px',
    color: isDark ? '#f8fafc' : '#0f172a',
  };

  if (!isAuthorized) {
    return (
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center">
        <ShieldAlert className="mx-auto h-8 w-8 text-amber-600 dark:text-amber-400" />
        <h2 className="mt-3 text-lg font-semibold text-slate-900 dark:text-slate-50">
          Restricted financial statement
        </h2>
        <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400 max-w-md mx-auto">
          Profit &amp; Loss statements and operating expense records are restricted to Admin and Manager accounts.
        </p>
      </div>
    );
  }

  const openModal = (kind: AccountingEntryKind) => {
    setEntryKind(kind);
    setCategory(kind === 'expense' ? 'Rent' : 'Interest Income');
    setAmount('');
    setEntryDate(todayIsoDate());
    setEntryShopId(activeShopFilter !== 'all' ? activeShopFilter : shops[0]?.id || '');
    setPaymentMethod('cash');
    setPartyOrVendor('');
    setReference('');
    setNotes('');
    setModalOpen(true);
  };

  const handleSaveEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    const numeric = Number(amount);
    if (!Number.isFinite(numeric) || numeric <= 0) {
      toast.error('Enter a valid amount greater than zero.');
      return;
    }
    setSubmitting(true);
    try {
      const created = await createAccountingEntry({
        entryKind,
        category,
        shopId: entryShopId,
        amount: numeric,
        paymentMethod,
        entryDate,
        partyOrVendor,
        reference,
        notes,
      });
      toast.success(`Recorded ${created.entryNumber}`);
      setModalOpen(false);
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to save entry.'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteEntry = async (id: string) => {
    try {
      await deleteAccountingEntry(id);
      setConfirmDeleteId(null);
      toast.success('Entry removed.');
    } catch (err) {
      toast.error(getErrorMessage(err, 'Could not remove entry.'));
    }
  };

  const lineRows = [
    { label: 'Gross Sales (ex-GST)', cur: currentPnl.grossSales, prev: prevPnl.grossSales, section: 'rev' },
    { label: 'Less: Sales Discounts', cur: -currentPnl.salesDiscounts, prev: -prevPnl.salesDiscounts, section: 'rev' },
    { label: 'Less: Sales Returns (ex-GST)', cur: -currentPnl.salesReturns, prev: -prevPnl.salesReturns, section: 'rev' },
    { label: 'Net Revenue', cur: currentPnl.netRevenue, prev: prevPnl.netRevenue, bold: true },
    { label: 'Inventory Cost of Sold Goods', cur: currentPnl.inventoryCostOfSoldGoods, prev: prevPnl.inventoryCostOfSoldGoods },
    { label: 'Less: Return Cost Reversals', cur: -currentPnl.returnCostReversals, prev: -prevPnl.returnCostReversals },
    { label: 'Cost Adjustments (Damaged)', cur: currentPnl.costAdjustments, prev: prevPnl.costAdjustments },
    { label: 'Total Cost of Goods Sold (COGS)', cur: currentPnl.costOfGoodsSold, prev: prevPnl.costOfGoodsSold, bold: true },
    { label: 'Gross Profit', cur: currentPnl.grossProfit, prev: prevPnl.grossProfit, bold: true, highlight: true },
    { label: 'Other Income', cur: currentPnl.otherIncomeTotal, prev: prevPnl.otherIncomeTotal },
    ...currentPnl.expensesByCategory
      .filter((e) => e.amount > 0 || (prevPnl.expensesByCategory.find((p) => p.category === e.category)?.amount ?? 0) > 0)
      .map((e) => ({
        label: `Expense: ${e.category}`,
        cur: e.amount,
        prev: prevPnl.expensesByCategory.find((p) => p.category === e.category)?.amount ?? 0,
      })),
    { label: 'Total Operating Expenses', cur: currentPnl.operatingExpensesTotal, prev: prevPnl.operatingExpensesTotal, bold: true },
    { label: 'Net Profit', cur: currentPnl.netProfit, prev: prevPnl.netProfit, bold: true, highlight: true },
  ];

  const bridgeChartData = [
    { name: 'Net Revenue', value: currentPnl.netRevenue, fill: '#1d4ed8' },
    { name: 'COGS', value: currentPnl.costOfGoodsSold, fill: '#d97706' },
    { name: 'Gross Profit', value: currentPnl.grossProfit, fill: currentPnl.grossProfit >= 0 ? '#059669' : '#dc2626' },
    { name: 'Other Income', value: currentPnl.otherIncomeTotal, fill: '#0284c7' },
    { name: 'Op. Expenses', value: currentPnl.operatingExpensesTotal, fill: '#ea580c' },
    { name: 'Net Profit', value: currentPnl.netProfit, fill: currentPnl.netProfit >= 0 ? '#059669' : '#dc2626' },
  ];

  const activeShopName =
    activeShopFilter === 'all'
      ? `All Shops (${shops.length})`
      : shops.find((s) => s.id === activeShopFilter)?.name || 'Selected Shop';

  const exportMeta = {
    reportTitle: viewMode === 'shop_wise' ? 'Shop-wise Profit & Loss' : 'Profit & Loss Statement',
    businessName: businessProfile?.legalName || businessProfile?.tradeName || 'TradeNova ERP',
    dateRangeLabel: `${bounds.label} (${bounds.fromDate} to ${bounds.toDate})`,
    shopLabel: activeShopName,
    note: `GST collected (Output GST ${formatINR(currentPnl.outputGstExcluded, false)}) and recoverable Input GST (${formatINR(currentPnl.inputGstExcluded, false)}) are excluded from P&L revenue/cost.`,
  };

  const exportSheet =
    viewMode === 'shop_wise'
      ? {
          sheetName: 'Shop P&L',
          headers: ['Shop', 'Net Revenue', 'COGS', 'Gross Profit', 'GM %', 'Other Income', 'OpEx', 'Net Profit', 'NM %'],
          rows: shopWiseRows.map(({ shop, pnl }) => [
            shop.name,
            pnl.netRevenue,
            pnl.costOfGoodsSold,
            pnl.grossProfit,
            `${pnl.grossProfitMarginPct.toFixed(2)}%`,
            pnl.otherIncomeTotal,
            pnl.operatingExpensesTotal,
            pnl.netProfit,
            `${pnl.netProfitMarginPct.toFixed(2)}%`,
          ]),
          totalsRow: [
            'Consolidated',
            currentPnl.netRevenue,
            currentPnl.costOfGoodsSold,
            currentPnl.grossProfit,
            `${currentPnl.grossProfitMarginPct.toFixed(2)}%`,
            currentPnl.otherIncomeTotal,
            currentPnl.operatingExpensesTotal,
            currentPnl.netProfit,
            `${currentPnl.netProfitMarginPct.toFixed(2)}%`,
          ],
        }
      : {
          sheetName: 'Profit & Loss',
          headers: ['Particulars', 'Current Period (INR)', 'Previous Period (INR)', 'Variance (INR)', 'Change %'],
          rows: lineRows.map((r) => {
            const delta = calcPctChange(r.cur, r.prev);
            return [r.label, r.cur, r.prev, Number((r.cur - r.prev).toFixed(2)), delta.label];
          }),
          totalsRow: [
            'Margins',
            `GM: ${currentPnl.grossProfitMarginPct.toFixed(2)}%`,
            `Prev GM: ${prevPnl.grossProfitMarginPct.toFixed(2)}%`,
            `NM: ${currentPnl.netProfitMarginPct.toFixed(2)}%`,
            `Prev NM: ${prevPnl.netProfitMarginPct.toFixed(2)}%`,
          ],
        };

  return (
    <div className="space-y-6">
      {/* Header Controls */}
      <section className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Accrual Profit &amp; Loss · Excludes GST collected &amp; recoverable input tax · {activeShopName}
          </p>
          <h2 className="mt-1 text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-50">
            Profit &amp; Loss Statement
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <button
            type="button"
            onClick={() => openModal('expense')}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 px-3.5 py-2 text-xs font-medium text-white whitespace-nowrap cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            Record expense
          </button>
          <button
            type="button"
            onClick={() => openModal('other_income')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            Other income
          </button>
        </div>
      </section>

      {/* Filters & Export Toolbar */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <select
            value={preset}
            onChange={(e) => setPreset(e.target.value as DateRangePreset)}
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-100 cursor-pointer"
          >
            {PNL_PRESETS.map((p) => (
              <option key={p.value} value={p.value}>
                {p.label}
              </option>
            ))}
          </select>

          {preset === 'custom' && (
            <>
              <input
                type="date"
                value={customFrom}
                onChange={(e) => setCustomFrom(e.target.value)}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-100"
              />
              <span className="text-xs text-slate-400">to</span>
              <input
                type="date"
                value={customTo}
                onChange={(e) => setCustomTo(e.target.value)}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-100"
              />
            </>
          )}

          <div className="flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-800 p-0.5">
            <button
              type="button"
              onClick={() => setViewMode('consolidated')}
              className={`rounded-md px-2.5 py-1 text-xs font-medium cursor-pointer ${
                viewMode === 'consolidated'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-50 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Consolidated
            </button>
            <button
              type="button"
              onClick={() => setViewMode('shop_wise')}
              className={`rounded-md px-2.5 py-1 text-xs font-medium cursor-pointer ${
                viewMode === 'shop_wise'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-50 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Shop-wise
            </button>
          </div>
        </div>

        <ExportToolbar
          filename={`TradeNova-PL-${bounds.fromDate}-to-${bounds.toDate}`}
          meta={exportMeta}
          sheet={exportSheet}
          businessProfile={businessProfile}
          invoiceSettings={invoiceSettings}
          currencyColumns={viewMode === 'shop_wise' ? [1, 2, 3, 5, 6, 7] : [1, 2, 3]}
        />
      </section>

      {/* Summary KPI Row */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Net Revenue</p>
          <p className="mt-1.5 text-xl font-semibold text-slate-900 dark:text-slate-50 font-mono tabular-nums">
            {formatINR(currentPnl.netRevenue)}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            Excludes {formatINR(currentPnl.outputGstExcluded, false)} Output GST
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Gross Profit</p>
          <p className={`mt-1.5 text-xl font-semibold font-mono tabular-nums ${currentPnl.grossProfit < 0 ? 'text-red-700 dark:text-red-400' : 'text-emerald-700 dark:text-emerald-400'}`}>
            {formatINR(currentPnl.grossProfit)}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            Margin: {currentPnl.grossProfitMarginPct.toFixed(2)}%
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Operating Expenses</p>
          <p className="mt-1.5 text-xl font-semibold text-slate-900 dark:text-slate-50 font-mono tabular-nums">
            {formatINR(currentPnl.operatingExpensesTotal)}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            Other income: {formatINR(currentPnl.otherIncomeTotal, false)}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Net Profit</p>
          <p className={`mt-1.5 text-xl font-semibold font-mono tabular-nums ${currentPnl.netProfit < 0 ? 'text-red-700 dark:text-red-400' : 'text-emerald-700 dark:text-emerald-400'}`}>
            {formatINR(currentPnl.netProfit)}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            Margin: {currentPnl.netProfitMarginPct.toFixed(2)}%
          </p>
        </div>
      </section>

      {/* Main Statement + Visual Chart */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <div className="xl:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="border-b border-slate-200 dark:border-slate-800 px-5 py-3.5">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
              {viewMode === 'shop_wise'
                ? 'Branch-wise Profit & Loss comparison'
                : `${bounds.label} vs ${prevBounds.label}`}
            </h3>
          </div>

          {viewMode === 'shop_wise' ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                    <th className="py-2.5 px-4">Shop</th>
                    <th className="py-2.5 px-3 text-right">Net Revenue</th>
                    <th className="py-2.5 px-3 text-right">COGS</th>
                    <th className="py-2.5 px-3 text-right">Gross Profit</th>
                    <th className="py-2.5 px-3 text-right">OpEx</th>
                    <th className="py-2.5 px-4 text-right">Net Profit</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {shopWiseRows.map(({ shop, pnl }) => (
                    <tr key={shop.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="py-2.5 px-4 font-medium text-slate-900 dark:text-slate-100">{shop.name}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">{formatINR(pnl.netRevenue, false)}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">{formatINR(pnl.costOfGoodsSold, false)}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">{formatINR(pnl.grossProfit, false)}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">{formatINR(pnl.operatingExpensesTotal, false)}</td>
                      <td className={`py-2.5 px-4 text-right font-mono tabular-nums font-semibold ${pnl.netProfit < 0 ? 'text-red-700 dark:text-red-400' : 'text-emerald-700 dark:text-emerald-400'}`}>
                        {formatINR(pnl.netProfit, false)}
                      </td>
                    </tr>
                  ))}
                  <tr className="bg-slate-50 dark:bg-slate-800/50 font-semibold">
                    <td className="py-2.5 px-4">Consolidated</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">{formatINR(currentPnl.netRevenue, false)}</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">{formatINR(currentPnl.costOfGoodsSold, false)}</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">{formatINR(currentPnl.grossProfit, false)}</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">{formatINR(currentPnl.operatingExpensesTotal, false)}</td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums">{formatINR(currentPnl.netProfit, false)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                    <th className="py-2.5 px-5">Particulars</th>
                    <th className="py-2.5 px-3 text-right">Current</th>
                    <th className="py-2.5 px-3 text-right">Previous</th>
                    <th className="py-2.5 px-3 text-right">Variance</th>
                    <th className="py-2.5 px-5 text-right">Change</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {lineRows.map((row) => {
                    const delta = calcPctChange(row.cur, row.prev);
                    const variance = row.cur - row.prev;
                    return (
                      <tr
                        key={row.label}
                        className={
                          row.highlight
                            ? 'bg-slate-50 dark:bg-slate-800/60 font-semibold'
                            : row.bold
                              ? 'font-medium bg-slate-50/50 dark:bg-slate-800/30'
                              : 'hover:bg-slate-50 dark:hover:bg-slate-800/30'
                        }
                      >
                        <td className="py-2.5 px-5 text-slate-800 dark:text-slate-100">{row.label}</td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                          {formatINR(row.cur)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          {formatINR(row.prev)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                          {formatINR(variance)}
                        </td>
                        <td className="py-2.5 px-5 text-right font-mono text-xs tabular-nums text-slate-600 dark:text-slate-400">
                          {delta.label}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="xl:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-col">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
            Earnings breakdown
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
            {bounds.fromDate} to {bounds.toDate}
          </p>
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={bridgeChartData} margin={{ top: 8, right: 10, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
                <XAxis dataKey="name" tick={{ fill: axisTick, fontSize: 10 }} />
                <YAxis tick={{ fill: axisTick, fontSize: 10 }} width={56} />
                <Tooltip contentStyle={tooltipStyle} formatter={(v) => formatINR(Number(v ?? 0))} />
                <Bar dataKey="value" radius={[4, 4, 0, 0]}>
                  {bridgeChartData.map((d) => (
                    <Cell key={d.name} fill={d.fill} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-4 space-y-1 text-xs text-slate-500 dark:text-slate-400 border-t border-slate-200 dark:border-slate-800 pt-3">
            <p>
              • GST collected ({formatINR(currentPnl.outputGstExcluded, false)}) is excluded from revenue.
            </p>
            <p>
              • Recoverable Input GST ({formatINR(currentPnl.inputGstExcluded, false)}) is excluded from inventory cost.
            </p>
            {currentPnl.cogsUsesFallbackCount > 0 && (
              <p className="text-amber-700 dark:text-amber-400">
                • {currentPnl.cogsUsesFallbackCount} invoice line(s) lacked historical stock-out cost movements and used current product WAC cost.
              </p>
            )}
          </div>
        </div>
      </section>

      {/* Operating Expense & Other Income Register */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 px-5 py-3.5">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
              Recorded expenses &amp; other income ({periodEntries.length})
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Feeds directly into Profit &amp; Loss, Cash/Bank Book, Trial Balance, and Balance Sheet
            </p>
          </div>
        </div>
        {periodEntries.length === 0 ? (
          <div className="px-6 py-8 text-center text-sm text-slate-500 dark:text-slate-400">
            No expenses or other income entries recorded in this date range. Click &ldquo;Record expense&rdquo; to add Rent, Salary, Electricity, or other entries.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-2.5 px-4">Date</th>
                  <th className="py-2.5 px-4">Entry No</th>
                  <th className="py-2.5 px-4">Type</th>
                  <th className="py-2.5 px-4">Category</th>
                  <th className="py-2.5 px-4">Party / Notes</th>
                  <th className="py-2.5 px-4">Method</th>
                  <th className="py-2.5 px-4 text-right">Amount</th>
                  <th className="py-2.5 px-4 text-right print:hidden">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {periodEntries.map((entry) => (
                  <tr key={entry.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/30">
                    <td className="py-2.5 px-4 text-xs text-slate-600 dark:text-slate-400 whitespace-nowrap">
                      {formatDate(entry.entryDate)}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-xs text-slate-800 dark:text-slate-200 whitespace-nowrap">
                      {entry.entryNumber}
                    </td>
                    <td className="py-2.5 px-4 text-xs font-medium">
                      <span className={entry.entryKind === 'expense' ? 'text-red-700 dark:text-red-400' : 'text-emerald-700 dark:text-emerald-400'}>
                        {entry.entryKind === 'expense' ? 'Expense' : 'Other Income'}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-slate-800 dark:text-slate-200">{entry.category}</td>
                    <td className="py-2.5 px-4 text-xs text-slate-500 dark:text-slate-400 max-w-xs truncate">
                      {[entry.partyOrVendor, entry.notes].filter(Boolean).join(' · ') || '—'}
                    </td>
                    <td className="py-2.5 px-4 text-xs uppercase text-slate-600 dark:text-slate-400">
                      {entry.paymentMethod.replace('_', ' ')}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                      {formatINR(entry.amount)}
                    </td>
                    <td className="py-2.5 px-4 text-right print:hidden">
                      {confirmDeleteId === entry.id ? (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleDeleteEntry(entry.id)}
                            className="text-xs font-medium text-red-700 dark:text-red-400 hover:underline cursor-pointer"
                          >
                            Confirm
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="text-xs text-slate-500 hover:underline cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(entry.id)}
                          aria-label="Delete entry"
                          className="rounded p-1 text-slate-400 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Modal: Record Expense / Other Income */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-lg rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-5 py-4">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50">
                {entryKind === 'expense' ? 'Record Operating Expense' : 'Record Other Income'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={(e) => void handleSaveEntry(e)} className="p-5 space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Category
                  </label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value as AccountingEntryCategory)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
                  >
                    {(entryKind === 'expense' ? EXPENSE_CATEGORIES : OTHER_INCOME_CATEGORIES).map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Date
                  </label>
                  <input
                    type="date"
                    required
                    value={entryDate}
                    onChange={(e) => setEntryDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Amount (INR)
                  </label>
                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    required
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    placeholder="0.00"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm font-mono text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Payment Method
                  </label>
                  <select
                    value={paymentMethod}
                    onChange={(e) => setPaymentMethod(e.target.value as Exclude<PaymentMethod, 'credit'>)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
                  >
                    <option value="cash">Cash</option>
                    <option value="upi">UPI</option>
                    <option value="bank_transfer">Bank Transfer</option>
                    <option value="cheque">Cheque</option>
                    <option value="card">Card</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Shop / Branch
                  </label>
                  <select
                    value={entryShopId}
                    onChange={(e) => setEntryShopId(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
                  >
                    {shops.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Payee / Source
                  </label>
                  <input
                    type="text"
                    value={partyOrVendor}
                    onChange={(e) => setPartyOrVendor(e.target.value)}
                    placeholder="Landlord, MSEB, Staff..."
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Reference / Notes
                </label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Optional voucher ref or description"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 px-4 py-2 text-xs font-medium text-white disabled:opacity-50 cursor-pointer"
                >
                  {submitting ? 'Saving...' : 'Save entry'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
