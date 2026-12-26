import type {
  AccountingEntry,
  AccountingOpeningConfig,
  Customer,
  CustomerLedgerEntry,
  ExpenseCategory,
  Invoice,
  OtherIncomeCategory,
  PaymentMethod,
  PaymentVoucher,
  Product,
  PurchaseInvoice,
  PurchaseReturn,
  SalesReturn,
  Shop,
  StockBatch,
  StockMovement,
  StockTransfer,
  Supplier,
  SupplierLedgerEntry,
} from '@/src/types/erp';
import { fromPaise, toPaise } from './billingMath';
import {
  computeAgingBuckets,
  computeCustomerBalance,
  computeDaysOverdue,
  computeDueDate,
  computeSupplierBalance,
  resolveAgingBucket,
  todayIsoDate,
  type AgingSummaryBuckets,
} from './khataMath';
import { resolveBatchExpiryStatus, resolveStockHealth, roundQty } from './inventoryMath';

export const EXPENSE_CATEGORIES: ExpenseCategory[] = [
  'Rent',
  'Electricity',
  'Salary',
  'Transportation',
  'Packaging',
  'Maintenance',
  'Office Expenses',
  'Marketing',
  'Other Expenses',
];

export const OTHER_INCOME_CATEGORIES: OtherIncomeCategory[] = [
  'Interest Income',
  'Commission',
  'Scrap Sale',
  'Discount Received',
  'Rental Income',
  'Other Income',
];

export type DateRangePreset =
  | 'today'
  | 'yesterday'
  | 'this_week'
  | 'this_month'
  | 'last_month'
  | 'this_quarter'
  | 'current_fy'
  | 'previous_fy'
  | 'custom';

export interface DateRangeBounds {
  fromDate: string; // YYYY-MM-DD
  toDate: string; // YYYY-MM-DD
  label: string;
}

export interface ReportFilterState {
  preset: DateRangePreset;
  fromDate: string;
  toDate: string;
  shopId: string; // 'all' | shop.id
  warehouse: string; // 'all' | warehouseLocation
  customerId: string; // 'all' | customer.id
  supplierId: string; // 'all' | supplier.id
  productId: string; // 'all' | product.id
  category: string; // 'all' | category
  paymentMethod: string; // 'all' | PaymentMethod
  gstType: 'all' | 'gst' | 'non_gst';
}

export interface PctChangeResult {
  pct: number | null;
  direction: 'up' | 'down' | 'flat';
  label: string;
}

export interface AnalyticsDataset {
  shops: Shop[];
  products: Product[];
  customers: Customer[];
  suppliers: Supplier[];
  invoices: Invoice[];
  salesReturns: SalesReturn[];
  customerLedger: CustomerLedgerEntry[];
  purchases: PurchaseInvoice[];
  purchaseReturns: PurchaseReturn[];
  supplierLedger: SupplierLedgerEntry[];
  stockMovements: StockMovement[];
  stockBatches: StockBatch[];
  stockTransfers: StockTransfer[];
  paymentVouchers: PaymentVoucher[];
  accountingEntries: AccountingEntry[];
  openingConfig: AccountingOpeningConfig;
}

// -------------------- Date & Comparison Helpers (Indian FY April–March) --------------------

