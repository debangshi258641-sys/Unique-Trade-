/**
 * Automated Phase 4 Customer Khata, Supplier Khata & Accounting Verification Suite
 * Run via: npx tsx scripts/test_phase4.ts
 */
import assert from 'node:assert/strict';
import {
  buildCustomerReminderMessage,
  buildStatementWithRunningBalance,
  buildSupplierReminderMessage,
  buildWhatsAppReminderUrl,
  computeAgingBuckets,
  computeCustomerBalance,
  computeDaysOverdue,
  computeDueDate,
  computeSupplierBalance,
  formatVoucherNumber,
  normalizePhoneForWhatsApp,
  resolveAgingBucket,
} from '../src/lib/khataMath';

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

test('computeDueDate handles UTC month/year/leap-year boundaries cleanly', () => {
  assert.equal(computeDueDate('2026-12-20', 15), '2027-01-04');
  assert.equal(computeDueDate('2028-02-25', 5), '2028-03-01');
  assert.equal(computeDueDate('2026-06-10', 0), '2026-06-10');
});

test('computeDaysOverdue and resolveAgingBucket map all buckets accurately', () => {
  const ref = '2026-12-26';
  assert.equal(computeDaysOverdue('2026-12-30', ref), 0);
  assert.equal(computeDaysOverdue('2026-12-26', ref), 0);
  assert.equal(computeDaysOverdue('2026-12-25', ref), 1);
  assert.equal(computeDaysOverdue('2026-11-26', ref), 30);
  assert.equal(computeDaysOverdue('2026-10-27', ref), 60);
  assert.equal(computeDaysOverdue('2026-09-27', ref), 90);
  assert.equal(computeDaysOverdue('2026-09-26', ref), 91);

  assert.equal(resolveAgingBucket(0), 'current');
  assert.equal(resolveAgingBucket(1), 'days_1_30');
  assert.equal(resolveAgingBucket(30), 'days_1_30');
  assert.equal(resolveAgingBucket(31), 'days_31_60');
  assert.equal(resolveAgingBucket(60), 'days_31_60');
  assert.equal(resolveAgingBucket(61), 'days_61_90');
  assert.equal(resolveAgingBucket(90), 'days_61_90');
  assert.equal(resolveAgingBucket(91), 'days_90_plus');
});

test('computeAgingBuckets sums integer-paise amounts without floating point drift', () => {
  const res = computeAgingBuckets([
    { balanceDue: 1000.1, daysOverdue: 0 },
    { balanceDue: 250.2, daysOverdue: 12 },
    { balanceDue: 400.0, daysOverdue: 45 },
    { balanceDue: 300.55, daysOverdue: 75 },
    { balanceDue: 999.15, daysOverdue: 120 },
    { balanceDue: 0, daysOverdue: 200 },
  ]);

  assert.equal(res.current, 1000.1);
  assert.equal(res.days_1_30, 250.2);
  assert.equal(res.days_31_60, 400);
  assert.equal(res.days_61_90, 300.55);
  assert.equal(res.days_90_plus, 999.15);
  assert.equal(res.overdueTotal, 1949.9);
  assert.equal(res.grandTotal, 2950);
});

test('computeCustomerBalance handles receivable, advance, settled, and credit limit utilization', () => {
  const over = computeCustomerBalance(
    { openingBalance: 10000, openingBalanceType: 'receivable', creditLimit: 15000 },
    [
      { debit: 8000.5, credit: 0 },
      { debit: 0, credit: 2000.2 },
    ]
  );
  assert.equal(over.netBalance, 16000.3);
  assert.equal(over.balanceType, 'receivable');
  assert.equal(over.isOverLimit, true);
  assert.equal(over.creditUtilizationPct, 106.7);

  const adv = computeCustomerBalance(
    { openingBalance: 500, openingBalanceType: 'advance', creditLimit: 0 },
    [
      { debit: 1200, credit: 0 },
      { debit: 0, credit: 1000 },
    ]
  );
  assert.equal(adv.netBalance, -300);
  assert.equal(adv.absBalance, 300);
  assert.equal(adv.balanceType, 'advance');
  assert.equal(adv.isOverLimit, false);

  const settled = computeCustomerBalance(
    { openingBalance: 100, openingBalanceType: 'receivable', creditLimit: 5000 },
    [{ debit: 0, credit: 100 }]
  );
  assert.equal(settled.netBalance, 0);
  assert.equal(settled.balanceType, 'settled');
});

test('computeSupplierBalance handles payable, advance paid, and debit note reductions', () => {
  const res = computeSupplierBalance(
    { openingBalance: 5000, openingBalanceType: 'payable' },
    [
      { credit: 12000.75, debit: 0 }, // credit purchase
      { credit: 0, debit: 7000.25 }, // supplier payment
      { credit: 0, debit: 1000.5 }, // debit note / return
    ]
  );
  assert.equal(res.netBalance, 9000);
  assert.equal(res.balanceType, 'payable');

  const adv = computeSupplierBalance(
    { openingBalance: 2000, openingBalanceType: 'advance' },
    [{ credit: 1200, debit: 0 }]
  );
  assert.equal(adv.netBalance, -800);
  assert.equal(adv.absBalance, 800);
  assert.equal(adv.balanceType, 'advance');
});

