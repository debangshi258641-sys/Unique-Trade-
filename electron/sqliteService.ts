import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import {
  SQLITE_DDL_STATEMENTS,
  SQLITE_PRAGMAS,
  SQLITE_SCHEMA_VERSION,
} from './sqliteSchema';

/**
 * Production native SQLite persistence engine for TradeNova ERP Desktop.
 *
 * - Default driver: better-sqlite3 (loaded lazily via createRequire so browser
 *   Vite bundles never touch native binaries).
 * - Injectable driver: allows Node.js 22 built-in `node:sqlite` DatabaseSync
 *   to execute real SQLite integration tests against this exact service class.
 * - All mutations run inside atomic SQLite transactions with WAL mode,
 *   foreign keys ON, parameterized queries, and strict duplicate prevention.
 */

export interface SqliteStatementLike {
  run: (...params: unknown[]) => { changes: number; lastInsertRowid: number | bigint };
  get: (...params: unknown[]) => Record<string, unknown> | undefined;
  all: (...params: unknown[]) => Record<string, unknown>[];
}

export interface SqliteDatabaseLike {
  pragma?: (sql: string) => unknown;
  exec: (sql: string) => void;
  prepare: (sql: string) => SqliteStatementLike;
  transaction?: <T extends (...args: never[]) => unknown>(fn: T) => T;
  close: () => void;
}

export type SqliteDriverFactory = (filename: string) => SqliteDatabaseLike;

type AnyRec = Record<string, unknown>;

// ---------------------------------------------------------------------------
// Pure decimal-safe integer-paise helpers (parity with src/lib/billingMath,
// inventoryMath & khataMath — zero external imports for clean standalone build)
// ---------------------------------------------------------------------------

function toPaise(amount: number): number {
  if (!Number.isFinite(amount)) return 0;
  return Math.round((amount + Number.EPSILON) * 100);
}

function fromPaise(paise: number): number {
  if (!Number.isFinite(paise)) return 0;
  return Math.round(paise) / 100;
}

function roundQty(qty: number): number {
  if (!Number.isFinite(qty)) return 0;
  return Math.round((qty + Number.EPSILON) * 1000) / 1000;
}

function mulRateQtyPaise(rateInr: number, qty: number): number {
  const ratePaise = toPaise(rateInr);
  const qtyMilli = Math.round((qty + Number.EPSILON) * 1000);
  if (!Number.isFinite(ratePaise) || !Number.isFinite(qtyMilli)) return 0;
  return Math.round((ratePaise * qtyMilli) / 1000);
}

function percentOfPaise(basePaise: number, percent: number): number {
  const pctBasis = Math.round((percent + Number.EPSILON) * 100);
  return Math.round((basePaise * pctBasis) / 10000);
}

function calculateWac(
  currentQty: number,
  currentUnitCost: number,
  addedQty: number,
  incomingUnitCost: number
): number {
  const safeCurrentQty = Number.isFinite(currentQty) ? Math.max(0, currentQty) : 0;
  const safeAddedQty = Number.isFinite(addedQty) ? Math.max(0, addedQty) : 0;
  const curPaise = Math.max(0, toPaise(currentUnitCost));
  const incPaise = Math.max(0, toPaise(incomingUnitCost));
  if (safeAddedQty === 0) return fromPaise(curPaise);
  if (safeCurrentQty === 0) return fromPaise(incPaise);
  return fromPaise(
    Math.round((safeCurrentQty * curPaise + safeAddedQty * incPaise) / (safeCurrentQty + safeAddedQty))
  );
}

function computeFinancialYear(dateStr: string, startMonth = 4): string {
  const parsed = dateStr ? new Date(dateStr) : new Date();
  const safe = Number.isNaN(parsed.getTime()) ? new Date() : parsed;
  const year = safe.getFullYear();
  const month = safe.getMonth() + 1;
  if (startMonth === 1) return `${year}`;
  const fyStart = month >= startMonth ? year : year - 1;
  return `${fyStart}-${String((fyStart + 1) % 100).padStart(2, '0')}`;
}

