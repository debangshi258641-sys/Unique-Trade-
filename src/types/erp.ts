export type SyncStatus = 'local_only' | 'pending_push' | 'synced' | 'conflict';

export type ThemeMode = 'light' | 'dark' | 'system';

export type NavModule =
  | 'dashboard'
  | 'billing'
  | 'inventory'
  | 'customers'
  | 'suppliers'
  | 'purchases'
  | 'khata'
  | 'reports'
  | 'profit_loss'
  | 'shops'
  | 'admin_security'
  | 'cloud_sync'
  | 'settings';

export type ProductUnit =
  | 'pcs'
  | 'box'
  | 'carton'
  | 'pack'
  | 'kg'
  | 'gm'
  | 'ltr'
  | 'ml'
  | 'dozen'
  | 'meter'
  | 'set';

export type CustomerType = 'Retailer' | 'Wholesaler' | 'Distributor' | 'Institutional';

export type BalanceType = 'receivable' | 'payable' | 'advance' | 'settled';

export type BusinessType =
  | 'Wholesale Distributor'
  | 'FMCG Stockist'
  | 'Trading & Supply'
  | 'Hardware & Electrical'
  | 'Textiles & Apparel'
  | 'Pharma Wholesale'
  | 'Other';

export interface BaseRecord {
  id: string;
  createdAt: string;
  updatedAt: string;
  version: number;
  syncStatus: SyncStatus;
  isDeleted: boolean;
}

export type LegacyUserRole = 'admin' | 'manager' | 'cashier';

export type BuiltinRoleId =
  | 'super_admin'
  | 'business_owner'
  | 'business_admin'
  | 'shop_manager'
  | 'accountant'
  | 'billing_operator'
  | 'inventory_manager'
  | 'purchase_manager'
  | 'sales_executive'
  | 'viewer';

export type UserRoleId = LegacyUserRole | BuiltinRoleId | (string & {});

export type PermissionKey =
  // Dashboard
  | 'view_dashboard'
  | 'view_financial_summary'
  | 'view_consolidated_reports'
  // Billing
  | 'create_invoice'
  | 'edit_draft_invoice'
  | 'finalize_invoice'
  | 'cancel_invoice'
  | 'apply_discount'
  | 'change_product_price'
  | 'approve_credit_sales'
  | 'print_invoice'
  | 'download_pdf'
  | 'share_invoice'
  // Inventory
  | 'view_products'
  | 'add_product'
  | 'edit_product'
  | 'archive_product'
  | 'view_purchase_price'
  | 'adjust_stock'
  | 'transfer_stock'
  | 'manage_warehouse'
  // Purchases
  | 'create_purchase'
  | 'approve_purchase'
  | 'purchase_return'
  | 'supplier_payment'
  // Accounts
  | 'view_customer_khata'
  | 'receive_payment'
  | 'view_supplier_khata'
  | 'manage_expenses'
  | 'create_journal_entry'
  | 'view_profit_loss'
  | 'view_trial_balance'
  // Administration
  | 'manage_staff'
  | 'manage_roles'
  | 'view_audit_logs'
  | 'manage_approvals'
  | 'manage_shops'
  | 'manage_backups';

export interface RoleDefinition {
  id: string;
  name: string;
  description: string;
  isSystem: boolean;
  permissions: PermissionKey[];
  createdAt?: string;
  updatedAt?: string;
  isDeleted?: boolean;
}

export interface AdminUser extends BaseRecord {
  fullName: string;
  email: string;
  phone: string;
  role: UserRoleId;
  passwordHash: string;
  passwordSalt: string;
  lastLoginAt?: string;
  isActive?: boolean;
  assignedShopIds?: string[];
  customPermissions?: Partial<Record<PermissionKey, boolean>>;
  failedLoginAttempts?: number;
  lockedUntil?: string;
  createdBy?: string;
}

export interface SafeAdminUser {
  id: string;
  fullName: string;
  email: string;
  phone: string;
  role: UserRoleId;
  lastLoginAt?: string;
  createdAt: string;
  isActive?: boolean;
  assignedShopIds?: string[];
  customPermissions?: Partial<Record<PermissionKey, boolean>>;
  failedLoginAttempts?: number;
  lockedUntil?: string;
  createdBy?: string;
}

