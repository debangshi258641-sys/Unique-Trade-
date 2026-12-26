import type {
  AccountingEntry,
  AccountingEntryCategory,
  AccountingEntryKind,
  AdminUser,
  ApprovalRequest,
  ApprovalRequestType,
  BusinessProfile,
  CloudBackupMetadata,
  Customer,
  CustomerLedgerEntry,
  DatabaseBackupPayload,
  DatabaseStats,
  DiscountType,
  Invoice,
  InvoiceAuditEntry,
  InvoiceLineInput,
  InvoiceMode,
  CustomerVoucherKind,
  InvoicePayment,
  PaymentMethod,
  PaymentVoucher,
  PermissionKey,
  Product,
  ProductUnit,
  PurchaseInvoice,
  PurchaseLineInput,
  PurchaseReturn,
  PurchaseReturnLine,
  RegisteredDevice,
  RoleDefinition,
  SalesReturn,
  SalesReturnLine,
  SecurityLogEntry,
  SecurityLogEventType,
  SecurityLogSeverity,
  Shop,
  StockBatch,
  StockMovement,
  StockMovementType,
  StockTransfer,
  Supplier,
  SupplierLedgerEntry,
  SupplierVoucherKind,
  SyncConflictRecord,
  SyncLogEntry,
  SyncOperationRecord,
  SyncOutboxItem,
  TaxPricingMode,
  UserRoleId,
} from '@/src/types/erp';

export type ProductInput = Omit<Product, 'id' | 'createdAt' | 'updatedAt' | 'version' | 'syncStatus' | 'isDeleted'>;
export type CustomerInput = Omit<Customer, 'id' | 'createdAt' | 'updatedAt' | 'version' | 'syncStatus' | 'isDeleted'>;
export type SupplierInput = Omit<Supplier, 'id' | 'createdAt' | 'updatedAt' | 'version' | 'syncStatus' | 'isDeleted'>;
export type ShopInput = Omit<Shop, 'id' | 'createdAt' | 'updatedAt' | 'version' | 'syncStatus' | 'isDeleted'>;
export type BusinessProfileInput = Omit<
  BusinessProfile,
  'id' | 'createdAt' | 'updatedAt' | 'version' | 'syncStatus' | 'isDeleted'
>;

export interface CreateAdminUserInput {
  fullName: string;
  email: string;
  phone: string;
  passwordHash: string;
  passwordSalt: string;
  role?: UserRoleId;
  isActive?: boolean;
  assignedShopIds?: string[];
  customPermissions?: Partial<Record<PermissionKey, boolean>>;
  createdBy?: string;
}

export interface SaveCustomRoleInput {
  id?: string;
  name: string;
  description: string;
  permissions: PermissionKey[];
}

export interface AppendSecurityLogInput {
  eventType: SecurityLogEventType;
  severity: SecurityLogSeverity;
  userId?: string;
  actorName: string;
  actorEmail?: string;
  module: string;
  summary: string;
  details?: string;
  shopId?: string;
}

export interface CreateApprovalRequestInput {
  requestType: ApprovalRequestType;
  title: string;
  description: string;
  amount?: number;
  shopId?: string;
  shopName?: string;
  referenceNumber?: string;
  requestedById?: string;
  requestedByName: string;
}

export interface InvoiceSubmissionInput {
  draftId?: string;
  idempotencyKey: string;
  mode: InvoiceMode;
  taxPricingMode: TaxPricingMode;
  invoiceDate: string;
  shopId: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  customerGstin: string;
  billingAddress: string;
  shippingAddress: string;
  placeOfSupply: string;
  lines: InvoiceLineInput[];
  invoiceDiscountType: DiscountType;
  invoiceDiscountValue: number;
  freightCharge: number;
  packingCharge: number;
  freightTaxRate: number;
  applyRoundOff: boolean;
  payments: InvoicePayment[];
  notes: string;
  actorName: string;
}