function normalizeState(s: string): string {
  return (s || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function cleanPrefix(prefix: string): string {
  return (prefix || 'TN').trim().toUpperCase().replace(/[^A-Z0-9-]/g, '') || 'TN';
}

function pad4(n: number): string {
  return String(Math.max(1, Math.floor(n))).padStart(4, '0');
}

function formatInvoiceNumber(prefix: string, fy: string, mode: string, seq: number): string {
  const tag = mode === 'gst' ? '' : '-NG';
  return `${cleanPrefix(prefix)}${tag}/${fy}/${pad4(seq)}`;
}

function formatSalesReturnNumber(prefix: string, fy: string, seq: number): string {
  return `${cleanPrefix(prefix)}-CN/${fy}/${pad4(seq)}`;
}

function formatPurchaseRef(prefix: string, fy: string, seq: number): string {
  return `${cleanPrefix(prefix)}-PUR/${fy}/${pad4(seq)}`;
}

function formatPurchaseReturnRef(prefix: string, fy: string, seq: number): string {
  return `${cleanPrefix(prefix)}-DN/${fy}/${pad4(seq)}`;
}

function formatTransferRef(prefix: string, fy: string, seq: number): string {
  return `${cleanPrefix(prefix)}-TR/${fy}/${pad4(seq)}`;
}

function formatVoucherNumber(
  prefix: string,
  fy: string,
  kind: 'receipt' | 'payment' | 'journal',
  seq: number
): string {
  const tag = kind === 'receipt' ? 'RCP' : kind === 'payment' ? 'PAY' : 'JV';
  return `${cleanPrefix(prefix)}-${tag}/${fy}/${pad4(seq)}`;
}

function formatAccountingNumber(
  prefix: string,
  fy: string,
  kind: 'expense' | 'other_income',
  seq: number
): string {
  const tag = kind === 'expense' ? 'EXP' : 'INC';
  return `${cleanPrefix(prefix)}-${tag}/${fy}/${pad4(seq)}`;
}

function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

function computeDueDate(docDate: string, days: number): string {
  const clean = (docDate || todayIsoDate()).slice(0, 10);
  const parsed = new Date(`${clean}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return clean;
  parsed.setUTCDate(parsed.getUTCDate() + Math.max(0, Math.floor(days || 0)));
  return parsed.toISOString().slice(0, 10);
}

function nowIso(): string {
  return new Date().toISOString();
}

function makeId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function parseJsonRow<T>(row: Record<string, unknown> | undefined): T | null {
  if (!row || typeof row.payload_json !== 'string') return null;
  return JSON.parse(row.payload_json) as T;
}

function parseJsonRows<T>(rows: Record<string, unknown>[]): T[] {
  return rows.map((r) => parseJsonRow<T>(r)).filter((v): v is T => v !== null);
}

function baseFields(idPrefix: string) {
  const ts = nowIso();
  return {
    id: makeId(idPrefix),
    createdAt: ts,
    updatedAt: ts,
    version: 1,
    syncStatus: 'pending' as const,
    isDeleted: false,
  };
}

function calcDocumentTotals(params: {
  lines: AnyRec[];
  mode: string;
  taxPricingMode: string;
  businessState: string;
  placeOfSupply: string;
  invoiceDiscountType: string;
  invoiceDiscountValue: number;
  freightCharge: number;
  packingCharge: number;
  freightTaxRate: number;
  applyRoundOff: boolean;
  payments: AnyRec[];
  qtyKey: 'quantity';
  rateKey: 'unitPrice' | 'purchaseRate';
}) {
  const isInterState =
    params.mode === 'gst' &&
    Boolean(params.businessState.trim() && params.placeOfSupply.trim()) &&
    normalizeState(params.businessState) !== normalizeState(params.placeOfSupply);

  let grossSubtotalPaise = 0;
  let lineDiscountPaise = 0;
  let linesTaxablePaise = 0;
  let linesCgstPaise = 0;
  let linesSgstPaise = 0;
  let linesIgstPaise = 0;

  const calculatedLines: AnyRec[] = params.lines.map((line): AnyRec => {
    const qty = Math.max(0, Number(line[params.qtyKey] ?? 0));
    const rate = Math.max(0, Number(line[params.rateKey] ?? 0));
    const factor = Math.max(0.0001, Number(line.conversionFactor ?? 1));
    const gstRate = params.mode === 'gst' ? Math.max(0, Math.min(100, Number(line.gstRate ?? 0))) : 0;
    const baseQty = roundQty(qty * factor);
    const grossPaise = mulRateQtyPaise(rate, qty);
    const discVal = Math.max(0, Number(line.discountValue ?? 0));
    const discountPaise =
      line.discountType === 'percent'
        ? percentOfPaise(grossPaise, Math.min(100, discVal))
        : Math.min(grossPaise, toPaise(discVal));
    const netPaise = Math.max(0, grossPaise - discountPaise);

    let taxablePaise = netPaise;
    let totalTaxPaise = 0;
    let lineTotalPaise = netPaise;
    if (params.mode === 'gst' && gstRate > 0) {
      if (params.taxPricingMode === 'inclusive') {
        taxablePaise = Math.round((netPaise * 10000) / (10000 + Math.round(gstRate * 100)));
        totalTaxPaise = netPaise - taxablePaise;
        lineTotalPaise = netPaise;
      } else {
        taxablePaise = netPaise;
        totalTaxPaise = percentOfPaise(taxablePaise, gstRate);
        lineTotalPaise = taxablePaise + totalTaxPaise;
      }
    }

    let cgstPaise = 0;
    let sgstPaise = 0;
    let igstPaise = 0;
    if (params.mode === 'gst' && gstRate > 0) {
      if (isInterState) igstPaise = totalTaxPaise;
      else {
        cgstPaise = Math.floor(totalTaxPaise / 2);
        sgstPaise = totalTaxPaise - cgstPaise;
      }
    }

    grossSubtotalPaise += grossPaise;
    lineDiscountPaise += discountPaise;
    linesTaxablePaise += taxablePaise;
    linesCgstPaise += cgstPaise;
    linesSgstPaise += sgstPaise;
    linesIgstPaise += igstPaise;

    const baseCostInr =
      params.mode === 'gst'
        ? baseQty > 0
          ? fromPaise(Math.round(taxablePaise / baseQty))
          : 0
        : baseQty > 0
          ? fromPaise(Math.round(lineTotalPaise / baseQty))
          : 0;

    return {
      ...line,
      baseQtyDeducted: baseQty,
      baseQtyAdded: baseQty,
      landedUnitCost: baseCostInr,
      grossAmount: fromPaise(grossPaise),
      discountAmount: fromPaise(discountPaise),
      taxableAmount: fromPaise(taxablePaise),
      cgstRate: params.mode === 'gst' && !isInterState ? gstRate / 2 : 0,
      sgstRate: params.mode === 'gst' && !isInterState ? gstRate / 2 : 0,
      igstRate: params.mode === 'gst' && isInterState ? gstRate : 0,
      cgstAmount: fromPaise(cgstPaise),
      sgstAmount: fromPaise(sgstPaise),
      igstAmount: fromPaise(igstPaise),
      totalTaxAmount: fromPaise(totalTaxPaise),
      lineTotal: fromPaise(lineTotalPaise),
    };
  });

  const rawInvDisc = Math.max(0, Number(params.invoiceDiscountValue ?? 0));
  const invDiscPaise =
    params.invoiceDiscountType === 'percent'
      ? percentOfPaise(linesTaxablePaise, Math.min(100, rawInvDisc))
      : Math.min(linesTaxablePaise, toPaise(rawInvDisc));
  const ratio = linesTaxablePaise > 0 ? (linesTaxablePaise - invDiscPaise) / linesTaxablePaise : 1;
  const adjustedTaxablePaise = Math.max(0, linesTaxablePaise - invDiscPaise);

  let totalCgstPaise = invDiscPaise > 0 ? Math.round(linesCgstPaise * ratio) : linesCgstPaise;
  let totalSgstPaise = invDiscPaise > 0 ? Math.round(linesSgstPaise * ratio) : linesSgstPaise;
  let totalIgstPaise = invDiscPaise > 0 ? Math.round(linesIgstPaise * ratio) : linesIgstPaise;

  const freightPaise = Math.max(0, toPaise(params.freightCharge));
  const packingPaise = Math.max(0, toPaise(params.packingCharge));
  const extraPaise = freightPaise + packingPaise;
  const freightGst = params.mode === 'gst' ? Math.max(0, Number(params.freightTaxRate ?? 0)) : 0;
  let extraTaxPaise = 0;
  if (extraPaise > 0 && freightGst > 0) {
    extraTaxPaise = percentOfPaise(extraPaise, freightGst);
    if (isInterState) totalIgstPaise += extraTaxPaise;
    else {
      const half = Math.floor(extraTaxPaise / 2);
      totalCgstPaise += half;
      totalSgstPaise += extraTaxPaise - half;
    }
  }

  const totalTaxPaise = totalCgstPaise + totalSgstPaise + totalIgstPaise;
  const preRoundPaise = adjustedTaxablePaise + extraPaise + totalTaxPaise;
  let roundOffPaise = 0;
  let grandTotalPaise = preRoundPaise;
  if (params.applyRoundOff) {
    const rounded = Math.round(preRoundPaise / 100) * 100;
    roundOffPaise = rounded - preRoundPaise;
    grandTotalPaise = rounded;
  }

  const amountPaidPaise = params.payments
    .filter((p) => p.method !== 'credit')
    .reduce((sum, p) => sum + Math.max(0, toPaise(Number(p.amount ?? 0))), 0);
  const balanceDuePaise = Math.max(0, grandTotalPaise - amountPaidPaise);
  const changeReturnPaise = Math.max(0, amountPaidPaise - grandTotalPaise);

  const paymentStatus =
    grandTotalPaise === 0 || balanceDuePaise === 0
      ? 'paid'
      : amountPaidPaise > 0
        ? 'partial'
        : 'unpaid';

  // HSN summary
  const hsnMap = new Map<string, { hsnCode: string; gstRate: number; taxable: number; cgst: number; sgst: number; igst: number }>();
  for (const cl of calculatedLines) {
    const key = `${String(cl.hsnCode || 'N/A')}__${Number(cl.gstRate || 0)}`;
    const cur = hsnMap.get(key) ?? {
      hsnCode: String(cl.hsnCode || 'N/A'),
      gstRate: params.mode === 'gst' ? Number(cl.gstRate || 0) : 0,
      taxable: 0,
      cgst: 0,
      sgst: 0,
      igst: 0,
    };
    cur.taxable += toPaise(Number(cl.taxableAmount ?? 0));
    cur.cgst += toPaise(Number(cl.cgstAmount ?? 0));
    cur.sgst += toPaise(Number(cl.sgstAmount ?? 0));
    cur.igst += toPaise(Number(cl.igstAmount ?? 0));
    hsnMap.set(key, cur);
  }

  const hsnSummary = Array.from(hsnMap.values()).map((h) => ({
    hsnCode: h.hsnCode,
    gstRate: h.gstRate,
    taxableAmount: fromPaise(h.taxable),
    cgstAmount: fromPaise(h.cgst),
    sgstAmount: fromPaise(h.sgst),
    igstAmount: fromPaise(h.igst),
    totalTaxAmount: fromPaise(h.cgst + h.sgst + h.igst),
  }));

  return {
    calculatedLines,
    hsnSummary,
    totals: {
      isInterState,
      grossSubtotal: fromPaise(grossSubtotalPaise),
      lineDiscountTotal: fromPaise(lineDiscountPaise),
      invoiceDiscountAmount: fromPaise(invDiscPaise),
      totalDiscount: fromPaise(lineDiscountPaise + invDiscPaise),
      taxableSubtotal: fromPaise(adjustedTaxablePaise),
      freightCharge: fromPaise(freightPaise),
      packingCharge: fromPaise(packingPaise),
      freightTaxAmount: fromPaise(extraTaxPaise),
      cgstTotal: fromPaise(totalCgstPaise),
      sgstTotal: fromPaise(totalSgstPaise),
      igstTotal: fromPaise(totalIgstPaise),
      totalTax: fromPaise(totalTaxPaise),
      preRoundGrandTotal: fromPaise(preRoundPaise),
      roundOff: fromPaise(roundOffPaise),
      grandTotal: fromPaise(grandTotalPaise),
      amountPaid: fromPaise(amountPaidPaise),
      balanceDue: fromPaise(balanceDuePaise),
      changeReturn: fromPaise(changeReturnPaise),
      paymentStatus,
    },
  };
}

// ---------------------------------------------------------------------------
// Native SQLite Service
// ---------------------------------------------------------------------------

export class NativeSqliteService {
  readonly dbPath: string;
  private db: SqliteDatabaseLike | null = null;
  private readonly driverFactory?: SqliteDriverFactory;

  constructor(userDataDirOrPath: string, options?: { driverFactory?: SqliteDriverFactory; inMemory?: boolean }) {
    this.driverFactory = options?.driverFactory;
    if (options?.inMemory) {
      this.dbPath = ':memory:';
    } else {
      fs.mkdirSync(userDataDirOrPath, { recursive: true });
      this.dbPath = path.join(userDataDirOrPath, 'tradenova-erp.sqlite3');
    }
  }

  private requireDb(): SqliteDatabaseLike {
    if (!this.db) throw new Error('SQLite database has not been initialized yet.');
    return this.db;
  }

  private runInTransaction<T>(fn: () => T): T {
    const db = this.requireDb();
    if (db.transaction) {
      const wrapped = db.transaction(fn as never);
      return (wrapped as () => T)();
    }
    db.exec('BEGIN IMMEDIATE;');
    try {
      const res = fn();
      db.exec('COMMIT;');
      return res;
    } catch (err) {
      try {
        db.exec('ROLLBACK;');
      } catch {
        // Ignore rollback errors if connection already reset
      }
      throw err;
    }
  }

  initialize(): void {
    if (this.db) return;
    let db: SqliteDatabaseLike;
    if (this.driverFactory) {
      db = this.driverFactory(this.dbPath);
    } else {
      const req = createRequire(import.meta.url);
      const Database = req('better-sqlite3') as new (filename: string) => SqliteDatabaseLike;
      db = new Database(this.dbPath);
    }

    for (const pragma of SQLITE_PRAGMAS) {
      if (db.pragma) {
        db.pragma(pragma.replace(/^PRAGMA\s+/i, '').replace(/;$/, ''));
      } else {
        db.exec(pragma);
      }
    }

    this.db = db;
    this.runInTransaction(() => {
      for (const ddl of SQLITE_DDL_STATEMENTS) {
        db.exec(ddl);
      }
      db.prepare(
        `INSERT INTO schema_meta (key, value, updated_at)
         VALUES ('schema_version', ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      ).run(String(SQLITE_SCHEMA_VERSION), nowIso());
    });
  }

  close(): void {
    if (this.db) {
      this.db.close();
      this.db = null;
    }
  }

  getDatabaseInfo() {
    let sizeBytes = 0;
    if (this.dbPath !== ':memory:') {
      try {
        sizeBytes = fs.statSync(this.dbPath).size;
      } catch {
        sizeBytes = 0;
      }
    }
    return {
      dbPath: this.dbPath,
      engine: 'SQLite (Electron)' as const,
      walMode: true,
      schemaVersion: SQLITE_SCHEMA_VERSION,
      sizeBytes,
    };
  }

  validateIntegrity() {
    const db = this.requireDb();
    const integrity = db.prepare('PRAGMA integrity_check;').get();
    const fkIssues = db.prepare('PRAGMA foreign_key_check;').all();
    const negStock = db.prepare('SELECT COUNT(*) AS cnt FROM products WHERE is_deleted = 0 AND stock_qty < 0').get();
    const journalRow = db.prepare('PRAGMA journal_mode;').get();
    return {
      ok: String(Object.values(integrity ?? {})[0] ?? '').toLowerCase() === 'ok' && fkIssues.length === 0,
      integrityCheck: String(Object.values(integrity ?? {})[0] ?? 'unknown'),
      foreignKeyErrors: fkIssues.length,
      negativeStockCount: Number(negStock?.cnt ?? 0),
      journalMode: String(Object.values(journalRow ?? {})[0] ?? 'unknown'),
      schemaVersion: SQLITE_SCHEMA_VERSION,
      stats: this.computeStats(),
    };
  }

  // -------------------------------------------------------------------------
  // Sequence counter & outbox helpers
  // -------------------------------------------------------------------------

  private peekSequence(counterId: string): number {
    const row = this.requireDb()
      .prepare('SELECT last_sequence FROM invoice_counters WHERE id = ?')
      .get(counterId);
    return Number(row?.last_sequence ?? 0) + 1;
  }

  private nextSequence(counterId: string): number {
    const db = this.requireDb();
    const next = this.peekSequence(counterId);
    db.prepare(
      `INSERT INTO invoice_counters (id, last_sequence, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET last_sequence = excluded.last_sequence, updated_at = excluded.updated_at`
    ).run(counterId, next, nowIso());
    return next;
  }

  private getBusinessProfileRow(): AnyRec | null {
    return parseJsonRow<AnyRec>(this.requireDb().prepare('SELECT payload_json FROM business_profile LIMIT 1').get());
  }

  private getShopById(id: string): AnyRec | null {
    return parseJsonRow<AnyRec>(
      this.requireDb().prepare('SELECT payload_json FROM shops WHERE id = ? AND is_deleted = 0').get(id)
    );
  }

  private getProductById(id: string): AnyRec | null {
    return parseJsonRow<AnyRec>(
      this.requireDb().prepare('SELECT payload_json FROM products WHERE id = ? AND is_deleted = 0').get(id)
    );
  }

  private saveProductRecord(product: AnyRec): void {
    this.requireDb()
      .prepare(
        `INSERT INTO products (id, sku, barcode, shop_id, stock_qty, is_deleted, updated_at, payload_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           sku = excluded.sku, barcode = excluded.barcode, shop_id = excluded.shop_id,
           stock_qty = excluded.stock_qty, is_deleted = excluded.is_deleted,
           updated_at = excluded.updated_at, payload_json = excluded.payload_json`
      )
      .run(
        String(product.id),
        String(product.sku ?? ''),
        String(product.barcode ?? ''),
        String(product.shopId ?? ''),
        Number(product.stockQty ?? 0),
        product.isDeleted ? 1 : 0,
        String(product.updatedAt),
        JSON.stringify(product)
      );
  }

  private enqueueOutbox(entityType: string, entityId: string, operation: 'upsert' | 'delete' = 'upsert') {
    const id = `out_${entityType}_${entityId}_${Date.now().toString(36)}`;
    const item = { id, entityType, entityId, operation, timestamp: nowIso(), synced: false, attempts: 0 };
    this.requireDb()
      .prepare('INSERT INTO sync_outbox (id, entity_type, synced, timestamp, payload_json) VALUES (?, ?, 0, ?, ?)')
      .run(id, entityType, item.timestamp, JSON.stringify(item));
  }

  private appendAudit(invoiceId: string, invoiceNumber: string, action: string, actorName: string, details: string) {
    const entry = {
      id: makeId('aud'),
      invoiceId,
      invoiceNumber,
      action,
      actorName: actorName || 'Admin',
      timestamp: nowIso(),
      details,
    };
    this.requireDb()
      .prepare('INSERT INTO invoice_audit (id, invoice_id, timestamp, payload_json) VALUES (?, ?, ?, ?)')
      .run(entry.id, invoiceId, entry.timestamp, JSON.stringify(entry));
    return entry;
  }

  private appendStockMovement(params: {
    product: AnyRec;
    shopName: string;
    movementType: string;
    movementDate: string;
    qtyChange: number;
    balanceAfter: number;
    unitCost: number;
    referenceId?: string;
    referenceNumber?: string;
    batchNumber?: string;
    reason: string;
    actorName: string;
  }) {
    const mv = {
      ...baseFields('stm'),
      productId: String(params.product.id),
      productName: String(params.product.name ?? ''),
      sku: String(params.product.sku ?? ''),
      shopId: String(params.product.shopId ?? ''),
      shopName: params.shopName,
      movementType: params.movementType,
      movementDate: params.movementDate,
      baseUnit: String(params.product.unit ?? 'pcs'),
      qtyChange: roundQty(params.qtyChange),
      balanceAfter: roundQty(params.balanceAfter),
      unitCost: fromPaise(toPaise(params.unitCost)),
      totalValue: fromPaise(Math.abs(mulRateQtyPaise(params.unitCost, Math.abs(params.qtyChange)))),
      referenceId: params.referenceId,
      referenceNumber: params.referenceNumber,
      batchNumber: params.batchNumber,
      reason: params.reason,
      actorName: params.actorName || 'Admin',
    };
    this.requireDb()
      .prepare(
        `INSERT INTO stock_movements (id, product_id, shop_id, movement_date, is_deleted, updated_at, payload_json)
         VALUES (?, ?, ?, ?, 0, ?, ?)`
      )
      .run(mv.id, mv.productId, mv.shopId, mv.movementDate, mv.updatedAt, JSON.stringify(mv));
    this.enqueueOutbox('stock_movements', mv.id);
    return mv;
  }

  private appendCustomerLedger(entry: AnyRec) {
    const rec: AnyRec = { ...baseFields('clg'), ...entry };
    this.requireDb()
      .prepare(
        `INSERT INTO customer_ledger (id, customer_id, shop_id, invoice_id, reference_number, entry_date, is_deleted, updated_at, payload_json)
         VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`
      )
      .run(
        String(rec.id),
        String(rec.customerId),
        String(rec.shopId ?? ''),
        rec.invoiceId ? String(rec.invoiceId) : null,
        String(rec.referenceNumber ?? ''),
        String(rec.entryDate),
        String(rec.updatedAt),
        JSON.stringify(rec)
      );
    this.enqueueOutbox('customer_ledger', String(rec.id));
    return rec;
  }

  private appendSupplierLedger(entry: AnyRec) {
    const rec: AnyRec = { ...baseFields('slg'), ...entry };
    this.requireDb()
      .prepare(
        `INSERT INTO supplier_ledger (id, supplier_id, shop_id, purchase_id, entry_date, is_deleted, updated_at, payload_json)
         VALUES (?, ?, ?, ?, ?, 0, ?, ?)`
      )
      .run(
        String(rec.id),
        String(rec.supplierId),
        String(rec.shopId ?? ''),
        rec.purchaseId ? String(rec.purchaseId) : null,
        String(rec.entryDate),
        String(rec.updatedAt),
        JSON.stringify(rec)
      );
    this.enqueueOutbox('supplier_ledger', String(rec.id));
    return rec;
  }

  private upsertBatch(params: {
    product: AnyRec;
    batchNumber: string;
    expiryDate: string;
    qtyDelta: number;
    unitCost: number;
    supplierId?: string;
    referenceNumber?: string;
  }) {
    const cleanBatch = params.batchNumber.trim();
    if (!cleanBatch) return;
    const db = this.requireDb();
    const existingRows = parseJsonRows<AnyRec>(
      db.prepare('SELECT payload_json FROM stock_batches WHERE product_id = ? AND is_deleted = 0').all(String(params.product.id))
    );
    const match = existingRows.find(
      (b) => String(b.batchNumber ?? '').toLowerCase() === cleanBatch.toLowerCase()
    );
    if (match) {
      const updated = {
        ...match,
        quantity: Math.max(0, roundQty(Number(match.quantity ?? 0) + params.qtyDelta)),
        unitCost: params.qtyDelta > 0 ? params.unitCost : Number(match.unitCost ?? params.unitCost),
        expiryDate: params.expiryDate || String(match.expiryDate ?? ''),
        updatedAt: nowIso(),
        version: Number(match.version ?? 1) + 1,
      };
      db.prepare('UPDATE stock_batches SET expiry_date = ?, updated_at = ?, payload_json = ? WHERE id = ?').run(
        updated.expiryDate,
        updated.updatedAt,
        JSON.stringify(updated),
        String(match.id)
      );
      this.enqueueOutbox('stock_batches', String(match.id));
    } else if (params.qtyDelta > 0) {
      const batch = {
        ...baseFields('bch'),
        productId: String(params.product.id),
        productName: String(params.product.name ?? ''),
        sku: String(params.product.sku ?? ''),
        shopId: String(params.product.shopId ?? ''),
        batchNumber: cleanBatch,
        expiryDate: params.expiryDate || '',
        baseUnit: String(params.product.unit ?? 'pcs'),
        quantity: roundQty(params.qtyDelta),
        unitCost: params.unitCost,
        supplierId: params.supplierId,
        referenceNumber: params.referenceNumber,
      };
      db.prepare(
        `INSERT INTO stock_batches (id, product_id, shop_id, expiry_date, is_deleted, updated_at, payload_json)
         VALUES (?, ?, ?, ?, 0, ?, ?)`
      ).run(batch.id, batch.productId, batch.shopId, batch.expiryDate, batch.updatedAt, JSON.stringify(batch));
      this.enqueueOutbox('stock_batches', batch.id);
    }
  }

  private saveInvoiceRow(inv: AnyRec) {
    const totals = (inv.totals ?? {}) as AnyRec;
    this.requireDb()
      .prepare(
        `INSERT INTO invoices (id, invoice_number, idempotency_key, status, mode, invoice_date, financial_year, shop_id, customer_id, grand_total, balance_due, is_deleted, updated_at, payload_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           invoice_number = excluded.invoice_number, status = excluded.status,
           grand_total = excluded.grand_total, balance_due = excluded.balance_due,
           is_deleted = excluded.is_deleted, updated_at = excluded.updated_at, payload_json = excluded.payload_json`
      )
      .run(
        String(inv.id),
        String(inv.invoiceNumber),
        inv.idempotencyKey ? String(inv.idempotencyKey) : null,
        String(inv.status),
        String(inv.mode),
        String(inv.invoiceDate),
        String(inv.financialYear),
        String(inv.shopId),
        inv.customerId ? String(inv.customerId) : null,
        Number(totals.grandTotal ?? 0),
        Number(totals.balanceDue ?? 0),
        inv.isDeleted ? 1 : 0,
        String(inv.updatedAt),
        JSON.stringify(inv)
      );
  }

  private savePurchaseRow(pur: AnyRec) {
    const totals = (pur.totals ?? {}) as AnyRec;
    this.requireDb()
      .prepare(
        `INSERT INTO purchases (id, purchase_ref, idempotency_key, supplier_id, supplier_invoice_number, shop_id, status, purchase_date, financial_year, grand_total, balance_due, is_deleted, updated_at, payload_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           purchase_ref = excluded.purchase_ref, status = excluded.status,
           grand_total = excluded.grand_total, balance_due = excluded.balance_due,
           is_deleted = excluded.is_deleted, updated_at = excluded.updated_at, payload_json = excluded.payload_json`
      )
      .run(
        String(pur.id),
        String(pur.purchaseRef),
        pur.idempotencyKey ? String(pur.idempotencyKey) : null,
        pur.supplierId ? String(pur.supplierId) : null,
        String(pur.supplierInvoiceNumber ?? ''),
        String(pur.shopId),
        String(pur.status),
        String(pur.purchaseDate),
        String(pur.financialYear),
        Number(totals.grandTotal ?? 0),
        Number(totals.balanceDue ?? 0),
        pur.isDeleted ? 1 : 0,
        String(pur.updatedAt),
        JSON.stringify(pur)
      );
  }

  // -------------------------------------------------------------------------
  // IPC Dispatcher
  // -------------------------------------------------------------------------

  dispatch(channel: string, payload?: unknown): unknown {
    const db = this.db ?? (channel === 'db:initialize' ? null : this.requireDb());
    const data = (payload ?? {}) as AnyRec;

    switch (channel) {
      case 'db:initialize':
        this.initialize();
        return { ok: true };
      case 'db:close':
        this.close();
        return { ok: true };
      case 'db:validateIntegrity':
        return this.validateIntegrity();

      // Users
      case 'db:getUserCount':
        return Number(db!.prepare('SELECT COUNT(*) AS cnt FROM users WHERE is_deleted = 0').get()?.cnt ?? 0);
      case 'db:listUsers':
        return parseJsonRows(db!.prepare('SELECT payload_json FROM users WHERE is_deleted = 0 ORDER BY updated_at DESC').all());
      case 'db:getUserByEmail':
        return parseJsonRow(
          db!.prepare('SELECT payload_json FROM users WHERE LOWER(email) = ? AND is_deleted = 0').get(String(data.email ?? '').trim().toLowerCase())
        );
      case 'db:getUserById':
        return parseJsonRow(db!.prepare('SELECT payload_json FROM users WHERE id = ? AND is_deleted = 0').get(String(data.id ?? '')));
      case 'db:createUser': {
        const record = {
          ...baseFields('usr'),
          ...data,
          email: String(data.email ?? '').trim().toLowerCase(),
          isActive: data.isActive !== false,
          assignedShopIds: Array.isArray(data.assignedShopIds) ? data.assignedShopIds : [],
          failedLoginAttempts: 0,
        };
        db!.prepare(
          'INSERT INTO users (id, email, role, is_active, is_deleted, updated_at, payload_json) VALUES (?, ?, ?, ?, 0, ?, ?)'
        ).run(record.id, record.email, String((record as AnyRec).role ?? 'super_admin'), record.isActive ? 1 : 0, record.updatedAt, JSON.stringify(record));
        return record;
      }
      case 'db:updateUser': {
        const id = String(data.id ?? '');
        const existing = parseJsonRow<AnyRec>(db!.prepare('SELECT payload_json FROM users WHERE id = ?').get(id));
        if (!existing) throw new Error('User not found.');
        const patch = (data.patch ?? {}) as AnyRec;
        const updated: AnyRec = {
          ...existing,
          ...patch,
          email: patch.email ? String(patch.email).trim().toLowerCase() : existing.email,
          updatedAt: nowIso(),
          version: Number(existing.version ?? 1) + 1,
        };
        db!.prepare('UPDATE users SET email = ?, role = ?, is_active = ?, updated_at = ?, payload_json = ? WHERE id = ?').run(
          String(updated.email), String(updated.role ?? 'viewer'), updated.isActive !== false ? 1 : 0, String(updated.updatedAt), JSON.stringify(updated), id
        );
        return updated;
      }

      // Business Profile
      case 'db:getBusinessProfile':
        return this.getBusinessProfileRow();
      case 'db:saveBusinessProfile': {
        const existing = this.getBusinessProfileRow();
        const record = {
          ...(existing ?? baseFields('biz')),
          ...data,
          id: existing ? String(existing.id) : 'primary_business',
          updatedAt: nowIso(),
          version: existing ? Number(existing.version ?? 1) + 1 : 1,
        };
        db!.prepare(
          `INSERT INTO business_profile (id, setup_completed, updated_at, payload_json)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET setup_completed = excluded.setup_completed, updated_at = excluded.updated_at, payload_json = excluded.payload_json`
        ).run(record.id, (record as AnyRec).setupCompleted ? 1 : 0, record.updatedAt, JSON.stringify(record));
        this.enqueueOutbox('business_profile', record.id);
        return record;
      }

      // Shops
      case 'db:listShops':
        return parseJsonRows(db!.prepare('SELECT payload_json FROM shops WHERE is_deleted = 0 ORDER BY updated_at DESC').all());
      case 'db:createShop':
        return this.insertSimpleRecord('shops', 'shp', data, (r) => [
          'code, is_primary, is_active, is_deleted', '?, ?, ?, 0',
          [String(r.code ?? ''), r.isPrimary ? 1 : 0, r.isActive !== false ? 1 : 0],
        ]);
      case 'db:updateShop':
        return this.updateSimpleRecord('shops', String(data.id), (data.patch ?? {}) as AnyRec);
      case 'db:deleteShop':
        this.softDelete('shops', String(data.id));
        return { ok: true };

      // Products & CSV Import
      case 'db:listProducts':
        return parseJsonRows(db!.prepare('SELECT payload_json FROM products WHERE is_deleted = 0 ORDER BY updated_at DESC').all());
      case 'db:createProduct':
        return this.insertSimpleRecord('products', 'prd', data, (r) => [
          'sku, barcode, shop_id, stock_qty, is_deleted', '?, ?, ?, ?, 0',
          [String(r.sku ?? ''), String(r.barcode ?? ''), String(r.shopId ?? ''), Number(r.stockQty ?? 0)],
        ]);
      case 'db:updateProduct': {
        const id = String(data.id);
        const existing = this.getProductById(id);
        if (!existing) throw new Error('Product not found.');
        const patch = (data.patch ?? {}) as AnyRec;
        const updated = {
          ...existing,
          ...patch,
          updatedAt: nowIso(),
          version: Number(existing.version ?? 1) + 1,
        };
        this.saveProductRecord(updated);
        this.enqueueOutbox('products', id);
        return updated;
      }
      case 'db:deleteProduct':
        this.softDelete('products', String(data.id));
        return { ok: true };
      case 'db:importProductsCsvRows':
        return this.importProductsCsvRows(data);

      // Customers & Suppliers
      case 'db:listCustomers':
        return parseJsonRows(db!.prepare('SELECT payload_json FROM customers WHERE is_deleted = 0 ORDER BY updated_at DESC').all());
      case 'db:createCustomer':
        return this.insertSimpleRecord('customers', 'cst', data, (r) => [
          'name, phone, shop_id, is_deleted', '?, ?, ?, 0',
          [String(r.name ?? ''), String(r.phone ?? ''), String(r.shopId ?? '')],
        ]);
      case 'db:updateCustomer':
        return this.updateSimpleRecord('customers', String(data.id), (data.patch ?? {}) as AnyRec);
      case 'db:deleteCustomer':
        this.softDelete('customers', String(data.id));
        return { ok: true };

      case 'db:listSuppliers':
        return parseJsonRows(db!.prepare('SELECT payload_json FROM suppliers WHERE is_deleted = 0 ORDER BY updated_at DESC').all());
      case 'db:createSupplier':
        return this.insertSimpleRecord('suppliers', 'sup', data, (r) => [
          'name, phone, shop_id, is_deleted', '?, ?, ?, 0',
          [String(r.name ?? ''), String(r.phone ?? ''), String(r.shopId ?? '')],
        ]);
      case 'db:updateSupplier':
        return this.updateSimpleRecord('suppliers', String(data.id), (data.patch ?? {}) as AnyRec);
      case 'db:deleteSupplier':
        this.softDelete('suppliers', String(data.id));
        return { ok: true };

      // Invoices, Returns & Ledger
      case 'db:listInvoices':
        return parseJsonRows(db!.prepare('SELECT payload_json FROM invoices WHERE is_deleted = 0 ORDER BY invoice_date DESC, updated_at DESC').all());
      case 'db:getNextInvoiceNumberPreview': {
        const fy = String(data.financialYear || computeFinancialYear(todayIsoDate()));
        const mode = String(data.mode || 'gst');
        const seq = this.peekSequence(`inv_${fy}_${mode}`);
        return formatInvoiceNumber(String(data.prefix || 'TN'), fy, mode, seq);
      }
      case 'db:saveDraftInvoice':
        return this.saveDraftInvoice(data);
      case 'db:finalizeInvoice':
        return this.finalizeInvoice(data);
      case 'db:recordInvoicePayment':
        return this.recordInvoicePayment(String(data.invoiceId), data.payment as AnyRec, String(data.actorName || 'Admin'));
      case 'db:cancelInvoice':
        return this.cancelInvoice(String(data.invoiceId), String(data.reason || 'Cancelled'), String(data.actorName || 'Admin'));
      case 'db:deleteDraftInvoice':
        return this.deleteDraftInvoice(String(data.invoiceId));
      case 'db:listSalesReturns':
        return parseJsonRows(db!.prepare('SELECT payload_json FROM sales_returns WHERE is_deleted = 0 ORDER BY return_date DESC').all());
      case 'db:createSalesReturn':
        return this.createSalesReturn(data);
      case 'db:listInvoiceAudit':
        return data.invoiceId
          ? parseJsonRows(db!.prepare('SELECT payload_json FROM invoice_audit WHERE invoice_id = ? ORDER BY timestamp DESC').all(String(data.invoiceId)))
          : parseJsonRows(db!.prepare('SELECT payload_json FROM invoice_audit ORDER BY timestamp DESC LIMIT 500').all());
      case 'db:listCustomerLedger':
        return data.customerId
          ? parseJsonRows(db!.prepare('SELECT payload_json FROM customer_ledger WHERE customer_id = ? AND is_deleted = 0 ORDER BY entry_date ASC').all(String(data.customerId)))
          : parseJsonRows(db!.prepare('SELECT payload_json FROM customer_ledger WHERE is_deleted = 0 ORDER BY entry_date DESC').all());

      // Purchases, Returns & Supplier Ledger
      case 'db:listPurchases':
        return parseJsonRows(db!.prepare('SELECT payload_json FROM purchases WHERE is_deleted = 0 ORDER BY purchase_date DESC, updated_at DESC').all());
      case 'db:getNextPurchaseRefPreview': {
        const fy = String(data.financialYear || computeFinancialYear(todayIsoDate()));
        const seq = this.peekSequence(`pur_${fy}`);
        return formatPurchaseRef(String(data.prefix || 'TN'), fy, seq);
      }
      case 'db:saveDraftPurchase':
        return this.saveDraftPurchase(data);
      case 'db:finalizePurchase':
        return this.finalizePurchase(data);
      case 'db:deleteDraftPurchase':
        return this.deleteDraftPurchase(String(data.purchaseId));
      case 'db:recordPurchasePayment':
        return this.recordPurchasePayment(String(data.purchaseId), data.payment as AnyRec, String(data.actorName || 'Admin'));
      case 'db:listPurchaseReturns':
        return parseJsonRows(db!.prepare('SELECT payload_json FROM purchase_returns WHERE is_deleted = 0 ORDER BY return_date DESC').all());
      case 'db:createPurchaseReturn':
        return this.createPurchaseReturn(data);
      case 'db:listSupplierLedger':
        return data.supplierId
          ? parseJsonRows(db!.prepare('SELECT payload_json FROM supplier_ledger WHERE supplier_id = ? AND is_deleted = 0 ORDER BY entry_date ASC').all(String(data.supplierId)))
          : parseJsonRows(db!.prepare('SELECT payload_json FROM supplier_ledger WHERE is_deleted = 0 ORDER BY entry_date DESC').all());

      // Stock
      case 'db:listStockMovements':
        return data.productId
          ? parseJsonRows(db!.prepare('SELECT payload_json FROM stock_movements WHERE product_id = ? AND is_deleted = 0 ORDER BY movement_date DESC').all(String(data.productId)))
          : parseJsonRows(db!.prepare('SELECT payload_json FROM stock_movements WHERE is_deleted = 0 ORDER BY movement_date DESC').all());
      case 'db:listStockBatches':
        return data.productId
          ? parseJsonRows(db!.prepare('SELECT payload_json FROM stock_batches WHERE product_id = ? AND is_deleted = 0').all(String(data.productId)))
          : parseJsonRows(db!.prepare('SELECT payload_json FROM stock_batches WHERE is_deleted = 0').all());
      case 'db:listStockTransfers':
        return parseJsonRows(db!.prepare('SELECT payload_json FROM stock_transfers WHERE is_deleted = 0 ORDER BY transfer_date DESC').all());
      case 'db:adjustStock':
        return this.adjustStock(data);
      case 'db:transferStock':
        return this.transferStock(data);

      // Vouchers & Accounting
      case 'db:listPaymentVouchers':
        if (data.partyType && data.partyId) {
          return parseJsonRows(
            db!.prepare('SELECT payload_json FROM payment_vouchers WHERE party_type = ? AND party_id = ? AND is_deleted = 0 ORDER BY voucher_date DESC').all(String(data.partyType), String(data.partyId))
          );
        }
        return parseJsonRows(db!.prepare('SELECT payload_json FROM payment_vouchers WHERE is_deleted = 0 ORDER BY voucher_date DESC').all());
      case 'db:recordCustomerVoucher':
        return this.recordCustomerVoucher(data);
      case 'db:recordSupplierVoucher':
        return this.recordSupplierVoucher(data);
      case 'db:listAccountingEntries':
        return data.entryKind
          ? parseJsonRows(db!.prepare('SELECT payload_json FROM accounting_entries WHERE entry_kind = ? AND is_deleted = 0 ORDER BY entry_date DESC').all(String(data.entryKind)))
          : parseJsonRows(db!.prepare('SELECT payload_json FROM accounting_entries WHERE is_deleted = 0 ORDER BY entry_date DESC').all());
      case 'db:createAccountingEntry':
        return this.createAccountingEntry(data);
      case 'db:deleteAccountingEntry':
        this.softDelete('accounting_entries', String(data.id));
        return { ok: true };

      // Roles, Logs & Approvals
      case 'db:listCustomRoles':
        return parseJsonRows(db!.prepare('SELECT payload_json FROM custom_roles WHERE is_deleted = 0').all());
      case 'db:saveCustomRole':
        return this.saveCustomRole(data);
      case 'db:deleteCustomRole': {
        const id = String(data.id);
        const existing = parseJsonRow<AnyRec>(db!.prepare('SELECT payload_json FROM custom_roles WHERE id = ?').get(id));
        if (existing?.isSystem) throw new Error('System roles cannot be deleted.');
        this.softDelete('custom_roles', id);
        return { ok: true };
      }
      case 'db:listSecurityLogs':
        return parseJsonRows(db!.prepare('SELECT payload_json FROM security_logs ORDER BY timestamp DESC LIMIT ?').all(Number(data.limit ?? 300)));
      case 'db:appendSecurityLog': {
        const entry = { id: makeId('log'), timestamp: nowIso(), ...data };
        db!.prepare('INSERT INTO security_logs (id, event_type, severity, timestamp, payload_json) VALUES (?, ?, ?, ?, ?)').run(
          entry.id, String((entry as AnyRec).eventType ?? 'business_activity'), String((entry as AnyRec).severity ?? 'info'), entry.timestamp, JSON.stringify(entry)
        );
        return entry;
      }
      case 'db:listApprovalRequests':
        return parseJsonRows(db!.prepare('SELECT payload_json FROM approval_requests ORDER BY created_at DESC').all());
      case 'db:createApprovalRequest':
        return this.createApprovalRequest(data);
      case 'db:resolveApprovalRequest':
        return this.resolveApprovalRequest(data);

      // Sync metadata & backups
      case 'db:listSyncOperations':
        return parseJsonRows(db!.prepare('SELECT payload_json FROM sync_operations ORDER BY local_timestamp DESC').all());
      case 'db:upsertSyncOperation':
        db!.prepare(
          `INSERT INTO sync_operations (operation_id, idempotency_key, entity_type, record_id, sync_status, local_timestamp, payload_json)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(operation_id) DO UPDATE SET sync_status = excluded.sync_status, payload_json = excluded.payload_json`
        ).run(String(data.operationId), String(data.idempotencyKey), String(data.entityType), String(data.recordId), String(data.syncStatus), String(data.localTimestamp), JSON.stringify(data));
        return data;
      case 'db:listSyncConflicts':
        return parseJsonRows(db!.prepare('SELECT payload_json FROM sync_conflicts ORDER BY detected_at DESC').all());
      case 'db:upsertSyncConflict':
        db!.prepare(
          `INSERT INTO sync_conflicts (id, status, detected_at, payload_json)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET status = excluded.status, payload_json = excluded.payload_json`
        ).run(String(data.id), String(data.status), String(data.detectedAt), JSON.stringify(data));
        return data;
      case 'db:listSyncLogs':
        return parseJsonRows(db!.prepare('SELECT payload_json FROM sync_logs ORDER BY timestamp DESC LIMIT ?').all(Number(data.limit ?? 200)));
      case 'db:appendSyncLog': {
        const entry = { id: makeId('slog'), timestamp: nowIso(), ...data };
        db!.prepare('INSERT INTO sync_logs (id, level, timestamp, payload_json) VALUES (?, ?, ?, ?)').run(
          entry.id, String((entry as AnyRec).level ?? 'info'), entry.timestamp, JSON.stringify(entry)
        );
        return entry;
      }
      case 'db:listDevices':
        return parseJsonRows(db!.prepare('SELECT payload_json FROM devices ORDER BY registered_at DESC').all());
      case 'db:upsertDevice':
        db!.prepare(
          `INSERT INTO devices (device_id, status, registered_at, payload_json)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(device_id) DO UPDATE SET status = excluded.status, payload_json = excluded.payload_json`
        ).run(String(data.deviceId), String(data.status), String(data.registeredAt), JSON.stringify(data));
        return data;
      case 'db:listBackupMetadata':
        return parseJsonRows(db!.prepare('SELECT payload_json FROM backup_metadata ORDER BY created_at DESC').all());
      case 'db:saveBackupMetadata':
        db!.prepare(
          `INSERT INTO backup_metadata (id, checksum_sha256, created_at, payload_json)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET payload_json = excluded.payload_json`
        ).run(String(data.id), String(data.checksumSha256), String(data.createdAt), JSON.stringify(data));
        return data;
      case 'db:listPendingSyncItems':
        return parseJsonRows(db!.prepare('SELECT payload_json FROM sync_outbox WHERE synced = 0 ORDER BY timestamp ASC').all());

      case 'db:getStats':
        return this.computeStats();
      case 'db:exportBackup':
        return this.exportBackup();
      case 'db:importBackup':
        this.importBackup(data);
        return { ok: true };
      case 'db:resetAllData':
        this.resetAllData();
        return { ok: true };

      default:
        throw new Error(`Unknown SQLite IPC channel: ${channel}`);
    }
  }

  // -------------------------------------------------------------------------
  // Atomic Transactional Handlers
  // -------------------------------------------------------------------------

  private importProductsCsvRows(data: AnyRec) {
    return this.runInTransaction(() => {
      const rows = Array.isArray(data.rows) ? (data.rows as AnyRec[]) : [];
      const shopId = String(data.shopId ?? '');
      const actorName = String(data.actorName ?? 'Admin');
      const shop = this.getShopById(shopId);
      const shopName = String(shop?.name ?? 'Main Shop');
      const existingSkus = new Set(
        parseJsonRows<AnyRec>(this.requireDb().prepare('SELECT payload_json FROM products WHERE is_deleted = 0').all())
          .map((p) => String(p.sku ?? '').toLowerCase())
      );

      let createdCount = 0;
      let skippedCount = 0;
      const errors: string[] = [];

      for (let i = 0; i < rows.length; i += 1) {
        const row = rows[i];
        const sku = String(row.sku ?? '').trim();
        const name = String(row.name ?? '').trim();
        if (!sku || !name) {
          errors.push(`Row ${i + 1}: Missing required name or SKU.`);
          skippedCount += 1;
          continue;
        }
        if (existingSkus.has(sku.toLowerCase())) {
          skippedCount += 1;
          continue;
        }
        const qty = roundQty(Math.max(0, Number(row.stockQty ?? 0)));
        const purchasePrice = Math.max(0, Number(row.purchasePrice ?? 0));
        const prod = {
          ...baseFields('prd'),
          name,
          sku,
          hsnCode: String(row.hsnCode ?? ''),
          barcode: String(row.barcode ?? ''),
          category: String(row.category ?? 'General'),
          brand: String(row.brand ?? ''),
          unit: String(row.unit ?? 'pcs'),
          purchasePrice,
          sellingPrice: Math.max(0, Number(row.sellingPrice ?? purchasePrice)),
          mrp: Math.max(0, Number(row.mrp ?? row.sellingPrice ?? purchasePrice)),
          gstRate: Math.max(0, Number(row.gstRate ?? 18)),
          stockQty: qty,
          reorderLevel: Math.max(0, Number(row.reorderLevel ?? 10)),
          minStockLevel: Math.max(0, Number(row.minStockLevel ?? 0)),
          shopId,
          warehouseLocation: String(row.warehouseLocation ?? ''),
          notes: String(row.notes ?? ''),
        };
        this.saveProductRecord(prod);
        this.enqueueOutbox('products', prod.id);
        existingSkus.add(sku.toLowerCase());
        if (qty > 0) {
          this.appendStockMovement({
            product: prod,
            shopName,
            movementType: 'opening_stock',
            movementDate: todayIsoDate(),
            qtyChange: qty,
            balanceAfter: qty,
            unitCost: purchasePrice,
            reason: 'CSV opening stock import',
            actorName,
          });
        }
        createdCount += 1;
      }

      return { createdCount, skippedCount, errors };
    });
  }

  private saveDraftInvoice(input: AnyRec) {
    return this.runInTransaction(() => {
      const profile = this.getBusinessProfileRow();
      const shop = this.getShopById(String(input.shopId ?? ''));
      const lines = Array.isArray(input.lines) ? (input.lines as AnyRec[]) : [];
      if (lines.length === 0) throw new Error('Invoice must contain at least one item.');
      const invoiceDate = String(input.invoiceDate || todayIsoDate());
      const fy = computeFinancialYear(invoiceDate, Number(profile?.financialYearStartMonth ?? 4));
      const mode = String(input.mode || 'gst');
      const calc = calcDocumentTotals({
        lines,
        mode,
        taxPricingMode: String(input.taxPricingMode || 'exclusive'),
        businessState: String(shop?.state || profile?.state || ''),
        placeOfSupply: String(input.placeOfSupply || shop?.state || profile?.state || ''),
        invoiceDiscountType: String(input.invoiceDiscountType || 'percent'),
        invoiceDiscountValue: Number(input.invoiceDiscountValue ?? 0),
        freightCharge: Number(input.freightCharge ?? 0),
        packingCharge: Number(input.packingCharge ?? 0),
        freightTaxRate: Number(input.freightTaxRate ?? 0),
        applyRoundOff: Boolean(input.applyRoundOff),
        payments: Array.isArray(input.payments) ? (input.payments as AnyRec[]) : [],
        qtyKey: 'quantity',
        rateKey: 'unitPrice',
      });

      const draftId = input.draftId ? String(input.draftId) : null;
      const existing = draftId
        ? parseJsonRow<AnyRec>(this.requireDb().prepare('SELECT payload_json FROM invoices WHERE id = ?').get(draftId))
        : null;
      if (existing && existing.status !== 'draft') {
        throw new Error('Only draft invoices can be edited as drafts.');
      }

      const inv: AnyRec = {
        ...(existing ?? baseFields('inv')),
        invoiceNumber: existing ? existing.invoiceNumber : `DRAFT-${makeId('tmp').toUpperCase()}`,
        idempotencyKey: String(input.idempotencyKey || makeId('idem')),
        mode,
        taxPricingMode: String(input.taxPricingMode || 'exclusive'),
        status: 'draft',
        invoiceDate,
        financialYear: fy,
        shopId: String(input.shopId ?? ''),
        shopName: String(shop?.name ?? 'Main Shop'),
        customerId: String(input.customerId ?? ''),
        customerName: String(input.customerName ?? 'Walk-in Customer'),
        customerPhone: String(input.customerPhone ?? ''),
        customerGstin: String(input.customerGstin ?? ''),
        billingAddress: String(input.billingAddress ?? ''),
        shippingAddress: String(input.shippingAddress ?? ''),
        placeOfSupply: String(input.placeOfSupply ?? ''),
        lines: calc.calculatedLines,
        hsnSummary: calc.hsnSummary,
        invoiceDiscountType: String(input.invoiceDiscountType || 'percent'),
        invoiceDiscountValue: Number(input.invoiceDiscountValue ?? 0),
        freightCharge: Number(input.freightCharge ?? 0),
        packingCharge: Number(input.packingCharge ?? 0),
        freightTaxRate: Number(input.freightTaxRate ?? 0),
        applyRoundOff: Boolean(input.applyRoundOff),
        totals: calc.totals,
        payments: Array.isArray(input.payments) ? input.payments : [],
        returnedAmount: 0,
        notes: String(input.notes ?? ''),
        updatedAt: nowIso(),
        version: existing ? Number(existing.version ?? 1) + 1 : 1,
      };
      this.saveInvoiceRow(inv);
      this.appendAudit(String(inv.id), String(inv.invoiceNumber), existing ? 'updated_draft' : 'created_draft', String(input.actorName || 'Admin'), 'Saved draft invoice.');
      this.enqueueOutbox('invoices', String(inv.id));
      return inv;
    });
  }

  private finalizeInvoice(input: AnyRec) {
    return this.runInTransaction(() => {
      const db = this.requireDb();
      const idemKey = String(input.idempotencyKey || '').trim();
      if (idemKey) {
        const dup = parseJsonRow<AnyRec>(db.prepare('SELECT payload_json FROM invoices WHERE idempotency_key = ?').get(idemKey));
        if (dup && dup.status === 'finalized') {
          return dup; // Idempotent guard prevents duplicate finalized bills
        }
      }

      const lines = Array.isArray(input.lines) ? (input.lines as AnyRec[]) : [];
      if (lines.length === 0) throw new Error('Invoice must contain at least one product line.');

      const profile = this.getBusinessProfileRow();
      const shop = this.getShopById(String(input.shopId ?? ''));
      const invoiceDate = String(input.invoiceDate || todayIsoDate());
      const fy = computeFinancialYear(invoiceDate, Number(profile?.financialYearStartMonth ?? 4));
      const mode = String(input.mode || 'gst');
      const payments = Array.isArray(input.payments) ? (input.payments as AnyRec[]) : [];

      const calc = calcDocumentTotals({
        lines,
        mode,
        taxPricingMode: String(input.taxPricingMode || 'exclusive'),
        businessState: String(shop?.state || profile?.state || ''),
        placeOfSupply: String(input.placeOfSupply || shop?.state || profile?.state || ''),
        invoiceDiscountType: String(input.invoiceDiscountType || 'percent'),
        invoiceDiscountValue: Number(input.invoiceDiscountValue ?? 0),
        freightCharge: Number(input.freightCharge ?? 0),
        packingCharge: Number(input.packingCharge ?? 0),
        freightTaxRate: Number(input.freightTaxRate ?? 0),
        applyRoundOff: Boolean(input.applyRoundOff),
        payments,
        qtyKey: 'quantity',
        rateKey: 'unitPrice',
      });

      // Validate stock & decrement atomically inside the transaction
      const productUpdates: Array<{ product: AnyRec; qtyDeduct: number; newQty: number }> = [];
      for (const cl of calc.calculatedLines) {
        const pid = String(cl.productId ?? '');
        const qtyDeduct = roundQty(Number(cl.baseQtyDeducted ?? cl.quantity ?? 0));
        if (!pid) throw new Error('Invoice line is missing productId.');
        const product = this.getProductById(pid);
        if (!product) throw new Error(`Product ${String(cl.productName || pid)} not found.`);
        const curQty = roundQty(Number(product.stockQty ?? 0));
        if (curQty < qtyDeduct) {
          throw new Error(
            `Insufficient stock for "${String(product.name)}". Available: ${curQty}, Required: ${qtyDeduct}. Transaction rolled back.`
          );
        }
        productUpdates.push({
          product,
          qtyDeduct,
          newQty: roundQty(curQty - qtyDeduct),
        });
      }

      const seq = this.nextSequence(`inv_${fy}_${mode}`);
      const invoiceNumber = formatInvoiceNumber(String(profile?.invoicePrefix || 'TN'), fy, mode, seq);
      const draftId = input.draftId ? String(input.draftId) : null;
      const existingDraft = draftId
        ? parseJsonRow<AnyRec>(db.prepare('SELECT payload_json FROM invoices WHERE id = ?').get(draftId))
        : null;

      const inv: AnyRec = {
        ...(existingDraft ?? baseFields('inv')),
        invoiceNumber,
        idempotencyKey: idemKey || makeId('idem'),
        mode,
        taxPricingMode: String(input.taxPricingMode || 'exclusive'),
        status: 'finalized',
        invoiceDate,
        financialYear: fy,
        shopId: String(input.shopId ?? ''),
        shopName: String(shop?.name ?? 'Main Shop'),
        customerId: String(input.customerId ?? ''),
        customerName: String(input.customerName ?? 'Walk-in Customer'),
        customerPhone: String(input.customerPhone ?? ''),
        customerGstin: String(input.customerGstin ?? ''),
        billingAddress: String(input.billingAddress ?? ''),
        shippingAddress: String(input.shippingAddress ?? ''),
        placeOfSupply: String(input.placeOfSupply ?? ''),
        lines: calc.calculatedLines,
        hsnSummary: calc.hsnSummary,
        invoiceDiscountType: String(input.invoiceDiscountType || 'percent'),
        invoiceDiscountValue: Number(input.invoiceDiscountValue ?? 0),
        freightCharge: Number(input.freightCharge ?? 0),
        packingCharge: Number(input.packingCharge ?? 0),
        freightTaxRate: Number(input.freightTaxRate ?? 0),
        applyRoundOff: Boolean(input.applyRoundOff),
        totals: calc.totals,
        payments,
        returnedAmount: 0,
        notes: String(input.notes ?? ''),
        finalizedAt: nowIso(),
        updatedAt: nowIso(),
        version: existingDraft ? Number(existingDraft.version ?? 1) + 1 : 1,
      };

      this.saveInvoiceRow(inv);

      for (const u of productUpdates) {
        const updatedProduct: AnyRec = {
          ...u.product,
          stockQty: u.newQty,
          updatedAt: nowIso(),
          version: Number(u.product.version ?? 1) + 1,
        };
        this.saveProductRecord(updatedProduct);
        this.enqueueOutbox('products', String(updatedProduct.id));
        this.appendStockMovement({
          product: updatedProduct,
          shopName: String(inv.shopName),
          movementType: 'sale',
          movementDate: invoiceDate,
          qtyChange: -u.qtyDeduct,
          balanceAfter: u.newQty,
          unitCost: Number(u.product.purchasePrice ?? 0),
          referenceId: String(inv.id),
          referenceNumber: invoiceNumber,
          reason: `Sales invoice ${invoiceNumber}`,
          actorName: String(input.actorName || 'Admin'),
        });
      }

      if (inv.customerId) {
        this.appendCustomerLedger({
          customerId: String(inv.customerId),
          shopId: String(inv.shopId),
          invoiceId: String(inv.id),
          referenceNumber: invoiceNumber,
          entryType: 'invoice',
          entryDate: invoiceDate,
          debit: calc.totals.grandTotal,
          credit: 0,
          description: `Sales invoice ${invoiceNumber}`,
        });
        for (const p of payments) {
          if (p.method !== 'credit' && toPaise(Number(p.amount ?? 0)) > 0) {
            this.appendCustomerLedger({
              customerId: String(inv.customerId),
              shopId: String(inv.shopId),
              invoiceId: String(inv.id),
              referenceNumber: invoiceNumber,
              entryType: 'payment',
              entryDate: String(p.date || invoiceDate),
              debit: 0,
              credit: fromPaise(toPaise(Number(p.amount ?? 0))),
              description: `Immediate ${String(p.method).toUpperCase()} payment against ${invoiceNumber}`,
            });
          }
        }
      }

      this.appendAudit(String(inv.id), invoiceNumber, 'finalized', String(input.actorName || 'Admin'), `Finalized invoice totaling ₹${calc.totals.grandTotal.toFixed(2)}.`);
      this.enqueueOutbox('invoices', String(inv.id));
      return inv;
    });
  }

  private recordInvoicePayment(invoiceId: string, payment: AnyRec, actorName: string) {
    return this.runInTransaction(() => {
      const db = this.requireDb();
      const inv = parseJsonRow<AnyRec>(db.prepare('SELECT payload_json FROM invoices WHERE id = ? AND is_deleted = 0').get(invoiceId));
      if (!inv) throw new Error('Invoice not found.');
      if (inv.status !== 'finalized') throw new Error('Payments can only be recorded on finalized invoices.');

      const amountPaise = toPaise(Number(payment.amount ?? 0));
      if (amountPaise <= 0) throw new Error('Payment amount must be greater than zero.');
      const amt = fromPaise(amountPaise);
      const nextPayments = [...(Array.isArray(inv.payments) ? inv.payments : []), { ...payment, amount: amt }];
      const totals = { ...(inv.totals as AnyRec) };
      const netPayablePaise = Math.max(0, toPaise(Number(totals.grandTotal ?? 0)) - toPaise(Number(inv.returnedAmount ?? 0)));
      const paidPaise = nextPayments
        .filter((p) => (p as AnyRec).method !== 'credit')
        .reduce((s, p) => s + toPaise(Number((p as AnyRec).amount ?? 0)), 0);
      const balancePaise = Math.max(0, netPayablePaise - paidPaise);

      totals.amountPaid = fromPaise(paidPaise);
      totals.balanceDue = fromPaise(balancePaise);
      totals.paymentStatus = balancePaise === 0 ? 'paid' : paidPaise > 0 ? 'partial' : 'unpaid';

      const updated: AnyRec = {
        ...inv,
        payments: nextPayments,
        totals,
        updatedAt: nowIso(),
        version: Number(inv.version ?? 1) + 1,
      };
      this.saveInvoiceRow(updated);
      if (updated.customerId && payment.method !== 'credit') {
        this.appendCustomerLedger({
          customerId: String(updated.customerId),
          shopId: String(updated.shopId),
          invoiceId,
          referenceNumber: String(updated.invoiceNumber),
          entryType: 'payment',
          entryDate: String(payment.date || todayIsoDate()),
          debit: 0,
          credit: amt,
          description: `${String(payment.method).toUpperCase()} payment received against ${String(updated.invoiceNumber)}`,
        });
      }
      this.appendAudit(invoiceId, String(updated.invoiceNumber), 'payment_recorded', actorName, `Recorded payment of ₹${amt.toFixed(2)}.`);
      this.enqueueOutbox('invoices', invoiceId);
      return updated;
    });
  }

  private cancelInvoice(invoiceId: string, reason: string, actorName: string) {
    return this.runInTransaction(() => {
      const db = this.requireDb();
      const inv = parseJsonRow<AnyRec>(db.prepare('SELECT payload_json FROM invoices WHERE id = ? AND is_deleted = 0').get(invoiceId));
      if (!inv) throw new Error('Invoice not found.');
      if (inv.status === 'cancelled') throw new Error('Invoice is already cancelled.');

      if (inv.status === 'finalized') {
        const lines = Array.isArray(inv.lines) ? (inv.lines as AnyRec[]) : [];
        for (const cl of lines) {
          const product = this.getProductById(String(cl.productId ?? ''));
          if (!product) continue;
          const qtyRestore = roundQty(Number(cl.baseQtyDeducted ?? cl.quantity ?? 0));
          const newQty = roundQty(Number(product.stockQty ?? 0) + qtyRestore);
          const updatedProd: AnyRec = { ...product, stockQty: newQty, updatedAt: nowIso(), version: Number(product.version ?? 1) + 1 };
          this.saveProductRecord(updatedProd);
          this.enqueueOutbox('products', String(updatedProd.id));
          this.appendStockMovement({
            product: updatedProd,
            shopName: String(inv.shopName ?? 'Main Shop'),
            movementType: 'sales_return',
            movementDate: todayIsoDate(),
            qtyChange: qtyRestore,
            balanceAfter: newQty,
            unitCost: Number(product.purchasePrice ?? 0),
            referenceId: invoiceId,
            referenceNumber: String(inv.invoiceNumber),
            reason: `Reversal for cancelled invoice ${String(inv.invoiceNumber)}: ${reason}`,
            actorName,
          });
        }
        if (inv.customerId) {
          const totals = (inv.totals ?? {}) as AnyRec;
          const netRemaining = fromPaise(
            Math.max(0, toPaise(Number(totals.grandTotal ?? 0)) - toPaise(Number(inv.returnedAmount ?? 0)))
          );
          if (netRemaining > 0) {
            this.appendCustomerLedger({
              customerId: String(inv.customerId),
              shopId: String(inv.shopId),
              invoiceId,
              referenceNumber: String(inv.invoiceNumber),
              entryType: 'cancellation_reversal',
              entryDate: todayIsoDate(),
              debit: 0,
              credit: netRemaining,
              description: `Invoice cancellation reversal (${reason})`,
            });
          }
        }
      }

      const updated: AnyRec = {
        ...inv,
        status: 'cancelled',
        cancellationReason: reason,
        cancelledAt: nowIso(),
        totals: { ...(inv.totals as AnyRec), balanceDue: 0 },
        updatedAt: nowIso(),
        version: Number(inv.version ?? 1) + 1,
      };
      this.saveInvoiceRow(updated);
      this.appendAudit(invoiceId, String(updated.invoiceNumber), 'cancelled', actorName, reason);
      this.enqueueOutbox('invoices', invoiceId);
      return updated;
    });
  }

  private deleteDraftInvoice(invoiceId: string) {
    return this.runInTransaction(() => {
      const db = this.requireDb();
      const inv = parseJsonRow<AnyRec>(db.prepare('SELECT payload_json FROM invoices WHERE id = ?').get(invoiceId));
      if (!inv) throw new Error('Invoice not found.');
      if (inv.status !== 'draft') throw new Error('Finalized or cancelled invoices cannot be deleted.');
      db.prepare('DELETE FROM invoices WHERE id = ?').run(invoiceId);
      return { ok: true };
    });
  }

  private createSalesReturn(input: AnyRec) {
    return this.runInTransaction(() => {
      const db = this.requireDb();
      const inv = parseJsonRow<AnyRec>(
        db.prepare('SELECT payload_json FROM invoices WHERE id = ? AND is_deleted = 0').get(String(input.originalInvoiceId ?? ''))
      );
      if (!inv || inv.status !== 'finalized') throw new Error('Sales return requires a finalized invoice.');

      const items = Array.isArray(input.items) ? (input.items as AnyRec[]) : [];
      if (items.length === 0) throw new Error('Return must include at least one item.');
      const returnDate = String(input.returnDate || todayIsoDate());
      const profile = this.getBusinessProfileRow();
      const fy = computeFinancialYear(returnDate, Number(profile?.financialYearStartMonth ?? 4));
      const seq = this.nextSequence(`cn_${fy}`);
      const returnNumber = formatSalesReturnNumber(String(profile?.invoicePrefix || 'TN'), fy, seq);

      let refundPaise = 0;
      let taxReversedPaise = 0;
      for (const item of items) {
        refundPaise += Math.max(0, toPaise(Number(item.refundAmount ?? 0)));
        taxReversedPaise += Math.max(0, toPaise(Number(item.taxReversed ?? 0)));
        const product = this.getProductById(String(item.productId ?? ''));
        if (product) {
          const restoreQty = roundQty(Number(item.baseQtyRestored ?? item.quantity ?? 0));
          const newQty = roundQty(Number(product.stockQty ?? 0) + restoreQty);
          const updatedProd: AnyRec = { ...product, stockQty: newQty, updatedAt: nowIso(), version: Number(product.version ?? 1) + 1 };
          this.saveProductRecord(updatedProd);
          this.enqueueOutbox('products', String(updatedProd.id));
          this.appendStockMovement({
            product: updatedProd,
            shopName: String(inv.shopName ?? 'Main Shop'),
            movementType: 'sales_return',
            movementDate: returnDate,
            qtyChange: restoreQty,
            balanceAfter: newQty,
            unitCost: Number(product.purchasePrice ?? 0),
            referenceNumber: returnNumber,
            reason: `Sales return ${returnNumber} against ${String(inv.invoiceNumber)}`,
            actorName: String(input.actorName || 'Admin'),
          });
        }
      }

      const retRec = {
        ...baseFields('srn'),
        returnNumber,
        originalInvoiceId: String(inv.id),
        originalInvoiceNumber: String(inv.invoiceNumber),
        shopId: String(inv.shopId),
        customerId: String(inv.customerId ?? ''),
        customerName: String(inv.customerName ?? ''),
        returnDate,
        reason: String(input.reason ?? ''),
        items,
        totalRefundAmount: fromPaise(refundPaise),
        totalTaxReversed: fromPaise(taxReversedPaise),
        createdBy: String(input.actorName || 'Admin'),
      };
      db.prepare(
        `INSERT INTO sales_returns (id, return_number, original_invoice_id, shop_id, customer_id, return_date, is_deleted, updated_at, payload_json)
         VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`
      ).run(retRec.id, returnNumber, retRec.originalInvoiceId, retRec.shopId, retRec.customerId || null, returnDate, retRec.updatedAt, JSON.stringify(retRec));

      const totals = { ...(inv.totals as AnyRec) };
      const nextReturnedPaise = toPaise(Number(inv.returnedAmount ?? 0)) + refundPaise;
      const netPayablePaise = Math.max(0, toPaise(Number(totals.grandTotal ?? 0)) - nextReturnedPaise);
      const paidPaise = (Array.isArray(inv.payments) ? inv.payments : [])
        .filter((p) => (p as AnyRec).method !== 'credit')
        .reduce((s, p) => s + toPaise(Number((p as AnyRec).amount ?? 0)), 0);
      const nextBalancePaise = Math.max(0, netPayablePaise - paidPaise);
      totals.balanceDue = fromPaise(nextBalancePaise);
      totals.paymentStatus = nextBalancePaise === 0 ? 'paid' : paidPaise > 0 ? 'partial' : 'unpaid';

      this.saveInvoiceRow({
        ...inv,
        returnedAmount: fromPaise(nextReturnedPaise),
        totals,
        updatedAt: nowIso(),
        version: Number(inv.version ?? 1) + 1,
      });

      if (retRec.customerId) {
        this.appendCustomerLedger({
          customerId: retRec.customerId,
          shopId: retRec.shopId,
          invoiceId: String(inv.id),
          referenceNumber: returnNumber,
          entryType: 'sales_return',
          entryDate: returnDate,
          debit: 0,
          credit: retRec.totalRefundAmount,
          description: `Credit Note ${returnNumber} against ${String(inv.invoiceNumber)}`,
        });
      }

      this.appendAudit(String(inv.id), String(inv.invoiceNumber), 'sales_return', retRec.createdBy, `Credit Note ${returnNumber} (₹${retRec.totalRefundAmount.toFixed(2)}).`);
      this.enqueueOutbox('sales_returns', retRec.id);
      return retRec;
    });
  }

  private saveDraftPurchase(input: AnyRec) {
    return this.runInTransaction(() => {
      const profile = this.getBusinessProfileRow();
      const shop = this.getShopById(String(input.shopId ?? ''));
      const lines = Array.isArray(input.lines) ? (input.lines as AnyRec[]) : [];
      if (lines.length === 0) throw new Error('Purchase must contain at least one item.');
      const purchaseDate = String(input.purchaseDate || todayIsoDate());
      const fy = computeFinancialYear(purchaseDate, Number(profile?.financialYearStartMonth ?? 4));
      const mode = String(input.mode || 'gst');
      const calc = calcDocumentTotals({
        lines,
        mode,
        taxPricingMode: String(input.taxPricingMode || 'exclusive'),
        businessState: String(shop?.state || profile?.state || ''),
        placeOfSupply: String(input.supplierState || shop?.state || profile?.state || ''),
        invoiceDiscountType: String(input.invoiceDiscountType || 'percent'),
        invoiceDiscountValue: Number(input.invoiceDiscountValue ?? 0),
        freightCharge: Number(input.freightCharge ?? 0),
        packingCharge: Number(input.packingCharge ?? 0),
        freightTaxRate: Number(input.freightTaxRate ?? 0),
        applyRoundOff: Boolean(input.applyRoundOff),
        payments: Array.isArray(input.payments) ? (input.payments as AnyRec[]) : [],
        qtyKey: 'quantity',
        rateKey: 'purchaseRate',
      });

      const draftId = input.draftId ? String(input.draftId) : null;
      const existing = draftId
        ? parseJsonRow<AnyRec>(this.requireDb().prepare('SELECT payload_json FROM purchases WHERE id = ?').get(draftId))
        : null;
      const pur: AnyRec = {
        ...(existing ?? baseFields('pur')),
        purchaseRef: existing ? existing.purchaseRef : `DRAFT-PUR-${makeId('tmp').toUpperCase()}`,
        idempotencyKey: String(input.idempotencyKey || makeId('pidem')),
        supplierInvoiceNumber: String(input.supplierInvoiceNumber ?? ''),
        supplierId: String(input.supplierId ?? ''),
        supplierName: String(input.supplierName ?? ''),
        supplierPhone: String(input.supplierPhone ?? ''),
        supplierGstin: String(input.supplierGstin ?? ''),
        supplierState: String(input.supplierState ?? ''),
        shopId: String(input.shopId ?? ''),
        shopName: String(shop?.name ?? 'Main Shop'),
        mode,
        taxPricingMode: String(input.taxPricingMode || 'exclusive'),
        status: 'draft',
        purchaseDate,
        financialYear: fy,
        lines: calc.calculatedLines,
        totals: calc.totals,
        payments: Array.isArray(input.payments) ? input.payments : [],
        returnedAmount: 0,
        notes: String(input.notes ?? ''),
        updatedAt: nowIso(),
        version: existing ? Number(existing.version ?? 1) + 1 : 1,
      };
      this.savePurchaseRow(pur);
      this.enqueueOutbox('purchases', String(pur.id));
      return pur;
    });
  }

  private finalizePurchase(input: AnyRec) {
    return this.runInTransaction(() => {
      const db = this.requireDb();
      const idemKey = String(input.idempotencyKey || '').trim();
      if (idemKey) {
        const dup = parseJsonRow<AnyRec>(db.prepare('SELECT payload_json FROM purchases WHERE idempotency_key = ?').get(idemKey));
        if (dup && dup.status === 'finalized') return dup;
      }

      const supplierId = String(input.supplierId ?? '');
      const supInvNo = String(input.supplierInvoiceNumber ?? '').trim();
      if (supplierId && supInvNo) {
        const dupBill = db
          .prepare(
            "SELECT id FROM purchases WHERE supplier_id = ? AND LOWER(supplier_invoice_number) = ? AND status = 'finalized' AND is_deleted = 0"
          )
          .get(supplierId, supInvNo.toLowerCase());
        if (dupBill) {
          throw new Error(`Duplicate supplier invoice number "${supInvNo}" already finalized for this supplier.`);
        }
      }

      const lines = Array.isArray(input.lines) ? (input.lines as AnyRec[]) : [];
      if (lines.length === 0) throw new Error('Purchase must contain at least one item.');
      const profile = this.getBusinessProfileRow();
      const shop = this.getShopById(String(input.shopId ?? ''));
      const purchaseDate = String(input.purchaseDate || todayIsoDate());
      const fy = computeFinancialYear(purchaseDate, Number(profile?.financialYearStartMonth ?? 4));
      const mode = String(input.mode || 'gst');
      const payments = Array.isArray(input.payments) ? (input.payments as AnyRec[]) : [];

      const calc = calcDocumentTotals({
        lines,
        mode,
        taxPricingMode: String(input.taxPricingMode || 'exclusive'),
        businessState: String(shop?.state || profile?.state || ''),
        placeOfSupply: String(input.supplierState || input.placeOfSupply || shop?.state || profile?.state || ''),
        invoiceDiscountType: String(input.invoiceDiscountType || 'percent'),
        invoiceDiscountValue: Number(input.invoiceDiscountValue ?? 0),
        freightCharge: Number(input.freightCharge ?? 0),
        packingCharge: Number(input.packingCharge ?? 0),
        freightTaxRate: Number(input.freightTaxRate ?? 0),
        applyRoundOff: Boolean(input.applyRoundOff),
        payments,
        qtyKey: 'quantity',
        rateKey: 'purchaseRate',
      });

      const seq = this.nextSequence(`pur_${fy}`);
      const purchaseRef = formatPurchaseRef(String(profile?.invoicePrefix || 'TN'), fy, seq);
      const draftId = input.draftId ? String(input.draftId) : null;
      const existingDraft = draftId
        ? parseJsonRow<AnyRec>(db.prepare('SELECT payload_json FROM purchases WHERE id = ?').get(draftId))
        : null;

      const pur: AnyRec = {
        ...(existingDraft ?? baseFields('pur')),
        purchaseRef,
        idempotencyKey: idemKey || makeId('pidem'),
        supplierInvoiceNumber: supInvNo,
        supplierId,
        supplierName: String(input.supplierName ?? ''),
        supplierPhone: String(input.supplierPhone ?? ''),
        supplierGstin: String(input.supplierGstin ?? ''),
        supplierState: String(input.supplierState ?? ''),
        shopId: String(input.shopId ?? ''),
        shopName: String(shop?.name ?? 'Main Shop'),
        mode,
        taxPricingMode: String(input.taxPricingMode || 'exclusive'),
        status: 'finalized',
        purchaseDate,
        financialYear: fy,
        lines: calc.calculatedLines,
        totals: calc.totals,
        payments,
        returnedAmount: 0,
        notes: String(input.notes ?? ''),
        finalizedAt: nowIso(),
        updatedAt: nowIso(),
        version: existingDraft ? Number(existingDraft.version ?? 1) + 1 : 1,
      };
      this.savePurchaseRow(pur);

      for (const cl of calc.calculatedLines) {
        const product = this.getProductById(String(cl.productId ?? ''));
        if (!product) throw new Error(`Product ${String(cl.productName || cl.productId)} not found.`);
        const curQty = roundQty(Number(product.stockQty ?? 0));
        const addQty = roundQty(Number(cl.baseQtyAdded ?? cl.quantity ?? 0));
        const incomingCost = Number(cl.landedUnitCost ?? cl.purchaseRate ?? product.purchasePrice ?? 0);
        const newCost = calculateWac(curQty, Number(product.purchasePrice ?? 0), addQty, incomingCost);
        const newQty = roundQty(curQty + addQty);
        const updatedProd: AnyRec = {
          ...product,
          stockQty: newQty,
          purchasePrice: newCost,
          updatedAt: nowIso(),
          version: Number(product.version ?? 1) + 1,
        };
        this.saveProductRecord(updatedProd);
        this.enqueueOutbox('products', String(updatedProd.id));
        if (cl.batchNumber) {
          this.upsertBatch({
            product: updatedProd,
            batchNumber: String(cl.batchNumber),
            expiryDate: String(cl.expiryDate ?? ''),
            qtyDelta: addQty,
            unitCost: incomingCost,
            supplierId,
            referenceNumber: purchaseRef,
          });
        }
        this.appendStockMovement({
          product: updatedProd,
          shopName: String(pur.shopName),
          movementType: 'purchase',
          movementDate: purchaseDate,
          qtyChange: addQty,
          balanceAfter: newQty,
          unitCost: incomingCost,
          referenceId: String(pur.id),
          referenceNumber: purchaseRef,
          batchNumber: cl.batchNumber ? String(cl.batchNumber) : undefined,
          reason: `Purchase ${purchaseRef} (${supInvNo || 'No ref'})`,
          actorName: String(input.actorName || 'Admin'),
        });
      }

      if (supplierId) {
        this.appendSupplierLedger({
          supplierId,
          shopId: String(pur.shopId),
          purchaseId: String(pur.id),
          referenceNumber: purchaseRef,
          entryType: 'purchase',
          entryDate: purchaseDate,
          debit: 0,
          credit: calc.totals.grandTotal,
          description: `Purchase bill ${purchaseRef}${supInvNo ? ` (Sup #${supInvNo})` : ''}`,
        });
        for (const p of payments) {
          if (p.method !== 'credit' && toPaise(Number(p.amount ?? 0)) > 0) {
            this.appendSupplierLedger({
              supplierId,
              shopId: String(pur.shopId),
              purchaseId: String(pur.id),
              referenceNumber: purchaseRef,
              entryType: 'payment',
              entryDate: String(p.date || purchaseDate),
              debit: fromPaise(toPaise(Number(p.amount ?? 0))),
              credit: 0,
              description: `Immediate ${String(p.method).toUpperCase()} payment for ${purchaseRef}`,
            });
          }
        }
      }

      this.enqueueOutbox('purchases', String(pur.id));
      return pur;
    });
  }

  private deleteDraftPurchase(purchaseId: string) {
    return this.runInTransaction(() => {
      const db = this.requireDb();
      const pur = parseJsonRow<AnyRec>(db.prepare('SELECT payload_json FROM purchases WHERE id = ?').get(purchaseId));
      if (!pur) throw new Error('Purchase not found.');
      if (pur.status !== 'draft') throw new Error('Finalized purchases cannot be deleted.');
      db.prepare('DELETE FROM purchases WHERE id = ?').run(purchaseId);
      return { ok: true };
    });
  }

  private recordPurchasePayment(purchaseId: string, payment: AnyRec, _actorName: string) {
    return this.runInTransaction(() => {
      const db = this.requireDb();
      const pur = parseJsonRow<AnyRec>(db.prepare('SELECT payload_json FROM purchases WHERE id = ? AND is_deleted = 0').get(purchaseId));
      if (!pur || pur.status !== 'finalized') throw new Error('Purchase must be finalized before recording payments.');
      const amountPaise = toPaise(Number(payment.amount ?? 0));
      if (amountPaise <= 0) throw new Error('Payment amount must be greater than zero.');
      const amt = fromPaise(amountPaise);
      const nextPayments = [...(Array.isArray(pur.payments) ? pur.payments : []), { ...payment, amount: amt }];
      const totals = { ...(pur.totals as AnyRec) };
      const netPaise = Math.max(0, toPaise(Number(totals.grandTotal ?? 0)) - toPaise(Number(pur.returnedAmount ?? 0)));
      const paidPaise = nextPayments
        .filter((p) => (p as AnyRec).method !== 'credit')
        .reduce((s, p) => s + toPaise(Number((p as AnyRec).amount ?? 0)), 0);
      const balancePaise = Math.max(0, netPaise - paidPaise);
      totals.amountPaid = fromPaise(paidPaise);
      totals.balanceDue = fromPaise(balancePaise);
      totals.paymentStatus = balancePaise === 0 ? 'paid' : paidPaise > 0 ? 'partial' : 'unpaid';

      const updated: AnyRec = { ...pur, payments: nextPayments, totals, updatedAt: nowIso(), version: Number(pur.version ?? 1) + 1 };
      this.savePurchaseRow(updated);
      if (updated.supplierId && payment.method !== 'credit') {
        this.appendSupplierLedger({
          supplierId: String(updated.supplierId),
          shopId: String(updated.shopId),
          purchaseId,
          referenceNumber: String(updated.purchaseRef),
          entryType: 'payment',
          entryDate: String(payment.date || todayIsoDate()),
          debit: amt,
          credit: 0,
          description: `${String(payment.method).toUpperCase()} payment for ${String(updated.purchaseRef)}`,
        });
      }
      this.enqueueOutbox('purchases', purchaseId);
      return updated;
    });
  }

  private createPurchaseReturn(input: AnyRec) {
    return this.runInTransaction(() => {
      const db = this.requireDb();
      const pur = parseJsonRow<AnyRec>(
        db.prepare('SELECT payload_json FROM purchases WHERE id = ? AND is_deleted = 0').get(String(input.originalPurchaseId ?? ''))
      );
      if (!pur || pur.status !== 'finalized') throw new Error('Purchase return requires a finalized purchase.');
      const items = Array.isArray(input.items) ? (input.items as AnyRec[]) : [];
      if (items.length === 0) throw new Error('Return must include at least one item.');
      const returnDate = String(input.returnDate || todayIsoDate());
      const profile = this.getBusinessProfileRow();
      const fy = computeFinancialYear(returnDate, Number(profile?.financialYearStartMonth ?? 4));
      const seq = this.nextSequence(`dn_${fy}`);
      const returnNumber = formatPurchaseReturnRef(String(profile?.invoicePrefix || 'TN'), fy, seq);

      let creditPaise = 0;
      let taxReversedPaise = 0;
      for (const item of items) {
        creditPaise += Math.max(0, toPaise(Number(item.creditAmount ?? 0)));
        taxReversedPaise += Math.max(0, toPaise(Number(item.taxReversed ?? 0)));
        const product = this.getProductById(String(item.productId ?? ''));
        if (product) {
          const outQty = roundQty(Number(item.baseQtyReturned ?? item.quantity ?? 0));
          const curQty = roundQty(Number(product.stockQty ?? 0));
          if (curQty < outQty) {
            throw new Error(`Insufficient stock to return "${String(product.name)}". Available: ${curQty}, Required: ${outQty}.`);
          }
          const newQty = roundQty(curQty - outQty);
          const updatedProd: AnyRec = { ...product, stockQty: newQty, updatedAt: nowIso(), version: Number(product.version ?? 1) + 1 };
          this.saveProductRecord(updatedProd);
          this.enqueueOutbox('products', String(updatedProd.id));
          this.appendStockMovement({
            product: updatedProd,
            shopName: String(pur.shopName ?? 'Main Shop'),
            movementType: 'purchase_return',
            movementDate: returnDate,
            qtyChange: -outQty,
            balanceAfter: newQty,
            unitCost: Number(product.purchasePrice ?? 0),
            referenceNumber: returnNumber,
            reason: `Purchase return ${returnNumber} against ${String(pur.purchaseRef)}`,
            actorName: String(input.actorName || 'Admin'),
          });
        }
      }

      const retRec = {
        ...baseFields('prn'),
        returnNumber,
        originalPurchaseId: String(pur.id),
        originalPurchaseRef: String(pur.purchaseRef),
        supplierId: String(pur.supplierId ?? ''),
        supplierName: String(pur.supplierName ?? ''),
        shopId: String(pur.shopId),
        returnDate,
        reason: String(input.reason ?? ''),
        items,
        totalCreditAmount: fromPaise(creditPaise),
        totalTaxReversed: fromPaise(taxReversedPaise),
        createdBy: String(input.actorName || 'Admin'),
      };
      db.prepare(
        `INSERT INTO purchase_returns (id, return_number, original_purchase_id, supplier_id, shop_id, return_date, is_deleted, updated_at, payload_json)
         VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`
      ).run(retRec.id, returnNumber, retRec.originalPurchaseId, retRec.supplierId || null, retRec.shopId, returnDate, retRec.updatedAt, JSON.stringify(retRec));

      const totals = { ...(pur.totals as AnyRec) };
      const nextReturnedPaise = toPaise(Number(pur.returnedAmount ?? 0)) + creditPaise;
      const netPaise = Math.max(0, toPaise(Number(totals.grandTotal ?? 0)) - nextReturnedPaise);
      const paidPaise = (Array.isArray(pur.payments) ? pur.payments : [])
        .filter((p) => (p as AnyRec).method !== 'credit')
        .reduce((s, p) => s + toPaise(Number((p as AnyRec).amount ?? 0)), 0);
      const balancePaise = Math.max(0, netPaise - paidPaise);
      totals.balanceDue = fromPaise(balancePaise);
      totals.paymentStatus = balancePaise === 0 ? 'paid' : paidPaise > 0 ? 'partial' : 'unpaid';

      this.savePurchaseRow({ ...pur, returnedAmount: fromPaise(nextReturnedPaise), totals, updatedAt: nowIso(), version: Number(pur.version ?? 1) + 1 });
      if (retRec.supplierId) {
        this.appendSupplierLedger({
          supplierId: retRec.supplierId,
          shopId: retRec.shopId,
          purchaseId: String(pur.id),
          referenceNumber: returnNumber,
          entryType: 'purchase_return',
          entryDate: returnDate,
          debit: retRec.totalCreditAmount,
          credit: 0,
          description: `Debit Note ${returnNumber} against ${String(pur.purchaseRef)}`,
        });
      }
      this.enqueueOutbox('purchase_returns', retRec.id);
      return retRec;
    });
  }

  private adjustStock(input: AnyRec) {
    return this.runInTransaction(() => {
      const product = this.getProductById(String(input.productId ?? ''));
      if (!product) throw new Error('Product not found.');
      const curQty = roundQty(Number(product.stockQty ?? 0));
      const qtyInput = roundQty(Number(input.quantity ?? 0));
      const type = String(input.movementType || 'adjustment');
      const mode = String(input.adjustmentMode || 'add');
      const incomingCost = Number(input.unitCost ?? product.purchasePrice ?? 0);

      let delta = 0;
      if (type === 'opening_stock' || type === 'stock_in') {
        delta = Math.abs(qtyInput);
      } else if (type === 'stock_out' || type === 'damaged') {
        delta = -Math.abs(qtyInput);
      } else if (mode === 'set') {
        delta = roundQty(qtyInput - curQty);
      } else if (mode === 'remove') {
        delta = -Math.abs(qtyInput);
      } else {
        delta = qtyInput;
      }

      const newQty = roundQty(curQty + delta);
      if (newQty < 0) {
        throw new Error(`Stock adjustment would drop "${String(product.name)}" below zero (${curQty} -> ${newQty}). Rolled back.`);
      }

      const newCost = delta > 0 ? calculateWac(curQty, Number(product.purchasePrice ?? 0), delta, incomingCost) : Number(product.purchasePrice ?? 0);
      const updatedProd: AnyRec = {
        ...product,
        stockQty: newQty,
        purchasePrice: newCost,
        updatedAt: nowIso(),
        version: Number(product.version ?? 1) + 1,
      };
      this.saveProductRecord(updatedProd);
      this.enqueueOutbox('products', String(updatedProd.id));

      if (input.batchNumber) {
        this.upsertBatch({
          product: updatedProd,
          batchNumber: String(input.batchNumber),
          expiryDate: String(input.expiryDate ?? ''),
          qtyDelta: delta,
          unitCost: incomingCost,
        });
      }

      const shop = this.getShopById(String(updatedProd.shopId ?? ''));
      const movement = this.appendStockMovement({
        product: updatedProd,
        shopName: String(shop?.name ?? 'Main Shop'),
        movementType: type,
        movementDate: String(input.movementDate || todayIsoDate()),
        qtyChange: delta,
        balanceAfter: newQty,
        unitCost: incomingCost,
        batchNumber: input.batchNumber ? String(input.batchNumber) : undefined,
        reason: String(input.reason || `Manual ${type.replace(/_/g, ' ')}`),
        actorName: String(input.actorName || 'Admin'),
      });
      return { product: updatedProd, movement };
    });
  }

  private transferStock(input: AnyRec) {
    return this.runInTransaction(() => {
      const db = this.requireDb();
      const fromShopId = String(input.fromShopId ?? '');
      const toShopId = String(input.toShopId ?? '');
      if (!fromShopId || !toShopId || fromShopId === toShopId) {
        throw new Error('Source and destination shops must be different.');
      }
      const fromShop = this.getShopById(fromShopId);
      const toShop = this.getShopById(toShopId);
      if (!fromShop || !toShop) throw new Error('Source or destination shop not found.');

      const sourceProd = this.getProductById(String(input.productId ?? ''));
      if (!sourceProd) throw new Error('Source product not found.');
      const qty = roundQty(Number(input.quantity ?? 0));
      if (qty <= 0) throw new Error('Transfer quantity must be greater than zero.');
      const srcQty = roundQty(Number(sourceProd.stockQty ?? 0));
      if (srcQty < qty) {
        throw new Error(`Insufficient stock in ${String(fromShop.name)}. Available: ${srcQty}, Requested: ${qty}.`);
      }

      const unitCost = Number(sourceProd.purchasePrice ?? 0);
      const transferDate = String(input.transferDate || todayIsoDate());
      const profile = this.getBusinessProfileRow();
      const fy = computeFinancialYear(transferDate, Number(profile?.financialYearStartMonth ?? 4));
      const seq = this.nextSequence(`tr_${fy}`);
      const transferNumber = formatTransferRef(String(profile?.invoicePrefix || 'TN'), fy, seq);

      // Deduct source shop product
      const updatedSrc: AnyRec = {
        ...sourceProd,
        stockQty: roundQty(srcQty - qty),
        updatedAt: nowIso(),
        version: Number(sourceProd.version ?? 1) + 1,
      };
      this.saveProductRecord(updatedSrc);
      this.enqueueOutbox('products', String(updatedSrc.id));

      // Find or create destination shop SKU product
      const destRows = parseJsonRows<AnyRec>(
        db.prepare('SELECT payload_json FROM products WHERE shop_id = ? AND is_deleted = 0').all(toShopId)
      );
      let destProd = destRows.find(
        (p) => String(p.sku ?? '').toLowerCase() === String(sourceProd.sku ?? '').toLowerCase()
      );
      if (destProd) {
        const dQty = roundQty(Number(destProd.stockQty ?? 0));
        destProd = {
          ...destProd,
          stockQty: roundQty(dQty + qty),
          purchasePrice: calculateWac(dQty, Number(destProd.purchasePrice ?? unitCost), qty, unitCost),
          updatedAt: nowIso(),
          version: Number(destProd.version ?? 1) + 1,
        };
      } else {
        destProd = {
          ...sourceProd,
          ...baseFields('prd'),
          shopId: toShopId,
          stockQty: qty,
        };
      }
      this.saveProductRecord(destProd);
      this.enqueueOutbox('products', String(destProd.id));

      const transfer = {
        ...baseFields('str'),
        transferNumber,
        fromShopId,
        fromShopName: String(fromShop.name),
        toShopId,
        toShopName: String(toShop.name),
        productId: String(sourceProd.id),
        destinationProductId: String(destProd.id),
        productName: String(sourceProd.name),
        sku: String(sourceProd.sku),
        baseUnit: String(sourceProd.unit ?? 'pcs'),
        quantity: qty,
        unitCost,
        totalValue: fromPaise(mulRateQtyPaise(unitCost, qty)),
        transferDate,
        notes: String(input.notes ?? ''),
        createdBy: String(input.actorName || 'Admin'),
      };
      db.prepare(
        `INSERT INTO stock_transfers (id, transfer_number, from_shop_id, to_shop_id, transfer_date, is_deleted, updated_at, payload_json)
         VALUES (?, ?, ?, ?, ?, 0, ?, ?)`
      ).run(transfer.id, transferNumber, fromShopId, toShopId, transferDate, transfer.updatedAt, JSON.stringify(transfer));

      this.appendStockMovement({
        product: updatedSrc,
        shopName: String(fromShop.name),
        movementType: 'transfer_out',
        movementDate: transferDate,
        qtyChange: -qty,
        balanceAfter: Number(updatedSrc.stockQty),
        unitCost,
        referenceId: transfer.id,
        referenceNumber: transferNumber,
        reason: `Transfer out to ${String(toShop.name)}`,
        actorName: String(input.actorName || 'Admin'),
      });
      this.appendStockMovement({
        product: destProd,
        shopName: String(toShop.name),
        movementType: 'transfer_in',
        movementDate: transferDate,
        qtyChange: qty,
        balanceAfter: Number(destProd.stockQty),
        unitCost,
        referenceId: transfer.id,
        referenceNumber: transferNumber,
        reason: `Transfer in from ${String(fromShop.name)}`,
        actorName: String(input.actorName || 'Admin'),
      });

      this.enqueueOutbox('stock_transfers', transfer.id);
      return transfer;
    });
  }

  private recordCustomerVoucher(input: AnyRec) {
    return this.runInTransaction(() => {
      const db = this.requireDb();
      const idemKey = String(input.idempotencyKey || '').trim();
      if (idemKey) {
        const dup = parseJsonRow<AnyRec>(db.prepare('SELECT payload_json FROM payment_vouchers WHERE idempotency_key = ?').get(idemKey));
        if (dup) throw new Error('Duplicate customer voucher prevented by idempotency key.');
      }

      const customer = parseJsonRow<AnyRec>(
        db.prepare('SELECT payload_json FROM customers WHERE id = ? AND is_deleted = 0').get(String(input.customerId ?? ''))
      );
      if (!customer) throw new Error('Customer not found.');
      const shop = this.getShopById(String(input.shopId ?? ''));
      const amountPaise = toPaise(Number(input.amount ?? 0));
      if (amountPaise <= 0) throw new Error('Voucher amount must be greater than zero.');
      const amount = fromPaise(amountPaise);
      const kind = String(input.kind || 'receipt');
      const voucherDate = String(input.voucherDate || todayIsoDate());
      const profile = this.getBusinessProfileRow();
      const fy = computeFinancialYear(voucherDate, Number(profile?.financialYearStartMonth ?? 4));
      const vCategory: 'receipt' | 'journal' =
        kind === 'receipt' || kind === 'advance_received' ? 'receipt' : 'journal';
      const seq = this.nextSequence(`cv_${vCategory}_${fy}`);
      const voucherNumber = formatVoucherNumber(String(profile?.invoicePrefix || 'TN'), fy, vCategory, seq);

      const voucher = {
        ...baseFields('vch'),
        voucherNumber,
        idempotencyKey: idemKey || makeId('videm'),
        partyType: 'customer',
        partyId: String(customer.id),
        partyName: String(customer.name),
        shopId: String(input.shopId ?? ''),
        shopName: String(shop?.name ?? 'Main Shop'),
        kind,
        amount,
        paymentMethod: String(input.paymentMethod || 'cash'),
        reference: String(input.reference ?? ''),
        voucherDate,
        linkedDocumentId: input.linkedInvoiceId ? String(input.linkedInvoiceId) : undefined,
        notes: String(input.notes ?? ''),
        createdBy: String(input.actorName || 'Admin'),
      };
      db.prepare(
        `INSERT INTO payment_vouchers (id, voucher_number, idempotency_key, party_type, party_id, shop_id, voucher_date, is_deleted, updated_at, payload_json)
         VALUES (?, ?, ?, 'customer', ?, ?, ?, 0, ?, ?)`
      ).run(voucher.id, voucherNumber, voucher.idempotencyKey, voucher.partyId, voucher.shopId, voucherDate, voucher.updatedAt, JSON.stringify(voucher));

      const isDebit = kind === 'debit_note' || kind === 'debit_adjustment';
      const ledgerEntry = this.appendCustomerLedger({
        customerId: voucher.partyId,
        shopId: voucher.shopId,
        invoiceId: voucher.linkedDocumentId,
        referenceNumber: voucherNumber,
        entryType: kind,
        entryDate: voucherDate,
        debit: isDebit ? amount : 0,
        credit: isDebit ? 0 : amount,
        description: String(input.notes || `${kind.replace(/_/g, ' ')} ${voucherNumber}`),
      });

      let updatedInvoice: AnyRec | undefined;
      if (input.linkedInvoiceId && !isDebit) {
        const inv = parseJsonRow<AnyRec>(db.prepare('SELECT payload_json FROM invoices WHERE id = ? AND is_deleted = 0').get(String(input.linkedInvoiceId)));
        if (inv && inv.status === 'finalized') {
          const nextPayments = [
            ...(Array.isArray(inv.payments) ? inv.payments : []),
            { id: voucher.id, amount, method: voucher.paymentMethod, reference: voucher.reference || voucherNumber, date: voucherDate },
          ];
          const totals = { ...(inv.totals as AnyRec) };
          const netPaise = Math.max(0, toPaise(Number(totals.grandTotal ?? 0)) - toPaise(Number(inv.returnedAmount ?? 0)));
          const paidPaise = nextPayments
            .filter((p) => (p as AnyRec).method !== 'credit')
            .reduce((s, p) => s + toPaise(Number((p as AnyRec).amount ?? 0)), 0);
          const balPaise = Math.max(0, netPaise - paidPaise);
          totals.amountPaid = fromPaise(paidPaise);
          totals.balanceDue = fromPaise(balPaise);
          totals.paymentStatus = balPaise === 0 ? 'paid' : paidPaise > 0 ? 'partial' : 'unpaid';
          updatedInvoice = { ...inv, payments: nextPayments, totals, updatedAt: nowIso(), version: Number(inv.version ?? 1) + 1 };
          this.saveInvoiceRow(updatedInvoice);
          this.enqueueOutbox('invoices', String(inv.id));
        }
      }

      this.enqueueOutbox('payment_vouchers', voucher.id);
      return { voucher, ledgerEntry, updatedInvoice };
    });
  }

  private recordSupplierVoucher(input: AnyRec) {
    return this.runInTransaction(() => {
      const db = this.requireDb();
      const idemKey = String(input.idempotencyKey || '').trim();
      if (idemKey) {
        const dup = parseJsonRow<AnyRec>(db.prepare('SELECT payload_json FROM payment_vouchers WHERE idempotency_key = ?').get(idemKey));
        if (dup) throw new Error('Duplicate supplier voucher prevented by idempotency key.');
      }

      const supplier = parseJsonRow<AnyRec>(
        db.prepare('SELECT payload_json FROM suppliers WHERE id = ? AND is_deleted = 0').get(String(input.supplierId ?? ''))
      );
      if (!supplier) throw new Error('Supplier not found.');
      const shop = this.getShopById(String(input.shopId ?? ''));
      const amountPaise = toPaise(Number(input.amount ?? 0));
      if (amountPaise <= 0) throw new Error('Voucher amount must be greater than zero.');
      const amount = fromPaise(amountPaise);
      const kind = String(input.kind || 'payment');
      const voucherDate = String(input.voucherDate || todayIsoDate());
      const profile = this.getBusinessProfileRow();
      const fy = computeFinancialYear(voucherDate, Number(profile?.financialYearStartMonth ?? 4));
      const vCategory: 'payment' | 'journal' =
        kind === 'payment' || kind === 'advance_paid' ? 'payment' : 'journal';
      const seq = this.nextSequence(`sv_${vCategory}_${fy}`);
      const voucherNumber = formatVoucherNumber(String(profile?.invoicePrefix || 'TN'), fy, vCategory, seq);

      const voucher = {
        ...baseFields('vch'),
        voucherNumber,
        idempotencyKey: idemKey || makeId('videm'),
        partyType: 'supplier',
        partyId: String(supplier.id),
        partyName: String(supplier.name),
        shopId: String(input.shopId ?? ''),
        shopName: String(shop?.name ?? 'Main Shop'),
        kind,
        amount,
        paymentMethod: String(input.paymentMethod || 'bank_transfer'),
        reference: String(input.reference ?? ''),
        voucherDate,
        linkedDocumentId: input.linkedPurchaseId ? String(input.linkedPurchaseId) : undefined,
        notes: String(input.notes ?? ''),
        createdBy: String(input.actorName || 'Admin'),
      };
      db.prepare(
        `INSERT INTO payment_vouchers (id, voucher_number, idempotency_key, party_type, party_id, shop_id, voucher_date, is_deleted, updated_at, payload_json)
         VALUES (?, ?, ?, 'supplier', ?, ?, ?, 0, ?, ?)`
      ).run(voucher.id, voucherNumber, voucher.idempotencyKey, voucher.partyId, voucher.shopId, voucherDate, voucher.updatedAt, JSON.stringify(voucher));

      const isCredit = kind === 'credit_note' || kind === 'credit_adjustment';
      const ledgerEntry = this.appendSupplierLedger({
        supplierId: voucher.partyId,
        shopId: voucher.shopId,
        purchaseId: voucher.linkedDocumentId,
        referenceNumber: voucherNumber,
        entryType: kind,
        entryDate: voucherDate,
        debit: isCredit ? 0 : amount,
        credit: isCredit ? amount : 0,
        description: String(input.notes || `${kind.replace(/_/g, ' ')} ${voucherNumber}`),
      });

      let updatedPurchase: AnyRec | undefined;
      if (input.linkedPurchaseId && !isCredit) {
        const pur = parseJsonRow<AnyRec>(db.prepare('SELECT payload_json FROM purchases WHERE id = ? AND is_deleted = 0').get(String(input.linkedPurchaseId)));
        if (pur && pur.status === 'finalized') {
          const nextPayments = [
            ...(Array.isArray(pur.payments) ? pur.payments : []),
            { id: voucher.id, amount, method: voucher.paymentMethod, reference: voucher.reference || voucherNumber, date: voucherDate },
          ];
          const totals = { ...(pur.totals as AnyRec) };
          const netPaise = Math.max(0, toPaise(Number(totals.grandTotal ?? 0)) - toPaise(Number(pur.returnedAmount ?? 0)));
          const paidPaise = nextPayments
            .filter((p) => (p as AnyRec).method !== 'credit')
            .reduce((s, p) => s + toPaise(Number((p as AnyRec).amount ?? 0)), 0);
          const balPaise = Math.max(0, netPaise - paidPaise);
          totals.amountPaid = fromPaise(paidPaise);
          totals.balanceDue = fromPaise(balPaise);
          totals.paymentStatus = balPaise === 0 ? 'paid' : paidPaise > 0 ? 'partial' : 'unpaid';
          updatedPurchase = { ...pur, payments: nextPayments, totals, updatedAt: nowIso(), version: Number(pur.version ?? 1) + 1 };
          this.savePurchaseRow(updatedPurchase);
          this.enqueueOutbox('purchases', String(pur.id));
        }
      }

      this.enqueueOutbox('payment_vouchers', voucher.id);
      return { voucher, ledgerEntry, updatedPurchase };
    });
  }

  private createAccountingEntry(input: AnyRec) {
    return this.runInTransaction(() => {
      const db = this.requireDb();
      const amountPaise = toPaise(Number(input.amount ?? 0));
      if (amountPaise <= 0) throw new Error('Accounting entry amount must be greater than zero.');
      const entryKind: 'expense' | 'other_income' =
        input.entryKind === 'other_income' ? 'other_income' : 'expense';
      const entryDate = String(input.entryDate || todayIsoDate());
      const profile = this.getBusinessProfileRow();
      const fy = computeFinancialYear(entryDate, Number(profile?.financialYearStartMonth ?? 4));
      const seq = this.nextSequence(`acc_${entryKind}_${fy}`);
      const entryNumber = formatAccountingNumber(String(profile?.invoicePrefix || 'TN'), fy, entryKind, seq);
      const shop = this.getShopById(String(input.shopId ?? ''));

      const entry = {
        ...baseFields('acc'),
        entryNumber,
        entryKind,
        category: String(input.category || (entryKind === 'expense' ? 'Other Expenses' : 'Other Income')),
        shopId: String(input.shopId ?? ''),
        shopName: String(shop?.name ?? 'Main Shop'),
        amount: fromPaise(amountPaise),
        paymentMethod: String(input.paymentMethod || 'cash'),
        entryDate,
        reference: String(input.reference ?? ''),
        partyOrVendor: String(input.partyOrVendor ?? ''),
        notes: String(input.notes ?? ''),
        createdBy: String(input.actorName || 'Admin'),
      };
      db.prepare(
        `INSERT INTO accounting_entries (id, entry_number, entry_kind, shop_id, entry_date, is_deleted, updated_at, payload_json)
         VALUES (?, ?, ?, ?, ?, 0, ?, ?)`
      ).run(entry.id, entryNumber, entryKind, entry.shopId, entryDate, entry.updatedAt, JSON.stringify(entry));
      this.enqueueOutbox('accounting_entries', entry.id);
      return entry;
    });
  }

  private saveCustomRole(input: AnyRec) {
    return this.runInTransaction(() => {
      const db = this.requireDb();
      const id = input.id ? String(input.id) : makeId('role');
      const existing = parseJsonRow<AnyRec>(db.prepare('SELECT payload_json FROM custom_roles WHERE id = ?').get(id));
      const rec = {
        ...(existing ?? baseFields('role')),
        id,
        name: String(input.name ?? '').trim(),
        description: String(input.description ?? ''),
        permissions: Array.isArray(input.permissions) ? input.permissions : [],
        isSystem: Boolean(existing?.isSystem),
        isDeleted: false,
        updatedAt: nowIso(),
        version: existing ? Number(existing.version ?? 1) + 1 : 1,
      };
      db.prepare(
        `INSERT INTO custom_roles (id, name, is_deleted, updated_at, payload_json)
         VALUES (?, ?, 0, ?, ?)
         ON CONFLICT(id) DO UPDATE SET name = excluded.name, is_deleted = 0, updated_at = excluded.updated_at, payload_json = excluded.payload_json`
      ).run(id, rec.name, rec.updatedAt, JSON.stringify(rec));
      this.enqueueOutbox('custom_roles', id);
      return rec;
    });
  }

  private createApprovalRequest(input: AnyRec) {
    const db = this.requireDb();
    const seq = this.nextSequence(`apr_${computeFinancialYear(todayIsoDate())}`);
    const req = {
      id: makeId('apr'),
      requestNumber: `APR-${pad4(seq)}`,
      status: 'pending',
      createdAt: nowIso(),
      ...input,
    };
    db.prepare(
      'INSERT INTO approval_requests (id, request_number, status, created_at, payload_json) VALUES (?, ?, ?, ?, ?)'
    ).run(req.id, req.requestNumber, req.status, req.createdAt, JSON.stringify(req));
    return req;
  }

  private resolveApprovalRequest(data: AnyRec) {
    const db = this.requireDb();
    const id = String(data.id ?? '');
    const existing = parseJsonRow<AnyRec>(db.prepare('SELECT payload_json FROM approval_requests WHERE id = ?').get(id));
    if (!existing) throw new Error('Approval request not found.');
    const updated = {
      ...existing,
      status: String(data.status),
      reviewedByName: String(data.reviewedByName ?? 'Admin'),
      reviewNotes: data.reviewNotes ? String(data.reviewNotes) : undefined,
      reviewedAt: nowIso(),
    };
    db.prepare('UPDATE approval_requests SET status = ?, payload_json = ? WHERE id = ?').run(
      updated.status, JSON.stringify(updated), id
    );
    return updated;
  }

  // -------------------------------------------------------------------------
  // Helpers, Stats, Full Backup & Restore
  // -------------------------------------------------------------------------

  private insertSimpleRecord(
    table: string,
    prefix: string,
    data: AnyRec,
    colsBuilder: (rec: AnyRec) => [string, string, unknown[]]
  ) {
    const db = this.requireDb();
    const record: AnyRec = { ...baseFields(prefix), ...data };
    const [extraCols, extraPlaceholders, extraVals] = colsBuilder(record);
    db.prepare(
      `INSERT INTO ${table} (id, ${extraCols}, updated_at, payload_json) VALUES (?, ${extraPlaceholders}, ?, ?)`
    ).run(String(record.id), ...extraVals, String(record.updatedAt), JSON.stringify(record));
    this.enqueueOutbox(table, String(record.id));
    return record;
  }

  private updateSimpleRecord(table: string, id: string, patch: AnyRec) {
    const db = this.requireDb();
    const existing = parseJsonRow<AnyRec>(db.prepare(`SELECT payload_json FROM ${table} WHERE id = ?`).get(id));
    if (!existing) throw new Error(`Record ${id} not found in ${table}.`);
    const updated = { ...existing, ...patch, updatedAt: nowIso(), version: Number(existing.version ?? 1) + 1 };
    db.prepare(`UPDATE ${table} SET updated_at = ?, payload_json = ? WHERE id = ?`).run(
      String(updated.updatedAt), JSON.stringify(updated), id
    );
    this.enqueueOutbox(table, id);
    return updated;
  }

  private softDelete(table: string, id: string) {
    this.requireDb().prepare(`UPDATE ${table} SET is_deleted = 1, updated_at = ? WHERE id = ?`).run(nowIso(), id);
    this.enqueueOutbox(table, id, 'delete');
  }

  private countTable(table: string, softDeletable = true): number {
    const sql = softDeletable
      ? `SELECT COUNT(*) AS cnt FROM ${table} WHERE is_deleted = 0`
      : `SELECT COUNT(*) AS cnt FROM ${table}`;
    return Number(this.requireDb().prepare(sql).get()?.cnt ?? 0);
  }

  private computeStats() {
    return {
      adapterName: 'ElectronSQLiteAdapter',
      storageEngine: 'SQLite (Electron)',
      schemaVersion: SQLITE_SCHEMA_VERSION,
      usersCount: this.countTable('users'),
      shopsCount: this.countTable('shops'),
      productsCount: this.countTable('products'),
      customersCount: this.countTable('customers'),
      suppliersCount: this.countTable('suppliers'),
      invoicesCount: this.countTable('invoices'),
      salesReturnsCount: this.countTable('sales_returns'),
      ledgerEntriesCount: this.countTable('customer_ledger'),
      purchasesCount: this.countTable('purchases'),
      purchaseReturnsCount: this.countTable('purchase_returns'),
      supplierLedgerCount: this.countTable('supplier_ledger'),
      stockMovementsCount: this.countTable('stock_movements'),
      stockBatchesCount: this.countTable('stock_batches'),
      stockTransfersCount: this.countTable('stock_transfers'),
      paymentVouchersCount: this.countTable('payment_vouchers'),
      accountingEntriesCount: this.countTable('accounting_entries'),
      customRolesCount: this.countTable('custom_roles'),
      securityLogsCount: this.countTable('security_logs', false),
      approvalRequestsCount: this.countTable('approval_requests', false),
      syncOperationsCount: this.countTable('sync_operations', false),
      syncConflictsCount: this.countTable('sync_conflicts', false),
      devicesCount: this.countTable('devices', false),
      cloudBackupsCount: this.countTable('backup_metadata', false),
      pendingSyncCount: Number(this.requireDb().prepare('SELECT COUNT(*) AS cnt FROM sync_outbox WHERE synced = 0').get()?.cnt ?? 0),
      lastUpdatedAt: nowIso(),
    };
  }

  private exportBackup() {
    const db = this.requireDb();
    return {
      format: 'tradenova-erp-backup',
      schemaVersion: SQLITE_SCHEMA_VERSION,
      exportedAt: nowIso(),
      businessProfile: this.getBusinessProfileRow(),
      shops: parseJsonRows(db.prepare('SELECT payload_json FROM shops WHERE is_deleted = 0').all()),
      products: parseJsonRows(db.prepare('SELECT payload_json FROM products WHERE is_deleted = 0').all()),
      customers: parseJsonRows(db.prepare('SELECT payload_json FROM customers WHERE is_deleted = 0').all()),
      suppliers: parseJsonRows(db.prepare('SELECT payload_json FROM suppliers WHERE is_deleted = 0').all()),
      invoices: parseJsonRows(db.prepare('SELECT payload_json FROM invoices WHERE is_deleted = 0').all()),
      customerLedger: parseJsonRows(db.prepare('SELECT payload_json FROM customer_ledger WHERE is_deleted = 0').all()),
      invoiceAudit: parseJsonRows(db.prepare('SELECT payload_json FROM invoice_audit').all()),
      salesReturns: parseJsonRows(db.prepare('SELECT payload_json FROM sales_returns WHERE is_deleted = 0').all()),
      invoiceCounters: db.prepare('SELECT id, last_sequence AS lastSequence, updated_at AS updatedAt FROM invoice_counters').all(),
      purchases: parseJsonRows(db.prepare('SELECT payload_json FROM purchases WHERE is_deleted = 0').all()),
      purchaseReturns: parseJsonRows(db.prepare('SELECT payload_json FROM purchase_returns WHERE is_deleted = 0').all()),
      supplierLedger: parseJsonRows(db.prepare('SELECT payload_json FROM supplier_ledger WHERE is_deleted = 0').all()),
      stockMovements: parseJsonRows(db.prepare('SELECT payload_json FROM stock_movements WHERE is_deleted = 0').all()),
      stockBatches: parseJsonRows(db.prepare('SELECT payload_json FROM stock_batches WHERE is_deleted = 0').all()),
      stockTransfers: parseJsonRows(db.prepare('SELECT payload_json FROM stock_transfers WHERE is_deleted = 0').all()),
      paymentVouchers: parseJsonRows(db.prepare('SELECT payload_json FROM payment_vouchers WHERE is_deleted = 0').all()),
      accountingEntries: parseJsonRows(db.prepare('SELECT payload_json FROM accounting_entries WHERE is_deleted = 0').all()),
      customRoles: parseJsonRows(db.prepare('SELECT payload_json FROM custom_roles WHERE is_deleted = 0').all()),
      securityLogs: parseJsonRows(db.prepare('SELECT payload_json FROM security_logs').all()),
      approvalRequests: parseJsonRows(db.prepare('SELECT payload_json FROM approval_requests').all()),
    };
  }

  private importBackup(payload: AnyRec) {
    if (payload.format !== 'tradenova-erp-backup') {
      throw new Error('Invalid TradeNova ERP backup JSON file.');
    }
    const db = this.requireDb();
    this.runInTransaction(() => {
      if (payload.businessProfile && typeof payload.businessProfile === 'object') {
        const bp = payload.businessProfile as AnyRec;
        db.prepare('DELETE FROM business_profile').run();
        db.prepare('INSERT INTO business_profile (id, setup_completed, updated_at, payload_json) VALUES (?, ?, ?, ?)').run(
          String(bp.id ?? 'primary_business'), bp.setupCompleted ? 1 : 0, String(bp.updatedAt ?? nowIso()), JSON.stringify(bp)
        );
      }
      const restore = (table: string, items: unknown, fn: (item: AnyRec) => void) => {
        if (!Array.isArray(items)) return;
        db.prepare(`DELETE FROM ${table}`).run();
        for (const raw of items) if (raw && typeof raw === 'object') fn(raw as AnyRec);
      };

      restore('shops', payload.shops, (s) => db.prepare('INSERT INTO shops (id, code, is_primary, is_active, is_deleted, updated_at, payload_json) VALUES (?, ?, ?, ?, 0, ?, ?)').run(String(s.id), String(s.code ?? ''), s.isPrimary ? 1 : 0, s.isActive !== false ? 1 : 0, String(s.updatedAt ?? nowIso()), JSON.stringify(s)));
      restore('products', payload.products, (p) => this.saveProductRecord({ ...p, isDeleted: false }));
      restore('customers', payload.customers, (c) => db.prepare('INSERT INTO customers (id, name, phone, shop_id, is_deleted, updated_at, payload_json) VALUES (?, ?, ?, ?, 0, ?, ?)').run(String(c.id), String(c.name ?? ''), String(c.phone ?? ''), String(c.shopId ?? ''), String(c.updatedAt ?? nowIso()), JSON.stringify(c)));
      restore('suppliers', payload.suppliers, (s) => db.prepare('INSERT INTO suppliers (id, name, phone, shop_id, is_deleted, updated_at, payload_json) VALUES (?, ?, ?, ?, 0, ?, ?)').run(String(s.id), String(s.name ?? ''), String(s.phone ?? ''), String(s.shopId ?? ''), String(s.updatedAt ?? nowIso()), JSON.stringify(s)));
      restore('invoices', payload.invoices, (inv) => this.saveInvoiceRow({ ...inv, isDeleted: false }));
      restore('purchases', payload.purchases, (pur) => this.savePurchaseRow({ ...pur, isDeleted: false }));
      restore('sales_returns', payload.salesReturns, (r) => db.prepare('INSERT INTO sales_returns (id, return_number, original_invoice_id, shop_id, customer_id, return_date, is_deleted, updated_at, payload_json) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)').run(String(r.id), String(r.returnNumber), String(r.originalInvoiceId), String(r.shopId ?? ''), r.customerId ? String(r.customerId) : null, String(r.returnDate), String(r.updatedAt ?? nowIso()), JSON.stringify(r)));
      restore('purchase_returns', payload.purchaseReturns, (r) => db.prepare('INSERT INTO purchase_returns (id, return_number, original_purchase_id, supplier_id, shop_id, return_date, is_deleted, updated_at, payload_json) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)').run(String(r.id), String(r.returnNumber), String(r.originalPurchaseId), r.supplierId ? String(r.supplierId) : null, String(r.shopId ?? ''), String(r.returnDate), String(r.updatedAt ?? nowIso()), JSON.stringify(r)));
      restore('customer_ledger', payload.customerLedger, (l) => db.prepare('INSERT INTO customer_ledger (id, customer_id, shop_id, invoice_id, reference_number, entry_date, is_deleted, updated_at, payload_json) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)').run(String(l.id), String(l.customerId), String(l.shopId ?? ''), l.invoiceId ? String(l.invoiceId) : null, String(l.referenceNumber ?? ''), String(l.entryDate), String(l.updatedAt ?? nowIso()), JSON.stringify(l)));
      restore('supplier_ledger', payload.supplierLedger, (l) => db.prepare('INSERT INTO supplier_ledger (id, supplier_id, shop_id, purchase_id, entry_date, is_deleted, updated_at, payload_json) VALUES (?, ?, ?, ?, ?, 0, ?, ?)').run(String(l.id), String(l.supplierId), String(l.shopId ?? ''), l.purchaseId ? String(l.purchaseId) : null, String(l.entryDate), String(l.updatedAt ?? nowIso()), JSON.stringify(l)));
      restore('invoice_audit', payload.invoiceAudit, (a) => db.prepare('INSERT INTO invoice_audit (id, invoice_id, timestamp, payload_json) VALUES (?, ?, ?, ?)').run(String(a.id), String(a.invoiceId), String(a.timestamp), JSON.stringify(a)));
      restore('invoice_counters', payload.invoiceCounters, (c) => db.prepare('INSERT INTO invoice_counters (id, last_sequence, updated_at) VALUES (?, ?, ?)').run(String(c.id), Number(c.lastSequence ?? 0), String(c.updatedAt ?? nowIso())));
      restore('stock_movements', payload.stockMovements, (m) => db.prepare('INSERT INTO stock_movements (id, product_id, shop_id, movement_date, is_deleted, updated_at, payload_json) VALUES (?, ?, ?, ?, 0, ?, ?)').run(String(m.id), String(m.productId), String(m.shopId ?? ''), String(m.movementDate), String(m.updatedAt ?? nowIso()), JSON.stringify(m)));
      restore('stock_batches', payload.stockBatches, (b) => db.prepare('INSERT INTO stock_batches (id, product_id, shop_id, expiry_date, is_deleted, updated_at, payload_json) VALUES (?, ?, ?, ?, 0, ?, ?)').run(String(b.id), String(b.productId), String(b.shopId ?? ''), String(b.expiryDate ?? ''), String(b.updatedAt ?? nowIso()), JSON.stringify(b)));
      restore('stock_transfers', payload.stockTransfers, (t) => db.prepare('INSERT INTO stock_transfers (id, transfer_number, from_shop_id, to_shop_id, transfer_date, is_deleted, updated_at, payload_json) VALUES (?, ?, ?, ?, ?, 0, ?, ?)').run(String(t.id), String(t.transferNumber), String(t.fromShopId), String(t.toShopId), String(t.transferDate), String(t.updatedAt ?? nowIso()), JSON.stringify(t)));
      restore('payment_vouchers', payload.paymentVouchers, (v) => db.prepare('INSERT INTO payment_vouchers (id, voucher_number, idempotency_key, party_type, party_id, shop_id, voucher_date, is_deleted, updated_at, payload_json) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)').run(String(v.id), String(v.voucherNumber), String(v.idempotencyKey ?? makeId('videm')), String(v.partyType), String(v.partyId), String(v.shopId ?? ''), String(v.voucherDate), String(v.updatedAt ?? nowIso()), JSON.stringify(v)));
      restore('accounting_entries', payload.accountingEntries, (e) => db.prepare('INSERT INTO accounting_entries (id, entry_number, entry_kind, shop_id, entry_date, is_deleted, updated_at, payload_json) VALUES (?, ?, ?, ?, ?, 0, ?, ?)').run(String(e.id), String(e.entryNumber), String(e.entryKind), String(e.shopId ?? ''), String(e.entryDate), String(e.updatedAt ?? nowIso()), JSON.stringify(e)));
      restore('custom_roles', payload.customRoles, (r) => db.prepare('INSERT INTO custom_roles (id, name, is_deleted, updated_at, payload_json) VALUES (?, ?, 0, ?, ?)').run(String(r.id), String(r.name), String(r.updatedAt ?? nowIso()), JSON.stringify(r)));
      restore('security_logs', payload.securityLogs, (l) => db.prepare('INSERT INTO security_logs (id, event_type, severity, timestamp, payload_json) VALUES (?, ?, ?, ?, ?)').run(String(l.id), String(l.eventType), String(l.severity), String(l.timestamp), JSON.stringify(l)));
      restore('approval_requests', payload.approvalRequests, (a) => db.prepare('INSERT INTO approval_requests (id, request_number, status, created_at, payload_json) VALUES (?, ?, ?, ?, ?)').run(String(a.id), String(a.requestNumber), String(a.status), String(a.createdAt), JSON.stringify(a)));
    });
  }

  private resetAllData() {
    const db = this.requireDb();
    const tables = [
      'users', 'business_profile', 'shops', 'products', 'customers', 'suppliers',
      'invoices', 'customer_ledger', 'invoice_audit', 'sales_returns', 'invoice_counters',
      'purchases', 'purchase_returns', 'supplier_ledger', 'stock_movements', 'stock_batches',
      'stock_transfers', 'payment_vouchers', 'accounting_entries', 'custom_roles',
      'security_logs', 'approval_requests', 'sync_operations', 'sync_conflicts',
      'sync_logs', 'devices', 'backup_metadata', 'sync_outbox',
    ];
    this.runInTransaction(() => {
      for (const t of tables) db.prepare(`DELETE FROM ${t}`).run();
    });
  }
}

// Helper for Node.js computeDueDate parity export if needed by diagnostics
export { computeDueDate };