export interface BusinessProfile extends BaseRecord {
  legalName: string;
  tradeName: string;
  businessType: BusinessType;
  gstin: string;
  pan: string;
  email: string;
  phone: string;
  address: string;
  city: string;
  state: string;
  pincode: string;
  currency: 'INR';
  financialYearStartMonth: number; // 4 = April
  defaultGstRate: number;
  invoicePrefix: string;
  defaultPaymentTermsDays: number;
  setupCompleted: boolean;
}

export interface Shop extends BaseRecord {
  name: string;
  code: string;
  managerName: string;
  phone: string;
  email: string;
  gstin: string;
  address: string;
  city: string;
  state: string;
  pincode: string;
  isPrimary: boolean;
  isActive: boolean;
  openingDate: string;
  notes: string;
}

export interface Product extends BaseRecord {
  name: string;
  sku: string;
  hsnCode: string;
  barcode: string;
  category: string;
  brand: string;
  unit: ProductUnit;
  purchasePrice: number;
  sellingPrice: number;
  mrp: number;
  gstRate: number;
  stockQty: number;
  reorderLevel: number;
  minStockLevel?: number;
  warehouseLocation?: string;
  shopId: string;
  notes: string;
}

export interface Customer extends BaseRecord {
  name: string;
  contactPerson: string;
  phone: string;
  email: string;
  gstin: string;
  customerType: CustomerType;
  address: string;
  city: string;
  state: string;
  pincode: string;
  creditLimit: number;
  paymentTermsDays?: number;
  openingBalance: number;
  openingBalanceType: 'receivable' | 'advance';
  shopId: string;
  notes: string;
}

export interface Supplier extends BaseRecord {
  name: string;
  contactPerson: string;
  phone: string;
  email: string;
  gstin: string;
  category: string;
  address: string;
  city: string;
  state: string;
  pincode: string;
  paymentTermsDays: number;
  openingBalance: number;
  openingBalanceType: 'payable' | 'advance';
  shopId: string;
  notes: string;
}

export type InvoiceMode = 'gst' | 'non_gst';

export type TaxPricingMode = 'exclusive' | 'inclusive';

export type DiscountType = 'percent' | 'fixed';

export type InvoiceStatus = 'draft' | 'finalized' | 'cancelled';

export type PaymentMethod = 'cash' | 'upi' | 'bank_transfer' | 'cheque' | 'card' | 'credit';

export type PaymentStatus = 'paid' | 'partial' | 'unpaid';

export interface InvoiceLineInput {
  lineId: string;
  productId: string;
  productName: string;
  sku: string;
  hsnCode: string;
  baseUnit: ProductUnit;
  selectedUnit: ProductUnit;
  conversionFactor: number; // how many base units per 1 selectedUnit
  quantity: number;
  unitPrice: number; // price per selectedUnit in INR
  discountType: DiscountType;
  discountValue: number;
  gstRate: number;
}

export interface InvoiceLineCalculated extends InvoiceLineInput {
  baseQtyDeducted: number;
  grossAmount: number;
  discountAmount: number;
  taxableAmount: number;
  cgstRate: number;
  sgstRate: number;
  igstRate: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  totalTaxAmount: number;
  lineTotal: number;
}

export interface InvoicePayment {
  id: string;
  method: PaymentMethod;
  amount: number;
  reference: string;
  paidAt: string;
  notes?: string;
}

export interface InvoiceTotalsCalculated {
  isInterState: boolean;
  grossSubtotal: number;
  lineDiscountTotal: number;
  invoiceDiscountAmount: number;
  totalDiscount: number;
  taxableSubtotal: number;
  freightCharge: number;
  packingCharge: number;
  freightTaxAmount: number;
  cgstTotal: number;
  sgstTotal: number;
  igstTotal: number;
  totalTax: number;
  preRoundGrandTotal: number;
  roundOff: number;
  grandTotal: number;
  amountPaid: number;
  balanceDue: number;
  changeReturn: number;
  paymentStatus: PaymentStatus;
}