export interface SalesReturnInput {
  originalInvoiceId: string;
  returnDate: string;
  reason: string;
  items: SalesReturnLine[];
  actorName: string;
}

export interface PurchaseSubmissionInput {
  draftId?: string;
  idempotencyKey: string;
  supplierInvoiceNumber: string;
  supplierId: string;
  supplierName: string;
  supplierPhone: string;
  supplierGstin: string;
  supplierState: string;
  shopId: string;
  mode: InvoiceMode;
  taxPricingMode: TaxPricingMode;
  purchaseDate: string;
  lines: PurchaseLineInput[];
  invoiceDiscountType: DiscountType;
  invoiceDiscountValue: number;
  freightCharge: number;
  packingCharge: number;
  freightTaxRate: number;
  applyRoundOff: boolean;
  payments: InvoicePayment[];
  notes: string;
  actorName: string;
}

export interface PurchaseReturnInput {
  originalPurchaseId: string;
  returnDate: string;
  reason: string;
  items: PurchaseReturnLine[];
  actorName: string;
}

export interface StockAdjustmentInput {
  productId: string;
  movementType: Extract<StockMovementType, 'opening_stock' | 'stock_in' | 'stock_out' | 'adjustment' | 'damaged'>;
  movementDate: string;
  quantity: number; // positive qty for opening/stock_in/stock_out/damaged; target or signed delta for adjustment
  adjustmentMode?: 'add' | 'remove' | 'set';
  unitCost?: number; // per base unit (optional; defaults to current product.purchasePrice)
  batchNumber?: string;
  expiryDate?: string;
  reason: string;
  actorName: string;
}

export interface StockTransferInput {
  fromShopId: string;
  toShopId: string;
  productId: string;
  quantity: number; // in product's base unit
  transferDate: string;
  notes: string;
  actorName: string;
}

export interface CsvProductImportRow {
  name: string;
  sku: string;
  hsnCode?: string;
  barcode?: string;
  category?: string;
  brand?: string;
  unit?: ProductUnit;
  purchasePrice?: number;
  sellingPrice?: number;
  mrp?: number;
  gstRate?: number;
  stockQty?: number;
  reorderLevel?: number;
  minStockLevel?: number;
  warehouseLocation?: string;
  notes?: string;
}

export interface BulkProductImportResult {
  createdCount: number;
  skippedCount: number;
  errors: string[];
}

export interface CustomerVoucherInput {
  idempotencyKey: string;
  customerId: string;
  shopId: string;
  kind: CustomerVoucherKind;
  amount: number;
  paymentMethod: Exclude<PaymentMethod, 'credit'>;
  reference: string;
  voucherDate: string; // YYYY-MM-DD
  linkedInvoiceId?: string;
  notes: string;
  actorName: string;
}

export interface SupplierVoucherInput {
  idempotencyKey: string;
  supplierId: string;
  shopId: string;
  kind: SupplierVoucherKind;
  amount: number;
  paymentMethod: Exclude<PaymentMethod, 'credit'>;
  reference: string;
  voucherDate: string; // YYYY-MM-DD
  linkedPurchaseId?: string;
  notes: string;
  actorName: string;
}

export interface AccountingEntryInput {
  entryKind: AccountingEntryKind;
  category: AccountingEntryCategory;
  shopId: string;
  amount: number;
  paymentMethod: Exclude<PaymentMethod, 'credit'>;
  entryDate: string; // YYYY-MM-DD
  reference: string;
  partyOrVendor: string;
  notes: string;
  actorName: string;
}

/**
 * Storage-engine agnostic persistence contract for TradeNova ERP.
 *
 * Phase 1/2/3 uses IndexedDBAdapter in browser preview.
 * Future Windows Electron EXE builds can swap in ElectronSQLiteAdapter (IPC -> better-sqlite3)
 * with zero UI component rewrites.
 */
export interface DatabaseAdapter {
  readonly adapterName: string;
  readonly storageEngine: 'IndexedDB' | 'SQLite (Electron)';
  readonly schemaVersion: number;

