/**
 * Automated Phase 3 Stock & Purchase Management Verification Suite
 * Run via: npx tsx scripts/test_phase3.ts
 */
import assert from 'node:assert/strict';
import {
  calculateInvoice,
  computeInvoiceBalanceSummary,
  fromPaise,
  resolveUnitConversionFactor,
  toPaise,
} from '../src/lib/billingMath';
import {
  calculateWeightedAverageCost,
  formatPurchaseRef,
  formatPurchaseReturnRef,
  formatTransferRef,
  parseCsvText,
  resolveBatchExpiryStatus,
  resolveStockHealth,
  roundQty,
} from '../src/lib/inventoryMath';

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

test('Weighted-average costing (WAC) initializes from zero stock and averages incrementally', () => {
  // Fresh stock from 0 qty uses incoming cost
  assert.equal(calculateWeightedAverageCost(0, 0, 50, 120), 120);
  // Zero stock even with old stale cost replaces with incoming cost
  assert.equal(calculateWeightedAverageCost(0, 99.5, 25, 140.25), 140.25);
  // Zero added qty keeps existing cost unchanged
  assert.equal(calculateWeightedAverageCost(40, 115.75, 0, 200), 115.75);
  // Classic weighted average: (100 * 100 + 50 * 130) / 150 = 16500 / 150 = 110
  assert.equal(calculateWeightedAverageCost(100, 100, 50, 130), 110);
  // Decimal-safe rounding: (3 * 10.10 + 2 * 12.35) / 5 = (30.30 + 24.70) / 5 = 11.00
  assert.equal(calculateWeightedAverageCost(3, 10.1, 2, 12.35), 11);
  // Repeating fraction rounds cleanly to paise: (1 * 10 + 2 * 11) / 3 = 32 / 3 = 10.67
  assert.equal(calculateWeightedAverageCost(1, 10, 2, 11), 10.67);
});

test('Stock health classification honors out_of_stock, minStockLevel (critical), reorderLevel (low), and healthy', () => {
  assert.equal(resolveStockHealth(0, 20, 5), 'out_of_stock');
  assert.equal(resolveStockHealth(-3, 20, 5), 'out_of_stock');
  assert.equal(resolveStockHealth(5, 20, 5), 'critical');
  assert.equal(resolveStockHealth(4, 20, 5), 'critical');
  assert.equal(resolveStockHealth(12, 20, 5), 'low');
  assert.equal(resolveStockHealth(20, 20, 5), 'low');
  assert.equal(resolveStockHealth(21, 20, 5), 'healthy');
  // When minStockLevel is 0, only reorderLevel triggers low
  assert.equal(resolveStockHealth(5, 20, 0), 'low');
});

test('Batch expiry status handles expired, expiring_soon (<=30d), valid, and empty dates', () => {
  const ref = '2026-12-25';
  assert.equal(resolveBatchExpiryStatus(undefined, ref), 'none');
  assert.equal(resolveBatchExpiryStatus('', ref), 'none');
  assert.equal(resolveBatchExpiryStatus('invalid-date', ref), 'none');
  assert.equal(resolveBatchExpiryStatus('2026-12-24', ref), 'expired');
  assert.equal(resolveBatchExpiryStatus('2026-12-25', ref), 'expiring_soon');
  assert.equal(resolveBatchExpiryStatus('2027-01-24', ref), 'expiring_soon');
  assert.equal(resolveBatchExpiryStatus('2027-01-25', ref), 'valid');
});

test('Purchase, Debit Note, and Stock Transfer reference number formatting', () => {
  assert.equal(formatPurchaseRef('TN', '2026-27', 1), 'TN-PUR/2026-27/0001');
  assert.equal(formatPurchaseRef('mb wholesale', '2026-27', 27), 'MBWHOLESALE-PUR/2026-27/0027');
  assert.equal(formatPurchaseReturnRef('TN', '2026-27', 5), 'TN-DN/2026-27/0005');
  assert.equal(formatTransferRef('TN', '2026-27', 12), 'TN-TR/2026-27/0012');
});

