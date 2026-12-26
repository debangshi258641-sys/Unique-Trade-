import React, { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  BarChart3,
  Package,
  Plus,
  Receipt,
  ShoppingCart,
  Store,
  TrendingUp,
  Truck,
  Users,
} from 'lucide-react';
import { useApp } from '@/src/contexts/AppContext';
import { computeDashboardAnalytics, type PctChangeResult } from '@/src/lib/analyticsMath';
import { formatINR, formatNumber } from '@/src/lib/format';
import { resolveBatchExpiryStatus } from '@/src/lib/inventoryMath';
import type { NavModule } from '@/src/types/erp';

const CHART_COLORS = ['#1d4ed8', '#0284c7', '#059669', '#d97706', '#7c3aed', '#dc2626', '#475569', '#0891b2'];

function DeltaLine({ delta, periodLabel }: { delta: PctChangeResult; periodLabel: string }) {
  const colorClass =
    delta.direction === 'up'
      ? 'text-emerald-700 dark:text-emerald-400'
      : delta.direction === 'down'
        ? 'text-red-700 dark:text-red-400'
        : 'text-slate-500 dark:text-slate-400';

  return (
    <p className={`mt-2 flex items-center gap-1 text-xs tabular-nums ${colorClass}`}>
      {delta.direction === 'up' && <ArrowUpRight className="h-3.5 w-3.5 shrink-0" />}
      {delta.direction === 'down' && <ArrowDownRight className="h-3.5 w-3.5 shrink-0" />}
      <span className="font-medium">{delta.label}</span>
      <span className="text-slate-500 dark:text-slate-400">vs {periodLabel}</span>
    </p>
  );
}

function formatAxisCompact(val: number): string {
  const abs = Math.abs(val);
  if (abs >= 10000000) return `₹${(val / 10000000).toFixed(1)}Cr`;
  if (abs >= 100000) return `₹${(val / 100000).toFixed(1)}L`;
  if (abs >= 1000) return `₹${(val / 1000).toFixed(0)}k`;
  return `₹${Math.round(val)}`;
}