  initialize(): Promise<void>;
  close(): void;

  // Admin Users & Staff
  getUserCount(): Promise<number>;
  listUsers(): Promise<AdminUser[]>;
  getUserByEmail(email: string): Promise<AdminUser | null>;
  getUserById(id: string): Promise<AdminUser | null>;
  createUser(input: CreateAdminUserInput): Promise<AdminUser>;
  updateUser(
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
  ): Promise<AdminUser>;

  // Business Profile
  getBusinessProfile(): Promise<BusinessProfile | null>;
  saveBusinessProfile(input: BusinessProfileInput): Promise<BusinessProfile>;

  // Shops
  listShops(): Promise<Shop[]>;
  createShop(input: ShopInput): Promise<Shop>;
  updateShop(id: string, patch: Partial<ShopInput>): Promise<Shop>;
  deleteShop(id: string): Promise<void>;

  // Products
  listProducts(): Promise<Product[]>;
  createProduct(input: ProductInput): Promise<Product>;
  updateProduct(id: string, patch: Partial<ProductInput>): Promise<Product>;
  deleteProduct(id: string): Promise<void>;
  importProductsCsvRows(
    rows: CsvProductImportRow[],
    shopId: string,
    actorName: string
  ): Promise<BulkProductImportResult>;

  // Customers
  listCustomers(): Promise<Customer[]>;
  createCustomer(input: CustomerInput): Promise<Customer>;
  updateCustomer(id: string, patch: Partial<CustomerInput>): Promise<Customer>;
  deleteCustomer(id: string): Promise<void>;

  // Suppliers
  listSuppliers(): Promise<Supplier[]>;
  createSupplier(input: SupplierInput): Promise<Supplier>;
  updateSupplier(id: string, patch: Partial<SupplierInput>): Promise<Supplier>;
  deleteSupplier(id: string): Promise<void>;

  // Billing & Invoices (Phase 2 — transactional)
  listInvoices(): Promise<Invoice[]>;
  getNextInvoiceNumberPreview(prefix: string, financialYear: string, mode: InvoiceMode): Promise<string>;
  saveDraftInvoice(input: InvoiceSubmissionInput): Promise<Invoice>;
  finalizeInvoice(input: InvoiceSubmissionInput): Promise<Invoice>;
  recordInvoicePayment(invoiceId: string, payment: InvoicePayment, actorName: string): Promise<Invoice>;
  cancelInvoice(invoiceId: string, reason: string, actorName: string): Promise<Invoice>;
  deleteDraftInvoice(invoiceId: string): Promise<void>;

  // Sales Returns & Audit History
  listSalesReturns(): Promise<SalesReturn[]>;
  createSalesReturn(input: SalesReturnInput): Promise<SalesReturn>;
  listInvoiceAudit(invoiceId?: string): Promise<InvoiceAuditEntry[]>;

  // Customer Ledger
  listCustomerLedger(customerId?: string): Promise<CustomerLedgerEntry[]>;

  // Purchases, Returns & Supplier Ledger (Phase 3 — transactional)
  listPurchases(): Promise<PurchaseInvoice[]>;
  getNextPurchaseRefPreview(prefix: string, financialYear: string): Promise<string>;
  saveDraftPurchase(input: PurchaseSubmissionInput): Promise<PurchaseInvoice>;
  finalizePurchase(input: PurchaseSubmissionInput): Promise<PurchaseInvoice>;
  deleteDraftPurchase(purchaseId: string): Promise<void>;
  recordPurchasePayment(purchaseId: string, payment: InvoicePayment, actorName: string): Promise<PurchaseInvoice>;
  listPurchaseReturns(): Promise<PurchaseReturn[]>;
  createPurchaseReturn(input: PurchaseReturnInput): Promise<PurchaseReturn>;
  listSupplierLedger(supplierId?: string): Promise<SupplierLedgerEntry[]>;

