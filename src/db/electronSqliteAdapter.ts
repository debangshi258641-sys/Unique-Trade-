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
  InvoiceMode,
  InvoicePayment,
  PaymentVoucher,
  Product,
  PurchaseInvoice,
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
import { isAllowedIpcChannel } from '../../electron/ipcChannels';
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
import type { ElectronBridge } from './futureAdapters';

/**
 * Renderer-side DatabaseAdapter used exclusively in Electron desktop mode.
 * Delegates every operation over allowlisted IPC channels to native
 * better-sqlite3 running in the main process.
 * Zero Node or Electron imports so Vite browser builds stay completely clean.
 */
export class ElectronSQLiteAdapter implements DatabaseAdapter {
  readonly adapterName = 'ElectronSQLiteAdapter';
  readonly storageEngine = 'SQLite (Electron)' as const;
  readonly schemaVersion = 7;

  private readonly bridge: ElectronBridge;

  constructor(bridge: ElectronBridge) {
    if (!bridge || !bridge.isElectron) {
      throw new Error('ElectronSQLiteAdapter requires a valid Electron IPC bridge.');
    }
    this.bridge = bridge;
  }

  private invoke<T>(channel: string, payload?: unknown): Promise<T> {
    if (!isAllowedIpcChannel(channel)) {
      return Promise.reject(new Error(`Blocked unauthorized IPC channel: ${channel}`));
    }
    return this.bridge.dbQuery<T>(channel, payload);
  }

  async initialize(): Promise<void> {
    await this.invoke<void>('db:initialize');
  }

  close(): void {
    void this.invoke<void>('db:close').catch(() => {});
  }