export function DashboardView() {
  const {
    businessProfile,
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
    setActiveModule,
    resolvedTheme,
  } = useApp();

  const [trendMode, setTrendMode] = useState<'daily' | 'weekly' | 'monthly' | 'yearly'>('daily');
  const [compareMode, setCompareMode] = useState<'sales_purchases' | 'rev_expenses'>('sales_purchases');
  const [topMode, setTopMode] = useState<'products' | 'customers' | 'suppliers'>('products');
  const [distMode, setDistMode] = useState<'category' | 'payment'>('category');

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

  const activeShop = useMemo(
    () => (activeShopFilter === 'all' ? null : shops.find((s) => s.id === activeShopFilter) ?? null),
    [activeShopFilter, shops]
  );

  const analytics = useMemo(
    () =>
      computeDashboardAnalytics(
        {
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
        },
        activeShopFilter
      ),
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
      activeShopFilter,
    ]
  );

  const scopedProducts = useMemo(
    () => (activeShopFilter === 'all' ? products : products.filter((p) => p.shopId === activeShopFilter)),
    [products, activeShopFilter]
  );

  const lowStockList = useMemo(
    () =>
      scopedProducts
        .filter((p) => p.stockQty <= p.reorderLevel)
        .sort((a, b) => a.stockQty - b.stockQty)
        .slice(0, 6),
    [scopedProducts]
  );

  const expiringBatchCount = useMemo(() => {
    const scoped =
      activeShopFilter === 'all' ? stockBatches : stockBatches.filter((b) => b.shopId === activeShopFilter);
    return scoped.filter((b) => {
      const st = resolveBatchExpiryStatus(b.expiryDate);
      return st === 'expired' || st === 'expiring_soon';
    }).length;
  }, [stockBatches, activeShopFilter]);

  const trendData = useMemo(() => {
    if (trendMode === 'daily') return analytics.charts.dailySeries.map((d) => ({ label: d.label, value: d.sales }));
    if (trendMode === 'weekly') return analytics.charts.weeklySeries.map((d) => ({ label: d.label, value: d.revenue }));
    if (trendMode === 'monthly') return analytics.charts.monthlySeries.map((d) => ({ label: d.label, value: d.revenue }));
    return analytics.charts.yearlySeries.map((d) => ({ label: d.label, value: d.revenue }));
  }, [analytics.charts, trendMode]);

  const topChartData = useMemo(() => {
    if (topMode === 'products') return analytics.charts.topProducts;
    if (topMode === 'customers') return analytics.charts.topCustomers;
    return analytics.charts.topSuppliers;
  }, [analytics.charts, topMode]);

  const distChartData = useMemo(() => {
    if (distMode === 'category') return analytics.charts.categorySales;
    return analytics.charts.paymentMethods.map((m) => ({ name: m.method, value: m.amount }));
  }, [analytics.charts, distMode]);

  const hasAnyData =
    scopedProducts.length > 0 || customers.length > 0 || suppliers.length > 0 || invoices.length > 0;
  const { kpis } = analytics;

  return (
    <div className="space-y-6">
      {/* Header summary strip */}
      <section className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {activeShop ? `${activeShop.name} (${activeShop.code})` : `All shops (${shops.length})`}
            {' · '}
            INR ({businessProfile?.invoicePrefix || 'TN'} series)
            {' · '}
            Live local database analytics
          </p>
          <h2 className="mt-1 text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-50">
            {businessProfile?.tradeName || businessProfile?.legalName || 'Business Overview'}
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveModule('billing')}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 px-3.5 py-2 text-sm font-medium text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Receipt className="h-4 w-4" />
            New invoice
          </button>
          <button
            type="button"
            onClick={() => setActiveModule('purchases')}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ShoppingCart className="h-4 w-4" />
            Purchase
          </button>
          <button
            type="button"
            onClick={() => setActiveModule('reports')}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <BarChart3 className="h-4 w-4" />
            Reports
          </button>
          <button
            type="button"
            onClick={() => setActiveModule('profit_loss')}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <TrendingUp className="h-4 w-4" />
            P&amp;L
          </button>
        </div>
      </section>

      {/* Row 1: Today's Performance */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Today&apos;s sales</p>
          <p className="mt-1.5 text-xl font-semibold text-slate-900 dark:text-slate-50 font-mono tabular-nums">
            {formatINR(kpis.todaySales.value)}
          </p>
          <DeltaLine delta={kpis.todaySales.delta} periodLabel="yesterday" />
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Today&apos;s purchases</p>
          <p className="mt-1.5 text-xl font-semibold text-slate-900 dark:text-slate-50 font-mono tabular-nums">
            {formatINR(kpis.todayPurchases.value)}
          </p>
          <DeltaLine delta={kpis.todayPurchases.delta} periodLabel="yesterday" />
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Today&apos;s gross profit</p>
          <p className={`mt-1.5 text-xl font-semibold font-mono tabular-nums ${kpis.todayGrossProfit.value < 0 ? 'text-red-700 dark:text-red-400' : 'text-slate-900 dark:text-slate-50'}`}>
            {formatINR(kpis.todayGrossProfit.value)}
          </p>
          <DeltaLine delta={kpis.todayGrossProfit.delta} periodLabel="yesterday" />
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Today&apos;s net profit</p>
          <p className={`mt-1.5 text-xl font-semibold font-mono tabular-nums ${kpis.todayNetProfit.value < 0 ? 'text-red-700 dark:text-red-400' : 'text-slate-900 dark:text-slate-50'}`}>
            {formatINR(kpis.todayNetProfit.value)}
          </p>
          <DeltaLine delta={kpis.todayNetProfit.delta} periodLabel="yesterday" />
        </div>
      </section>

      {/* Row 2: Monthly Financial Performance */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Monthly sales</p>
          <p className="mt-1.5 text-xl font-semibold text-slate-900 dark:text-slate-50 font-mono tabular-nums">
            {formatINR(kpis.monthlySales.value)}
          </p>
          <DeltaLine delta={kpis.monthlySales.delta} periodLabel="last month" />
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Monthly purchases</p>
          <p className="mt-1.5 text-xl font-semibold text-slate-900 dark:text-slate-50 font-mono tabular-nums">
            {formatINR(kpis.monthlyPurchases.value)}
          </p>
          <DeltaLine delta={kpis.monthlyPurchases.delta} periodLabel="last month" />
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Monthly net profit</p>
          <p className={`mt-1.5 text-xl font-semibold font-mono tabular-nums ${kpis.monthlyNetProfit.value < 0 ? 'text-red-700 dark:text-red-400' : 'text-slate-900 dark:text-slate-50'}`}>
            {formatINR(kpis.monthlyNetProfit.value)}
          </p>
          <DeltaLine delta={kpis.monthlyNetProfit.delta} periodLabel="last month" />
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Monthly expenses</p>
          <p className="mt-1.5 text-xl font-semibold text-slate-900 dark:text-slate-50 font-mono tabular-nums">
            {formatINR(kpis.totalExpenses.value)}
          </p>
          <DeltaLine delta={kpis.totalExpenses.delta} periodLabel="last month" />
        </div>
      </section>

      {/* Row 3: Working Capital & Master Counts */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-9 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800">
          {[
            { label: 'Stock value', value: formatINR(kpis.totalStockValue, false) },
            { label: 'Receivables', value: formatINR(kpis.outstandingReceivables, false) },
            { label: 'Payables', value: formatINR(kpis.outstandingPayables, false) },
            { label: 'Cash balance', value: formatINR(kpis.cashBalance, false) },
            { label: 'Bank balance', value: formatINR(kpis.bankBalance, false) },
            { label: 'Customers', value: formatNumber(kpis.totalCustomers) },
            { label: 'Suppliers', value: formatNumber(kpis.totalSuppliers) },
            { label: 'Low stock', value: formatNumber(kpis.lowStockProducts) },
            { label: 'Total invoices', value: formatNumber(kpis.totalInvoices) },
          ].map((item) => (
            <div key={item.label} className="p-3.5">
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">
                {item.label}
              </p>
              <p className="mt-1 text-sm font-semibold text-slate-900 dark:text-slate-100 font-mono tabular-nums truncate">
                {item.value}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* First-run setup guide when no master records exist */}
      {!hasAnyData && (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
          <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50">
            Workspace ready — add business records to populate live charts
          </h3>
          <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400 max-w-2xl">
            Every KPI card and chart above calculates strictly from your saved IndexedDB invoices,
            purchases, stock movements, vouchers, and expenses with zero fabricated figures.
          </p>
          <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {[
              { label: 'Add products', desc: 'SKUs, HSN, GST & stock', icon: Package, target: 'inventory' as NavModule },
              { label: 'Add customers', desc: 'Credit limits & balances', icon: Users, target: 'customers' as NavModule },
              { label: 'Add suppliers', desc: 'Vendor terms & payables', icon: Truck, target: 'suppliers' as NavModule },
              { label: 'Manage shops', desc: 'Branches & stock scope', icon: Store, target: 'shops' as NavModule },
            ].map(({ label, desc, icon: Icon, target }) => (
              <button
                key={target}
                type="button"
                onClick={() => setActiveModule(target)}
                className="flex items-start gap-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-4 text-left hover:border-blue-400 dark:hover:border-blue-600 transition-colors cursor-pointer"
              >
                <Icon className="h-4 w-4 text-blue-700 dark:text-blue-400 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <p className="text-sm font-medium text-slate-900 dark:text-slate-100">{label}</p>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{desc}</p>
                </div>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Charts Row 1: Revenue Trend & Sales vs Purchases / Expenses */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50">
                Revenue trend
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">Net ex-GST sales revenue</p>
            </div>
            <div className="flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-800 p-0.5">
              {(['daily', 'weekly', 'monthly', 'yearly'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setTrendMode(m)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium capitalize transition-colors whitespace-nowrap cursor-pointer ${
                    trendMode === m
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-50 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={trendData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="revGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#1d4ed8" stopOpacity={0.22} />
                    <stop offset="95%" stopColor="#1d4ed8" stopOpacity={0.01} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
                <XAxis dataKey="label" tick={{ fill: axisTick, fontSize: 11 }} />
                <YAxis tickFormatter={formatAxisCompact} tick={{ fill: axisTick, fontSize: 11 }} width={58} />
                <Tooltip contentStyle={tooltipStyle} formatter={(v) => [formatINR(Number(v ?? 0)), 'Revenue']} />
                <Area type="monotone" dataKey="value" stroke="#1d4ed8" strokeWidth={2} fill="url(#revGrad)" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50">
                {compareMode === 'sales_purchases' ? 'Sales vs purchases' : 'Revenue vs expenses'}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">Rolling 12-month comparison</p>
            </div>
            <div className="flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-800 p-0.5">
              <button
                type="button"
                onClick={() => setCompareMode('sales_purchases')}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  compareMode === 'sales_purchases'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-50 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                Sales vs Purchases
              </button>
              <button
                type="button"
                onClick={() => setCompareMode('rev_expenses')}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  compareMode === 'rev_expenses'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-50 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                Revenue vs Expenses
              </button>
            </div>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={analytics.charts.monthlySeries} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
                <XAxis dataKey="label" tick={{ fill: axisTick, fontSize: 11 }} />
                <YAxis tickFormatter={formatAxisCompact} tick={{ fill: axisTick, fontSize: 11 }} width={58} />
                <Tooltip contentStyle={tooltipStyle} formatter={(v) => formatINR(Number(v ?? 0))} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Bar dataKey="revenue" name="Revenue" fill="#1d4ed8" radius={[3, 3, 0, 0]} />
                {compareMode === 'sales_purchases' ? (
                  <Bar dataKey="purchases" name="Purchases" fill="#0284c7" radius={[3, 3, 0, 0]} />
                ) : (
                  <Bar dataKey="expenses" name="Expenses" fill="#d97706" radius={[3, 3, 0, 0]} />
                )}
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </section>

      {/* Charts Row 2: Profit Trend & Top Products/Customers/Suppliers */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="mb-4">
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50">
              Gross &amp; net profit trend
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Monthly profit after COGS and operating expenses
            </p>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={analytics.charts.monthlySeries} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
                <XAxis dataKey="label" tick={{ fill: axisTick, fontSize: 11 }} />
                <YAxis tickFormatter={formatAxisCompact} tick={{ fill: axisTick, fontSize: 11 }} width={58} />
                <Tooltip contentStyle={tooltipStyle} formatter={(v) => formatINR(Number(v ?? 0))} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Line type="monotone" dataKey="grossProfit" name="Gross Profit" stroke="#059669" strokeWidth={2} dot={{ r: 2.5 }} />
                <Line type="monotone" dataKey="netProfit" name="Net Profit" stroke="#1d4ed8" strokeWidth={2} dot={{ r: 2.5 }} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50">
                Top {topMode}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">Current financial year ranking</p>
            </div>
            <div className="flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-800 p-0.5">
              {(['products', 'customers', 'suppliers'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setTopMode(m)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium capitalize transition-colors whitespace-nowrap cursor-pointer ${
                    topMode === m
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-50 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>
          {topChartData.length === 0 ? (
            <div className="flex h-64 items-center justify-center text-xs text-slate-500 dark:text-slate-400">
              No finalized {topMode === 'suppliers' ? 'purchases' : 'sales'} recorded in the current financial year.
            </div>
          ) : (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={topChartData} layout="vertical" margin={{ top: 4, right: 18, left: 8, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
                  <XAxis type="number" tickFormatter={formatAxisCompact} tick={{ fill: axisTick, fontSize: 11 }} />
                  <YAxis type="category" dataKey="name" tick={{ fill: axisTick, fontSize: 11 }} width={110} />
                  <Tooltip contentStyle={tooltipStyle} formatter={(v) => [formatINR(Number(v ?? 0)), 'Total']} />
                  <Bar dataKey="value" fill="#0284c7" radius={[0, 3, 3, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </section>

      {/* Charts Row 3: Category / Payment Distribution, Shop Performance & Inventory Valuation */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50">
              {distMode === 'category' ? 'Category sales' : 'Payment methods'}
            </h3>
            <div className="flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-800 p-0.5">
              <button
                type="button"
                onClick={() => setDistMode('category')}
                className={`rounded-md px-2 py-1 text-xs font-medium cursor-pointer ${
                  distMode === 'category'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-50 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Category
              </button>
              <button
                type="button"
                onClick={() => setDistMode('payment')}
                className={`rounded-md px-2 py-1 text-xs font-medium cursor-pointer ${
                  distMode === 'payment'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-50 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Payment
              </button>
            </div>
          </div>
          {distChartData.length === 0 ? (
            <div className="flex h-56 items-center justify-center text-xs text-slate-500 dark:text-slate-400">
              No sales data recorded yet.
            </div>
          ) : (
            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={distChartData}
                    dataKey="value"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    innerRadius={45}
                    outerRadius={78}
                    paddingAngle={2}
                  >
                    {distChartData.map((entry, idx) => (
                      <Cell key={entry.name} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip contentStyle={tooltipStyle} formatter={(v) => formatINR(Number(v ?? 0))} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                </PieChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50">
            Shop-wise revenue &amp; profit
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mb-3">Current financial year</p>
          {analytics.charts.shopPerformance.length === 0 ? (
            <div className="flex h-56 items-center justify-center text-xs text-slate-500 dark:text-slate-400">
              No shops configured.
            </div>
          ) : (
            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={analytics.charts.shopPerformance} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
                  <XAxis dataKey="name" tick={{ fill: axisTick, fontSize: 11 }} />
                  <YAxis tickFormatter={formatAxisCompact} tick={{ fill: axisTick, fontSize: 11 }} width={52} />
                  <Tooltip contentStyle={tooltipStyle} formatter={(v) => formatINR(Number(v ?? 0))} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Bar dataKey="revenue" name="Revenue" fill="#1d4ed8" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="netProfit" name="Net Profit" fill="#059669" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50">
            Inventory valuation
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mb-3">WAC purchase cost by category</p>
          {analytics.charts.inventoryValuationChart.length === 0 ? (
            <div className="flex h-56 items-center justify-center text-xs text-slate-500 dark:text-slate-400">
              No inventory records yet.
            </div>
          ) : (
            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={analytics.charts.inventoryValuationChart} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
                  <XAxis dataKey="name" tick={{ fill: axisTick, fontSize: 11 }} />
                  <YAxis tickFormatter={formatAxisCompact} tick={{ fill: axisTick, fontSize: 11 }} width={52} />
                  <Tooltip contentStyle={tooltipStyle} formatter={(v) => [formatINR(Number(v ?? 0)), 'Cost Value']} />
                  <Bar dataKey="value" fill="#7c3aed" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </section>

      {/* Stock Alert Table */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col">
        <div className="flex items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 px-5 py-4">
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50">
              Stock alerts
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {kpis.lowStockProducts} low / out-of-stock SKU{kpis.lowStockProducts === 1 ? '' : 's'}
              {expiringBatchCount > 0 ? ` · ${expiringBatchCount} expiring/expired batch${expiringBatchCount === 1 ? '' : 'es'}` : ''}
            </p>
          </div>
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={() => setActiveModule('inventory')}
              className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline whitespace-nowrap cursor-pointer"
            >
              View inventory
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setActiveModule('inventory')}
              className="hidden sm:inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              Add stock
            </button>
          </div>
        </div>

        {lowStockList.length === 0 ? (
          <div className="px-6 py-8 text-center">
            <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
              {scopedProducts.length === 0 ? 'No products added yet' : 'All saved products are above reorder levels'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-2.5 px-5">Product</th>
                  <th className="py-2.5 px-4">SKU</th>
                  <th className="py-2.5 px-4 text-right">Stock</th>
                  <th className="py-2.5 px-4 text-right">Reorder</th>
                  <th className="py-2.5 px-5">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-sm">
                {lowStockList.map((product) => {
                  const isOut = product.stockQty <= 0;
                  return (
                    <tr key={product.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors">
                      <td className="py-2.5 px-5 font-medium text-slate-900 dark:text-slate-100">{product.name}</td>
                      <td className="py-2.5 px-4 font-mono text-xs text-slate-500 dark:text-slate-400">{product.sku}</td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                        {formatNumber(product.stockQty)} {product.unit}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {formatNumber(product.reorderLevel)}
                      </td>
                      <td className="py-2.5 px-5">
                        <span
                          className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${
                            isOut ? 'text-red-700 dark:text-red-400' : 'text-amber-700 dark:text-amber-400'
                          }`}
                        >
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                          {isOut ? 'Out of stock' : 'Low stock'}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