export interface InvoiceHsnSummaryRow {
  hsnCode: string;
  gstRate: number;
  taxableAmount: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  totalTaxAmount: number;
}

export interface Invoice extends BaseRecord {
  invoiceNumber: string; // e.g. TN/2026-27/0001 or DRAFT-0001
  idempotencyKey: string;
  mode: InvoiceMode;
  taxPricingMode: TaxPricingMode;
  status: InvoiceStatus;
  invoiceDate: string; // YYYY-MM-DD
  dueDate?: string; // YYYY-MM-DD
  financialYear: string; // e.g. 2026-27
  shopId: string;
  shopName: string;
  businessState: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  customerGstin: string;
  billingAddress: string;
  shippingAddress: string;
  placeOfSupply: string;
  items: InvoiceLineCalculated[];
  hsnSummary: InvoiceHsnSummaryRow[];
  invoiceDiscountType: DiscountType;
  invoiceDiscountValue: number;
  freightCharge: number;
  packingCharge: number;
  freightTaxRate: number;
  applyRoundOff: boolean;
  totals: InvoiceTotalsCalculated;
  payments: InvoicePayment[];
  amountPaid: number;
  balanceDue: number;
  returnedAmount: number;
  paymentStatus: PaymentStatus;
  notes: string;
  createdBy: string;
  finalizedAt?: string;
  cancelledAt?: string;
  cancelledBy?: string;
  cancellationReason?: string;
}

export type LedgerEntryType =
  | 'sale_invoice'
  | 'payment_received'
  | 'payment_advance'
  | 'sales_return'
  | 'credit_note'
  | 'debit_note'
  | 'debit_adjustment'
  | 'credit_adjustment'
  | 'invoice_cancellation';

export interface CustomerLedgerEntry extends BaseRecord {
  customerId: string;
  customerName: string;
  shopId: string;
  invoiceId?: string;
  voucherId?: string;
  idempotencyKey?: string;
  referenceNumber: string;
  entryType: LedgerEntryType;
  entryDate: string;
  debit: number; // increases receivable
  credit: number; // reduces receivable
  description: string;
}

export interface InvoiceAuditEntry {
  id: string;
  invoiceId: string;
  invoiceNumber: string;
  action:
    | 'draft_saved'
    | 'finalized'
    | 'payment_recorded'
    | 'sales_return_created'
    | 'cancelled';
  actorName: string;
  timestamp: string;
  details: string;
}

export interface SalesReturnLine {
  lineId: string;
  productId: string;
  productName: string;
  sku: string;
  selectedUnit: ProductUnit;
  baseUnit: ProductUnit;
  conversionFactor: number;
  returnedQty: number;
  baseQtyRestocked: number;
  refundAmount: number;
  taxReversed: number;
}

export interface SalesReturn extends BaseRecord {
  returnNumber: string;
  originalInvoiceId: string;
  originalInvoiceNumber: string;
  shopId: string;
  customerId: string;
  customerName: string;
  returnDate: string;
  reason: string;
  items: SalesReturnLine[];
  totalRefundAmount: number;
  totalTaxReversed: number;
  createdBy: string;
}

export interface InvoiceCounter {
  id: string; // e.g. "TN__2026-27__gst"
  lastSequence: number;
  updatedAt: string;
}

// -------------------- Phase 3: Purchases, Stock & Supplier Ledger --------------------

export type PurchaseStatus = 'draft' | 'finalized';

export interface PurchaseLineInput extends InvoiceLineInput {
  batchNumber?: string;
  expiryDate?: string; // YYYY-MM-DD
}

export interface PurchaseLineCalculated extends InvoiceLineCalculated {
  batchNumber?: string;
  expiryDate?: string;
  landedUnitCostBase: number; // cost per baseUnit after line discount (excluding recoverable GST in GST mode)
}

