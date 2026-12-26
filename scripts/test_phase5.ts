import assert from 'node:assert/strict';
import {
  DEFAULT_INVOICE_TEMPLATE_SETTINGS,
  buildInvoicePdfFilename,
  buildInvoiceWhatsAppMessage,
  buildUpiPaymentUri,
  formatPdfINR,
  generateUpiQrDataUrl,
  hexToRgb,
  resolveBusinessIdentity,
  resolveEffectiveDocumentTitle,
} from '../src/lib/invoiceTemplates';
import type { BusinessProfile, Invoice } from '../src/types/erp';

let passed = 0;
let failed = 0;

async function test(name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failed++;
    console.error(`  FAIL  ${name}`);
    console.error(err);
  }
}

async function run() {
  console.log('\nPhase 5 — Invoice Templates, PDF Helpers, UPI QR & WhatsApp Suite');

  await test('buildInvoicePdfFilename sanitizes slashes, spaces and special chars', () => {
    assert.equal(
      buildInvoicePdfFilename('TN/2026-27/0001'),
      'TradeNova-Invoice-TN-2026-27-0001.pdf'
    );
    assert.equal(
      buildInvoicePdfFilename('  INV #42 / A  '),
      'TradeNova-Invoice-INV-42-A.pdf'
    );
    assert.equal(buildInvoicePdfFilename(''), 'TradeNova-Invoice-Draft.pdf');
    assert.equal(buildInvoicePdfFilename('///'), 'TradeNova-Invoice-Draft.pdf');
  });

  await test('formatPdfINR formats zero, negative, and Indian grouping cleanly', () => {
    assert.equal(formatPdfINR(0), 'Rs. 0.00');
    assert.equal(formatPdfINR(123456.78), 'Rs. 1,23,456.78');
    assert.equal(formatPdfINR(1234567.5), 'Rs. 12,34,567.50');
    assert.equal(formatPdfINR(-5400.25), '-Rs. 5,400.25');
    assert.equal(formatPdfINR(Number.NaN), 'Rs. 0.00');
  });

  await test('hexToRgb handles 6-digit, 3-digit, and invalid fallback values', () => {
    assert.deepEqual(hexToRgb('#1e40af'), [30, 64, 175]);
    assert.deepEqual(hexToRgb('#fff'), [255, 255, 255]);
    assert.deepEqual(hexToRgb('0f0'), [0, 255, 0]);
    assert.deepEqual(hexToRgb('invalid'), [30, 64, 175]);
    assert.deepEqual(hexToRgb(''), [30, 64, 175]);
  });

  await test('resolveEffectiveDocumentTitle uses custom title only for tax_invoice', () => {
    const custom = { ...DEFAULT_INVOICE_TEMPLATE_SETTINGS, defaultTitle: 'wholesale tax bill' };
    assert.equal(resolveEffectiveDocumentTitle('tax_invoice', custom), 'WHOLESALE TAX BILL');
    assert.equal(resolveEffectiveDocumentTitle('non_gst_invoice', custom), 'INVOICE (NON-GST)');
    assert.equal(resolveEffectiveDocumentTitle('bill_of_supply', custom), 'BILL OF SUPPLY');
    assert.equal(resolveEffectiveDocumentTitle('proforma', custom), 'PROFORMA INVOICE');
    assert.equal(resolveEffectiveDocumentTitle('quotation', custom), 'QUOTATION');
    assert.equal(resolveEffectiveDocumentTitle('purchase_invoice', custom), 'PURCHASE INVOICE');
    assert.equal(resolveEffectiveDocumentTitle('credit_note', custom), 'CREDIT NOTE');
    assert.equal(resolveEffectiveDocumentTitle('debit_note', custom), 'DEBIT NOTE');
    assert.equal(resolveEffectiveDocumentTitle('payment_receipt', custom), 'PAYMENT RECEIPT');
    assert.equal(resolveEffectiveDocumentTitle('delivery_challan', custom), 'DELIVERY CHALLAN');
  });

  await test('buildUpiPaymentUri builds valid UPI URI and rejects invalid IDs', () => {
    assert.equal(buildUpiPaymentUri({ upiId: '', payeeName: 'Acme' }), null);
    assert.equal(buildUpiPaymentUri({ upiId: 'not-a-upi-id', payeeName: 'Acme' }), null);

    const uri = buildUpiPaymentUri({
      upiId: 'tradenova@icici',
      payeeName: 'TradeNova Wholesale',
      amount: 14500.5,
      note: 'TN/2026-27/0001',
    });
    assert.ok(uri);
    assert.ok(uri.startsWith('upi://pay?'));
    const params = new URLSearchParams(uri.split('?')[1]);
    assert.equal(params.get('pa'), 'tradenova@icici');
    assert.equal(params.get('pn'), 'TradeNova Wholesale');
    assert.equal(params.get('am'), '14500.50');
    assert.equal(params.get('cu'), 'INR');
    assert.equal(params.get('tn'), 'TN/2026-27/0001');
  });

  await test('generateUpiQrDataUrl generates offline PNG data URL via local qrcode', async () => {
    const uri = buildUpiPaymentUri({
      upiId: 'merchant@upi',
      payeeName: 'TradeNova',
      amount: 1000,
    });
    assert.ok(uri);
    const dataUrl = await generateUpiQrDataUrl(uri, 160);
    assert.ok(dataUrl);
    assert.ok(dataUrl.startsWith('data:image/png;base64,'));
    assert.ok(dataUrl.length > 200);
    assert.equal(await generateUpiQrDataUrl(''), null);
  });

  await test('resolveBusinessIdentity applies template overrides with profile/shop fallback', () => {
    const profile: BusinessProfile = {
      id: 'biz-1',
      legalName: 'Shree Ganesh Traders Pvt Ltd',
      tradeName: 'Ganesh Wholesale',
      businessType: 'Wholesale Distributor',
      gstin: '27ABCDE1234F1Z5',
      pan: 'ABCDE1234F',
      phone: '9820011223',
      email: 'billing@ganesh.in',
      address: '12 Market Yard',
      city: 'Pune',
      state: 'Maharashtra',
      pincode: '411037',
      currency: 'INR',
      financialYearStartMonth: 4,
      defaultGstRate: 18,
      invoicePrefix: 'TN',
      defaultPaymentTermsDays: 30,
      setupCompleted: true,
      version: 1,
      syncStatus: 'local_only',
      isDeleted: false,
      createdAt: '2026-04-01T00:00:00Z',
      updatedAt: '2026-04-01T00:00:00Z',
    };

    const base = resolveBusinessIdentity(profile, DEFAULT_INVOICE_TEMPLATE_SETTINGS, {
      city: 'Mumbai',
      pincode: '400001',
    });
    assert.equal(base.name, 'Shree Ganesh Traders Pvt Ltd');
    assert.equal(base.gstin, '27ABCDE1234F1Z5');
    assert.equal(base.address, '12 Market Yard, Mumbai, Maharashtra, 400001');

    const overridden = resolveBusinessIdentity(profile, {
      ...DEFAULT_INVOICE_TEMPLATE_SETTINGS,
      businessName: 'Custom Billing Entity',
      gstin: '27ZZZZZ9999Z1Z9',
      phone: '9999988888',
      address: 'Custom Head Office, Nashik',
    });
    assert.equal(overridden.name, 'Custom Billing Entity');
    assert.equal(overridden.gstin, '27ZZZZZ9999Z1Z9');
    assert.equal(overridden.phone, '9999988888');
    assert.equal(overridden.address, 'Custom Head Office, Nashik');
  });

  await test('buildInvoiceWhatsAppMessage replaces placeholders and handles UPI line conditionally', () => {
    const baseInvoice = {
      invoiceNumber: 'TN/2026-27/0042',
      invoiceDate: '2026-12-20',
      customerName: 'Apex Distributors',
      totals: { grandTotal: 25000 },
      amountPaid: 10000,
      balanceDue: 15000,
    } as unknown as Invoice;

    const msgDue = buildInvoiceWhatsAppMessage({
      invoice: baseInvoice,
      businessName: 'TradeNova Wholesale',
      upiId: 'tradenova@hdfcbank',
    });
    assert.ok(msgDue.includes('Dear Apex Distributors,'));
    assert.ok(msgDue.includes('TradeNova Wholesale'));
    assert.ok(msgDue.includes('TN/2026-27/0042'));
    assert.ok(msgDue.includes('₹25,000.00'));
    assert.ok(msgDue.includes('₹15,000.00'));
    assert.ok(msgDue.includes('UPI ID for payment: tradenova@hdfcbank'));

    const paidInvoice = {
      ...baseInvoice,
      amountPaid: 25000,
      balanceDue: 0,
    } as unknown as Invoice;
    const msgPaid = buildInvoiceWhatsAppMessage({
      invoice: paidInvoice,
      businessName: 'TradeNova Wholesale',
      upiId: 'tradenova@hdfcbank',
    });
    assert.ok(!msgPaid.includes('UPI ID for payment'));
  });

  console.log(`\nResults: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