function parseUtcDate(isoDate: string): Date {
  const clean = (isoDate || todayIsoDate()).slice(0, 10);
  const d = new Date(`${clean}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? new Date(`${todayIsoDate()}T00:00:00Z`) : d;
}

function toIsoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function addDays(isoDate: string, days: number): string {
  const d = parseUtcDate(isoDate);
  d.setUTCDate(d.getUTCDate() + days);
  return toIsoDate(d);
}

function diffDaysInclusive(fromDate: string, toDate: string): number {
  const a = parseUtcDate(fromDate).getTime();
  const b = parseUtcDate(toDate).getTime();
  return Math.max(1, Math.round((b - a) / (1000 * 60 * 60 * 24)) + 1);
}

export function isDateInRange(dateStr: string | undefined, bounds: Pick<DateRangeBounds, 'fromDate' | 'toDate'>): boolean {
  if (!dateStr) return false;
  const key = dateStr.slice(0, 10);
  if (bounds.fromDate && key < bounds.fromDate) return false;
  if (bounds.toDate && key > bounds.toDate) return false;
  return true;
}

export function getDateRangePresetBounds(
  preset: DateRangePreset,
  referenceDateIso?: string,
  customFrom?: string,
  customTo?: string
): DateRangeBounds {
  const today = (referenceDateIso || todayIsoDate()).slice(0, 10);
  const d = parseUtcDate(today);
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth(); // 0..11

  switch (preset) {
    case 'today':
      return { fromDate: today, toDate: today, label: 'Today' };
    case 'yesterday': {
      const y = addDays(today, -1);
      return { fromDate: y, toDate: y, label: 'Yesterday' };
    }
    case 'this_week': {
      // Monday-start week
      const dayOfWeek = d.getUTCDay(); // 0=Sun..6=Sat
      const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
      const start = addDays(today, diffToMonday);
      return { fromDate: start, toDate: today, label: 'This Week' };
    }
    case 'this_month': {
      const start = toIsoDate(new Date(Date.UTC(year, month, 1)));
      const end = toIsoDate(new Date(Date.UTC(year, month + 1, 0)));
      return { fromDate: start, toDate: end, label: 'This Month' };
    }
    case 'last_month': {
      const start = toIsoDate(new Date(Date.UTC(year, month - 1, 1)));
      const end = toIsoDate(new Date(Date.UTC(year, month, 0)));
      return { fromDate: start, toDate: end, label: 'Last Month' };
    }
    case 'this_quarter': {
      // Indian FY quarters: Q1 Apr-Jun, Q2 Jul-Sep, Q3 Oct-Dec, Q4 Jan-Mar
      const qStartMonth = Math.floor(month / 3) * 3;
      const start = toIsoDate(new Date(Date.UTC(year, qStartMonth, 1)));
      const end = toIsoDate(new Date(Date.UTC(year, qStartMonth + 3, 0)));
      const fyQuarter = month >= 3 ? Math.floor((month - 3) / 3) + 1 : 4;
      return { fromDate: start, toDate: end, label: `This Quarter (FY Q${fyQuarter})` };
    }
    case 'current_fy': {
      const fyStartYear = month >= 3 ? year : year - 1;
      const start = `${fyStartYear}-04-01`;
      const end = `${fyStartYear + 1}-03-31`;
      return { fromDate: start, toDate: end, label: `FY ${fyStartYear}-${String((fyStartYear + 1) % 100).padStart(2, '0')}` };
    }
    case 'previous_fy': {
      const fyStartYear = (month >= 3 ? year : year - 1) - 1;
      const start = `${fyStartYear}-04-01`;
      const end = `${fyStartYear + 1}-03-31`;
      return { fromDate: start, toDate: end, label: `FY ${fyStartYear}-${String((fyStartYear + 1) % 100).padStart(2, '0')}` };
    }
    case 'custom':
    default: {
      const from = (customFrom || today).slice(0, 10);
      const to = (customTo || today).slice(0, 10);
      const sortedFrom = from <= to ? from : to;
      const sortedTo = from <= to ? to : from;
      return { fromDate: sortedFrom, toDate: sortedTo, label: `${sortedFrom} to ${sortedTo}` };
    }
  }
}

export function getPreviousEquivalentPeriod(bounds: DateRangeBounds): DateRangeBounds {
  const days = diffDaysInclusive(bounds.fromDate, bounds.toDate);
  const prevTo = addDays(bounds.fromDate, -1);
  const prevFrom = addDays(prevTo, -(days - 1));
  return {
    fromDate: prevFrom,
    toDate: prevTo,
    label: `Previous (${prevFrom} to ${prevTo})`,
  };
}

export function calcPctChange(current: number, previous: number): PctChangeResult {
  const curPaise = toPaise(current);
  const prevPaise = toPaise(previous);
  if (prevPaise === 0) {
    if (curPaise === 0) return { pct: 0, direction: 'flat', label: '0.0%' };
    return { pct: null, direction: curPaise > 0 ? 'up' : 'down', label: curPaise > 0 ? 'New' : 'Down' };
  }
  const pct = ((curPaise - prevPaise) / Math.abs(prevPaise)) * 100;
  const rounded = Math.round(pct * 10) / 10;
  const direction = rounded > 0 ? 'up' : rounded < 0 ? 'down' : 'flat';
  const sign = rounded > 0 ? '+' : '';
  return { pct: rounded, direction, label: `${sign}${rounded.toFixed(1)}%` };
}

export function safeMarginPct(numerator: number, denominator: number): number {
  const den = toPaise(denominator);
  if (den <= 0) return 0;
  return Math.round((toPaise(numerator) / den) * 10000) / 100;
}

export function isBankMethod(method: string): boolean {
  return method === 'upi' || method === 'bank_transfer' || method === 'cheque' || method === 'card';
}

export function getWeekBucketKey(dateStr: string): string {
  const d = parseUtcDate(dateStr);
  const dow = d.getUTCDay();
  const diffToMonday = dow === 0 ? -6 : 1 - dow;
  return addDays(dateStr, diffToMonday);
}

export function getQuarterLabel(dateStr: string): string {
  const d = parseUtcDate(dateStr);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth(); // 0..11
  const fyStart = m >= 3 ? y : y - 1;
  const q = m >= 3 ? Math.floor((m - 3) / 3) + 1 : 4;
  return `FY${String(fyStart).slice(-2)}-${String((fyStart + 1) % 100).padStart(2, '0')} Q${q}`;
}

export function getIndianFyLabel(dateStr: string): string {
  const d = parseUtcDate(dateStr);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth();
  const fyStart = m >= 3 ? y : y - 1;
  return `FY ${fyStart}-${String((fyStart + 1) % 100).padStart(2, '0')}`;
}

// -------------------- Revenue / Discount / Return Ex-Tax Helpers --------------------

/**
 * Extracts invoice net ex-tax revenue (excluding GST collected on behalf of government).
 * Formula aligns with billingMath.ts: taxableSubtotal + freightCharge + packingCharge.
 */
function invoiceRevenueBreakdownPaise(inv: Invoice) {
  const taxableSubPaise = toPaise(inv.totals.taxableSubtotal);
  const freightPackingPaise = toPaise(inv.totals.freightCharge) + toPaise(inv.totals.packingCharge);
  const netSalesBeforeReturnPaise = taxableSubPaise + freightPackingPaise;

  // Approximate ex-tax discount if invoice used inclusive pricing; exact if exclusive
  let discountExTaxPaise = 0;
  for (const line of inv.items) {
    const grossLinePaise = toPaise(line.grossAmount);
    const discLinePaise = toPaise(line.discountAmount);
    if (inv.mode === 'gst' && inv.taxPricingMode === 'inclusive' && line.cgstRate + line.sgstRate + line.igstRate > 0) {
      const rateBps = Math.round((line.cgstRate + line.sgstRate + line.igstRate) * 100);
      discountExTaxPaise += Math.round((discLinePaise * 10000) / (10000 + rateBps));
    } else {
      discountExTaxPaise += Math.min(grossLinePaise, discLinePaise);
    }
  }
  // Invoice-level discount is applied directly on taxable value in billingMath.ts
  discountExTaxPaise += toPaise(inv.totals.invoiceDiscountAmount);

  const grossSalesExTaxPaise = netSalesBeforeReturnPaise + discountExTaxPaise;
  return {
    grossSalesExTaxPaise,
    discountExTaxPaise,
    freightPackingPaise,
    netSalesExTaxPaise: netSalesBeforeReturnPaise,
  };
}

// -------------------- Deduplicated Cash/Bank Payment Flow Helper --------------------

export interface UnifiedCashFlowTx {
  id: string;
  date: string;
  createdAt: string;
  shopId: string;
  partyName: string;
  reference: string;
  description: string;
  method: Exclude<PaymentMethod, 'credit'>;
  bucket: 'cash' | 'bank';
  direction: 'in' | 'out';
  amount: number;
  source: 'invoice_payment' | 'purchase_payment' | 'customer_voucher' | 'supplier_voucher' | 'expense' | 'other_income';
}

/**
 * Produces a deduplicated chronological list of all real cash/bank movements.
 * Linked receipt/payment vouchers also push a mirror entry into invoice.payments / purchase.payments,
 * so we skip voucher duplicates when an identical invoice/purchase payment already exists.
 */
export function buildUnifiedCashBankTransactions(
  dataset: Pick<AnalyticsDataset, 'invoices' | 'purchases' | 'paymentVouchers' | 'accountingEntries'>,
  shopId = 'all'
): UnifiedCashFlowTx[] {
  const scopeMatch = (sId: string) => shopId === 'all' || sId === shopId;
  const txs: UnifiedCashFlowTx[] = [];
  const linkedVoucherSignatures = new Set<string>();

  for (const v of dataset.paymentVouchers) {
    if (v.isDeleted || !v.linkedDocumentId) continue;
    if (v.kind === 'receipt' || v.kind === 'payment') {
      linkedVoucherSignatures.add(`${v.linkedDocumentId}__${v.voucherDate}__${toPaise(v.amount)}__${v.paymentMethod}`);
      if (v.reference) linkedVoucherSignatures.add(`${v.linkedDocumentId}__ref__${v.reference}`);
      linkedVoucherSignatures.add(`${v.linkedDocumentId}__ref__${v.voucherNumber}`);
    }
  }

  for (const inv of dataset.invoices) {
    if (inv.isDeleted || inv.status !== 'finalized' || !scopeMatch(inv.shopId)) continue;
    for (const p of inv.payments) {
      if (p.method === 'credit' || p.amount <= 0) continue;
      txs.push({
        id: `invp_${inv.id}_${p.id}`,
        date: (p.paidAt || inv.invoiceDate).slice(0, 10),
        createdAt: inv.createdAt,
        shopId: inv.shopId,
        partyName: inv.customerName,
        reference: p.reference || inv.invoiceNumber,
        description: `Sales payment for ${inv.invoiceNumber}`,
        method: p.method,
        bucket: isBankMethod(p.method) ? 'bank' : 'cash',
        direction: 'in',
        amount: fromPaise(toPaise(p.amount)),
        source: 'invoice_payment',
      });
    }
  }

  for (const pur of dataset.purchases) {
    if (pur.isDeleted || pur.status !== 'finalized' || !scopeMatch(pur.shopId)) continue;
    for (const p of pur.payments) {
      if (p.method === 'credit' || p.amount <= 0) continue;
      txs.push({
        id: `purp_${pur.id}_${p.id}`,
        date: (p.paidAt || pur.purchaseDate).slice(0, 10),
        createdAt: pur.createdAt,
        shopId: pur.shopId,
        partyName: pur.supplierName,
        reference: p.reference || pur.purchaseRef,
        description: `Purchase payment for ${pur.purchaseRef}`,
        method: p.method,
        bucket: isBankMethod(p.method) ? 'bank' : 'cash',
        direction: 'out',
        amount: fromPaise(toPaise(p.amount)),
        source: 'purchase_payment',
      });
    }
  }

  for (const v of dataset.paymentVouchers) {
    if (v.isDeleted || !scopeMatch(v.shopId) || v.amount <= 0) continue;
    if (v.partyType === 'customer' && (v.kind === 'receipt' || v.kind === 'advance_received')) {
      if (v.linkedDocumentId) {
        const sig1 = `${v.linkedDocumentId}__${v.voucherDate}__${toPaise(v.amount)}__${v.paymentMethod}`;
        const sig2 = `${v.linkedDocumentId}__ref__${v.reference || v.voucherNumber}`;
        if (linkedVoucherSignatures.has(sig1) || linkedVoucherSignatures.has(sig2)) continue;
      }
      txs.push({
        id: `cv_${v.id}`,
        date: v.voucherDate.slice(0, 10),
        createdAt: v.createdAt,
        shopId: v.shopId,
        partyName: v.partyName,
        reference: v.voucherNumber,
        description: v.kind === 'advance_received' ? `Advance received from ${v.partyName}` : `Customer receipt (${v.voucherNumber})`,
        method: v.paymentMethod,
        bucket: isBankMethod(v.paymentMethod) ? 'bank' : 'cash',
        direction: 'in',
        amount: fromPaise(toPaise(v.amount)),
        source: 'customer_voucher',
      });
    } else if (v.partyType === 'supplier' && (v.kind === 'payment' || v.kind === 'advance_paid')) {
      if (v.linkedDocumentId) {
        const sig1 = `${v.linkedDocumentId}__${v.voucherDate}__${toPaise(v.amount)}__${v.paymentMethod}`;
        const sig2 = `${v.linkedDocumentId}__ref__${v.reference || v.voucherNumber}`;
        if (linkedVoucherSignatures.has(sig1) || linkedVoucherSignatures.has(sig2)) continue;
      }
      txs.push({
        id: `sv_${v.id}`,
        date: v.voucherDate.slice(0, 10),
        createdAt: v.createdAt,
        shopId: v.shopId,
        partyName: v.partyName,
        reference: v.voucherNumber,
        description: v.kind === 'advance_paid' ? `Advance paid to ${v.partyName}` : `Supplier payment (${v.voucherNumber})`,
        method: v.paymentMethod,
        bucket: isBankMethod(v.paymentMethod) ? 'bank' : 'cash',
        direction: 'out',
        amount: fromPaise(toPaise(v.amount)),
        source: 'supplier_voucher',
      });
    }
  }

  for (const e of dataset.accountingEntries) {
    if (e.isDeleted || !scopeMatch(e.shopId) || e.amount <= 0) continue;
    txs.push({
      id: `acc_${e.id}`,
      date: e.entryDate.slice(0, 10),
      createdAt: e.createdAt,
      shopId: e.shopId,
      partyName: e.partyOrVendor || e.category,
      reference: e.entryNumber,
      description: `${e.entryKind === 'expense' ? 'Expense' : 'Other Income'}: ${e.category}${e.notes ? ` — ${e.notes}` : ''}`,
      method: e.paymentMethod,
      bucket: isBankMethod(e.paymentMethod) ? 'bank' : 'cash',
      direction: e.entryKind === 'expense' ? 'out' : 'in',
      amount: fromPaise(toPaise(e.amount)),
      source: e.entryKind,
    });
  }

  return txs.sort((a, b) => {
    const d = a.date.localeCompare(b.date);
    return d !== 0 ? d : a.createdAt.localeCompare(b.createdAt);
  });
}

// -------------------- 1. Profit & Loss Engine --------------------

export interface ProfitAndLossStatement {
  bounds: DateRangeBounds;
  shopId: string;
  grossSales: number;
  salesDiscounts: number;
  salesReturns: number;
  freightAndPackingIncome: number;
  netRevenue: number;
  inventoryCostOfSoldGoods: number;
  returnCostReversals: number;
  costAdjustments: number;
  costOfGoodsSold: number;
  grossProfit: number;
  grossProfitMarginPct: number;
  otherIncomeTotal: number;
  otherIncomeByCategory: { category: string; amount: number }[];
  operatingExpensesTotal: number;
  expensesByCategory: { category: ExpenseCategory; amount: number }[];
  netProfit: number;
  netProfitMarginPct: number;
  outputGstExcluded: number;
  inputGstExcluded: number;
  cogsUsesFallbackCount: number;
}

export function computeProfitAndLoss(
  dataset: AnalyticsDataset,
  bounds: DateRangeBounds,
  shopId = 'all'
): ProfitAndLossStatement {
  const scopeMatch = (sId: string) => shopId === 'all' || sId === shopId;
  const productCostMap = new Map<string, number>();
  for (const p of dataset.products) {
    if (!p.isDeleted) productCostMap.set(p.id, p.purchasePrice);
  }

  let grossSalesPaise = 0;
  let salesDiscountsPaise = 0;
  let freightPackingPaise = 0;
  let outputGstExcludedPaise = 0;
  let cogsFromInvoicesFallbackPaise = 0;
  let cogsUsesFallbackCount = 0;

  const finalizedInvoices = dataset.invoices.filter(
    (inv) => !inv.isDeleted && inv.status === 'finalized' && scopeMatch(inv.shopId) && isDateInRange(inv.invoiceDate, bounds)
  );
  const finalizedInvIds = new Set(finalizedInvoices.map((i) => i.id));

  for (const inv of finalizedInvoices) {
    const rev = invoiceRevenueBreakdownPaise(inv);
    grossSalesPaise += rev.grossSalesExTaxPaise;
    salesDiscountsPaise += rev.discountExTaxPaise;
    freightPackingPaise += rev.freightPackingPaise;
    outputGstExcludedPaise += toPaise(inv.totals.totalTax);
  }

  // Sales Returns (ex-tax)
  const returns = dataset.salesReturns.filter(
    (r) => !r.isDeleted && scopeMatch(r.shopId) && isDateInRange(r.returnDate, bounds)
  );
  let salesReturnsPaise = 0;
  for (const r of returns) {
    salesReturnsPaise += Math.max(0, toPaise(r.totalRefundAmount) - toPaise(r.totalTaxReversed));
  }

  // Input GST excluded from recoverable inventory cost
  let inputGstExcludedPaise = 0;
  for (const pur of dataset.purchases) {
    if (!pur.isDeleted && pur.status === 'finalized' && scopeMatch(pur.shopId) && isDateInRange(pur.purchaseDate, bounds)) {
      inputGstExcludedPaise += toPaise(pur.totals.totalTax);
    }
  }

  // COGS from historical stock movements
  let inventoryCostSoldPaise = 0;
  let returnCostReversalsPaise = 0;
  let costAdjustmentsPaise = 0;
  const coveredInvoiceIds = new Set<string>();

  for (const m of dataset.stockMovements) {
    if (m.isDeleted || !scopeMatch(m.shopId) || !isDateInRange(m.movementDate, bounds)) continue;
    const absQty = Math.abs(m.qtyChange);
    const valPaise = Math.round(absQty * toPaise(m.unitCost));
    if (m.movementType === 'sale_out') {
      inventoryCostSoldPaise += valPaise;
      if (m.referenceId) coveredInvoiceIds.add(m.referenceId);
    } else if (m.movementType === 'sales_return_in') {
      returnCostReversalsPaise += valPaise;
    } else if (m.movementType === 'damaged') {
      costAdjustmentsPaise += valPaise;
    } else if (m.movementType === 'sale_cancel_restore') {
      // Only offset if the cancel happened in this period
      returnCostReversalsPaise += valPaise;
    }
  }

  // Fallback for finalized invoices that have no sale_out movement recorded
  for (const inv of finalizedInvoices) {
    if (!coveredInvoiceIds.has(inv.id) && finalizedInvIds.has(inv.id)) {
      for (const line of inv.items) {
        const wac = productCostMap.get(line.productId) ?? 0;
        if (wac > 0) {
          cogsFromInvoicesFallbackPaise += Math.round(Math.abs(line.baseQtyDeducted || line.quantity) * toPaise(wac));
          cogsUsesFallbackCount += 1;
        }
      }
    }
  }

  const totalGrossSoldCostPaise = inventoryCostSoldPaise + cogsFromInvoicesFallbackPaise;
  const totalCogsPaise = Math.max(0, totalGrossSoldCostPaise - returnCostReversalsPaise + costAdjustmentsPaise);
  const netRevenuePaise = grossSalesPaise - salesDiscountsPaise - salesReturnsPaise;
  const grossProfitPaise = netRevenuePaise - totalCogsPaise;

  // Expenses & Other Income from persisted accounting_entries
  const expMap = new Map<ExpenseCategory, number>();
  for (const cat of EXPENSE_CATEGORIES) expMap.set(cat, 0);
  const incMap = new Map<string, number>();

  let opExTotalPaise = 0;
  let otherIncTotalPaise = 0;

  for (const e of dataset.accountingEntries) {
    if (e.isDeleted || !scopeMatch(e.shopId) || !isDateInRange(e.entryDate, bounds)) continue;
    const p = toPaise(e.amount);
    if (e.entryKind === 'expense') {
      const cat = EXPENSE_CATEGORIES.includes(e.category as ExpenseCategory)
        ? (e.category as ExpenseCategory)
        : 'Other Expenses';
      expMap.set(cat, (expMap.get(cat) ?? 0) + p);
      opExTotalPaise += p;
    } else {
      incMap.set(e.category, (incMap.get(e.category) ?? 0) + p);
      otherIncTotalPaise += p;
    }
  }

  const netProfitPaise = grossProfitPaise + otherIncTotalPaise - opExTotalPaise;

  return {
    bounds,
    shopId,
    grossSales: fromPaise(grossSalesPaise),
    salesDiscounts: fromPaise(salesDiscountsPaise),
    salesReturns: fromPaise(salesReturnsPaise),
    freightAndPackingIncome: fromPaise(freightPackingPaise),
    netRevenue: fromPaise(netRevenuePaise),
    inventoryCostOfSoldGoods: fromPaise(totalGrossSoldCostPaise),
    returnCostReversals: fromPaise(returnCostReversalsPaise),
    costAdjustments: fromPaise(costAdjustmentsPaise),
    costOfGoodsSold: fromPaise(totalCogsPaise),
    grossProfit: fromPaise(grossProfitPaise),
    grossProfitMarginPct: safeMarginPct(fromPaise(grossProfitPaise), fromPaise(netRevenuePaise)),
    otherIncomeTotal: fromPaise(otherIncTotalPaise),
    otherIncomeByCategory: Array.from(incMap.entries())
      .map(([category, p]) => ({ category, amount: fromPaise(p) }))
      .sort((a, b) => b.amount - a.amount),
    operatingExpensesTotal: fromPaise(opExTotalPaise),
    expensesByCategory: EXPENSE_CATEGORIES.map((category) => ({
      category,
      amount: fromPaise(expMap.get(category) ?? 0),
    })),
    netProfit: fromPaise(netProfitPaise),
    netProfitMarginPct: safeMarginPct(fromPaise(netProfitPaise), fromPaise(netRevenuePaise)),
    outputGstExcluded: fromPaise(outputGstExcludedPaise),
    inputGstExcluded: fromPaise(inputGstExcludedPaise),
    cogsUsesFallbackCount,
  };
}

// -------------------- 2. Sales Reports Engine --------------------

export interface SalesSummaryRow {
  key: string;
  label: string;
  invoiceCount: number;
  grossValue: number;
  discount: number;
  taxableValue: number;
  taxAmount: number;
  grandTotal: number;
  paidAmount: number;
  balanceDue: number;
}

export interface ProductSalesRow {
  productId: string;
  productName: string;
  sku: string;
  category: string;
  qtySold: number;
  baseQtySold: number;
  taxableSales: number;
  discount: number;
  taxAmount: number;
  grossSales: number;
  invoiceCount: number;
}

export interface SalesReportsResult {
  filteredInvoices: Invoice[];
  filteredReturns: SalesReturn[];
  totals: {
    invoiceCount: number;
    grossTotal: number;
    taxableTotal: number;
    discountTotal: number;
    taxTotal: number;
    returnsTotal: number;
    paidTotal: number;
    creditDueTotal: number;
    cashSalesTotal: number;
    creditSalesTotal: number;
    gstSalesTotal: number;
    nonGstSalesTotal: number;
  };
  daily: SalesSummaryRow[];
  weekly: SalesSummaryRow[];
  monthly: SalesSummaryRow[];
  quarterly: SalesSummaryRow[];
  financialYear: SalesSummaryRow[];
  byProduct: ProductSalesRow[];
  byCategory: SalesSummaryRow[];
  byCustomer: SalesSummaryRow[];
  byShop: SalesSummaryRow[];
  byStaff: SalesSummaryRow[];
  paymentMethodDist: { method: string; amount: number; count: number }[];
}

export function computeSalesReports(dataset: AnalyticsDataset, filters: ReportFilterState): SalesReportsResult {
  const bounds = getDateRangePresetBounds(filters.preset, undefined, filters.fromDate, filters.toDate);
  const prodCatMap = new Map<string, string>();
  for (const p of dataset.products) prodCatMap.set(p.id, p.category.trim() || 'Uncategorized');

  const filteredInvoices = dataset.invoices.filter((inv) => {
    if (inv.isDeleted || inv.status !== 'finalized') return false;
    if (!isDateInRange(inv.invoiceDate, bounds)) return false;
    if (filters.shopId !== 'all' && inv.shopId !== filters.shopId) return false;
    if (filters.customerId !== 'all' && inv.customerId !== filters.customerId) return false;
    if (filters.gstType !== 'all' && inv.mode !== filters.gstType) return false;
    if (filters.paymentMethod !== 'all') {
      const hasMethod = inv.payments.some((p) => p.method === filters.paymentMethod && p.amount > 0);
      if (filters.paymentMethod === 'credit') {
        if (inv.balanceDue <= 0 && !hasMethod) return false;
      } else if (!hasMethod) {
        return false;
      }
    }
    if (filters.productId !== 'all' && !inv.items.some((i) => i.productId === filters.productId)) return false;
    if (
      filters.category !== 'all' &&
      !inv.items.some((i) => (prodCatMap.get(i.productId) || 'Uncategorized') === filters.category)
    ) {
      return false;
    }
    return true;
  });

  const filteredReturns = dataset.salesReturns.filter((r) => {
    if (r.isDeleted) return false;
    if (!isDateInRange(r.returnDate, bounds)) return false;
    if (filters.shopId !== 'all' && r.shopId !== filters.shopId) return false;
    if (filters.customerId !== 'all' && r.customerId !== filters.customerId) return false;
    return true;
  });

  const addToBucket = (
    map: Map<string, { label: string; count: number; gross: number; disc: number; tax: number; taxable: number; grand: number; paid: number; due: number }>,
    key: string,
    label: string,
    inv: Invoice
  ) => {
    const cur = map.get(key) ?? { label, count: 0, gross: 0, disc: 0, tax: 0, taxable: 0, grand: 0, paid: 0, due: 0 };
    cur.count += 1;
    cur.gross += toPaise(inv.totals.grossSubtotal);
    cur.disc += toPaise(inv.totals.totalDiscount);
    cur.taxable += toPaise(inv.totals.taxableSubtotal);
    cur.tax += toPaise(inv.totals.totalTax);
    cur.grand += toPaise(inv.totals.grandTotal);
    cur.paid += toPaise(inv.amountPaid);
    cur.due += toPaise(inv.balanceDue);
    map.set(key, cur);
  };

  const mapToRows = (
    map: Map<string, { label: string; count: number; gross: number; disc: number; tax: number; taxable: number; grand: number; paid: number; due: number }>,
    sortByKey = false
  ): SalesSummaryRow[] =>
    Array.from(map.entries())
      .map(([key, v]) => ({
        key,
        label: v.label,
        invoiceCount: v.count,
        grossValue: fromPaise(v.gross),
        discount: fromPaise(v.disc),
        taxableValue: fromPaise(v.taxable),
        taxAmount: fromPaise(v.tax),
        grandTotal: fromPaise(v.grand),
        paidAmount: fromPaise(v.paid),
        balanceDue: fromPaise(v.due),
      }))
      .sort((a, b) => (sortByKey ? a.key.localeCompare(b.key) : b.grandTotal - a.grandTotal));

  const dailyMap = new Map<string, any>();
  const weeklyMap = new Map<string, any>();
  const monthlyMap = new Map<string, any>();
  const quarterlyMap = new Map<string, any>();
  const fyMap = new Map<string, any>();
  const catMap = new Map<string, any>();
  const custMap = new Map<string, any>();
  const shopMap = new Map<string, any>();
  const staffMap = new Map<string, any>();
  const prodMap = new Map<string, { productId: string; productName: string; sku: string; category: string; qty: number; baseQty: number; taxable: number; disc: number; tax: number; gross: number; invSet: Set<string> }>();
  const methodMap = new Map<string, { amountPaise: number; count: number }>();

  let grossTotal = 0;
  let taxableTotal = 0;
  let discountTotal = 0;
  let taxTotal = 0;
  let paidTotal = 0;
  let creditDueTotal = 0;
  let cashSalesTotal = 0;
  let creditSalesTotal = 0;
  let gstSalesTotal = 0;
  let nonGstSalesTotal = 0;

  for (const inv of filteredInvoices) {
    const dayKey = inv.invoiceDate.slice(0, 10);
    const weekKey = getWeekBucketKey(dayKey);
    const monthKey = dayKey.slice(0, 7);
    const qKey = getQuarterLabel(dayKey);
    const fyKey = getIndianFyLabel(dayKey);

    addToBucket(dailyMap, dayKey, dayKey, inv);
    addToBucket(weeklyMap, weekKey, `Wk of ${weekKey}`, inv);
    addToBucket(monthlyMap, monthKey, monthKey, inv);
    addToBucket(quarterlyMap, qKey, qKey, inv);
    addToBucket(fyMap, fyKey, fyKey, inv);
    addToBucket(custMap, inv.customerId, inv.customerName, inv);
    addToBucket(shopMap, inv.shopId, inv.shopName || 'Main Shop', inv);
    addToBucket(staffMap, inv.createdBy || 'Admin', inv.createdBy || 'Admin', inv);

    grossTotal += toPaise(inv.totals.grandTotal);
    taxableTotal += toPaise(inv.totals.taxableSubtotal);
    discountTotal += toPaise(inv.totals.totalDiscount);
    taxTotal += toPaise(inv.totals.totalTax);
    paidTotal += toPaise(inv.amountPaid);
    creditDueTotal += toPaise(inv.balanceDue);

    if (inv.mode === 'gst') gstSalesTotal += toPaise(inv.totals.grandTotal);
    else nonGstSalesTotal += toPaise(inv.totals.grandTotal);

    if (inv.balanceDue > 0) creditSalesTotal += toPaise(inv.totals.grandTotal);
    else cashSalesTotal += toPaise(inv.totals.grandTotal);

    for (const p of inv.payments) {
      if (p.amount <= 0) continue;
      const cur = methodMap.get(p.method) ?? { amountPaise: 0, count: 0 };
      cur.amountPaise += toPaise(p.amount);
      cur.count += 1;
      methodMap.set(p.method, cur);
    }
    if (inv.balanceDue > 0) {
      const cur = methodMap.get('credit_due') ?? { amountPaise: 0, count: 0 };
      cur.amountPaise += toPaise(inv.balanceDue);
      cur.count += 1;
      methodMap.set('credit_due', cur);
    }

    const seenCatInInv = new Set<string>();
    for (const line of inv.items) {
      const cat = prodCatMap.get(line.productId) || 'Uncategorized';
      if (filters.productId !== 'all' && line.productId !== filters.productId) continue;
      if (filters.category !== 'all' && cat !== filters.category) continue;

      const pc = prodMap.get(line.productId) ?? {
        productId: line.productId,
        productName: line.productName,
        sku: line.sku,
        category: cat,
        qty: 0,
        baseQty: 0,
        taxable: 0,
        disc: 0,
        tax: 0,
        gross: 0,
        invSet: new Set<string>(),
      };
      pc.qty += line.quantity;
      pc.baseQty += line.baseQtyDeducted || line.quantity;
      pc.taxable += toPaise(line.taxableAmount);
      pc.disc += toPaise(line.discountAmount);
      pc.tax += toPaise(line.totalTaxAmount);
      pc.gross += toPaise(line.lineTotal);
      pc.invSet.add(inv.id);
      prodMap.set(line.productId, pc);

      const cc = catMap.get(cat) ?? { label: cat, count: 0, gross: 0, disc: 0, tax: 0, taxable: 0, grand: 0, paid: 0, due: 0 };
      if (!seenCatInInv.has(cat)) {
        cc.count += 1;
        seenCatInInv.add(cat);
      }
      cc.gross += toPaise(line.grossAmount);
      cc.disc += toPaise(line.discountAmount);
      cc.taxable += toPaise(line.taxableAmount);
      cc.tax += toPaise(line.totalTaxAmount);
      cc.grand += toPaise(line.lineTotal);
      catMap.set(cat, cc);
    }
  }

  const returnsTotal = filteredReturns.reduce((s, r) => s + toPaise(r.totalRefundAmount), 0);

  return {
    filteredInvoices,
    filteredReturns,
    totals: {
      invoiceCount: filteredInvoices.length,
      grossTotal: fromPaise(grossTotal),
      taxableTotal: fromPaise(taxableTotal),
      discountTotal: fromPaise(discountTotal),
      taxTotal: fromPaise(taxTotal),
      returnsTotal: fromPaise(returnsTotal),
      paidTotal: fromPaise(paidTotal),
      creditDueTotal: fromPaise(creditDueTotal),
      cashSalesTotal: fromPaise(cashSalesTotal),
      creditSalesTotal: fromPaise(creditSalesTotal),
      gstSalesTotal: fromPaise(gstSalesTotal),
      nonGstSalesTotal: fromPaise(nonGstSalesTotal),
    },
    daily: mapToRows(dailyMap, true),
    weekly: mapToRows(weeklyMap, true),
    monthly: mapToRows(monthlyMap, true),
    quarterly: mapToRows(quarterlyMap, true),
    financialYear: mapToRows(fyMap, true),
    byProduct: Array.from(prodMap.values())
      .map((p) => ({
        productId: p.productId,
        productName: p.productName,
        sku: p.sku,
        category: p.category,
        qtySold: roundQty(p.qty),
        baseQtySold: roundQty(p.baseQty),
        taxableSales: fromPaise(p.taxable),
        discount: fromPaise(p.disc),
        taxAmount: fromPaise(p.tax),
        grossSales: fromPaise(p.gross),
        invoiceCount: p.invSet.size,
      }))
      .sort((a, b) => b.grossSales - a.grossSales),
    byCategory: mapToRows(catMap, false),
    byCustomer: mapToRows(custMap, false),
    byShop: mapToRows(shopMap, false),
    byStaff: mapToRows(staffMap, false),
    paymentMethodDist: Array.from(methodMap.entries())
      .map(([method, d]) => ({
        method:
          method === 'credit_due'
            ? 'Credit Due'
            : method === 'bank_transfer'
              ? 'Bank Transfer'
              : method.toUpperCase(),
        amount: fromPaise(d.amountPaise),
        count: d.count,
      }))
      .sort((a, b) => b.amount - a.amount),
  };
}

// -------------------- 3. Purchase Reports Engine --------------------

export interface PurchaseSummaryRow {
  key: string;
  label: string;
  billCount: number;
  taxableValue: number;
  taxAmount: number;
  grandTotal: number;
  paidAmount: number;
  balanceDue: number;
}

export interface ProductPurchaseRow {
  productId: string;
  productName: string;
  sku: string;
  qtyPurchased: number;
  baseQtyPurchased: number;
  taxableValue: number;
  taxAmount: number;
  grandTotal: number;
  billCount: number;
}

export function computePurchaseReports(dataset: AnalyticsDataset, filters: ReportFilterState) {
  const bounds = getDateRangePresetBounds(filters.preset, undefined, filters.fromDate, filters.toDate);
  const filteredPurchases = dataset.purchases.filter((p) => {
    if (p.isDeleted || p.status !== 'finalized') return false;
    if (!isDateInRange(p.purchaseDate, bounds)) return false;
    if (filters.shopId !== 'all' && p.shopId !== filters.shopId) return false;
    if (filters.supplierId !== 'all' && p.supplierId !== filters.supplierId) return false;
    if (filters.gstType !== 'all' && p.mode !== filters.gstType) return false;
    if (filters.productId !== 'all' && !p.items.some((i) => i.productId === filters.productId)) return false;
    return true;
  });

  const filteredReturns = dataset.purchaseReturns.filter((r) => {
    if (r.isDeleted) return false;
    if (!isDateInRange(r.returnDate, bounds)) return false;
    if (filters.shopId !== 'all' && r.shopId !== filters.shopId) return false;
    if (filters.supplierId !== 'all' && r.supplierId !== filters.supplierId) return false;
    return true;
  });

  const add = (map: Map<string, any>, key: string, label: string, p: PurchaseInvoice) => {
    const cur = map.get(key) ?? { label, count: 0, taxable: 0, tax: 0, grand: 0, paid: 0, due: 0 };
    cur.count += 1;
    cur.taxable += toPaise(p.totals.taxableSubtotal);
    cur.tax += toPaise(p.totals.totalTax);
    cur.grand += toPaise(p.totals.grandTotal);
    cur.paid += toPaise(p.amountPaid);
    cur.due += toPaise(p.balanceDue);
    map.set(key, cur);
  };
  const toRows = (map: Map<string, any>, sortByKey = false): PurchaseSummaryRow[] =>
    Array.from(map.entries())
      .map(([key, v]) => ({
        key,
        label: v.label,
        billCount: v.count,
        taxableValue: fromPaise(v.taxable),
        taxAmount: fromPaise(v.tax),
        grandTotal: fromPaise(v.grand),
        paidAmount: fromPaise(v.paid),
        balanceDue: fromPaise(v.due),
      }))
      .sort((a, b) => (sortByKey ? a.key.localeCompare(b.key) : b.grandTotal - a.grandTotal));

  const daily = new Map<string, any>();
  const monthly = new Map<string, any>();
  const yearly = new Map<string, any>();
  const bySupplier = new Map<string, any>();
  const byShop = new Map<string, any>();
  const byProduct = new Map<string, any>();

  let totalPaise = 0;
  let taxablePaise = 0;
  let taxPaise = 0;
  let paidPaise = 0;
  let duePaise = 0;
  let gstPaise = 0;
  let nonGstPaise = 0;

  for (const p of filteredPurchases) {
    const d = p.purchaseDate.slice(0, 10);
    add(daily, d, d, p);
    add(monthly, d.slice(0, 7), d.slice(0, 7), p);
    add(yearly, getIndianFyLabel(d), getIndianFyLabel(d), p);
    add(bySupplier, p.supplierId, p.supplierName, p);
    add(byShop, p.shopId, p.shopName || 'Main Shop', p);
    totalPaise += toPaise(p.totals.grandTotal);
    taxablePaise += toPaise(p.totals.taxableSubtotal);
    taxPaise += toPaise(p.totals.totalTax);
    paidPaise += toPaise(p.amountPaid);
    duePaise += toPaise(p.balanceDue);
    if (p.mode === 'gst') gstPaise += toPaise(p.totals.grandTotal);
    else nonGstPaise += toPaise(p.totals.grandTotal);

    for (const line of p.items) {
      if (filters.productId !== 'all' && line.productId !== filters.productId) continue;
      const cur = byProduct.get(line.productId) ?? {
        productId: line.productId,
        productName: line.productName,
        sku: line.sku,
        qty: 0,
        baseQty: 0,
        taxable: 0,
        tax: 0,
        grand: 0,
        bills: new Set<string>(),
      };
      cur.qty += line.quantity;
      cur.baseQty += line.baseQtyDeducted || line.quantity;
      cur.taxable += toPaise(line.taxableAmount);
      cur.tax += toPaise(line.totalTaxAmount);
      cur.grand += toPaise(line.lineTotal);
      cur.bills.add(p.id);
      byProduct.set(line.productId, cur);
    }
  }

  const returnsTotalPaise = filteredReturns.reduce((s, r) => s + toPaise(r.totalCreditAmount), 0);

  return {
    filteredPurchases,
    filteredReturns,
    outstandingBills: filteredPurchases.filter((p) => p.balanceDue > 0),
    totals: {
      billCount: filteredPurchases.length,
      grandTotal: fromPaise(totalPaise),
      taxableTotal: fromPaise(taxablePaise),
      taxTotal: fromPaise(taxPaise),
      paidTotal: fromPaise(paidPaise),
      balanceDueTotal: fromPaise(duePaise),
      gstTotal: fromPaise(gstPaise),
      nonGstTotal: fromPaise(nonGstPaise),
      returnsTotal: fromPaise(returnsTotalPaise),
    },
    daily: toRows(daily, true),
    monthly: toRows(monthly, true),
    yearly: toRows(yearly, true),
    bySupplier: toRows(bySupplier, false),
    byShop: toRows(byShop, false),
    byProduct: Array.from(byProduct.values())
      .map((r): ProductPurchaseRow => ({
        productId: r.productId,
        productName: r.productName,
        sku: r.sku,
        qtyPurchased: roundQty(r.qty),
        baseQtyPurchased: roundQty(r.baseQty),
        taxableValue: fromPaise(r.taxable),
        taxAmount: fromPaise(r.tax),
        grandTotal: fromPaise(r.grand),
        billCount: r.bills.size,
      }))
      .sort((a, b) => b.grandTotal - a.grandTotal),
  };
}

// -------------------- 4. Inventory Reports Engine --------------------

export function computeInventoryReports(dataset: AnalyticsDataset, filters: ReportFilterState) {
  const bounds = getDateRangePresetBounds(filters.preset, undefined, filters.fromDate, filters.toDate);
  const shopNameMap = new Map(dataset.shops.map((s) => [s.id, s.name]));

  const scopedProducts = dataset.products.filter((p) => {
    if (p.isDeleted) return false;
    if (filters.shopId !== 'all' && p.shopId !== filters.shopId) return false;
    if (filters.warehouse !== 'all' && (p.warehouseLocation || 'Unassigned') !== filters.warehouse) return false;
    if (filters.category !== 'all' && (p.category || 'Uncategorized') !== filters.category) return false;
    if (filters.productId !== 'all' && p.id !== filters.productId) return false;
    return true;
  });

  const periodMovements = dataset.stockMovements.filter(
    (m) =>
      !m.isDeleted &&
      isDateInRange(m.movementDate, bounds) &&
      (filters.shopId === 'all' || m.shopId === filters.shopId) &&
      (filters.productId === 'all' || m.productId === filters.productId)
  );

  // Build opening/closing stock per product from historical stock movements
  const movAfterStartByProduct = new Map<string, number>();
  const periodInByProduct = new Map<string, number>();
  const periodOutByProduct = new Map<string, number>();
  const periodSaleQtyByProduct = new Map<string, number>();
  const lastSaleDateByProduct = new Map<string, string>();
  const periodAfterEndByProduct = new Map<string, number>();

  for (const m of dataset.stockMovements) {
    if (m.isDeleted) continue;
    if (filters.shopId !== 'all' && m.shopId !== filters.shopId) continue;
    const d = (m.movementDate || '').slice(0, 10);
    if (d >= bounds.fromDate) {
      movAfterStartByProduct.set(m.productId, roundQty((movAfterStartByProduct.get(m.productId) ?? 0) + m.qtyChange));
    }
    if (d > bounds.toDate) {
      periodAfterEndByProduct.set(m.productId, roundQty((periodAfterEndByProduct.get(m.productId) ?? 0) + m.qtyChange));
    }
    if (isDateInRange(d, bounds)) {
      if (m.qtyChange > 0) periodInByProduct.set(m.productId, roundQty((periodInByProduct.get(m.productId) ?? 0) + m.qtyChange));
      if (m.qtyChange < 0) periodOutByProduct.set(m.productId, roundQty((periodOutByProduct.get(m.productId) ?? 0) + Math.abs(m.qtyChange)));
      if (m.movementType === 'sale_out') {
        periodSaleQtyByProduct.set(m.productId, roundQty((periodSaleQtyByProduct.get(m.productId) ?? 0) + Math.abs(m.qtyChange)));
      }
    }
    if (m.movementType === 'sale_out') {
      const prev = lastSaleDateByProduct.get(m.productId);
      if (!prev || d > prev) lastSaleDateByProduct.set(m.productId, d);
    }
  }

  const productRows = scopedProducts.map((p) => {
    const openingStock = Math.max(0, roundQty(p.stockQty - (movAfterStartByProduct.get(p.id) ?? 0)));
    const closingStock = Math.max(0, roundQty(p.stockQty - (periodAfterEndByProduct.get(p.id) ?? 0)));
    const inward = periodInByProduct.get(p.id) ?? 0;
    const outward = periodOutByProduct.get(p.id) ?? 0;
    const saleQty = periodSaleQtyByProduct.get(p.id) ?? 0;
    const stockValue = fromPaise(Math.round(p.stockQty * toPaise(p.purchasePrice)));
    const retailValue = fromPaise(Math.round(p.stockQty * toPaise(p.sellingPrice)));
    const health = resolveStockHealth(p.stockQty, p.reorderLevel, p.minStockLevel ?? 0);
    return {
      productId: p.id,
      name: p.name,
      sku: p.sku,
      category: p.category || 'Uncategorized',
      shopId: p.shopId,
      shopName: shopNameMap.get(p.shopId) || 'Main Shop',
      warehouse: p.warehouseLocation || 'Unassigned',
      unit: p.unit,
      openingStock,
      inward,
      outward,
      closingStock,
      currentStock: p.stockQty,
      reorderLevel: p.reorderLevel,
      wacUnitCost: p.purchasePrice,
      stockValue,
      retailValue,
      health,
      periodSaleQty: saleQty,
      lastSaleDate: lastSaleDateByProduct.get(p.id) || '',
    };
  });

  const totalCostValue = fromPaise(productRows.reduce((s, r) => s + toPaise(r.stockValue), 0));
  const totalRetailValue = fromPaise(productRows.reduce((s, r) => s + toPaise(r.retailValue), 0));
  const openingTotalValue = fromPaise(
    productRows.reduce((s, r) => s + Math.round(r.openingStock * toPaise(r.wacUnitCost)), 0)
  );
  const closingTotalValue = fromPaise(
    productRows.reduce((s, r) => s + Math.round(r.closingStock * toPaise(r.wacUnitCost)), 0)
  );
  const avgInventoryValue = (openingTotalValue + closingTotalValue) / 2;
  const pnl = computeProfitAndLoss(dataset, bounds, filters.shopId);
  const inventoryTurnoverRatio = avgInventoryValue > 0 ? Math.round((pnl.costOfGoodsSold / avgInventoryValue) * 100) / 100 : 0;

  // Warehouse-wise & Shop-wise summaries
  const warehouseMap = new Map<string, { warehouse: string; skus: number; units: number; value: number }>();
  const shopMap = new Map<string, { shopId: string; shopName: string; skus: number; units: number; value: number }>();
  for (const r of productRows) {
    const wh = warehouseMap.get(r.warehouse) ?? { warehouse: r.warehouse, skus: 0, units: 0, value: 0 };
    wh.skus += 1;
    wh.units = roundQty(wh.units + r.currentStock);
    wh.value = fromPaise(toPaise(wh.value) + toPaise(r.stockValue));
    warehouseMap.set(r.warehouse, wh);

    const sh = shopMap.get(r.shopId) ?? { shopId: r.shopId, shopName: r.shopName, skus: 0, units: 0, value: 0 };
    sh.skus += 1;
    sh.units = roundQty(sh.units + r.currentStock);
    sh.value = fromPaise(toPaise(sh.value) + toPaise(r.stockValue));
    shopMap.set(r.shopId, sh);
  }

  const scopedBatches = dataset.stockBatches
    .filter((b) => !b.isDeleted && b.quantity > 0 && (filters.shopId === 'all' || b.shopId === filters.shopId))
    .map((b) => ({
      ...b,
      expiryStatus: resolveBatchExpiryStatus(b.expiryDate),
      value: fromPaise(Math.round(b.quantity * toPaise(b.unitCost))),
    }));

  const transfers = dataset.stockTransfers.filter(
    (t) =>
      !t.isDeleted &&
      isDateInRange(t.transferDate, bounds) &&
      (filters.shopId === 'all' || t.fromShopId === filters.shopId || t.toShopId === filters.shopId)
  );

  const fastMoving = [...productRows].filter((r) => r.periodSaleQty > 0).sort((a, b) => b.periodSaleQty - a.periodSaleQty).slice(0, 20);
  const slowMoving = [...productRows].filter((r) => r.currentStock > 0 && r.periodSaleQty > 0).sort((a, b) => a.periodSaleQty - b.periodSaleQty).slice(0, 20);
  const deadStock = [...productRows].filter((r) => r.currentStock > 0 && r.periodSaleQty === 0).sort((a, b) => b.stockValue - a.stockValue);

  return {
    productRows,
    periodMovements,
    lowStock: productRows.filter((r) => r.health === 'low' || r.health === 'critical'),
    outOfStock: productRows.filter((r) => r.health === 'out_of_stock'),
    deadStock,
    fastMoving,
    slowMoving,
    damagedMovements: periodMovements.filter((m) => m.movementType === 'damaged'),
    batches: scopedBatches,
    expiryAlerts: scopedBatches.filter((b) => b.expiryStatus === 'expired' || b.expiryStatus === 'expiring_soon'),
    byWarehouse: Array.from(warehouseMap.values()).sort((a, b) => b.value - a.value),
    byShop: Array.from(shopMap.values()).sort((a, b) => b.value - a.value),
    transfers,
    totals: {
      skuCount: productRows.length,
      totalCostValue,
      totalRetailValue,
      openingTotalValue,
      closingTotalValue,
      inventoryTurnoverRatio,
      transferVolumeValue: fromPaise(transfers.reduce((s, t) => s + toPaise(t.totalValue), 0)),
    },
  };
}

// -------------------- 5. Customer & Supplier Reports (with Aging) --------------------

export interface PartyAgingRow {
  partyId: string;
  partyName: string;
  phone: string;
  gstin: string;
  netBalance: number;
  balanceType: string;
  creditLimit: number;
  creditUtilizationPct: number;
  isOverLimit: boolean;
  aging: AgingSummaryBuckets;
}

export function computePartyReports(
  dataset: AnalyticsDataset,
  filters: ReportFilterState,
  referenceDateIso?: string
) {
  const refDate = (referenceDateIso || todayIsoDate()).slice(0, 10);
  const scopeMatch = (sId: string) => filters.shopId === 'all' || sId === filters.shopId;

  const customerRows: PartyAgingRow[] = dataset.customers
    .filter((c) => !c.isDeleted && scopeMatch(c.shopId) && (filters.customerId === 'all' || c.id === filters.customerId))
    .map((c) => {
      const ledger = dataset.customerLedger.filter((l) => !l.isDeleted && l.customerId === c.id && scopeMatch(l.shopId));
      const bal = computeCustomerBalance(
        filters.shopId === 'all' ? c : { openingBalance: 0, openingBalanceType: 'receivable', creditLimit: c.creditLimit },
        ledger
      );
      const openInvoices = dataset.invoices.filter(
        (i) => !i.isDeleted && i.status === 'finalized' && i.customerId === c.id && i.balanceDue > 0 && scopeMatch(i.shopId)
      );
      const agingItems = openInvoices.map((inv) => {
        const due = inv.dueDate || computeDueDate(inv.invoiceDate, c.paymentTermsDays || 0);
        return { balanceDue: inv.balanceDue, daysOverdue: computeDaysOverdue(due, refDate) };
      });
      return {
        partyId: c.id,
        partyName: c.name,
        phone: c.phone,
        gstin: c.gstin,
        netBalance: bal.netBalance,
        balanceType: bal.balanceType,
        creditLimit: bal.creditLimit,
        creditUtilizationPct: bal.creditUtilizationPct,
        isOverLimit: bal.isOverLimit,
        aging: computeAgingBuckets(agingItems),
      };
    })
    .sort((a, b) => b.netBalance - a.netBalance);

  const supplierRows: PartyAgingRow[] = dataset.suppliers
    .filter((s) => !s.isDeleted && scopeMatch(s.shopId) && (filters.supplierId === 'all' || s.id === filters.supplierId))
    .map((s) => {
      const ledger = dataset.supplierLedger.filter((l) => !l.isDeleted && l.supplierId === s.id && scopeMatch(l.shopId));
      const bal = computeSupplierBalance(
        filters.shopId === 'all' ? s : { openingBalance: 0, openingBalanceType: 'payable' },
        ledger
      );
      const openBills = dataset.purchases.filter(
        (p) => !p.isDeleted && p.status === 'finalized' && p.supplierId === s.id && p.balanceDue > 0 && scopeMatch(p.shopId)
      );
      const agingItems = openBills.map((b) => {
        const due = b.dueDate || computeDueDate(b.purchaseDate, s.paymentTermsDays || 0);
        return { balanceDue: b.balanceDue, daysOverdue: computeDaysOverdue(due, refDate) };
      });
      return {
        partyId: s.id,
        partyName: s.name,
        phone: s.phone,
        gstin: s.gstin,
        netBalance: bal.netBalance,
        balanceType: bal.balanceType,
        creditLimit: 0,
        creditUtilizationPct: 0,
        isOverLimit: false,
        aging: computeAgingBuckets(agingItems),
      };
    })
    .sort((a, b) => b.netBalance - a.netBalance);

  const overdueInvoices = dataset.invoices
    .filter((i) => !i.isDeleted && i.status === 'finalized' && i.balanceDue > 0 && scopeMatch(i.shopId))
    .map((inv) => {
      const cust = dataset.customers.find((c) => c.id === inv.customerId);
      const dueDate = inv.dueDate || computeDueDate(inv.invoiceDate, cust?.paymentTermsDays || 0);
      const daysOverdue = computeDaysOverdue(dueDate, refDate);
      return {
        id: inv.id,
        docNumber: inv.invoiceNumber,
        partyName: inv.customerName,
        docDate: inv.invoiceDate,
        dueDate,
        daysOverdue,
        bucket: resolveAgingBucket(daysOverdue),
        balanceDue: inv.balanceDue,
      };
    })
    .filter((r) => r.daysOverdue > 0)
    .sort((a, b) => b.daysOverdue - a.daysOverdue);

  const totalCustAging = computeAgingBuckets(
    customerRows.flatMap((r) => [
      { balanceDue: r.aging.current, daysOverdue: 0 },
      { balanceDue: r.aging.days_1_30, daysOverdue: 15 },
      { balanceDue: r.aging.days_31_60, daysOverdue: 45 },
      { balanceDue: r.aging.days_61_90, daysOverdue: 75 },
      { balanceDue: r.aging.days_90_plus, daysOverdue: 120 },
    ])
  );
  const totalSuppAging = computeAgingBuckets(
    supplierRows.flatMap((r) => [
      { balanceDue: r.aging.current, daysOverdue: 0 },
      { balanceDue: r.aging.days_1_30, daysOverdue: 15 },
      { balanceDue: r.aging.days_31_60, daysOverdue: 45 },
      { balanceDue: r.aging.days_61_90, daysOverdue: 75 },
      { balanceDue: r.aging.days_90_plus, daysOverdue: 120 },
    ])
  );

  return {
    customerRows,
    supplierRows,
    overdueInvoices,
    customerAgingTotals: totalCustAging,
    supplierAgingTotals: totalSuppAging,
    totalReceivables: fromPaise(customerRows.filter((r) => r.netBalance > 0).reduce((s, r) => s + toPaise(r.netBalance), 0)),
    totalPayables: fromPaise(supplierRows.filter((r) => r.netBalance > 0).reduce((s, r) => s + toPaise(r.netBalance), 0)),
  };
}

// -------------------- 6. GST Supporting Reports Engine --------------------

export function computeGstReports(dataset: AnalyticsDataset, filters: ReportFilterState) {
  const bounds = getDateRangePresetBounds(filters.preset, undefined, filters.fromDate, filters.toDate);
  const scopeMatch = (sId: string) => filters.shopId === 'all' || sId === filters.shopId;

  const gstSales = dataset.invoices.filter(
    (i) => !i.isDeleted && i.status === 'finalized' && i.mode === 'gst' && scopeMatch(i.shopId) && isDateInRange(i.invoiceDate, bounds)
  );
  const gstPurchases = dataset.purchases.filter(
    (p) => !p.isDeleted && p.status === 'finalized' && p.mode === 'gst' && scopeMatch(p.shopId) && isDateInRange(p.purchaseDate, bounds)
  );
  const salesReturns = dataset.salesReturns.filter(
    (r) => !r.isDeleted && scopeMatch(r.shopId) && isDateInRange(r.returnDate, bounds)
  );
  const purchaseReturns = dataset.purchaseReturns.filter(
    (r) => !r.isDeleted && scopeMatch(r.shopId) && isDateInRange(r.returnDate, bounds)
  );

  let outTaxable = 0;
  let outCgst = 0;
  let outSgst = 0;
  let outIgst = 0;
  let outTotal = 0;

  const hsnMap = new Map<string, { hsnCode: string; gstRate: number; taxable: number; cgst: number; sgst: number; igst: number; total: number }>();
  const rateMap = new Map<number, { gstRate: number; outTaxable: number; outTax: number; inTaxable: number; inTax: number }>();
  const b2bInvoices: Invoice[] = [];
  const b2cInvoices: Invoice[] = [];

  for (const inv of gstSales) {
    outTaxable += toPaise(inv.totals.taxableSubtotal);
    outCgst += toPaise(inv.totals.cgstTotal);
    outSgst += toPaise(inv.totals.sgstTotal);
    outIgst += toPaise(inv.totals.igstTotal);
    outTotal += toPaise(inv.totals.totalTax);

    if (inv.customerGstin?.trim()) b2bInvoices.push(inv);
    else b2cInvoices.push(inv);

    for (const h of inv.hsnSummary) {
      const key = `${h.hsnCode || 'N/A'}__${h.gstRate}`;
      const cur = hsnMap.get(key) ?? { hsnCode: h.hsnCode || 'N/A', gstRate: h.gstRate, taxable: 0, cgst: 0, sgst: 0, igst: 0, total: 0 };
      cur.taxable += toPaise(h.taxableAmount);
      cur.cgst += toPaise(h.cgstAmount);
      cur.sgst += toPaise(h.sgstAmount);
      cur.igst += toPaise(h.igstAmount);
      cur.total += toPaise(h.totalTaxAmount);
      hsnMap.set(key, cur);

      const rm = rateMap.get(h.gstRate) ?? { gstRate: h.gstRate, outTaxable: 0, outTax: 0, inTaxable: 0, inTax: 0 };
      rm.outTaxable += toPaise(h.taxableAmount);
      rm.outTax += toPaise(h.totalTaxAmount);
      rateMap.set(h.gstRate, rm);
    }
  }

  let inTaxable = 0;
  let inCgst = 0;
  let inSgst = 0;
  let inIgst = 0;
  let inTotal = 0;

  for (const pur of gstPurchases) {
    inTaxable += toPaise(pur.totals.taxableSubtotal);
    inCgst += toPaise(pur.totals.cgstTotal);
    inSgst += toPaise(pur.totals.sgstTotal);
    inIgst += toPaise(pur.totals.igstTotal);
    inTotal += toPaise(pur.totals.totalTax);

    for (const h of pur.hsnSummary) {
      const rm = rateMap.get(h.gstRate) ?? { gstRate: h.gstRate, outTaxable: 0, outTax: 0, inTaxable: 0, inTax: 0 };
      rm.inTaxable += toPaise(h.taxableAmount);
      rm.inTax += toPaise(h.totalTaxAmount);
      rateMap.set(h.gstRate, rm);
    }
  }

  const creditNoteTaxReversed = salesReturns.reduce((s, r) => s + toPaise(r.totalTaxReversed), 0);
  const debitNoteTaxReversed = purchaseReturns.reduce((s, r) => s + toPaise(r.totalTaxReversed), 0);
  const netOutputTax = Math.max(0, outTotal - creditNoteTaxReversed);
  const netInputTax = Math.max(0, inTotal - debitNoteTaxReversed);

  return {
    output: {
      taxableValue: fromPaise(outTaxable),
      cgst: fromPaise(outCgst),
      sgst: fromPaise(outSgst),
      igst: fromPaise(outIgst),
      grossTax: fromPaise(outTotal),
      creditNoteTaxReversed: fromPaise(creditNoteTaxReversed),
      netOutputTax: fromPaise(netOutputTax),
      invoiceCount: gstSales.length,
    },
    input: {
      taxableValue: fromPaise(inTaxable),
      cgst: fromPaise(inCgst),
      sgst: fromPaise(inSgst),
      igst: fromPaise(inIgst),
      grossTax: fromPaise(inTotal),
      debitNoteTaxReversed: fromPaise(debitNoteTaxReversed),
      netInputTax: fromPaise(netInputTax),
      billCount: gstPurchases.length,
    },
    netGstPayable: fromPaise(Math.max(0, netOutputTax - netInputTax)),
    excessItcCredit: fromPaise(Math.max(0, netInputTax - netOutputTax)),
    hsnSummary: Array.from(hsnMap.values())
      .map((h) => ({
        hsnCode: h.hsnCode,
        gstRate: h.gstRate,
        taxableAmount: fromPaise(h.taxable),
        cgstAmount: fromPaise(h.cgst),
        sgstAmount: fromPaise(h.sgst),
        igstAmount: fromPaise(h.igst),
        totalTaxAmount: fromPaise(h.total),
      }))
      .sort((a, b) => b.taxableAmount - a.taxableAmount),
    rateSummary: Array.from(rateMap.values())
      .map((r) => ({
        gstRate: r.gstRate,
        outputTaxable: fromPaise(r.outTaxable),
        outputTax: fromPaise(r.outTax),
        inputTaxable: fromPaise(r.inTaxable),
        inputTax: fromPaise(r.inTax),
      }))
      .sort((a, b) => a.gstRate - b.gstRate),
    b2bInvoices,
    b2cInvoices,
    creditNotes: salesReturns,
    debitNotes: purchaseReturns,
    gstr3bSummary: [
      { section: '3.1(a) Outward Taxable Supplies', taxable: fromPaise(outTaxable), igst: fromPaise(outIgst), cgst: fromPaise(outCgst), sgst: fromPaise(outSgst) },
      { section: 'Less: Credit Notes (Sales Returns)', taxable: fromPaise(salesReturns.reduce((s, r) => s + Math.max(0, toPaise(r.totalRefundAmount) - toPaise(r.totalTaxReversed)), 0)), igst: 0, cgst: fromPaise(Math.floor(creditNoteTaxReversed / 2)), sgst: fromPaise(creditNoteTaxReversed - Math.floor(creditNoteTaxReversed / 2)) },
      { section: '4(A) Eligible Input Tax Credit (Purchases)', taxable: fromPaise(inTaxable), igst: fromPaise(inIgst), cgst: fromPaise(inCgst), sgst: fromPaise(inSgst) },
    ],
  };
}

// -------------------- 7. Cash Flow, Books, Trial Balance & Balance Sheet --------------------

export interface BookLedgerRow extends UnifiedCashFlowTx {
  debit: number;
  credit: number;
  runningBalance: number;
}

export interface TrialBalanceRow {
  accountName: string;
  accountGroup: 'Asset' | 'Liability' | 'Equity' | 'Revenue' | 'Expense';
  debit: number;
  credit: number;
}

export function computeAccountingReports(dataset: AnalyticsDataset, filters: ReportFilterState) {
  const bounds = getDateRangePresetBounds(filters.preset, undefined, filters.fromDate, filters.toDate);
  const allTxs = buildUnifiedCashBankTransactions(dataset, filters.shopId);

  const buildBook = (bucket: 'cash' | 'bank', openingAmount: number) => {
    let bfPaise = toPaise(openingAmount);
    const rows: BookLedgerRow[] = [];
    let inPaise = 0;
    let outPaise = 0;
    for (const tx of allTxs) {
      if (tx.bucket !== bucket) continue;
      const amtPaise = toPaise(tx.amount);
      const signed = tx.direction === 'in' ? amtPaise : -amtPaise;
      if (tx.date < bounds.fromDate) {
        bfPaise += signed;
        continue;
      }
      if (tx.date > bounds.toDate) continue;
      if (tx.direction === 'in') inPaise += amtPaise;
      else outPaise += amtPaise;
      rows.push({
        ...tx,
        debit: tx.direction === 'in' ? tx.amount : 0,
        credit: tx.direction === 'out' ? tx.amount : 0,
        runningBalance: fromPaise(bfPaise + inPaise - outPaise),
      });
    }
    return {
      broughtForward: fromPaise(bfPaise),
      totalInflows: fromPaise(inPaise),
      totalOutflows: fromPaise(outPaise),
      closingBalance: fromPaise(bfPaise + inPaise - outPaise),
      rows,
    };
  };

  const cashBook = buildBook('cash', dataset.openingConfig.openingCashBalance);
  const bankBook = buildBook('bank', dataset.openingConfig.openingBankBalance);

  // All-time cash & bank balances (up to today / end)
  const cashAllTime = allTxs
    .filter((t) => t.bucket === 'cash')
    .reduce((s, t) => s + (t.direction === 'in' ? toPaise(t.amount) : -toPaise(t.amount)), toPaise(dataset.openingConfig.openingCashBalance));
  const bankAllTime = allTxs
    .filter((t) => t.bucket === 'bank')
    .reduce((s, t) => s + (t.direction === 'in' ? toPaise(t.amount) : -toPaise(t.amount)), toPaise(dataset.openingConfig.openingBankBalance));

  // Day Book (period chronological register)
  const dayBookRows: { date: string; ref: string; type: string; party: string; debit: number; credit: number }[] = [];
  for (const inv of dataset.invoices) {
    if (!inv.isDeleted && inv.status === 'finalized' && isDateInRange(inv.invoiceDate, bounds) && (filters.shopId === 'all' || inv.shopId === filters.shopId)) {
      dayBookRows.push({ date: inv.invoiceDate.slice(0, 10), ref: inv.invoiceNumber, type: 'Sales Invoice', party: inv.customerName, debit: inv.totals.grandTotal, credit: 0 });
    }
  }
  for (const pur of dataset.purchases) {
    if (!pur.isDeleted && pur.status === 'finalized' && isDateInRange(pur.purchaseDate, bounds) && (filters.shopId === 'all' || pur.shopId === filters.shopId)) {
      dayBookRows.push({ date: pur.purchaseDate.slice(0, 10), ref: pur.purchaseRef, type: 'Purchase Bill', party: pur.supplierName, debit: 0, credit: pur.totals.grandTotal });
    }
  }
  for (const tx of allTxs) {
    if (!isDateInRange(tx.date, bounds)) continue;
    dayBookRows.push({
      date: tx.date,
      ref: tx.reference,
      type: tx.source.replace(/_/g, ' '),
      party: tx.partyName,
      debit: tx.direction === 'in' ? tx.amount : 0,
      credit: tx.direction === 'out' ? tx.amount : 0,
    });
  }
  dayBookRows.sort((a, b) => a.date.localeCompare(b.date));

  // Profit & Loss & Party/Inventory snapshots for Trial Balance & Balance Sheet
  const pnl = computeProfitAndLoss(dataset, bounds, filters.shopId);
  const allTimePnl = computeProfitAndLoss(
    dataset,
    { fromDate: '1970-01-01', toDate: '2999-12-31', label: 'All Time' },
    filters.shopId
  );
  const parties = computePartyReports(dataset, { ...filters, customerId: 'all', supplierId: 'all' });
  const gst = computeGstReports(dataset, {
    ...filters,
    preset: 'custom',
    fromDate: '1970-01-01',
    toDate: '2999-12-31',
  });
  const stockValuePaise = dataset.products
    .filter((p) => !p.isDeleted && (filters.shopId === 'all' || p.shopId === filters.shopId))
    .reduce((s, p) => s + Math.round(p.stockQty * toPaise(p.purchasePrice)), 0);

  const cashBal = fromPaise(cashAllTime);
  const bankBal = fromPaise(bankAllTime);
  const invBal = fromPaise(stockValuePaise);
  const recBal = parties.totalReceivables;
  const payBal = parties.totalPayables;
  const inputGstBal = gst.input.netInputTax;
  const outputGstBal = gst.output.netOutputTax;
  const openingEquity = dataset.openingConfig.openingCapitalEquity;

  // Build balanced Trial Balance snapshot with an explicit Balancing / Opening Equity Reserve
  const rawTrialRows: TrialBalanceRow[] = [
    { accountName: 'Cash in Hand', accountGroup: 'Asset', debit: Math.max(0, cashBal), credit: cashBal < 0 ? Math.abs(cashBal) : 0 },
    { accountName: 'Bank / UPI / Card Accounts', accountGroup: 'Asset', debit: Math.max(0, bankBal), credit: bankBal < 0 ? Math.abs(bankBal) : 0 },
    { accountName: 'Accounts Receivable (Customers)', accountGroup: 'Asset', debit: recBal, credit: 0 },
    { accountName: 'Inventory (WAC Valuation)', accountGroup: 'Asset', debit: invBal, credit: 0 },
    { accountName: 'Input GST Receivable', accountGroup: 'Asset', debit: inputGstBal, credit: 0 },
    { accountName: 'Accounts Payable (Suppliers)', accountGroup: 'Liability', debit: 0, credit: payBal },
    { accountName: 'Output GST Payable', accountGroup: 'Liability', debit: 0, credit: outputGstBal },
    { accountName: 'Sales Revenue (Net of Returns/Discounts)', accountGroup: 'Revenue', debit: 0, credit: Math.max(0, allTimePnl.netRevenue) },
    { accountName: 'Other Income', accountGroup: 'Revenue', debit: 0, credit: allTimePnl.otherIncomeTotal },
    { accountName: 'Cost of Goods Sold (COGS)', accountGroup: 'Expense', debit: allTimePnl.costOfGoodsSold, credit: 0 },
    { accountName: 'Operating Expenses', accountGroup: 'Expense', debit: allTimePnl.operatingExpensesTotal, credit: 0 },
    { accountName: 'Opening Capital / Equity', accountGroup: 'Equity', debit: openingEquity < 0 ? Math.abs(openingEquity) : 0, credit: Math.max(0, openingEquity) },
  ];

  const sumDrPaise = rawTrialRows.reduce((s, r) => s + toPaise(r.debit), 0);
  const sumCrPaise = rawTrialRows.reduce((s, r) => s + toPaise(r.credit), 0);
  const unallocatedDiffPaise = sumDrPaise - sumCrPaise;
  // Unallocated opening stock / prior-period balance reserve keeps the synthesized Trial Balance reconciled while disclosing gap
  if (unallocatedDiffPaise !== 0) {
    rawTrialRows.push({
      accountName: 'Opening Balance / Unreconciled Equity Difference',
      accountGroup: 'Equity',
      debit: unallocatedDiffPaise < 0 ? fromPaise(Math.abs(unallocatedDiffPaise)) : 0,
      credit: unallocatedDiffPaise > 0 ? fromPaise(unallocatedDiffPaise) : 0,
    });
  }

  const totalTrialDebit = fromPaise(rawTrialRows.reduce((s, r) => s + toPaise(r.debit), 0));
  const totalTrialCredit = fromPaise(rawTrialRows.reduce((s, r) => s + toPaise(r.credit), 0));

  // Balance Sheet Snapshot
  const assets = [
    { label: 'Cash in Hand', amount: cashBal },
    { label: 'Bank / UPI / Card Balances', amount: bankBal },
    { label: 'Accounts Receivable (Customers)', amount: recBal },
    { label: 'Closing Inventory (WAC)', amount: invBal },
    { label: 'Input GST Credit', amount: inputGstBal },
  ];
  const liabilities = [
    { label: 'Accounts Payable (Suppliers)', amount: payBal },
    { label: 'Output GST Payable', amount: outputGstBal },
  ];
  const totalAssets = fromPaise(assets.reduce((s, a) => s + toPaise(a.amount), 0));
  const totalLiabilities = fromPaise(liabilities.reduce((s, l) => s + toPaise(l.amount), 0));
  const netEquity = fromPaise(toPaise(totalAssets) - toPaise(totalLiabilities));
  const equity = [
    { label: 'Declared Opening Capital', amount: openingEquity },
    { label: 'Cumulative Net Profit (Recorded)', amount: allTimePnl.netProfit },
    {
      label: 'Opening Inventory / Unreconciled Adjustment',
      amount: fromPaise(toPaise(netEquity) - toPaise(openingEquity) - toPaise(allTimePnl.netProfit)),
    },
  ];

  // Cash Flow Summary (period)
  const operatingCashInflows = fromPaise(toPaise(cashBook.totalInflows) + toPaise(bankBook.totalInflows));
  const operatingCashOutflows = fromPaise(toPaise(cashBook.totalOutflows) + toPaise(bankBook.totalOutflows));
  const netCashFlow = fromPaise(toPaise(operatingCashInflows) - toPaise(operatingCashOutflows));

  const periodExpenses = dataset.accountingEntries.filter(
    (e) => !e.isDeleted && e.entryKind === 'expense' && isDateInRange(e.entryDate, bounds) && (filters.shopId === 'all' || e.shopId === filters.shopId)
  );
  const periodOtherIncome = dataset.accountingEntries.filter(
    (e) => !e.isDeleted && e.entryKind === 'other_income' && isDateInRange(e.entryDate, bounds) && (filters.shopId === 'all' || e.shopId === filters.shopId)
  );

  return {
    cashBook,
    bankBook,
    cashBalanceAllTime: cashBal,
    bankBalanceAllTime: bankBal,
    dayBookRows,
    periodExpenses,
    periodOtherIncome,
    cashFlowSummary: {
      operatingCashInflows,
      operatingCashOutflows,
      netCashFlow,
      accountingNetProfit: pnl.netProfit,
      differenceFromAccrualProfit: fromPaise(toPaise(netCashFlow) - toPaise(pnl.netProfit)),
    },
    trialBalance: {
      rows: rawTrialRows,
      totalDebit: totalTrialDebit,
      totalCredit: totalTrialCredit,
      difference: fromPaise(toPaise(totalTrialDebit) - toPaise(totalTrialCredit)),
      isBalanced: toPaise(totalTrialDebit) === toPaise(totalTrialCredit),
      unreconciledReserveAmount: fromPaise(unallocatedDiffPaise),
    },
    balanceSheet: {
      assets,
      liabilities,
      equity,
      totalAssets,
      totalLiabilities,
      totalEquity: netEquity,
    },
  };
}

// -------------------- 8. Dashboard KPI & Chart Series Builder --------------------

export function computeDashboardAnalytics(
  dataset: AnalyticsDataset,
  shopId = 'all',
  referenceDateIso?: string
) {
  const today = (referenceDateIso || todayIsoDate()).slice(0, 10);
  const todayBounds = getDateRangePresetBounds('today', today);
  const yestBounds = getDateRangePresetBounds('yesterday', today);
  const monthBounds = getDateRangePresetBounds('this_month', today);
  const lastMonthBounds = getDateRangePresetBounds('last_month', today);
  const fyBounds = getDateRangePresetBounds('current_fy', today);

  const todaySales = computeSalesReports(dataset, {
    preset: 'custom', fromDate: todayBounds.fromDate, toDate: todayBounds.toDate, shopId, warehouse: 'all', customerId: 'all', supplierId: 'all', productId: 'all', category: 'all', paymentMethod: 'all', gstType: 'all',
  });
  const yestSales = computeSalesReports(dataset, {
    preset: 'custom', fromDate: yestBounds.fromDate, toDate: yestBounds.toDate, shopId, warehouse: 'all', customerId: 'all', supplierId: 'all', productId: 'all', category: 'all', paymentMethod: 'all', gstType: 'all',
  });
  const monthSales = computeSalesReports(dataset, {
    preset: 'custom', fromDate: monthBounds.fromDate, toDate: monthBounds.toDate, shopId, warehouse: 'all', customerId: 'all', supplierId: 'all', productId: 'all', category: 'all', paymentMethod: 'all', gstType: 'all',
  });
  const lastMonthSales = computeSalesReports(dataset, {
    preset: 'custom', fromDate: lastMonthBounds.fromDate, toDate: lastMonthBounds.toDate, shopId, warehouse: 'all', customerId: 'all', supplierId: 'all', productId: 'all', category: 'all', paymentMethod: 'all', gstType: 'all',
  });

  const todayPurchases = computePurchaseReports(dataset, {
    preset: 'custom', fromDate: todayBounds.fromDate, toDate: todayBounds.toDate, shopId, warehouse: 'all', customerId: 'all', supplierId: 'all', productId: 'all', category: 'all', paymentMethod: 'all', gstType: 'all',
  });
  const yestPurchases = computePurchaseReports(dataset, {
    preset: 'custom', fromDate: yestBounds.fromDate, toDate: yestBounds.toDate, shopId, warehouse: 'all', customerId: 'all', supplierId: 'all', productId: 'all', category: 'all', paymentMethod: 'all', gstType: 'all',
  });
  const monthPurchases = computePurchaseReports(dataset, {
    preset: 'custom', fromDate: monthBounds.fromDate, toDate: monthBounds.toDate, shopId, warehouse: 'all', customerId: 'all', supplierId: 'all', productId: 'all', category: 'all', paymentMethod: 'all', gstType: 'all',
  });
  const lastMonthPurchases = computePurchaseReports(dataset, {
    preset: 'custom', fromDate: lastMonthBounds.fromDate, toDate: lastMonthBounds.toDate, shopId, warehouse: 'all', customerId: 'all', supplierId: 'all', productId: 'all', category: 'all', paymentMethod: 'all', gstType: 'all',
  });

  const todayPnl = computeProfitAndLoss(dataset, todayBounds, shopId);
  const yestPnl = computeProfitAndLoss(dataset, yestBounds, shopId);
  const monthPnl = computeProfitAndLoss(dataset, monthBounds, shopId);
  const lastMonthPnl = computeProfitAndLoss(dataset, lastMonthBounds, shopId);

  const parties = computePartyReports(dataset, {
    preset: 'custom', fromDate: fyBounds.fromDate, toDate: fyBounds.toDate, shopId, warehouse: 'all', customerId: 'all', supplierId: 'all', productId: 'all', category: 'all', paymentMethod: 'all', gstType: 'all',
  }, today);

  const acc = computeAccountingReports(dataset, {
    preset: 'custom', fromDate: monthBounds.fromDate, toDate: monthBounds.toDate, shopId, warehouse: 'all', customerId: 'all', supplierId: 'all', productId: 'all', category: 'all', paymentMethod: 'all', gstType: 'all',
  });

  const scopedProducts = dataset.products.filter((p) => !p.isDeleted && (shopId === 'all' || p.shopId === shopId));
  const stockValue = fromPaise(scopedProducts.reduce((s, p) => s + Math.round(p.stockQty * toPaise(p.purchasePrice)), 0));
  const lowStockCount = scopedProducts.filter((p) => p.stockQty <= p.reorderLevel).length;
  const customersCount = dataset.customers.filter((c) => !c.isDeleted && (shopId === 'all' || c.shopId === shopId)).length;
  const suppliersCount = dataset.suppliers.filter((s) => !s.isDeleted && (shopId === 'all' || s.shopId === shopId)).length;
  const totalInvoices = dataset.invoices.filter((i) => !i.isDeleted && i.status === 'finalized' && (shopId === 'all' || i.shopId === shopId)).length;

  // Build 14-day daily series for trend charts
  const dailySeries = [];
  for (let i = 13; i >= 0; i -= 1) {
    const dt = addDays(today, -i);
    const b = { fromDate: dt, toDate: dt, label: dt };
    const pnl = computeProfitAndLoss(dataset, b, shopId);
    const pSum = dataset.purchases
      .filter((p) => !p.isDeleted && p.status === 'finalized' && (shopId === 'all' || p.shopId === shopId) && p.purchaseDate.slice(0, 10) === dt)
      .reduce((s, p) => s + toPaise(p.totals.grandTotal), 0);
    dailySeries.push({
      label: dt.slice(5),
      sales: pnl.netRevenue,
      purchases: fromPaise(pSum),
      expenses: pnl.operatingExpensesTotal,
      grossProfit: pnl.grossProfit,
      netProfit: pnl.netProfit,
    });
  }

  // Build 12-month series for monthly revenue / sales vs purchases / profit
  const ref = parseUtcDate(today);
  const monthlySeries = [];
  for (let i = 11; i >= 0; i -= 1) {
    const mStart = toIsoDate(new Date(Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth() - i, 1)));
    const mEnd = toIsoDate(new Date(Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth() - i + 1, 0)));
    const b = { fromDate: mStart, toDate: mEnd, label: mStart.slice(0, 7) };
    const pnl = computeProfitAndLoss(dataset, b, shopId);
    const pSum = dataset.purchases
      .filter((p) => !p.isDeleted && p.status === 'finalized' && (shopId === 'all' || p.shopId === shopId) && isDateInRange(p.purchaseDate, b))
      .reduce((s, p) => s + toPaise(p.totals.grandTotal), 0);
    monthlySeries.push({
      label: mStart.slice(0, 7),
      revenue: pnl.netRevenue,
      purchases: fromPaise(pSum),
      expenses: pnl.operatingExpensesTotal,
      grossProfit: pnl.grossProfit,
      netProfit: pnl.netProfit,
    });
  }

  const fySales = computeSalesReports(dataset, {
    preset: 'custom', fromDate: fyBounds.fromDate, toDate: fyBounds.toDate, shopId, warehouse: 'all', customerId: 'all', supplierId: 'all', productId: 'all', category: 'all', paymentMethod: 'all', gstType: 'all',
  });
  const fyPurchases = computePurchaseReports(dataset, {
    preset: 'custom', fromDate: fyBounds.fromDate, toDate: fyBounds.toDate, shopId, warehouse: 'all', customerId: 'all', supplierId: 'all', productId: 'all', category: 'all', paymentMethod: 'all', gstType: 'all',
  });

  // Shop-wise revenue & profit
  const shopPerformance = dataset.shops
    .filter((s) => !s.isDeleted)
    .map((s) => {
      const p = computeProfitAndLoss(dataset, fyBounds, s.id);
      return { name: s.name, revenue: p.netRevenue, grossProfit: p.grossProfit, netProfit: p.netProfit };
    })
    .sort((a, b) => b.revenue - a.revenue);

  // Inventory Valuation by Category
  const catValMap = new Map<string, number>();
  for (const p of scopedProducts) {
    const cat = p.category.trim() || 'Uncategorized';
    catValMap.set(cat, (catValMap.get(cat) ?? 0) + Math.round(p.stockQty * toPaise(p.purchasePrice)));
  }
  const inventoryValuationChart = Array.from(catValMap.entries())
    .map(([name, val]) => ({ name, value: fromPaise(val) }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 8);

  return {
    kpis: {
      todaySales: { value: todaySales.totals.grossTotal, delta: calcPctChange(todaySales.totals.grossTotal, yestSales.totals.grossTotal) },
      todayPurchases: { value: todayPurchases.totals.grandTotal, delta: calcPctChange(todayPurchases.totals.grandTotal, yestPurchases.totals.grandTotal) },
      todayGrossProfit: { value: todayPnl.grossProfit, delta: calcPctChange(todayPnl.grossProfit, yestPnl.grossProfit) },
      todayNetProfit: { value: todayPnl.netProfit, delta: calcPctChange(todayPnl.netProfit, yestPnl.netProfit) },
      monthlySales: { value: monthSales.totals.grossTotal, delta: calcPctChange(monthSales.totals.grossTotal, lastMonthSales.totals.grossTotal) },
      monthlyPurchases: { value: monthPurchases.totals.grandTotal, delta: calcPctChange(monthPurchases.totals.grandTotal, lastMonthPurchases.totals.grandTotal) },
      monthlyNetProfit: { value: monthPnl.netProfit, delta: calcPctChange(monthPnl.netProfit, lastMonthPnl.netProfit) },
      totalExpenses: { value: monthPnl.operatingExpensesTotal, delta: calcPctChange(monthPnl.operatingExpensesTotal, lastMonthPnl.operatingExpensesTotal) },
      totalStockValue: stockValue,
      outstandingReceivables: parties.totalReceivables,
      outstandingPayables: parties.totalPayables,
      totalCustomers: customersCount,
      totalSuppliers: suppliersCount,
      lowStockProducts: lowStockCount,
      totalInvoices,
      cashBalance: acc.cashBalanceAllTime,
      bankBalance: acc.bankBalanceAllTime,
    },
    charts: {
      dailySeries,
      monthlySeries,
      weeklySeries: fySales.weekly.slice(-12).map((w) => ({ label: w.label.replace('Wk of ', ''), revenue: w.grandTotal })),
      yearlySeries: fySales.financialYear.map((y) => ({ label: y.label, revenue: y.grandTotal })),
      topProducts: fySales.byProduct.slice(0, 8).map((p) => ({ name: p.productName, value: p.grossSales })),
      topCustomers: fySales.byCustomer.slice(0, 8).map((c) => ({ name: c.label, value: c.grandTotal })),
      topSuppliers: fyPurchases.bySupplier.slice(0, 8).map((s) => ({ name: s.label, value: s.grandTotal })),
      categorySales: fySales.byCategory.slice(0, 8).map((c) => ({ name: c.label, value: c.grandTotal })),
      paymentMethods: fySales.paymentMethodDist,
      shopPerformance,
      inventoryValuationChart,
    },
  };
}
