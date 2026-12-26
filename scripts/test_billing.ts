/**
 * Automated Phase 2 Billing Engine Verification Suite
 * Run via: npx tsx scripts/test_billing.ts
 */
import assert from 'node:assert/strict';
import {
  amountInWordsINR,
  calculateInvoice,
  computeFinancialYear,
  computeInvoiceBalanceSummary,
  formatInvoiceNumber,
  fromPaise,
  resolveUnitConversionFactor,
  toPaise,
} from '../src/lib/billingMath';

let passed = 0;

function test(name: string, fn: () => void) {
  try {
    fn();
    passed += 1;
    console.log(`PASS  ${name}`);
  } catch (err) {
    console.error(`FAIL  ${name}`);
    console.error(err);
    process.exitCode = 1;
  }
}

test('Decimal-safe paise arithmetic prevents floating point drift', () => {
  assert.equal(fromPaise(toPaise(0.1) + toPaise(0.2)), 0.3);
  assert.equal(fromPaise(toPaise(19.99) + toPaise(0.01)), 20);
  assert.equal(toPaise(1234.565), 123457);
});

test('Indian Financial Year calculation (April–March)', () => {
  assert.equal(computeFinancialYear('2026-03-31', 4), '2025-26');
  assert.equal(computeFinancialYear('2026-04-01', 4), '2026-27');
  assert.equal(computeFinancialYear('2026-12-25', 4), '2026-27');
  assert.equal(computeFinancialYear('2027-01-15', 4), '2026-27');
});

test('Invoice numbering sequence format (GST vs Non-GST)', () => {
  assert.equal(formatInvoiceNumber('TN', '2026-27', 'gst', 1), 'TN/2026-27/0001');
  assert.equal(formatInvoiceNumber('TN', '2026-27', 'gst', 42), 'TN/2026-27/0042');
  assert.equal(formatInvoiceNumber('TN', '2026-27', 'non_gst', 3), 'TN-NG/2026-27/0003');
});

test('Packaging unit conversions (carton, box, packet, dozen, gm/kg)', () => {
  assert.equal(resolveUnitConversionFactor('carton', 'pcs'), 24);
  assert.equal(resolveUnitConversionFactor('box', 'pcs'), 12);
  assert.equal(resolveUnitConversionFactor('pack', 'pcs'), 10);
  assert.equal(resolveUnitConversionFactor('carton', 'box'), 4);
  assert.equal(resolveUnitConversionFactor('gm', 'kg'), 0.001);
  assert.equal(resolveUnitConversionFactor('pcs', 'pcs'), 1);
});

test('Intra-state GST exclusive calculation splits CGST & SGST exactly', () => {
  const res = calculateInvoice({
    lines: [
      {
        lineId: '1',
        productId: 'p1',
        productName: 'Refined Oil 1L',
        sku: 'OIL-1L',
        hsnCode: '1512',
        baseUnit: 'pcs',
        selectedUnit: 'box',
        conversionFactor: 12,
        quantity: 2, // 24 base pcs deducted
        unitPrice: 1500.55,
        discountType: 'percent',
        discountValue: 10,
        gstRate: 5,
      },
    ],
    mode: 'gst',
    taxPricingMode: 'exclusive',
    businessState: 'Maharashtra',
    placeOfSupply: 'Maharashtra',
    invoiceDiscountType: 'fixed',
    invoiceDiscountValue: 0,
    freightCharge: 0,
    packingCharge: 0,
    freightTaxRate: 0,
    applyRoundOff: true,
    payments: [],
  });

  // Gross = 2 * 1500.55 = 3001.10; Disc 10% = 300.11; Taxable = 2700.99
  assert.equal(res.calculatedLines[0].baseQtyDeducted, 24);
  assert.equal(res.totals.grossSubtotal, 3001.1);
  assert.equal(res.totals.lineDiscountTotal, 300.11);
  assert.equal(res.totals.taxableSubtotal, 2700.99);
  assert.equal(res.totals.isInterState, false);
  // 5% of 2700.99 = 135.05 -> CGST 67.52 + SGST 67.53 (exact sum!)
  assert.equal(res.totals.totalTax, 135.05);
  assert.equal(
    fromPaise(toPaise(res.totals.cgstTotal) + toPaise(res.totals.sgstTotal)),
    res.totals.totalTax
  );
  assert.equal(res.totals.igstTotal, 0);
  // Pre-round = 2700.99 + 135.05 = 2836.04 -> Round off -0.04 -> Grand total 2836.00
  assert.equal(res.totals.preRoundGrandTotal, 2836.04);
  assert.equal(res.totals.roundOff, -0.04);
  assert.equal(res.totals.grandTotal, 2836);
  assert.equal(res.totals.paymentStatus, 'unpaid');
});

