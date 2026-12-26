import React, { useMemo, useState } from 'react';
import { Info, ShieldAlert, Settings2, X } from 'lucide-react';
import { useApp } from '@/src/contexts/AppContext';
import { useToast } from '@/src/components/ui/ToastProvider';
import { ExportToolbar } from '@/src/components/reports/ExportToolbar';
import { ReportDataTable, type ReportColumn } from '@/src/components/reports/ReportDataTable';
import {
  computeAccountingReports,
  computeGstReports,
  computeInventoryReports,
  computePartyReports,
  computePurchaseReports,
  computeSalesReports,
  getDateRangePresetBounds,
  type DateRangePreset,
  type ReportFilterState,
} from '@/src/lib/analyticsMath';
import { formatDate, formatINR } from '@/src/lib/format';
import { todayIsoDate } from '@/src/lib/khataMath';
import type { ReportSheetData } from '@/src/lib/reportExport';
import type { Invoice } from '@/src/types/erp';

type ReportCategory = 'sales' | 'purchases' | 'inventory' | 'parties' | 'gst' | 'accounting';

const DATE_PRESETS: { value: DateRangePreset; label: string }[] = [
  { value: 'today', label: 'Today' },
  { value: 'yesterday', label: 'Yesterday' },
  { value: 'this_week', label: 'This Week' },
  { value: 'this_month', label: 'This Month' },
  { value: 'last_month', label: 'Last Month' },
  { value: 'this_quarter', label: 'This Quarter' },
  { value: 'current_fy', label: 'Current FY (Apr–Mar)' },
  { value: 'previous_fy', label: 'Previous FY' },
  { value: 'custom', label: 'Custom Range' },
];

