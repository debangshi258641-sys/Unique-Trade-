import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  getDatabaseAdapter,
  type AccountingEntryInput,
  type BulkProductImportResult,
  type BusinessProfileInput,
  type CreateApprovalRequestInput,
  type CsvProductImportRow,
  type CustomerInput,
  type CustomerVoucherInput,
  type DatabaseAdapter,
  type InvoiceSubmissionInput,
  type ProductInput,
  type PurchaseReturnInput,
  type PurchaseSubmissionInput,
  type SalesReturnInput,
  type SaveCustomRoleInput,
  type ShopInput,
  type StockAdjustmentInput,
  type StockTransferInput,
  type SupplierInput,
  type SupplierVoucherInput,
} from '@/src/db';
import { hashPassword, verifyPassword } from '@/src/lib/crypto';
import { getErrorMessage } from '@/src/lib/format';
import { loadInvoiceTemplateSettings, saveInvoiceTemplateSettings } from '@/src/lib/invoiceTemplates';
import {
  LOCKOUT_DURATION_MS,
  LOCKOUT_THRESHOLD,
  assertPermission,
  canAccessShop,
  getRoleLabel,
  hasPermission,
  isAccountLocked,
  isSuperAdminRole,
  normalizeRoleId,
  resolveUserPermissions,
} from '@/src/lib/permissions';
import {
  DEFAULT_BACKUP_SCHEDULE,
  computeNextBackoffMs,
  computeOperatingMode,
  computePortableChecksum,
  countBackupRecords,
  isDuplicateOperation,
  sanitizeRecordForCloud,
  validateBackupIntegrity,
  validateFirebaseConfig,
} from '@/src/lib/syncEngine';
import {
  disconnectFirebaseClient,
  loadStoredFirebaseConfig,
  persistFirebaseConfig,
  pushSyncOperationToFirestore,
  registerCloudAdminUser,
  removeStoredFirebaseConfig,
  sendCloudEmailVerificationForCurrent,
  sendCloudPasswordResetMail,
  signInCloudUser,
  signOutCloudUser,
  subscribeCloudAuth,
  syncDeviceRecordToCloud,
  testFirebaseConnection,
  uploadCloudBackupToStorage,
} from '@/src/lib/firebaseService';
import type {
  AccountingEntry,
  AccountingOpeningConfig,
  AdminUser,
  ApprovalRequest,
  BackupScheduleConfig,
  BusinessProfile,
  CloudBackupMetadata,
  CloudUserIdentity,
  Customer,
  CustomerLedgerEntry,
  DatabaseBackupPayload,
  DatabaseStats,
  FirebaseClientConfig,
  Invoice,
  InvoiceAuditEntry,
  InvoiceMode,
  InvoicePayment,
  InvoiceTemplateSettings,
  NavModule,
  OperatingMode,
  PaymentVoucher,
  PermissionKey,
  Product,
  PurchaseInvoice,
  PurchaseReturn,
  RegisteredDevice,
  RoleDefinition,
  SafeAdminUser,
  SalesReturn,
  SecurityLogEntry,
  Shop,
  StockBatch,
  StockMovement,
  StockTransfer,
  Supplier,
  SupplierLedgerEntry,
  SyncConflictRecord,
  SyncConflictResolutionAction,
  SyncLogEntry,
  SyncOperationRecord,
  ThemeMode,
  UserRoleId,
} from '@/src/types/erp';

const THEME_STORAGE_KEY = 'tradenova_theme';
const SESSION_STORAGE_KEY = 'tradenova_session_user_id';
const OPENING_BAL_STORAGE_KEY = 'tradenova_accounting_opening_v1';
const LAST_BACKUP_STORAGE_KEY = 'tradenova_last_backup_at_v1';
const DEVICE_ID_STORAGE_KEY = 'tradenova_device_id_v1';
const BACKUP_SCHEDULE_STORAGE_KEY = 'tradenova_backup_schedule_v1';
const LAST_CLOUD_SYNC_STORAGE_KEY = 'tradenova_last_cloud_sync_v1';

const DEFAULT_OPENING_CONFIG: AccountingOpeningConfig = {
  openingCashBalance: 0,
  openingBankBalance: 0,
  openingCapitalEquity: 0,
};

function loadOpeningConfig(): AccountingOpeningConfig {
  if (typeof window === 'undefined') return { ...DEFAULT_OPENING_CONFIG };
  try {
    const raw = window.localStorage.getItem(OPENING_BAL_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_OPENING_CONFIG };
    const parsed = JSON.parse(raw) as Partial<AccountingOpeningConfig>;
    return {
      openingCashBalance: Number.isFinite(parsed.openingCashBalance) ? Number(parsed.openingCashBalance) : 0,
      openingBankBalance: Number.isFinite(parsed.openingBankBalance) ? Number(parsed.openingBankBalance) : 0,
      openingCapitalEquity: Number.isFinite(parsed.openingCapitalEquity) ? Number(parsed.openingCapitalEquity) : 0,
    };
  } catch {
    return { ...DEFAULT_OPENING_CONFIG };
  }
}

function loadLastBackupAt(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(LAST_BACKUP_STORAGE_KEY);
  } catch {
    return null;
  }
}

