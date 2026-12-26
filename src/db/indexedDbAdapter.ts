import type {
  AccountingEntry,
  AccountingEntryKind,
  AdminUser,
  ApprovalRequest,
  BusinessProfile,
  CloudBackupMetadata,
  Customer,
  CustomerLedgerEntry,
  DatabaseBackupPayload,
  DatabaseStats,
  Invoice,
  InvoiceAuditEntry,
  InvoiceCounter,
  InvoiceMode,
  InvoicePayment,
  PaymentVoucher,
  Product,
  PurchaseInvoice,
  PurchaseLineCalculated,
  PurchaseReturn,
  RegisteredDevice,
  RoleDefinition,
  SalesReturn,
  SecurityLogEntry,
  Shop,
  StockBatch,
  StockMovement,
  StockTransfer,
  Supplier,
  SupplierLedgerEntry,
  SyncConflictRecord,
  SyncLogEntry,
  SyncOperationRecord,
  SyncOutboxItem,
} from '@/src/types/erp';
import { generateId } from '@/src/lib/crypto';
import {
  calculateInvoice,
  computeFinancialYear,
  computeInvoiceBalanceSummary,
  formatInvoiceNumber,
  formatReturnNumber,
  fromPaise,
  toPaise,
} from '@/src/lib/billingMath';
import {
  calculateWeightedAverageCost,
  formatPurchaseRef,
  formatPurchaseReturnRef,
  formatTransferRef,
  roundQty,
} from '@/src/lib/inventoryMath';
import { formatVoucherNumber } from '@/src/lib/khataMath';
import type {
  AccountingEntryInput,
  AppendSecurityLogInput,
  BulkProductImportResult,
  BusinessProfileInput,
  CreateAdminUserInput,
  CreateApprovalRequestInput,
  CsvProductImportRow,
  CustomerInput,
  CustomerVoucherInput,
  DatabaseAdapter,
  InvoiceSubmissionInput,
  ProductInput,
  PurchaseReturnInput,
  PurchaseSubmissionInput,
  SalesReturnInput,
  SaveCustomRoleInput,
  ShopInput,
  StockAdjustmentInput,
  StockTransferInput,
  SupplierInput,
  SupplierVoucherInput,
} from './databaseAdapter';

const DB_NAME = 'tradenova_erp_db';
const DB_VERSION = 7; // Phase 8 non-destructive schema migration (preserves all v1–v6 stores)
const PROFILE_ID = 'primary_business_profile';

const STORES = {
  users: 'users',
  businessProfile: 'business_profile',
  shops: 'shops',
  products: 'products',
  customers: 'customers',
  suppliers: 'suppliers',
  syncOutbox: 'sync_outbox',
  // Phase 2 stores
  invoices: 'invoices',
  customerLedger: 'customer_ledger',
  invoiceAudit: 'invoice_audit',
  salesReturns: 'sales_returns',
  invoiceCounters: 'invoice_counters',
  // Phase 3 stores
  purchases: 'purchases',
  purchaseReturns: 'purchase_returns',
  supplierLedger: 'supplier_ledger',
  stockMovements: 'stock_movements',
  stockBatches: 'stock_batches',
  stockTransfers: 'stock_transfers',
  // Phase 4 stores
  paymentVouchers: 'payment_vouchers',
  // Phase 6 stores
  accountingEntries: 'accounting_entries',
  // Phase 7 stores
  customRoles: 'custom_roles',
  securityLogs: 'security_logs',
  approvalRequests: 'approval_requests',
  // Phase 8 stores
  syncOperations: 'sync_operations',
  syncConflicts: 'sync_conflicts',
  syncLogs: 'sync_logs',
  devices: 'devices',
  backupMetadata: 'backup_metadata',
} as const;

type StoreName = (typeof STORES)[keyof typeof STORES];

function reqToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed.'));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed.'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction was aborted.'));
  });
}

function nowIso(): string {
  return new Date().toISOString();
}

function counterKey(
  prefix: string,
  fy: string,
  mode:
    | InvoiceMode
    | 'return'
    | 'purchase'
    | 'purchase_return'
    | 'transfer'
    | 'voucher_receipt'
    | 'voucher_payment'
    | 'voucher_journal'
    | 'expense_entry'
    | 'income_entry'
    | 'approval_request'
): string {
  const cleanPrefix = (prefix || 'TN').trim().toUpperCase().replace(/[^A-Z0-9-]/g, '') || 'TN';
  return `${cleanPrefix}__${fy}__${mode}`;
}

export class IndexedDBAdapter implements DatabaseAdapter {
  readonly adapterName = 'IndexedDB Browser Adapter';
  readonly storageEngine = 'IndexedDB' as const;
  readonly schemaVersion = DB_VERSION;

  private db: IDBDatabase | null = null;
  private initPromise: Promise<void> | null = null;

  async initialize(): Promise<void> {
    if (this.db) return;
    if (this.initPromise) return this.initPromise;

    this.initPromise = new Promise<void>((resolve, reject) => {
      if (typeof window === 'undefined' || !('indexedDB' in window) || !window.indexedDB) {
        reject(
          new Error(
            'IndexedDB is not supported or is disabled in this browser. Enable browser storage to use TradeNova ERP.'
          )
        );
        return;
      }

      const openReq = window.indexedDB.open(DB_NAME, DB_VERSION);

      openReq.onupgradeneeded = () => {
        const db = openReq.result;

        // Phase 1 stores (preserved intact on v1 -> v2 upgrade)
        if (!db.objectStoreNames.contains(STORES.users)) {
          const store = db.createObjectStore(STORES.users, { keyPath: 'id' });
          store.createIndex('email', 'email', { unique: true });
        }

        if (!db.objectStoreNames.contains(STORES.businessProfile)) {
          db.createObjectStore(STORES.businessProfile, { keyPath: 'id' });
        }

        if (!db.objectStoreNames.contains(STORES.shops)) {
          const store = db.createObjectStore(STORES.shops, { keyPath: 'id' });
          store.createIndex('code', 'code', { unique: false });
          store.createIndex('isPrimary', 'isPrimary', { unique: false });
        }

        if (!db.objectStoreNames.contains(STORES.products)) {
          const store = db.createObjectStore(STORES.products, { keyPath: 'id' });
          store.createIndex('sku', 'sku', { unique: false });
          store.createIndex('category', 'category', { unique: false });
          store.createIndex('shopId', 'shopId', { unique: false });
        }

        if (!db.objectStoreNames.contains(STORES.customers)) {
          const store = db.createObjectStore(STORES.customers, { keyPath: 'id' });
          store.createIndex('shopId', 'shopId', { unique: false });
          store.createIndex('phone', 'phone', { unique: false });
        }

        if (!db.objectStoreNames.contains(STORES.suppliers)) {
          const store = db.createObjectStore(STORES.suppliers, { keyPath: 'id' });
          store.createIndex('shopId', 'shopId', { unique: false });
          store.createIndex('phone', 'phone', { unique: false });
        }

        if (!db.objectStoreNames.contains(STORES.syncOutbox)) {
          const store = db.createObjectStore(STORES.syncOutbox, { keyPath: 'id' });
          store.createIndex('synced', 'synced', { unique: false });
          store.createIndex('entityType', 'entityType', { unique: false });
        }

        // Phase 2 stores
        if (!db.objectStoreNames.contains(STORES.invoices)) {
          const store = db.createObjectStore(STORES.invoices, { keyPath: 'id' });
          store.createIndex('invoiceNumber', 'invoiceNumber', { unique: true });
          store.createIndex('idempotencyKey', 'idempotencyKey', { unique: false });
          store.createIndex('shopId', 'shopId', { unique: false });
          store.createIndex('customerId', 'customerId', { unique: false });
          store.createIndex('status', 'status', { unique: false });
          store.createIndex('invoiceDate', 'invoiceDate', { unique: false });
        }

        if (!db.objectStoreNames.contains(STORES.customerLedger)) {
          const store = db.createObjectStore(STORES.customerLedger, { keyPath: 'id' });
          store.createIndex('customerId', 'customerId', { unique: false });
          store.createIndex('invoiceId', 'invoiceId', { unique: false });
          store.createIndex('shopId', 'shopId', { unique: false });
          store.createIndex('entryDate', 'entryDate', { unique: false });
        }

        if (!db.objectStoreNames.contains(STORES.invoiceAudit)) {
          const store = db.createObjectStore(STORES.invoiceAudit, { keyPath: 'id' });
          store.createIndex('invoiceId', 'invoiceId', { unique: false });
          store.createIndex('timestamp', 'timestamp', { unique: false });
        }

        if (!db.objectStoreNames.contains(STORES.salesReturns)) {
          const store = db.createObjectStore(STORES.salesReturns, { keyPath: 'id' });
          store.createIndex('returnNumber', 'returnNumber', { unique: true });
          store.createIndex('originalInvoiceId', 'originalInvoiceId', { unique: false });
          store.createIndex('customerId', 'customerId', { unique: false });
          store.createIndex('shopId', 'shopId', { unique: false });
        }

        if (!db.objectStoreNames.contains(STORES.invoiceCounters)) {
          db.createObjectStore(STORES.invoiceCounters, { keyPath: 'id' });
        }

        // Phase 3 stores (preserved intact on future migrations; v1/v2 data untouched)
        if (!db.objectStoreNames.contains(STORES.purchases)) {
          const store = db.createObjectStore(STORES.purchases, { keyPath: 'id' });
          store.createIndex('purchaseRef', 'purchaseRef', { unique: true });
          store.createIndex('idempotencyKey', 'idempotencyKey', { unique: false });
          store.createIndex('supplierId', 'supplierId', { unique: false });
          store.createIndex('shopId', 'shopId', { unique: false });
          store.createIndex('status', 'status', { unique: false });
          store.createIndex('purchaseDate', 'purchaseDate', { unique: false });
        }

        if (!db.objectStoreNames.contains(STORES.purchaseReturns)) {
          const store = db.createObjectStore(STORES.purchaseReturns, { keyPath: 'id' });
          store.createIndex('returnNumber', 'returnNumber', { unique: true });
          store.createIndex('originalPurchaseId', 'originalPurchaseId', { unique: false });
          store.createIndex('supplierId', 'supplierId', { unique: false });
          store.createIndex('shopId', 'shopId', { unique: false });
        }

        if (!db.objectStoreNames.contains(STORES.supplierLedger)) {
          const store = db.createObjectStore(STORES.supplierLedger, { keyPath: 'id' });
          store.createIndex('supplierId', 'supplierId', { unique: false });
          store.createIndex('purchaseId', 'purchaseId', { unique: false });
          store.createIndex('shopId', 'shopId', { unique: false });
          store.createIndex('entryDate', 'entryDate', { unique: false });
        }

        if (!db.objectStoreNames.contains(STORES.stockMovements)) {
          const store = db.createObjectStore(STORES.stockMovements, { keyPath: 'id' });
          store.createIndex('productId', 'productId', { unique: false });
          store.createIndex('shopId', 'shopId', { unique: false });
          store.createIndex('movementType', 'movementType', { unique: false });
          store.createIndex('movementDate', 'movementDate', { unique: false });
          store.createIndex('referenceId', 'referenceId', { unique: false });
        }

        if (!db.objectStoreNames.contains(STORES.stockBatches)) {
          const store = db.createObjectStore(STORES.stockBatches, { keyPath: 'id' });
          store.createIndex('productId', 'productId', { unique: false });
          store.createIndex('shopId', 'shopId', { unique: false });
          store.createIndex('batchNumber', 'batchNumber', { unique: false });
          store.createIndex('expiryDate', 'expiryDate', { unique: false });
        }

        if (!db.objectStoreNames.contains(STORES.stockTransfers)) {
          const store = db.createObjectStore(STORES.stockTransfers, { keyPath: 'id' });
          store.createIndex('transferNumber', 'transferNumber', { unique: true });
          store.createIndex('fromShopId', 'fromShopId', { unique: false });
          store.createIndex('toShopId', 'toShopId', { unique: false });
          store.createIndex('productId', 'productId', { unique: false });
        }

        // Phase 4 stores (non-destructive upgrade; all v1/v2/v3 data preserved intact)
        if (!db.objectStoreNames.contains(STORES.paymentVouchers)) {
          const store = db.createObjectStore(STORES.paymentVouchers, { keyPath: 'id' });
          store.createIndex('voucherNumber', 'voucherNumber', { unique: true });
          store.createIndex('idempotencyKey', 'idempotencyKey', { unique: false });
          store.createIndex('partyType', 'partyType', { unique: false });
          store.createIndex('partyId', 'partyId', { unique: false });
          store.createIndex('shopId', 'shopId', { unique: false });
          store.createIndex('voucherDate', 'voucherDate', { unique: false });
          store.createIndex('kind', 'kind', { unique: false });
        }

        // Phase 6 stores (non-destructive upgrade; all v1–v4 data preserved intact)
        if (!db.objectStoreNames.contains(STORES.accountingEntries)) {
          const store = db.createObjectStore(STORES.accountingEntries, { keyPath: 'id' });
          store.createIndex('entryNumber', 'entryNumber', { unique: true });
          store.createIndex('entryKind', 'entryKind', { unique: false });
          store.createIndex('category', 'category', { unique: false });
          store.createIndex('shopId', 'shopId', { unique: false });
          store.createIndex('entryDate', 'entryDate', { unique: false });
        }

        // Phase 7 stores (non-destructive upgrade; all v1–v5 data preserved intact)
        if (!db.objectStoreNames.contains(STORES.customRoles)) {
          const store = db.createObjectStore(STORES.customRoles, { keyPath: 'id' });
          store.createIndex('name', 'name', { unique: false });
        }

        if (!db.objectStoreNames.contains(STORES.securityLogs)) {
          const store = db.createObjectStore(STORES.securityLogs, { keyPath: 'id' });
          store.createIndex('eventType', 'eventType', { unique: false });
          store.createIndex('userId', 'userId', { unique: false });
          store.createIndex('timestamp', 'timestamp', { unique: false });
          store.createIndex('severity', 'severity', { unique: false });
        }

        if (!db.objectStoreNames.contains(STORES.approvalRequests)) {
          const store = db.createObjectStore(STORES.approvalRequests, { keyPath: 'id' });
          store.createIndex('status', 'status', { unique: false });
          store.createIndex('requestType', 'requestType', { unique: false });
          store.createIndex('shopId', 'shopId', { unique: false });
          store.createIndex('createdAt', 'createdAt', { unique: false });
        }

        // Phase 8 stores (non-destructive upgrade; all v1–v6 data preserved intact)
        if (!db.objectStoreNames.contains(STORES.syncOperations)) {
          const store = db.createObjectStore(STORES.syncOperations, { keyPath: 'operationId' });
          store.createIndex('syncStatus', 'syncStatus', { unique: false });
          store.createIndex('idempotencyKey', 'idempotencyKey', { unique: false });
          store.createIndex('localTimestamp', 'localTimestamp', { unique: false });
        }

        if (!db.objectStoreNames.contains(STORES.syncConflicts)) {
          const store = db.createObjectStore(STORES.syncConflicts, { keyPath: 'id' });
          store.createIndex('status', 'status', { unique: false });
          store.createIndex('category', 'category', { unique: false });
        }

        if (!db.objectStoreNames.contains(STORES.syncLogs)) {
          const store = db.createObjectStore(STORES.syncLogs, { keyPath: 'id' });
          store.createIndex('timestamp', 'timestamp', { unique: false });
          store.createIndex('level', 'level', { unique: false });
        }

        if (!db.objectStoreNames.contains(STORES.devices)) {
          const store = db.createObjectStore(STORES.devices, { keyPath: 'deviceId' });
          store.createIndex('status', 'status', { unique: false });
        }

        if (!db.objectStoreNames.contains(STORES.backupMetadata)) {
          const store = db.createObjectStore(STORES.backupMetadata, { keyPath: 'id' });
          store.createIndex('createdAt', 'createdAt', { unique: false });
        }
      };

      openReq.onsuccess = () => {
        this.db = openReq.result;
        this.db.onversionchange = () => {
          this.db?.close();
          this.db = null;
          this.initPromise = null;
        };
        resolve();
      };

      openReq.onerror = () => {
        this.initPromise = null;
        reject(openReq.error ?? new Error('Failed to open local IndexedDB database.'));
      };

      openReq.onblocked = () => {
        this.initPromise = null;
        reject(
          new Error(
            'Database upgrade is blocked by another open tab. Please close other TradeNova ERP tabs and retry.'
          )
        );
      };
    });

    return this.initPromise;
  }

  close(): void {
    this.db?.close();
    this.db = null;
    this.initPromise = null;
  }

  private async getDb(): Promise<IDBDatabase> {
    if (!this.db) {
      await this.initialize();
    }
    if (!this.db) {
      throw new Error('Local database connection could not be established.');
    }
    return this.db;
  }

  private enqueueSync(
    tx: IDBTransaction,
    entityType: SyncOutboxItem['entityType'],
    entityId: string,
    operation: SyncOutboxItem['operation']
  ): void {
    const outbox = tx.objectStore(STORES.syncOutbox);
    const item: SyncOutboxItem = {
      id: generateId('sync'),
      entityType,
      entityId,
      operation,
      timestamp: nowIso(),
      synced: false,
      attempts: 0,
    };
    outbox.put(item);
  }

  private appendAudit(
    tx: IDBTransaction,
    entry: Omit<InvoiceAuditEntry, 'id' | 'timestamp'>
  ): void {
    const record: InvoiceAuditEntry = {
      ...entry,
      id: generateId('aud'),
      timestamp: nowIso(),
    };
    tx.objectStore(STORES.invoiceAudit).add(record);
  }

  private appendStockMovement(
    tx: IDBTransaction,
    entry: Omit<
      StockMovement,
      'id' | 'createdAt' | 'updatedAt' | 'version' | 'syncStatus' | 'isDeleted'
    >,
    timestamp?: string
  ): StockMovement {
    const now = timestamp ?? nowIso();
    const record: StockMovement = {
      ...entry,
      id: generateId('mov'),
      qtyChange: roundQty(entry.qtyChange),
      balanceAfter: roundQty(entry.balanceAfter),
      unitCost: fromPaise(toPaise(entry.unitCost)),
      totalValue: fromPaise(Math.round(Math.abs(entry.qtyChange) * toPaise(entry.unitCost))),
      createdAt: now,
      updatedAt: now,
      version: 1,
      syncStatus: 'pending_push',
      isDeleted: false,
    };
    tx.objectStore(STORES.stockMovements).add(record);
    this.enqueueSync(tx, 'stock_movements', record.id, 'upsert');
    return record;
  }