export interface PurchaseInvoice extends BaseRecord {
  purchaseRef: string; // internal sequence TN-PUR/2026-27/0001
  idempotencyKey: string;
  supplierInvoiceNumber: string;
  supplierId: string;
  supplierName: string;
  supplierPhone: string;
  supplierGstin: string;
  supplierState: string;
  shopId: string;
  shopName: string;
  businessState: string;
  mode: InvoiceMode;
  taxPricingMode: TaxPricingMode;
  status: PurchaseStatus;
  purchaseDate: string;
  dueDate?: string; // YYYY-MM-DD
  financialYear: string;
  items: PurchaseLineCalculated[];
  hsnSummary: InvoiceHsnSummaryRow[];
  invoiceDiscountType: DiscountType;
  invoiceDiscountValue: number;
  freightCharge: number;
  packingCharge: number;
  freightTaxRate: number;
  applyRoundOff: boolean;
  totals: InvoiceTotalsCalculated;
  payments: InvoicePayment[];
  amountPaid: number;
  balanceDue: number;
  returnedAmount: number;
  paymentStatus: PaymentStatus;
  notes: string;
  createdBy: string;
  finalizedAt?: string;
}

export interface PurchaseReturnLine {
  lineId: string;
  productId: string;
  productName: string;
  sku: string;
  selectedUnit: ProductUnit;
  baseUnit: ProductUnit;
  conversionFactor: number;
  returnedQty: number;
  baseQtyDeducted: number;
  creditAmount: number;
  taxReversed: number;
  batchId?: string;
}

export interface PurchaseReturn extends BaseRecord {
  returnNumber: string; // TN-DN/2026-27/0001
  originalPurchaseId: string;
  originalPurchaseRef: string;
  supplierInvoiceNumber: string;
  shopId: string;
  supplierId: string;
  supplierName: string;
  returnDate: string;
  reason: string;
  items: PurchaseReturnLine[];
  totalCreditAmount: number;
  totalTaxReversed: number;
  createdBy: string;
}

export type SupplierLedgerEntryType =
  | 'purchase_bill'
  | 'payment_paid'
  | 'payment_advance'
  | 'purchase_return'
  | 'debit_note'
  | 'credit_note'
  | 'debit_adjustment'
  | 'credit_adjustment';

export interface SupplierLedgerEntry extends BaseRecord {
  supplierId: string;
  supplierName: string;
  shopId: string;
  purchaseId?: string;
  voucherId?: string;
  idempotencyKey?: string;
  referenceNumber: string;
  entryType: SupplierLedgerEntryType;
  entryDate: string;
  debit: number; // reduces payable (payments, purchase returns)
  credit: number; // increases payable (credit purchases)
  description: string;
}

export type StockMovementType =
  | 'opening_stock'
  | 'purchase_in'
  | 'purchase_return_out'
  | 'sale_out'
  | 'sale_cancel_restore'
  | 'sales_return_in'
  | 'stock_in'
  | 'stock_out'
  | 'adjustment'
  | 'damaged'
  | 'transfer_out'
  | 'transfer_in';

export interface StockMovement extends BaseRecord {
  productId: string;
  productName: string;
  sku: string;
  shopId: string;
  shopName: string;
  movementType: StockMovementType;
  movementDate: string;
  baseUnit: ProductUnit;
  qtyChange: number; // positive for inward, negative for outward
  balanceAfter: number;
  unitCost: number;
  totalValue: number;
  referenceId?: string;
  referenceNumber?: string;
  batchNumber?: string;
  reason: string;
  actorName: string;
}

export interface StockBatch extends BaseRecord {
  productId: string;
  productName: string;
  sku: string;
  shopId: string;
  batchNumber: string;
  expiryDate: string; // YYYY-MM-DD or ''
  baseUnit: ProductUnit;
  quantity: number;
  unitCost: number;
  supplierId?: string;
  referenceNumber?: string;
}

export interface StockTransfer extends BaseRecord {
  transferNumber: string; // TN-TR/2026-27/0001
  fromShopId: string;
  fromShopName: string;
  toShopId: string;
  toShopName: string;
  productId: string;
  destinationProductId: string;
  productName: string;
  sku: string;
  baseUnit: ProductUnit;
  quantity: number;
  unitCost: number;
  totalValue: number;
  transferDate: string;
  notes: string;
  createdBy: string;
}

// -------------------- Phase 4: Payment Vouchers & Khata Accounting --------------------