export function ReportsView() {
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
    updateAccountingOpeningConfig,
    activeShopFilter,
  } = useApp();
  const toast = useToast();

  const [categoryTab, setCategoryTab] = useState<ReportCategory>('sales');
  const [subTab, setSubTab] = useState<string>('daily');

  const [filters, setFilters] = useState<ReportFilterState>(() => ({
    preset: 'current_fy',
    fromDate: `${todayIsoDate().slice(0, 4)}-04-01`,
    toDate: todayIsoDate(),
    shopId: activeShopFilter,
    warehouse: 'all',
    customerId: 'all',
    supplierId: 'all',
    productId: 'all',
    category: 'all',
    paymentMethod: 'all',
    gstType: 'all',
  }));

  // Keep global shop scope synced when header selector changes
  const effectiveFilters: ReportFilterState = useMemo(
    () => ({ ...filters, shopId: activeShopFilter !== 'all' ? activeShopFilter : filters.shopId }),
    [filters, activeShopFilter]
  );

  // Drill-down modal for sales invoices
  const [drillInvoice, setDrillInvoice] = useState<Invoice | null>(null);

  // Opening Cash / Bank / Capital modal
  const [openingModalOpen, setOpeningModalOpen] = useState(false);
  const [openCash, setOpenCash] = useState(String(accountingOpeningConfig.openingCashBalance));
  const [openBank, setOpenBank] = useState(String(accountingOpeningConfig.openingBankBalance));
  const [openEquity, setOpenEquity] = useState(String(accountingOpeningConfig.openingCapitalEquity));

  const switchCategory = (next: ReportCategory) => {
    setCategoryTab(next);
    if (next === 'sales') setSubTab('daily');
    else if (next === 'purchases') setSubTab('daily');
    else if (next === 'inventory') setSubTab('current');
    else if (next === 'parties') setSubTab('cust_outstanding');
    else if (next === 'gst') setSubTab('summary');
    else setSubTab('cash_book');
  };

  const isFinanceAuthorized =
    hasUserPermission('view_consolidated_reports') ||
    hasUserPermission('view_trial_balance') ||
    hasUserPermission('view_profit_loss');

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
    () => getDateRangePresetBounds(effectiveFilters.preset, undefined, effectiveFilters.fromDate, effectiveFilters.toDate),
    [effectiveFilters.preset, effectiveFilters.fromDate, effectiveFilters.toDate]
  );

  const warehouses = useMemo(
    () => Array.from(new Set(products.map((p) => p.warehouseLocation?.trim() || 'Unassigned'))).sort(),
    [products]
  );
  const categories = useMemo(
    () => Array.from(new Set(products.map((p) => p.category?.trim() || 'Uncategorized'))).sort(),
    [products]
  );

  const sales = useMemo(() => computeSalesReports(dataset, effectiveFilters), [dataset, effectiveFilters]);
  const purch = useMemo(() => computePurchaseReports(dataset, effectiveFilters), [dataset, effectiveFilters]);
  const inv = useMemo(() => computeInventoryReports(dataset, effectiveFilters), [dataset, effectiveFilters]);
  const parties = useMemo(() => computePartyReports(dataset, effectiveFilters), [dataset, effectiveFilters]);
  const gst = useMemo(() => computeGstReports(dataset, effectiveFilters), [dataset, effectiveFilters]);
  const acc = useMemo(() => computeAccountingReports(dataset, effectiveFilters), [dataset, effectiveFilters]);

  const activeShopLabel =
    effectiveFilters.shopId === 'all'
      ? `All Shops (${shops.length})`
      : shops.find((s) => s.id === effectiveFilters.shopId)?.name || 'Selected Shop';

  // Save opening balance configuration
  const saveOpeningBalances = (e: React.FormEvent) => {
    e.preventDefault();
    updateAccountingOpeningConfig({
      openingCashBalance: Number(openCash) || 0,
      openingBankBalance: Number(openBank) || 0,
      openingCapitalEquity: Number(openEquity) || 0,
    });
    setOpeningModalOpen(false);
    toast.success('Opening cash, bank & capital balances updated.');
  };

  // Build active table + export payload dynamically
  const activeExport = useMemo((): {
    title: string;
    sheet: ReportSheetData;
    extraSheets?: ReportSheetData[];
    currencyColumns?: number[];
    note?: string;
    node: React.ReactNode;
  } => {
    const salesPeriodCols: ReportColumn<any>[] = [
      { key: 'label', label: 'Period / Group', accessor: (r) => r.label },
      { key: 'invoiceCount', label: 'Invoices', align: 'right', format: 'number', accessor: (r) => r.invoiceCount },
      { key: 'taxableValue', label: 'Taxable Value', align: 'right', format: 'currency', accessor: (r) => r.taxableValue },
      { key: 'discount', label: 'Discount', align: 'right', format: 'currency', accessor: (r) => r.discount },
      { key: 'taxAmount', label: 'GST Tax', align: 'right', format: 'currency', accessor: (r) => r.taxAmount },
      { key: 'grandTotal', label: 'Grand Total', align: 'right', format: 'currency', accessor: (r) => r.grandTotal },
      { key: 'paidAmount', label: 'Paid', align: 'right', format: 'currency', accessor: (r) => r.paidAmount },
      { key: 'balanceDue', label: 'Balance Due', align: 'right', format: 'currency', accessor: (r) => r.balanceDue },
    ];

    const wrapSalesRows = (title: string, rows: any[]) => ({
      title,
      currencyColumns: [2, 3, 4, 5, 6, 7],
      sheet: {
        sheetName: title,
        headers: ['Period / Group', 'Invoices', 'Taxable Value', 'Discount', 'GST Tax', 'Grand Total', 'Paid', 'Balance Due'],
        rows: rows.map((r) => [r.label, r.invoiceCount, r.taxableValue, r.discount, r.taxAmount, r.grandTotal, r.paidAmount, r.balanceDue]),
        totalsRow: [
          'Total',
          sales.totals.invoiceCount,
          sales.totals.taxableTotal,
          sales.totals.discountTotal,
          sales.totals.taxTotal,
          sales.totals.grossTotal,
          sales.totals.paidTotal,
          sales.totals.creditDueTotal,
        ],
      },
      node: <ReportDataTable rows={rows} columns={salesPeriodCols} />,
    });

    // ---- SALES ----
    if (categoryTab === 'sales') {
      if (subTab === 'daily') return wrapSalesRows('Daily Sales Report', sales.daily);
      if (subTab === 'weekly') return wrapSalesRows('Weekly Sales Report', sales.weekly);
      if (subTab === 'monthly') return wrapSalesRows('Monthly Sales Report', sales.monthly);
      if (subTab === 'quarterly') return wrapSalesRows('Quarterly Sales Report', sales.quarterly);
      if (subTab === 'fy') return wrapSalesRows('Financial Year Sales Report', sales.financialYear);
      if (subTab === 'category') return wrapSalesRows('Category-wise Sales Report', sales.byCategory);
      if (subTab === 'customer') return wrapSalesRows('Customer-wise Sales Report', sales.byCustomer);
      if (subTab === 'shop') return wrapSalesRows('Shop-wise Sales Report', sales.byShop);
      if (subTab === 'staff') return wrapSalesRows('Staff-wise Sales Report', sales.byStaff);
      if (subTab === 'product') {
        const cols: ReportColumn<any>[] = [
          { key: 'productName', label: 'Product', accessor: (r) => r.productName },
          { key: 'sku', label: 'SKU', format: 'mono', accessor: (r) => r.sku },
          { key: 'category', label: 'Category', accessor: (r) => r.category },
          { key: 'baseQtySold', label: 'Base Qty Sold', align: 'right', format: 'number', accessor: (r) => r.baseQtySold },
          { key: 'taxableSales', label: 'Taxable Sales', align: 'right', format: 'currency', accessor: (r) => r.taxableSales },
          { key: 'discount', label: 'Discount', align: 'right', format: 'currency', accessor: (r) => r.discount },
          { key: 'taxAmount', label: 'Tax', align: 'right', format: 'currency', accessor: (r) => r.taxAmount },
          { key: 'grossSales', label: 'Total Sales', align: 'right', format: 'currency', accessor: (r) => r.grossSales },
        ];
        return {
          title: 'Product-wise Sales Report',
          currencyColumns: [4, 5, 6, 7],
          sheet: {
            sheetName: 'Product Sales',
            headers: cols.map((c) => c.label),
            rows: sales.byProduct.map((r) => [r.productName, r.sku, r.category, r.baseQtySold, r.taxableSales, r.discount, r.taxAmount, r.grossSales]),
          },
          node: <ReportDataTable rows={sales.byProduct} columns={cols} />,
        };
      }
      if (subTab === 'returns') {
        const cols: ReportColumn<any>[] = [
          { key: 'returnDate', label: 'Return Date', accessor: (r) => formatDate(r.returnDate) },
          { key: 'returnNumber', label: 'Credit Note', format: 'mono', accessor: (r) => r.returnNumber },
          { key: 'originalInvoiceNumber', label: 'Invoice Ref', format: 'mono', accessor: (r) => r.originalInvoiceNumber },
          { key: 'customerName', label: 'Customer', accessor: (r) => r.customerName },
          { key: 'reason', label: 'Reason', accessor: (r) => r.reason || '—' },
          { key: 'totalTaxReversed', label: 'Tax Reversed', align: 'right', format: 'currency', accessor: (r) => r.totalTaxReversed },
          { key: 'totalRefundAmount', label: 'Refund Total', align: 'right', format: 'currency', accessor: (r) => r.totalRefundAmount },
        ];
        return {
          title: 'Sales Return Report',
          currencyColumns: [5, 6],
          sheet: {
            sheetName: 'Sales Returns',
            headers: cols.map((c) => c.label),
            rows: sales.filteredReturns.map((r) => [r.returnDate, r.returnNumber, r.originalInvoiceNumber, r.customerName, r.reason, r.totalTaxReversed, r.totalRefundAmount]),
          },
          node: <ReportDataTable rows={sales.filteredReturns} columns={cols} />,
        };
      }

      // Invoice-level register for gst_sales, non_gst_sales, discounts, cash_sales, credit_sales
      const subset = sales.filteredInvoices.filter((i) => {
        if (subTab === 'gst_sales') return i.mode === 'gst';
        if (subTab === 'non_gst_sales') return i.mode === 'non_gst';
        if (subTab === 'discounts') return i.totals.totalDiscount > 0;
        if (subTab === 'cash_sales') return i.balanceDue <= 0;
        if (subTab === 'credit_sales') return i.balanceDue > 0;
        return true;
      });
      const cols: ReportColumn<Invoice>[] = [
        { key: 'invoiceDate', label: 'Date', accessor: (r) => formatDate(r.invoiceDate) },
        { key: 'invoiceNumber', label: 'Invoice No', format: 'mono', accessor: (r) => r.invoiceNumber },
        { key: 'customerName', label: 'Customer', accessor: (r) => r.customerName },
        { key: 'mode', label: 'Mode', accessor: (r) => (r.mode === 'gst' ? 'GST' : 'Non-GST') },
        { key: 'discount', label: 'Discount', align: 'right', format: 'currency', accessor: (r) => r.totals.totalDiscount },
        { key: 'tax', label: 'GST Tax', align: 'right', format: 'currency', accessor: (r) => r.totals.totalTax },
        { key: 'grandTotal', label: 'Total', align: 'right', format: 'currency', accessor: (r) => r.totals.grandTotal },
        { key: 'balanceDue', label: 'Due', align: 'right', format: 'currency', accessor: (r) => r.balanceDue },
      ];
      return {
        title:
          subTab === 'gst_sales'
            ? 'GST Sales Report'
            : subTab === 'non_gst_sales'
              ? 'Non-GST Sales Report'
              : subTab === 'discounts'
                ? 'Sales Discount Report'
                : subTab === 'cash_sales'
                  ? 'Cash / Settled Sales Report'
                  : 'Credit Sales Report',
        currencyColumns: [4, 5, 6, 7],
        sheet: {
          sheetName: 'Invoice Drilldown',
          headers: cols.map((c) => c.label),
          rows: subset.map((r) => [r.invoiceDate, r.invoiceNumber, r.customerName, r.mode.toUpperCase(), r.totals.totalDiscount, r.totals.totalTax, r.totals.grandTotal, r.balanceDue]),
        },
        node: (
          <ReportDataTable
            rows={subset}
            columns={cols}
            onRowClick={(invRow) => setDrillInvoice(invRow)}
          />
        ),
      };
    }

    // ---- PURCHASES ----
    if (categoryTab === 'purchases') {
      const pCols: ReportColumn<any>[] = [
        { key: 'label', label: 'Period / Party / Shop', accessor: (r) => r.label },
        { key: 'billCount', label: 'Bills', align: 'right', format: 'number', accessor: (r) => r.billCount },
        { key: 'taxableValue', label: 'Taxable', align: 'right', format: 'currency', accessor: (r) => r.taxableValue },
        { key: 'taxAmount', label: 'GST Input', align: 'right', format: 'currency', accessor: (r) => r.taxAmount },
        { key: 'grandTotal', label: 'Grand Total', align: 'right', format: 'currency', accessor: (r) => r.grandTotal },
        { key: 'paidAmount', label: 'Paid', align: 'right', format: 'currency', accessor: (r) => r.paidAmount },
        { key: 'balanceDue', label: 'Outstanding', align: 'right', format: 'currency', accessor: (r) => r.balanceDue },
      ];
      const wrapP = (title: string, rows: any[]) => ({
        title,
        currencyColumns: [2, 3, 4, 5, 6],
        sheet: {
          sheetName: title,
          headers: pCols.map((c) => c.label),
          rows: rows.map((r) => [r.label, r.billCount, r.taxableValue, r.taxAmount, r.grandTotal, r.paidAmount, r.balanceDue]),
        },
        node: <ReportDataTable rows={rows} columns={pCols} />,
      });
      if (subTab === 'daily') return wrapP('Daily Purchase Report', purch.daily);
      if (subTab === 'monthly') return wrapP('Monthly Purchase Report', purch.monthly);
      if (subTab === 'yearly') return wrapP('Yearly Purchase Report', purch.yearly);
      if (subTab === 'supplier') return wrapP('Supplier-wise Purchase Report', purch.bySupplier);
      if (subTab === 'shop') return wrapP('Shop-wise Purchase Report', purch.byShop);
      if (subTab === 'product') {
        const cols: ReportColumn<any>[] = [
          { key: 'productName', label: 'Product', accessor: (r) => r.productName },
          { key: 'sku', label: 'SKU', format: 'mono', accessor: (r) => r.sku },
          { key: 'baseQtyPurchased', label: 'Qty Purchased', align: 'right', format: 'number', accessor: (r) => r.baseQtyPurchased },
          { key: 'taxableValue', label: 'Taxable', align: 'right', format: 'currency', accessor: (r) => r.taxableValue },
          { key: 'taxAmount', label: 'GST Input', align: 'right', format: 'currency', accessor: (r) => r.taxAmount },
          { key: 'grandTotal', label: 'Total Cost', align: 'right', format: 'currency', accessor: (r) => r.grandTotal },
        ];
        return {
          title: 'Product-wise Purchase Report',
          currencyColumns: [3, 4, 5],
          sheet: {
            sheetName: 'Product Purchases',
            headers: cols.map((c) => c.label),
            rows: purch.byProduct.map((r) => [r.productName, r.sku, r.baseQtyPurchased, r.taxableValue, r.taxAmount, r.grandTotal]),
          },
          node: <ReportDataTable rows={purch.byProduct} columns={cols} />,
        };
      }
      if (subTab === 'returns') {
        const cols: ReportColumn<any>[] = [
          { key: 'returnDate', label: 'Date', accessor: (r) => formatDate(r.returnDate) },
          { key: 'returnNumber', label: 'Debit Note', format: 'mono', accessor: (r) => r.returnNumber },
          { key: 'supplierName', label: 'Supplier', accessor: (r) => r.supplierName },
          { key: 'reason', label: 'Reason', accessor: (r) => r.reason || '—' },
          { key: 'totalTaxReversed', label: 'Tax Reversed', align: 'right', format: 'currency', accessor: (r) => r.totalTaxReversed },
          { key: 'totalCreditAmount', label: 'Credit Total', align: 'right', format: 'currency', accessor: (r) => r.totalCreditAmount },
        ];
        return {
          title: 'Purchase Return Report',
          currencyColumns: [4, 5],
          sheet: {
            sheetName: 'Purchase Returns',
            headers: cols.map((c) => c.label),
            rows: purch.filteredReturns.map((r) => [r.returnDate, r.returnNumber, r.supplierName, r.reason, r.totalTaxReversed, r.totalCreditAmount]),
          },
          node: <ReportDataTable rows={purch.filteredReturns} columns={cols} />,
        };
      }
      const billSubset = purch.filteredPurchases.filter((p) =>
        subTab === 'gst' ? p.mode === 'gst' : subTab === 'non_gst' ? p.mode === 'non_gst' : subTab === 'outstanding' ? p.balanceDue > 0 : p.amountPaid > 0
      );
      const bCols: ReportColumn<any>[] = [
        { key: 'purchaseDate', label: 'Date', accessor: (r) => formatDate(r.purchaseDate) },
        { key: 'purchaseRef', label: 'Ref', format: 'mono', accessor: (r) => r.purchaseRef },
        { key: 'supplierName', label: 'Supplier', accessor: (r) => r.supplierName },
        { key: 'mode', label: 'Mode', accessor: (r) => (r.mode === 'gst' ? 'GST' : 'Non-GST') },
        { key: 'grandTotal', label: 'Total', align: 'right', format: 'currency', accessor: (r) => r.totals.grandTotal },
        { key: 'amountPaid', label: 'Paid', align: 'right', format: 'currency', accessor: (r) => r.amountPaid },
        { key: 'balanceDue', label: 'Due', align: 'right', format: 'currency', accessor: (r) => r.balanceDue },
      ];
      return {
        title: subTab === 'gst' ? 'GST Purchase Report' : subTab === 'non_gst' ? 'Non-GST Purchase Report' : subTab === 'outstanding' ? 'Outstanding Purchase Bills' : 'Supplier Payment Report',
        currencyColumns: [4, 5, 6],
        sheet: {
          sheetName: 'Purchases',
          headers: bCols.map((c) => c.label),
          rows: billSubset.map((r) => [r.purchaseDate, r.purchaseRef, r.supplierName, r.mode.toUpperCase(), r.totals.grandTotal, r.amountPaid, r.balanceDue]),
        },
        node: <ReportDataTable rows={billSubset} columns={bCols} />,
      };
    }

    // ---- INVENTORY ----
    if (categoryTab === 'inventory') {
      const prodCols: ReportColumn<any>[] = [
        { key: 'name', label: 'Product', accessor: (r) => r.name },
        { key: 'sku', label: 'SKU', format: 'mono', accessor: (r) => r.sku },
        { key: 'shopName', label: 'Shop', accessor: (r) => r.shopName },
        { key: 'openingStock', label: 'Opening', align: 'right', format: 'number', accessor: (r) => r.openingStock },
        { key: 'inward', label: 'Inward', align: 'right', format: 'number', accessor: (r) => r.inward },
        { key: 'outward', label: 'Outward', align: 'right', format: 'number', accessor: (r) => r.outward },
        { key: 'closingStock', label: 'Closing', align: 'right', format: 'number', accessor: (r) => r.closingStock },
        { key: 'wacUnitCost', label: 'WAC Cost', align: 'right', format: 'currency', accessor: (r) => r.wacUnitCost },
        { key: 'stockValue', label: 'Stock Value', align: 'right', format: 'currency', accessor: (r) => r.stockValue },
      ];
      const wrapInv = (title: string, rows: any[], note?: string) => ({
        title,
        note,
        currencyColumns: [7, 8],
        sheet: {
          sheetName: title,
          headers: prodCols.map((c) => c.label),
          rows: rows.map((r) => [r.name, r.sku, r.shopName, r.openingStock, r.inward, r.outward, r.closingStock, r.wacUnitCost, r.stockValue]),
        },
        node: <ReportDataTable rows={rows} columns={prodCols} />,
      });

      if (subTab === 'current') return wrapInv('Current Stock & Opening/Closing Report', inv.productRows, `Inventory Turnover Ratio: ${inv.totals.inventoryTurnoverRatio.toFixed(2)}x · Valued at Weighted-Average Cost (WAC).`);
      if (subTab === 'low_stock') return wrapInv('Low Stock Report', inv.lowStock);
      if (subTab === 'out_of_stock') return wrapInv('Out-of-Stock Report', inv.outOfStock);
      if (subTab === 'dead_stock') return wrapInv('Dead Stock Report (Zero Period Sales)', inv.deadStock);
      if (subTab === 'fast_moving') return wrapInv('Fast Moving Products', inv.fastMoving);
      if (subTab === 'slow_moving') return wrapInv('Slow Moving Products', inv.slowMoving);
      if (subTab === 'movements' || subTab === 'damaged') {
        const list = subTab === 'damaged' ? inv.damagedMovements : inv.periodMovements;
        const mCols: ReportColumn<any>[] = [
          { key: 'movementDate', label: 'Date', accessor: (r) => formatDate(r.movementDate) },
          { key: 'productName', label: 'Product', accessor: (r) => r.productName },
          { key: 'movementType', label: 'Type', accessor: (r) => r.movementType.replace(/_/g, ' ') },
          { key: 'qtyChange', label: 'Qty Delta', align: 'right', format: 'number', accessor: (r) => r.qtyChange },
          { key: 'balanceAfter', label: 'Balance After', align: 'right', format: 'number', accessor: (r) => r.balanceAfter },
          { key: 'unitCost', label: 'Unit Cost', align: 'right', format: 'currency', accessor: (r) => r.unitCost },
          { key: 'referenceNumber', label: 'Reference', format: 'mono', accessor: (r) => r.referenceNumber || '—' },
        ];
        return {
          title: subTab === 'damaged' ? 'Damaged Stock Report' : 'Stock Movement Report',
          currencyColumns: [5],
          sheet: {
            sheetName: subTab === 'damaged' ? 'Damaged Stock' : 'Stock Movements',
            headers: mCols.map((c) => c.label),
            rows: list.map((r) => [r.movementDate, r.productName, r.movementType, r.qtyChange, r.balanceAfter, r.unitCost, r.referenceNumber || '']),
          },
          node: <ReportDataTable rows={list} columns={mCols} />,
        };
      }
      if (subTab === 'batches' || subTab === 'expiry') {
        const list = subTab === 'expiry' ? inv.expiryAlerts : inv.batches;
        const bCols: ReportColumn<any>[] = [
          { key: 'productName', label: 'Product', accessor: (r) => r.productName },
          { key: 'batchNumber', label: 'Batch No', format: 'mono', accessor: (r) => r.batchNumber },
          { key: 'expiryDate', label: 'Expiry Date', accessor: (r) => r.expiryDate || '—' },
          { key: 'expiryStatus', label: 'Status', accessor: (r) => r.expiryStatus.replace(/_/g, ' ') },
          { key: 'quantity', label: 'Qty', align: 'right', format: 'number', accessor: (r) => r.quantity },
          { key: 'value', label: 'Value', align: 'right', format: 'currency', accessor: (r) => r.value },
        ];
        return {
          title: subTab === 'expiry' ? 'Batch Expiry Alert Report' : 'Batch-wise Stock Report',
          currencyColumns: [5],
          sheet: {
            sheetName: 'Batches',
            headers: bCols.map((c) => c.label),
            rows: list.map((r) => [r.productName, r.batchNumber, r.expiryDate, r.expiryStatus, r.quantity, r.value]),
          },
          node: <ReportDataTable rows={list} columns={bCols} />,
        };
      }
      if (subTab === 'warehouse' || subTab === 'shop_stock') {
        const list = subTab === 'warehouse' ? inv.byWarehouse : inv.byShop;
        const cols: ReportColumn<any>[] = [
          { key: 'name', label: subTab === 'warehouse' ? 'Warehouse' : 'Shop', accessor: (r) => (subTab === 'warehouse' ? r.warehouse : r.shopName) },
          { key: 'skus', label: 'SKUs', align: 'right', format: 'number', accessor: (r) => r.skus },
          { key: 'units', label: 'Total Units', align: 'right', format: 'number', accessor: (r) => r.units },
          { key: 'value', label: 'WAC Cost Value', align: 'right', format: 'currency', accessor: (r) => r.value },
        ];
        return {
          title: subTab === 'warehouse' ? 'Warehouse-wise Stock Report' : 'Shop-wise Stock Report',
          currencyColumns: [3],
          sheet: {
            sheetName: 'Stock Summary',
            headers: cols.map((c) => c.label),
            rows: list.map((r: any) => [subTab === 'warehouse' ? r.warehouse : r.shopName, r.skus, r.units, r.value]),
          },
          node: <ReportDataTable rows={list} columns={cols} />,
        };
      }
      const trCols: ReportColumn<any>[] = [
        { key: 'transferDate', label: 'Date', accessor: (r) => formatDate(r.transferDate) },
        { key: 'transferNumber', label: 'Transfer No', format: 'mono', accessor: (r) => r.transferNumber },
        { key: 'fromShopName', label: 'From Shop', accessor: (r) => r.fromShopName },
        { key: 'toShopName', label: 'To Shop', accessor: (r) => r.toShopName },
        { key: 'productName', label: 'Product', accessor: (r) => r.productName },
        { key: 'quantity', label: 'Qty', align: 'right', format: 'number', accessor: (r) => r.quantity },
        { key: 'totalValue', label: 'Transfer Value', align: 'right', format: 'currency', accessor: (r) => r.totalValue },
      ];
      return {
        title: 'Inter-Shop Stock Transfer Report',
        note: 'Internal transfers are excluded from consolidated sales/purchases to prevent double-counting.',
        currencyColumns: [6],
        sheet: {
          sheetName: 'Transfers',
          headers: trCols.map((c) => c.label),
          rows: inv.transfers.map((r) => [r.transferDate, r.transferNumber, r.fromShopName, r.toShopName, r.productName, r.quantity, r.totalValue]),
        },
        node: <ReportDataTable rows={inv.transfers} columns={trCols} />,
      };
    }

    // ---- PARTIES (CUSTOMERS & SUPPLIERS) ----
    if (categoryTab === 'parties') {
      if (subTab === 'overdue') {
        const cols: ReportColumn<any>[] = [
          { key: 'docDate', label: 'Inv Date', accessor: (r) => formatDate(r.docDate) },
          { key: 'dueDate', label: 'Due Date', accessor: (r) => formatDate(r.dueDate) },
          { key: 'docNumber', label: 'Invoice No', format: 'mono', accessor: (r) => r.docNumber },
          { key: 'partyName', label: 'Customer', accessor: (r) => r.partyName },
          { key: 'daysOverdue', label: 'Days Overdue', align: 'right', format: 'number', accessor: (r) => r.daysOverdue },
          { key: 'bucket', label: 'Aging Bucket', accessor: (r) => r.bucket.replace(/_/g, ' ') },
          { key: 'balanceDue', label: 'Balance Due', align: 'right', format: 'currency', accessor: (r) => r.balanceDue },
        ];
        return {
          title: 'Overdue Customer Invoices Report',
          currencyColumns: [6],
          sheet: {
            sheetName: 'Overdue Invoices',
            headers: cols.map((c) => c.label),
            rows: parties.overdueInvoices.map((r) => [r.docDate, r.dueDate, r.docNumber, r.partyName, r.daysOverdue, r.bucket, r.balanceDue]),
          },
          node: <ReportDataTable rows={parties.overdueInvoices} columns={cols} />,
        };
      }
      const isCust = subTab.startsWith('cust');
      const rows = isCust ? parties.customerRows : parties.supplierRows;
      const cols: ReportColumn<any>[] = [
        { key: 'partyName', label: isCust ? 'Customer' : 'Supplier', accessor: (r) => r.partyName },
        { key: 'phone', label: 'Phone', format: 'mono', accessor: (r) => r.phone || '—' },
        { key: 'netBalance', label: 'Net Balance', align: 'right', format: 'currency', accessor: (r) => r.netBalance },
        { key: 'current', label: 'Current', align: 'right', format: 'currency', accessor: (r) => r.aging.current },
        { key: 'd1', label: '1–30 Days', align: 'right', format: 'currency', accessor: (r) => r.aging.days_1_30 },
        { key: 'd31', label: '31–60 Days', align: 'right', format: 'currency', accessor: (r) => r.aging.days_31_60 },
        { key: 'd61', label: '61–90 Days', align: 'right', format: 'currency', accessor: (r) => r.aging.days_61_90 },
        { key: 'd90', label: '90+ Days', align: 'right', format: 'currency', accessor: (r) => r.aging.days_90_plus },
      ];
      return {
        title: isCust ? 'Customer Outstanding & Aging Report' : 'Supplier Outstanding & Aging Report',
        currencyColumns: [2, 3, 4, 5, 6, 7],
        sheet: {
          sheetName: isCust ? 'Customer Aging' : 'Supplier Aging',
          headers: cols.map((c) => c.label),
          rows: rows.map((r) => [r.partyName, r.phone, r.netBalance, r.aging.current, r.aging.days_1_30, r.aging.days_31_60, r.aging.days_61_90, r.aging.days_90_plus]),
        },
        node: <ReportDataTable rows={rows} columns={cols} />,
      };
    }

    // ---- GST ----
    if (categoryTab === 'gst') {
      const gstr1ExtraSheets: ReportSheetData[] = [
        {
          sheetName: 'GSTR1-B2B',
          headers: ['Customer GSTIN', 'Customer Name', 'Invoice No', 'Date', 'Place of Supply', 'Taxable', 'CGST', 'SGST', 'IGST', 'Total'],
          rows: gst.b2bInvoices.map((i) => [i.customerGstin, i.customerName, i.invoiceNumber, i.invoiceDate, i.placeOfSupply, i.totals.taxableSubtotal, i.totals.cgstTotal, i.totals.sgstTotal, i.totals.igstTotal, i.totals.grandTotal]),
        },
        {
          sheetName: 'GSTR1-B2C',
          headers: ['Customer Name', 'Invoice No', 'Date', 'Place of Supply', 'Taxable', 'CGST', 'SGST', 'IGST', 'Total'],
          rows: gst.b2cInvoices.map((i) => [i.customerName, i.invoiceNumber, i.invoiceDate, i.placeOfSupply, i.totals.taxableSubtotal, i.totals.cgstTotal, i.totals.sgstTotal, i.totals.igstTotal, i.totals.grandTotal]),
        },
        {
          sheetName: 'GSTR1-CDNR',
          headers: ['Credit Note', 'Original Invoice', 'Date', 'Customer', 'Tax Reversed', 'Refund Total'],
          rows: gst.creditNotes.map((r) => [r.returnNumber, r.originalInvoiceNumber, r.returnDate, r.customerName, r.totalTaxReversed, r.totalRefundAmount]),
        },
      ];
      if (subTab === 'hsn') {
        const cols: ReportColumn<any>[] = [
          { key: 'hsnCode', label: 'HSN Code', format: 'mono', accessor: (r) => r.hsnCode },
          { key: 'gstRate', label: 'GST %', align: 'right', format: 'number', accessor: (r) => r.gstRate },
          { key: 'taxableAmount', label: 'Taxable Value', align: 'right', format: 'currency', accessor: (r) => r.taxableAmount },
          { key: 'cgstAmount', label: 'CGST', align: 'right', format: 'currency', accessor: (r) => r.cgstAmount },
          { key: 'sgstAmount', label: 'SGST', align: 'right', format: 'currency', accessor: (r) => r.sgstAmount },
          { key: 'igstAmount', label: 'IGST', align: 'right', format: 'currency', accessor: (r) => r.igstAmount },
          { key: 'totalTaxAmount', label: 'Total Tax', align: 'right', format: 'currency', accessor: (r) => r.totalTaxAmount },
        ];
        return {
          title: 'HSN Summary (Output GST)',
          note: 'Supporting internal GST data only — not direct GST Portal filing.',
          extraSheets: gstr1ExtraSheets,
          currencyColumns: [2, 3, 4, 5, 6],
          sheet: {
            sheetName: 'HSN Summary',
            headers: cols.map((c) => c.label),
            rows: gst.hsnSummary.map((r) => [r.hsnCode, r.gstRate, r.taxableAmount, r.cgstAmount, r.sgstAmount, r.igstAmount, r.totalTaxAmount]),
          },
          node: <ReportDataTable rows={gst.hsnSummary} columns={cols} />,
        };
      }
      if (subTab === 'rates') {
        const cols: ReportColumn<any>[] = [
          { key: 'gstRate', label: 'GST Rate (%)', align: 'right', format: 'number', accessor: (r) => r.gstRate },
          { key: 'outputTaxable', label: 'Output Taxable', align: 'right', format: 'currency', accessor: (r) => r.outputTaxable },
          { key: 'outputTax', label: 'Output GST', align: 'right', format: 'currency', accessor: (r) => r.outputTax },
          { key: 'inputTaxable', label: 'Input Taxable', align: 'right', format: 'currency', accessor: (r) => r.inputTaxable },
          { key: 'inputTax', label: 'Input GST', align: 'right', format: 'currency', accessor: (r) => r.inputTax },
        ];
        return {
          title: 'GST Rate-wise Summary',
          extraSheets: gstr1ExtraSheets,
          currencyColumns: [1, 2, 3, 4],
          sheet: {
            sheetName: 'Rate Summary',
            headers: cols.map((c) => c.label),
            rows: gst.rateSummary.map((r) => [r.gstRate, r.outputTaxable, r.outputTax, r.inputTaxable, r.inputTax]),
          },
          node: <ReportDataTable rows={gst.rateSummary} columns={cols} />,
        };
      }
      if (subTab === 'b2b' || subTab === 'b2c') {
        const list = subTab === 'b2b' ? gst.b2bInvoices : gst.b2cInvoices;
        const cols: ReportColumn<Invoice>[] = [
          { key: 'invoiceDate', label: 'Date', accessor: (r) => formatDate(r.invoiceDate) },
          { key: 'invoiceNumber', label: 'Invoice No', format: 'mono', accessor: (r) => r.invoiceNumber },
          { key: 'customerName', label: 'Customer', accessor: (r) => r.customerName },
          { key: 'customerGstin', label: 'GSTIN', format: 'mono', accessor: (r) => r.customerGstin || 'B2C' },
          { key: 'taxable', label: 'Taxable', align: 'right', format: 'currency', accessor: (r) => r.totals.taxableSubtotal },
          { key: 'totalTax', label: 'GST', align: 'right', format: 'currency', accessor: (r) => r.totals.totalTax },
          { key: 'grandTotal', label: 'Grand Total', align: 'right', format: 'currency', accessor: (r) => r.totals.grandTotal },
        ];
        return {
          title: subTab === 'b2b' ? 'GSTR-1 B2B Supporting Invoices' : 'GSTR-1 B2C Supporting Invoices',
          extraSheets: gstr1ExtraSheets,
          currencyColumns: [4, 5, 6],
          sheet: {
            sheetName: subTab.toUpperCase(),
            headers: cols.map((c) => c.label),
            rows: list.map((r) => [r.invoiceDate, r.invoiceNumber, r.customerName, r.customerGstin || 'B2C', r.totals.taxableSubtotal, r.totals.totalTax, r.totals.grandTotal]),
          },
          node: <ReportDataTable rows={list} columns={cols} onRowClick={(row) => setDrillInvoice(row)} />,
        };
      }
      // Summary / GSTR-3B Supporting Summary
      const cols: ReportColumn<any>[] = [
        { key: 'section', label: 'GSTR-3B Supporting Section', accessor: (r) => r.section },
        { key: 'taxable', label: 'Taxable Value', align: 'right', format: 'currency', accessor: (r) => r.taxable },
        { key: 'igst', label: 'IGST', align: 'right', format: 'currency', accessor: (r) => r.igst },
        { key: 'cgst', label: 'CGST', align: 'right', format: 'currency', accessor: (r) => r.cgst },
        { key: 'sgst', label: 'SGST', align: 'right', format: 'currency', accessor: (r) => r.sgst },
      ];
      return {
        title: 'GST & GSTR-3B Supporting Summary',
        note: 'Internal supporting worksheet only. Export XLSX for full GSTR-1 supporting sheets (B2B, B2C, CDNR). Does not file directly with GSTN/e-Invoice/e-Way Bill portals.',
        extraSheets: gstr1ExtraSheets,
        currencyColumns: [1, 2, 3, 4],
        sheet: {
          sheetName: 'GSTR-3B Summary',
          headers: cols.map((c) => c.label),
          rows: gst.gstr3bSummary.map((r) => [r.section, r.taxable, r.igst, r.cgst, r.sgst]),
        },
        node: <ReportDataTable rows={gst.gstr3bSummary} columns={cols} />,
      };
    }

    // ---- ACCOUNTING & CASH FLOW ----
    if (subTab === 'cash_book' || subTab === 'bank_book') {
      const book = subTab === 'cash_book' ? acc.cashBook : acc.bankBook;
      const cols: ReportColumn<any>[] = [
        { key: 'date', label: 'Date', accessor: (r) => formatDate(r.date) },
        { key: 'reference', label: 'Ref', format: 'mono', accessor: (r) => r.reference },
        { key: 'partyName', label: 'Party', accessor: (r) => r.partyName },
        { key: 'description', label: 'Particulars', accessor: (r) => r.description },
        { key: 'method', label: 'Method', accessor: (r) => r.method.replace('_', ' ').toUpperCase() },
        { key: 'debit', label: 'Inflow (Dr)', align: 'right', format: 'currency', accessor: (r) => r.debit },
        { key: 'credit', label: 'Outflow (Cr)', align: 'right', format: 'currency', accessor: (r) => r.credit },
        { key: 'runningBalance', label: 'Balance', align: 'right', format: 'currency', accessor: (r) => r.runningBalance },
      ];
      return {
        title: subTab === 'cash_book' ? 'Cash Book' : 'Bank / UPI / Card Book',
        note: `Brought Forward: ${formatINR(book.broughtForward)} · Inflows: ${formatINR(book.totalInflows)} · Outflows: ${formatINR(book.totalOutflows)} · Closing: ${formatINR(book.closingBalance)}`,
        currencyColumns: [5, 6, 7],
        sheet: {
          sheetName: subTab === 'cash_book' ? 'Cash Book' : 'Bank Book',
          headers: cols.map((c) => c.label),
          rows: book.rows.map((r) => [r.date, r.reference, r.partyName, r.description, r.method, r.debit, r.credit, r.runningBalance]),
        },
        node: <ReportDataTable rows={book.rows} columns={cols} />,
      };
    }

    if (subTab === 'day_book') {
      const cols: ReportColumn<any>[] = [
        { key: 'date', label: 'Date', accessor: (r) => formatDate(r.date) },
        { key: 'ref', label: 'Reference', format: 'mono', accessor: (r) => r.ref },
        { key: 'type', label: 'Voucher Type', accessor: (r) => r.type },
        { key: 'party', label: 'Party', accessor: (r) => r.party },
        { key: 'debit', label: 'Debit / In', align: 'right', format: 'currency', accessor: (r) => r.debit },
        { key: 'credit', label: 'Credit / Out', align: 'right', format: 'currency', accessor: (r) => r.credit },
      ];
      return {
        title: 'Day Book Register',
        currencyColumns: [4, 5],
        sheet: {
          sheetName: 'Day Book',
          headers: cols.map((c) => c.label),
          rows: acc.dayBookRows.map((r) => [r.date, r.ref, r.type, r.party, r.debit, r.credit]),
        },
        node: <ReportDataTable rows={acc.dayBookRows} columns={cols} />,
      };
    }

    if (subTab === 'trial_balance') {
      const cols: ReportColumn<any>[] = [
        { key: 'accountName', label: 'Account Head', accessor: (r) => r.accountName },
        { key: 'accountGroup', label: 'Group', accessor: (r) => r.accountGroup },
        { key: 'debit', label: 'Debit (Dr)', align: 'right', format: 'currency', accessor: (r) => r.debit },
        { key: 'credit', label: 'Credit (Cr)', align: 'right', format: 'currency', accessor: (r) => r.credit },
      ];
      return {
        title: 'Trial Balance (Synthesized Snapshot)',
        note: `Balanced: ${acc.trialBalance.isBalanced ? 'Yes' : 'No'} · Fixed assets, loans, and drawings are not tracked in this browser ERP.`,
        currencyColumns: [2, 3],
        sheet: {
          sheetName: 'Trial Balance',
          headers: cols.map((c) => c.label),
          rows: acc.trialBalance.rows.map((r) => [r.accountName, r.accountGroup, r.debit, r.credit]),
          totalsRow: ['Totals', '', acc.trialBalance.totalDebit, acc.trialBalance.totalCredit],
        },
        node: (
          <ReportDataTable
            rows={acc.trialBalance.rows}
            columns={cols}
            totalsRow={['Totals', '', acc.trialBalance.totalDebit, acc.trialBalance.totalCredit]}
          />
        ),
      };
    }

    if (subTab === 'balance_sheet') {
      const combined = [
        ...acc.balanceSheet.assets.map((a) => ({ section: 'Asset', item: a.label, amount: a.amount })),
        ...acc.balanceSheet.liabilities.map((l) => ({ section: 'Liability', item: l.label, amount: l.amount })),
        ...acc.balanceSheet.equity.map((e) => ({ section: 'Equity', item: e.label, amount: e.amount })),
      ];
      const cols: ReportColumn<any>[] = [
        { key: 'section', label: 'Section', accessor: (r) => r.section },
        { key: 'item', label: 'Account', accessor: (r) => r.item },
        { key: 'amount', label: 'Amount (INR)', align: 'right', format: 'currency', accessor: (r) => r.amount },
      ];
      return {
        title: 'Balance Sheet (Available Accounting Records)',
        note: `Total Assets: ${formatINR(acc.balanceSheet.totalAssets)} · Liabilities + Equity: ${formatINR(acc.balanceSheet.totalLiabilities + acc.balanceSheet.totalEquity)}. Excludes untracked fixed assets, loans, and depreciation.`,
        currencyColumns: [2],
        sheet: {
          sheetName: 'Balance Sheet',
          headers: ['Section', 'Account', 'Amount (INR)'],
          rows: combined.map((r) => [r.section, r.item, r.amount]),
        },
        node: <ReportDataTable rows={combined} columns={cols} />,
      };
    }

    // Cash Flow Summary
    const cfRows = [
      { metric: 'Operating Cash Inflows (Sales, Receipts, Other Income)', amount: acc.cashFlowSummary.operatingCashInflows },
      { metric: 'Operating Cash Outflows (Purchases, Payments, Expenses)', amount: -acc.cashFlowSummary.operatingCashOutflows },
      { metric: 'Net Period Cash Flow', amount: acc.cashFlowSummary.netCashFlow },
      { metric: 'Accrual Net Profit (from P&L)', amount: acc.cashFlowSummary.accountingNetProfit },
      { metric: 'Cash vs Accrual Profit Variance', amount: acc.cashFlowSummary.differenceFromAccrualProfit },
    ];
    const cfCols: ReportColumn<any>[] = [
      { key: 'metric', label: 'Cash Flow Component', accessor: (r) => r.metric },
      { key: 'amount', label: 'Amount (INR)', align: 'right', format: 'currency', accessor: (r) => r.amount },
    ];
    return {
      title: 'Cash Flow Summary (Cash vs Accrual Profit)',
      note: 'Cash flow tracks actual settled cash/bank movements; accrual profit tracks earned revenue and incurred expenses.',
      currencyColumns: [1],
      sheet: {
        sheetName: 'Cash Flow',
        headers: ['Cash Flow Component', 'Amount (INR)'],
        rows: cfRows.map((r) => [r.metric, r.amount]),
      },
      node: <ReportDataTable rows={cfRows} columns={cfCols} />,
    };
  }, [categoryTab, subTab, sales, purch, inv, parties, gst, acc]);

  if (categoryTab === 'accounting' && !isFinanceAuthorized) {
    return (
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center">
        <ShieldAlert className="mx-auto h-8 w-8 text-amber-600 dark:text-amber-400" />
        <h2 className="mt-3 text-lg font-semibold text-slate-900 dark:text-slate-50">
          Restricted accounting reports
        </h2>
        <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
          Trial Balance, Balance Sheet, Cash Book, and Bank Book are restricted to Admin and Manager roles.
        </p>
      </div>
    );
  }

  const subTabsMap: Record<ReportCategory, { id: string; label: string }[]> = {
    sales: [
      { id: 'daily', label: 'Daily' },
      { id: 'weekly', label: 'Weekly' },
      { id: 'monthly', label: 'Monthly' },
      { id: 'quarterly', label: 'Quarterly' },
      { id: 'fy', label: 'FY' },
      { id: 'gst_sales', label: 'GST' },
      { id: 'non_gst_sales', label: 'Non-GST' },
      { id: 'product', label: 'Product' },
      { id: 'category', label: 'Category' },
      { id: 'customer', label: 'Customer' },
      { id: 'shop', label: 'Shop' },
      { id: 'staff', label: 'Staff' },
      { id: 'returns', label: 'Returns' },
      { id: 'discounts', label: 'Discounts' },
      { id: 'cash_sales', label: 'Cash Sales' },
      { id: 'credit_sales', label: 'Credit Sales' },
    ],
    purchases: [
      { id: 'daily', label: 'Daily' },
      { id: 'monthly', label: 'Monthly' },
      { id: 'yearly', label: 'Yearly' },
      { id: 'supplier', label: 'Supplier' },
      { id: 'product', label: 'Product' },
      { id: 'shop', label: 'Shop' },
      { id: 'gst', label: 'GST' },
      { id: 'non_gst', label: 'Non-GST' },
      { id: 'returns', label: 'Returns' },
      { id: 'payments', label: 'Payments' },
      { id: 'outstanding', label: 'Outstanding' },
    ],
    inventory: [
      { id: 'current', label: 'Stock & Valuation' },
      { id: 'movements', label: 'Movements' },
      { id: 'low_stock', label: 'Low Stock' },
      { id: 'out_of_stock', label: 'Out of Stock' },
      { id: 'dead_stock', label: 'Dead Stock' },
      { id: 'fast_moving', label: 'Fast Moving' },
      { id: 'slow_moving', label: 'Slow Moving' },
      { id: 'damaged', label: 'Damaged' },
      { id: 'batches', label: 'Batches' },
      { id: 'expiry', label: 'Expiry' },
      { id: 'warehouse', label: 'Warehouse' },
      { id: 'shop_stock', label: 'Shop-wise' },
      { id: 'transfers', label: 'Transfers' },
    ],
    parties: [
      { id: 'cust_outstanding', label: 'Customer Outstanding & Aging' },
      { id: 'supp_outstanding', label: 'Supplier Outstanding & Aging' },
      { id: 'overdue', label: 'Overdue Alerts' },
    ],
    gst: [
      { id: 'summary', label: 'GSTR-3B Summary' },
      { id: 'hsn', label: 'HSN Summary' },
      { id: 'rates', label: 'Rate-wise' },
      { id: 'b2b', label: 'B2B Invoices' },
      { id: 'b2c', label: 'B2C Invoices' },
    ],
    accounting: [
      { id: 'cash_book', label: 'Cash Book' },
      { id: 'bank_book', label: 'Bank Book' },
      { id: 'day_book', label: 'Day Book' },
      { id: 'cash_flow', label: 'Cash Flow' },
      { id: 'trial_balance', label: 'Trial Balance' },
      { id: 'balance_sheet', label: 'Balance Sheet' },
    ],
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <section className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Offline IndexedDB reporting · Indian FY (April–March) · {activeShopLabel}
          </p>
          <h2 className="mt-1 text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-50">
            Business &amp; Financial Reports
          </h2>
        </div>

        <div className="flex items-center gap-2 print:hidden">
          {categoryTab === 'accounting' && (
            <button
              type="button"
              onClick={() => {
                setOpenCash(String(accountingOpeningConfig.openingCashBalance));
                setOpenBank(String(accountingOpeningConfig.openingBankBalance));
                setOpenEquity(String(accountingOpeningConfig.openingCapitalEquity));
                setOpeningModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              <Settings2 className="h-3.5 w-3.5" />
              Opening balances
            </button>
          )}
        </div>
      </section>

      {/* Primary Category Tabs */}
      <section className="flex flex-wrap items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-1.5 print:hidden">
        {(
          [
            ['sales', 'Sales Reports'],
            ['purchases', 'Purchase Reports'],
            ['inventory', 'Inventory Reports'],
            ['parties', 'Customer & Supplier'],
            ['gst', 'GST Supporting'],
            ['accounting', 'Cash Flow & Accounting'],
          ] as [ReportCategory, string][]
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => switchCategory(id)}
            className={`rounded-lg px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
              categoryTab === id
                ? 'bg-blue-700 dark:bg-blue-600 text-white'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            {label}
          </button>
        ))}
      </section>

      {/* Global Filter Matrix */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3 print:hidden">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-6 gap-2.5">
          <select
            value={filters.preset}
            onChange={(e) => setFilters((f) => ({ ...f, preset: e.target.value as DateRangePreset }))}
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-100"
          >
            {DATE_PRESETS.map((p) => (
              <option key={p.value} value={p.value}>
                {p.label}
              </option>
            ))}
          </select>

          <select
            value={filters.warehouse}
            onChange={(e) => setFilters((f) => ({ ...f, warehouse: e.target.value }))}
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-100"
          >
            <option value="all">All warehouses</option>
            {warehouses.map((w) => (
              <option key={w} value={w}>
                {w}
              </option>
            ))}
          </select>

          <select
            value={filters.category}
            onChange={(e) => setFilters((f) => ({ ...f, category: e.target.value }))}
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-100"
          >
            <option value="all">All categories</option>
            {categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>

          <select
            value={filters.customerId}
            onChange={(e) => setFilters((f) => ({ ...f, customerId: e.target.value }))}
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-100"
          >
            <option value="all">All customers</option>
            {customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>

          <select
            value={filters.supplierId}
            onChange={(e) => setFilters((f) => ({ ...f, supplierId: e.target.value }))}
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-100"
          >
            <option value="all">All suppliers</option>
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>

          <select
            value={filters.gstType}
            onChange={(e) => setFilters((f) => ({ ...f, gstType: e.target.value as 'all' | 'gst' | 'non_gst' }))}
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-100"
          >
            <option value="all">GST &amp; Non-GST</option>
            <option value="gst">GST Only</option>
            <option value="non_gst">Non-GST Only</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            {filters.preset === 'custom' && (
              <>
                <input
                  type="date"
                  value={filters.fromDate}
                  onChange={(e) => setFilters((f) => ({ ...f, fromDate: e.target.value }))}
                  className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1 text-xs"
                />
                <span className="text-xs text-slate-400">to</span>
                <input
                  type="date"
                  value={filters.toDate}
                  onChange={(e) => setFilters((f) => ({ ...f, toDate: e.target.value }))}
                  className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1 text-xs"
                />
              </>
            )}
            <select
              value={filters.paymentMethod}
              onChange={(e) => setFilters((f) => ({ ...f, paymentMethod: e.target.value }))}
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1 text-xs"
            >
              <option value="all">All payment methods</option>
              <option value="cash">Cash</option>
              <option value="upi">UPI</option>
              <option value="bank_transfer">Bank Transfer</option>
              <option value="cheque">Cheque</option>
              <option value="card">Card</option>
              <option value="credit">Credit</option>
            </select>
            <select
              value={filters.productId}
              onChange={(e) => setFilters((f) => ({ ...f, productId: e.target.value }))}
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1 text-xs max-w-[200px]"
            >
              <option value="all">All products</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>

          <ExportToolbar
            filename={`TradeNova-${activeExport.title}-${bounds.fromDate}`}
            meta={{
              reportTitle: activeExport.title,
              businessName: businessProfile?.legalName || businessProfile?.tradeName || 'TradeNova ERP',
              dateRangeLabel: `${bounds.label} (${bounds.fromDate} to ${bounds.toDate})`,
              shopLabel: activeShopLabel,
              note: activeExport.note,
            }}
            sheet={activeExport.sheet}
            extraSheets={activeExport.extraSheets}
            businessProfile={businessProfile}
            invoiceSettings={invoiceSettings}
            currencyColumns={activeExport.currencyColumns}
          />
        </div>
      </section>

      {/* Active Report Card */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="border-b border-slate-200 dark:border-slate-800 px-4 py-3 flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50">
                {activeExport.title}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {bounds.fromDate} to {bounds.toDate} · {activeShopLabel}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-1 print:hidden">
            {subTabsMap[categoryTab].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setSubTab(t.id)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  subTab === t.id
                    ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        {/* GST quick cards */}
        {categoryTab === 'gst' && (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 p-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40">
            <div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">Net Output GST</p>
              <p className="font-mono text-sm font-semibold tabular-nums">{formatINR(gst.output.netOutputTax)}</p>
            </div>
            <div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">Net Input Tax Credit</p>
              <p className="font-mono text-sm font-semibold tabular-nums">{formatINR(gst.input.netInputTax)}</p>
            </div>
            <div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">Net GST Payable</p>
              <p className="font-mono text-sm font-semibold text-amber-700 dark:text-amber-400 tabular-nums">{formatINR(gst.netGstPayable)}</p>
            </div>
            <div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">Excess ITC Balance</p>
              <p className="font-mono text-sm font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">{formatINR(gst.excessItcCredit)}</p>
            </div>
          </div>
        )}

        {activeExport.note && (
          <div className="flex items-start gap-2 px-4 py-2.5 bg-slate-50 dark:bg-slate-800/40 border-b border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-300">
            <Info className="h-3.5 w-3.5 shrink-0 mt-0.5 text-blue-600 dark:text-blue-400" />
            <span>{activeExport.note}</span>
          </div>
        )}

        {activeExport.node}
      </section>

      {/* Invoice Drill-Down Modal */}
      {drillInvoice && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-2xl rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xl overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-5 py-3.5">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50">
                  Invoice Drill-Down · {drillInvoice.invoiceNumber}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {drillInvoice.customerName} · {formatDate(drillInvoice.invoiceDate)} · {drillInvoice.mode.toUpperCase()}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDrillInvoice(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="max-h-96 overflow-y-auto p-4">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                    <th className="py-2 pr-3">Item</th>
                    <th className="py-2 px-2 text-right">Qty</th>
                    <th className="py-2 px-2 text-right">Rate</th>
                    <th className="py-2 px-2 text-right">Tax</th>
                    <th className="py-2 pl-2 text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {drillInvoice.items.map((item) => (
                    <tr key={item.lineId}>
                      <td className="py-2 pr-3 font-medium">{item.productName}</td>
                      <td className="py-2 px-2 text-right font-mono tabular-nums">{item.quantity} {item.selectedUnit}</td>
                      <td className="py-2 px-2 text-right font-mono tabular-nums">{formatINR(item.unitPrice)}</td>
                      <td className="py-2 px-2 text-right font-mono tabular-nums">{formatINR(item.totalTaxAmount)}</td>
                      <td className="py-2 pl-2 text-right font-mono tabular-nums">{formatINR(item.lineTotal)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="mt-4 pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap justify-between gap-2 text-xs">
                <span>Paid: <strong className="font-mono">{formatINR(drillInvoice.amountPaid)}</strong></span>
                <span>Balance Due: <strong className="font-mono">{formatINR(drillInvoice.balanceDue)}</strong></span>
                <span>Grand Total: <strong className="font-mono">{formatINR(drillInvoice.totals.grandTotal)}</strong></span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Opening Balances Modal */}
      {openingModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-5 py-3.5">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50">Opening Accounting Balances</h3>
              <button
                type="button"
                onClick={() => setOpeningModalOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={saveOpeningBalances} className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Opening Cash in Hand (INR)</label>
                <input
                  type="number"
                  step="0.01"
                  value={openCash}
                  onChange={(e) => setOpenCash(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Opening Bank / UPI Balance (INR)</label>
                <input
                  type="number"
                  step="0.01"
                  value={openBank}
                  onChange={(e) => setOpenBank(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Declared Opening Capital / Equity (INR)</label>
                <input
                  type="number"
                  step="0.01"
                  value={openEquity}
                  onChange={(e) => setOpenEquity(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm font-mono"
                />
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setOpeningModalOpen(false)}
                  className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-medium cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 px-4 py-2 text-xs font-medium text-white cursor-pointer"
                >
                  Save balances
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
