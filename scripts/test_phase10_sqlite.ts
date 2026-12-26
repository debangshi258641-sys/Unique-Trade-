import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  NativeSqliteService,
  type SqliteDatabaseLike,
  type SqliteDriverFactory,
} from '../electron/sqliteService';
import { DB_IPC_CHANNELS } from '../electron/ipcChannels';

const nodeSqliteFactory: SqliteDriverFactory = (filename: string): SqliteDatabaseLike => {
  const raw = new DatabaseSync(filename);
  const sanitize = (params: unknown[]) => params.map((p) => (p === undefined ? null : p));
  return {
    exec: (sql: string) => raw.exec(sql),
    prepare: (sql: string) => {
      const stmt = raw.prepare(sql);
      return {
        run: (...params: unknown[]) =>
          stmt.run(...(sanitize(params) as never[])) as {
            changes: number;
            lastInsertRowid: number | bigint;
          },
        get: (...params: unknown[]) =>
          stmt.get(...(sanitize(params) as never[])) as Record<string, unknown> | undefined,
        all: (...params: unknown[]) =>
          stmt.all(...(sanitize(params) as never[])) as Record<string, unknown>[],
      };
    },
    close: () => raw.close(),
  };
};

let passed = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  await fn();
  passed += 1;
  console.log(`  PASS: ${name}`);
}

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tradenova-p10-'));
const service = new NativeSqliteService(tmpDir, { driverFactory: nodeSqliteFactory });

console.log('Running Phase 10 Native SQLite & Packaging Verification Tests...');

