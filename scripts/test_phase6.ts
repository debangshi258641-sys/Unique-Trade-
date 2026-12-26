import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import {
  buildUnifiedCashBankTransactions,
  calcPctChange,
  computeAccountingReports,
  computeDashboardAnalytics,
  computeGstReports,
  computeInventoryReports,
  computePartyReports,
  computeProfitAndLoss,
  computePurchaseReports,
  computeSalesReports,
  getDateRangePresetBounds,
  getPreviousEquivalentPeriod,
  safeMarginPct,
  type AnalyticsDataset,
  type ReportFilterState,
} from '../src/lib/analyticsMath';
import {
  buildReportCsvString,
  buildReportPdfDoc,
  buildReportXlsxBytes,
} from '../src/lib/reportExport';
import { DEFAULT_INVOICE_TEMPLATE_SETTINGS } from '../src/lib/invoiceTemplates';
import type {
  AccountingEntry,
  Customer,
  CustomerLedgerEntry,
  Invoice,
  PaymentVoucher,
  Product,
  PurchaseInvoice,
  SalesReturn,
  Shop,
  StockMovement,
  StockTransfer,
  Supplier,
  SupplierLedgerEntry,
} from '../src/types/erp';

let passed = 0;
let failed = 0;

function test(name: string, fn: () => void) {
  try {
    fn();
    passed += 1;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  FAIL  ${name}`);
    console.error(err);
  }
}

const baseMeta = {
  createdAt: '2026-04-10T10:00:00.000Z',
  updatedAt: '2026-04-10T10:00:00.000Z',
  version: 1,
  syncStatus: 'local_only' as const,
  isDeleted: false,
};

function createFixtureDataset(): AnalyticsDataset {
  const shops: Shop[] = [
    { ...baseMeta, id: 'shop-1', name: 'Main Depot', code: 'MD', managerName: 'Asha', phone: '9800000001', email: '', gstin: '27AAAPL1234C1ZV', address: '', city: 'Pune', state: 'Maharashtra', pincode: '411001', openingDate: '2026-04-01', notes: '', isPrimary: true, isActive: true },
    { ...baseMeta, id: 'shop-2', name: 'Branch East', code: 'BE', managerName: 'Rohan', phone: '9800000002', email: '', gstin: '27AAAPL1234C1ZV', address: '', city: 'Mumbai', state: 'Maharashtra', pincode: '400001', openingDate: '2026-04-01', notes: '', isPrimary: false, isActive: true },
  ];

  const products: Product[] = [
    { ...baseMeta, id: 'prod-1', name: 'Basmati Rice 25kg', sku: 'RICE-25', hsnCode: '1006', barcode: '1001', category: 'Grains', brand: 'Royal', unit: 'pack', purchasePrice: 1000, sellingPrice: 1500, mrp: 1700, gstRate: 18, stockQty: 40, reorderLevel: 10, minStockLevel: 5, warehouseLocation: 'WH-A', shopId: 'shop-1', notes: '' },
    { ...baseMeta, id: 'prod-2', name: 'Edible Oil 15L', sku: 'OIL-15', hsnCode: '1512', barcode: '1002', category: 'Oils', brand: 'Gold', unit: 'box', purchasePrice: 800, sellingPrice: 1200, mrp: 1400, gstRate: 12, stockQty: 5, reorderLevel: 10, minStockLevel: 6, warehouseLocation: 'WH-B', shopId: 'shop-2', notes: '' },
    { ...baseMeta, id: 'prod-3', name: 'Dead SKU', sku: 'OLD-1', hsnCode: '9999', barcode: '1003', category: 'Misc', brand: '', unit: 'pcs', purchasePrice: 200, sellingPrice: 300, mrp: 350, gstRate: 18, stockQty: 10, reorderLevel: 2, minStockLevel: 1, warehouseLocation: 'WH-A', shopId: 'shop-1', notes: '' },
  ];

  const customers: Customer[] = [
    { ...baseMeta, id: 'cust-1', name: 'Metro Mart', contactPerson: 'Kiran', phone: '9820011223', email: '', gstin: '27BBBBB1111B1Z2', customerType: 'Wholesaler', creditLimit: 50000, openingBalance: 0, openingBalanceType: 'receivable', paymentTermsDays: 30, address: '', city: 'Pune', state: 'Maharashtra', pincode: '', shopId: 'shop-1', notes: '' },
    { ...baseMeta, id: 'cust-2', name: 'Walk-in Retail', contactPerson: '', phone: '9820099887', email: '', gstin: '', customerType: 'Retailer', creditLimit: 10000, openingBalance: 0, openingBalanceType: 'receivable', paymentTermsDays: 15, address: '', city: 'Mumbai', state: 'Maharashtra', pincode: '', shopId: 'shop-2', notes: '' },
  ];

  const suppliers: Supplier[] = [
    { ...baseMeta, id: 'supp-1', name: 'Agri Mills Ltd', contactPerson: 'Vikram', phone: '9700011223', email: '', gstin: '27CCCCC2222C1Z3', category: 'Grains', paymentTermsDays: 30, openingBalance: 0, openingBalanceType: 'payable', address: '', city: 'Nashik', state: 'Maharashtra', pincode: '', shopId: 'shop-1', notes: '' },
  ];

  const invoices: Invoice[] = [
    // Finalized B2B GST invoice — shop-1
    {
      ...baseMeta,
      id: 'inv-1',
      invoiceNumber: 'TN/2026-27/0001',
      idempotencyKey: 'k1',
      mode: 'gst',
      taxPricingMode: 'exclusive',
      status: 'finalized',
      invoiceDate: '2026-05-01',
      dueDate: '2026-05-31',
      financialYear: '2026-27',
      shopId: 'shop-1',
      shopName: 'Main Depot',
      businessState: 'Maharashtra',
      customerId: 'cust-1',
      customerName: 'Metro Mart',
      customerPhone: '9820011223',
      customerGstin: '27BBBBB1111B1Z2',
      billingAddress: '',
      shippingAddress: '',
      placeOfSupply: 'Maharashtra',
      items: [
        {
          lineId: 'l1', productId: 'prod-1', productName: 'Basmati Rice 25kg', sku: 'RICE-25', hsnCode: '1006',
          quantity: 10, selectedUnit: 'pack', baseUnit: 'pack', conversionFactor: 1, baseQtyDeducted: 10,
          unitPrice: 1500, discountType: 'fixed', discountValue: 1000, gstRate: 18,
          grossAmount: 15000, discountAmount: 1000, taxableAmount: 14000,
          cgstRate: 9, sgstRate: 9, igstRate: 0, cgstAmount: 1260, sgstAmount: 1260, igstAmount: 0,
          totalTaxAmount: 2520, lineTotal: 16520,
        },
      ],
      hsnSummary: [{ hsnCode: '1006', gstRate: 18, taxableAmount: 14000, cgstAmount: 1260, sgstAmount: 1260, igstAmount: 0, totalTaxAmount: 2520 }],
      invoiceDiscountType: 'fixed',
      invoiceDiscountValue: 0,
      freightCharge: 0,
      packingCharge: 0,
      freightTaxRate: 0,
      applyRoundOff: false,
      totals: {
        isInterState: false, grossSubtotal: 15000, lineDiscountTotal: 1000, invoiceDiscountAmount: 0, totalDiscount: 1000,
        taxableSubtotal: 14000, freightCharge: 0, packingCharge: 0, freightTaxAmount: 0,
        cgstTotal: 1260, sgstTotal: 1260, igstTotal: 0, totalTax: 2520, preRoundGrandTotal: 16520, roundOff: 0,
        grandTotal: 16520, amountPaid: 10000, balanceDue: 6520, changeReturn: 0, paymentStatus: 'partial',
      },
      payments: [{ id: 'p1', method: 'upi', amount: 10000, reference: 'TN-RCP/2026-27/0001', paidAt: '2026-05-05' }],
      amountPaid: 10000,
      balanceDue: 6520,
      returnedAmount: 0,
      paymentStatus: 'partial',
      notes: '',
      createdBy: 'Admin',
    },
    // Draft invoice — MUST be excluded from reports!
    {
      ...baseMeta,
      id: 'inv-draft',
      invoiceNumber: 'TN/2026-27/DRAFT',
      idempotencyKey: 'kd',
      mode: 'gst',
      taxPricingMode: 'exclusive',
      status: 'draft',
      invoiceDate: '2026-05-02',
      financialYear: '2026-27',
      shopId: 'shop-1',
      shopName: 'Main Depot',
      businessState: 'Maharashtra',
      customerId: 'cust-1',
      customerName: 'Metro Mart',
      customerPhone: '',
      customerGstin: '',
      billingAddress: '',
      shippingAddress: '',
      placeOfSupply: 'Maharashtra',
      items: [],
      hsnSummary: [],
      invoiceDiscountType: 'fixed',
      invoiceDiscountValue: 0,
      freightCharge: 0,
      packingCharge: 0,
      freightTaxRate: 0,
      applyRoundOff: false,
      totals: {
        isInterState: false, grossSubtotal: 99999, lineDiscountTotal: 0, invoiceDiscountAmount: 0, totalDiscount: 0,
        taxableSubtotal: 99999, freightCharge: 0, packingCharge: 0, freightTaxAmount: 0,
        cgstTotal: 0, sgstTotal: 0, igstTotal: 0, totalTax: 0, preRoundGrandTotal: 99999, roundOff: 0,
        grandTotal: 99999, amountPaid: 0, balanceDue: 99999, changeReturn: 0, paymentStatus: 'unpaid',
      },
      payments: [],
      amountPaid: 0,
      balanceDue: 99999,
      returnedAmount: 0,
      paymentStatus: 'unpaid',
      notes: '',
      createdBy: 'Admin',
    },
    // Finalized B2C Non-GST invoice — shop-2
    {
      ...baseMeta,
      id: 'inv-2',
      invoiceNumber: 'TN-NG/2026-27/0001',
      idempotencyKey: 'k2',
      mode: 'non_gst',
      taxPricingMode: 'exclusive',
      status: 'finalized',
      invoiceDate: '2026-06-10',
      dueDate: '2026-06-25',
      financialYear: '2026-27',
      shopId: 'shop-2',
      shopName: 'Branch East',
      businessState: 'Maharashtra',
      customerId: 'cust-2',
      customerName: 'Walk-in Retail',
      customerPhone: '9820099887',
      customerGstin: '',
      billingAddress: '',
      shippingAddress: '',
      placeOfSupply: 'Maharashtra',
      items: [
        {
          lineId: 'l2', productId: 'prod-2', productName: 'Edible Oil 15L', sku: 'OIL-15', hsnCode: '1512',
          quantity: 2, selectedUnit: 'box', baseUnit: 'box', conversionFactor: 1, baseQtyDeducted: 2,
          unitPrice: 1200, discountType: 'fixed', discountValue: 0, gstRate: 0,
          grossAmount: 2400, discountAmount: 0, taxableAmount: 2400,
          cgstRate: 0, sgstRate: 0, igstRate: 0, cgstAmount: 0, sgstAmount: 0, igstAmount: 0,
          totalTaxAmount: 0, lineTotal: 2400,
        },
      ],
      hsnSummary: [],
      invoiceDiscountType: 'fixed',
      invoiceDiscountValue: 0,
      freightCharge: 0,
      packingCharge: 0,
      freightTaxRate: 0,
      applyRoundOff: false,
      totals: {
        isInterState: false, grossSubtotal: 2400, lineDiscountTotal: 0, invoiceDiscountAmount: 0, totalDiscount: 0,
        taxableSubtotal: 2400, freightCharge: 0, packingCharge: 0, freightTaxAmount: 0,
        cgstTotal: 0, sgstTotal: 0, igstTotal: 0, totalTax: 0, preRoundGrandTotal: 2400, roundOff: 0,
        grandTotal: 2400, amountPaid: 2400, balanceDue: 0, changeReturn: 0, paymentStatus: 'paid',
      },
      payments: [{ id: 'p2', method: 'cash', amount: 2400, reference: 'CASH', paidAt: '2026-06-10' }],
      amountPaid: 2400,
      balanceDue: 0,
      returnedAmount: 0,
      paymentStatus: 'paid',
      notes: '',
      createdBy: 'Manager',
    },
  ];

  // Linked receipt voucher mirroring inv-1 payment p1 — MUST NOT be double counted in cash/bank book!
  const paymentVouchers: PaymentVoucher[] = [
    {
      ...baseMeta,
      id: 'vch-1',
      voucherNumber: 'TN-RCP/2026-27/0001',
      idempotencyKey: 'vk1',
      partyType: 'customer',
      partyId: 'cust-1',
      partyName: 'Metro Mart',
      shopId: 'shop-1',
      shopName: 'Main Depot',
      kind: 'receipt',
      amount: 10000,
      paymentMethod: 'upi',
      reference: 'TN-RCP/2026-27/0001',
      voucherDate: '2026-05-05',
      linkedDocumentId: 'inv-1',
      linkedReference: 'TN/2026-27/0001',
      notes: '',
      createdBy: 'Admin',
    },
  ];

  const salesReturns: SalesReturn[] = [
    {
      ...baseMeta,
      id: 'sr-1',
      returnNumber: 'TN-CN/2026-27/0001',
      originalInvoiceId: 'inv-1',
      originalInvoiceNumber: 'TN/2026-27/0001',
      shopId: 'shop-1',
      customerId: 'cust-1',
      customerName: 'Metro Mart',
      returnDate: '2026-05-10',
      reason: 'Damaged pack',
      items: [
        { lineId: 'l1', productId: 'prod-1', productName: 'Basmati Rice 25kg', sku: 'RICE-25', selectedUnit: 'pack', baseUnit: 'pack', conversionFactor: 1, returnedQty: 1, baseQtyRestocked: 1, refundAmount: 1652, taxReversed: 252 },
      ],
      totalRefundAmount: 1652,
      totalTaxReversed: 252,
      createdBy: 'Admin',
    },
  ];

  const purchases: PurchaseInvoice[] = [
    {
      ...baseMeta,
      id: 'pur-1',
      purchaseRef: 'TN-PUR/2026-27/0001',
      idempotencyKey: 'pk1',
      supplierInvoiceNumber: 'AM-101',
      supplierId: 'supp-1',
      supplierName: 'Agri Mills Ltd',
      supplierPhone: '',
      supplierGstin: '27CCCCC2222C1Z3',
      supplierState: 'Maharashtra',
      shopId: 'shop-1',
      shopName: 'Main Depot',
      businessState: 'Maharashtra',
      mode: 'gst',
      taxPricingMode: 'exclusive',
      status: 'finalized',
      purchaseDate: '2026-04-20',
      dueDate: '2026-05-20',
      financialYear: '2026-27',
      items: [
        {
          lineId: 'pl1', productId: 'prod-1', productName: 'Basmati Rice 25kg', sku: 'RICE-25', hsnCode: '1006',
          quantity: 20, selectedUnit: 'pack', baseUnit: 'pack', conversionFactor: 1, baseQtyDeducted: 20,
          unitPrice: 1000, discountType: 'fixed', discountValue: 0, gstRate: 18,
          grossAmount: 20000, discountAmount: 0, taxableAmount: 20000,
          cgstRate: 9, sgstRate: 9, igstRate: 0, cgstAmount: 1800, sgstAmount: 1800, igstAmount: 0,
          totalTaxAmount: 3600, lineTotal: 23600, landedUnitCostBase: 1000,
        },
      ],
      hsnSummary: [{ hsnCode: '1006', gstRate: 18, taxableAmount: 20000, cgstAmount: 1800, sgstAmount: 1800, igstAmount: 0, totalTaxAmount: 3600 }],
      invoiceDiscountType: 'fixed',
      invoiceDiscountValue: 0,
      freightCharge: 0,
      packingCharge: 0,
      freightTaxRate: 0,
      applyRoundOff: false,
      totals: {
        isInterState: false, grossSubtotal: 20000, lineDiscountTotal: 0, invoiceDiscountAmount: 0, totalDiscount: 0,
        taxableSubtotal: 20000, freightCharge: 0, packingCharge: 0, freightTaxAmount: 0,
        cgstTotal: 1800, sgstTotal: 1800, igstTotal: 0, totalTax: 3600, preRoundGrandTotal: 23600, roundOff: 0,
        grandTotal: 23600, amountPaid: 5000, balanceDue: 18600, changeReturn: 0, paymentStatus: 'partial',
      },
      payments: [{ id: 'pp1', method: 'bank_transfer', amount: 5000, reference: 'NEFT1', paidAt: '2026-04-21' }],
      amountPaid: 5000,
      balanceDue: 18600,
      returnedAmount: 0,
      paymentStatus: 'partial',
      notes: '',
      createdBy: 'Admin',
    },
  ];

  const stockMovements: StockMovement[] = [
    { ...baseMeta, id: 'm1', productId: 'prod-1', productName: 'Basmati Rice 25kg', sku: 'RICE-25', shopId: 'shop-1', shopName: 'Main Depot', movementType: 'sale_out', movementDate: '2026-05-01', baseUnit: 'pack', qtyChange: -10, balanceAfter: 39, unitCost: 1000, totalValue: 10000, referenceId: 'inv-1', referenceNumber: 'TN/2026-27/0001', reason: 'Sale', actorName: 'Admin' },
    { ...baseMeta, id: 'm2', productId: 'prod-1', productName: 'Basmati Rice 25kg', sku: 'RICE-25', shopId: 'shop-1', shopName: 'Main Depot', movementType: 'sales_return_in', movementDate: '2026-05-10', baseUnit: 'pack', qtyChange: 1, balanceAfter: 40, unitCost: 1000, totalValue: 1000, referenceId: 'sr-1', referenceNumber: 'TN-CN/2026-27/0001', reason: 'Return', actorName: 'Admin' },
    { ...baseMeta, id: 'm3', productId: 'prod-2', productName: 'Edible Oil 15L', sku: 'OIL-15', shopId: 'shop-2', shopName: 'Branch East', movementType: 'sale_out', movementDate: '2026-06-10', baseUnit: 'box', qtyChange: -2, balanceAfter: 5, unitCost: 800, totalValue: 1600, referenceId: 'inv-2', referenceNumber: 'TN-NG/2026-27/0001', reason: 'Sale', actorName: 'Manager' },
  ];

  const stockTransfers: StockTransfer[] = [
    { ...baseMeta, id: 'tr-1', transferNumber: 'TN-TR/2026-27/0001', fromShopId: 'shop-1', fromShopName: 'Main Depot', toShopId: 'shop-2', toShopName: 'Branch East', productId: 'prod-1', destinationProductId: 'prod-1', productName: 'Basmati Rice 25kg', sku: 'RICE-25', baseUnit: 'pack', quantity: 5, unitCost: 1000, totalValue: 5000, transferDate: '2026-05-15', notes: '', createdBy: 'Admin' },
  ];

  const customerLedger: CustomerLedgerEntry[] = [
    { ...baseMeta, id: 'cl-1', customerId: 'cust-1', customerName: 'Metro Mart', shopId: 'shop-1', invoiceId: 'inv-1', referenceNumber: 'TN/2026-27/0001', entryType: 'sale_invoice', entryDate: '2026-05-01', debit: 16520, credit: 0, description: 'Sale' },
    { ...baseMeta, id: 'cl-2', customerId: 'cust-1', customerName: 'Metro Mart', shopId: 'shop-1', voucherId: 'vch-1', referenceNumber: 'TN-RCP/2026-27/0001', entryType: 'payment_received', entryDate: '2026-05-05', debit: 0, credit: 10000, description: 'Receipt' },
  ];

  const supplierLedger: SupplierLedgerEntry[] = [
    { ...baseMeta, id: 'sl-1', supplierId: 'supp-1', supplierName: 'Agri Mills Ltd', shopId: 'shop-1', purchaseId: 'pur-1', referenceNumber: 'TN-PUR/2026-27/0001', entryType: 'purchase_bill', entryDate: '2026-04-20', debit: 0, credit: 23600, description: 'Bill' },
    { ...baseMeta, id: 'sl-2', supplierId: 'supp-1', supplierName: 'Agri Mills Ltd', shopId: 'shop-1', purchaseId: 'pur-1', referenceNumber: 'NEFT1', entryType: 'payment_paid', entryDate: '2026-04-21', debit: 5000, credit: 0, description: 'Payment' },
  ];

  const accountingEntries: AccountingEntry[] = [
    { ...baseMeta, id: 'ae-1', entryNumber: 'TN-EXP/2026-27/0001', entryKind: 'expense', category: 'Rent', shopId: 'shop-1', shopName: 'Main Depot', amount: 2000, paymentMethod: 'bank_transfer', entryDate: '2026-05-01', reference: 'RENT-MAY', partyOrVendor: 'Landlord', notes: 'Depot rent', createdBy: 'Admin' },
    { ...baseMeta, id: 'ae-2', entryNumber: 'TN-INC/2026-27/0001', entryKind: 'other_income', category: 'Commission', shopId: 'shop-1', shopName: 'Main Depot', amount: 500, paymentMethod: 'cash', entryDate: '2026-05-12', reference: 'COMM-1', partyOrVendor: 'Partner', notes: 'Referral', createdBy: 'Admin' },
  ];

  return {
    shops,
    products,
    customers,
    suppliers,
    invoices,
    salesReturns,
    customerLedger,
    purchases,
    purchaseReturns: [],
    supplierLedger,
    stockMovements,
    stockBatches: [],
    stockTransfers,
    paymentVouchers,
    accountingEntries,
    openingConfig: { openingCashBalance: 10000, openingBankBalance: 50000, openingCapitalEquity: 60000 },
  };
}

const fyFilter: ReportFilterState = {
  preset: 'current_fy',
  fromDate: '2026-04-01',
  toDate: '2027-03-31',
  shopId: 'all',
  warehouse: 'all',
  customerId: 'all',
  supplierId: 'all',
  productId: 'all',
  category: 'all',
  paymentMethod: 'all',
  gstType: 'all',
};

console.log('\nPhase 6 — Advanced Reports, Profit & Loss, Accounting & Export Suite');

test('Date range presets honor Indian April–March financial year boundaries', () => {
  const fy = getDateRangePresetBounds('current_fy', '2026-12-26');
  assert.equal(fy.fromDate, '2026-04-01');
  assert.equal(fy.toDate, '2027-03-31');
  const prevFy = getDateRangePresetBounds('previous_fy', '2026-12-26');
  assert.equal(prevFy.fromDate, '2025-04-01');
  assert.equal(prevFy.toDate, '2026-03-31');
  const janFy = getDateRangePresetBounds('current_fy', '2027-01-15');
  assert.equal(janFy.fromDate, '2026-04-01');
  assert.equal(janFy.toDate, '2027-03-31');
  const prevEq = getPreviousEquivalentPeriod({ fromDate: '2026-05-01', toDate: '2026-05-31', label: 'May' });
  assert.equal(prevEq.toDate, '2026-04-30');
});

test('Zero-safe percentage change and profit margin helpers prevent NaN/Infinity', () => {
  assert.equal(calcPctChange(0, 0).label, '0.0%');
  assert.equal(calcPctChange(500, 0).pct, null);
  assert.equal(calcPctChange(500, 0).label, 'New');
  assert.equal(calcPctChange(120, 100).pct, 20);
  assert.equal(calcPctChange(75, 100).label, '-25.0%');
  assert.equal(safeMarginPct(500, 0), 0);
  assert.equal(safeMarginPct(250, 1000), 25);
});

test('Sales report excludes draft invoices and splits GST vs Non-GST accurately', () => {
  const ds = createFixtureDataset();
  const s = computeSalesReports(ds, fyFilter);
  assert.equal(s.totals.invoiceCount, 2);
  assert.equal(s.totals.grossTotal, 18920); // 16520 + 2400 (excludes 99999 draft)
  assert.equal(s.totals.gstSalesTotal, 16520);
  assert.equal(s.totals.nonGstSalesTotal, 2400);
  assert.equal(s.totals.taxTotal, 2520);
  assert.equal(s.totals.discountTotal, 1000);
  assert.equal(s.byShop.length, 2);
  assert.equal(s.byStaff.length, 2);
});

test('Purchase report aggregates finalized purchases accurately', () => {
  const ds = createFixtureDataset();
  const p = computePurchaseReports(ds, fyFilter);
  assert.equal(p.totals.billCount, 1);
  assert.equal(p.totals.taxableTotal, 20000);
  assert.equal(p.totals.taxTotal, 3600);
  assert.equal(p.totals.grandTotal, 23600);
  assert.equal(p.totals.balanceDueTotal, 18600);
});

test('Profit & Loss excludes GST, applies return cost reversal, and computes exact margins', () => {
  const ds = createFixtureDataset();
  const pnl = computeProfitAndLoss(ds, { fromDate: '2026-04-01', toDate: '2027-03-31', label: 'FY' }, 'all');
  // Gross ex-tax = (15000 + 2400) = 17400; Discounts = 1000; Returns ex-tax = (1652 - 252) = 1400
  assert.equal(pnl.grossSales, 17400);
  assert.equal(pnl.salesDiscounts, 1000);
  assert.equal(pnl.salesReturns, 1400);
  assert.equal(pnl.netRevenue, 15000);
  // COGS = (10*1000 + 2*800) - (1*1000) = 10600
  assert.equal(pnl.inventoryCostOfSoldGoods, 11600);
  assert.equal(pnl.returnCostReversals, 1000);
  assert.equal(pnl.costOfGoodsSold, 10600);
  // Gross Profit = 15000 - 10600 = 4400
  assert.equal(pnl.grossProfit, 4400);
  // Net Profit = 4400 + 500 (other income) - 2000 (rent) = 2900
  assert.equal(pnl.otherIncomeTotal, 500);
  assert.equal(pnl.operatingExpensesTotal, 2000);
  assert.equal(pnl.netProfit, 2900);
  assert.equal(pnl.grossProfitMarginPct, 29.33);
  assert.equal(pnl.netProfitMarginPct, 19.33);
  assert.equal(pnl.outputGstExcluded, 2520);
  assert.equal(pnl.inputGstExcluded, 3600);
});

test('GST supporting reports compute Output, Input, Credit Note reversal, and B2B/B2C split', () => {
  const ds = createFixtureDataset();
  const gst = computeGstReports(ds, fyFilter);
  assert.equal(gst.output.cgst, 1260);
  assert.equal(gst.output.sgst, 1260);
  assert.equal(gst.output.creditNoteTaxReversed, 252);
  assert.equal(gst.output.netOutputTax, 2268);
  assert.equal(gst.input.netInputTax, 3600);
  assert.equal(gst.netGstPayable, 0);
  assert.equal(gst.excessItcCredit, 1332);
  assert.equal(gst.b2bInvoices.length, 1);
  assert.equal(gst.b2cInvoices.length, 0); // inv-2 is non-gst
});

test('Inventory reports compute WAC valuation, dead stock, low stock, and turnover without double-counting transfers', () => {
  const ds = createFixtureDataset();
  const inv = computeInventoryReports(ds, fyFilter);
  // WAC value: 40*1000 + 5*800 + 10*200 = 46000
  assert.equal(inv.totals.totalCostValue, 46000);
  assert.equal(inv.lowStock.length, 1);
  assert.equal(inv.deadStock.length, 1);
  assert.equal(inv.deadStock[0].sku, 'OLD-1');
  assert.equal(inv.transfers.length, 1);
});

test('Party aging reports place overdue invoices in exact Indian aging buckets', () => {
  const ds = createFixtureDataset();
  // Reference date 2026-07-15 -> inv-1 due 2026-05-31 (45 days overdue => 31-60 bucket)
  const pr = computePartyReports(ds, fyFilter, '2026-07-15');
  assert.equal(pr.totalReceivables, 6520);
  assert.equal(pr.totalPayables, 18600);
  assert.equal(pr.customerAgingTotals.days_31_60, 6520);
  assert.equal(pr.overdueInvoices.length, 1);
  assert.equal(pr.overdueInvoices[0].daysOverdue, 45);
});

test('Cash & Bank book deduplicates linked receipt vouchers and Trial Balance reconciles', () => {
  const ds = createFixtureDataset();
  const unified = buildUnifiedCashBankTransactions(ds, 'all');
  // Expect 5 tx: inv-1 payment (10000 upi), inv-2 payment (2400 cash), pur-1 payment (5000 bank), rent (2000 bank), comm (500 cash).
  // Linked vch-1 MUST be skipped!
  assert.equal(unified.length, 5);
  const acc = computeAccountingReports(ds, fyFilter);
  // Cash = 10000 opening + 2400 + 500 = 12900
  assert.equal(acc.cashBalanceAllTime, 12900);
  // Bank = 50000 opening + 10000 - 5000 - 2000 = 53000
  assert.equal(acc.bankBalanceAllTime, 53000);
  assert.equal(acc.trialBalance.isBalanced, true);
  assert.equal(acc.trialBalance.difference, 0);
  assert.equal(
    acc.balanceSheet.totalAssets,
    Number((acc.balanceSheet.totalLiabilities + acc.balanceSheet.totalEquity).toFixed(2))
  );
});

test('Multi-shop dashboard analytics isolates branch metrics cleanly', () => {
  const ds = createFixtureDataset();
  const all = computeDashboardAnalytics(ds, 'all', '2026-05-01');
  const s1 = computeDashboardAnalytics(ds, 'shop-1', '2026-05-01');
  const s2 = computeDashboardAnalytics(ds, 'shop-2', '2026-05-01');
  assert.equal(s1.kpis.todaySales.value, 16520);
  assert.equal(s2.kpis.todaySales.value, 0);
  assert.equal(all.kpis.totalStockValue, s1.kpis.totalStockValue + s2.kpis.totalStockValue);
});

test('Real XLSX, CSV, and PDF report exports produce valid binaries', () => {
  const meta = {
    reportTitle: 'Unit Test Sales Report',
    businessName: 'TradeNova Test',
    dateRangeLabel: 'FY 2026-27',
    shopLabel: 'All Shops',
  };
  const sheet = {
    sheetName: 'Sales',
    headers: ['Period', 'Amount'],
    rows: [['2026-05', 16520], ['2026-06', 2400]],
    totalsRow: ['Total', 18920],
  };

  // Real XLSX (ZIP magic bytes PK\x03\x04 and readable back via XLSX.read)
  const xlsxBytes = buildReportXlsxBytes(meta, [sheet]);
  assert.ok(xlsxBytes.length > 500);
  assert.equal(xlsxBytes[0], 0x50); // P
  assert.equal(xlsxBytes[1], 0x4b); // K
  const wb = XLSX.read(xlsxBytes, { type: 'array' });
  assert.ok(wb.SheetNames.includes('Sales'));

  // CSV
  const csv = buildReportCsvString(meta, sheet);
  assert.ok(csv.includes('Unit Test Sales Report'));
  assert.ok(csv.includes('18920'));

  // PDF
  const doc = buildReportPdfDoc({
    meta,
    sheet,
    businessProfile: null,
    invoiceSettings: DEFAULT_INVOICE_TEMPLATE_SETTINGS,
    currencyColumns: [1],
  });
  const pdfArrayBuffer = doc.output('arraybuffer');
  const pdfBytes = new Uint8Array(pdfArrayBuffer);
  assert.ok(pdfBytes.length > 1000);
  // PDF magic header %PDF
  assert.equal(String.fromCharCode(pdfBytes[0], pdfBytes[1], pdfBytes[2], pdfBytes[3]), '%PDF');
});

console.log(`\nResults: ${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);