export type VoucherPartyType = 'customer' | 'supplier';

export type CustomerVoucherKind =
  | 'receipt'
  | 'advance_received'
  | 'credit_note'
  | 'debit_note'
  | 'debit_adjustment'
  | 'credit_adjustment';

export type SupplierVoucherKind =
  | 'payment'
  | 'advance_paid'
  | 'debit_note'
  | 'credit_note'
  | 'debit_adjustment'
  | 'credit_adjustment';

export type VoucherKind = CustomerVoucherKind | SupplierVoucherKind;

export interface PaymentVoucher extends BaseRecord {
  voucherNumber: string; // TN-RCP/FY/0001 | TN-PAY/FY/0001 | TN-JV/FY/0001
  idempotencyKey: string;
  partyType: VoucherPartyType;
  partyId: string;
  partyName: string;
  shopId: string;
  shopName: string;
  kind: VoucherKind;
  amount: number;
  paymentMethod: Exclude<PaymentMethod, 'credit'>;
  reference: string;
  voucherDate: string; // YYYY-MM-DD
  linkedDocumentId?: string; // optional invoiceId or purchaseId
  linkedReference?: string;
  notes: string;
  createdBy: string;
}

export interface SyncOutboxItem {
  id: string;
  entityType:
    | 'users'
    | 'business_profile'
    | 'shops'
    | 'products'
    | 'customers'
    | 'suppliers'
    | 'invoices'
    | 'customer_ledger'
    | 'sales_returns'
    | 'purchases'
    | 'purchase_returns'
    | 'supplier_ledger'
    | 'stock_movements'
    | 'stock_batches'
    | 'stock_transfers'
    | 'payment_vouchers'
    | 'accounting_entries'
    | 'custom_roles'
    | 'security_logs'
    | 'approval_requests';
  entityId: string;
  operation: 'upsert' | 'delete';
  timestamp: string;
  synced: boolean;
  attempts: number;
  lastError?: string;
}

export interface DatabaseStats {
  adapterName: string;
  storageEngine: 'IndexedDB' | 'SQLite (Electron)';
  schemaVersion: number;
  usersCount: number;
  shopsCount: number;
  productsCount: number;
  customersCount: number;
  suppliersCount: number;
  invoicesCount: number;
  salesReturnsCount: number;
  ledgerEntriesCount: number;
  purchasesCount: number;
  purchaseReturnsCount: number;
  supplierLedgerCount: number;
  stockMovementsCount: number;
  stockBatchesCount: number;
  stockTransfersCount: number;
  paymentVouchersCount: number;
  accountingEntriesCount: number;
  customRolesCount?: number;
  securityLogsCount?: number;
  approvalRequestsCount?: number;
  syncOperationsCount?: number;
  syncConflictsCount?: number;
  devicesCount?: number;
  cloudBackupsCount?: number;
  pendingSyncCount: number;
  lastUpdatedAt: string | null;
}

export interface DatabaseBackupPayload {
  format: 'tradenova-erp-backup';
  schemaVersion: number;
  exportedAt: string;
  businessProfile: BusinessProfile | null;
  shops: Shop[];
  products: Product[];
  customers: Customer[];
  suppliers: Supplier[];
  invoices?: Invoice[];
  customerLedger?: CustomerLedgerEntry[];
  invoiceAudit?: InvoiceAuditEntry[];
  salesReturns?: SalesReturn[];
  invoiceCounters?: InvoiceCounter[];
  purchases?: PurchaseInvoice[];
  purchaseReturns?: PurchaseReturn[];
  supplierLedger?: SupplierLedgerEntry[];
  stockMovements?: StockMovement[];
  stockBatches?: StockBatch[];
  stockTransfers?: StockTransfer[];
  paymentVouchers?: PaymentVoucher[];
  accountingEntries?: AccountingEntry[];
  customRoles?: RoleDefinition[];
  securityLogs?: SecurityLogEntry[];
  approvalRequests?: ApprovalRequest[];
}