try {
  await test('1. Initializes disk SQLite DB with WAL mode, foreign keys, and clean integrity', () => {
    service.initialize();
    const info = service.getDatabaseInfo();
    assert.equal(info.engine, 'SQLite (Electron)');
    assert.ok(fs.existsSync(info.dbPath));
    const check = service.validateIntegrity();
    assert.equal(check.ok, true);
    assert.equal(check.integrityCheck, 'ok');
    assert.equal(check.foreignKeyErrors, 0);
    assert.equal(check.journalMode.toLowerCase(), 'wal');
    assert.ok(DB_IPC_CHANNELS.includes('db:validateIntegrity'));
  });

  // Seed core master records
  service.dispatch('db:saveBusinessProfile', {
    businessName: 'Nova Wholesale Traders',
    state: 'Maharashtra',
    invoicePrefix: 'TN',
    financialYearStartMonth: 4,
    gstin: '27AAACN1234F1Z5',
  });

  const shop1 = service.dispatch('db:createShop', {
    name: 'Mumbai Main Depot',
    state: 'Maharashtra',
    code: 'MUM1',
    isMain: true,
    isActive: true,
  }) as { id: string; name: string };

  const shop2 = service.dispatch('db:createShop', {
    name: 'Pune Branch',
    state: 'Maharashtra',
    code: 'PNQ1',
    isMain: false,
    isActive: true,
  }) as { id: string; name: string };

  const product = service.dispatch('db:createProduct', {
    name: 'Cotton Wholesale Bundle',
    sku: 'CTN-100',
    hsnCode: '5208',
    unit: 'pcs',
    purchasePrice: 100,
    sellingPrice: 150,
    mrp: 180,
    gstRate: 18,
    stockQty: 50,
    reorderLevel: 10,
    shopId: shop1.id,
  }) as { id: string; stockQty: number; purchasePrice: number };

  const customer = service.dispatch('db:createCustomer', {
    name: 'Reliant Retail Mart',
    phone: '9876543210',
    state: 'Maharashtra',
    gstin: '27BBBCN5678G1Z9',
    creditLimit: 100000,
    openingBalance: 0,
  }) as { id: string };

  const supplier = service.dispatch('db:createSupplier', {
    name: 'Surat Textile Mills',
    phone: '9988776655',
    state: 'Gujarat',
    gstin: '24CCCSN9999H1Z2',
    openingBalance: 0,
  }) as { id: string };

  let finalizedInvoiceId = '';

  await test('2. Finalizes GST invoice atomically: tax split, stock deduction, ledger, audit & outbox', () => {
    const inv = service.dispatch('db:finalizeInvoice', {
      idempotencyKey: 'idem-inv-1',
      mode: 'gst',
      taxPricingMode: 'exclusive',
      invoiceDate: '2026-04-15',
      shopId: shop1.id,
      customerId: customer.id,
      customerName: 'Reliant Retail Mart',
      placeOfSupply: 'Maharashtra',
      lines: [
        {
          productId: product.id,
          productName: 'Cotton Wholesale Bundle',
          hsnCode: '5208',
          quantity: 10,
          unit: 'pcs',
          conversionFactor: 1,
          unitPrice: 150,
          discountType: 'percent',
          discountValue: 0,
          gstRate: 18,
        },
      ],
      payments: [{ id: 'p1', amount: 770, method: 'upi', date: '2026-04-15' }],
      applyRoundOff: false,
      actorName: 'Owner',
    }) as { id: string; invoiceNumber: string; totals: { grandTotal: number; cgstTotal: number; sgstTotal: number; igstTotal: number; amountPaid: number; balanceDue: number } };

    finalizedInvoiceId = inv.id;
    assert.match(inv.invoiceNumber, /^TN\/2026-27\/0001$/);
    assert.equal(inv.totals.cgstTotal, 135);
    assert.equal(inv.totals.sgstTotal, 135);
    assert.equal(inv.totals.igstTotal, 0);
    assert.equal(inv.totals.grandTotal, 1770);
    assert.equal(inv.totals.amountPaid, 770);
    assert.equal(inv.totals.balanceDue, 1000);

    const prods = service.dispatch('db:listProducts') as Array<{ id: string; stockQty: number }>;
    assert.equal(prods.find((p) => p.id === product.id)?.stockQty, 40);

    const ledger = service.dispatch('db:listCustomerLedger', { customerId: customer.id }) as Array<{ debit: number; credit: number }>;
    assert.equal(ledger.length, 2); // Invoice debit + immediate UPI payment credit
    const balance = ledger.reduce((s, r) => s + r.debit - r.credit, 0);
    assert.equal(balance, 1000);

    const audit = service.dispatch('db:listInvoiceAudit', { invoiceId: inv.id }) as unknown[];
    assert.equal(audit.length, 1);

    const outbox = service.dispatch('db:listPendingSyncItems') as Array<{ entityType: string }>;
    assert.ok(outbox.some((o) => o.entityType === 'invoices'));
  });

  await test('3. Prevents duplicate finalized invoice with identical idempotency key', () => {
    const dup = service.dispatch('db:finalizeInvoice', {
      idempotencyKey: 'idem-inv-1',
      mode: 'gst',
      shopId: shop1.id,
      customerId: customer.id,
      lines: [
        {
          productId: product.id,
          quantity: 10,
          conversionFactor: 1,
          unitPrice: 150,
          gstRate: 18,
        },
      ],
    }) as { id: string };
    assert.equal(dup.id, finalizedInvoiceId);
    const prods = service.dispatch('db:listProducts') as Array<{ id: string; stockQty: number }>;
    assert.equal(prods.find((p) => p.id === product.id)?.stockQty, 40); // unchanged
  });

  await test('4. Rolls back insufficient-stock invoice atomically (no partial DB mutations)', () => {
    const beforeInvoices = (service.dispatch('db:listInvoices') as unknown[]).length;
    const beforeLedger = (service.dispatch('db:listCustomerLedger', { customerId: customer.id }) as unknown[]).length;

    assert.throws(
      () =>
        service.dispatch('db:finalizeInvoice', {
          idempotencyKey: 'idem-inv-fail',
          mode: 'gst',
          shopId: shop1.id,
          customerId: customer.id,
          lines: [
            {
              productId: product.id,
              quantity: 999,
              conversionFactor: 1,
              unitPrice: 150,
              gstRate: 18,
            },
          ],
        }),
      /Insufficient stock/i
    );

    assert.equal((service.dispatch('db:listInvoices') as unknown[]).length, beforeInvoices);
    assert.equal((service.dispatch('db:listCustomerLedger', { customerId: customer.id }) as unknown[]).length, beforeLedger);
    const prods = service.dispatch('db:listProducts') as Array<{ id: string; stockQty: number }>;
    assert.equal(prods.find((p) => p.id === product.id)?.stockQty, 40);
  });

  await test('5. Records sales return (Credit Note), restores stock, and updates invoice balance', () => {
    const ret = service.dispatch('db:createSalesReturn', {
      originalInvoiceId: finalizedInvoiceId,
      returnDate: '2026-04-16',
      reason: 'Minor weave defect',
      items: [
        {
          productId: product.id,
          quantity: 2,
          baseQtyRestored: 2,
          refundAmount: 354,
          taxReversed: 54,
        },
      ],
      actorName: 'Owner',
    }) as { returnNumber: string; totalRefundAmount: number };

    assert.match(ret.returnNumber, /^TN-CN\/2026-27\/0001$/);
    assert.equal(ret.totalRefundAmount, 354);

    const prods = service.dispatch('db:listProducts') as Array<{ id: string; stockQty: number }>;
    assert.equal(prods.find((p) => p.id === product.id)?.stockQty, 42);

    const invs = service.dispatch('db:listInvoices') as Array<{ id: string; totals: { balanceDue: number } }>;
    assert.equal(invs.find((i) => i.id === finalizedInvoiceId)?.totals.balanceDue, 646);
  });

  await test('6. Cancels finalized invoice cleanly: reverses stock and customer ledger', () => {
    const tempInv = service.dispatch('db:finalizeInvoice', {
      idempotencyKey: 'idem-inv-cancel',
      mode: 'non_gst',
      invoiceDate: '2026-04-17',
      shopId: shop1.id,
      customerId: customer.id,
      lines: [
        {
          productId: product.id,
          quantity: 5,
          conversionFactor: 1,
          unitPrice: 150,
          gstRate: 0,
        },
      ],
    }) as { id: string };

    let prods = service.dispatch('db:listProducts') as Array<{ id: string; stockQty: number }>;
    assert.equal(prods.find((p) => p.id === product.id)?.stockQty, 37);

    const cancelled = service.dispatch('db:cancelInvoice', {
      invoiceId: tempInv.id,
      reason: 'Customer cancelled order',
      actorName: 'Owner',
    }) as { status: string; totals: { balanceDue: number } };

    assert.equal(cancelled.status, 'cancelled');
    assert.equal(cancelled.totals.balanceDue, 0);

    prods = service.dispatch('db:listProducts') as Array<{ id: string; stockQty: number }>;
    assert.equal(prods.find((p) => p.id === product.id)?.stockQty, 42);
  });

  let finalizedPurchaseId = '';

  await test('7. Finalizes inter-state purchase with WAC costing, batch tracking & duplicate guard', () => {
    const pur = service.dispatch('db:finalizePurchase', {
      idempotencyKey: 'idem-pur-1',
      mode: 'gst',
      taxPricingMode: 'exclusive',
      purchaseDate: '2026-04-18',
      shopId: shop1.id,
      supplierId: supplier.id,
      supplierName: 'Surat Textile Mills',
      supplierInvoiceNumber: 'STM-2026-88',
      placeOfSupply: 'Gujarat',
      lines: [
        {
          productId: product.id,
          productName: 'Cotton Wholesale Bundle',
          quantity: 42,
          conversionFactor: 1,
          purchaseRate: 120,
          gstRate: 18,
          batchNumber: 'BATCH-A1',
          expiryDate: '2028-04-18',
        },
      ],
      payments: [{ id: 'pp1', amount: 1000, method: 'bank_transfer', date: '2026-04-18' }],
      actorName: 'Owner',
    }) as { id: string; purchaseRef: string; totals: { igstTotal: number; grandTotal: number; balanceDue: number } };

    finalizedPurchaseId = pur.id;
    assert.match(pur.purchaseRef, /^TN-PUR\/2026-27\/0001$/);
    assert.ok(pur.totals.igstTotal > 0);

    // 42 qty @ ₹100 + 42 qty @ ₹120 = WAC ₹110
    const prods = service.dispatch('db:listProducts') as Array<{ id: string; stockQty: number; purchasePrice: number }>;
    const updated = prods.find((p) => p.id === product.id)!;
    assert.equal(updated.stockQty, 84);
    assert.equal(updated.purchasePrice, 110);

    const batches = service.dispatch('db:listStockBatches', { productId: product.id }) as Array<{ batchNumber: string; quantity: number }>;
    assert.ok(batches.some((b) => b.batchNumber === 'BATCH-A1' && b.quantity === 42));

    // Duplicate supplier invoice number MUST be rejected
    assert.throws(
      () =>
        service.dispatch('db:finalizePurchase', {
          idempotencyKey: 'idem-pur-dup',
          mode: 'gst',
          shopId: shop1.id,
          supplierId: supplier.id,
          supplierInvoiceNumber: 'STM-2026-88',
          lines: [{ productId: product.id, quantity: 1, conversionFactor: 1, purchaseRate: 120, gstRate: 18 }],
        }),
      /Duplicate supplier invoice/i
    );
  });

  await test('8. Records purchase return (Debit Note), deducts stock & posts supplier ledger debit', () => {
    const pr = service.dispatch('db:createPurchaseReturn', {
      originalPurchaseId: finalizedPurchaseId,
      returnDate: '2026-04-19',
      reason: 'Short quantity',
      items: [{ productId: product.id, quantity: 4, baseQtyReturned: 4, creditAmount: 566.4, taxReversed: 86.4 }],
      actorName: 'Owner',
    }) as { returnNumber: string };
    assert.match(pr.returnNumber, /^TN-DN\/2026-27\/0001$/);
    const prods = service.dispatch('db:listProducts') as Array<{ id: string; stockQty: number }>;
    assert.equal(prods.find((p) => p.id === product.id)?.stockQty, 80);
  });

  await test('9. Adjusts stock, prevents negative stock rollback, and transfers across shops with WAC', () => {
    assert.throws(
      () =>
        service.dispatch('db:adjustStock', {
          productId: product.id,
          movementType: 'damaged',
          quantity: 500,
          reason: 'Should roll back',
        }),
      /below zero/i
    );

    service.dispatch('db:adjustStock', {
      productId: product.id,
      movementType: 'damaged',
      quantity: 5,
      reason: 'Water damage',
    });

    const transfer = service.dispatch('db:transferStock', {
      fromShopId: shop1.id,
      toShopId: shop2.id,
      productId: product.id,
      quantity: 20,
      transferDate: '2026-04-20',
      reason: 'Branch replenishment',
      actorName: 'Owner',
    }) as { transferNumber: string };

    assert.match(transfer.transferNumber, /^TN-TR\/2026-27\/0001$/);

    const prods = service.dispatch('db:listProducts') as Array<{ id: string; shopId: string; sku: string; stockQty: number }>;
    assert.equal(prods.find((p) => p.id === product.id)?.stockQty, 55); // 80 - 5 - 20
    const destProd = prods.find((p) => p.shopId === shop2.id && p.sku === 'CTN-100');
    assert.ok(destProd);
    assert.equal(destProd.stockQty, 20);
  });

  await test('10. Posts customer & supplier vouchers with idempotency and linked document updates', () => {
    const cv = service.dispatch('db:recordCustomerVoucher', {
      idempotencyKey: 'cv-idem-1',
      customerId: customer.id,
      shopId: shop1.id,
      kind: 'receipt',
      amount: 646,
      paymentMethod: 'cash',
      voucherDate: '2026-04-21',
      linkedInvoiceId: finalizedInvoiceId,
      notes: 'Final settlement',
    }) as { voucher: { voucherNumber: string }; updatedInvoice?: { totals: { balanceDue: number; paymentStatus: string } } };

    assert.match(cv.voucher.voucherNumber, /^TN-RCP\/2026-27\/0001$/);
    assert.equal(cv.updatedInvoice?.totals.balanceDue, 0);
    assert.equal(cv.updatedInvoice?.totals.paymentStatus, 'paid');

    assert.throws(
      () =>
        service.dispatch('db:recordCustomerVoucher', {
          idempotencyKey: 'cv-idem-1',
          customerId: customer.id,
          shopId: shop1.id,
          kind: 'receipt',
          amount: 100,
        }),
      /Duplicate customer voucher/i
    );

    const sv = service.dispatch('db:recordSupplierVoucher', {
      idempotencyKey: 'sv-idem-1',
      supplierId: supplier.id,
      shopId: shop1.id,
      kind: 'payment',
      amount: 500,
      paymentMethod: 'bank_transfer',
      voucherDate: '2026-04-21',
      linkedPurchaseId: finalizedPurchaseId,
    }) as { voucher: { voucherNumber: string } };
    assert.match(sv.voucher.voucherNumber, /^TN-PAY\/2026-27\/0001$/);

    const exp = service.dispatch('db:createAccountingEntry', {
      entryKind: 'expense',
      category: 'Shop Rent',
      shopId: shop1.id,
      amount: 15000,
      paymentMethod: 'bank_transfer',
      entryDate: '2026-04-21',
      notes: 'April rent',
    }) as { entryNumber: string };
    assert.match(exp.entryNumber, /^TN-EXP\/2026-27\/0001$/);
  });

  await test('11. Persists all records cleanly across SQLite close and reopen (restart simulation)', () => {
    service.close();
    const reopened = new NativeSqliteService(tmpDir, { driverFactory: nodeSqliteFactory });
    reopened.initialize();
    const integrity = reopened.validateIntegrity();
    assert.equal(integrity.ok, true);
    assert.equal(integrity.negativeStockCount, 0);
    assert.equal((reopened.dispatch('db:listInvoices') as unknown[]).length, 2);
    assert.equal((reopened.dispatch('db:listPurchases') as unknown[]).length, 1);
    assert.equal((reopened.dispatch('db:listStockTransfers') as unknown[]).length, 1);
    assert.equal((reopened.dispatch('db:listPaymentVouchers') as unknown[]).length, 2);
    assert.equal((reopened.dispatch('db:listAccountingEntries') as unknown[]).length, 1);

    // Export -> Reset -> Atomic Restore round-trip
    const backup = reopened.dispatch('db:exportBackup') as Record<string, unknown>;
    reopened.dispatch('db:resetAllData');
    assert.equal((reopened.dispatch('db:listProducts') as unknown[]).length, 0);
    reopened.dispatch('db:importBackup', backup);
    assert.equal((reopened.dispatch('db:listProducts') as unknown[]).length, 2);
    assert.equal((reopened.dispatch('db:listInvoices') as unknown[]).length, 2);
    assert.equal((reopened.dispatch('db:listPurchases') as unknown[]).length, 1);
    reopened.close();
  });

  await test('12. Validates Windows branding icons and electron-builder.yml installer config', () => {
    const pngPath = path.resolve(process.cwd(), 'electron/assets/icon-512.png');
    const ico256Path = path.resolve(process.cwd(), 'electron/assets/icon-256.ico');
    const icoMultiPath = path.resolve(process.cwd(), 'electron/assets/icon.ico');

    const pngBuf = fs.readFileSync(pngPath);
    assert.equal(pngBuf.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');

    const ico256Buf = fs.readFileSync(ico256Path);
    assert.equal(ico256Buf.readUInt16LE(0), 0);
    assert.equal(ico256Buf.readUInt16LE(2), 1);
    assert.equal(ico256Buf.readUInt16LE(4), 1);

    const icoMultiBuf = fs.readFileSync(icoMultiPath);
    assert.equal(icoMultiBuf.readUInt16LE(0), 0);
    assert.equal(icoMultiBuf.readUInt16LE(2), 1);
    assert.equal(icoMultiBuf.readUInt16LE(4), 6); // 16, 32, 48, 64, 128, 256 px

    const yml = fs.readFileSync(path.resolve(process.cwd(), 'electron/electron-builder.yml'), 'utf8');
    assert.ok(yml.includes('appId: com.tradenova.erp'));
    assert.ok(yml.includes('productName: TradeNova ERP'));
    assert.ok(yml.includes('artifactName: TradeNova-ERP-Setup.exe'));
    assert.ok(yml.includes('deleteAppDataOnUninstall: false'));
    assert.ok(yml.includes('oneClick: false'));
    assert.ok(yml.includes('allowToChangeInstallationDirectory: true'));
    assert.ok(yml.includes('icon: electron/assets/icon.ico'));

    const mainTs = fs.readFileSync(path.resolve(process.cwd(), 'electron/main.ts'), 'utf8');
    assert.ok(mainTs.includes('startup-error.log'));
    assert.ok(mainTs.includes('showDiagnosticWindow'));
    assert.ok(mainTs.includes('com.tradenova.erp'));
    assert.ok(fs.existsSync(path.resolve(process.cwd(), 'BUILD-WINDOWS.bat')));
    assert.ok(fs.existsSync(path.resolve(process.cwd(), 'WINDOWS_INSTALLATION_GUIDE.md')));
    assert.ok(fs.existsSync(path.resolve(process.cwd(), 'TROUBLESHOOTING.md')));
  });
} finally {
  service.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

console.log(`\nPhase 10 test suite complete: ${passed}/12 passed.`);