test('buildStatementWithRunningBalance computes brought-forward balance and chronological rows', () => {
  const custStmt = buildStatementWithRunningBalance({
    openingSignedBalance: 1000,
    normalSide: 'debit',
    fromDate: '2026-12-10',
    toDate: '2026-12-20',
    entries: [
      { id: '1', entryDate: '2026-12-05', createdAt: 'a', referenceNumber: 'INV-1', entryType: 'sale_invoice', description: 'Sale 1', debit: 500, credit: 0 },
      { id: '2', entryDate: '2026-12-12', createdAt: 'b', referenceNumber: 'RCP-1', entryType: 'payment_received', description: 'Receipt', debit: 0, credit: 700 },
      { id: '3', entryDate: '2026-12-15', createdAt: 'c', referenceNumber: 'INV-2', entryType: 'sale_invoice', description: 'Sale 2', debit: 400, credit: 0 },
      { id: '4', entryDate: '2026-12-25', createdAt: 'd', referenceNumber: 'INV-3', entryType: 'sale_invoice', description: 'Out of range', debit: 900, credit: 0 },
    ],
  });
  // Brought forward = 1000 + 500 (Dec 5) = 1500
  assert.equal(custStmt.broughtForward, 1500);
  assert.equal(custStmt.rows.length, 2);
  assert.equal(custStmt.rows[0].runningBalance, 800);
  assert.equal(custStmt.rows[1].runningBalance, 1200);
  assert.equal(custStmt.periodDebit, 400);
  assert.equal(custStmt.periodCredit, 700);
  assert.equal(custStmt.closingBalance, 1200);

  const supStmt = buildStatementWithRunningBalance({
    openingSignedBalance: 2000,
    normalSide: 'credit',
    entries: [
      { id: 's1', entryDate: '2026-12-01', createdAt: 'a', referenceNumber: 'PUR-1', entryType: 'purchase_bill', description: 'Bill 1', debit: 0, credit: 3000 },
      { id: 's2', entryDate: '2026-12-02', createdAt: 'b', referenceNumber: 'PAY-1', entryType: 'payment_paid', description: 'Paid', debit: 1500, credit: 0 },
    ],
  });
  assert.equal(supStmt.broughtForward, 2000);
  assert.equal(supStmt.rows[0].runningBalance, 5000);
  assert.equal(supStmt.rows[1].runningBalance, 3500);
  assert.equal(supStmt.closingBalance, 3500);
});

test('formatVoucherNumber formats Receipt, Payment, and Journal voucher series', () => {
  assert.equal(formatVoucherNumber('TN', '2026-27', 'receipt', 1), 'TN-RCP/2026-27/0001');
  assert.equal(formatVoucherNumber('TN', '2026-27', 'payment', 14), 'TN-PAY/2026-27/0014');
  assert.equal(formatVoucherNumber('mb-traders', '2026-27', 'journal', 3), 'MB-TRADERS-JV/2026-27/0003');
});

test('WhatsApp reminder phone normalization and link generation', () => {
  assert.equal(normalizePhoneForWhatsApp('98765 43210'), '919876543210');
  assert.equal(normalizePhoneForWhatsApp('09876543210'), '919876543210');
  assert.equal(normalizePhoneForWhatsApp('+91 98765-43210'), '919876543210');

  const url = buildWhatsAppReminderUrl('9876543210', 'Hello ₹1,200');
  assert.ok(url?.startsWith('https://wa.me/919876543210?text='));
  assert.equal(buildWhatsAppReminderUrl('12345', 'Short phone'), null);

  const cMsg = buildCustomerReminderMessage({
    businessName: 'Nova Wholesale',
    customerName: 'Shree Traders',
    outstandingAmount: 12500.5,
    overdueAmount: 4500,
    oldestDueDate: '2026-12-01',
    invoiceCount: 2,
    businessPhone: '9876543210',
  });
  assert.ok(cMsg.includes('Nova Wholesale'));
  assert.ok(cMsg.includes('12,500.50'));
  assert.ok(cMsg.includes('Overdue Amount'));

  const sMsg = buildSupplierReminderMessage({
    businessName: 'Nova Wholesale',
    supplierName: 'Bharat Mills',
    payableAmount: 8200,
    overdueAmount: 0,
    billCount: 1,
  });
  assert.ok(sMsg.includes('Bharat Mills'));
  assert.ok(sMsg.includes('8,200.00'));
});

console.log(`\nCompleted: ${passed} tests passed.`);
