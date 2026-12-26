/**
 * Allowlist of IPC channels shared between Electron main/preload and the
 * renderer ElectronSQLiteAdapter. Pure TypeScript (no Node/Electron imports).
 */

export const DB_IPC_CHANNELS = [
  'db:initialize',
  'db:close',
  // Users
  'db:getUserCount',
  'db:listUsers',
  'db:getUserByEmail',
  'db:getUserById',
  'db:createUser',
  'db:updateUser',
  // Business Profile
  'db:getBusinessProfile',
  'db:saveBusinessProfile',
  // Shops
  'db:listShops',
  'db:createShop',
  'db:updateShop',
  'db:deleteShop',
  // Products
  'db:listProducts',
  'db:createProduct',
  'db:updateProduct',
  'db:deleteProduct',
  'db:importProductsCsvRows',
  // Customers
  'db:listCustomers',
  'db:createCustomer',
  'db:updateCustomer',
  'db:deleteCustomer',
  // Suppliers
  'db:listSuppliers',
  'db:createSupplier',
  'db:updateSupplier',
  'db:deleteSupplier',
  // Invoices & Sales Returns
  'db:listInvoices',
  'db:getNextInvoiceNumberPreview',
  'db:saveDraftInvoice',
  'db:finalizeInvoice',
  'db:recordInvoicePayment',
  'db:cancelInvoice',
  'db:deleteDraftInvoice',
  'db:listSalesReturns',
  'db:createSalesReturn',
  'db:listInvoiceAudit',
  'db:listCustomerLedger',
  // Purchases & Supplier Ledger
  'db:listPurchases',
  'db:getNextPurchaseRefPreview',
  'db:saveDraftPurchase',
  'db:finalizePurchase',
  'db:deleteDraftPurchase',
  'db:recordPurchasePayment',
  'db:listPurchaseReturns',
  'db:createPurchaseReturn',
  'db:listSupplierLedger',
  // Stock
  'db:listStockMovements',
  'db:listStockBatches',
  'db:listStockTransfers',
  'db:adjustStock',
  'db:transferStock',
  // Khata Vouchers & Accounting
  'db:listPaymentVouchers',
  'db:recordCustomerVoucher',
  'db:recordSupplierVoucher',
  'db:listAccountingEntries',
  'db:createAccountingEntry',
  'db:deleteAccountingEntry',
  // RBAC, Logs & Approvals
  'db:listCustomRoles',
  'db:saveCustomRole',
  'db:deleteCustomRole',
  'db:listSecurityLogs',
  'db:appendSecurityLog',
  'db:listApprovalRequests',
  'db:createApprovalRequest',
  'db:resolveApprovalRequest',
  // Cloud Sync Engine metadata & logs (Phase 8)
  'db:listSyncOperations',
  'db:upsertSyncOperation',
  'db:listSyncConflicts',
  'db:upsertSyncConflict',
  'db:listSyncLogs',
  'db:appendSyncLog',
  'db:listDevices',
  'db:upsertDevice',
  'db:listBackupMetadata',
  'db:saveBackupMetadata',
  'db:listPendingSyncItems',
  // Diagnostics & Backup
  'db:getStats',
  'db:validateIntegrity',
  'db:exportBackup',
  'db:importBackup',
  'db:resetAllData',
] as const;

export const APP_IPC_CHANNELS = [
  'app:getInfo',
  'app:getDatabaseInfo',
  'app:printCurrent',
  'app:savePdf',
  'app:saveBackupFile',
  'app:openBackupFile',
] as const;

export type DbIpcChannel = (typeof DB_IPC_CHANNELS)[number];
export type AppIpcChannel = (typeof APP_IPC_CHANNELS)[number];
export type AllowedIpcChannel = DbIpcChannel | AppIpcChannel;

const ALLOWED_SET = new Set<string>([...DB_IPC_CHANNELS, ...APP_IPC_CHANNELS]);

export function isAllowedIpcChannel(channel: string): channel is AllowedIpcChannel {
  return ALLOWED_SET.has(channel);
}