export interface RuntimeEnvironmentInfo {
  platform: 'browser' | 'electron';
  activeDatabaseAdapter: 'indexeddb' | 'electron-sqlite';
  cloudSyncProvider: 'none' | 'firebase';
  electronBridgeDetected: boolean;
}

// -------------------- Phase 5: PDF Invoice, Print & Template Settings --------------------

export type DocumentType =
  | 'tax_invoice'
  | 'non_gst_invoice'
  | 'bill_of_supply'
  | 'proforma'
  | 'quotation'
  | 'purchase_invoice'
  | 'credit_note'
  | 'debit_note'
  | 'payment_receipt'
  | 'delivery_challan';

export type PrintPaperSize = 'a4' | 'a5' | 'thermal_80' | 'thermal_58';

export type PrintCopyLabel =
  | 'ORIGINAL FOR RECIPIENT'
  | 'DUPLICATE FOR TRANSPORTER'
  | 'TRIPLICATE FOR SUPPLIER'
  | '';

export interface InvoiceTemplateSettings {
  logoDataUrl: string; // local base64 PNG/JPEG data URL
  businessName: string; // optional override; blank uses BusinessProfile
  address: string;
  phone: string;
  email: string;
  gstin: string;
  defaultTitle: string;
  headerColor: string; // hex e.g. #1e40af
  fontSize: 'sm' | 'md' | 'lg';
  paperSize: PrintPaperSize;
  showDiscountColumn: boolean;
  showHsnColumn: boolean;
  showUpiQr: boolean;
  bankName: string;
  accountName: string;
  accountNumber: string;
  ifscCode: string;
  branchName: string;
  upiId: string;
  upiPayeeName: string;
  termsAndConditions: string;
  signatureLabel: string;
  whatsappTemplate: string;
}

// -------------------- Phase 6: Accounting Entries (Expenses & Other Income) & Opening Balances --------------------

export type AccountingEntryKind = 'expense' | 'other_income';

export type ExpenseCategory =
  | 'Rent'
  | 'Electricity'
  | 'Salary'
  | 'Transportation'
  | 'Packaging'
  | 'Maintenance'
  | 'Office Expenses'
  | 'Marketing'
  | 'Other Expenses';

export type OtherIncomeCategory =
  | 'Interest Income'
  | 'Commission'
  | 'Scrap Sale'
  | 'Discount Received'
  | 'Rental Income'
  | 'Other Income';

export type AccountingEntryCategory = ExpenseCategory | OtherIncomeCategory;

export interface AccountingEntry extends BaseRecord {
  entryNumber: string; // TN-EXP/FY/0001 | TN-INC/FY/0001
  entryKind: AccountingEntryKind;
  category: AccountingEntryCategory;
  shopId: string;
  shopName: string;
  amount: number; // INR
  paymentMethod: Exclude<PaymentMethod, 'credit'>;
  entryDate: string; // YYYY-MM-DD
  reference: string;
  partyOrVendor: string;
  notes: string;
  createdBy: string;
}

export interface AccountingOpeningConfig {
  openingCashBalance: number;
  openingBankBalance: number;
  openingCapitalEquity: number;
}

// -------------------- Phase 7: Admin Security, RBAC, Logs & Approvals --------------------

export type SecurityLogEventType =
  | 'login_success'
  | 'login_failed'
  | 'account_locked'
  | 'account_unlocked'
  | 'logout'
  | 'staff_created'
  | 'staff_updated'
  | 'staff_status_changed'
  | 'password_changed'
  | 'role_created'
  | 'role_updated'
  | 'role_deleted'
  | 'approval_requested'
  | 'approval_approved'
  | 'approval_rejected'
  | 'backup_exported'
  | 'backup_imported'
  | 'business_activity';

export type SecurityLogSeverity = 'info' | 'warning' | 'critical';

export interface SecurityLogEntry {
  id: string;
  eventType: SecurityLogEventType;
  severity: SecurityLogSeverity;
  userId?: string;
  actorName: string;
  actorEmail?: string;
  module: string;
  summary: string;
  details?: string;
  shopId?: string;
  timestamp: string;
}

export type ApprovalRequestType =
  | 'credit_sale'
  | 'purchase_order'
  | 'invoice_cancel'
  | 'stock_adjustment'
  | 'discount_override';