  private async listActive<T extends { isDeleted?: boolean; updatedAt?: string }>(storeName: StoreName): Promise<T[]> {
    const db = await this.getDb();
    const tx = db.transaction(storeName, 'readonly');
    const all = await reqToPromise<T[]>(tx.objectStore(storeName).getAll());
    await txDone(tx);
    return all
      .filter((row) => !row.isDeleted)
      .sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''));
  }

  // -------------------- Admin Users --------------------

  async getUserCount(): Promise<number> {
    const db = await this.getDb();
    const tx = db.transaction(STORES.users, 'readonly');
    const users = await reqToPromise<AdminUser[]>(tx.objectStore(STORES.users).getAll());
    await txDone(tx);
    return users.filter((u) => !u.isDeleted).length;
  }

  async listUsers(): Promise<AdminUser[]> {
    const users = await this.listActive<AdminUser>(STORES.users);
    return users.sort((a, b) => a.fullName.localeCompare(b.fullName));
  }

  async getUserByEmail(email: string): Promise<AdminUser | null> {
    const normalized = email.trim().toLowerCase();
    const db = await this.getDb();
    const tx = db.transaction(STORES.users, 'readonly');
    const index = tx.objectStore(STORES.users).index('email');
    const user = await reqToPromise<AdminUser | undefined>(index.get(normalized));
    await txDone(tx);
    if (!user || user.isDeleted) return null;
    return user;
  }

  async getUserById(id: string): Promise<AdminUser | null> {
    const db = await this.getDb();
    const tx = db.transaction(STORES.users, 'readonly');
    const user = await reqToPromise<AdminUser | undefined>(tx.objectStore(STORES.users).get(id));
    await txDone(tx);
    if (!user || user.isDeleted) return null;
    return user;
  }

  async createUser(input: CreateAdminUserInput): Promise<AdminUser> {
    const normalizedEmail = input.email.trim().toLowerCase();
    const existing = await this.getUserByEmail(normalizedEmail);
    if (existing) {
      throw new Error('An admin account with this email already exists.');
    }

    const now = nowIso();
    const record: AdminUser = {
      id: generateId('usr'),
      fullName: input.fullName.trim(),
      email: normalizedEmail,
      phone: input.phone.trim(),
      role: input.role ?? 'super_admin',
      passwordHash: input.passwordHash,
      passwordSalt: input.passwordSalt,
      lastLoginAt: input.createdBy ? undefined : now,
      isActive: input.isActive !== false,
      assignedShopIds: input.assignedShopIds ?? [],
      customPermissions: input.customPermissions,
      failedLoginAttempts: 0,
      lockedUntil: undefined,
      createdBy: input.createdBy,
      createdAt: now,
      updatedAt: now,
      version: 1,
      syncStatus: 'local_only',
      isDeleted: false,
    };

    const db = await this.getDb();
    const tx = db.transaction([STORES.users, STORES.syncOutbox], 'readwrite');
    tx.objectStore(STORES.users).add(record);
    this.enqueueSync(tx, 'users', record.id, 'upsert');
    await txDone(tx);
    return record;
  }

  async updateUser(
    id: string,
    patch: Partial<
      Pick<
        AdminUser,
        | 'fullName'
        | 'email'
        | 'phone'
        | 'role'
        | 'passwordHash'
        | 'passwordSalt'
        | 'lastLoginAt'
        | 'isActive'
        | 'assignedShopIds'
        | 'customPermissions'
        | 'failedLoginAttempts'
        | 'lockedUntil'
      >
    >
  ): Promise<AdminUser> {
    const db = await this.getDb();
    const tx = db.transaction([STORES.users, STORES.syncOutbox], 'readwrite');
    const store = tx.objectStore(STORES.users);
    const existing = await reqToPromise<AdminUser | undefined>(store.get(id));
    if (!existing || existing.isDeleted) {
      throw new Error('User account not found.');
    }

    const nextEmail = patch.email ? patch.email.trim().toLowerCase() : existing.email;
    const updated: AdminUser = {
      ...existing,
      ...patch,
      email: nextEmail,
      fullName: patch.fullName !== undefined ? patch.fullName.trim() : existing.fullName,
      phone: patch.phone !== undefined ? patch.phone.trim() : existing.phone,
      updatedAt: nowIso(),
      version: existing.version + 1,
      syncStatus: 'pending_push',
    };

    store.put(updated);
    this.enqueueSync(tx, 'users', updated.id, 'upsert');
    await txDone(tx);
    return updated;
  }

  // -------------------- Business Profile --------------------

  async getBusinessProfile(): Promise<BusinessProfile | null> {
    const db = await this.getDb();
    const tx = db.transaction(STORES.businessProfile, 'readonly');
    const record = await reqToPromise<BusinessProfile | undefined>(
      tx.objectStore(STORES.businessProfile).get(PROFILE_ID)
    );
    await txDone(tx);
    if (!record || record.isDeleted) return null;
    return record;
  }

  async saveBusinessProfile(input: BusinessProfileInput): Promise<BusinessProfile> {
    const db = await this.getDb();
    const tx = db.transaction([STORES.businessProfile, STORES.syncOutbox], 'readwrite');
    const store = tx.objectStore(STORES.businessProfile);
    const existing = await reqToPromise<BusinessProfile | undefined>(store.get(PROFILE_ID));
    const now = nowIso();

    const record: BusinessProfile = {
      ...input,
      id: PROFILE_ID,
      currency: 'INR',
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      version: existing ? existing.version + 1 : 1,
      syncStatus: 'pending_push',
      isDeleted: false,
    };

    store.put(record);
    this.enqueueSync(tx, 'business_profile', record.id, 'upsert');
    await txDone(tx);
    return record;
  }

  // -------------------- Shops --------------------

  async listShops(): Promise<Shop[]> {
    const shops = await this.listActive<Shop>(STORES.shops);
    return shops.sort((a, b) => {
      if (a.isPrimary !== b.isPrimary) return a.isPrimary ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  }

  async createShop(input: ShopInput): Promise<Shop> {
    const existingShops = await this.listShops();
    const shouldBePrimary = existingShops.length === 0 ? true : input.isPrimary;
    const now = nowIso();
    const record: Shop = {
      ...input,
      id: generateId('shp'),
      name: input.name.trim(),
      code: input.code.trim().toUpperCase(),
      isPrimary: shouldBePrimary,
      createdAt: now,
      updatedAt: now,
      version: 1,
      syncStatus: 'pending_push',
      isDeleted: false,
    };

    const db = await this.getDb();
    const tx = db.transaction([STORES.shops, STORES.syncOutbox], 'readwrite');
    const store = tx.objectStore(STORES.shops);

    if (shouldBePrimary) {
      for (const s of existingShops) {
        if (s.isPrimary) {
          store.put({ ...s, isPrimary: false, updatedAt: now, version: s.version + 1, syncStatus: 'pending_push' });
          this.enqueueSync(tx, 'shops', s.id, 'upsert');
        }
      }
    }

    store.add(record);
    this.enqueueSync(tx, 'shops', record.id, 'upsert');
    await txDone(tx);
    return record;
  }

  async updateShop(id: string, patch: Partial<ShopInput>): Promise<Shop> {
    const db = await this.getDb();
    const existingShops = await this.listShops();
    const target = existingShops.find((s) => s.id === id);
    if (!target) {
      throw new Error('Shop record not found.');
    }

    const now = nowIso();
    const updated: Shop = {
      ...target,
      ...patch,
      name: patch.name !== undefined ? patch.name.trim() : target.name,
      code: patch.code !== undefined ? patch.code.trim().toUpperCase() : target.code,
      updatedAt: now,
      version: target.version + 1,
      syncStatus: 'pending_push',
    };

    const tx = db.transaction([STORES.shops, STORES.syncOutbox], 'readwrite');
    const store = tx.objectStore(STORES.shops);

    if (patch.isPrimary) {
      for (const s of existingShops) {
        if (s.id !== id && s.isPrimary) {
          store.put({ ...s, isPrimary: false, updatedAt: now, version: s.version + 1, syncStatus: 'pending_push' });
          this.enqueueSync(tx, 'shops', s.id, 'upsert');
        }
      }
    }

    store.put(updated);
    this.enqueueSync(tx, 'shops', updated.id, 'upsert');
    await txDone(tx);
    return updated;
  }

  async deleteShop(id: string): Promise<void> {
    const shops = await this.listShops();
    if (shops.length <= 1) {
      throw new Error('At least one shop must remain active in TradeNova ERP.');
    }

    const products = await this.listProducts();
    const linkedProducts = products.filter((p) => p.shopId === id).length;
    if (linkedProducts > 0) {
      throw new Error(
        `Cannot delete this shop while ${linkedProducts} product(s) are assigned to it. Reassign those products first.`
      );
    }

    const db = await this.getDb();
    const tx = db.transaction([STORES.shops, STORES.syncOutbox], 'readwrite');
    const store = tx.objectStore(STORES.shops);
    const existing = await reqToPromise<Shop | undefined>(store.get(id));
    if (!existing) throw new Error('Shop record not found.');

    const now = nowIso();
    store.put({
      ...existing,
      isDeleted: true,
      isPrimary: false,
      updatedAt: now,
      version: existing.version + 1,
      syncStatus: 'pending_push',
    });
    this.enqueueSync(tx, 'shops', id, 'delete');

    if (existing.isPrimary) {
      const replacement = shops.find((s) => s.id !== id);
      if (replacement) {
        store.put({
          ...replacement,
          isPrimary: true,
          updatedAt: now,
          version: replacement.version + 1,
          syncStatus: 'pending_push',
        });
        this.enqueueSync(tx, 'shops', replacement.id, 'upsert');
      }
    }

    await txDone(tx);
  }

  // -------------------- Products --------------------

  async listProducts(): Promise<Product[]> {
    return this.listActive<Product>(STORES.products);
  }

  async createProduct(input: ProductInput): Promise<Product> {
    const existing = await this.listProducts();
    const normalizedSku = input.sku.trim().toUpperCase();
    if (existing.some((p) => p.sku.toUpperCase() === normalizedSku)) {
      throw new Error(`A product with SKU "${normalizedSku}" already exists.`);
    }

    const now = nowIso();
    const record: Product = {
      ...input,
      id: generateId('prd'),
      name: input.name.trim(),
      sku: normalizedSku,
      hsnCode: input.hsnCode.trim(),
      category: input.category.trim(),
      brand: input.brand.trim(),
      createdAt: now,
      updatedAt: now,
      version: 1,
      syncStatus: 'pending_push',
      isDeleted: false,
    };

    const db = await this.getDb();
    const tx = db.transaction([STORES.products, STORES.shops, STORES.stockMovements, STORES.syncOutbox], 'readwrite');
    tx.objectStore(STORES.products).add(record);
    this.enqueueSync(tx, 'products', record.id, 'upsert');

    if (record.stockQty > 0) {
      const shop = await reqToPromise<Shop | undefined>(tx.objectStore(STORES.shops).get(record.shopId));
      this.appendStockMovement(
        tx,
        {
          productId: record.id,
          productName: record.name,
          sku: record.sku,
          shopId: record.shopId,
          shopName: shop?.name ?? 'Primary Shop',
          movementType: 'opening_stock',
          movementDate: now.slice(0, 10),
          baseUnit: record.unit,
          qtyChange: record.stockQty,
          balanceAfter: record.stockQty,
          unitCost: record.purchasePrice,
          totalValue: 0,
          referenceNumber: `OPEN-${record.sku}`,
          reason: 'Opening stock recorded on product creation',
          actorName: 'Admin',
        },
        now
      );
    }

    await txDone(tx);
    return record;
  }

  async updateProduct(id: string, patch: Partial<ProductInput>): Promise<Product> {
    const existingAll = await this.listProducts();
    const existing = existingAll.find((p) => p.id === id);
    if (!existing) throw new Error('Product not found.');

    const nextSku = patch.sku !== undefined ? patch.sku.trim().toUpperCase() : existing.sku;
    if (existingAll.some((p) => p.id !== id && p.sku.toUpperCase() === nextSku)) {
      throw new Error(`Another product already uses SKU "${nextSku}".`);
    }

    const updated: Product = {
      ...existing,
      ...patch,
      name: patch.name !== undefined ? patch.name.trim() : existing.name,
      sku: nextSku,
      updatedAt: nowIso(),
      version: existing.version + 1,
      syncStatus: 'pending_push',
    };

    const db = await this.getDb();
    const tx = db.transaction([STORES.products, STORES.syncOutbox], 'readwrite');
    tx.objectStore(STORES.products).put(updated);
    this.enqueueSync(tx, 'products', updated.id, 'upsert');
    await txDone(tx);
    return updated;
  }

  async deleteProduct(id: string): Promise<void> {
    await this.softDelete(STORES.products, 'products', id);
  }

  async importProductsCsvRows(
    rows: CsvProductImportRow[],
    shopId: string,
    actorName: string
  ): Promise<BulkProductImportResult> {
    if (!rows.length) {
      throw new Error('No product rows found to import.');
    }

    const db = await this.getDb();
    const tx = db.transaction([STORES.products, STORES.shops, STORES.stockMovements, STORES.syncOutbox], 'readwrite');
    const prodStore = tx.objectStore(STORES.products);
    const shop = await reqToPromise<Shop | undefined>(tx.objectStore(STORES.shops).get(shopId));
    if (!shop || shop.isDeleted) {
      throw new Error('Selected target shop for CSV import was not found.');
    }

    const existing = await reqToPromise<Product[]>(prodStore.getAll());
    const skuSet = new Set(existing.filter((p) => !p.isDeleted).map((p) => p.sku.toUpperCase()));

    let createdCount = 0;
    let skippedCount = 0;
    const errors: string[] = [];
    const now = nowIso();

    rows.forEach((row, index) => {
      const lineNum = index + 2;
      const name = (row.name ?? '').trim();
      const sku = (row.sku ?? '').trim().toUpperCase();

      if (!name || !sku) {
        skippedCount += 1;
        errors.push(`Row ${lineNum}: Missing required Name or SKU.`);
        return;
      }
      if (skuSet.has(sku)) {
        skippedCount += 1;
        errors.push(`Row ${lineNum}: Duplicate SKU "${sku}" skipped.`);
        return;
      }

      const unit = row.unit ?? 'pcs';
      const stockQty = roundQty(Math.max(0, Number(row.stockQty ?? 0)));
      const purchasePrice = fromPaise(toPaise(Math.max(0, Number(row.purchasePrice ?? 0))));
      const sellingPrice = fromPaise(toPaise(Math.max(0, Number(row.sellingPrice ?? 0))));
      const mrp = fromPaise(toPaise(Math.max(0, Number(row.mrp ?? sellingPrice))));
      const gstRate = Number.isFinite(Number(row.gstRate)) ? Number(row.gstRate) : 18;
      const reorderLevel = roundQty(Math.max(0, Number(row.reorderLevel ?? 10)));
      const minStockLevel = roundQty(Math.max(0, Number(row.minStockLevel ?? 0)));

      const record: Product = {
        id: generateId('prd'),
        name,
        sku,
        hsnCode: (row.hsnCode ?? '').trim(),
        barcode: (row.barcode ?? '').trim(),
        category: (row.category ?? 'General').trim() || 'General',
        brand: (row.brand ?? '').trim(),
        unit,
        purchasePrice,
        sellingPrice,
        mrp,
        gstRate,
        stockQty,
        reorderLevel,
        minStockLevel,
        warehouseLocation: (row.warehouseLocation ?? '').trim(),
        shopId: shop.id,
        notes: (row.notes ?? '').trim(),
        createdAt: now,
        updatedAt: now,
        version: 1,
        syncStatus: 'pending_push',
        isDeleted: false,
      };

      prodStore.add(record);
      this.enqueueSync(tx, 'products', record.id, 'upsert');
      skuSet.add(sku);
      createdCount += 1;

      if (stockQty > 0) {
        this.appendStockMovement(
          tx,
          {
            productId: record.id,
            productName: record.name,
            sku: record.sku,
            shopId: shop.id,
            shopName: shop.name,
            movementType: 'opening_stock',
            movementDate: now.slice(0, 10),
            baseUnit: unit,
            qtyChange: stockQty,
            balanceAfter: stockQty,
            unitCost: purchasePrice,
            totalValue: 0,
            referenceNumber: `CSV-${sku}`,
            reason: 'Opening stock imported via CSV',
            actorName,
          },
          now
        );
      }
    });

    await txDone(tx);
    return { createdCount, skippedCount, errors };
  }

  // -------------------- Customers --------------------

  async listCustomers(): Promise<Customer[]> {
    return this.listActive<Customer>(STORES.customers);
  }

  async createCustomer(input: CustomerInput): Promise<Customer> {
    const now = nowIso();
    const record: Customer = {
      ...input,
      id: generateId('cus'),
      name: input.name.trim(),
      createdAt: now,
      updatedAt: now,
      version: 1,
      syncStatus: 'pending_push',
      isDeleted: false,
    };

    const db = await this.getDb();
    const tx = db.transaction([STORES.customers, STORES.syncOutbox], 'readwrite');
    tx.objectStore(STORES.customers).add(record);
    this.enqueueSync(tx, 'customers', record.id, 'upsert');
    await txDone(tx);
    return record;
  }

  async updateCustomer(id: string, patch: Partial<CustomerInput>): Promise<Customer> {
    return this.patchRecord<Customer>(STORES.customers, 'customers', id, patch);
  }

  async deleteCustomer(id: string): Promise<void> {
    await this.softDelete(STORES.customers, 'customers', id);
  }

  // -------------------- Suppliers --------------------

  async listSuppliers(): Promise<Supplier[]> {
    return this.listActive<Supplier>(STORES.suppliers);
  }

  async createSupplier(input: SupplierInput): Promise<Supplier> {
    const now = nowIso();
    const record: Supplier = {
      ...input,
      id: generateId('sup'),
      name: input.name.trim(),
      createdAt: now,
      updatedAt: now,
      version: 1,
      syncStatus: 'pending_push',
      isDeleted: false,
    };

    const db = await this.getDb();
    const tx = db.transaction([STORES.suppliers, STORES.syncOutbox], 'readwrite');
    tx.objectStore(STORES.suppliers).add(record);
    this.enqueueSync(tx, 'suppliers', record.id, 'upsert');
    await txDone(tx);
    return record;
  }

  async updateSupplier(id: string, patch: Partial<SupplierInput>): Promise<Supplier> {
    return this.patchRecord<Supplier>(STORES.suppliers, 'suppliers', id, patch);
  }

  async deleteSupplier(id: string): Promise<void> {
    await this.softDelete(STORES.suppliers, 'suppliers', id);
  }

  // -------------------- Phase 2: Billing & Invoices --------------------

  async listInvoices(): Promise<Invoice[]> {
    const list = await this.listActive<Invoice>(STORES.invoices);
    return list.sort((a, b) => {
      const dateCmp = b.invoiceDate.localeCompare(a.invoiceDate);
      if (dateCmp !== 0) return dateCmp;
      return b.createdAt.localeCompare(a.createdAt);
    });
  }

  async getNextInvoiceNumberPreview(
    prefix: string,
    financialYear: string,
    mode: InvoiceMode
  ): Promise<string> {
    const db = await this.getDb();
    const tx = db.transaction(STORES.invoiceCounters, 'readonly');
    const key = counterKey(prefix, financialYear, mode);
    const counter = await reqToPromise<InvoiceCounter | undefined>(
      tx.objectStore(STORES.invoiceCounters).get(key)
    );
    await txDone(tx);
    const nextSeq = (counter?.lastSequence ?? 0) + 1;
    return formatInvoiceNumber(prefix, financialYear, mode, nextSeq);
  }

  async saveDraftInvoice(input: InvoiceSubmissionInput): Promise<Invoice> {
    if (!input.lines.length) {
      throw new Error('Add at least one product line before saving a draft invoice.');
    }

    const db = await this.getDb();
    const profile = await this.getBusinessProfile();
    const shops = await this.listShops();
    const shop = shops.find((s) => s.id === input.shopId);
    if (!shop) throw new Error('Selected shop branch not found.');

    const businessState = profile?.state || shop.state || '';
    const financialYear = computeFinancialYear(
      input.invoiceDate,
      profile?.financialYearStartMonth ?? 4
    );

    const calc = calculateInvoice({
      lines: input.lines,
      mode: input.mode,
      taxPricingMode: input.taxPricingMode,
      businessState,
      placeOfSupply: input.placeOfSupply || businessState,
      invoiceDiscountType: input.invoiceDiscountType,
      invoiceDiscountValue: input.invoiceDiscountValue,
      freightCharge: input.freightCharge,
      packingCharge: input.packingCharge,
      freightTaxRate: input.freightTaxRate,
      applyRoundOff: input.applyRoundOff,
      payments: input.payments,
    });

    const tx = db.transaction(
      [STORES.invoices, STORES.invoiceAudit, STORES.syncOutbox],
      'readwrite'
    );
    const invStore = tx.objectStore(STORES.invoices);

    let existing: Invoice | undefined;
    if (input.draftId) {
      existing = await reqToPromise<Invoice | undefined>(invStore.get(input.draftId));
      if (existing && existing.status !== 'draft') {
        throw new Error('Only draft invoices can be edited as drafts.');
      }
    }

    const now = nowIso();
    const id = existing?.id ?? generateId('inv');
    const draftNumber =
      existing?.invoiceNumber ?? `DRAFT-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`;

    const invoice: Invoice = {
      id,
      invoiceNumber: draftNumber,
      idempotencyKey: input.idempotencyKey,
      mode: input.mode,
      taxPricingMode: input.taxPricingMode,
      status: 'draft',
      invoiceDate: input.invoiceDate,
      financialYear,
      shopId: shop.id,
      shopName: shop.name,
      businessState,
      customerId: input.customerId,
      customerName: input.customerName.trim() || 'Walk-in Customer',
      customerPhone: input.customerPhone.trim(),
      customerGstin: input.customerGstin.trim().toUpperCase(),
      billingAddress: input.billingAddress.trim(),
      shippingAddress: input.shippingAddress.trim(),
      placeOfSupply: input.placeOfSupply || businessState,
      items: calc.calculatedLines,
      hsnSummary: calc.hsnSummary,
      invoiceDiscountType: input.invoiceDiscountType,
      invoiceDiscountValue: input.invoiceDiscountValue,
      freightCharge: input.freightCharge,
      packingCharge: input.packingCharge,
      freightTaxRate: input.freightTaxRate,
      applyRoundOff: input.applyRoundOff,
      totals: calc.totals,
      payments: input.payments,
      amountPaid: calc.totals.amountPaid,
      balanceDue: calc.totals.balanceDue,
      returnedAmount: 0,
      paymentStatus: calc.totals.paymentStatus,
      notes: input.notes.trim(),
      createdBy: existing?.createdBy ?? input.actorName,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      version: existing ? existing.version + 1 : 1,
      syncStatus: 'pending_push',
      isDeleted: false,
    };

    invStore.put(invoice);
    this.appendAudit(tx, {
      invoiceId: invoice.id,
      invoiceNumber: invoice.invoiceNumber,
      action: 'draft_saved',
      actorName: input.actorName,
      details: existing
        ? `Draft invoice updated (${calc.calculatedLines.length} item(s), ₹${calc.totals.grandTotal.toFixed(2)}).`
        : `Draft invoice created (${calc.calculatedLines.length} item(s), ₹${calc.totals.grandTotal.toFixed(2)}).`,
    });
    this.enqueueSync(tx, 'invoices', invoice.id, 'upsert');
    await txDone(tx);
    return invoice;
  }

  async finalizeInvoice(input: InvoiceSubmissionInput): Promise<Invoice> {
    if (!input.lines.length) {
      throw new Error('Cannot finalize an empty invoice. Add at least one product.');
    }
    if (!input.customerId) {
      throw new Error('Please select a customer before finalizing this invoice.');
    }
    for (const line of input.lines) {
      if (!Number.isFinite(line.quantity) || line.quantity <= 0) {
        throw new Error(`Invalid quantity for "${line.productName}". Quantity must be greater than 0.`);
      }
      if (!Number.isFinite(line.unitPrice) || line.unitPrice < 0) {
        throw new Error(`Invalid rate for "${line.productName}". Rate cannot be negative.`);
      }
    }

    const db = await this.getDb();
    const tx = db.transaction(
      [
        STORES.businessProfile,
        STORES.shops,
        STORES.customers,
        STORES.products,
        STORES.invoices,
        STORES.invoiceCounters,
        STORES.customerLedger,
        STORES.invoiceAudit,
        STORES.stockMovements,
        STORES.syncOutbox,
      ],
      'readwrite'
    );

    try {
      const invStore = tx.objectStore(STORES.invoices);

      // Duplicate submission protection via idempotencyKey
      if (input.idempotencyKey) {
        const idx = invStore.index('idempotencyKey');
        const duplicate = await reqToPromise<Invoice | undefined>(idx.get(input.idempotencyKey));
        if (duplicate && duplicate.status === 'finalized' && duplicate.id !== input.draftId) {
          throw new Error(
            `Duplicate submission blocked. Invoice ${duplicate.invoiceNumber} has already been finalized.`
          );
        }
      }

      // If converting an existing draft, verify it is still a draft
      let existingDraft: Invoice | undefined;
      if (input.draftId) {
        existingDraft = await reqToPromise<Invoice | undefined>(invStore.get(input.draftId));
        if (existingDraft && existingDraft.status !== 'draft') {
          throw new Error(
            `This invoice (${existingDraft.invoiceNumber}) is already ${existingDraft.status} and cannot be finalized again.`
          );
        }
      }

      const profile = await reqToPromise<BusinessProfile | undefined>(
        tx.objectStore(STORES.businessProfile).get(PROFILE_ID)
      );
      const shop = await reqToPromise<Shop | undefined>(tx.objectStore(STORES.shops).get(input.shopId));
      if (!shop || shop.isDeleted) {
        throw new Error('Selected shop branch no longer exists.');
      }

      const customer = await reqToPromise<Customer | undefined>(
        tx.objectStore(STORES.customers).get(input.customerId)
      );
      if (!customer || customer.isDeleted) {
        throw new Error('Selected customer no longer exists.');
      }

      const businessState = profile?.state || shop.state || '';
      const prefix = profile?.invoicePrefix || 'TN';
      const financialYear = computeFinancialYear(
        input.invoiceDate,
        profile?.financialYearStartMonth ?? 4
      );

      // Authoritative recalculation inside transaction
      const calc = calculateInvoice({
        lines: input.lines,
        mode: input.mode,
        taxPricingMode: input.taxPricingMode,
        businessState,
        placeOfSupply: input.placeOfSupply || businessState,
        invoiceDiscountType: input.invoiceDiscountType,
        invoiceDiscountValue: input.invoiceDiscountValue,
        freightCharge: input.freightCharge,
        packingCharge: input.packingCharge,
        freightTaxRate: input.freightTaxRate,
        applyRoundOff: input.applyRoundOff,
        payments: input.payments,
      });

      // Aggregate required base quantity per product to catch duplicate lines exceeding stock
      const productDeductionMap = new Map<string, number>();
      for (const cl of calc.calculatedLines) {
        const prev = productDeductionMap.get(cl.productId) ?? 0;
        productDeductionMap.set(cl.productId, prev + cl.baseQtyDeducted);
      }

      const prodStore = tx.objectStore(STORES.products);
      const productsToUpdate: Product[] = [];
      const now = nowIso();

      for (const [productId, qtyToDeduct] of productDeductionMap.entries()) {
        const product = await reqToPromise<Product | undefined>(prodStore.get(productId));
        if (!product || product.isDeleted) {
          throw new Error('One of the products on this invoice is no longer available in inventory.');
        }
        const nextStock = Math.round((product.stockQty - qtyToDeduct + Number.EPSILON) * 1000) / 1000;
        if (nextStock < 0) {
          throw new Error(
            `Insufficient stock for "${product.name}" (${product.sku}). Available: ${product.stockQty} ${product.unit}, required: ${qtyToDeduct} ${product.unit}. Negative stock is blocked.`
          );
        }
        productsToUpdate.push({
          ...product,
          stockQty: nextStock,
          updatedAt: now,
          version: product.version + 1,
          syncStatus: 'pending_push',
        });
      }

      // Generate monotonic, unique invoice number inside transaction
      const cStore = tx.objectStore(STORES.invoiceCounters);
      const cKey = counterKey(prefix, financialYear, input.mode);
      const existingCounter = await reqToPromise<InvoiceCounter | undefined>(cStore.get(cKey));
      const nextSequence = (existingCounter?.lastSequence ?? 0) + 1;
      const invoiceNumber = formatInvoiceNumber(prefix, financialYear, input.mode, nextSequence);

      cStore.put({
        id: cKey,
        lastSequence: nextSequence,
        updatedAt: now,
      } satisfies InvoiceCounter);

      // Commit stock deductions
      const invoiceId = existingDraft?.id ?? generateId('inv');
      for (const updatedProd of productsToUpdate) {
        prodStore.put(updatedProd);
        this.enqueueSync(tx, 'products', updatedProd.id, 'upsert');
        const deductedQty = productDeductionMap.get(updatedProd.id) ?? 0;
        this.appendStockMovement(
          tx,
          {
            productId: updatedProd.id,
            productName: updatedProd.name,
            sku: updatedProd.sku,
            shopId: shop.id,
            shopName: shop.name,
            movementType: 'sale_out',
            movementDate: input.invoiceDate,
            baseUnit: updatedProd.unit,
            qtyChange: -deductedQty,
            balanceAfter: updatedProd.stockQty,
            unitCost: updatedProd.purchasePrice,
            totalValue: 0,
            referenceId: invoiceId,
            referenceNumber: invoiceNumber,
            reason: `Wholesale sale invoice finalized (${customer.name})`,
            actorName: input.actorName,
          },
          now
        );
      }

      // Create finalized invoice
      const normalizedPayments = input.payments.filter(
        (p) => p.method === 'credit' || toPaise(p.amount) > 0
      );

      const finalized: Invoice = {
        id: invoiceId,
        invoiceNumber,
        idempotencyKey: input.idempotencyKey,
        mode: input.mode,
        taxPricingMode: input.taxPricingMode,
        status: 'finalized',
        invoiceDate: input.invoiceDate,
        financialYear,
        shopId: shop.id,
        shopName: shop.name,
        businessState,
        customerId: customer.id,
        customerName: input.customerName.trim() || customer.name,
        customerPhone: input.customerPhone.trim() || customer.phone,
        customerGstin: input.customerGstin.trim().toUpperCase() || customer.gstin,
        billingAddress: input.billingAddress.trim(),
        shippingAddress: input.shippingAddress.trim(),
        placeOfSupply: input.placeOfSupply || businessState,
        items: calc.calculatedLines,
        hsnSummary: calc.hsnSummary,
        invoiceDiscountType: input.invoiceDiscountType,
        invoiceDiscountValue: input.invoiceDiscountValue,
        freightCharge: input.freightCharge,
        packingCharge: input.packingCharge,
        freightTaxRate: input.freightTaxRate,
        applyRoundOff: input.applyRoundOff,
        totals: calc.totals,
        payments: normalizedPayments,
        amountPaid: calc.totals.amountPaid,
        balanceDue: calc.totals.balanceDue,
        returnedAmount: 0,
        paymentStatus: calc.totals.paymentStatus,
        notes: input.notes.trim(),
        createdBy: existingDraft?.createdBy ?? input.actorName,
        createdAt: existingDraft?.createdAt ?? now,
        finalizedAt: now,
        updatedAt: now,
        version: existingDraft ? existingDraft.version + 1 : 1,
        syncStatus: 'pending_push',
        isDeleted: false,
      };

      invStore.put(finalized);
      this.enqueueSync(tx, 'invoices', finalized.id, 'upsert');

      // Post customer ledger entries transactionally
      const ledgerStore = tx.objectStore(STORES.customerLedger);
      const debitEntry: CustomerLedgerEntry = {
        id: generateId('ldg'),
        customerId: customer.id,
        customerName: customer.name,
        shopId: shop.id,
        invoiceId: finalized.id,
        referenceNumber: invoiceNumber,
        entryType: 'sale_invoice',
        entryDate: input.invoiceDate,
        debit: calc.totals.grandTotal,
        credit: 0,
        description: `${input.mode === 'gst' ? 'GST' : 'Non-GST'} wholesale invoice finalized (${calc.calculatedLines.length} item(s))`,
        createdAt: now,
        updatedAt: now,
        version: 1,
        syncStatus: 'pending_push',
        isDeleted: false,
      };
      ledgerStore.add(debitEntry);
      this.enqueueSync(tx, 'customer_ledger', debitEntry.id, 'upsert');

      for (const pay of normalizedPayments) {
        if (pay.method !== 'credit' && toPaise(pay.amount) > 0) {
          const creditEntry: CustomerLedgerEntry = {
            id: generateId('ldg'),
            customerId: customer.id,
            customerName: customer.name,
            shopId: shop.id,
            invoiceId: finalized.id,
            referenceNumber: invoiceNumber,
            entryType: 'payment_received',
            entryDate: input.invoiceDate,
            debit: 0,
            credit: fromPaise(toPaise(pay.amount)),
            description: `Payment received via ${pay.method.replace('_', ' ').toUpperCase()}${pay.reference ? ` (Ref: ${pay.reference})` : ''}`,
            createdAt: now,
            updatedAt: now,
            version: 1,
            syncStatus: 'pending_push',
            isDeleted: false,
          };
          ledgerStore.add(creditEntry);
          this.enqueueSync(tx, 'customer_ledger', creditEntry.id, 'upsert');
        }
      }

      // Immutable audit trail entry
      this.appendAudit(tx, {
        invoiceId: finalized.id,
        invoiceNumber,
        action: 'finalized',
        actorName: input.actorName,
        details: `Finalized ${input.mode === 'gst' ? 'GST' : 'Non-GST'} invoice for ₹${calc.totals.grandTotal.toFixed(2)}. Paid: ₹${calc.totals.amountPaid.toFixed(2)}, Due: ₹${calc.totals.balanceDue.toFixed(2)}. Stock deducted for ${productsToUpdate.length} product(s).`,
      });

      await txDone(tx);
      return finalized;
    } catch (err) {
      try {
        tx.abort();
      } catch {
        // Ignore if already aborted
      }
      throw err;
    }
  }

  async recordInvoicePayment(
    invoiceId: string,
    payment: InvoicePayment,
    actorName: string
  ): Promise<Invoice> {
    if (payment.method === 'credit' || !Number.isFinite(payment.amount) || toPaise(payment.amount) <= 0) {
      throw new Error('Payment amount must be greater than ₹0.00.');
    }

    const db = await this.getDb();
    const tx = db.transaction(
      [STORES.invoices, STORES.customerLedger, STORES.invoiceAudit, STORES.syncOutbox],
      'readwrite'
    );

    try {
      const invStore = tx.objectStore(STORES.invoices);
      const existing = await reqToPromise<Invoice | undefined>(invStore.get(invoiceId));
      if (!existing || existing.isDeleted) {
        throw new Error('Invoice not found.');
      }
      if (existing.status !== 'finalized') {
        throw new Error('Payments can only be recorded on finalized invoices.');
      }
      if (payment.id && existing.payments.some((p) => p.id === payment.id)) {
        await txDone(tx);
        return existing;
      }

      const currentSummary = computeInvoiceBalanceSummary(existing);
      if (toPaise(payment.amount) > toPaise(currentSummary.balanceDue)) {
        throw new Error(
          `Payment (₹${payment.amount.toFixed(2)}) exceeds the balance due (₹${currentSummary.balanceDue.toFixed(2)}).`
        );
      }

      const now = nowIso();
      const nextPayments = [...existing.payments, { ...payment, amount: fromPaise(toPaise(payment.amount)) }];
      const nextSummary = computeInvoiceBalanceSummary({
        totals: existing.totals,
        payments: nextPayments,
        returnedAmount: existing.returnedAmount,
      });

      const updated: Invoice = {
        ...existing,
        payments: nextPayments,
        amountPaid: nextSummary.amountPaid,
        balanceDue: nextSummary.balanceDue,
        paymentStatus: nextSummary.paymentStatus,
        updatedAt: now,
        version: existing.version + 1,
        syncStatus: 'pending_push',
      };
      invStore.put(updated);
      this.enqueueSync(tx, 'invoices', updated.id, 'upsert');

      const ledgerEntry: CustomerLedgerEntry = {
        id: generateId('ldg'),
        customerId: existing.customerId,
        customerName: existing.customerName,
        shopId: existing.shopId,
        invoiceId: existing.id,
        referenceNumber: existing.invoiceNumber,
        entryType: 'payment_received',
        entryDate: payment.paidAt.slice(0, 10),
        debit: 0,
        credit: fromPaise(toPaise(payment.amount)),
        description: `Payment received via ${payment.method.replace('_', ' ').toUpperCase()}${payment.reference ? ` (Ref: ${payment.reference})` : ''}`,
        createdAt: now,
        updatedAt: now,
        version: 1,
        syncStatus: 'pending_push',
        isDeleted: false,
      };
      tx.objectStore(STORES.customerLedger).add(ledgerEntry);
      this.enqueueSync(tx, 'customer_ledger', ledgerEntry.id, 'upsert');

      this.appendAudit(tx, {
        invoiceId: existing.id,
        invoiceNumber: existing.invoiceNumber,
        action: 'payment_recorded',
        actorName,
        details: `Recorded ${payment.method.replace('_', ' ').toUpperCase()} payment of ₹${payment.amount.toFixed(2)}. Remaining balance: ₹${nextSummary.balanceDue.toFixed(2)}.`,
      });

      await txDone(tx);
      return updated;
    } catch (err) {
      try {
        tx.abort();
      } catch {
        // Ignore
      }
      throw err;
    }
  }

  async cancelInvoice(invoiceId: string, reason: string, actorName: string): Promise<Invoice> {
    if (!reason.trim() || reason.trim().length < 3) {
      throw new Error('Please enter a cancellation reason for the audit log.');
    }

    const db = await this.getDb();
    const tx = db.transaction(
      [
        STORES.invoices,
        STORES.products,
        STORES.salesReturns,
        STORES.customerLedger,
        STORES.invoiceAudit,
        STORES.stockMovements,
        STORES.syncOutbox,
      ],
      'readwrite'
    );

    try {
      const invStore = tx.objectStore(STORES.invoices);
      const existing = await reqToPromise<Invoice | undefined>(invStore.get(invoiceId));
      if (!existing || existing.isDeleted) throw new Error('Invoice not found.');
      if (existing.status === 'cancelled') {
        throw new Error('This invoice is already cancelled.');
      }

      const returnsIdx = tx.objectStore(STORES.salesReturns).index('originalInvoiceId');
      const existingReturns = await reqToPromise<SalesReturn[]>(returnsIdx.getAll(invoiceId));
      if (existingReturns.some((r) => !r.isDeleted)) {
        throw new Error(
          'Cannot cancel an invoice that already has sales returns processed. Issue a remaining sales return instead.'
        );
      }

      const now = nowIso();

      if (existing.status === 'finalized') {
        // Restore deducted stock
        const prodStore = tx.objectStore(STORES.products);
        const restoreMap = new Map<string, number>();
        for (const item of existing.items) {
          restoreMap.set(item.productId, (restoreMap.get(item.productId) ?? 0) + item.baseQtyDeducted);
        }
        for (const [productId, restoreQty] of restoreMap.entries()) {
          const prod = await reqToPromise<Product | undefined>(prodStore.get(productId));
          if (prod && !prod.isDeleted) {
            const updatedProd: Product = {
              ...prod,
              stockQty: roundQty(prod.stockQty + restoreQty),
              updatedAt: now,
              version: prod.version + 1,
              syncStatus: 'pending_push',
            };
            prodStore.put(updatedProd);
            this.enqueueSync(tx, 'products', updatedProd.id, 'upsert');
            this.appendStockMovement(
              tx,
              {
                productId: updatedProd.id,
                productName: updatedProd.name,
                sku: updatedProd.sku,
                shopId: existing.shopId,
                shopName: existing.shopName,
                movementType: 'sale_cancel_restore',
                movementDate: now.slice(0, 10),
                baseUnit: updatedProd.unit,
                qtyChange: restoreQty,
                balanceAfter: updatedProd.stockQty,
                unitCost: updatedProd.purchasePrice,
                totalValue: 0,
                referenceId: existing.id,
                referenceNumber: existing.invoiceNumber,
                reason: `Stock restored from cancelled invoice: ${reason.trim()}`,
                actorName,
              },
              now
            );
          }
        }

        // Reverse ledger debit (grandTotal)
        const ledgerStore = tx.objectStore(STORES.customerLedger);
        const revEntry: CustomerLedgerEntry = {
          id: generateId('ldg'),
          customerId: existing.customerId,
          customerName: existing.customerName,
          shopId: existing.shopId,
          invoiceId: existing.id,
          referenceNumber: existing.invoiceNumber,
          entryType: 'invoice_cancellation',
          entryDate: now.slice(0, 10),
          debit: 0,
          credit: existing.totals.grandTotal,
          description: `Invoice cancelled: ${reason.trim()}`,
          createdAt: now,
          updatedAt: now,
          version: 1,
          syncStatus: 'pending_push',
          isDeleted: false,
        };
        ledgerStore.add(revEntry);
        this.enqueueSync(tx, 'customer_ledger', revEntry.id, 'upsert');
      }

      const cancelled: Invoice = {
        ...existing,
        status: 'cancelled',
        cancelledAt: now,
        cancelledBy: actorName,
        cancellationReason: reason.trim(),
        balanceDue: 0,
        updatedAt: now,
        version: existing.version + 1,
        syncStatus: 'pending_push',
      };
      invStore.put(cancelled);
      this.enqueueSync(tx, 'invoices', cancelled.id, 'upsert');

      this.appendAudit(tx, {
        invoiceId: existing.id,
        invoiceNumber: existing.invoiceNumber,
        action: 'cancelled',
        actorName,
        details: `Cancelled invoice (${existing.status === 'finalized' ? 'stock restored & ledger reversed' : 'draft voided'}). Reason: ${reason.trim()}`,
      });

      await txDone(tx);
      return cancelled;
    } catch (err) {
      try {
        tx.abort();
      } catch {
        // Ignore
      }
      throw err;
    }
  }

  async deleteDraftInvoice(invoiceId: string): Promise<void> {
    const db = await this.getDb();
    const tx = db.transaction([STORES.invoices, STORES.syncOutbox], 'readwrite');
    const store = tx.objectStore(STORES.invoices);
    const existing = await reqToPromise<Invoice | undefined>(store.get(invoiceId));
    if (!existing) throw new Error('Draft invoice not found.');
    if (existing.status !== 'draft') {
      throw new Error('Only draft invoices can be deleted. Cancel finalized invoices to preserve audit history.');
    }
    store.put({
      ...existing,
      isDeleted: true,
      updatedAt: nowIso(),
      version: existing.version + 1,
      syncStatus: 'pending_push',
    });
    this.enqueueSync(tx, 'invoices', invoiceId, 'delete');
    await txDone(tx);
  }

  // -------------------- Sales Returns --------------------

  async listSalesReturns(): Promise<SalesReturn[]> {
    const list = await this.listActive<SalesReturn>(STORES.salesReturns);
    return list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async createSalesReturn(input: SalesReturnInput): Promise<SalesReturn> {
    if (!input.reason.trim()) {
      throw new Error('Please provide a reason for the sales return.');
    }
    const validLines = input.items.filter((l) => l.returnedQty > 0);
    if (!validLines.length) {
      throw new Error('Enter return quantity greater than 0 for at least one item.');
    }

    const db = await this.getDb();
    const tx = db.transaction(
      [
        STORES.businessProfile,
        STORES.invoices,
        STORES.products,
        STORES.salesReturns,
        STORES.invoiceCounters,
        STORES.shops,
        STORES.customerLedger,
        STORES.invoiceAudit,
        STORES.stockMovements,
        STORES.syncOutbox,
      ],
      'readwrite'
    );

    try {
      const invStore = tx.objectStore(STORES.invoices);
      const original = await reqToPromise<Invoice | undefined>(invStore.get(input.originalInvoiceId));
      if (!original || original.isDeleted) {
        throw new Error('Original invoice not found.');
      }
      if (original.status !== 'finalized') {
        throw new Error('Sales returns can only be created against finalized invoices.');
      }

      const returnsStore = tx.objectStore(STORES.salesReturns);
      const prevReturns = (
        await reqToPromise<SalesReturn[]>(
          returnsStore.index('originalInvoiceId').getAll(original.id)
        )
      ).filter((r) => !r.isDeleted);

      const alreadyReturnedMap = new Map<string, number>();
      for (const ret of prevReturns) {
        for (const item of ret.items) {
          alreadyReturnedMap.set(
            item.lineId,
            (alreadyReturnedMap.get(item.lineId) ?? 0) + item.returnedQty
          );
        }
      }

      // Validate return quantities
      for (const line of validLines) {
        const origLine = original.items.find((i) => i.lineId === line.lineId);
        if (!origLine) {
          throw new Error(`Line item "${line.productName}" does not belong to invoice ${original.invoiceNumber}.`);
        }
        const alreadyReturned = alreadyReturnedMap.get(line.lineId) ?? 0;
        const maxReturnable = Math.round((origLine.quantity - alreadyReturned + Number.EPSILON) * 1000) / 1000;
        if (line.returnedQty > maxReturnable) {
          throw new Error(
            `Cannot return ${line.returnedQty} ${line.selectedUnit} of "${line.productName}". Maximum returnable is ${maxReturnable}.`
          );
        }
      }

      const profile = await reqToPromise<BusinessProfile | undefined>(
        tx.objectStore(STORES.businessProfile).get(PROFILE_ID)
      );
      const prefix = profile?.invoicePrefix || 'TN';
      const fy = computeFinancialYear(input.returnDate, profile?.financialYearStartMonth ?? 4);
      const now = nowIso();

      // Sequence number
      const cStore = tx.objectStore(STORES.invoiceCounters);
      const cKey = counterKey(prefix, fy, 'return');
      const existingCounter = await reqToPromise<InvoiceCounter | undefined>(cStore.get(cKey));
      const nextSeq = (existingCounter?.lastSequence ?? 0) + 1;
      const returnNumber = formatReturnNumber(prefix, fy, nextSeq);
      cStore.put({ id: cKey, lastSequence: nextSeq, updatedAt: now });

      // Restock products
      const prodStore = tx.objectStore(STORES.products);
      let totalRefundPaise = 0;
      let totalTaxReversedPaise = 0;

      const origShop = await reqToPromise<Shop | undefined>(tx.objectStore(STORES.shops).get(original.shopId));
      for (const line of validLines) {
        totalRefundPaise += toPaise(line.refundAmount);
        totalTaxReversedPaise += toPaise(line.taxReversed);
        const prod = await reqToPromise<Product | undefined>(prodStore.get(line.productId));
        if (prod && !prod.isDeleted) {
          const updatedProd: Product = {
            ...prod,
            stockQty: roundQty(prod.stockQty + line.baseQtyRestocked),
            updatedAt: now,
            version: prod.version + 1,
            syncStatus: 'pending_push',
          };
          prodStore.put(updatedProd);
          this.enqueueSync(tx, 'products', updatedProd.id, 'upsert');
          this.appendStockMovement(
            tx,
            {
              productId: updatedProd.id,
              productName: updatedProd.name,
              sku: updatedProd.sku,
              shopId: original.shopId,
              shopName: origShop?.name ?? original.shopName,
              movementType: 'sales_return_in',
              movementDate: input.returnDate,
              baseUnit: updatedProd.unit,
              qtyChange: line.baseQtyRestocked,
              balanceAfter: updatedProd.stockQty,
              unitCost: updatedProd.purchasePrice,
              totalValue: 0,
              referenceId: original.id,
              referenceNumber: returnNumber,
              reason: `Sales return (${original.invoiceNumber}): ${input.reason.trim()}`,
              actorName: input.actorName,
            },
            now
          );
        }
      }

      const salesReturn: SalesReturn = {
        id: generateId('ret'),
        returnNumber,
        originalInvoiceId: original.id,
        originalInvoiceNumber: original.invoiceNumber,
        shopId: original.shopId,
        customerId: original.customerId,
        customerName: original.customerName,
        returnDate: input.returnDate,
        reason: input.reason.trim(),
        items: validLines,
        totalRefundAmount: fromPaise(totalRefundPaise),
        totalTaxReversed: fromPaise(totalTaxReversedPaise),
        createdBy: input.actorName,
        createdAt: now,
        updatedAt: now,
        version: 1,
        syncStatus: 'pending_push',
        isDeleted: false,
      };
      returnsStore.add(salesReturn);
      this.enqueueSync(tx, 'sales_returns', salesReturn.id, 'upsert');

      // Update invoice returned total & balance
      const nextReturnedAmount = fromPaise(toPaise(original.returnedAmount ?? 0) + totalRefundPaise);
      const nextSummary = computeInvoiceBalanceSummary({
        totals: original.totals,
        payments: original.payments,
        returnedAmount: nextReturnedAmount,
      });
      const updatedInvoice: Invoice = {
        ...original,
        returnedAmount: nextReturnedAmount,
        balanceDue: nextSummary.balanceDue,
        paymentStatus: nextSummary.paymentStatus,
        updatedAt: now,
        version: original.version + 1,
        syncStatus: 'pending_push',
      };
      invStore.put(updatedInvoice);
      this.enqueueSync(tx, 'invoices', updatedInvoice.id, 'upsert');

      // Credit note ledger entry
      const ledgerEntry: CustomerLedgerEntry = {
        id: generateId('ldg'),
        customerId: original.customerId,
        customerName: original.customerName,
        shopId: original.shopId,
        invoiceId: original.id,
        referenceNumber: returnNumber,
        entryType: 'sales_return',
        entryDate: input.returnDate,
        debit: 0,
        credit: fromPaise(totalRefundPaise),
        description: `Sales return against ${original.invoiceNumber}: ${input.reason.trim()}`,
        createdAt: now,
        updatedAt: now,
        version: 1,
        syncStatus: 'pending_push',
        isDeleted: false,
      };
      tx.objectStore(STORES.customerLedger).add(ledgerEntry);
      this.enqueueSync(tx, 'customer_ledger', ledgerEntry.id, 'upsert');

      this.appendAudit(tx, {
        invoiceId: original.id,
        invoiceNumber: original.invoiceNumber,
        action: 'sales_return_created',
        actorName: input.actorName,
        details: `Processed return ${returnNumber} worth ₹${fromPaise(totalRefundPaise).toFixed(2)}. Reason: ${input.reason.trim()}`,
      });

      await txDone(tx);
      return salesReturn;
    } catch (err) {
      try {
        tx.abort();
      } catch {
        // Ignore
      }
      throw err;
    }
  }

  async listInvoiceAudit(invoiceId?: string): Promise<InvoiceAuditEntry[]> {
    const db = await this.getDb();
    const tx = db.transaction(STORES.invoiceAudit, 'readonly');
    const store = tx.objectStore(STORES.invoiceAudit);
    const rows = invoiceId
      ? await reqToPromise<InvoiceAuditEntry[]>(store.index('invoiceId').getAll(invoiceId))
      : await reqToPromise<InvoiceAuditEntry[]>(store.getAll());
    await txDone(tx);
    return rows.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  }

  async listCustomerLedger(customerId?: string): Promise<CustomerLedgerEntry[]> {
    const db = await this.getDb();
    const tx = db.transaction(STORES.customerLedger, 'readonly');
    const store = tx.objectStore(STORES.customerLedger);
    const rows = customerId
      ? await reqToPromise<CustomerLedgerEntry[]>(store.index('customerId').getAll(customerId))
      : await reqToPromise<CustomerLedgerEntry[]>(store.getAll());
    await txDone(tx);
    return rows
      .filter((r) => !r.isDeleted)
      .sort((a, b) => {
        const cmp = a.entryDate.localeCompare(b.entryDate);
        if (cmp !== 0) return cmp;
        return a.createdAt.localeCompare(b.createdAt);
      });
  }

  // -------------------- Phase 3: Purchases, Returns & Supplier Ledger --------------------

  async listPurchases(): Promise<PurchaseInvoice[]> {
    const list = await this.listActive<PurchaseInvoice>(STORES.purchases);
    return list.sort((a, b) => {
      const cmp = b.purchaseDate.localeCompare(a.purchaseDate);
      if (cmp !== 0) return cmp;
      return b.createdAt.localeCompare(a.createdAt);
    });
  }

  async getNextPurchaseRefPreview(prefix: string, financialYear: string): Promise<string> {
    const db = await this.getDb();
    const tx = db.transaction(STORES.invoiceCounters, 'readonly');
    const key = counterKey(prefix, financialYear, 'purchase');
    const counter = await reqToPromise<InvoiceCounter | undefined>(
      tx.objectStore(STORES.invoiceCounters).get(key)
    );
    await txDone(tx);
    return formatPurchaseRef(prefix, financialYear, (counter?.lastSequence ?? 0) + 1);
  }

  private calculatePurchasePayload(input: PurchaseSubmissionInput, shopState: string) {
    const supplierState = input.supplierState || shopState;
    const calc = calculateInvoice({
      lines: input.lines,
      mode: input.mode,
      taxPricingMode: input.taxPricingMode,
      businessState: supplierState,
      placeOfSupply: shopState || supplierState,
      invoiceDiscountType: input.invoiceDiscountType,
      invoiceDiscountValue: input.invoiceDiscountValue,
      freightCharge: input.freightCharge,
      packingCharge: input.packingCharge,
      freightTaxRate: input.freightTaxRate,
      applyRoundOff: input.applyRoundOff,
      payments: input.payments,
    });

    const items: PurchaseLineCalculated[] = calc.calculatedLines.map((cl, idx) => {
      const srcLine = input.lines[idx];
      const baseQty = cl.baseQtyDeducted > 0 ? cl.baseQtyDeducted : 1;
      const landedBasePaise =
        input.mode === 'gst'
          ? Math.round(toPaise(cl.taxableAmount) / baseQty)
          : Math.round(toPaise(cl.lineTotal) / baseQty);

      return {
        ...cl,
        batchNumber: (srcLine?.batchNumber ?? '').trim().toUpperCase() || undefined,
        expiryDate: (srcLine?.expiryDate ?? '').trim() || undefined,
        landedUnitCostBase: fromPaise(Math.max(0, landedBasePaise)),
      };
    });

    return { items, hsnSummary: calc.hsnSummary, totals: calc.totals, supplierState };
  }

  async saveDraftPurchase(input: PurchaseSubmissionInput): Promise<PurchaseInvoice> {
    if (!input.lines.length) {
      throw new Error('Add at least one product line before saving a draft purchase.');
    }

    const db = await this.getDb();
    const profile = await this.getBusinessProfile();
    const shops = await this.listShops();
    const shop = shops.find((s) => s.id === input.shopId);
    if (!shop) throw new Error('Selected receiving shop/warehouse not found.');

    const businessState = profile?.state || shop.state || '';
    const financialYear = computeFinancialYear(
      input.purchaseDate,
      profile?.financialYearStartMonth ?? 4
    );
    const calc = this.calculatePurchasePayload(input, shop.state || businessState);

    const tx = db.transaction([STORES.purchases, STORES.syncOutbox], 'readwrite');
    const store = tx.objectStore(STORES.purchases);

    let existing: PurchaseInvoice | undefined;
    if (input.draftId) {
      existing = await reqToPromise<PurchaseInvoice | undefined>(store.get(input.draftId));
      if (existing && existing.status !== 'draft') {
        throw new Error('Only draft purchase invoices can be updated as drafts.');
      }
    }

    const now = nowIso();
    const id = existing?.id ?? generateId('pur');
    const purchaseRef =
      existing?.purchaseRef ??
      `DRAFT-PUR-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`;

    const record: PurchaseInvoice = {
      id,
      purchaseRef,
      idempotencyKey: input.idempotencyKey,
      supplierInvoiceNumber: input.supplierInvoiceNumber.trim().toUpperCase(),
      supplierId: input.supplierId,
      supplierName: input.supplierName.trim() || 'Supplier',
      supplierPhone: input.supplierPhone.trim(),
      supplierGstin: input.supplierGstin.trim().toUpperCase(),
      supplierState: calc.supplierState,
      shopId: shop.id,
      shopName: shop.name,
      businessState,
      mode: input.mode,
      taxPricingMode: input.taxPricingMode,
      status: 'draft',
      purchaseDate: input.purchaseDate,
      financialYear,
      items: calc.items,
      hsnSummary: calc.hsnSummary,
      invoiceDiscountType: input.invoiceDiscountType,
      invoiceDiscountValue: input.invoiceDiscountValue,
      freightCharge: input.freightCharge,
      packingCharge: input.packingCharge,
      freightTaxRate: input.freightTaxRate,
      applyRoundOff: input.applyRoundOff,
      totals: calc.totals,
      payments: input.payments,
      amountPaid: calc.totals.amountPaid,
      balanceDue: calc.totals.balanceDue,
      returnedAmount: 0,
      paymentStatus: calc.totals.paymentStatus,
      notes: input.notes.trim(),
      createdBy: existing?.createdBy ?? input.actorName,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      version: existing ? existing.version + 1 : 1,
      syncStatus: 'pending_push',
      isDeleted: false,
    };

    store.put(record);
    this.enqueueSync(tx, 'purchases', record.id, 'upsert');
    await txDone(tx);
    return record;
  }

  async finalizePurchase(input: PurchaseSubmissionInput): Promise<PurchaseInvoice> {
    if (!input.supplierId) {
      throw new Error('Please select a supplier before finalizing this purchase invoice.');
    }
    const normalizedSupplierInv = input.supplierInvoiceNumber.trim().toUpperCase();
    if (!normalizedSupplierInv) {
      throw new Error('Supplier invoice number is required for duplicate detection and audit tracking.');
    }
    if (!input.lines.length) {
      throw new Error('Add at least one product line before finalizing this purchase.');
    }
    for (const line of input.lines) {
      if (!Number.isFinite(line.quantity) || line.quantity <= 0) {
        throw new Error(`Invalid quantity for "${line.productName}". Quantity must be greater than 0.`);
      }
      if (!Number.isFinite(line.unitPrice) || line.unitPrice < 0) {
        throw new Error(`Invalid purchase rate for "${line.productName}". Rate cannot be negative.`);
      }
    }

    const db = await this.getDb();
    const tx = db.transaction(
      [
        STORES.businessProfile,
        STORES.shops,
        STORES.suppliers,
        STORES.products,
        STORES.purchases,
        STORES.invoiceCounters,
        STORES.supplierLedger,
        STORES.stockMovements,
        STORES.stockBatches,
        STORES.syncOutbox,
      ],
      'readwrite'
    );

    try {
      const purStore = tx.objectStore(STORES.purchases);

      // Duplicate submission protection via idempotencyKey
      if (input.idempotencyKey) {
        const dupIdemp = await reqToPromise<PurchaseInvoice | undefined>(
          purStore.index('idempotencyKey').get(input.idempotencyKey)
        );
        if (dupIdemp && !dupIdemp.isDeleted && dupIdemp.status === 'finalized' && dupIdemp.id !== input.draftId) {
          throw new Error(
            `Duplicate submission blocked. Purchase ${dupIdemp.purchaseRef} has already been finalized.`
          );
        }
      }

      // Duplicate supplier invoice detection: same supplierId + supplierInvoiceNumber
      const supplierPurchases = await reqToPromise<PurchaseInvoice[]>(
        purStore.index('supplierId').getAll(input.supplierId)
      );
      const duplicateInv = supplierPurchases.find(
        (p) =>
          !p.isDeleted &&
          p.status === 'finalized' &&
          p.id !== input.draftId &&
          p.supplierInvoiceNumber.trim().toUpperCase() === normalizedSupplierInv
      );
      if (duplicateInv) {
        throw new Error(
          `Duplicate supplier invoice detected. Bill "${normalizedSupplierInv}" is already recorded under ${duplicateInv.purchaseRef}.`
        );
      }

      let existingDraft: PurchaseInvoice | undefined;
      if (input.draftId) {
        existingDraft = await reqToPromise<PurchaseInvoice | undefined>(purStore.get(input.draftId));
        if (existingDraft && existingDraft.status !== 'draft') {
          throw new Error(`Purchase ${existingDraft.purchaseRef} is already finalized.`);
        }
      }

      const profile = await reqToPromise<BusinessProfile | undefined>(
        tx.objectStore(STORES.businessProfile).get(PROFILE_ID)
      );
      const shop = await reqToPromise<Shop | undefined>(tx.objectStore(STORES.shops).get(input.shopId));
      if (!shop || shop.isDeleted) throw new Error('Selected receiving shop/warehouse no longer exists.');

      const supplier = await reqToPromise<Supplier | undefined>(
        tx.objectStore(STORES.suppliers).get(input.supplierId)
      );
      if (!supplier || supplier.isDeleted) throw new Error('Selected supplier no longer exists.');

      const businessState = profile?.state || shop.state || '';
      const prefix = profile?.invoicePrefix || 'TN';
      const financialYear = computeFinancialYear(
        input.purchaseDate,
        profile?.financialYearStartMonth ?? 4
      );
      const calc = this.calculatePurchasePayload(input, shop.state || businessState);

      // Generate monotonic purchase reference
      const cStore = tx.objectStore(STORES.invoiceCounters);
      const cKey = counterKey(prefix, financialYear, 'purchase');
      const existingCounter = await reqToPromise<InvoiceCounter | undefined>(cStore.get(cKey));
      const nextSeq = (existingCounter?.lastSequence ?? 0) + 1;
      const purchaseRef = formatPurchaseRef(prefix, financialYear, nextSeq);
      const now = nowIso();
      cStore.put({ id: cKey, lastSequence: nextSeq, updatedAt: now });

      const purchaseId = existingDraft?.id ?? generateId('pur');
      const prodStore = tx.objectStore(STORES.products);
      const batchStore = tx.objectStore(STORES.stockBatches);

      // Increment stock, update Weighted-Average Cost (WAC), log movements, create/update batches
      for (const line of calc.items) {
        const product = await reqToPromise<Product | undefined>(prodStore.get(line.productId));
        if (!product || product.isDeleted) {
          throw new Error(`Product "${line.productName}" is no longer available in inventory.`);
        }

        const oldQty = product.stockQty;
        const addedQty = roundQty(line.baseQtyDeducted);
        const newQty = roundQty(oldQty + addedQty);
        const nextWacCost = calculateWeightedAverageCost(
          oldQty,
          product.purchasePrice,
          addedQty,
          line.landedUnitCostBase
        );

        const updatedProduct: Product = {
          ...product,
          stockQty: newQty,
          purchasePrice: nextWacCost,
          updatedAt: now,
          version: product.version + 1,
          syncStatus: 'pending_push',
        };
        prodStore.put(updatedProduct);
        this.enqueueSync(tx, 'products', updatedProduct.id, 'upsert');

        this.appendStockMovement(
          tx,
          {
            productId: updatedProduct.id,
            productName: updatedProduct.name,
            sku: updatedProduct.sku,
            shopId: shop.id,
            shopName: shop.name,
            movementType: 'purchase_in',
            movementDate: input.purchaseDate,
            baseUnit: updatedProduct.unit,
            qtyChange: addedQty,
            balanceAfter: newQty,
            unitCost: line.landedUnitCostBase,
            totalValue: 0,
            referenceId: purchaseId,
            referenceNumber: purchaseRef,
            batchNumber: line.batchNumber,
            reason: `Purchase inward from ${supplier.name} (Bill: ${normalizedSupplierInv})`,
            actorName: input.actorName,
          },
          now
        );

        // Batch / Expiry tracking when batch number or expiry date is provided
        if (line.batchNumber || line.expiryDate) {
          const batchCode = line.batchNumber || `B-${purchaseRef.split('/').pop()}-${line.sku}`;
          const existingBatches = await reqToPromise<StockBatch[]>(
            batchStore.index('productId').getAll(updatedProduct.id)
          );
          const matchBatch = existingBatches.find(
            (b) =>
              !b.isDeleted &&
              b.shopId === shop.id &&
              b.batchNumber.toUpperCase() === batchCode.toUpperCase() &&
              (b.expiryDate || '') === (line.expiryDate || '')
          );

          if (matchBatch) {
            const nextBatchCost = calculateWeightedAverageCost(
              matchBatch.quantity,
              matchBatch.unitCost,
              addedQty,
              line.landedUnitCostBase
            );
            const updatedBatch: StockBatch = {
              ...matchBatch,
              quantity: roundQty(matchBatch.quantity + addedQty),
              unitCost: nextBatchCost,
              updatedAt: now,
              version: matchBatch.version + 1,
              syncStatus: 'pending_push',
            };
            batchStore.put(updatedBatch);
            this.enqueueSync(tx, 'stock_batches', updatedBatch.id, 'upsert');
          } else {
            const newBatch: StockBatch = {
              id: generateId('bat'),
              productId: updatedProduct.id,
              productName: updatedProduct.name,
              sku: updatedProduct.sku,
              shopId: shop.id,
              batchNumber: batchCode,
              expiryDate: line.expiryDate || '',
              baseUnit: updatedProduct.unit,
              quantity: addedQty,
              unitCost: line.landedUnitCostBase,
              supplierId: supplier.id,
              referenceNumber: purchaseRef,
              createdAt: now,
              updatedAt: now,
              version: 1,
              syncStatus: 'pending_push',
              isDeleted: false,
            };
            batchStore.add(newBatch);
            this.enqueueSync(tx, 'stock_batches', newBatch.id, 'upsert');
          }
        }
      }

      const normalizedPayments = input.payments.filter(
        (p) => p.method === 'credit' || toPaise(p.amount) > 0
      );

      const finalized: PurchaseInvoice = {
        id: purchaseId,
        purchaseRef,
        idempotencyKey: input.idempotencyKey,
        supplierInvoiceNumber: normalizedSupplierInv,
        supplierId: supplier.id,
        supplierName: supplier.name,
        supplierPhone: supplier.phone,
        supplierGstin: supplier.gstin,
        supplierState: calc.supplierState,
        shopId: shop.id,
        shopName: shop.name,
        businessState,
        mode: input.mode,
        taxPricingMode: input.taxPricingMode,
        status: 'finalized',
        purchaseDate: input.purchaseDate,
        financialYear,
        items: calc.items,
        hsnSummary: calc.hsnSummary,
        invoiceDiscountType: input.invoiceDiscountType,
        invoiceDiscountValue: input.invoiceDiscountValue,
        freightCharge: input.freightCharge,
        packingCharge: input.packingCharge,
        freightTaxRate: input.freightTaxRate,
        applyRoundOff: input.applyRoundOff,
        totals: calc.totals,
        payments: normalizedPayments,
        amountPaid: calc.totals.amountPaid,
        balanceDue: calc.totals.balanceDue,
        returnedAmount: 0,
        paymentStatus: calc.totals.paymentStatus,
        notes: input.notes.trim(),
        createdBy: existingDraft?.createdBy ?? input.actorName,
        createdAt: existingDraft?.createdAt ?? now,
        finalizedAt: now,
        updatedAt: now,
        version: existingDraft ? existingDraft.version + 1 : 1,
        syncStatus: 'pending_push',
        isDeleted: false,
      };

      purStore.put(finalized);
      this.enqueueSync(tx, 'purchases', finalized.id, 'upsert');

      // Supplier ledger: Credit increases payable (bill amount), Debit reduces payable (payments)
      const sLedger = tx.objectStore(STORES.supplierLedger);
      const billEntry: SupplierLedgerEntry = {
        id: generateId('sldg'),
        supplierId: supplier.id,
        supplierName: supplier.name,
        shopId: shop.id,
        purchaseId: finalized.id,
        referenceNumber: `${purchaseRef} (${normalizedSupplierInv})`,
        entryType: 'purchase_bill',
        entryDate: input.purchaseDate,
        debit: 0,
        credit: calc.totals.grandTotal,
        description: `${input.mode === 'gst' ? 'GST' : 'Non-GST'} purchase bill finalized (${calc.items.length} item(s))`,
        createdAt: now,
        updatedAt: now,
        version: 1,
        syncStatus: 'pending_push',
        isDeleted: false,
      };
      sLedger.add(billEntry);
      this.enqueueSync(tx, 'supplier_ledger', billEntry.id, 'upsert');

      for (const pay of normalizedPayments) {
        if (pay.method !== 'credit' && toPaise(pay.amount) > 0) {
          const payEntry: SupplierLedgerEntry = {
            id: generateId('sldg'),
            supplierId: supplier.id,
            supplierName: supplier.name,
            shopId: shop.id,
            purchaseId: finalized.id,
            referenceNumber: purchaseRef,
            entryType: 'payment_paid',
            entryDate: input.purchaseDate,
            debit: fromPaise(toPaise(pay.amount)),
            credit: 0,
            description: `Paid via ${pay.method.replace('_', ' ').toUpperCase()}${pay.reference ? ` (Ref: ${pay.reference})` : ''}`,
            createdAt: now,
            updatedAt: now,
            version: 1,
            syncStatus: 'pending_push',
            isDeleted: false,
          };
          sLedger.add(payEntry);
          this.enqueueSync(tx, 'supplier_ledger', payEntry.id, 'upsert');
        }
      }

      await txDone(tx);
      return finalized;
    } catch (err) {
      try {
        tx.abort();
      } catch {
        // Ignore
      }
      throw err;
    }
  }

  async deleteDraftPurchase(purchaseId: string): Promise<void> {
    const db = await this.getDb();
    const tx = db.transaction([STORES.purchases, STORES.syncOutbox], 'readwrite');
    const store = tx.objectStore(STORES.purchases);
    const existing = await reqToPromise<PurchaseInvoice | undefined>(store.get(purchaseId));
    if (!existing) throw new Error('Draft purchase not found.');
    if (existing.status !== 'draft') {
      throw new Error('Only draft purchases can be deleted. Record a purchase return for finalized bills.');
    }
    store.put({
      ...existing,
      isDeleted: true,
      updatedAt: nowIso(),
      version: existing.version + 1,
      syncStatus: 'pending_push',
    });
    this.enqueueSync(tx, 'purchases', purchaseId, 'delete');
    await txDone(tx);
  }

  async recordPurchasePayment(
    purchaseId: string,
    payment: InvoicePayment,
    _actorName: string
  ): Promise<PurchaseInvoice> {
    if (payment.method === 'credit' || !Number.isFinite(payment.amount) || toPaise(payment.amount) <= 0) {
      throw new Error('Payment amount must be greater than ₹0.00.');
    }

    const db = await this.getDb();
    const tx = db.transaction([STORES.purchases, STORES.supplierLedger, STORES.syncOutbox], 'readwrite');

    try {
      const store = tx.objectStore(STORES.purchases);
      const existing = await reqToPromise<PurchaseInvoice | undefined>(store.get(purchaseId));
      if (!existing || existing.isDeleted) throw new Error('Purchase invoice not found.');
      if (existing.status !== 'finalized') {
        throw new Error('Payments can only be recorded against finalized purchase bills.');
      }
      if (payment.id && existing.payments.some((p) => p.id === payment.id)) {
        await txDone(tx);
        return existing;
      }

      const currentSummary = computeInvoiceBalanceSummary(existing);
      if (toPaise(payment.amount) > toPaise(currentSummary.balanceDue)) {
        throw new Error(
          `Payment (₹${payment.amount.toFixed(2)}) exceeds the balance due (₹${currentSummary.balanceDue.toFixed(2)}).`
        );
      }

      const now = nowIso();
      const nextPayments = [...existing.payments, { ...payment, amount: fromPaise(toPaise(payment.amount)) }];
      const nextSummary = computeInvoiceBalanceSummary({
        totals: existing.totals,
        payments: nextPayments,
        returnedAmount: existing.returnedAmount,
      });

      const updated: PurchaseInvoice = {
        ...existing,
        payments: nextPayments,
        amountPaid: nextSummary.amountPaid,
        balanceDue: nextSummary.balanceDue,
        paymentStatus: nextSummary.paymentStatus,
        updatedAt: now,
        version: existing.version + 1,
        syncStatus: 'pending_push',
      };
      store.put(updated);
      this.enqueueSync(tx, 'purchases', updated.id, 'upsert');

      const entry: SupplierLedgerEntry = {
        id: generateId('sldg'),
        supplierId: existing.supplierId,
        supplierName: existing.supplierName,
        shopId: existing.shopId,
        purchaseId: existing.id,
        referenceNumber: existing.purchaseRef,
        entryType: 'payment_paid',
        entryDate: payment.paidAt.slice(0, 10),
        debit: fromPaise(toPaise(payment.amount)),
        credit: 0,
        description: `Supplier payment via ${payment.method.replace('_', ' ').toUpperCase()}${payment.reference ? ` (Ref: ${payment.reference})` : ''}`,
        createdAt: now,
        updatedAt: now,
        version: 1,
        syncStatus: 'pending_push',
        isDeleted: false,
      };
      tx.objectStore(STORES.supplierLedger).add(entry);
      this.enqueueSync(tx, 'supplier_ledger', entry.id, 'upsert');

      await txDone(tx);
      return updated;
    } catch (err) {
      try {
        tx.abort();
      } catch {
        // Ignore
      }
      throw err;
    }
  }

  async listPurchaseReturns(): Promise<PurchaseReturn[]> {
    const list = await this.listActive<PurchaseReturn>(STORES.purchaseReturns);
    return list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async createPurchaseReturn(input: PurchaseReturnInput): Promise<PurchaseReturn> {
    if (!input.reason.trim()) {
      throw new Error('Please provide a reason for the purchase return / debit note.');
    }
    const validLines = input.items.filter((l) => l.returnedQty > 0);
    if (!validLines.length) {
      throw new Error('Enter return quantity greater than 0 for at least one item.');
    }

    const db = await this.getDb();
    const tx = db.transaction(
      [
        STORES.businessProfile,
        STORES.purchases,
        STORES.products,
        STORES.purchaseReturns,
        STORES.invoiceCounters,
        STORES.supplierLedger,
        STORES.stockMovements,
        STORES.stockBatches,
        STORES.syncOutbox,
      ],
      'readwrite'
    );

    try {
      const purStore = tx.objectStore(STORES.purchases);
      const original = await reqToPromise<PurchaseInvoice | undefined>(purStore.get(input.originalPurchaseId));
      if (!original || original.isDeleted) throw new Error('Original purchase invoice not found.');
      if (original.status !== 'finalized') {
        throw new Error('Purchase returns can only be created for finalized purchase bills.');
      }

      const retStore = tx.objectStore(STORES.purchaseReturns);
      const prevReturns = (
        await reqToPromise<PurchaseReturn[]>(
          retStore.index('originalPurchaseId').getAll(original.id)
        )
      ).filter((r) => !r.isDeleted);

      const alreadyReturnedMap = new Map<string, number>();
      for (const ret of prevReturns) {
        for (const item of ret.items) {
          alreadyReturnedMap.set(
            item.lineId,
            (alreadyReturnedMap.get(item.lineId) ?? 0) + item.returnedQty
          );
        }
      }

      for (const line of validLines) {
        const origLine = original.items.find((i) => i.lineId === line.lineId);
        if (!origLine) {
          throw new Error(`Item "${line.productName}" does not belong to ${original.purchaseRef}.`);
        }
        const already = alreadyReturnedMap.get(line.lineId) ?? 0;
        const maxReturnable = roundQty(origLine.quantity - already);
        if (line.returnedQty > maxReturnable) {
          throw new Error(
            `Cannot return ${line.returnedQty} ${line.selectedUnit} of "${line.productName}". Maximum returnable is ${maxReturnable}.`
          );
        }
      }

      const profile = await reqToPromise<BusinessProfile | undefined>(
        tx.objectStore(STORES.businessProfile).get(PROFILE_ID)
      );
      const prefix = profile?.invoicePrefix || 'TN';
      const fy = computeFinancialYear(input.returnDate, profile?.financialYearStartMonth ?? 4);
      const now = nowIso();

      const cStore = tx.objectStore(STORES.invoiceCounters);
      const cKey = counterKey(prefix, fy, 'purchase_return');
      const existingCounter = await reqToPromise<InvoiceCounter | undefined>(cStore.get(cKey));
      const nextSeq = (existingCounter?.lastSequence ?? 0) + 1;
      const returnNumber = formatPurchaseReturnRef(prefix, fy, nextSeq);
      cStore.put({ id: cKey, lastSequence: nextSeq, updatedAt: now });

      // Decrease stock (block negative stock) and log purchase_return_out movement
      const prodStore = tx.objectStore(STORES.products);
      const batchStore = tx.objectStore(STORES.stockBatches);
      let totalCreditPaise = 0;
      let totalTaxReversedPaise = 0;

      for (const line of validLines) {
        totalCreditPaise += toPaise(line.creditAmount);
        totalTaxReversedPaise += toPaise(line.taxReversed);

        const prod = await reqToPromise<Product | undefined>(prodStore.get(line.productId));
        if (!prod || prod.isDeleted) {
          throw new Error(`Product "${line.productName}" is no longer in inventory.`);
        }
        const nextStock = roundQty(prod.stockQty - line.baseQtyDeducted);
        if (nextStock < 0) {
          throw new Error(
            `Insufficient stock to return "${prod.name}". Available: ${prod.stockQty} ${prod.unit}, return requires: ${line.baseQtyDeducted} ${prod.unit}.`
          );
        }
        const updatedProd: Product = {
          ...prod,
          stockQty: nextStock,
          updatedAt: now,
          version: prod.version + 1,
          syncStatus: 'pending_push',
        };
        prodStore.put(updatedProd);
        this.enqueueSync(tx, 'products', updatedProd.id, 'upsert');

        this.appendStockMovement(
          tx,
          {
            productId: updatedProd.id,
            productName: updatedProd.name,
            sku: updatedProd.sku,
            shopId: original.shopId,
            shopName: original.shopName,
            movementType: 'purchase_return_out',
            movementDate: input.returnDate,
            baseUnit: updatedProd.unit,
            qtyChange: -line.baseQtyDeducted,
            balanceAfter: nextStock,
            unitCost: updatedProd.purchasePrice,
            totalValue: 0,
            referenceId: original.id,
            referenceNumber: returnNumber,
            reason: `Purchase return / debit note (${original.purchaseRef}): ${input.reason.trim()}`,
            actorName: input.actorName,
          },
          now
        );

        if (line.batchId) {
          const batch = await reqToPromise<StockBatch | undefined>(batchStore.get(line.batchId));
          if (batch && !batch.isDeleted) {
            batchStore.put({
              ...batch,
              quantity: Math.max(0, roundQty(batch.quantity - line.baseQtyDeducted)),
              updatedAt: now,
              version: batch.version + 1,
              syncStatus: 'pending_push',
            });
            this.enqueueSync(tx, 'stock_batches', batch.id, 'upsert');
          }
        }
      }

      const purchaseReturn: PurchaseReturn = {
        id: generateId('pret'),
        returnNumber,
        originalPurchaseId: original.id,
        originalPurchaseRef: original.purchaseRef,
        supplierInvoiceNumber: original.supplierInvoiceNumber,
        shopId: original.shopId,
        supplierId: original.supplierId,
        supplierName: original.supplierName,
        returnDate: input.returnDate,
        reason: input.reason.trim(),
        items: validLines,
        totalCreditAmount: fromPaise(totalCreditPaise),
        totalTaxReversed: fromPaise(totalTaxReversedPaise),
        createdBy: input.actorName,
        createdAt: now,
        updatedAt: now,
        version: 1,
        syncStatus: 'pending_push',
        isDeleted: false,
      };
      retStore.add(purchaseReturn);
      this.enqueueSync(tx, 'purchase_returns', purchaseReturn.id, 'upsert');

      const nextReturned = fromPaise(toPaise(original.returnedAmount ?? 0) + totalCreditPaise);
      const nextSummary = computeInvoiceBalanceSummary({
        totals: original.totals,
        payments: original.payments,
        returnedAmount: nextReturned,
      });
      purStore.put({
        ...original,
        returnedAmount: nextReturned,
        balanceDue: nextSummary.balanceDue,
        paymentStatus: nextSummary.paymentStatus,
        updatedAt: now,
        version: original.version + 1,
        syncStatus: 'pending_push',
      });
      this.enqueueSync(tx, 'purchases', original.id, 'upsert');

      // Supplier ledger debit reduces payable
      const entry: SupplierLedgerEntry = {
        id: generateId('sldg'),
        supplierId: original.supplierId,
        supplierName: original.supplierName,
        shopId: original.shopId,
        purchaseId: original.id,
        referenceNumber: returnNumber,
        entryType: 'purchase_return',
        entryDate: input.returnDate,
        debit: fromPaise(totalCreditPaise),
        credit: 0,
        description: `Supplier debit note / return against ${original.purchaseRef}: ${input.reason.trim()}`,
        createdAt: now,
        updatedAt: now,
        version: 1,
        syncStatus: 'pending_push',
        isDeleted: false,
      };
      tx.objectStore(STORES.supplierLedger).add(entry);
      this.enqueueSync(tx, 'supplier_ledger', entry.id, 'upsert');

      await txDone(tx);
      return purchaseReturn;
    } catch (err) {
      try {
        tx.abort();
      } catch {
        // Ignore
      }
      throw err;
    }
  }

  async listSupplierLedger(supplierId?: string): Promise<SupplierLedgerEntry[]> {
    const db = await this.getDb();
    const tx = db.transaction(STORES.supplierLedger, 'readonly');
    const store = tx.objectStore(STORES.supplierLedger);
    const rows = supplierId
      ? await reqToPromise<SupplierLedgerEntry[]>(store.index('supplierId').getAll(supplierId))
      : await reqToPromise<SupplierLedgerEntry[]>(store.getAll());
    await txDone(tx);
    return rows
      .filter((r) => !r.isDeleted)
      .sort((a, b) => {
        const cmp = a.entryDate.localeCompare(b.entryDate);
        if (cmp !== 0) return cmp;
        return a.createdAt.localeCompare(b.createdAt);
      });
  }

  // -------------------- Phase 3: Stock Movements, Batches & Transfers --------------------

  async listStockMovements(productId?: string): Promise<StockMovement[]> {
    const db = await this.getDb();
    const tx = db.transaction(STORES.stockMovements, 'readonly');
    const store = tx.objectStore(STORES.stockMovements);
    const rows = productId
      ? await reqToPromise<StockMovement[]>(store.index('productId').getAll(productId))
      : await reqToPromise<StockMovement[]>(store.getAll());
    await txDone(tx);
    return rows
      .filter((r) => !r.isDeleted)
      .sort((a, b) => {
        const cmp = b.movementDate.localeCompare(a.movementDate);
        if (cmp !== 0) return cmp;
        return b.createdAt.localeCompare(a.createdAt);
      });
  }

  async listStockBatches(productId?: string): Promise<StockBatch[]> {
    const db = await this.getDb();
    const tx = db.transaction(STORES.stockBatches, 'readonly');
    const store = tx.objectStore(STORES.stockBatches);
    const rows = productId
      ? await reqToPromise<StockBatch[]>(store.index('productId').getAll(productId))
      : await reqToPromise<StockBatch[]>(store.getAll());
    await txDone(tx);
    return rows
      .filter((r) => !r.isDeleted)
      .sort((a, b) => {
        const aExp = a.expiryDate || '9999-12-31';
        const bExp = b.expiryDate || '9999-12-31';
        return aExp.localeCompare(bExp);
      });
  }

  async listStockTransfers(): Promise<StockTransfer[]> {
    const list = await this.listActive<StockTransfer>(STORES.stockTransfers);
    return list.sort((a, b) => {
      const cmp = b.transferDate.localeCompare(a.transferDate);
      if (cmp !== 0) return cmp;
      return b.createdAt.localeCompare(a.createdAt);
    });
  }

  async adjustStock(input: StockAdjustmentInput): Promise<{ product: Product; movement: StockMovement }> {
    if (!input.reason.trim()) {
      throw new Error('Please provide a reason for this stock entry or adjustment.');
    }
    if (!Number.isFinite(input.quantity) || input.quantity < 0) {
      throw new Error('Quantity must be a non-negative number.');
    }
    if (input.movementType !== 'adjustment' && input.quantity <= 0) {
      throw new Error('Quantity must be greater than 0.');
    }

    const db = await this.getDb();
    const tx = db.transaction(
      [STORES.products, STORES.shops, STORES.stockMovements, STORES.stockBatches, STORES.syncOutbox],
      'readwrite'
    );

    try {
      const prodStore = tx.objectStore(STORES.products);
      const product = await reqToPromise<Product | undefined>(prodStore.get(input.productId));
      if (!product || product.isDeleted) throw new Error('Product not found.');

      const shop = await reqToPromise<Shop | undefined>(tx.objectStore(STORES.shops).get(product.shopId));
      const shopName = shop?.name ?? 'Primary Shop';

      let qtyChange = 0;
      if (input.movementType === 'opening_stock' || input.movementType === 'stock_in') {
        qtyChange = roundQty(input.quantity);
      } else if (input.movementType === 'stock_out' || input.movementType === 'damaged') {
        qtyChange = -roundQty(input.quantity);
      } else {
        const mode = input.adjustmentMode ?? 'set';
        if (mode === 'add') qtyChange = roundQty(input.quantity);
        else if (mode === 'remove') qtyChange = -roundQty(input.quantity);
        else qtyChange = roundQty(input.quantity - product.stockQty);
      }

      const nextQty = roundQty(product.stockQty + qtyChange);
      if (nextQty < 0) {
        throw new Error(
          `Negative stock blocked for "${product.name}". Available: ${product.stockQty} ${product.unit}, attempted deduction: ${Math.abs(qtyChange)} ${product.unit}.`
        );
      }

      const effectiveUnitCost =
        input.unitCost !== undefined && Number.isFinite(input.unitCost) && input.unitCost > 0
          ? fromPaise(toPaise(input.unitCost))
          : product.purchasePrice;

      let nextPurchasePrice = product.purchasePrice;
      if (
        (input.movementType === 'opening_stock' || input.movementType === 'stock_in') &&
        qtyChange > 0 &&
        input.unitCost !== undefined &&
        input.unitCost > 0
      ) {
        nextPurchasePrice = calculateWeightedAverageCost(
          product.stockQty,
          product.purchasePrice,
          qtyChange,
          effectiveUnitCost
        );
      }

      const now = nowIso();
      const updatedProduct: Product = {
        ...product,
        stockQty: nextQty,
        purchasePrice: nextPurchasePrice,
        updatedAt: now,
        version: product.version + 1,
        syncStatus: 'pending_push',
      };
      prodStore.put(updatedProduct);
      this.enqueueSync(tx, 'products', updatedProduct.id, 'upsert');

      const movement = this.appendStockMovement(
        tx,
        {
          productId: updatedProduct.id,
          productName: updatedProduct.name,
          sku: updatedProduct.sku,
          shopId: updatedProduct.shopId,
          shopName,
          movementType: input.movementType,
          movementDate: input.movementDate,
          baseUnit: updatedProduct.unit,
          qtyChange,
          balanceAfter: nextQty,
          unitCost: effectiveUnitCost,
          totalValue: 0,
          batchNumber: input.batchNumber?.trim().toUpperCase() || undefined,
          referenceNumber: `ADJ-${Date.now().toString(36).toUpperCase()}`,
          reason: input.reason.trim(),
          actorName: input.actorName,
        },
        now
      );

      // Optional batch creation on inward adjustments
      if (qtyChange > 0 && (input.batchNumber?.trim() || input.expiryDate?.trim())) {
        const batchStore = tx.objectStore(STORES.stockBatches);
        const batchCode = (input.batchNumber?.trim() || `ADJ-${Date.now().toString(36).slice(-4)}`).toUpperCase();
        const newBatch: StockBatch = {
          id: generateId('bat'),
          productId: updatedProduct.id,
          productName: updatedProduct.name,
          sku: updatedProduct.sku,
          shopId: updatedProduct.shopId,
          batchNumber: batchCode,
          expiryDate: input.expiryDate?.trim() || '',
          baseUnit: updatedProduct.unit,
          quantity: qtyChange,
          unitCost: effectiveUnitCost,
          referenceNumber: movement.referenceNumber,
          createdAt: now,
          updatedAt: now,
          version: 1,
          syncStatus: 'pending_push',
          isDeleted: false,
        };
        batchStore.add(newBatch);
        this.enqueueSync(tx, 'stock_batches', newBatch.id, 'upsert');
      }

      await txDone(tx);
      return { product: updatedProduct, movement };
    } catch (err) {
      try {
        tx.abort();
      } catch {
        // Ignore
      }
      throw err;
    }
  }

  async transferStock(input: StockTransferInput): Promise<StockTransfer> {
    if (input.fromShopId === input.toShopId) {
      throw new Error('Source shop and destination shop must be different.');
    }
    const qty = roundQty(input.quantity);
    if (!Number.isFinite(qty) || qty <= 0) {
      throw new Error('Transfer quantity must be greater than 0.');
    }

    const db = await this.getDb();
    const tx = db.transaction(
      [
        STORES.businessProfile,
        STORES.shops,
        STORES.products,
        STORES.stockTransfers,
        STORES.stockMovements,
        STORES.invoiceCounters,
        STORES.syncOutbox,
      ],
      'readwrite'
    );

    try {
      const fromShop = await reqToPromise<Shop | undefined>(tx.objectStore(STORES.shops).get(input.fromShopId));
      const toShop = await reqToPromise<Shop | undefined>(tx.objectStore(STORES.shops).get(input.toShopId));
      if (!fromShop || fromShop.isDeleted || !toShop || toShop.isDeleted) {
        throw new Error('Selected source or destination shop not found.');
      }

      const prodStore = tx.objectStore(STORES.products);
      const sourceProduct = await reqToPromise<Product | undefined>(prodStore.get(input.productId));
      if (!sourceProduct || sourceProduct.isDeleted) {
        throw new Error('Selected product not found.');
      }
      if (sourceProduct.shopId !== fromShop.id) {
        throw new Error(`Product "${sourceProduct.name}" does not belong to ${fromShop.name}.`);
      }

      const nextSourceQty = roundQty(sourceProduct.stockQty - qty);
      if (nextSourceQty < 0) {
        throw new Error(
          `Insufficient stock at ${fromShop.name}. Available: ${sourceProduct.stockQty} ${sourceProduct.unit}, requested: ${qty} ${sourceProduct.unit}.`
        );
      }

      const profile = await reqToPromise<BusinessProfile | undefined>(
        tx.objectStore(STORES.businessProfile).get(PROFILE_ID)
      );
      const prefix = profile?.invoicePrefix || 'TN';
      const fy = computeFinancialYear(input.transferDate, profile?.financialYearStartMonth ?? 4);
      const now = nowIso();

      const cStore = tx.objectStore(STORES.invoiceCounters);
      const cKey = counterKey(prefix, fy, 'transfer');
      const existingCounter = await reqToPromise<InvoiceCounter | undefined>(cStore.get(cKey));
      const nextSeq = (existingCounter?.lastSequence ?? 0) + 1;
      const transferNumber = formatTransferRef(prefix, fy, nextSeq);
      cStore.put({ id: cKey, lastSequence: nextSeq, updatedAt: now });

      // Deduct source shop stock
      const updatedSource: Product = {
        ...sourceProduct,
        stockQty: nextSourceQty,
        updatedAt: now,
        version: sourceProduct.version + 1,
        syncStatus: 'pending_push',
      };
      prodStore.put(updatedSource);
      this.enqueueSync(tx, 'products', updatedSource.id, 'upsert');

      // Find or create matching product in destination shop
      const allProducts = await reqToPromise<Product[]>(prodStore.getAll());
      const destSku = `${sourceProduct.sku}`;
      const existingDest = allProducts.find(
        (p) =>
          !p.isDeleted &&
          p.shopId === toShop.id &&
          (p.sku.toUpperCase() === destSku.toUpperCase() ||
            p.sku.toUpperCase() === `${destSku}-${toShop.code}`.toUpperCase())
      );

      let destinationProduct: Product;
      if (existingDest) {
        const nextDestCost = calculateWeightedAverageCost(
          existingDest.stockQty,
          existingDest.purchasePrice,
          qty,
          sourceProduct.purchasePrice
        );
        destinationProduct = {
          ...existingDest,
          stockQty: roundQty(existingDest.stockQty + qty),
          purchasePrice: nextDestCost,
          updatedAt: now,
          version: existingDest.version + 1,
          syncStatus: 'pending_push',
        };
        prodStore.put(destinationProduct);
      } else {
        const uniqueDestSku = allProducts.some(
          (p) => !p.isDeleted && p.sku.toUpperCase() === destSku.toUpperCase()
        )
          ? `${destSku}-${toShop.code}`.toUpperCase()
          : destSku;
        destinationProduct = {
          ...sourceProduct,
          id: generateId('prd'),
          sku: uniqueDestSku,
          shopId: toShop.id,
          stockQty: qty,
          createdAt: now,
          updatedAt: now,
          version: 1,
          syncStatus: 'pending_push',
          isDeleted: false,
        };
        prodStore.add(destinationProduct);
      }
      this.enqueueSync(tx, 'products', destinationProduct.id, 'upsert');

      const transferId = generateId('trf');
      const transfer: StockTransfer = {
        id: transferId,
        transferNumber,
        fromShopId: fromShop.id,
        fromShopName: fromShop.name,
        toShopId: toShop.id,
        toShopName: toShop.name,
        productId: sourceProduct.id,
        destinationProductId: destinationProduct.id,
        productName: sourceProduct.name,
        sku: sourceProduct.sku,
        baseUnit: sourceProduct.unit,
        quantity: qty,
        unitCost: sourceProduct.purchasePrice,
        totalValue: fromPaise(Math.round(qty * toPaise(sourceProduct.purchasePrice))),
        transferDate: input.transferDate,
        notes: input.notes.trim(),
        createdBy: input.actorName,
        createdAt: now,
        updatedAt: now,
        version: 1,
        syncStatus: 'pending_push',
        isDeleted: false,
      };
      tx.objectStore(STORES.stockTransfers).add(transfer);
      this.enqueueSync(tx, 'stock_transfers', transfer.id, 'upsert');

      this.appendStockMovement(
        tx,
        {
          productId: updatedSource.id,
          productName: updatedSource.name,
          sku: updatedSource.sku,
          shopId: fromShop.id,
          shopName: fromShop.name,
          movementType: 'transfer_out',
          movementDate: input.transferDate,
          baseUnit: updatedSource.unit,
          qtyChange: -qty,
          balanceAfter: updatedSource.stockQty,
          unitCost: sourceProduct.purchasePrice,
          totalValue: 0,
          referenceId: transferId,
          referenceNumber: transferNumber,
          reason: `Transferred out to ${toShop.name}${input.notes.trim() ? `: ${input.notes.trim()}` : ''}`,
          actorName: input.actorName,
        },
        now
      );

      this.appendStockMovement(
        tx,
        {
          productId: destinationProduct.id,
          productName: destinationProduct.name,
          sku: destinationProduct.sku,
          shopId: toShop.id,
          shopName: toShop.name,
          movementType: 'transfer_in',
          movementDate: input.transferDate,
          baseUnit: destinationProduct.unit,
          qtyChange: qty,
          balanceAfter: destinationProduct.stockQty,
          unitCost: sourceProduct.purchasePrice,
          totalValue: 0,
          referenceId: transferId,
          referenceNumber: transferNumber,
          reason: `Transferred in from ${fromShop.name}${input.notes.trim() ? `: ${input.notes.trim()}` : ''}`,
          actorName: input.actorName,
        },
        now
      );

      await txDone(tx);
      return transfer;
    } catch (err) {
      try {
        tx.abort();
      } catch {
        // Ignore
      }
      throw err;
    }
  }

  // -------------------- Generic helpers --------------------

  private async patchRecord<T extends { id: string; version: number; isDeleted: boolean }>(
    storeName: StoreName,
    entityType: SyncOutboxItem['entityType'],
    id: string,
    patch: Record<string, unknown>
  ): Promise<T> {
    const db = await this.getDb();
    const tx = db.transaction([storeName, STORES.syncOutbox], 'readwrite');
    const store = tx.objectStore(storeName);
    const existing = await reqToPromise<T | undefined>(store.get(id));
    if (!existing || existing.isDeleted) {
      throw new Error('Record not found.');
    }

    const updated = {
      ...existing,
      ...patch,
      updatedAt: nowIso(),
      version: existing.version + 1,
      syncStatus: 'pending_push',
    } as T;

    store.put(updated);
    this.enqueueSync(tx, entityType, id, 'upsert');
    await txDone(tx);
    return updated;
  }

  private async softDelete(
    storeName: StoreName,
    entityType: SyncOutboxItem['entityType'],
    id: string
  ): Promise<void> {
    const db = await this.getDb();
    const tx = db.transaction([storeName, STORES.syncOutbox], 'readwrite');
    const store = tx.objectStore(storeName);
    const existing = await reqToPromise<(Record<string, unknown> & { version?: number }) | undefined>(store.get(id));
    if (!existing) {
      throw new Error('Record not found or already deleted.');
    }

    store.put({
      ...existing,
      isDeleted: true,
      updatedAt: nowIso(),
      version: (existing.version ?? 0) + 1,
      syncStatus: 'pending_push',
    });
    this.enqueueSync(tx, entityType, id, 'delete');
    await txDone(tx);
  }

  // -------------------- Phase 4: Payment Vouchers & Khata Accounting --------------------

  async listPaymentVouchers(
    partyType?: 'customer' | 'supplier',
    partyId?: string
  ): Promise<PaymentVoucher[]> {
    const list = await this.listActive<PaymentVoucher>(STORES.paymentVouchers);
    return list
      .filter((v) => (!partyType || v.partyType === partyType) && (!partyId || v.partyId === partyId))
      .sort((a, b) => {
        const d = (b.voucherDate || '').localeCompare(a.voucherDate || '');
        return d !== 0 ? d : b.createdAt.localeCompare(a.createdAt);
      });
  }

  async recordCustomerVoucher(input: CustomerVoucherInput): Promise<{
    voucher: PaymentVoucher;
    ledgerEntry: CustomerLedgerEntry;
    updatedInvoice?: Invoice;
  }> {
    const amountPaise = toPaise(input.amount);
    if (!Number.isFinite(input.amount) || amountPaise <= 0) {
      throw new Error('Voucher amount must be greater than ₹0.00.');
    }
    const cleanAmount = fromPaise(amountPaise);
    const db = await this.getDb();
    const profile = await this.getBusinessProfile();
    const prefix = profile?.invoicePrefix || 'TN';
    const fy = computeFinancialYear(input.voucherDate, profile?.financialYearStartMonth || 4);

    const tx = db.transaction(
      [
        STORES.paymentVouchers,
        STORES.customerLedger,
        STORES.customers,
        STORES.shops,
        STORES.invoices,
        STORES.invoiceAudit,
        STORES.invoiceCounters,
        STORES.syncOutbox,
      ],
      'readwrite'
    );

    try {
      const voucherStore = tx.objectStore(STORES.paymentVouchers);
      const ledgerStore = tx.objectStore(STORES.customerLedger);

      // Idempotency guard to prevent duplicate ledger entries
      if (input.idempotencyKey) {
        const existingMatches = await reqToPromise<PaymentVoucher[]>(
          voucherStore.index('idempotencyKey').getAll(input.idempotencyKey)
        );
        const dup = existingMatches.find((v) => !v.isDeleted);
        if (dup) {
          const allLedger = await reqToPromise<CustomerLedgerEntry[]>(
            ledgerStore.index('customerId').getAll(dup.partyId)
          );
          const dupLedger = allLedger.find(
            (l) => !l.isDeleted && (l.voucherId === dup.id || l.idempotencyKey === input.idempotencyKey)
          );
          await txDone(tx);
          if (dupLedger) {
            return { voucher: dup, ledgerEntry: dupLedger };
          }
          throw new Error('This voucher submission was already processed.');
        }
      }

      const customer = await reqToPromise<Customer | undefined>(
        tx.objectStore(STORES.customers).get(input.customerId)
      );
      if (!customer || customer.isDeleted) {
        throw new Error('Selected customer not found.');
      }

      const shop = await reqToPromise<Shop | undefined>(
        tx.objectStore(STORES.shops).get(input.shopId || customer.shopId)
      );
      const shopId = shop && !shop.isDeleted ? shop.id : customer.shopId;
      const shopName = shop && !shop.isDeleted ? shop.name : 'Default Shop';

      const isJournal =
        input.kind === 'credit_note' ||
        input.kind === 'debit_note' ||
        input.kind === 'debit_adjustment' ||
        input.kind === 'credit_adjustment';
      const numKind = isJournal ? 'journal' : 'receipt';
      const cKey = counterKey(prefix, fy, isJournal ? 'voucher_journal' : 'voucher_receipt');
      const counterStore = tx.objectStore(STORES.invoiceCounters);
      const counterRec = await reqToPromise<InvoiceCounter | undefined>(counterStore.get(cKey));
      const nextSeq = (counterRec?.lastSequence ?? 0) + 1;
      const now = nowIso();
      counterStore.put({ id: cKey, lastSequence: nextSeq, updatedAt: now } satisfies InvoiceCounter);
      const voucherNumber = formatVoucherNumber(prefix, fy, numKind, nextSeq);

      let updatedInvoice: Invoice | undefined;
      let linkedReference: string | undefined;

      if (input.linkedInvoiceId && input.kind === 'receipt') {
        const invStore = tx.objectStore(STORES.invoices);
        const inv = await reqToPromise<Invoice | undefined>(invStore.get(input.linkedInvoiceId));
        if (!inv || inv.isDeleted || inv.customerId !== customer.id) {
          throw new Error('Selected invoice does not belong to this customer.');
        }
        if (inv.status !== 'finalized') {
          throw new Error('Receipts can only be allocated to finalized invoices.');
        }
        const curSum = computeInvoiceBalanceSummary(inv);
        if (amountPaise > toPaise(curSum.balanceDue)) {
          throw new Error(
            `Amount (₹${cleanAmount.toFixed(2)}) exceeds ${inv.invoiceNumber} balance due (₹${curSum.balanceDue.toFixed(2)}). Use Advance Received for unallocated excess.`
          );
        }
        const newPay: InvoicePayment = {
          id: generateId('pay'),
          method: input.paymentMethod,
          amount: cleanAmount,
          reference: input.reference.trim() || voucherNumber,
          paidAt: input.voucherDate,
          notes: input.notes.trim() || undefined,
        };
        const nextPayments = [...inv.payments, newPay];
        const nextSum = computeInvoiceBalanceSummary({
          totals: inv.totals,
          payments: nextPayments,
          returnedAmount: inv.returnedAmount,
        });
        updatedInvoice = {
          ...inv,
          payments: nextPayments,
          amountPaid: nextSum.amountPaid,
          balanceDue: nextSum.balanceDue,
          paymentStatus: nextSum.paymentStatus,
          updatedAt: now,
          version: inv.version + 1,
          syncStatus: 'pending_push',
        };
        invStore.put(updatedInvoice);
        this.enqueueSync(tx, 'invoices', updatedInvoice.id, 'upsert');
        linkedReference = inv.invoiceNumber;

        this.appendAudit(tx, {
          invoiceId: inv.id,
          invoiceNumber: inv.invoiceNumber,
          action: 'payment_recorded',
          actorName: input.actorName,
          details: `Khata receipt ${voucherNumber} (${input.paymentMethod.replace('_', ' ').toUpperCase()}) of ₹${cleanAmount.toFixed(2)}. Remaining: ₹${nextSum.balanceDue.toFixed(2)}.`,
        });
      }

      const voucher: PaymentVoucher = {
        id: generateId('vch'),
        voucherNumber,
        idempotencyKey: input.idempotencyKey || generateId('idem'),
        partyType: 'customer',
        partyId: customer.id,
        partyName: customer.name,
        shopId,
        shopName,
        kind: input.kind,
        amount: cleanAmount,
        paymentMethod: input.paymentMethod,
        reference: input.reference.trim(),
        voucherDate: input.voucherDate.slice(0, 10),
        linkedDocumentId: updatedInvoice?.id,
        linkedReference,
        notes: input.notes.trim(),
        createdBy: input.actorName,
        createdAt: now,
        updatedAt: now,
        version: 1,
        syncStatus: 'pending_push',
        isDeleted: false,
      };
      voucherStore.add(voucher);
      this.enqueueSync(tx, 'payment_vouchers', voucher.id, 'upsert');

      const increasesReceivable = input.kind === 'debit_note' || input.kind === 'debit_adjustment';
      const entryType: CustomerLedgerEntry['entryType'] =
        input.kind === 'receipt'
          ? 'payment_received'
          : input.kind === 'advance_received'
            ? 'payment_advance'
            : input.kind === 'credit_note'
              ? 'credit_note'
              : input.kind === 'debit_note'
                ? 'debit_note'
                : input.kind === 'debit_adjustment'
                  ? 'debit_adjustment'
                  : 'credit_adjustment';

      const methodTag = isJournal ? '' : ` via ${input.paymentMethod.replace('_', ' ').toUpperCase()}`;
      const labelMap: Record<CustomerVoucherInput['kind'], string> = {
        receipt: 'Payment received',
        advance_received: 'Advance payment received',
        credit_note: 'Customer credit note',
        debit_note: 'Customer debit note',
        debit_adjustment: 'Debit adjustment',
        credit_adjustment: 'Credit adjustment',
      };
      const descParts = [
        `${labelMap[input.kind]}${methodTag}`,
        linkedReference ? `for ${linkedReference}` : '',
        input.reference.trim() ? `(Ref: ${input.reference.trim()})` : '',
        input.notes.trim() ? `— ${input.notes.trim()}` : '',
      ].filter(Boolean);

      const ledgerEntry: CustomerLedgerEntry = {
        id: generateId('ldg'),
        customerId: customer.id,
        customerName: customer.name,
        shopId,
        invoiceId: updatedInvoice?.id,
        voucherId: voucher.id,
        idempotencyKey: voucher.idempotencyKey,
        referenceNumber: linkedReference ? `${voucherNumber} / ${linkedReference}` : voucherNumber,
        entryType,
        entryDate: voucher.voucherDate,
        debit: increasesReceivable ? cleanAmount : 0,
        credit: increasesReceivable ? 0 : cleanAmount,
        description: descParts.join(' '),
        createdAt: now,
        updatedAt: now,
        version: 1,
        syncStatus: 'pending_push',
        isDeleted: false,
      };
      ledgerStore.add(ledgerEntry);
      this.enqueueSync(tx, 'customer_ledger', ledgerEntry.id, 'upsert');

      await txDone(tx);
      return { voucher, ledgerEntry, updatedInvoice };
    } catch (err) {
      try {
        tx.abort();
      } catch {
        // Ignore
      }
      throw err;
    }
  }

  async recordSupplierVoucher(input: SupplierVoucherInput): Promise<{
    voucher: PaymentVoucher;
    ledgerEntry: SupplierLedgerEntry;
    updatedPurchase?: PurchaseInvoice;
  }> {
    const amountPaise = toPaise(input.amount);
    if (!Number.isFinite(input.amount) || amountPaise <= 0) {
      throw new Error('Voucher amount must be greater than ₹0.00.');
    }
    const cleanAmount = fromPaise(amountPaise);
    const db = await this.getDb();
    const profile = await this.getBusinessProfile();
    const prefix = profile?.invoicePrefix || 'TN';
    const fy = computeFinancialYear(input.voucherDate, profile?.financialYearStartMonth || 4);

    const tx = db.transaction(
      [
        STORES.paymentVouchers,
        STORES.supplierLedger,
        STORES.suppliers,
        STORES.shops,
        STORES.purchases,
        STORES.invoiceCounters,
        STORES.syncOutbox,
      ],
      'readwrite'
    );

    try {
      const voucherStore = tx.objectStore(STORES.paymentVouchers);
      const ledgerStore = tx.objectStore(STORES.supplierLedger);

      // Idempotency guard
      if (input.idempotencyKey) {
        const existingMatches = await reqToPromise<PaymentVoucher[]>(
          voucherStore.index('idempotencyKey').getAll(input.idempotencyKey)
        );
        const dup = existingMatches.find((v) => !v.isDeleted);
        if (dup) {
          const allLedger = await reqToPromise<SupplierLedgerEntry[]>(
            ledgerStore.index('supplierId').getAll(dup.partyId)
          );
          const dupLedger = allLedger.find(
            (l) => !l.isDeleted && (l.voucherId === dup.id || l.idempotencyKey === input.idempotencyKey)
          );
          await txDone(tx);
          if (dupLedger) {
            return { voucher: dup, ledgerEntry: dupLedger };
          }
          throw new Error('This supplier voucher submission was already processed.');
        }
      }

      const supplier = await reqToPromise<Supplier | undefined>(
        tx.objectStore(STORES.suppliers).get(input.supplierId)
      );
      if (!supplier || supplier.isDeleted) {
        throw new Error('Selected supplier not found.');
      }

      const shop = await reqToPromise<Shop | undefined>(
        tx.objectStore(STORES.shops).get(input.shopId || supplier.shopId)
      );
      const shopId = shop && !shop.isDeleted ? shop.id : supplier.shopId;
      const shopName = shop && !shop.isDeleted ? shop.name : 'Default Shop';

      const isJournal =
        input.kind === 'credit_note' ||
        input.kind === 'debit_note' ||
        input.kind === 'debit_adjustment' ||
        input.kind === 'credit_adjustment';
      const numKind = isJournal ? 'journal' : 'payment';
      const cKey = counterKey(prefix, fy, isJournal ? 'voucher_journal' : 'voucher_payment');
      const counterStore = tx.objectStore(STORES.invoiceCounters);
      const counterRec = await reqToPromise<InvoiceCounter | undefined>(counterStore.get(cKey));
      const nextSeq = (counterRec?.lastSequence ?? 0) + 1;
      const now = nowIso();
      counterStore.put({ id: cKey, lastSequence: nextSeq, updatedAt: now } satisfies InvoiceCounter);
      const voucherNumber = formatVoucherNumber(prefix, fy, numKind, nextSeq);

      let updatedPurchase: PurchaseInvoice | undefined;
      let linkedReference: string | undefined;

      if (input.linkedPurchaseId && input.kind === 'payment') {
        const purStore = tx.objectStore(STORES.purchases);
        const pur = await reqToPromise<PurchaseInvoice | undefined>(purStore.get(input.linkedPurchaseId));
        if (!pur || pur.isDeleted || pur.supplierId !== supplier.id) {
          throw new Error('Selected purchase bill does not belong to this supplier.');
        }
        if (pur.status !== 'finalized') {
          throw new Error('Payments can only be allocated to finalized purchase bills.');
        }
        const curSum = computeInvoiceBalanceSummary(pur);
        if (amountPaise > toPaise(curSum.balanceDue)) {
          throw new Error(
            `Amount (₹${cleanAmount.toFixed(2)}) exceeds ${pur.purchaseRef} balance due (₹${curSum.balanceDue.toFixed(2)}). Use Advance Paid for excess.`
          );
        }
        const newPay: InvoicePayment = {
          id: generateId('pay'),
          method: input.paymentMethod,
          amount: cleanAmount,
          reference: input.reference.trim() || voucherNumber,
          paidAt: input.voucherDate,
          notes: input.notes.trim() || undefined,
        };
        const nextPayments = [...pur.payments, newPay];
        const nextSum = computeInvoiceBalanceSummary({
          totals: pur.totals,
          payments: nextPayments,
          returnedAmount: pur.returnedAmount,
        });
        updatedPurchase = {
          ...pur,
          payments: nextPayments,
          amountPaid: nextSum.amountPaid,
          balanceDue: nextSum.balanceDue,
          paymentStatus: nextSum.paymentStatus,
          updatedAt: now,
          version: pur.version + 1,
          syncStatus: 'pending_push',
        };
        purStore.put(updatedPurchase);
        this.enqueueSync(tx, 'purchases', updatedPurchase.id, 'upsert');
        linkedReference = pur.purchaseRef;
      }

      const voucher: PaymentVoucher = {
        id: generateId('vch'),
        voucherNumber,
        idempotencyKey: input.idempotencyKey || generateId('idem'),
        partyType: 'supplier',
        partyId: supplier.id,
        partyName: supplier.name,
        shopId,
        shopName,
        kind: input.kind,
        amount: cleanAmount,
        paymentMethod: input.paymentMethod,
        reference: input.reference.trim(),
        voucherDate: input.voucherDate.slice(0, 10),
        linkedDocumentId: updatedPurchase?.id,
        linkedReference,
        notes: input.notes.trim(),
        createdBy: input.actorName,
        createdAt: now,
        updatedAt: now,
        version: 1,
        syncStatus: 'pending_push',
        isDeleted: false,
      };
      voucherStore.add(voucher);
      this.enqueueSync(tx, 'payment_vouchers', voucher.id, 'upsert');

      // For suppliers: Credit increases payable, Debit reduces payable
      const increasesPayable = input.kind === 'credit_note' || input.kind === 'credit_adjustment';
      const entryType: SupplierLedgerEntry['entryType'] =
        input.kind === 'payment'
          ? 'payment_paid'
          : input.kind === 'advance_paid'
            ? 'payment_advance'
            : input.kind === 'debit_note'
              ? 'debit_note'
              : input.kind === 'credit_note'
                ? 'credit_note'
                : input.kind === 'debit_adjustment'
                  ? 'debit_adjustment'
                  : 'credit_adjustment';

      const methodTag = isJournal ? '' : ` via ${input.paymentMethod.replace('_', ' ').toUpperCase()}`;
      const labelMap: Record<SupplierVoucherInput['kind'], string> = {
        payment: 'Supplier payment',
        advance_paid: 'Advance paid to supplier',
        debit_note: 'Supplier debit note',
        credit_note: 'Supplier credit note',
        debit_adjustment: 'Debit adjustment (reduces payable)',
        credit_adjustment: 'Credit adjustment (increases payable)',
      };
      const descParts = [
        `${labelMap[input.kind]}${methodTag}`,
        linkedReference ? `for ${linkedReference}` : '',
        input.reference.trim() ? `(Ref: ${input.reference.trim()})` : '',
        input.notes.trim() ? `— ${input.notes.trim()}` : '',
      ].filter(Boolean);

      const ledgerEntry: SupplierLedgerEntry = {
        id: generateId('sldg'),
        supplierId: supplier.id,
        supplierName: supplier.name,
        shopId,
        purchaseId: updatedPurchase?.id,
        voucherId: voucher.id,
        idempotencyKey: voucher.idempotencyKey,
        referenceNumber: linkedReference ? `${voucherNumber} / ${linkedReference}` : voucherNumber,
        entryType,
        entryDate: voucher.voucherDate,
        debit: increasesPayable ? 0 : cleanAmount,
        credit: increasesPayable ? cleanAmount : 0,
        description: descParts.join(' '),
        createdAt: now,
        updatedAt: now,
        version: 1,
        syncStatus: 'pending_push',
        isDeleted: false,
      };
      ledgerStore.add(ledgerEntry);
      this.enqueueSync(tx, 'supplier_ledger', ledgerEntry.id, 'upsert');

      await txDone(tx);
      return { voucher, ledgerEntry, updatedPurchase };
    } catch (err) {
      try {
        tx.abort();
      } catch {
        // Ignore
      }
      throw err;
    }
  }

  // -------------------- Expenses & Other Income (Phase 6) --------------------

  async listAccountingEntries(entryKind?: AccountingEntryKind): Promise<AccountingEntry[]> {
    const db = await this.getDb();
    const tx = db.transaction(STORES.accountingEntries, 'readonly');
    const all = await reqToPromise<AccountingEntry[]>(tx.objectStore(STORES.accountingEntries).getAll());
    await txDone(tx);
    return all
      .filter((e) => !e.isDeleted && (!entryKind || e.entryKind === entryKind))
      .sort((a, b) => {
        const d = (b.entryDate || '').localeCompare(a.entryDate || '');
        return d !== 0 ? d : b.createdAt.localeCompare(a.createdAt);
      });
  }

  async createAccountingEntry(input: AccountingEntryInput): Promise<AccountingEntry> {
    const cleanAmount = fromPaise(toPaise(input.amount));
    if (!Number.isFinite(cleanAmount) || cleanAmount <= 0) {
      throw new Error('Amount must be greater than zero.');
    }
    if (!input.entryDate) {
      throw new Error('Entry date is required.');
    }
    const db = await this.getDb();
    const tx = db.transaction(
      [
        STORES.accountingEntries,
        STORES.invoiceCounters,
        STORES.businessProfile,
        STORES.shops,
        STORES.syncOutbox,
      ],
      'readwrite'
    );
    try {
      const profile = await reqToPromise<BusinessProfile | undefined>(
        tx.objectStore(STORES.businessProfile).get(PROFILE_ID)
      );
      const shop = input.shopId
        ? await reqToPromise<Shop | undefined>(tx.objectStore(STORES.shops).get(input.shopId))
        : undefined;
      const prefix = (profile?.invoicePrefix || 'TN').trim().toUpperCase().replace(/[^A-Z0-9-]/g, '') || 'TN';
      const fy = computeFinancialYear(input.entryDate, profile?.financialYearStartMonth || 4);
      const mode = input.entryKind === 'expense' ? 'expense_entry' : 'income_entry';
      const tag = input.entryKind === 'expense' ? 'EXP' : 'INC';
      const key = counterKey(prefix, fy, mode);
      const counterStore = tx.objectStore(STORES.invoiceCounters);
      const existingCounter = await reqToPromise<InvoiceCounter | undefined>(counterStore.get(key));
      const nextSeq = (existingCounter?.lastSequence ?? 0) + 1;
      const ts = nowIso();
      counterStore.put({ id: key, lastSequence: nextSeq, updatedAt: ts } satisfies InvoiceCounter);
      const entryNumber = `${prefix}-${tag}/${fy}/${String(nextSeq).padStart(4, '0')}`;

      const record: AccountingEntry = {
        id: generateId(),
        entryNumber,
        entryKind: input.entryKind,
        category: input.category,
        shopId: shop?.id || input.shopId || '',
        shopName: shop?.name || 'Head Office / All',
        amount: cleanAmount,
        paymentMethod: input.paymentMethod,
        entryDate: input.entryDate.slice(0, 10),
        reference: input.reference.trim(),
        partyOrVendor: input.partyOrVendor.trim(),
        notes: input.notes.trim(),
        createdBy: input.actorName || 'Admin',
        createdAt: ts,
        updatedAt: ts,
        version: 1,
        syncStatus: 'pending_push',
        isDeleted: false,
      };
      tx.objectStore(STORES.accountingEntries).put(record);
      this.enqueueSync(tx, 'accounting_entries', record.id, 'upsert');
      await txDone(tx);
      return record;
    } catch (err) {
      try {
        tx.abort();
      } catch {
        // Ignore
      }
      throw err;
    }
  }

  async deleteAccountingEntry(id: string): Promise<void> {
    const db = await this.getDb();
    const tx = db.transaction([STORES.accountingEntries, STORES.syncOutbox], 'readwrite');
    try {
      const store = tx.objectStore(STORES.accountingEntries);
      const existing = await reqToPromise<AccountingEntry | undefined>(store.get(id));
      if (!existing) throw new Error('Accounting entry not found.');
      store.put({
        ...existing,
        isDeleted: true,
        updatedAt: nowIso(),
        version: existing.version + 1,
        syncStatus: 'pending_push',
      });
      this.enqueueSync(tx, 'accounting_entries', id, 'delete');
      await txDone(tx);
    } catch (err) {
      try {
        tx.abort();
      } catch {
        // Ignore
      }
      throw err;
    }
  }

  // -------------------- Roles, Security Logs & Approvals (Phase 7) --------------------

  async listCustomRoles(): Promise<RoleDefinition[]> {
    const db = await this.getDb();
    const tx = db.transaction(STORES.customRoles, 'readonly');
    const all = await reqToPromise<RoleDefinition[]>(tx.objectStore(STORES.customRoles).getAll());
    await txDone(tx);
    return all.filter((r) => !r.isDeleted).sort((a, b) => a.name.localeCompare(b.name));
  }

  async saveCustomRole(input: SaveCustomRoleInput): Promise<RoleDefinition> {
    const cleanName = input.name.trim();
    if (cleanName.length < 2) {
      throw new Error('Role name must be at least 2 characters.');
    }
    const existingList = await this.listCustomRoles();
    const duplicate = existingList.find(
      (r) => r.name.toLowerCase() === cleanName.toLowerCase() && r.id !== input.id
    );
    if (duplicate) {
      throw new Error(`A custom role named "${cleanName}" already exists.`);
    }

    const now = nowIso();
    const existing = input.id ? existingList.find((r) => r.id === input.id) : undefined;
    const record: RoleDefinition = {
      id: existing?.id ?? `custom_${cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')}_${Date.now().toString(36)}`,
      name: cleanName,
      description: input.description.trim(),
      isSystem: false,
      permissions: Array.from(new Set(input.permissions)),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      isDeleted: false,
    };

    const db = await this.getDb();
    const tx = db.transaction([STORES.customRoles, STORES.syncOutbox], 'readwrite');
    tx.objectStore(STORES.customRoles).put(record);
    this.enqueueSync(tx, 'custom_roles', record.id, 'upsert');
    await txDone(tx);
    return record;
  }

  async deleteCustomRole(id: string): Promise<void> {
    const db = await this.getDb();
    const tx = db.transaction([STORES.customRoles, STORES.syncOutbox], 'readwrite');
    const store = tx.objectStore(STORES.customRoles);
    const existing = await reqToPromise<RoleDefinition | undefined>(store.get(id));
    if (!existing) throw new Error('Custom role not found.');
    store.put({
      ...existing,
      isDeleted: true,
      updatedAt: nowIso(),
    });
    this.enqueueSync(tx, 'custom_roles', id, 'delete');
    await txDone(tx);
  }

  async listSecurityLogs(limit = 300): Promise<SecurityLogEntry[]> {
    const db = await this.getDb();
    const tx = db.transaction(STORES.securityLogs, 'readonly');
    const all = await reqToPromise<SecurityLogEntry[]>(tx.objectStore(STORES.securityLogs).getAll());
    await txDone(tx);
    return all
      .sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''))
      .slice(0, limit);
  }

  async appendSecurityLog(input: AppendSecurityLogInput): Promise<SecurityLogEntry> {
    const record: SecurityLogEntry = {
      ...input,
      id: generateId('sec'),
      timestamp: nowIso(),
    };
    const db = await this.getDb();
    const tx = db.transaction([STORES.securityLogs, STORES.syncOutbox], 'readwrite');
    tx.objectStore(STORES.securityLogs).add(record);
    this.enqueueSync(tx, 'security_logs', record.id, 'upsert');
    await txDone(tx);
    return record;
  }

  async listApprovalRequests(): Promise<ApprovalRequest[]> {
    const db = await this.getDb();
    const tx = db.transaction(STORES.approvalRequests, 'readonly');
    const all = await reqToPromise<ApprovalRequest[]>(tx.objectStore(STORES.approvalRequests).getAll());
    await txDone(tx);
    return all.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  }

  async createApprovalRequest(input: CreateApprovalRequestInput): Promise<ApprovalRequest> {
    const db = await this.getDb();
    const tx = db.transaction(
      [STORES.approvalRequests, STORES.invoiceCounters, STORES.businessProfile, STORES.syncOutbox],
      'readwrite'
    );
    const profile = await reqToPromise<BusinessProfile | undefined>(
      tx.objectStore(STORES.businessProfile).get(PROFILE_ID)
    );
    const prefix = (profile?.invoicePrefix || 'TN').trim().toUpperCase().replace(/[^A-Z0-9-]/g, '') || 'TN';
    const ts = nowIso();
    const fy = computeFinancialYear(ts.slice(0, 10), profile?.financialYearStartMonth ?? 4);
    const key = counterKey(prefix, fy, 'approval_request');
    const cStore = tx.objectStore(STORES.invoiceCounters);
    const existingCounter = await reqToPromise<InvoiceCounter | undefined>(cStore.get(key));
    const nextSeq = (existingCounter?.lastSequence ?? 0) + 1;
    cStore.put({ id: key, lastSequence: nextSeq, updatedAt: ts } satisfies InvoiceCounter);

    const record: ApprovalRequest = {
      id: generateId('apr'),
      requestNumber: `${prefix}-APR/${fy}/${String(nextSeq).padStart(4, '0')}`,
      requestType: input.requestType,
      status: 'pending',
      title: input.title.trim(),
      description: input.description.trim(),
      amount: input.amount,
      shopId: input.shopId,
      shopName: input.shopName,
      referenceNumber: input.referenceNumber,
      requestedById: input.requestedById,
      requestedByName: input.requestedByName,
      createdAt: ts,
    };

    tx.objectStore(STORES.approvalRequests).add(record);
    this.enqueueSync(tx, 'approval_requests', record.id, 'upsert');
    await txDone(tx);
    return record;
  }

  async resolveApprovalRequest(
    id: string,
    status: 'approved' | 'rejected',
    reviewedByName: string,
    reviewNotes?: string
  ): Promise<ApprovalRequest> {
    const db = await this.getDb();
    const tx = db.transaction([STORES.approvalRequests, STORES.syncOutbox], 'readwrite');
    const store = tx.objectStore(STORES.approvalRequests);
    const existing = await reqToPromise<ApprovalRequest | undefined>(store.get(id));
    if (!existing) throw new Error('Approval request not found.');
    if (existing.status !== 'pending') {
      throw new Error(`This request has already been ${existing.status}.`);
    }
    const updated: ApprovalRequest = {
      ...existing,
      status,
      reviewedByName,
      reviewNotes: reviewNotes?.trim() || undefined,
      reviewedAt: nowIso(),
    };
    store.put(updated);
    this.enqueueSync(tx, 'approval_requests', updated.id, 'upsert');
    await txDone(tx);
    return updated;
  }

  // -------------------- Offline Sync, Conflicts, Devices & Cloud Backups (Phase 8) --------------------

  async listSyncOperations(): Promise<SyncOperationRecord[]> {
    const db = await this.getDb();
    const tx = db.transaction(STORES.syncOperations, 'readonly');
    const all = await reqToPromise<SyncOperationRecord[]>(tx.objectStore(STORES.syncOperations).getAll());
    await txDone(tx);
    return all.sort((a, b) => (b.localTimestamp || '').localeCompare(a.localTimestamp || ''));
  }

  async upsertSyncOperation(op: SyncOperationRecord): Promise<SyncOperationRecord> {
    const db = await this.getDb();
    const tx = db.transaction(STORES.syncOperations, 'readwrite');
    tx.objectStore(STORES.syncOperations).put(op);
    await txDone(tx);
    return op;
  }

  async listSyncConflicts(): Promise<SyncConflictRecord[]> {
    const db = await this.getDb();
    const tx = db.transaction(STORES.syncConflicts, 'readonly');
    const all = await reqToPromise<SyncConflictRecord[]>(tx.objectStore(STORES.syncConflicts).getAll());
    await txDone(tx);
    return all.sort((a, b) => (b.detectedAt || '').localeCompare(a.detectedAt || ''));
  }

  async upsertSyncConflict(conflict: SyncConflictRecord): Promise<SyncConflictRecord> {
    const db = await this.getDb();
    const tx = db.transaction(STORES.syncConflicts, 'readwrite');
    tx.objectStore(STORES.syncConflicts).put(conflict);
    await txDone(tx);
    return conflict;
  }

  async listSyncLogs(limitCount = 200): Promise<SyncLogEntry[]> {
    const db = await this.getDb();
    const tx = db.transaction(STORES.syncLogs, 'readonly');
    const all = await reqToPromise<SyncLogEntry[]>(tx.objectStore(STORES.syncLogs).getAll());
    await txDone(tx);
    return all
      .sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''))
      .slice(0, limitCount);
  }

  async appendSyncLog(entry: Omit<SyncLogEntry, 'id' | 'timestamp'>): Promise<SyncLogEntry> {
    const record: SyncLogEntry = {
      ...entry,
      id: generateId('slg'),
      timestamp: nowIso(),
    };
    const db = await this.getDb();
    const tx = db.transaction(STORES.syncLogs, 'readwrite');
    tx.objectStore(STORES.syncLogs).add(record);
    await txDone(tx);
    return record;
  }

  async listDevices(): Promise<RegisteredDevice[]> {
    const db = await this.getDb();
    const tx = db.transaction(STORES.devices, 'readonly');
    const all = await reqToPromise<RegisteredDevice[]>(tx.objectStore(STORES.devices).getAll());
    await txDone(tx);
    return all.sort((a, b) => (b.lastActiveAt || '').localeCompare(a.lastActiveAt || ''));
  }

  async upsertDevice(device: RegisteredDevice): Promise<RegisteredDevice> {
    const db = await this.getDb();
    const tx = db.transaction(STORES.devices, 'readwrite');
    tx.objectStore(STORES.devices).put(device);
    await txDone(tx);
    return device;
  }

  async listBackupMetadata(): Promise<CloudBackupMetadata[]> {
    const db = await this.getDb();
    const tx = db.transaction(STORES.backupMetadata, 'readonly');
    const all = await reqToPromise<CloudBackupMetadata[]>(tx.objectStore(STORES.backupMetadata).getAll());
    await txDone(tx);
    return all.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  }

  async saveBackupMetadata(meta: CloudBackupMetadata): Promise<CloudBackupMetadata> {
    const db = await this.getDb();
    const tx = db.transaction(STORES.backupMetadata, 'readwrite');
    tx.objectStore(STORES.backupMetadata).put(meta);
    await txDone(tx);
    return meta;
  }

  // -------------------- Sync Outbox & Diagnostics --------------------

  async listPendingSyncItems(): Promise<SyncOutboxItem[]> {
    const db = await this.getDb();
    const tx = db.transaction(STORES.syncOutbox, 'readonly');
    const all = await reqToPromise<SyncOutboxItem[]>(tx.objectStore(STORES.syncOutbox).getAll());
    await txDone(tx);
    return all.filter((item) => !item.synced);
  }

  async getStats(): Promise<DatabaseStats> {
    const [
      usersCount,
      shops,
      products,
      customers,
      suppliers,
      invoices,
      salesReturns,
      ledgerEntries,
      purchases,
      purchaseReturns,
      supplierLedger,
      stockMovements,
      stockBatches,
      stockTransfers,
      paymentVouchers,
      accountingEntries,
      customRoles,
      securityLogs,
      approvalRequests,
      pendingSync,
      syncOperations,
      syncConflicts,
      devices,
      cloudBackups,
    ] = await Promise.all([
      this.getUserCount(),
      this.listShops(),
      this.listProducts(),
      this.listCustomers(),
      this.listSuppliers(),
      this.listInvoices(),
      this.listSalesReturns(),
      this.listCustomerLedger(),
      this.listPurchases(),
      this.listPurchaseReturns(),
      this.listSupplierLedger(),
      this.listStockMovements(),
      this.listStockBatches(),
      this.listStockTransfers(),
      this.listPaymentVouchers(),
      this.listAccountingEntries(),
      this.listCustomRoles(),
      this.listSecurityLogs(1000),
      this.listApprovalRequests(),
      this.listPendingSyncItems(),
      this.listSyncOperations(),
      this.listSyncConflicts(),
      this.listDevices(),
      this.listBackupMetadata(),
    ]);

    const timestamps = [
      ...shops.map((r) => r.updatedAt),
      ...products.map((r) => r.updatedAt),
      ...customers.map((r) => r.updatedAt),
      ...suppliers.map((r) => r.updatedAt),
      ...invoices.map((r) => r.updatedAt),
      ...purchases.map((r) => r.updatedAt),
      ...stockMovements.map((r) => r.updatedAt),
      ...paymentVouchers.map((r) => r.updatedAt),
      ...accountingEntries.map((r) => r.updatedAt),
    ].filter(Boolean);

    timestamps.sort((a, b) => b.localeCompare(a));

    return {
      adapterName: this.adapterName,
      storageEngine: this.storageEngine,
      schemaVersion: this.schemaVersion,
      usersCount,
      shopsCount: shops.length,
      productsCount: products.length,
      customersCount: customers.length,
      suppliersCount: suppliers.length,
      invoicesCount: invoices.length,
      salesReturnsCount: salesReturns.length,
      ledgerEntriesCount: ledgerEntries.length,
      purchasesCount: purchases.length,
      purchaseReturnsCount: purchaseReturns.length,
      supplierLedgerCount: supplierLedger.length,
      stockMovementsCount: stockMovements.length,
      stockBatchesCount: stockBatches.length,
      stockTransfersCount: stockTransfers.length,
      paymentVouchersCount: paymentVouchers.length,
      accountingEntriesCount: accountingEntries.length,
      customRolesCount: customRoles.length,
      securityLogsCount: securityLogs.length,
      approvalRequestsCount: approvalRequests.length,
      syncOperationsCount: syncOperations.length,
      syncConflictsCount: syncConflicts.length,
      devicesCount: devices.length,
      cloudBackupsCount: cloudBackups.length,
      pendingSyncCount: pendingSync.length,
      lastUpdatedAt: timestamps[0] ?? null,
    };
  }

  async exportBackup(): Promise<DatabaseBackupPayload> {
    const [
      businessProfile,
      shops,
      products,
      customers,
      suppliers,
      invoices,
      customerLedger,
      invoiceAudit,
      salesReturns,
      purchases,
      purchaseReturns,
      supplierLedger,
      stockMovements,
      stockBatches,
      stockTransfers,
      paymentVouchers,
      accountingEntries,
      customRoles,
      securityLogs,
      approvalRequests,
    ] = await Promise.all([
      this.getBusinessProfile(),
      this.listShops(),
      this.listProducts(),
      this.listCustomers(),
      this.listSuppliers(),
      this.listInvoices(),
      this.listCustomerLedger(),
      this.listInvoiceAudit(),
      this.listSalesReturns(),
      this.listPurchases(),
      this.listPurchaseReturns(),
      this.listSupplierLedger(),
      this.listStockMovements(),
      this.listStockBatches(),
      this.listStockTransfers(),
      this.listPaymentVouchers(),
      this.listAccountingEntries(),
      this.listCustomRoles(),
      this.listSecurityLogs(1000),
      this.listApprovalRequests(),
    ]);

    const db = await this.getDb();
    const tx = db.transaction(STORES.invoiceCounters, 'readonly');
    const invoiceCounters = await reqToPromise<InvoiceCounter[]>(
      tx.objectStore(STORES.invoiceCounters).getAll()
    );
    await txDone(tx);

    return {
      format: 'tradenova-erp-backup',
      schemaVersion: DB_VERSION,
      exportedAt: nowIso(),
      businessProfile,
      shops,
      products,
      customers,
      suppliers,
      invoices,
      customerLedger,
      invoiceAudit,
      salesReturns,
      invoiceCounters,
      purchases,
      purchaseReturns,
      supplierLedger,
      stockMovements,
      stockBatches,
      stockTransfers,
      paymentVouchers,
      accountingEntries,
      customRoles,
      securityLogs,
      approvalRequests,
    };
  }

  async importBackup(payload: DatabaseBackupPayload): Promise<void> {
    if (!payload || payload.format !== 'tradenova-erp-backup') {
      throw new Error('Invalid backup file format. Expected a TradeNova ERP JSON backup.');
    }

    const db = await this.getDb();
    const storeList: StoreName[] = [
      STORES.businessProfile,
      STORES.shops,
      STORES.products,
      STORES.customers,
      STORES.suppliers,
      STORES.invoices,
      STORES.customerLedger,
      STORES.invoiceAudit,
      STORES.salesReturns,
      STORES.invoiceCounters,
      STORES.purchases,
      STORES.purchaseReturns,
      STORES.supplierLedger,
      STORES.stockMovements,
      STORES.stockBatches,
      STORES.stockTransfers,
      STORES.paymentVouchers,
      STORES.accountingEntries,
      STORES.customRoles,
      STORES.securityLogs,
      STORES.approvalRequests,
    ];
    const tx = db.transaction(storeList, 'readwrite');

    if (payload.businessProfile) {
      tx.objectStore(STORES.businessProfile).put({ ...payload.businessProfile, id: PROFILE_ID, isDeleted: false });
    }

    if (Array.isArray(payload.shops)) {
      const store = tx.objectStore(STORES.shops);
      store.clear();
      for (const s of payload.shops) store.put({ ...s, isDeleted: false });
    }

    if (Array.isArray(payload.products)) {
      const store = tx.objectStore(STORES.products);
      store.clear();
      for (const p of payload.products) store.put({ ...p, isDeleted: false });
    }

    if (Array.isArray(payload.customers)) {
      const store = tx.objectStore(STORES.customers);
      store.clear();
      for (const c of payload.customers) store.put({ ...c, isDeleted: false });
    }

    if (Array.isArray(payload.suppliers)) {
      const store = tx.objectStore(STORES.suppliers);
      store.clear();
      for (const s of payload.suppliers) store.put({ ...s, isDeleted: false });
    }

    // Restore Phase 2 collections only if present (backward compatible with v1 backups)
    if (Array.isArray(payload.invoices)) {
      const store = tx.objectStore(STORES.invoices);
      store.clear();
      for (const inv of payload.invoices) store.put({ ...inv, isDeleted: false });
    }

    if (Array.isArray(payload.customerLedger)) {
      const store = tx.objectStore(STORES.customerLedger);
      store.clear();
      for (const l of payload.customerLedger) store.put({ ...l, isDeleted: false });
    }

    if (Array.isArray(payload.invoiceAudit)) {
      const store = tx.objectStore(STORES.invoiceAudit);
      store.clear();
      for (const a of payload.invoiceAudit) store.put(a);
    }

    if (Array.isArray(payload.salesReturns)) {
      const store = tx.objectStore(STORES.salesReturns);
      store.clear();
      for (const r of payload.salesReturns) store.put({ ...r, isDeleted: false });
    }

    if (Array.isArray(payload.invoiceCounters)) {
      const store = tx.objectStore(STORES.invoiceCounters);
      store.clear();
      for (const c of payload.invoiceCounters) store.put(c);
    }

    // Restore Phase 3 collections only if present (backward compatible with v1 & v2 backups)
    if (Array.isArray(payload.purchases)) {
      const store = tx.objectStore(STORES.purchases);
      store.clear();
      for (const p of payload.purchases) store.put({ ...p, isDeleted: false });
    }

    if (Array.isArray(payload.purchaseReturns)) {
      const store = tx.objectStore(STORES.purchaseReturns);
      store.clear();
      for (const r of payload.purchaseReturns) store.put({ ...r, isDeleted: false });
    }

    if (Array.isArray(payload.supplierLedger)) {
      const store = tx.objectStore(STORES.supplierLedger);
      store.clear();
      for (const l of payload.supplierLedger) store.put({ ...l, isDeleted: false });
    }

    if (Array.isArray(payload.stockMovements)) {
      const store = tx.objectStore(STORES.stockMovements);
      store.clear();
      for (const m of payload.stockMovements) store.put({ ...m, isDeleted: false });
    }

    if (Array.isArray(payload.stockBatches)) {
      const store = tx.objectStore(STORES.stockBatches);
      store.clear();
      for (const b of payload.stockBatches) store.put({ ...b, isDeleted: false });
    }

    if (Array.isArray(payload.stockTransfers)) {
      const store = tx.objectStore(STORES.stockTransfers);
      store.clear();
      for (const t of payload.stockTransfers) store.put({ ...t, isDeleted: false });
    }

    // Restore Phase 4 collections only if present (backward compatible with v1/v2/v3 backups)
    if (Array.isArray(payload.paymentVouchers)) {
      const store = tx.objectStore(STORES.paymentVouchers);
      store.clear();
      for (const v of payload.paymentVouchers) store.put({ ...v, isDeleted: false });
    }

    // Restore Phase 6 collections only if present (backward compatible with v1–v4 backups)
    if (Array.isArray(payload.accountingEntries)) {
      const store = tx.objectStore(STORES.accountingEntries);
      store.clear();
      for (const e of payload.accountingEntries) store.put({ ...e, isDeleted: false });
    }

    // Restore Phase 7 collections only if present (backward compatible with v1–v5 backups)
    if (Array.isArray(payload.customRoles)) {
      const store = tx.objectStore(STORES.customRoles);
      store.clear();
      for (const r of payload.customRoles) store.put({ ...r, isDeleted: false });
    }

    if (Array.isArray(payload.securityLogs)) {
      const store = tx.objectStore(STORES.securityLogs);
      store.clear();
      for (const l of payload.securityLogs) store.put(l);
    }

    if (Array.isArray(payload.approvalRequests)) {
      const store = tx.objectStore(STORES.approvalRequests);
      store.clear();
      for (const a of payload.approvalRequests) store.put(a);
    }

    await txDone(tx);
  }

  async resetAllData(): Promise<void> {
    const db = await this.getDb();
    const allStores = Object.values(STORES);
    const tx = db.transaction(allStores, 'readwrite');
    for (const storeName of allStores) {
      tx.objectStore(storeName).clear();
    }
    await txDone(tx);
  }
}