test('Inter-state GST inclusive calculation computes IGST & extracts taxable value', () => {
  const res = calculateInvoice({
    lines: [
      {
        lineId: '1',
        productId: 'p2',
        productName: 'LED Bulb Pack',
        sku: 'LED-18',
        hsnCode: '8539',
        baseUnit: 'pcs',
        selectedUnit: 'pcs',
        conversionFactor: 1,
        quantity: 10,
        unitPrice: 118, // GST-inclusive at 18% -> taxable 100 each
        discountType: 'fixed',
        discountValue: 0,
        gstRate: 18,
      },
    ],
    mode: 'gst',
    taxPricingMode: 'inclusive',
    businessState: 'Maharashtra',
    placeOfSupply: 'Gujarat',
    invoiceDiscountType: 'fixed',
    invoiceDiscountValue: 0,
    freightCharge: 100,
    packingCharge: 0,
    freightTaxRate: 18,
    applyRoundOff: false,
    payments: [{ method: 'upi', amount: 500 }],
  });

  assert.equal(res.totals.isInterState, true);
  assert.equal(res.totals.taxableSubtotal, 1000);
  assert.equal(res.totals.cgstTotal, 0);
  assert.equal(res.totals.sgstTotal, 0);
  // 180 line IGST + 18 freight IGST = 198
  assert.equal(res.totals.igstTotal, 198);
  assert.equal(res.totals.grandTotal, 1298);
  assert.equal(res.totals.amountPaid, 500);
  assert.equal(res.totals.balanceDue, 798);
  assert.equal(res.totals.paymentStatus, 'partial');
});

test('Fixed discount + Invoice-level % discount + partial multi-mode payments', () => {
  const res = calculateInvoice({
    lines: [
      {
        lineId: '1',
        productId: 'p3',
        productName: 'Tea Carton',
        sku: 'TEA-01',
        hsnCode: '0902',
        baseUnit: 'pcs',
        selectedUnit: 'carton',
        conversionFactor: 24,
        quantity: 1,
        unitPrice: 2200,
        discountType: 'fixed',
        discountValue: 200, // taxable before inv disc = 2000
        gstRate: 12,
      },
    ],
    mode: 'gst',
    taxPricingMode: 'exclusive',
    businessState: 'Karnataka',
    placeOfSupply: 'Karnataka',
    invoiceDiscountType: 'percent',
    invoiceDiscountValue: 10, // -200 -> adjusted taxable 1800
    freightCharge: 0,
    packingCharge: 50,
    freightTaxRate: 0,
    applyRoundOff: true,
    payments: [
      { method: 'cash', amount: 1000 },
      { method: 'bank_transfer', amount: 1066 },
    ],
  });

  assert.equal(res.totals.taxableSubtotal, 1800);
  // 12% of 1800 = 216 (CGST 108 + SGST 108)
  assert.equal(res.totals.cgstTotal, 108);
  assert.equal(res.totals.sgstTotal, 108);
  // 1800 + 216 + 50 packing = 2066
  assert.equal(res.totals.grandTotal, 2066);
  assert.equal(res.totals.amountPaid, 2066);
  assert.equal(res.totals.balanceDue, 0);
  assert.equal(res.totals.paymentStatus, 'paid');
});

test('Non-GST mode produces zero tax and ignores freight tax', () => {
  const res = calculateInvoice({
    lines: [
      {
        lineId: '1',
        productId: 'p4',
        productName: 'Exempt Grain Bag',
        sku: 'GRN-01',
        hsnCode: '1001',
        baseUnit: 'kg',
        selectedUnit: 'kg',
        conversionFactor: 1,
        quantity: 50,
        unitPrice: 32,
        discountType: 'fixed',
        discountValue: 100,
        gstRate: 18,
      },
    ],
    mode: 'non_gst',
    taxPricingMode: 'exclusive',
    businessState: 'Delhi',
    placeOfSupply: 'Haryana',
    invoiceDiscountType: 'fixed',
    invoiceDiscountValue: 0,
    freightCharge: 120,
    packingCharge: 30,
    freightTaxRate: 18,
    applyRoundOff: false,
    payments: [{ method: 'credit', amount: 0 }],
  });

  assert.equal(res.totals.totalTax, 0);
  assert.equal(res.totals.cgstTotal, 0);
  assert.equal(res.totals.sgstTotal, 0);
  assert.equal(res.totals.igstTotal, 0);
  assert.equal(res.totals.grandTotal, 1650);
  assert.equal(res.totals.amountPaid, 0);
  assert.equal(res.totals.balanceDue, 1650);
  assert.equal(res.totals.paymentStatus, 'unpaid');
});

test('Sales return adjusts invoice net payable and payment status accurately', () => {
  const summary = computeInvoiceBalanceSummary({
    totals: {
      isInterState: false,
      grossSubtotal: 1000,
      lineDiscountTotal: 0,
      invoiceDiscountAmount: 0,
      totalDiscount: 0,
      taxableSubtotal: 1000,
      freightCharge: 0,
      packingCharge: 0,
      freightTaxAmount: 0,
      cgstTotal: 90,
      sgstTotal: 90,
      igstTotal: 0,
      totalTax: 180,
      preRoundGrandTotal: 1180,
      roundOff: 0,
      grandTotal: 1180,
      amountPaid: 590,
      balanceDue: 590,
      changeReturn: 0,
      paymentStatus: 'partial',
    },
    payments: [{ id: 'p1', method: 'cash', amount: 590, reference: '', paidAt: '2026-12-25' }],
    returnedAmount: 590,
  });

  assert.equal(summary.netPayable, 590);
  assert.equal(summary.amountPaid, 590);
  assert.equal(summary.balanceDue, 0);
  assert.equal(summary.paymentStatus, 'paid');
});

test('Indian numbering system amount in words', () => {
  assert.equal(amountInWordsINR(0), 'Rupees Zero Only');
  assert.equal(amountInWordsINR(125450), 'Rupees One Lakh Twenty Five Thousand Four Hundred Fifty Only');
  assert.equal(amountInWordsINR(1500.75), 'Rupees One Thousand Five Hundred and Seventy Five Paise Only');
});

console.log(`\nCompleted: ${passed} tests passed.`);