  // Stock Management, Batches & Inter-Shop Transfers (Phase 3 — transactional)
  listStockMovements(productId?: string): Promise<StockMovement[]>;
  listStockBatches(productId?: string): Promise<StockBatch[]>;
  listStockTransfers(): Promise<StockTransfer[]>;
  adjustStock(input: StockAdjustmentInput): Promise<{ product: Product; movement: StockMovement }>;
  transferStock(input: StockTransferInput): Promise<StockTransfer>;

  // Customer & Supplier Khata Vouchers (Phase 4 — transactional)
  listPaymentVouchers(partyType?: 'customer' | 'supplier', partyId?: string): Promise<PaymentVoucher[]>;
  recordCustomerVoucher(input: CustomerVoucherInput): Promise<{
    voucher: PaymentVoucher;
    ledgerEntry: CustomerLedgerEntry;
    updatedInvoice?: Invoice;
  }>;
  recordSupplierVoucher(input: SupplierVoucherInput): Promise<{
    voucher: PaymentVoucher;
    ledgerEntry: SupplierLedgerEntry;
    updatedPurchase?: PurchaseInvoice;
  }>;

  // Expenses & Other Income (Phase 6)
  listAccountingEntries(entryKind?: AccountingEntryKind): Promise<AccountingEntry[]>;
  createAccountingEntry(input: AccountingEntryInput): Promise<AccountingEntry>;
  deleteAccountingEntry(id: string): Promise<void>;

  // Roles, Security Logs & Approvals (Phase 7)
  listCustomRoles(): Promise<RoleDefinition[]>;
  saveCustomRole(input: SaveCustomRoleInput): Promise<RoleDefinition>;
  deleteCustomRole(id: string): Promise<void>;
  listSecurityLogs(limit?: number): Promise<SecurityLogEntry[]>;
  appendSecurityLog(input: AppendSecurityLogInput): Promise<SecurityLogEntry>;
  listApprovalRequests(): Promise<ApprovalRequest[]>;
  createApprovalRequest(input: CreateApprovalRequestInput): Promise<ApprovalRequest>;
  resolveApprovalRequest(
    id: string,
    status: 'approved' | 'rejected',
    reviewedByName: string,
    reviewNotes?: string
  ): Promise<ApprovalRequest>;

  // Offline Sync Engine, Conflicts, Devices & Cloud Backups (Phase 8)
  listSyncOperations(): Promise<SyncOperationRecord[]>;
  upsertSyncOperation(op: SyncOperationRecord): Promise<SyncOperationRecord>;
  listSyncConflicts(): Promise<SyncConflictRecord[]>;
  upsertSyncConflict(conflict: SyncConflictRecord): Promise<SyncConflictRecord>;
  listSyncLogs(limit?: number): Promise<SyncLogEntry[]>;
  appendSyncLog(entry: Omit<SyncLogEntry, 'id' | 'timestamp'>): Promise<SyncLogEntry>;
  listDevices(): Promise<RegisteredDevice[]>;
  upsertDevice(device: RegisteredDevice): Promise<RegisteredDevice>;
  listBackupMetadata(): Promise<CloudBackupMetadata[]>;
  saveBackupMetadata(meta: CloudBackupMetadata): Promise<CloudBackupMetadata>;

  // Sync outbox (for future Firebase Cloud Sync)
  listPendingSyncItems(): Promise<SyncOutboxItem[]>;

  // Diagnostics & Backup
  getStats(): Promise<DatabaseStats>;
  exportBackup(): Promise<DatabaseBackupPayload>;
  importBackup(payload: DatabaseBackupPayload): Promise<void>;
  resetAllData(): Promise<void>;
}

/**
 * Contract for future Firebase / cloud delta synchronization.
 */
export interface CloudSyncAdapter {
  readonly providerName: string;
  readonly isConfigured: boolean;
  pushPendingChanges(items: SyncOutboxItem[]): Promise<{ syncedIds: string[]; errors: string[] }>;
  pullRemoteChanges(sinceIso: string | null): Promise<{ appliedCount: number; conflicts: number }>;
}