test('RFC-4180 CSV parser handles BOM, quoted commas, escaped quotes, CRLF, and blank lines', () => {
  const csv = [
    '\uFEFFname,sku,category,openingStock,costPrice',
    '"Tea, Assam Gold",TEA-001,"Beverages & ""Hot""",120,245.50',
    '',
    'Sugar 1kg,SUG-001,Staples,500,42',
    '   ,  ,  ,  ,  ',
  ].join('\r\n');

  const parsed = parseCsvText(csv);
  assert.deepEqual(parsed.headers, ['name', 'sku', 'category', 'openingStock', 'costPrice']);
  assert.equal(parsed.rows.length, 2);
  assert.deepEqual(parsed.rows[0], ['Tea, Assam Gold', 'TEA-001', 'Beverages & "Hot"', '120', '245.50']);
  assert.deepEqual(parsed.rows[1], ['Sugar 1kg', 'SUG-001', 'Staples', '500', '42']);
});

test('Quantity rounding removes IEEE-754 noise to 3 decimals', () => {
  assert.equal(roundQty(0.1 + 0.2), 0.3);
  assert.equal(roundQty(1.23456), 1.235);
  assert.equal(roundQty(Number.NaN), 0);
});

test('Intra-state GST Purchase computes CGST+SGST, unit conversion, and landed base cost excluding recoverable GST', () => {
  const factor = resolveUnitConversionFactor('carton', 'pcs');
  assert.equal(factor, 24);

  const res = calculateInvoice({
    lines: [
      {
        lineId: 'l1',
        productId: 'p1',
        productName: 'Premium Soap Pack',
        sku: 'SOAP-24',
        hsnCode: '3401',
        baseUnit: 'pcs',
        selectedUnit: 'carton',
        conversionFactor: factor,
        quantity: 2, // 48 base pcs
        unitPrice: 1200, // exclusive rate per carton
        discountType: 'fixed',
        discountValue: 120, // taxable = 2280
        gstRate: 18,
      },
    ],
    mode: 'gst',
    taxPricingMode: 'exclusive',
    businessState: 'Maharashtra',
    placeOfSupply: 'Maharashtra',
    invoiceDiscountType: 'fixed',
    invoiceDiscountValue: 0,
    freightCharge: 100,
    packingCharge: 50,
    freightTaxRate: 18,
    applyRoundOff: true,
    payments: [{ method: 'bank_transfer', amount: 1500 }],
  });

  const line = res.calculatedLines[0];
  assert.equal(line.baseQtyDeducted, 48);
  assert.equal(res.totals.isInterState, false);
  assert.equal(res.totals.taxableSubtotal, 2280);
  // Line tax 18% of 2280 = 410.40; Freight+Packing tax 18% of (100+50) = 27.00 -> total tax 437.40
  assert.equal(res.totals.totalTax, 437.4);
  assert.equal(fromPaise(toPaise(res.totals.cgstTotal) + toPaise(res.totals.sgstTotal)), 437.4);
  assert.equal(res.totals.igstTotal, 0);
  // 2280 + 100 + 50 + 437.40 = 2867.40 -> rounded 2867
  assert.equal(res.totals.grandTotal, 2867);
  assert.equal(res.totals.balanceDue, 1367);
  assert.equal(res.totals.paymentStatus, 'partial');

  // GST purchase landed base unit cost excludes recoverable GST: 2280 / 48 = 47.50 per pc
  const landedUnitCostBase = fromPaise(Math.round(toPaise(line.taxableAmount) / line.baseQtyDeducted));
  assert.equal(landedUnitCostBase, 47.5);
});