  // Admin Users & Staff
  getUserCount(): Promise<number> {
    return this.invoke<number>('db:getUserCount');
  }
  listUsers(): Promise<AdminUser[]> {
    return this.invoke<AdminUser[]>('db:listUsers');
  }
  getUserByEmail(email: string): Promise<AdminUser | null> {
    return this.invoke<AdminUser | null>('db:getUserByEmail', { email });
  }
  getUserById(id: string): Promise<AdminUser | null> {
    return this.invoke<AdminUser | null>('db:getUserById', { id });
  }
  createUser(input: CreateAdminUserInput): Promise<AdminUser> {
    return this.invoke<AdminUser>('db:createUser', input);
  }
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
  ): Promise<AdminUser> {
    return this.invoke<AdminUser>('db:updateUser', { id, patch });
  }

  // Business Profile
  getBusinessProfile(): Promise<BusinessProfile | null> {
    return this.invoke<BusinessProfile | null>('db:getBusinessProfile');
  }
  saveBusinessProfile(input: BusinessProfileInput): Promise<BusinessProfile> {
    return this.invoke<BusinessProfile>('db:saveBusinessProfile', input);
  }

  // Shops
  listShops(): Promise<Shop[]> {
    return this.invoke<Shop[]>('db:listShops');
  }
  createShop(input: ShopInput): Promise<Shop> {
    return this.invoke<Shop>('db:createShop', input);
  }
  updateShop(id: string, patch: Partial<ShopInput>): Promise<Shop> {
    return this.invoke<Shop>('db:updateShop', { id, patch });
  }
  deleteShop(id: string): Promise<void> {
    return this.invoke<void>('db:deleteShop', { id });
  }

  // Products
  listProducts(): Promise<Product[]> {
    return this.invoke<Product[]>('db:listProducts');
  }
  createProduct(input: ProductInput): Promise<Product> {
    return this.invoke<Product>('db:createProduct', input);
  }
  updateProduct(id: string, patch: Partial<ProductInput>): Promise<Product> {
    return this.invoke<Product>('db:updateProduct', { id, patch });
  }
  deleteProduct(id: string): Promise<void> {
    return this.invoke<void>('db:deleteProduct', { id });
  }
  importProductsCsvRows(
    rows: CsvProductImportRow[],
    shopId: string,
    actorName: string
  ): Promise<BulkProductImportResult> {
    return this.invoke<BulkProductImportResult>('db:importProductsCsvRows', {
      rows,
      shopId,
      actorName,
    });
  }

  // Customers
  listCustomers(): Promise<Customer[]> {
    return this.invoke<Customer[]>('db:listCustomers');
  }
  createCustomer(input: CustomerInput): Promise<Customer> {
    return this.invoke<Customer>('db:createCustomer', input);
  }
  updateCustomer(id: string, patch: Partial<CustomerInput>): Promise<Customer> {
    return this.invoke<Customer>('db:updateCustomer', { id, patch });
  }
  deleteCustomer(id: string): Promise<void> {
    return this.invoke<void>('db:deleteCustomer', { id });
  }

  // Suppliers
  listSuppliers(): Promise<Supplier[]> {
    return this.invoke<Supplier[]>('db:listSuppliers');
  }
  createSupplier(input: SupplierInput): Promise<Supplier> {
    return this.invoke<Supplier>('db:createSupplier', input);
  }
  updateSupplier(id: string, patch: Partial<SupplierInput>): Promise<Supplier> {
    return this.invoke<Supplier>('db:updateSupplier', { id, patch });
  }
  deleteSupplier(id: string): Promise<void> {
    return this.invoke<void>('db:deleteSupplier', { id });
  }

  // Billing & Invoices
  listInvoices(): Promise<Invoice[]> {
    return this.invoke<Invoice[]>('db:listInvoices');
  }
  getNextInvoiceNumberPreview(
    prefix: string,
    financialYear: string,
    mode: InvoiceMode
  ): Promise<string> {
    return this.invoke<string>('db:getNextInvoiceNumberPreview', {
      prefix,
      financialYear,
      mode,
    });
  }
  saveDraftInvoice(input: InvoiceSubmissionInput): Promise<Invoice> {
    return this.invoke<Invoice>('db:saveDraftInvoice', input);
  }
  finalizeInvoice(input: InvoiceSubmissionInput): Promise<Invoice> {
    return this.invoke<Invoice>('db:finalizeInvoice', input);
  }
  recordInvoicePayment(
    invoiceId: string,
    payment: InvoicePayment,
    actorName: string
  ): Promise<Invoice> {
    return this.invoke<Invoice>('db:recordInvoicePayment', {
      invoiceId,
      payment,
      actorName,
    });
  }
  cancelInvoice(invoiceId: string, reason: string, actorName: string): Promise<Invoice> {
    return this.invoke<Invoice>('db:cancelInvoice', { invoiceId, reason, actorName });
  }
  deleteDraftInvoice(invoiceId: string): Promise<void> {
    return this.invoke<void>('db:deleteDraftInvoice', { invoiceId });
  }

  // Sales Returns & Audit History
  listSalesReturns(): Promise<SalesReturn[]> {
    return this.invoke<SalesReturn[]>('db:listSalesReturns');
  }
  createSalesReturn(input: SalesReturnInput): Promise<SalesReturn> {
    return this.invoke<SalesReturn>('db:createSalesReturn', input);
  }
  listInvoiceAudit(invoiceId?: string): Promise<InvoiceAuditEntry[]> {
    return this.invoke<InvoiceAuditEntry[]>('db:listInvoiceAudit', { invoiceId });
  }
  listCustomerLedger(customerId?: string): Promise<CustomerLedgerEntry[]> {
    return this.invoke<CustomerLedgerEntry[]>('db:listCustomerLedger', { customerId });
  }

  // Purchases & Supplier Ledger
  listPurchases(): Promise<PurchaseInvoice[]> {
    return this.invoke<PurchaseInvoice[]>('db:listPurchases');
  }
  getNextPurchaseRefPreview(prefix: string, financialYear: string): Promise<string> {
    return this.invoke<string>('db:getNextPurchaseRefPreview', { prefix, financialYear });
  }
  saveDraftPurchase(input: PurchaseSubmissionInput): Promise<PurchaseInvoice> {
    return this.invoke<PurchaseInvoice>('db:saveDraftPurchase', input);
  }
  finalizePurchase(input: PurchaseSubmissionInput): Promise<PurchaseInvoice> {
    return this.invoke<PurchaseInvoice>('db:finalizePurchase', input);
  }
  deleteDraftPurchase(purchaseId: string): Promise<void> {
    return this.invoke<void>('db:deleteDraftPurchase', { purchaseId });
  }
  recordPurchasePayment(
    purchaseId: string,
    payment: InvoicePayment,
    actorName: string
  ): Promise<PurchaseInvoice> {
    return this.invoke<PurchaseInvoice>('db:recordPurchasePayment', {
      purchaseId,
      payment,
      actorName,
    });
  }
  listPurchaseReturns(): Promise<PurchaseReturn[]> {
    return this.invoke<PurchaseReturn[]>('db:listPurchaseReturns');
  }
  createPurchaseReturn(input: PurchaseReturnInput): Promise<PurchaseReturn> {
    return this.invoke<PurchaseReturn>('db:createPurchaseReturn', input);
  }
  listSupplierLedger(supplierId?: string): Promise<SupplierLedgerEntry[]> {
    return this.invoke<SupplierLedgerEntry[]>('db:listSupplierLedger', { supplierId });
  }

  // Stock Management
  listStockMovements(productId?: string): Promise<StockMovement[]> {
    return this.invoke<StockMovement[]>('db:listStockMovements', { productId });
  }
  listStockBatches(productId?: string): Promise<StockBatch[]> {
    return this.invoke<StockBatch[]>('db:listStockBatches', { productId });
  }
  listStockTransfers(): Promise<StockTransfer[]> {
    return this.invoke<StockTransfer[]>('db:listStockTransfers');
  }
  adjustStock(
    input: StockAdjustmentInput
  ): Promise<{ product: Product; movement: StockMovement }> {
    return this.invoke<{ product: Product; movement: StockMovement }>('db:adjustStock', input);
  }
  transferStock(input: StockTransferInput): Promise<StockTransfer> {
    return this.invoke<StockTransfer>('db:transferStock', input);
  }

  // Khata Vouchers
  listPaymentVouchers(
    partyType?: 'customer' | 'supplier',
    partyId?: string
  ): Promise<PaymentVoucher[]> {
    return this.invoke<PaymentVoucher[]>('db:listPaymentVouchers', { partyType, partyId });
  }
  recordCustomerVoucher(input: CustomerVoucherInput): Promise<{
    voucher: PaymentVoucher;
    ledgerEntry: CustomerLedgerEntry;
    updatedInvoice?: Invoice;
  }> {
    return this.invoke('db:recordCustomerVoucher', input);
  }
  recordSupplierVoucher(input: SupplierVoucherInput): Promise<{
    voucher: PaymentVoucher;
    ledgerEntry: SupplierLedgerEntry;
    updatedPurchase?: PurchaseInvoice;
  }> {
    return this.invoke('db:recordSupplierVoucher', input);
  }

  // Accounting Entries
  listAccountingEntries(entryKind?: AccountingEntryKind): Promise<AccountingEntry[]> {
    return this.invoke<AccountingEntry[]>('db:listAccountingEntries', { entryKind });
  }
  createAccountingEntry(input: AccountingEntryInput): Promise<AccountingEntry> {
    return this.invoke<AccountingEntry>('db:createAccountingEntry', input);
  }
  deleteAccountingEntry(id: string): Promise<void> {
    return this.invoke<void>('db:deleteAccountingEntry', { id });
  }

  // RBAC, Security Logs & Approvals
  listCustomRoles(): Promise<RoleDefinition[]> {
    return this.invoke<RoleDefinition[]>('db:listCustomRoles');
  }
  saveCustomRole(input: SaveCustomRoleInput): Promise<RoleDefinition> {
    return this.invoke<RoleDefinition>('db:saveCustomRole', input);
  }
  deleteCustomRole(id: string): Promise<void> {
    return this.invoke<void>('db:deleteCustomRole', { id });
  }
  listSecurityLogs(limit?: number): Promise<SecurityLogEntry[]> {
    return this.invoke<SecurityLogEntry[]>('db:listSecurityLogs', { limit });
  }
  appendSecurityLog(input: AppendSecurityLogInput): Promise<SecurityLogEntry> {
    return this.invoke<SecurityLogEntry>('db:appendSecurityLog', input);
  }
  listApprovalRequests(): Promise<ApprovalRequest[]> {
    return this.invoke<ApprovalRequest[]>('db:listApprovalRequests');
  }
  createApprovalRequest(input: CreateApprovalRequestInput): Promise<ApprovalRequest> {
    return this.invoke<ApprovalRequest>('db:createApprovalRequest', input);
  }
  resolveApprovalRequest(
    id: string,
    status: 'approved' | 'rejected',
    reviewedByName: string,
    reviewNotes?: string
  ): Promise<ApprovalRequest> {
    return this.invoke<ApprovalRequest>('db:resolveApprovalRequest', {
      id,
      status,
      reviewedByName,
      reviewNotes,
    });
  }

  // Phase 8 Sync Engine metadata
  listSyncOperations(): Promise<SyncOperationRecord[]> {
    return this.invoke<SyncOperationRecord[]>('db:listSyncOperations');
  }
  upsertSyncOperation(op: SyncOperationRecord): Promise<SyncOperationRecord> {
    return this.invoke<SyncOperationRecord>('db:upsertSyncOperation', op);
  }
  listSyncConflicts(): Promise<SyncConflictRecord[]> {
    return this.invoke<SyncConflictRecord[]>('db:listSyncConflicts');
  }
  upsertSyncConflict(conflict: SyncConflictRecord): Promise<SyncConflictRecord> {
    return this.invoke<SyncConflictRecord>('db:upsertSyncConflict', conflict);
  }
  listSyncLogs(limit?: number): Promise<SyncLogEntry[]> {
    return this.invoke<SyncLogEntry[]>('db:listSyncLogs', { limit });
  }
  appendSyncLog(entry: Omit<SyncLogEntry, 'id' | 'timestamp'>): Promise<SyncLogEntry> {
    return this.invoke<SyncLogEntry>('db:appendSyncLog', entry);
  }
  listDevices(): Promise<RegisteredDevice[]> {
    return this.invoke<RegisteredDevice[]>('db:listDevices');
  }
  upsertDevice(device: RegisteredDevice): Promise<RegisteredDevice> {
    return this.invoke<RegisteredDevice>('db:upsertDevice', device);
  }
  listBackupMetadata(): Promise<CloudBackupMetadata[]> {
    return this.invoke<CloudBackupMetadata[]>('db:listBackupMetadata');
  }
  saveBackupMetadata(meta: CloudBackupMetadata): Promise<CloudBackupMetadata> {
    return this.invoke<CloudBackupMetadata>('db:saveBackupMetadata', meta);
  }
  listPendingSyncItems(): Promise<SyncOutboxItem[]> {
    return this.invoke<SyncOutboxItem[]>('db:listPendingSyncItems');
  }

  // Diagnostics & Backup
  getStats(): Promise<DatabaseStats> {
    return this.invoke<DatabaseStats>('db:getStats');
  }
  exportBackup(): Promise<DatabaseBackupPayload> {
    return this.invoke<DatabaseBackupPayload>('db:exportBackup');
  }
  importBackup(payload: DatabaseBackupPayload): Promise<void> {
    return this.invoke<void>('db:importBackup', payload);
  }
  resetAllData(): Promise<void> {
    return this.invoke<void>('db:resetAllData');
  }
}