export type ApprovalStatus = 'pending' | 'approved' | 'rejected';

export interface ApprovalRequest {
  id: string;
  requestNumber: string;
  requestType: ApprovalRequestType;
  status: ApprovalStatus;
  title: string;
  description: string;
  amount?: number;
  shopId?: string;
  shopName?: string;
  referenceNumber?: string;
  requestedById?: string;
  requestedByName: string;
  reviewedByName?: string;
  reviewNotes?: string;
  createdAt: string;
  reviewedAt?: string;
}

// -------------------- Phase 8: Firebase Cloud Sync, Conflicts, Devices & Cloud Backup --------------------

export type OperatingMode = 'local_only' | 'cloud_connected' | 'offline_pending';

export interface FirebaseClientConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket?: string;
  messagingSenderId?: string;
  appId: string;
  databaseId?: string;
  useEmulators?: boolean;
}

export interface FirebaseValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

export interface CloudUserIdentity {
  uid: string;
  email: string;
  displayName: string;
  emailVerified: boolean;
  businessId?: string;
  linkedLocalUserId?: string;
}

export type SyncOperationStatus = 'pending' | 'syncing' | 'synced' | 'failed' | 'conflict';

export interface SyncOperationRecord {
  operationId: string;
  recordId: string;
  entityType: SyncOutboxItem['entityType'];
  businessId: string;
  shopId: string;
  deviceId: string;
  userId: string;
  operationType: 'create' | 'update' | 'delete';
  recordVersion: number;
  localTimestamp: string;
  retryCount: number;
  syncStatus: SyncOperationStatus;
  idempotencyKey: string;
  payloadSummary?: string;
  payloadJson?: string;
  lastError?: string;
  nextRetryAt?: string;
  syncedAt?: string;
}

export type ConflictEntityCategory =
  | 'product'
  | 'customer'
  | 'supplier'
  | 'stock'
  | 'invoice_number'
  | 'payment'
  | 'accounting'
  | 'deleted_record'
  | 'permission';

export type SyncConflictResolutionAction =
  | 'keep_local'
  | 'accept_remote'
  | 'reconciled_reversal'
  | 'renumbered_invoice';

export interface SyncConflictRecord {
  id: string;
  businessId: string;
  shopId: string;
  category: ConflictEntityCategory;
  entityType: SyncOutboxItem['entityType'];
  recordId: string;
  referenceLabel: string;
  isImmutableFinancial: boolean;
  reason: string;
  localVersion: number;
  remoteVersion: number;
  localSummary: string;
  remoteSummary: string;
  status: 'open' | 'resolved';
  resolutionAction?: SyncConflictResolutionAction;
  resolvedByName?: string;
  resolutionNotes?: string;
  detectedAt: string;
  resolvedAt?: string;
}

export interface SyncLogEntry {
  id: string;
  level: 'info' | 'warning' | 'error';
  action: string;
  message: string;
  details?: string;
  timestamp: string;
}

export interface RegisteredDevice {
  deviceId: string;
  businessId: string;
  deviceName: string;
  assignedShopId: string;
  assignedShopName: string;
  assignedUserId: string;
  assignedUserName: string;
  invoicePrefixCode: string; // e.g. D01 -> TN-D01/2026-27/0001
  registeredAt: string;
  lastActiveAt: string;
  lastSyncAt?: string;
  offlineAuthMaxDays: number;
  status: 'active' | 'revoked';
  isCurrentDevice?: boolean;
}

export interface CloudBackupMetadata {
  id: string;
  businessId: string;
  storagePath: string;
  checksumSha256: string;
  schemaVersion: number;
  sizeBytes: number;
  recordCount: number;
  backupType: 'manual' | 'scheduled' | 'pre_restore_safety';
  status: 'verified' | 'local_snapshot' | 'failed';
  createdAt: string;
  createdByName: string;
  notes?: string;
  snapshotJson?: string;
}

export interface BackupScheduleConfig {
  enabled: boolean;
  frequency: 'daily' | 'weekly';
  retentionCount: number;
  lastScheduledRunAt?: string;
}