test('Inter-state GST-inclusive Purchase extracts taxable value and posts IGST', () => {
  const res = calculateInvoice({
    lines: [
      {
        lineId: 'l1',
        productId: 'p2',
        productName: 'LED Panel 12W',
        sku: 'LED-12',
        hsnCode: '9405',
        baseUnit: 'pcs',
        selectedUnit: 'dozen',
        conversionFactor: resolveUnitConversionFactor('dozen', 'pcs'),
        quantity: 3, // 36 pcs
        unitPrice: 1120, // inclusive at 12% -> taxable 1000 per dozen
        discountType: 'fixed',
        discountValue: 0,
        gstRate: 12,
      },
    ],
    mode: 'gst',
    taxPricingMode: 'inclusive',
    businessState: 'Gujarat',
    placeOfSupply: 'Maharashtra',
    invoiceDiscountType: 'fixed',
    invoiceDiscountValue: 0,
    freightCharge: 0,
    packingCharge: 0,
    freightTaxRate: 0,
    applyRoundOff: false,
    payments: [],
  });

  assert.equal(res.calculatedLines[0].baseQtyDeducted, 36);
  assert.equal(res.totals.isInterState, true);
  assert.equal(res.totals.taxableSubtotal, 3000);
  assert.equal(res.totals.igstTotal, 360);
  assert.equal(res.totals.cgstTotal, 0);
  assert.equal(res.totals.sgstTotal, 0);
  assert.equal(res.totals.grandTotal, 3360);
  assert.equal(res.totals.balanceDue, 3360);
});

test('Non-GST Purchase treats full line total (no recoverable GST) as unit cost', () => {
  const res = calculateInvoice({
    lines: [
      {
        lineId: 'l1',
        productId: 'p3',
        productName: 'Loose Rice Sack',
        sku: 'RICE-50',
        hsnCode: '1006',
        baseUnit: 'kg',
        selectedUnit: 'kg',
        conversionFactor: 1,
        quantity: 50,
        unitPrice: 48,
        discountType: 'percent',
        discountValue: 5, // -120 -> 2280
        gstRate: 5,
      },
    ],
    mode: 'non_gst',
    taxPricingMode: 'exclusive',
    businessState: 'Punjab',
    placeOfSupply: 'Delhi',
    invoiceDiscountType: 'fixed',
    invoiceDiscountValue: 0,
    freightCharge: 0,
    packingCharge: 0,
    freightTaxRate: 18,
    applyRoundOff: false,
    payments: [{ method: 'cash', amount: 2280 }],
  });

  assert.equal(res.totals.totalTax, 0);
  assert.equal(res.calculatedLines[0].lineTotal, 2280);
  const landedCost = fromPaise(
    Math.round(toPaise(res.calculatedLines[0].lineTotal) / res.calculatedLines[0].baseQtyDeducted)
  );
  assert.equal(landedCost, 45.6);
  assert.equal(res.totals.paymentStatus, 'paid');
});

test('Purchase return (Debit Note) reduces payable balance and updates payment status', () => {
  const summary = computeInvoiceBalanceSummary({
    totals: {
      isInterState: false,
      grossSubtotal: 5000,
      lineDiscountTotal: 0,
      invoiceDiscountAmount: 0,
      totalDiscount: 0,
      taxableSubtotal: 5000,
      freightCharge: 0,
      packingCharge: 0,
      freightTaxAmount: 0,
      cgstTotal: 450,
      sgstTotal: 450,
      igstTotal: 0,
      totalTax: 900,
      preRoundGrandTotal: 5900,
      roundOff: 0,
      grandTotal: 5900,
      amountPaid: 4000,
      balanceDue: 1900,
      changeReturn: 0,
      paymentStatus: 'partial',
    },
    payments: [{ id: 'pay1', method: 'bank_transfer', amount: 4000, reference: 'UTR123', paidAt: '2026-12-25' }],
    returnedAmount: 1900,
  });

  assert.equal(summary.netPayable, 4000);
  assert.equal(summary.amountPaid, 4000);
  assert.equal(summary.balanceDue, 0);
  assert.equal(summary.paymentStatus, 'paid');
});

console.log(`\nCompleted: ${passed} tests passed.`);