function getOrCreateLocalDeviceId(): string {
  if (typeof window === 'undefined') return 'dev_server';
  try {
    const existing = window.localStorage.getItem(DEVICE_ID_STORAGE_KEY);
    if (existing) return existing;
    const created = `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    window.localStorage.setItem(DEVICE_ID_STORAGE_KEY, created);
    return created;
  } catch {
    return `dev_${Math.random().toString(36).slice(2, 10)}`;
  }
}

function loadBackupSchedule(): BackupScheduleConfig {
  if (typeof window === 'undefined') return { ...DEFAULT_BACKUP_SCHEDULE };
  try {
    const raw = window.localStorage.getItem(BACKUP_SCHEDULE_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_BACKUP_SCHEDULE };
    const parsed = JSON.parse(raw) as Partial<BackupScheduleConfig>;
    return {
      enabled: Boolean(parsed.enabled),
      frequency: parsed.frequency === 'weekly' ? 'weekly' : 'daily',
      retentionCount:
        typeof parsed.retentionCount === 'number' && parsed.retentionCount >= 1
          ? Math.min(50, Math.floor(parsed.retentionCount))
          : 7,
      lastScheduledRunAt: parsed.lastScheduledRunAt,
    };
  } catch {
    return { ...DEFAULT_BACKUP_SCHEDULE };
  }
}

function loadLastCloudSyncAt(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(LAST_CLOUD_SYNC_STORAGE_KEY);
  } catch {
    return null;
  }
}

function resolveBusinessId(profile: BusinessProfile | null): string {
  if (profile?.id) return profile.id;
  const slug = (profile?.legalName || profile?.tradeName || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 32);
  return slug || 'tradenova_local_business';
}

function toSafeUser(user: AdminUser): SafeAdminUser {
  return {
    id: user.id,
    fullName: user.fullName,
    email: user.email,
    phone: user.phone,
    role: normalizeRoleId(user.role),
    lastLoginAt: user.lastLoginAt,
    createdAt: user.createdAt,
    isActive: user.isActive !== false,
    assignedShopIds: user.assignedShopIds ?? [],
    customPermissions: user.customPermissions,
    failedLoginAttempts: user.failedLoginAttempts ?? 0,
    lockedUntil: user.lockedUntil,
    createdBy: user.createdBy,
  };
}

interface AppContextValue {
  // Boot & DB
  isBooting: boolean;
  bootError: string | null;
  retryBoot: () => Promise<void>;
  db: DatabaseAdapter;
  dbStats: DatabaseStats | null;
  refreshData: () => Promise<void>;

  // Auth
  hasAnyUser: boolean;
  currentUser: SafeAdminUser | null;
  registerAdmin: (input: {
    fullName: string;
    email: string;
    phone: string;
    password: string;
  }) => Promise<void>;
  loginAdmin: (email: string, password: string) => Promise<void>;
  logoutAdmin: () => void;
  updateAdminProfile: (patch: { fullName: string; email: string; phone: string }) => Promise<void>;
  changeAdminPassword: (currentPassword: string, newPassword: string) => Promise<void>;

  // Setup Wizard & Business Profile
  businessProfile: BusinessProfile | null;
  needsSetupWizard: boolean;
  wizardModalForced: boolean;
  openSetupWizard: () => void;
  closeSetupWizard: () => void;
  completeBusinessSetup: (
    profile: BusinessProfileInput,
    primaryShop?: ShopInput
  ) => Promise<void>;
  updateBusinessProfile: (profile: BusinessProfileInput) => Promise<void>;

  // Domain Data
  shops: Shop[];
  products: Product[];
  customers: Customer[];
  suppliers: Supplier[];
  invoices: Invoice[];
  salesReturns: SalesReturn[];
  customerLedger: CustomerLedgerEntry[];
  purchases: PurchaseInvoice[];
  purchaseReturns: PurchaseReturn[];
  supplierLedger: SupplierLedgerEntry[];
  stockMovements: StockMovement[];
  stockBatches: StockBatch[];
  stockTransfers: StockTransfer[];
  paymentVouchers: PaymentVoucher[];
  accountingEntries: AccountingEntry[];

  // Shop CRUD
  createShop: (input: ShopInput) => Promise<Shop>;
  updateShop: (id: string, patch: Partial<ShopInput>) => Promise<Shop>;
  deleteShop: (id: string) => Promise<void>;

  // Product CRUD & CSV import
  createProduct: (input: ProductInput) => Promise<Product>;
  updateProduct: (id: string, patch: Partial<ProductInput>) => Promise<Product>;
  deleteProduct: (id: string) => Promise<void>;
  importProductsCsvRows: (rows: CsvProductImportRow[], shopId: string) => Promise<BulkProductImportResult>;

  // Customer CRUD
  createCustomer: (input: CustomerInput) => Promise<Customer>;
  updateCustomer: (id: string, patch: Partial<CustomerInput>) => Promise<Customer>;
  deleteCustomer: (id: string) => Promise<void>;

  // Supplier CRUD
  createSupplier: (input: SupplierInput) => Promise<Supplier>;
  updateSupplier: (id: string, patch: Partial<SupplierInput>) => Promise<Supplier>;
  deleteSupplier: (id: string) => Promise<void>;

  // Billing & Ledger (Phase 2)
  getNextInvoiceNumberPreview: (prefix: string, financialYear: string, mode: InvoiceMode) => Promise<string>;
  saveDraftInvoice: (input: Omit<InvoiceSubmissionInput, 'actorName'>) => Promise<Invoice>;
  finalizeInvoice: (input: Omit<InvoiceSubmissionInput, 'actorName'>) => Promise<Invoice>;
  recordInvoicePayment: (invoiceId: string, payment: InvoicePayment) => Promise<Invoice>;
  cancelInvoice: (invoiceId: string, reason: string) => Promise<Invoice>;
  deleteDraftInvoice: (invoiceId: string) => Promise<void>;
  createSalesReturn: (input: Omit<SalesReturnInput, 'actorName'>) => Promise<SalesReturn>;
  listInvoiceAudit: (invoiceId?: string) => Promise<InvoiceAuditEntry[]>;

  // Purchases, Returns & Stock (Phase 3)
  getNextPurchaseRefPreview: (prefix: string, financialYear: string) => Promise<string>;
  saveDraftPurchase: (input: Omit<PurchaseSubmissionInput, 'actorName'>) => Promise<PurchaseInvoice>;
  finalizePurchase: (input: Omit<PurchaseSubmissionInput, 'actorName'>) => Promise<PurchaseInvoice>;
  deleteDraftPurchase: (purchaseId: string) => Promise<void>;
  recordPurchasePayment: (purchaseId: string, payment: InvoicePayment) => Promise<PurchaseInvoice>;
  createPurchaseReturn: (input: Omit<PurchaseReturnInput, 'actorName'>) => Promise<PurchaseReturn>;
  adjustStock: (input: Omit<StockAdjustmentInput, 'actorName'>) => Promise<{ product: Product; movement: StockMovement }>;
  transferStock: (input: Omit<StockTransferInput, 'actorName'>) => Promise<StockTransfer>;

  // Customer & Supplier Khata Vouchers (Phase 4)
  recordCustomerVoucher: (input: Omit<CustomerVoucherInput, 'actorName'>) => Promise<{
    voucher: PaymentVoucher;
    ledgerEntry: CustomerLedgerEntry;
    updatedInvoice?: Invoice;
  }>;
  recordSupplierVoucher: (input: Omit<SupplierVoucherInput, 'actorName'>) => Promise<{
    voucher: PaymentVoucher;
    ledgerEntry: SupplierLedgerEntry;
    updatedPurchase?: PurchaseInvoice;
  }>;

  // Expenses & Other Income (Phase 6)
  createAccountingEntry: (input: Omit<AccountingEntryInput, 'actorName'>) => Promise<AccountingEntry>;
  deleteAccountingEntry: (id: string) => Promise<void>;
  accountingOpeningConfig: AccountingOpeningConfig;
  updateAccountingOpeningConfig: (next: AccountingOpeningConfig) => void;

  // Backup & Reset
  exportBackupJson: () => Promise<DatabaseBackupPayload>;
  importBackupJson: (payload: DatabaseBackupPayload) => Promise<void>;
  resetAllData: () => Promise<void>;

  // Navigation & Shop scope
  activeModule: NavModule;
  setActiveModule: (module: NavModule) => void;
  activeShopFilter: string; // 'all' | shop.id
  setActiveShopFilter: (shopId: string) => void;

  // Theme
  themeMode: ThemeMode;
  resolvedTheme: 'light' | 'dark';
  setThemeMode: (mode: ThemeMode) => void;
  toggleTheme: () => void;

  // Invoice Template & Print Settings (Phase 5)
  invoiceSettings: InvoiceTemplateSettings;
  updateInvoiceSettings: (next: InvoiceTemplateSettings) => void;

  // Phase 7: Admin Security, RBAC, Staff, Logs & Approvals
  staffUsers: SafeAdminUser[];
  customRoles: RoleDefinition[];
  securityLogs: SecurityLogEntry[];
  approvalRequests: ApprovalRequest[];
  lastBackupAt: string | null;
  hasUserPermission: (permission: PermissionKey) => boolean;
  canUserAccessShop: (shopId: string | undefined | null) => boolean;
  createStaffUser: (input: {
    fullName: string;
    email: string;
    phone: string;
    password: string;
    role: UserRoleId;
    assignedShopIds: string[];
    customPermissions?: Partial<Record<PermissionKey, boolean>>;
  }) => Promise<SafeAdminUser>;
  updateStaffUser: (
    id: string,
    patch: {
      fullName?: string;
      email?: string;
      phone?: string;
      role?: UserRoleId;
      assignedShopIds?: string[];
      customPermissions?: Partial<Record<PermissionKey, boolean>>;
    }
  ) => Promise<SafeAdminUser>;
  toggleStaffActive: (id: string, isActive: boolean) => Promise<SafeAdminUser>;
  resetStaffPassword: (id: string, newPassword: string) => Promise<void>;
  unlockStaffAccount: (id: string) => Promise<SafeAdminUser>;
  saveCustomRole: (input: SaveCustomRoleInput) => Promise<RoleDefinition>;
  deleteCustomRole: (id: string) => Promise<void>;
  createApprovalRequest: (input: Omit<CreateApprovalRequestInput, 'requestedById' | 'requestedByName'>) => Promise<ApprovalRequest>;
  resolveApprovalRequest: (
    id: string,
    status: 'approved' | 'rejected',
    reviewNotes?: string
  ) => Promise<ApprovalRequest>;

  // Phase 8: Firebase Cloud Sync, Offline Queue, Conflicts, Devices & Cloud Backups
  isOnline: boolean;
  operatingMode: OperatingMode;
  localDeviceId: string;
  firebaseConfig: FirebaseClientConfig | null;
  firebaseStatus: 'unconfigured' | 'connected' | 'unreachable' | 'error';
  firebaseStatusMessage: string;
  cloudUser: CloudUserIdentity | null;
  cloudAuthLoading: boolean;
  syncOperations: SyncOperationRecord[];
  syncConflicts: SyncConflictRecord[];
  syncLogs: SyncLogEntry[];
  devices: RegisteredDevice[];
  backupMetadataList: CloudBackupMetadata[];
  backupSchedule: BackupScheduleConfig;
  isSyncing: boolean;
  lastCloudSyncAt: string | null;
  pendingSyncOpsCount: number;
  failedSyncOpsCount: number;
  openConflictsCount: number;
  saveFirebaseConfig: (config: FirebaseClientConfig) => Promise<void>;
  clearFirebaseConfig: () => Promise<void>;
  verifyFirebaseConnection: (configOverride?: FirebaseClientConfig) => Promise<{ ok: boolean; message: string; latencyMs: number }>;
  signInCloudAccount: (email: string, password: string) => Promise<CloudUserIdentity>;
  registerCloudAdminAccount: (email: string, password: string, fullName: string) => Promise<CloudUserIdentity>;
  sendCloudVerification: () => Promise<void>;
  resetCloudPassword: (email: string) => Promise<void>;
  signOutCloudAccount: () => Promise<void>;
  triggerManualSync: () => Promise<{ syncedCount: number; failedCount: number; skippedReason?: string }>;
  retryFailedSyncOperations: () => Promise<{ syncedCount: number; failedCount: number }>;
  resolveSyncConflict: (
    conflictId: string,
    action: SyncConflictResolutionAction,
    notes: string
  ) => Promise<SyncConflictRecord>;
  registerCurrentDevice: (params: {
    deviceName: string;
    assignedShopId: string;
    offlineAuthMaxDays: number;
    invoicePrefixCode: string;
  }) => Promise<RegisteredDevice>;
  revokeDevice: (deviceId: string) => Promise<RegisteredDevice>;
  createCloudBackup: (
    backupType: CloudBackupMetadata['backupType'],
    notes?: string
  ) => Promise<CloudBackupMetadata>;
  executeCloudRestore: (backupId: string) => Promise<{ restoredRecords: number; safetyBackupId: string }>;
  updateBackupSchedule: (next: BackupScheduleConfig) => void;
}

const AppContext = createContext<AppContextValue | null>(null);

function resolveTheme(mode: ThemeMode): 'light' | 'dark' {
  if (mode === 'light' || mode === 'dark') return mode;
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches) {
    return 'dark';
  }
  return 'light';
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const db = useMemo(() => getDatabaseAdapter(), []);

  const [isBooting, setIsBooting] = useState(true);
  const [bootError, setBootError] = useState<string | null>(null);

  const [hasAnyUser, setHasAnyUser] = useState(false);
  const [currentUser, setCurrentUser] = useState<SafeAdminUser | null>(null);
  const [businessProfile, setBusinessProfile] = useState<BusinessProfile | null>(null);
  const [wizardModalForced, setWizardModalForced] = useState(false);

  const [shops, setShops] = useState<Shop[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [salesReturns, setSalesReturns] = useState<SalesReturn[]>([]);
  const [customerLedger, setCustomerLedger] = useState<CustomerLedgerEntry[]>([]);
  const [purchases, setPurchases] = useState<PurchaseInvoice[]>([]);
  const [purchaseReturns, setPurchaseReturns] = useState<PurchaseReturn[]>([]);
  const [supplierLedger, setSupplierLedger] = useState<SupplierLedgerEntry[]>([]);
  const [stockMovements, setStockMovements] = useState<StockMovement[]>([]);
  const [stockBatches, setStockBatches] = useState<StockBatch[]>([]);
  const [stockTransfers, setStockTransfers] = useState<StockTransfer[]>([]);
  const [paymentVouchers, setPaymentVouchers] = useState<PaymentVoucher[]>([]);
  const [accountingEntries, setAccountingEntries] = useState<AccountingEntry[]>([]);
  const [accountingOpeningConfig, setAccountingOpeningConfig] = useState<AccountingOpeningConfig>(() =>
    loadOpeningConfig()
  );
  const [staffUsers, setStaffUsers] = useState<SafeAdminUser[]>([]);
  const [customRoles, setCustomRoles] = useState<RoleDefinition[]>([]);
  const [securityLogs, setSecurityLogs] = useState<SecurityLogEntry[]>([]);
  const [approvalRequests, setApprovalRequests] = useState<ApprovalRequest[]>([]);
  const [lastBackupAt, setLastBackupAt] = useState<string | null>(() => loadLastBackupAt());
  const [dbStats, setDbStats] = useState<DatabaseStats | null>(null);

  // Phase 8 state
  const localDeviceId = useMemo(() => getOrCreateLocalDeviceId(), []);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [firebaseConfig, setFirebaseConfig] = useState<FirebaseClientConfig | null>(() =>
    loadStoredFirebaseConfig()
  );
  const [firebaseStatus, setFirebaseStatus] = useState<'unconfigured' | 'connected' | 'unreachable' | 'error'>(() =>
    loadStoredFirebaseConfig() ? 'unreachable' : 'unconfigured'
  );
  const [firebaseStatusMessage, setFirebaseStatusMessage] = useState<string>(() =>
    loadStoredFirebaseConfig()
      ? 'Firebase configuration saved. Click Verify Connection or sign in to sync.'
      : 'Running in Local-Only Mode (IndexedDB). Configure Firebase anytime to enable cloud sync.'
  );
  const [cloudUser, setCloudUser] = useState<CloudUserIdentity | null>(null);
  const [cloudAuthLoading, setCloudAuthLoading] = useState(false);
  const [syncOperations, setSyncOperations] = useState<SyncOperationRecord[]>([]);
  const [syncConflicts, setSyncConflicts] = useState<SyncConflictRecord[]>([]);
  const [syncLogs, setSyncLogs] = useState<SyncLogEntry[]>([]);
  const [devices, setDevices] = useState<RegisteredDevice[]>([]);
  const [backupMetadataList, setBackupMetadataList] = useState<CloudBackupMetadata[]>([]);
  const [backupSchedule, setBackupSchedule] = useState<BackupScheduleConfig>(() => loadBackupSchedule());
  const [isSyncing, setIsSyncing] = useState(false);
  const [lastCloudSyncAt, setLastCloudSyncAt] = useState<string | null>(() => loadLastCloudSyncAt());

  const [activeModule, setActiveModule] = useState<NavModule>('dashboard');
  const [activeShopFilter, setActiveShopFilter] = useState<string>('all');

  const [themeMode, setThemeModeState] = useState<ThemeMode>(() => {
    try {
      const saved = localStorage.getItem(THEME_STORAGE_KEY);
      if (saved === 'light' || saved === 'dark' || saved === 'system') return saved;
    } catch {
      // Ignore storage failures
    }
    return 'light';
  });
  const [resolvedTheme, setResolvedTheme] = useState<'light' | 'dark'>(() => resolveTheme(themeMode));
  const [invoiceSettings, setInvoiceSettings] = useState<InvoiceTemplateSettings>(() =>
    loadInvoiceTemplateSettings()
  );

  const updateInvoiceSettings = useCallback((next: InvoiceTemplateSettings) => {
    setInvoiceSettings(next);
    saveInvoiceTemplateSettings(next);
  }, []);

  const updateAccountingOpeningConfig = useCallback((next: AccountingOpeningConfig) => {
    setAccountingOpeningConfig(next);
    try {
      window.localStorage.setItem(OPENING_BAL_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage errors
    }
  }, []);

  // Sync Tailwind v4 `.dark` class on <html>
  useEffect(() => {
    const apply = () => {
      const next = resolveTheme(themeMode);
      setResolvedTheme(next);
      const root = document.documentElement;
      if (next === 'dark') {
        root.classList.add('dark');
      } else {
        root.classList.remove('dark');
      }
    };

    apply();

    if (themeMode === 'system' && typeof window !== 'undefined' && window.matchMedia) {
      const media = window.matchMedia('(prefers-color-scheme: dark)');
      const handler = () => apply();
      media.addEventListener('change', handler);
      return () => media.removeEventListener('change', handler);
    }
  }, [themeMode]);

  const setThemeMode = useCallback((mode: ThemeMode) => {
    setThemeModeState(mode);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, mode);
    } catch {
      // Ignore storage errors
    }
  }, []);

  const toggleTheme = useCallback(() => {
    setThemeMode(resolvedTheme === 'dark' ? 'light' : 'dark');
  }, [resolvedTheme, setThemeMode]);

  const refreshData = useCallback(async () => {
    const [
      profile,
      shopList,
      productList,
      customerList,
      supplierList,
      invoiceList,
      returnList,
      ledgerList,
      purchaseList,
      purchaseReturnList,
      supplierLedgerList,
      movementList,
      batchList,
      transferList,
      voucherList,
      accountingEntryList,
      userList,
      roleList,
      logList,
      approvalList,
      syncOpList,
      syncConflictList,
      syncLogList,
      deviceList,
      backupMetaList,
      stats,
      userCount,
    ] = await Promise.all([
      db.getBusinessProfile(),
      db.listShops(),
      db.listProducts(),
      db.listCustomers(),
      db.listSuppliers(),
      db.listInvoices(),
      db.listSalesReturns(),
      db.listCustomerLedger(),
      db.listPurchases(),
      db.listPurchaseReturns(),
      db.listSupplierLedger(),
      db.listStockMovements(),
      db.listStockBatches(),
      db.listStockTransfers(),
      db.listPaymentVouchers(),
      db.listAccountingEntries(),
      db.listUsers(),
      db.listCustomRoles(),
      db.listSecurityLogs(300),
      db.listApprovalRequests(),
      db.listSyncOperations(),
      db.listSyncConflicts(),
      db.listSyncLogs(250),
      db.listDevices(),
      db.listBackupMetadata(),
      db.getStats(),
      db.getUserCount(),
    ]);

    setBusinessProfile(profile);
    setShops(shopList);
    setProducts(productList);
    setCustomers(customerList);
    setSuppliers(supplierList);
    setInvoices(invoiceList);
    setSalesReturns(returnList);
    setCustomerLedger(ledgerList);
    setPurchases(purchaseList);
    setPurchaseReturns(purchaseReturnList);
    setSupplierLedger(supplierLedgerList);
    setStockMovements(movementList);
    setStockBatches(batchList);
    setStockTransfers(transferList);
    setPaymentVouchers(voucherList);
    setAccountingEntries(accountingEntryList);
    setStaffUsers(userList.map(toSafeUser));
    setCustomRoles(roleList);
    setSecurityLogs(logList);
    setApprovalRequests(approvalList);
    setSyncOperations(syncOpList);
    setSyncConflicts(syncConflictList);
    setSyncLogs(syncLogList);
    setDevices(
      deviceList.map((d) => ({
        ...d,
        isCurrentDevice: d.deviceId === localDeviceId,
      }))
    );
    setBackupMetadataList(backupMetaList);
    setDbStats(stats);
    setHasAnyUser(userCount > 0);

    setActiveShopFilter((prev) => {
      if (prev === 'all') return 'all';
      return shopList.some((s) => s.id === prev) ? prev : 'all';
    });
  }, [db, localDeviceId]);

  const boot = useCallback(async () => {
    setIsBooting(true);
    setBootError(null);
    try {
      await db.initialize();
      await refreshData();

      try {
        const savedUserId = localStorage.getItem(SESSION_STORAGE_KEY);
        if (savedUserId) {
          const user = await db.getUserById(savedUserId);
          if (user && user.isActive !== false && !isAccountLocked(user)) {
            setCurrentUser(toSafeUser(user));
          } else {
            localStorage.removeItem(SESSION_STORAGE_KEY);
          }
        }
      } catch {
        // Ignore session storage errors
      }
    } catch (err) {
      setBootError(getErrorMessage(err, 'Failed to initialize local IndexedDB database.'));
    } finally {
      setIsBooting(false);
    }
  }, [db, refreshData]);

  useEffect(() => {
    void boot();
  }, [boot]);

  // Network online/offline listeners (non-blocking)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  // Non-blocking Firebase Auth listener
  useEffect(() => {
    if (!firebaseConfig || !validateFirebaseConfig(firebaseConfig).valid) {
      setCloudUser(null);
      setCloudAuthLoading(false);
      return;
    }
    setCloudAuthLoading(true);
    const unsub = subscribeCloudAuth(firebaseConfig, (user) => {
      setCloudUser(user);
      setCloudAuthLoading(false);
      if (user) {
        setFirebaseStatus('connected');
        setFirebaseStatusMessage(`Signed in as ${user.email}`);
      }
    });
    return () => unsub();
  }, [firebaseConfig]);

  const appendSyncLogSafe = useCallback(
    async (level: SyncLogEntry['level'], action: string, message: string, details?: string) => {
      try {
        await db.appendSyncLog({ level, action, message, details });
      } catch {
        // Non-blocking log
      }
    },
    [db]
  );

  const enqueueCloudOp = useCallback(
    async (params: {
      entityType: SyncOperationRecord['entityType'];
      recordId: string;
      shopId: string;
      operationType: SyncOperationRecord['operationType'];
      recordVersion: number;
      payloadSummary: string;
      payloadObj?: Record<string, unknown>;
    }) => {
      try {
        const idempotencyKey = `${params.entityType}:${params.recordId}:v${params.recordVersion}:${params.operationType}`;
        const existing = await db.listSyncOperations();
        if (isDuplicateOperation(existing, idempotencyKey)) {
          return;
        }
        const sanitized = params.payloadObj
          ? sanitizeRecordForCloud(params.entityType, params.payloadObj)
          : undefined;
        const op: SyncOperationRecord = {
          operationId: `op_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
          recordId: params.recordId,
          entityType: params.entityType,
          businessId: resolveBusinessId(businessProfile),
          shopId: params.shopId || 'all',
          deviceId: localDeviceId,
          userId: currentUser?.id || 'system',
          operationType: params.operationType,
          recordVersion: params.recordVersion,
          localTimestamp: new Date().toISOString(),
          retryCount: 0,
          syncStatus: 'pending',
          idempotencyKey,
          payloadSummary: params.payloadSummary,
          payloadJson: sanitized ? JSON.stringify(sanitized) : undefined,
        };
        await db.upsertSyncOperation(op);
      } catch {
        // Outbox queueing never blocks local IndexedDB transactions
      }
    },
    [db, businessProfile, localDeviceId, currentUser]
  );

  // Permission helpers
  const hasUserPermission = useCallback(
    (permission: PermissionKey) => hasPermission(currentUser, permission, customRoles),
    [currentUser, customRoles]
  );

  const canUserAccessShop = useCallback(
    (shopId: string | undefined | null) => canAccessShop(currentUser, shopId),
    [currentUser]
  );

  const requirePerm = useCallback(
    (permission: PermissionKey) => {
      assertPermission(currentUser, permission, customRoles);
    },
    [currentUser, customRoles]
  );

  const recordLog = useCallback(
    async (
      eventType: SecurityLogEntry['eventType'],
      severity: SecurityLogEntry['severity'],
      module: string,
      summary: string,
      details?: string,
      overrideActor?: { id?: string; name: string; email?: string },
      shopId?: string
    ) => {
      try {
        await db.appendSecurityLog({
          eventType,
          severity,
          userId: overrideActor?.id ?? currentUser?.id,
          actorName: overrideActor?.name ?? currentUser?.fullName ?? 'System',
          actorEmail: overrideActor?.email ?? currentUser?.email,
          module,
          summary,
          details,
          shopId,
        });
      } catch {
        // Do not block primary workflow if logging fails
      }
    },
    [db, currentUser]
  );

  // Auth handlers
  const registerAdmin = useCallback(
    async (input: { fullName: string; email: string; phone: string; password: string }) => {
      const existingCount = await db.getUserCount();
      if (existingCount > 0) {
        throw new Error(
          'Public registration is disabled after initial setup. Ask a Super Admin to add staff in Admin & Security.'
        );
      }
      const { hash, salt } = await hashPassword(input.password);
      const user = await db.createUser({
        fullName: input.fullName,
        email: input.email,
        phone: input.phone,
        passwordHash: hash,
        passwordSalt: salt,
        role: 'super_admin',
        isActive: true,
        assignedShopIds: [],
      });
      await recordLog(
        'staff_created',
        'info',
        'Auth',
        `Initial Super Admin account created for ${user.fullName}.`,
        user.email,
        { id: user.id, name: user.fullName, email: user.email }
      );
      setCurrentUser(toSafeUser(user));
      setHasAnyUser(true);
      try {
        localStorage.setItem(SESSION_STORAGE_KEY, user.id);
      } catch {
        // Ignore
      }
      await refreshData();
    },
    [db, recordLog, refreshData]
  );

  const loginAdmin = useCallback(
    async (email: string, password: string) => {
      const normalizedEmail = email.trim().toLowerCase();
      const user = await db.getUserByEmail(normalizedEmail);
      if (!user) {
        await recordLog(
          'login_failed',
          'warning',
          'Auth',
          `Failed sign-in attempt for unknown email ${normalizedEmail}.`,
          undefined,
          { name: 'Unknown User', email: normalizedEmail }
        );
        await refreshData();
        throw new Error('No account found with that email address.');
      }

      if (user.isActive === false) {
        await recordLog(
          'login_failed',
          'warning',
          'Auth',
          `Blocked sign-in attempt for disabled account ${user.email}.`,
          undefined,
          { id: user.id, name: user.fullName, email: user.email }
        );
        await refreshData();
        throw new Error('This account has been disabled by an administrator.');
      }

      if (isAccountLocked(user)) {
        const minsLeft = Math.max(
          1,
          Math.ceil((new Date(user.lockedUntil!).getTime() - Date.now()) / 60000)
        );
        await recordLog(
          'login_failed',
          'critical',
          'Auth',
          `Blocked sign-in on locked account ${user.email} (${minsLeft} min remaining).`,
          undefined,
          { id: user.id, name: user.fullName, email: user.email }
        );
        await refreshData();
        throw new Error(
          `Account is temporarily locked after repeated failed attempts. Try again in ${minsLeft} minute(s) or ask a Super Admin to unlock it.`
        );
      }

      const valid = await verifyPassword(password, user.passwordSalt, user.passwordHash);
      if (!valid) {
        const nextAttempts = (user.failedLoginAttempts ?? 0) + 1;
        const shouldLock = nextAttempts >= LOCKOUT_THRESHOLD;
        const lockedUntil = shouldLock
          ? new Date(Date.now() + LOCKOUT_DURATION_MS).toISOString()
          : undefined;
        await db.updateUser(user.id, {
          failedLoginAttempts: nextAttempts,
          lockedUntil,
        });
        await recordLog(
          shouldLock ? 'account_locked' : 'login_failed',
          shouldLock ? 'critical' : 'warning',
          'Auth',
          shouldLock
            ? `Account ${user.email} locked after ${nextAttempts} failed login attempts.`
            : `Incorrect password attempt (${nextAttempts}/${LOCKOUT_THRESHOLD}) for ${user.email}.`,
          undefined,
          { id: user.id, name: user.fullName, email: user.email }
        );
        await refreshData();
        throw new Error(
          shouldLock
            ? `Too many failed attempts. Account locked for 15 minutes.`
            : `Incorrect password. ${LOCKOUT_THRESHOLD - nextAttempts} attempt(s) remaining before temporary lockout.`
        );
      }

      const updated = await db.updateUser(user.id, {
        lastLoginAt: new Date().toISOString(),
        failedLoginAttempts: 0,
        lockedUntil: undefined,
      });
      await recordLog(
        'login_success',
        'info',
        'Auth',
        `${updated.fullName} signed in successfully.`,
        `Role: ${getRoleLabel(updated.role, customRoles)}`,
        { id: updated.id, name: updated.fullName, email: updated.email }
      );
      setCurrentUser(toSafeUser(updated));
      try {
        localStorage.setItem(SESSION_STORAGE_KEY, updated.id);
      } catch {
        // Ignore
      }
      await refreshData();
    },
    [db, customRoles, recordLog, refreshData]
  );

  const logoutAdmin = useCallback(() => {
    if (currentUser) {
      void recordLog(
        'logout',
        'info',
        'Auth',
        `${currentUser.fullName} signed out.`,
        undefined,
        { id: currentUser.id, name: currentUser.fullName, email: currentUser.email }
      );
    }
    setCurrentUser(null);
    setWizardModalForced(false);
    try {
      localStorage.removeItem(SESSION_STORAGE_KEY);
    } catch {
      // Ignore
    }
  }, [currentUser, recordLog]);

  const updateAdminProfile = useCallback(
    async (patch: { fullName: string; email: string; phone: string }) => {
      if (!currentUser) throw new Error('You must be signed in.');
      const normalized = patch.email.trim().toLowerCase();
      if (normalized !== currentUser.email) {
        const existing = await db.getUserByEmail(normalized);
        if (existing && existing.id !== currentUser.id) {
          throw new Error('That email address is already used by another account.');
        }
      }
      const updated = await db.updateUser(currentUser.id, patch);
      setCurrentUser(toSafeUser(updated));
      await recordLog('staff_updated', 'info', 'Account', `Updated own profile (${updated.email}).`);
      await refreshData();
    },
    [currentUser, db, recordLog, refreshData]
  );

  const changeAdminPassword = useCallback(
    async (currentPassword: string, newPassword: string) => {
      if (!currentUser) throw new Error('You must be signed in.');
      if (newPassword.length < 8) {
        throw new Error('New password must be at least 8 characters long.');
      }
      const record = await db.getUserById(currentUser.id);
      if (!record) throw new Error('User account could not be loaded.');
      const valid = await verifyPassword(currentPassword, record.passwordSalt, record.passwordHash);
      if (!valid) {
        throw new Error('Current password is incorrect.');
      }
      const { hash, salt } = await hashPassword(newPassword);
      await db.updateUser(currentUser.id, { passwordHash: hash, passwordSalt: salt });
      await recordLog('password_changed', 'info', 'Account', `Changed password for ${currentUser.email}.`);
      await refreshData();
    },
    [currentUser, db, recordLog, refreshData]
  );

  // Business Setup Wizard
  const completeBusinessSetup = useCallback(
    async (profile: BusinessProfileInput, primaryShop?: ShopInput) => {
      await db.saveBusinessProfile({ ...profile, setupCompleted: true });
      if (primaryShop) {
        const existingShops = await db.listShops();
        if (existingShops.length === 0) {
          await db.createShop({ ...primaryShop, isPrimary: true, isActive: true });
        }
      }
      setWizardModalForced(false);
      await refreshData();
    },
    [db, refreshData]
  );

  const updateBusinessProfile = useCallback(
    async (profile: BusinessProfileInput) => {
      await db.saveBusinessProfile({ ...profile, setupCompleted: true });
      await refreshData();
    },
    [db, refreshData]
  );

  // Entity CRUD wrappers (enforcing RBAC in service layer)
  const createShop = useCallback(
    async (input: ShopInput) => {
      requirePerm('manage_shops');
      const created = await db.createShop(input);
      await recordLog('business_activity', 'info', 'Shops', `Created shop branch "${created.name}" (${created.code}).`);
      await refreshData();
      return created;
    },
    [db, requirePerm, recordLog, refreshData]
  );
  const updateShop = useCallback(
    async (id: string, patch: Partial<ShopInput>) => {
      requirePerm('manage_shops');
      const updated = await db.updateShop(id, patch);
      await recordLog('business_activity', 'info', 'Shops', `Updated shop branch "${updated.name}".`);
      await refreshData();
      return updated;
    },
    [db, requirePerm, recordLog, refreshData]
  );
  const deleteShop = useCallback(
    async (id: string) => {
      requirePerm('manage_shops');
      await db.deleteShop(id);
      await recordLog('business_activity', 'warning', 'Shops', `Deleted shop branch (ID: ${id}).`);
      await refreshData();
    },
    [db, requirePerm, recordLog, refreshData]
  );

  const createProduct = useCallback(
    async (input: ProductInput) => {
      requirePerm('add_product');
      const created = await db.createProduct(input);
      await enqueueCloudOp({
        entityType: 'products',
        recordId: created.id,
        shopId: created.shopId,
        operationType: 'create',
        recordVersion: created.version || 1,
        payloadSummary: `Product ${created.name} (${created.sku})`,
        payloadObj: created as unknown as Record<string, unknown>,
      });
      await recordLog('business_activity', 'info', 'Inventory', `Added product "${created.name}" (${created.sku}).`, undefined, undefined, created.shopId);
      await refreshData();
      return created;
    },
    [db, requirePerm, enqueueCloudOp, recordLog, refreshData]
  );
  const updateProduct = useCallback(
    async (id: string, patch: Partial<ProductInput>) => {
      requirePerm('edit_product');
      const updated = await db.updateProduct(id, patch);
      await enqueueCloudOp({
        entityType: 'products',
        recordId: updated.id,
        shopId: updated.shopId,
        operationType: 'update',
        recordVersion: updated.version || 1,
        payloadSummary: `Updated product ${updated.name} (${updated.sku})`,
        payloadObj: updated as unknown as Record<string, unknown>,
      });
      await recordLog('business_activity', 'info', 'Inventory', `Updated product "${updated.name}" (${updated.sku}).`, undefined, undefined, updated.shopId);
      await refreshData();
      return updated;
    },
    [db, requirePerm, enqueueCloudOp, recordLog, refreshData]
  );
  const deleteProduct = useCallback(
    async (id: string) => {
      requirePerm('archive_product');
      await db.deleteProduct(id);
      await recordLog('business_activity', 'warning', 'Inventory', `Archived product (ID: ${id}).`);
      await refreshData();
    },
    [db, requirePerm, recordLog, refreshData]
  );
  const importProductsCsvRows = useCallback(
    async (rows: CsvProductImportRow[], shopId: string) => {
      requirePerm('add_product');
      const result = await db.importProductsCsvRows(rows, shopId, currentUser?.fullName || 'Admin');
      await recordLog('business_activity', 'info', 'Inventory', `Imported ${result.createdCount} product(s) via CSV.`, undefined, undefined, shopId);
      await refreshData();
      return result;
    },
    [db, currentUser, requirePerm, recordLog, refreshData]
  );

  const createCustomer = useCallback(
    async (input: CustomerInput) => {
      const created = await db.createCustomer(input);
      await recordLog('business_activity', 'info', 'Customers', `Added customer "${created.name}".`, undefined, undefined, created.shopId);
      await refreshData();
      return created;
    },
    [db, recordLog, refreshData]
  );
  const updateCustomer = useCallback(
    async (id: string, patch: Partial<CustomerInput>) => {
      const updated = await db.updateCustomer(id, patch);
      await refreshData();
      return updated;
    },
    [db, refreshData]
  );
  const deleteCustomer = useCallback(
    async (id: string) => {
      requirePerm('manage_shops');
      await db.deleteCustomer(id);
      await recordLog('business_activity', 'warning', 'Customers', `Deleted customer (ID: ${id}).`);
      await refreshData();
    },
    [db, requirePerm, recordLog, refreshData]
  );

  const createSupplier = useCallback(
    async (input: SupplierInput) => {
      const created = await db.createSupplier(input);
      await recordLog('business_activity', 'info', 'Suppliers', `Added supplier "${created.name}".`, undefined, undefined, created.shopId);
      await refreshData();
      return created;
    },
    [db, recordLog, refreshData]
  );
  const updateSupplier = useCallback(
    async (id: string, patch: Partial<SupplierInput>) => {
      const updated = await db.updateSupplier(id, patch);
      await refreshData();
      return updated;
    },
    [db, refreshData]
  );
  const deleteSupplier = useCallback(
    async (id: string) => {
      requirePerm('manage_shops');
      await db.deleteSupplier(id);
      await recordLog('business_activity', 'warning', 'Suppliers', `Deleted supplier (ID: ${id}).`);
      await refreshData();
    },
    [db, requirePerm, recordLog, refreshData]
  );

  // Billing & Ledger wrappers (Phase 2)
  const getNextInvoiceNumberPreview = useCallback(
    (prefix: string, financialYear: string, mode: InvoiceMode) =>
      db.getNextInvoiceNumberPreview(prefix, financialYear, mode),
    [db]
  );

  const saveDraftInvoice = useCallback(
    async (input: Omit<InvoiceSubmissionInput, 'actorName'>) => {
      requirePerm(input.draftId ? 'edit_draft_invoice' : 'create_invoice');
      const saved = await db.saveDraftInvoice({
        ...input,
        actorName: currentUser?.fullName || 'Admin',
      });
      await enqueueCloudOp({
        entityType: 'invoices',
        recordId: saved.id,
        shopId: saved.shopId,
        operationType: input.draftId ? 'update' : 'create',
        recordVersion: saved.version || 1,
        payloadSummary: `Draft invoice ${saved.invoiceNumber}`,
        payloadObj: saved as unknown as Record<string, unknown>,
      });
      await recordLog('business_activity', 'info', 'Billing', `Saved draft invoice ${saved.invoiceNumber}.`, undefined, undefined, saved.shopId);
      await refreshData();
      return saved;
    },
    [db, currentUser, requirePerm, enqueueCloudOp, recordLog, refreshData]
  );

  const finalizeInvoice = useCallback(
    async (input: Omit<InvoiceSubmissionInput, 'actorName'>) => {
      requirePerm('finalize_invoice');
      const finalized = await db.finalizeInvoice({
        ...input,
        actorName: currentUser?.fullName || 'Admin',
      });
      await enqueueCloudOp({
        entityType: 'invoices',
        recordId: finalized.id,
        shopId: finalized.shopId,
        operationType: 'create',
        recordVersion: finalized.version || 1,
        payloadSummary: `Finalized invoice ${finalized.invoiceNumber} (₹${finalized.totals.grandTotal.toFixed(2)})`,
        payloadObj: finalized as unknown as Record<string, unknown>,
      });
      await recordLog(
        'business_activity',
        'info',
        'Billing',
        `Finalized invoice ${finalized.invoiceNumber} (₹${finalized.totals.grandTotal.toFixed(2)}).`,
        finalized.customerName,
        undefined,
        finalized.shopId
      );
      await refreshData();
      return finalized;
    },
    [db, currentUser, requirePerm, enqueueCloudOp, recordLog, refreshData]
  );

  const recordInvoicePayment = useCallback(
    async (invoiceId: string, payment: InvoicePayment) => {
      requirePerm('receive_payment');
      const updated = await db.recordInvoicePayment(
        invoiceId,
        payment,
        currentUser?.fullName || 'Admin'
      );
      await recordLog(
        'business_activity',
        'info',
        'Billing',
        `Recorded payment of ₹${payment.amount.toFixed(2)} on ${updated.invoiceNumber}.`,
        payment.method.toUpperCase(),
        undefined,
        updated.shopId
      );
      await refreshData();
      return updated;
    },
    [db, currentUser, requirePerm, recordLog, refreshData]
  );

  const cancelInvoice = useCallback(
    async (invoiceId: string, reason: string) => {
      requirePerm('cancel_invoice');
      const updated = await db.cancelInvoice(
        invoiceId,
        reason,
        currentUser?.fullName || 'Admin'
      );
      await enqueueCloudOp({
        entityType: 'invoices',
        recordId: updated.id,
        shopId: updated.shopId,
        operationType: 'update',
        recordVersion: updated.version || 1,
        payloadSummary: `Cancelled invoice ${updated.invoiceNumber}`,
        payloadObj: updated as unknown as Record<string, unknown>,
      });
      await recordLog(
        'business_activity',
        'warning',
        'Billing',
        `Cancelled invoice ${updated.invoiceNumber}.`,
        reason,
        undefined,
        updated.shopId
      );
      await refreshData();
      return updated;
    },
    [db, currentUser, requirePerm, enqueueCloudOp, recordLog, refreshData]
  );

  const deleteDraftInvoice = useCallback(
    async (invoiceId: string) => {
      requirePerm('edit_draft_invoice');
      await db.deleteDraftInvoice(invoiceId);
      await refreshData();
    },
    [db, requirePerm, refreshData]
  );

  const createSalesReturn = useCallback(
    async (input: Omit<SalesReturnInput, 'actorName'>) => {
      requirePerm('cancel_invoice');
      const created = await db.createSalesReturn({
        ...input,
        actorName: currentUser?.fullName || 'Admin',
      });
      await enqueueCloudOp({
        entityType: 'sales_returns',
        recordId: created.id,
        shopId: created.shopId,
        operationType: 'create',
        recordVersion: created.version || 1,
        payloadSummary: `Sales return ${created.returnNumber} (₹${created.totalRefundAmount.toFixed(2)})`,
        payloadObj: created as unknown as Record<string, unknown>,
      });
      await recordLog(
        'business_activity',
        'warning',
        'Billing',
        `Created sales return ${created.returnNumber} (₹${created.totalRefundAmount.toFixed(2)}).`,
        created.reason,
        undefined,
        created.shopId
      );
      await refreshData();
      return created;
    },
    [db, currentUser, requirePerm, enqueueCloudOp, recordLog, refreshData]
  );

  const listInvoiceAudit = useCallback(
    (invoiceId?: string) => db.listInvoiceAudit(invoiceId),
    [db]
  );

  // Purchases, Returns & Stock wrappers (Phase 3)
  const getNextPurchaseRefPreview = useCallback(
    (prefix: string, financialYear: string) => db.getNextPurchaseRefPreview(prefix, financialYear),
    [db]
  );

  const saveDraftPurchase = useCallback(
    async (input: Omit<PurchaseSubmissionInput, 'actorName'>) => {
      requirePerm('create_purchase');
      const saved = await db.saveDraftPurchase({
        ...input,
        actorName: currentUser?.fullName || 'Admin',
      });
      await refreshData();
      return saved;
    },
    [db, currentUser, requirePerm, refreshData]
  );

  const finalizePurchase = useCallback(
    async (input: Omit<PurchaseSubmissionInput, 'actorName'>) => {
      requirePerm('approve_purchase');
      const finalized = await db.finalizePurchase({
        ...input,
        actorName: currentUser?.fullName || 'Admin',
      });
      await enqueueCloudOp({
        entityType: 'purchases',
        recordId: finalized.id,
        shopId: finalized.shopId,
        operationType: 'create',
        recordVersion: finalized.version || 1,
        payloadSummary: `Finalized purchase ${finalized.purchaseRef} (₹${finalized.totals.grandTotal.toFixed(2)})`,
        payloadObj: finalized as unknown as Record<string, unknown>,
      });
      await recordLog(
        'business_activity',
        'info',
        'Purchases',
        `Finalized purchase ${finalized.purchaseRef} (₹${finalized.totals.grandTotal.toFixed(2)}).`,
        finalized.supplierName,
        undefined,
        finalized.shopId
      );
      await refreshData();
      return finalized;
    },
    [db, currentUser, requirePerm, enqueueCloudOp, recordLog, refreshData]
  );

  const deleteDraftPurchase = useCallback(
    async (purchaseId: string) => {
      requirePerm('create_purchase');
      await db.deleteDraftPurchase(purchaseId);
      await refreshData();
    },
    [db, requirePerm, refreshData]
  );

  const recordPurchasePayment = useCallback(
    async (purchaseId: string, payment: InvoicePayment) => {
      requirePerm('supplier_payment');
      const updated = await db.recordPurchasePayment(
        purchaseId,
        payment,
        currentUser?.fullName || 'Admin'
      );
      await recordLog(
        'business_activity',
        'info',
        'Purchases',
        `Paid ₹${payment.amount.toFixed(2)} for purchase ${updated.purchaseRef}.`,
        payment.method.toUpperCase(),
        undefined,
        updated.shopId
      );
      await refreshData();
      return updated;
    },
    [db, currentUser, requirePerm, recordLog, refreshData]
  );

  const createPurchaseReturn = useCallback(
    async (input: Omit<PurchaseReturnInput, 'actorName'>) => {
      requirePerm('purchase_return');
      const created = await db.createPurchaseReturn({
        ...input,
        actorName: currentUser?.fullName || 'Admin',
      });
      await recordLog(
        'business_activity',
        'warning',
        'Purchases',
        `Created purchase return ${created.returnNumber} (₹${created.totalCreditAmount.toFixed(2)}).`,
        created.reason,
        undefined,
        created.shopId
      );
      await refreshData();
      return created;
    },
    [db, currentUser, requirePerm, recordLog, refreshData]
  );

  const adjustStock = useCallback(
    async (input: Omit<StockAdjustmentInput, 'actorName'>) => {
      requirePerm('adjust_stock');
      const result = await db.adjustStock({
        ...input,
        actorName: currentUser?.fullName || 'Admin',
      });
      await enqueueCloudOp({
        entityType: 'stock_movements',
        recordId: result.movement.id,
        shopId: result.product.shopId,
        operationType: 'create',
        recordVersion: result.movement.version || 1,
        payloadSummary: `Stock ${input.movementType} ${result.product.sku} (${result.movement.qtyChange > 0 ? '+' : ''}${result.movement.qtyChange})`,
        payloadObj: result.movement as unknown as Record<string, unknown>,
      });
      await recordLog(
        'business_activity',
        'info',
        'Inventory',
        `Stock ${input.movementType} on ${result.product.sku} (${result.movement.qtyChange > 0 ? '+' : ''}${result.movement.qtyChange}).`,
        input.reason,
        undefined,
        result.product.shopId
      );
      await refreshData();
      return result;
    },
    [db, currentUser, requirePerm, enqueueCloudOp, recordLog, refreshData]
  );

  const transferStock = useCallback(
    async (input: Omit<StockTransferInput, 'actorName'>) => {
      requirePerm('transfer_stock');
      const transfer = await db.transferStock({
        ...input,
        actorName: currentUser?.fullName || 'Admin',
      });
      await enqueueCloudOp({
        entityType: 'stock_transfers',
        recordId: transfer.id,
        shopId: transfer.fromShopId,
        operationType: 'create',
        recordVersion: transfer.version || 1,
        payloadSummary: `Transfer ${transfer.transferNumber} (${transfer.sku} x${transfer.quantity})`,
        payloadObj: transfer as unknown as Record<string, unknown>,
      });
      await recordLog(
        'business_activity',
        'info',
        'Inventory',
        `Transferred ${transfer.quantity} ${transfer.baseUnit} of ${transfer.sku} (${transfer.fromShopName} -> ${transfer.toShopName}).`,
        transfer.transferNumber,
        undefined,
        transfer.fromShopId
      );
      await refreshData();
      return transfer;
    },
    [db, currentUser, requirePerm, enqueueCloudOp, recordLog, refreshData]
  );

  const recordCustomerVoucher = useCallback(
    async (input: Omit<CustomerVoucherInput, 'actorName'>) => {
      const isReceipt = input.kind === 'receipt' || input.kind === 'advance_received';
      requirePerm(isReceipt ? 'receive_payment' : 'create_journal_entry');
      const result = await db.recordCustomerVoucher({
        ...input,
        actorName: currentUser?.fullName || 'Admin',
      });
      await enqueueCloudOp({
        entityType: 'payment_vouchers',
        recordId: result.voucher.id,
        shopId: result.voucher.shopId,
        operationType: 'create',
        recordVersion: result.voucher.version || 1,
        payloadSummary: `Customer voucher ${result.voucher.voucherNumber} (₹${result.voucher.amount.toFixed(2)})`,
        payloadObj: result.voucher as unknown as Record<string, unknown>,
      });
      await recordLog(
        'business_activity',
        'info',
        'Khata',
        `Recorded ${input.kind.replace(/_/g, ' ')} ${result.voucher.voucherNumber} (₹${result.voucher.amount.toFixed(2)}).`,
        result.voucher.partyName,
        undefined,
        result.voucher.shopId
      );
      await refreshData();
      return result;
    },
    [db, currentUser, requirePerm, enqueueCloudOp, recordLog, refreshData]
  );

  const recordSupplierVoucher = useCallback(
    async (input: Omit<SupplierVoucherInput, 'actorName'>) => {
      const isPayment = input.kind === 'payment' || input.kind === 'advance_paid';
      requirePerm(isPayment ? 'supplier_payment' : 'create_journal_entry');
      const result = await db.recordSupplierVoucher({
        ...input,
        actorName: currentUser?.fullName || 'Admin',
      });
      await enqueueCloudOp({
        entityType: 'payment_vouchers',
        recordId: result.voucher.id,
        shopId: result.voucher.shopId,
        operationType: 'create',
        recordVersion: result.voucher.version || 1,
        payloadSummary: `Supplier voucher ${result.voucher.voucherNumber} (₹${result.voucher.amount.toFixed(2)})`,
        payloadObj: result.voucher as unknown as Record<string, unknown>,
      });
      await recordLog(
        'business_activity',
        'info',
        'Khata',
        `Recorded supplier ${input.kind.replace(/_/g, ' ')} ${result.voucher.voucherNumber} (₹${result.voucher.amount.toFixed(2)}).`,
        result.voucher.partyName,
        undefined,
        result.voucher.shopId
      );
      await refreshData();
      return result;
    },
    [db, currentUser, requirePerm, enqueueCloudOp, recordLog, refreshData]
  );

  const createAccountingEntry = useCallback(
    async (input: Omit<AccountingEntryInput, 'actorName'>) => {
      requirePerm('manage_expenses');
      const created = await db.createAccountingEntry({
        ...input,
        actorName: currentUser?.fullName || 'Admin',
      });
      await enqueueCloudOp({
        entityType: 'accounting_entries',
        recordId: created.id,
        shopId: created.shopId,
        operationType: 'create',
        recordVersion: created.version || 1,
        payloadSummary: `${created.entryKind} ${created.entryNumber} (₹${created.amount.toFixed(2)})`,
        payloadObj: created as unknown as Record<string, unknown>,
      });
      await recordLog(
        'business_activity',
        'info',
        'Accounting',
        `Added ${created.entryKind} ${created.entryNumber} (₹${created.amount.toFixed(2)}).`,
        created.category,
        undefined,
        created.shopId
      );
      await refreshData();
      return created;
    },
    [db, currentUser, requirePerm, enqueueCloudOp, recordLog, refreshData]
  );

  const deleteAccountingEntry = useCallback(
    async (id: string) => {
      requirePerm('manage_expenses');
      await db.deleteAccountingEntry(id);
      await recordLog('business_activity', 'warning', 'Accounting', `Deleted accounting entry (ID: ${id}).`);
      await refreshData();
    },
    [db, requirePerm, recordLog, refreshData]
  );

  // Phase 7: Staff, Roles & Approval Management
  const createStaffUser = useCallback(
    async (input: {
      fullName: string;
      email: string;
      phone: string;
      password: string;
      role: UserRoleId;
      assignedShopIds: string[];
      customPermissions?: Partial<Record<PermissionKey, boolean>>;
    }) => {
      requirePerm('manage_staff');
      if (isSuperAdminRole(input.role) && !isSuperAdminRole(currentUser?.role)) {
        throw new Error('Only a Super Admin can create another Super Admin account.');
      }
      if (input.password.length < 8) {
        throw new Error('Staff password must be at least 8 characters long.');
      }
      if (input.customPermissions && !isSuperAdminRole(currentUser?.role)) {
        const actorPerms = resolveUserPermissions(currentUser, customRoles);
        for (const [key, allowed] of Object.entries(input.customPermissions)) {
          if (allowed && !actorPerms.has(key as PermissionKey)) {
            throw new Error('You cannot grant permissions that your own role does not possess.');
          }
        }
      }
      const { hash, salt } = await hashPassword(input.password);
      const created = await db.createUser({
        fullName: input.fullName,
        email: input.email,
        phone: input.phone,
        passwordHash: hash,
        passwordSalt: salt,
        role: normalizeRoleId(input.role),
        isActive: true,
        assignedShopIds: input.assignedShopIds,
        customPermissions: input.customPermissions,
        createdBy: currentUser?.fullName || 'Admin',
      });
      await recordLog(
        'staff_created',
        'info',
        'Staff',
        `Created staff account for ${created.fullName} (${created.email}).`,
        `Role: ${getRoleLabel(created.role, customRoles)}`
      );
      await refreshData();
      return toSafeUser(created);
    },
    [db, currentUser, customRoles, requirePerm, recordLog, refreshData]
  );

  const updateStaffUser = useCallback(
    async (
      id: string,
      patch: {
        fullName?: string;
        email?: string;
        phone?: string;
        role?: UserRoleId;
        assignedShopIds?: string[];
        customPermissions?: Partial<Record<PermissionKey, boolean>>;
      }
    ) => {
      requirePerm('manage_staff');
      const allUsers = await db.listUsers();
      const target = allUsers.find((u) => u.id === id);
      if (!target) throw new Error('Staff account not found.');

      if (isSuperAdminRole(target.role) && !isSuperAdminRole(currentUser?.role)) {
        throw new Error('Only a Super Admin can modify a Super Admin account.');
      }
      if (patch.role && isSuperAdminRole(patch.role) && !isSuperAdminRole(currentUser?.role)) {
        throw new Error('Only a Super Admin can assign the Super Admin role.');
      }
      if (patch.role && isSuperAdminRole(target.role) && !isSuperAdminRole(patch.role)) {
        const activeAdmins = allUsers.filter((u) => u.isActive !== false && isSuperAdminRole(u.role));
        if (activeAdmins.length <= 1) {
          throw new Error('Cannot demote the last active Super Admin account.');
        }
      }

      const normalizedPatch = {
        ...patch,
        role: patch.role ? normalizeRoleId(patch.role) : undefined,
      };
      const updated = await db.updateUser(id, normalizedPatch);
      if (currentUser?.id === id) {
        setCurrentUser(toSafeUser(updated));
      }
      await recordLog(
        'staff_updated',
        'info',
        'Staff',
        `Updated staff account for ${updated.fullName} (${updated.email}).`,
        `Role: ${getRoleLabel(updated.role, customRoles)}`
      );
      await refreshData();
      return toSafeUser(updated);
    },
    [db, currentUser, customRoles, requirePerm, recordLog, refreshData]
  );

  const toggleStaffActive = useCallback(
    async (id: string, isActive: boolean) => {
      requirePerm('manage_staff');
      const allUsers = await db.listUsers();
      const target = allUsers.find((u) => u.id === id);
      if (!target) throw new Error('Staff account not found.');
      if (!isActive && target.id === currentUser?.id) {
        throw new Error('You cannot disable your own currently signed-in account.');
      }
      if (!isActive && isSuperAdminRole(target.role)) {
        const activeAdmins = allUsers.filter((u) => u.isActive !== false && isSuperAdminRole(u.role));
        if (activeAdmins.length <= 1) {
          throw new Error('Cannot disable the last active Super Admin account.');
        }
      }
      if (isSuperAdminRole(target.role) && !isSuperAdminRole(currentUser?.role)) {
        throw new Error('Only a Super Admin can enable or disable another Super Admin.');
      }
      const updated = await db.updateUser(id, { isActive });
      await recordLog(
        'staff_status_changed',
        isActive ? 'info' : 'warning',
        'Staff',
        `${isActive ? 'Enabled' : 'Disabled'} account ${updated.email}.`
      );
      await refreshData();
      return toSafeUser(updated);
    },
    [db, currentUser, requirePerm, recordLog, refreshData]
  );

  const resetStaffPassword = useCallback(
    async (id: string, newPassword: string) => {
      requirePerm('manage_staff');
      if (newPassword.length < 8) {
        throw new Error('Password must be at least 8 characters long.');
      }
      const target = await db.getUserById(id);
      if (!target) throw new Error('Staff account not found.');
      if (isSuperAdminRole(target.role) && !isSuperAdminRole(currentUser?.role)) {
        throw new Error('Only a Super Admin can reset another Super Admin password.');
      }
      const { hash, salt } = await hashPassword(newPassword);
      await db.updateUser(id, {
        passwordHash: hash,
        passwordSalt: salt,
        failedLoginAttempts: 0,
        lockedUntil: undefined,
      });
      await recordLog(
        'password_changed',
        'warning',
        'Staff',
        `Administrator reset password for ${target.email}.`
      );
      await refreshData();
    },
    [db, currentUser, requirePerm, recordLog, refreshData]
  );

  const unlockStaffAccount = useCallback(
    async (id: string) => {
      requirePerm('manage_staff');
      const updated = await db.updateUser(id, {
        failedLoginAttempts: 0,
        lockedUntil: undefined,
      });
      await recordLog(
        'account_unlocked',
        'info',
        'Auth',
        `Unlocked account ${updated.email}.`
      );
      await refreshData();
      return toSafeUser(updated);
    },
    [db, requirePerm, recordLog, refreshData]
  );

  const saveCustomRole = useCallback(
    async (input: SaveCustomRoleInput) => {
      requirePerm('manage_roles');
      if (!isSuperAdminRole(currentUser?.role)) {
        const actorPerms = resolveUserPermissions(currentUser, customRoles);
        for (const p of input.permissions) {
          if (!actorPerms.has(p)) {
            throw new Error('You cannot assign permissions to a role that your own role does not hold.');
          }
        }
      }
      const saved = await db.saveCustomRole(input);
      await recordLog(
        input.id ? 'role_updated' : 'role_created',
        'info',
        'Roles',
        `${input.id ? 'Updated' : 'Created'} custom role "${saved.name}" (${saved.permissions.length} permissions).`
      );
      await refreshData();
      return saved;
    },
    [db, currentUser, customRoles, requirePerm, recordLog, refreshData]
  );

  const deleteCustomRole = useCallback(
    async (id: string) => {
      requirePerm('manage_roles');
      const assignedUsers = staffUsers.filter((u) => normalizeRoleId(u.role) === id);
      if (assignedUsers.length > 0) {
        throw new Error(
          `Cannot delete this role while ${assignedUsers.length} staff member(s) are assigned to it. Reassign them first.`
        );
      }
      const target = customRoles.find((r) => r.id === id);
      await db.deleteCustomRole(id);
      await recordLog('role_deleted', 'warning', 'Roles', `Deleted custom role "${target?.name || id}".`);
      await refreshData();
    },
    [db, staffUsers, customRoles, requirePerm, recordLog, refreshData]
  );

  const createApprovalRequest = useCallback(
    async (input: Omit<CreateApprovalRequestInput, 'requestedById' | 'requestedByName'>) => {
      if (!currentUser) throw new Error('Please sign in to submit an approval request.');
      const created = await db.createApprovalRequest({
        ...input,
        requestedById: currentUser.id,
        requestedByName: currentUser.fullName,
      });
      await recordLog(
        'approval_requested',
        'info',
        'Approvals',
        `Submitted approval request ${created.requestNumber}: ${created.title}.`,
        created.requestType,
        undefined,
        created.shopId
      );
      await refreshData();
      return created;
    },
    [db, currentUser, recordLog, refreshData]
  );

  const resolveApprovalRequest = useCallback(
    async (id: string, status: 'approved' | 'rejected', reviewNotes?: string) => {
      requirePerm('manage_approvals');
      const updated = await db.resolveApprovalRequest(
        id,
        status,
        currentUser?.fullName || 'Admin',
        reviewNotes
      );
      await recordLog(
        status === 'approved' ? 'approval_approved' : 'approval_rejected',
        status === 'approved' ? 'info' : 'warning',
        'Approvals',
        `${status === 'approved' ? 'Approved' : 'Rejected'} ${updated.requestNumber}: ${updated.title}.`,
        reviewNotes,
        undefined,
        updated.shopId
      );
      await refreshData();
      return updated;
    },
    [db, currentUser, requirePerm, recordLog, refreshData]
  );

  const exportBackupJson = useCallback(async () => {
    requirePerm('manage_backups');
    const payload = await db.exportBackup();
    const ts = new Date().toISOString();
    setLastBackupAt(ts);
    try {
      window.localStorage.setItem(LAST_BACKUP_STORAGE_KEY, ts);
    } catch {
      // Ignore storage error
    }
    await recordLog('backup_exported', 'info', 'Database', 'Exported full JSON database backup.');
    await refreshData();
    return payload;
  }, [db, requirePerm, recordLog, refreshData]);

  const importBackupJson = useCallback(
    async (payload: DatabaseBackupPayload) => {
      requirePerm('manage_backups');
      await db.importBackup(payload);
      await recordLog('backup_imported', 'warning', 'Database', 'Restored data from JSON backup file.');
      await refreshData();
    },
    [db, requirePerm, recordLog, refreshData]
  );

  const resetAllData = useCallback(async () => {
    requirePerm('manage_backups');
    await db.resetAllData();
    setCurrentUser(null);
    setBusinessProfile(null);
    setShops([]);
    setProducts([]);
    setCustomers([]);
    setSuppliers([]);
    setInvoices([]);
    setSalesReturns([]);
    setCustomerLedger([]);
    setPurchases([]);
    setPurchaseReturns([]);
    setSupplierLedger([]);
    setStockMovements([]);
    setStockBatches([]);
    setStockTransfers([]);
    setPaymentVouchers([]);
    setAccountingEntries([]);
    setStaffUsers([]);
    setCustomRoles([]);
    setSecurityLogs([]);
    setApprovalRequests([]);
    setSyncOperations([]);
    setSyncConflicts([]);
    setSyncLogs([]);
    setDevices([]);
    setBackupMetadataList([]);
    setLastCloudSyncAt(null);
    setLastBackupAt(null);
    setHasAnyUser(false);
    setWizardModalForced(false);
    setActiveModule('dashboard');
    setActiveShopFilter('all');
    try {
      localStorage.removeItem(SESSION_STORAGE_KEY);
      localStorage.removeItem(LAST_BACKUP_STORAGE_KEY);
      localStorage.removeItem(LAST_CLOUD_SYNC_STORAGE_KEY);
    } catch {
      // Ignore
    }
    await refreshData();
  }, [db, requirePerm, refreshData]);

  // Phase 8 derived metrics
  const pendingSyncOpsCount = useMemo(
    () => syncOperations.filter((op) => op.syncStatus === 'pending' || op.syncStatus === 'syncing').length,
    [syncOperations]
  );
  const failedSyncOpsCount = useMemo(
    () => syncOperations.filter((op) => op.syncStatus === 'failed').length,
    [syncOperations]
  );
  const openConflictsCount = useMemo(
    () => syncConflicts.filter((c) => c.status === 'open').length,
    [syncConflicts]
  );
  const operatingMode = useMemo(
    () =>
      computeOperatingMode({
        firebaseConfigured: Boolean(firebaseConfig && validateFirebaseConfig(firebaseConfig).valid),
        cloudAuthenticated: Boolean(cloudUser),
        isOnline,
        pendingOpsCount: pendingSyncOpsCount,
      }),
    [firebaseConfig, cloudUser, isOnline, pendingSyncOpsCount]
  );

  // Phase 8 actions
  const verifyFirebaseConnection = useCallback(
    async (configOverride?: FirebaseClientConfig) => {
      const target = configOverride ?? firebaseConfig;
      if (!target) {
        const res = {
          ok: false,
          message: 'No Firebase configuration saved yet. Staying in Local-Only Mode.',
          latencyMs: 0,
        };
        setFirebaseStatus('unconfigured');
        setFirebaseStatusMessage(res.message);
        return res;
      }
      const res = await testFirebaseConnection(target);
      setFirebaseStatus(res.ok ? 'connected' : 'unreachable');
      setFirebaseStatusMessage(res.message);
      await appendSyncLogSafe(
        res.ok ? 'info' : 'warning',
        'connection_check',
        res.message,
        res.latencyMs ? `Latency: ${res.latencyMs}ms` : undefined
      );
      await refreshData();
      return res;
    },
    [firebaseConfig, appendSyncLogSafe, refreshData]
  );

  const saveFirebaseConfig = useCallback(
    async (config: FirebaseClientConfig) => {
      requirePerm('manage_backups');
      const validation = validateFirebaseConfig(config);
      if (!validation.valid) {
        throw new Error(validation.errors.join(' '));
      }
      const normalized: FirebaseClientConfig = {
        apiKey: config.apiKey.trim(),
        authDomain: config.authDomain.trim(),
        projectId: config.projectId.trim(),
        storageBucket: config.storageBucket?.trim() || '',
        messagingSenderId: config.messagingSenderId?.trim() || '',
        appId: config.appId.trim(),
        databaseId: config.databaseId?.trim() || '(default)',
        useEmulators: Boolean(config.useEmulators),
      };
      persistFirebaseConfig(normalized);
      setFirebaseConfig(normalized);
      setFirebaseStatus('unreachable');
      setFirebaseStatusMessage('Configuration saved. Verify connection or sign in to Firebase.');
      await appendSyncLogSafe(
        'info',
        'config_saved',
        `Saved Firebase config for project "${normalized.projectId}".`
      );
      await recordLog('business_activity', 'info', 'Cloud Sync', `Updated Firebase project configuration (${normalized.projectId}).`);
      await refreshData();
    },
    [requirePerm, appendSyncLogSafe, recordLog, refreshData]
  );

  const clearFirebaseConfig = useCallback(async () => {
    requirePerm('manage_backups');
    await disconnectFirebaseClient();
    removeStoredFirebaseConfig();
    setFirebaseConfig(null);
    setCloudUser(null);
    setFirebaseStatus('unconfigured');
    setFirebaseStatusMessage('Disconnected from Firebase. Operating in Local-Only Mode (IndexedDB).');
    await appendSyncLogSafe('info', 'config_cleared', 'Switched back to Local-Only Mode.');
    await recordLog('business_activity', 'warning', 'Cloud Sync', 'Removed Firebase configuration and returned to Local-Only Mode.');
    await refreshData();
  }, [requirePerm, appendSyncLogSafe, recordLog, refreshData]);

  const signInCloudAccount = useCallback(
    async (email: string, password: string) => {
      if (!firebaseConfig) {
        throw new Error('Configure Firebase before signing in to a cloud account.');
      }
      const user = await signInCloudUser(firebaseConfig, email, password);
      setCloudUser(user);
      setFirebaseStatus('connected');
      setFirebaseStatusMessage(`Signed in as ${user.email}`);
      await appendSyncLogSafe('info', 'cloud_login', `Signed into Firebase Auth as ${user.email}.`);
      await recordLog('login_success', 'info', 'Cloud Sync', `Linked cloud account ${user.email}.`);
      await refreshData();
      return user;
    },
    [firebaseConfig, appendSyncLogSafe, recordLog, refreshData]
  );

  const registerCloudAdminAccount = useCallback(
    async (email: string, password: string, fullName: string) => {
      if (!firebaseConfig) {
        throw new Error('Configure Firebase before registering a cloud account.');
      }
      const user = await registerCloudAdminUser(firebaseConfig, { email, password, fullName });
      setCloudUser(user);
      setFirebaseStatus('connected');
      setFirebaseStatusMessage(`Account created for ${user.email}. Verification email sent.`);
      await appendSyncLogSafe('info', 'cloud_register', `Registered cloud admin ${user.email}.`);
      await refreshData();
      return user;
    },
    [firebaseConfig, appendSyncLogSafe, refreshData]
  );

  const sendCloudVerification = useCallback(async () => {
    if (!firebaseConfig) throw new Error('Firebase is not configured.');
    await sendCloudEmailVerificationForCurrent(firebaseConfig);
    await appendSyncLogSafe('info', 'email_verification', 'Sent Firebase email verification link.');
    await refreshData();
  }, [firebaseConfig, appendSyncLogSafe, refreshData]);

  const resetCloudPassword = useCallback(
    async (email: string) => {
      if (!firebaseConfig) throw new Error('Firebase is not configured.');
      await sendCloudPasswordResetMail(firebaseConfig, email);
      await appendSyncLogSafe('info', 'password_reset', `Sent password reset email to ${email}.`);
      await refreshData();
    },
    [firebaseConfig, appendSyncLogSafe, refreshData]
  );

  const signOutCloudAccount = useCallback(async () => {
    await signOutCloudUser(firebaseConfig);
    setCloudUser(null);
    setFirebaseStatus(firebaseConfig ? 'unreachable' : 'unconfigured');
    setFirebaseStatusMessage(
      firebaseConfig
        ? 'Cloud account signed out. Local changes stay safely queued.'
        : 'Running in Local-Only Mode.'
    );
    await appendSyncLogSafe('info', 'cloud_logout', 'Signed out of Firebase Auth.');
    await refreshData();
  }, [firebaseConfig, appendSyncLogSafe, refreshData]);

  const processSyncBatch = useCallback(
    async (includeFailed: boolean): Promise<{ syncedCount: number; failedCount: number; skippedReason?: string }> => {
      if (isSyncing) {
        return { syncedCount: 0, failedCount: 0, skippedReason: 'A sync cycle is already in progress.' };
      }
      if (!firebaseConfig || !validateFirebaseConfig(firebaseConfig).valid) {
        return { syncedCount: 0, failedCount: 0, skippedReason: 'Firebase is not configured. Changes remain safely queued locally.' };
      }
      if (!isOnline) {
        await appendSyncLogSafe('warning', 'sync_skipped', 'Device is offline. Outbox preserved for retry when back online.');
        await refreshData();
        return { syncedCount: 0, failedCount: 0, skippedReason: 'Device is offline. Queue preserved safely.' };
      }
      if (!cloudUser) {
        return { syncedCount: 0, failedCount: 0, skippedReason: 'Sign in with a verified Firebase account to sync.' };
      }

      setIsSyncing(true);
      let syncedCount = 0;
      let failedCount = 0;
      try {
        const allOps = await db.listSyncOperations();
        const eligible = allOps.filter((op) => {
          if (op.syncStatus === 'pending') return true;
          if (includeFailed && op.syncStatus === 'failed') return true;
          return false;
        });

        for (const op of eligible) {
          const syncingOp: SyncOperationRecord = { ...op, syncStatus: 'syncing' };
          await db.upsertSyncOperation(syncingOp);
          try {
            await pushSyncOperationToFirestore(firebaseConfig, syncingOp);
            await db.upsertSyncOperation({
              ...syncingOp,
              syncStatus: 'synced',
              syncedAt: new Date().toISOString(),
              lastError: undefined,
              nextRetryAt: undefined,
            });
            syncedCount += 1;
          } catch (err) {
            const nextRetry = op.retryCount + 1;
            const backoffMs = computeNextBackoffMs(nextRetry);
            const message = getErrorMessage(err, 'Failed to sync operation to Firestore.');
            await db.upsertSyncOperation({
              ...syncingOp,
              syncStatus: 'failed',
              retryCount: nextRetry,
              lastError: message,
              nextRetryAt: new Date(Date.now() + backoffMs).toISOString(),
            });
            failedCount += 1;
          }
        }

        const ts = new Date().toISOString();
        setLastCloudSyncAt(ts);
        try {
          window.localStorage.setItem(LAST_CLOUD_SYNC_STORAGE_KEY, ts);
        } catch {
          // Ignore storage error
        }

        // Update current device lastSyncAt if registered
        const currentDevices = await db.listDevices();
        const mine = currentDevices.find((d) => d.deviceId === localDeviceId);
        if (mine) {
          const updatedDevice: RegisteredDevice = {
            ...mine,
            lastActiveAt: ts,
            lastSyncAt: ts,
          };
          await db.upsertDevice(updatedDevice);
          try {
            await syncDeviceRecordToCloud(firebaseConfig, updatedDevice);
          } catch {
            // Non-blocking device heartbeat
          }
        }

        await appendSyncLogSafe(
          failedCount > 0 ? 'warning' : 'info',
          includeFailed ? 'sync_retry' : 'manual_sync',
          `Synced ${syncedCount} operation(s)${failedCount > 0 ? `, ${failedCount} failed (local records kept safe).` : '.'}`
        );
        await refreshData();
        return { syncedCount, failedCount };
      } finally {
        setIsSyncing(false);
      }
    },
    [isSyncing, firebaseConfig, isOnline, cloudUser, db, localDeviceId, appendSyncLogSafe, refreshData]
  );

  const triggerManualSync = useCallback(
    () => processSyncBatch(false),
    [processSyncBatch]
  );

  const retryFailedSyncOperations = useCallback(
    () => processSyncBatch(true),
    [processSyncBatch]
  );

  const resolveSyncConflict = useCallback(
    async (conflictId: string, action: SyncConflictResolutionAction, notes: string) => {
      requirePerm('manage_backups');
      const all = await db.listSyncConflicts();
      const target = all.find((c) => c.id === conflictId);
      if (!target) throw new Error('Conflict record not found.');
      if (target.isImmutableFinancial && (action === 'keep_local' || action === 'accept_remote')) {
        throw new Error(
          'Finalized financial records cannot use last-write-wins overwrite. Choose "Mark Reconciled / Reversal" or "Renumber Invoice".'
        );
      }
      const updated: SyncConflictRecord = {
        ...target,
        status: 'resolved',
        resolutionAction: action,
        resolvedByName: currentUser?.fullName || 'Admin',
        resolutionNotes: notes.trim() || `Resolved via ${action.replace(/_/g, ' ')}.`,
        resolvedAt: new Date().toISOString(),
      };
      await db.upsertSyncConflict(updated);
      await appendSyncLogSafe(
        'info',
        'conflict_resolved',
        `Resolved conflict on ${updated.referenceLabel} (${action.replace(/_/g, ' ')}).`,
        updated.resolutionNotes
      );
      await recordLog(
        'business_activity',
        'warning',
        'Cloud Sync',
        `Resolved sync conflict on ${updated.referenceLabel} via ${action.replace(/_/g, ' ')}.`,
        updated.resolutionNotes,
        undefined,
        updated.shopId
      );
      await refreshData();
      return updated;
    },
    [db, currentUser, requirePerm, appendSyncLogSafe, recordLog, refreshData]
  );

  const registerCurrentDevice = useCallback(
    async (params: {
      deviceName: string;
      assignedShopId: string;
      offlineAuthMaxDays: number;
      invoicePrefixCode: string;
    }) => {
      requirePerm('manage_backups');
      const shop = shops.find((s) => s.id === params.assignedShopId) ?? shops[0];
      const now = new Date().toISOString();
      const cleanCode =
        params.invoicePrefixCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) || 'D01';
      const device: RegisteredDevice = {
        deviceId: localDeviceId,
        businessId: resolveBusinessId(businessProfile),
        deviceName: params.deviceName.trim() || 'Primary Counter Terminal',
        assignedShopId: shop?.id || 'all',
        assignedShopName: shop?.name || 'All Shops',
        assignedUserId: currentUser?.id || 'system',
        assignedUserName: currentUser?.fullName || 'Admin',
        invoicePrefixCode: cleanCode,
        registeredAt: now,
        lastActiveAt: now,
        lastSyncAt: lastCloudSyncAt ?? undefined,
        offlineAuthMaxDays: Math.max(1, Math.min(30, Math.floor(params.offlineAuthMaxDays || 7))),
        status: 'active',
        isCurrentDevice: true,
      };
      await db.upsertDevice(device);
      if (firebaseConfig && cloudUser && isOnline) {
        try {
          await syncDeviceRecordToCloud(firebaseConfig, device);
        } catch {
          // Non-blocking remote registration
        }
      }
      await appendSyncLogSafe(
        'info',
        'device_registered',
        `Registered device "${device.deviceName}" (prefix code ${device.invoicePrefixCode}).`
      );
      await recordLog('business_activity', 'info', 'Cloud Sync', `Registered device "${device.deviceName}" (${device.invoicePrefixCode}).`);
      await refreshData();
      return device;
    },
    [db, shops, localDeviceId, businessProfile, currentUser, lastCloudSyncAt, firebaseConfig, cloudUser, isOnline, requirePerm, appendSyncLogSafe, recordLog, refreshData]
  );

  const revokeDevice = useCallback(
    async (deviceId: string) => {
      requirePerm('manage_backups');
      const all = await db.listDevices();
      const target = all.find((d) => d.deviceId === deviceId);
      if (!target) throw new Error('Device not found.');
      const updated: RegisteredDevice = {
        ...target,
        status: 'revoked',
        lastActiveAt: new Date().toISOString(),
      };
      await db.upsertDevice(updated);
      if (firebaseConfig && cloudUser && isOnline) {
        try {
          await syncDeviceRecordToCloud(firebaseConfig, updated);
        } catch {
          // Will apply when reconnected
        }
      }
      await appendSyncLogSafe(
        'warning',
        'device_revoked',
        `Revoked device "${updated.deviceName}". Offline terminals update on next reconnect.`
      );
      await recordLog('business_activity', 'critical', 'Cloud Sync', `Revoked device "${updated.deviceName}" (${updated.invoicePrefixCode}).`);
      await refreshData();
      return updated;
    },
    [db, firebaseConfig, cloudUser, isOnline, requirePerm, appendSyncLogSafe, recordLog, refreshData]
  );

  const createCloudBackup = useCallback(
    async (backupType: CloudBackupMetadata['backupType'], notes?: string) => {
      requirePerm('manage_backups');
      const payload = await db.exportBackup();
      const jsonText = JSON.stringify(payload);
      const checksum = computePortableChecksum(jsonText);
      const recordCount = countBackupRecords(payload);
      const businessId = resolveBusinessId(businessProfile);
      const id = `bkp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      const now = new Date().toISOString();
      const storagePath = `businesses/${businessId}/backups/${id}.json`;

      const metadata: CloudBackupMetadata = {
        id,
        businessId,
        storagePath,
        checksumSha256: checksum,
        schemaVersion: payload.schemaVersion,
        sizeBytes: jsonText.length,
        recordCount,
        backupType,
        status: 'local_snapshot',
        createdAt: now,
        createdByName: currentUser?.fullName || 'Admin',
        notes: notes?.trim() || undefined,
        snapshotJson: jsonText,
      };

      if (firebaseConfig && cloudUser && isOnline && firebaseConfig.storageBucket) {
        try {
          await uploadCloudBackupToStorage(firebaseConfig, metadata, jsonText);
          metadata.status = 'verified';
          await appendSyncLogSafe('info', 'cloud_backup', `Uploaded verified cloud backup (${recordCount} records).`, checksum);
        } catch (err) {
          const msg = getErrorMessage(err, 'Cloud upload unavailable; saved as verified local snapshot.');
          await appendSyncLogSafe('warning', 'cloud_backup_fallback', msg);
        }
      } else {
        await appendSyncLogSafe('info', 'local_backup_snapshot', `Saved local backup snapshot (${recordCount} records).`, checksum);
      }

      await db.saveBackupMetadata(metadata);
      setLastBackupAt(now);
      try {
        window.localStorage.setItem(LAST_BACKUP_STORAGE_KEY, now);
      } catch {
        // Ignore
      }
      await recordLog(
        'backup_exported',
        'info',
        'Cloud Sync',
        `Created ${backupType.replace(/_/g, ' ')} backup (${recordCount} records, ${metadata.status}).`,
        checksum
      );
      await refreshData();
      return metadata;
    },
    [db, businessProfile, currentUser, firebaseConfig, cloudUser, isOnline, requirePerm, appendSyncLogSafe, recordLog, refreshData]
  );

  const executeCloudRestore = useCallback(
    async (backupId: string) => {
      requirePerm('manage_backups');
      const all = await db.listBackupMetadata();
      const target = all.find((b) => b.id === backupId);
      if (!target) throw new Error('Backup record not found.');
      if (!target.snapshotJson) {
        throw new Error('This backup snapshot JSON is stored remotely only and is not cached locally yet.');
      }

      const integrity = validateBackupIntegrity(target.snapshotJson, target.checksumSha256);
      if (!integrity.valid || !integrity.payload) {
        throw new Error(integrity.error || 'Backup integrity verification failed.');
      }

      // Pause sync & create mandatory pre-restore safety backup
      const safetyBackup = await createCloudBackup(
        'pre_restore_safety',
        `Automatic safety backup before restoring ${target.id}`
      );
      await db.importBackup(integrity.payload);
      await appendSyncLogSafe(
        'warning',
        'backup_restored',
        `Restored ${integrity.recordCount} records from backup ${target.id}.`,
        `Safety backup: ${safetyBackup.id}`
      );
      await recordLog(
        'backup_imported',
        'warning',
        'Cloud Sync',
        `Restored database from backup ${target.id} (${integrity.recordCount} records).`
      );
      await refreshData();
      return { restoredRecords: integrity.recordCount, safetyBackupId: safetyBackup.id };
    },
    [db, requirePerm, createCloudBackup, appendSyncLogSafe, recordLog, refreshData]
  );

  const updateBackupSchedule = useCallback((next: BackupScheduleConfig) => {
    setBackupSchedule(next);
    try {
      window.localStorage.setItem(BACKUP_SCHEDULE_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore
    }
  }, []);

  // Client-side scheduled backup runner (active only while browser app is open)
  useEffect(() => {
    if (!backupSchedule.enabled || !currentUser || !hasUserPermission('manage_backups')) return;
    const intervalMs =
      backupSchedule.frequency === 'weekly' ? 7 * 24 * 60 * 60 * 1000 : 24 * 60 * 60 * 1000;
    const lastRun = backupSchedule.lastScheduledRunAt
      ? new Date(backupSchedule.lastScheduledRunAt).getTime()
      : 0;
    if (Date.now() - lastRun >= intervalMs) {
      const updatedSchedule: BackupScheduleConfig = {
        ...backupSchedule,
        lastScheduledRunAt: new Date().toISOString(),
      };
      updateBackupSchedule(updatedSchedule);
      void createCloudBackup('scheduled', `Automated ${backupSchedule.frequency} browser-session backup`).catch(() => {});
    }
  }, [backupSchedule, currentUser, hasUserPermission, updateBackupSchedule, createCloudBackup]);

  const needsSetupWizard = Boolean(currentUser) && !businessProfile?.setupCompleted;

  const value: AppContextValue = {
    isBooting,
    bootError,
    retryBoot: boot,
    db,
    dbStats,
    refreshData,
    hasAnyUser,
    currentUser,
    registerAdmin,
    loginAdmin,
    logoutAdmin,
    updateAdminProfile,
    changeAdminPassword,
    businessProfile,
    needsSetupWizard,
    wizardModalForced,
    openSetupWizard: () => setWizardModalForced(true),
    closeSetupWizard: () => setWizardModalForced(false),
    completeBusinessSetup,
    updateBusinessProfile,
    shops,
    products,
    customers,
    suppliers,
    invoices,
    salesReturns,
    customerLedger,
    purchases,
    purchaseReturns,
    supplierLedger,
    stockMovements,
    stockBatches,
    stockTransfers,
    paymentVouchers,
    accountingEntries,
    createShop,
    updateShop,
    deleteShop,
    createProduct,
    updateProduct,
    deleteProduct,
    importProductsCsvRows,
    createCustomer,
    updateCustomer,
    deleteCustomer,
    createSupplier,
    updateSupplier,
    deleteSupplier,
    getNextInvoiceNumberPreview,
    saveDraftInvoice,
    finalizeInvoice,
    recordInvoicePayment,
    cancelInvoice,
    deleteDraftInvoice,
    createSalesReturn,
    listInvoiceAudit,
    getNextPurchaseRefPreview,
    saveDraftPurchase,
    finalizePurchase,
    deleteDraftPurchase,
    recordPurchasePayment,
    createPurchaseReturn,
    adjustStock,
    transferStock,
    recordCustomerVoucher,
    recordSupplierVoucher,
    createAccountingEntry,
    deleteAccountingEntry,
    accountingOpeningConfig,
    updateAccountingOpeningConfig,
    exportBackupJson,
    importBackupJson,
    resetAllData,
    activeModule,
    setActiveModule,
    activeShopFilter,
    setActiveShopFilter,
    themeMode,
    resolvedTheme,
    setThemeMode,
    toggleTheme,
    invoiceSettings,
    updateInvoiceSettings,
    staffUsers,
    customRoles,
    securityLogs,
    approvalRequests,
    lastBackupAt,
    hasUserPermission,
    canUserAccessShop,
    createStaffUser,
    updateStaffUser,
    toggleStaffActive,
    resetStaffPassword,
    unlockStaffAccount,
    saveCustomRole,
    deleteCustomRole,
    createApprovalRequest,
    resolveApprovalRequest,
    isOnline,
    operatingMode,
    localDeviceId,
    firebaseConfig,
    firebaseStatus,
    firebaseStatusMessage,
    cloudUser,
    cloudAuthLoading,
    syncOperations,
    syncConflicts,
    syncLogs,
    devices,
    backupMetadataList,
    backupSchedule,
    isSyncing,
    lastCloudSyncAt,
    pendingSyncOpsCount,
    failedSyncOpsCount,
    openConflictsCount,
    saveFirebaseConfig,
    clearFirebaseConfig,
    verifyFirebaseConnection,
    signInCloudAccount,
    registerCloudAdminAccount,
    sendCloudVerification,
    resetCloudPassword,
    signOutCloudAccount,
    triggerManualSync,
    retryFailedSyncOperations,
    resolveSyncConflict,
    registerCurrentDevice,
    revokeDevice,
    createCloudBackup,
    executeCloudRestore,
    updateBackupSchedule,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
