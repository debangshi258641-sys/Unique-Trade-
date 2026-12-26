import type {
  BackupScheduleConfig,
  ConflictEntityCategory,
  DatabaseBackupPayload,
  FirebaseClientConfig,
  FirebaseValidationResult,
  OperatingMode,
  RegisteredDevice,
  SyncConflictRecord,
  SyncOperationRecord,
} from '@/src/types/erp';

/**
 * Pure TypeScript Phase 8 sync, validation, conflict detection, and backup
 * integrity engine. Zero browser globals so Node tsx tests execute cleanly.
 */

const PROJECT_ID_RE = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
const APP_ID_RE = /^1:\d+:web:[a-f0-9]+$/i;
const FORBIDDEN_SECRET_PATTERNS = ['BEGIN PRIVATE KEY', 'service_account', 'firebase-adminsdk'];

export const IMMUTABLE_FINANCIAL_ENTITIES = new Set([
  'invoices',
  'purchases',
  'sales_returns',
  'purchase_returns',
  'customer_ledger',
  'supplier_ledger',
  'payment_vouchers',
  'accounting_entries',
  'stock_movements',
  'stock_transfers',
]);

export function validateFirebaseConfig(config: Partial<FirebaseClientConfig> | null | undefined): FirebaseValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!config) {
    return { valid: false, errors: ['Firebase configuration is missing.'], warnings: [] };
  }

  const joinedValues = Object.values(config)
    .filter((v): v is string => typeof v === 'string')
    .join(' ');
  for (const forbidden of FORBIDDEN_SECRET_PATTERNS) {
    if (joinedValues.includes(forbidden)) {
      errors.push('Privileged service-account credentials must never be placed in frontend Firebase configuration.');
    }
  }

  const apiKey = (config.apiKey ?? '').trim();
  const authDomain = (config.authDomain ?? '').trim();
  const projectId = (config.projectId ?? '').trim();
  const appId = (config.appId ?? '').trim();
  const storageBucket = (config.storageBucket ?? '').trim();

  if (!apiKey) {
    errors.push('API Key (VITE_FIREBASE_API_KEY) is required.');
  } else if (apiKey.length < 20 || apiKey.toLowerCase().includes('your-api-key') || apiKey.toLowerCase().includes('demo')) {
    errors.push('API Key appears incomplete or a placeholder.');
  }

  if (!authDomain) {
    errors.push('Auth Domain (VITE_FIREBASE_AUTH_DOMAIN) is required.');
  } else if (!authDomain.includes('.')) {
    errors.push('Auth Domain must be a valid domain (e.g. your-project.firebaseapp.com).');
  }

  if (!projectId) {
    errors.push('Project ID (VITE_FIREBASE_PROJECT_ID) is required.');
  } else if (!PROJECT_ID_RE.test(projectId)) {
    errors.push('Project ID must be 6–30 lowercase letters, digits, or hyphens starting with a letter.');
  }

  if (!appId) {
    errors.push('App ID (VITE_FIREBASE_APP_ID) is required.');
  } else if (!APP_ID_RE.test(appId)) {
    warnings.push('App ID format differs from standard Firebase Web App ID (1:<num>:web:<hex>).');
  }

  if (!storageBucket) {
    warnings.push('Storage Bucket is blank. Cloud disaster-recovery backups will stay local-only until configured.');
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
  };
}

export function computeOperatingMode(params: {
  firebaseConfigured: boolean;
  cloudAuthenticated: boolean;
  isOnline: boolean;
  pendingOpsCount: number;
}): OperatingMode {
  const { firebaseConfigured, cloudAuthenticated, isOnline, pendingOpsCount } = params;
  if (!firebaseConfigured) return 'local_only';
  if (!isOnline) return 'offline_pending';
  if (!cloudAuthenticated) return 'local_only';
  if (pendingOpsCount > 0) return 'offline_pending';
  return 'cloud_connected';
}

export function computeNextBackoffMs(retryCount: number): number {
  const baseMs = 2000;
  const maxMs = 5 * 60 * 1000; // 5 minutes
  const safeRetries = Math.max(0, Math.min(10, retryCount));
  return Math.min(maxMs, baseMs * Math.pow(2, safeRetries));
}

export function buildDeviceInvoicePrefix(basePrefix: string, deviceCode: string): string {
  const cleanBase = (basePrefix || 'TN').trim().toUpperCase().replace(/[^A-Z0-9]/g, '') || 'TN';
  const cleanDev = (deviceCode || 'D01').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) || 'D01';
  return `${cleanBase}-${cleanDev}`;
}

export function sanitizeRecordForCloud<T extends Record<string, unknown>>(
  _entityType: string,
  record: T
): Record<string, unknown> {
  const copy: Record<string, unknown> = { ...record };
  // Never upload local PBKDF2 password hashes or salts to Firestore
  delete copy.passwordHash;
  delete copy.passwordSalt;
  delete copy.password;
  delete copy.confirmPassword;
  return copy;
}

export function isDuplicateOperation(
  existingOps: Pick<SyncOperationRecord, 'idempotencyKey' | 'syncStatus'>[],
  candidateKey: string
): boolean {
  return existingOps.some(
    (op) => op.idempotencyKey === candidateKey && op.syncStatus !== 'failed'
  );
}

export interface ConflictDetectionInput {
  businessId: string;
  shopId: string;
  entityType: SyncOperationRecord['entityType'];
  recordId: string;
  referenceLabel: string;
  localVersion: number;
  remoteVersion: number;
  localUpdatedAt: string;
  remoteUpdatedAt: string;
  localDeleted?: boolean;
  remoteDeleted?: boolean;
  localStatus?: string;
  remoteStatus?: string;
  localInvoiceNumber?: string;
  remoteInvoiceNumber?: string;
  localStockQty?: number;
  remoteStockQty?: number;
  localSummary: string;
  remoteSummary: string;
}

function mapEntityToConflictCategory(input: ConflictDetectionInput): ConflictEntityCategory {
  if (input.localDeleted !== input.remoteDeleted) return 'deleted_record';
  if (
    input.entityType === 'invoices' &&
    input.localInvoiceNumber &&
    input.remoteInvoiceNumber &&
    input.localInvoiceNumber === input.remoteInvoiceNumber
  ) {
    return 'invoice_number';
  }
  if (input.entityType === 'products') {
    if (
      typeof input.localStockQty === 'number' &&
      typeof input.remoteStockQty === 'number' &&
      input.localStockQty !== input.remoteStockQty
    ) {
      return 'stock';
    }
    return 'product';
  }
  if (input.entityType === 'customers') return 'customer';
  if (input.entityType === 'suppliers') return 'supplier';
  if (input.entityType === 'payment_vouchers') return 'payment';
  if (input.entityType === 'custom_roles' || input.entityType === 'users') return 'permission';
  return 'accounting';
}

export function detectSyncConflict(input: ConflictDetectionInput): SyncConflictRecord | null {
  const isImmutableFinancial =
    IMMUTABLE_FINANCIAL_ENTITIES.has(input.entityType) &&
    (input.localStatus === 'finalized' || input.remoteStatus === 'finalized' || input.entityType !== 'invoices');

  const isInvoiceNumberCollision =
    input.entityType === 'invoices' &&
    Boolean(input.localInvoiceNumber) &&
    input.localInvoiceNumber === input.remoteInvoiceNumber &&
    input.remoteSummary !== input.localSummary;

  const isStockConflict =
    input.entityType === 'products' &&
    typeof input.localStockQty === 'number' &&
    typeof input.remoteStockQty === 'number' &&
    (input.localStockQty < 0 || (input.localVersion === input.remoteVersion && input.localStockQty !== input.remoteStockQty));

  const isDeleteConflict = input.localDeleted !== input.remoteDeleted;

  const hasConcurrentVersionConflict =
    input.localVersion === input.remoteVersion &&
    input.localUpdatedAt !== input.remoteUpdatedAt;

  const hasStaleOverwriteOnImmutable =
    isImmutableFinancial && input.remoteVersion > input.localVersion;

  if (
    !isInvoiceNumberCollision &&
    !isStockConflict &&
    !isDeleteConflict &&
    !hasConcurrentVersionConflict &&
    !hasStaleOverwriteOnImmutable
  ) {
    return null;
  }

  let reason = 'Simultaneous update detected from another device.';
  if (isInvoiceNumberCollision) {
    reason = `Invoice number collision detected for ${input.localInvoiceNumber}. Allocate a device-prefixed number or review manually.`;
  } else if (isStockConflict) {
    reason =
      typeof input.localStockQty === 'number' && input.localStockQty < 0
        ? 'Offline overselling detected — resulting stock dropped below zero. Reconcile with a stock audit adjustment.'
        : 'Simultaneous stock quantity updates detected across devices.';
  } else if (isDeleteConflict) {
    reason = 'Record was deleted or archived on one device while edited on another.';
  } else if (isImmutableFinancial) {
    reason = 'Finalized financial records cannot use last-write-wins. Resolve via authorized reversal or credit/debit note.';
  }

  return {
    id: `cnf_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    businessId: input.businessId,
    shopId: input.shopId,
    category: mapEntityToConflictCategory(input),
    entityType: input.entityType,
    recordId: input.recordId,
    referenceLabel: input.referenceLabel,
    isImmutableFinancial,
    reason,
    localVersion: input.localVersion,
    remoteVersion: input.remoteVersion,
    localSummary: input.localSummary,
    remoteSummary: input.remoteSummary,
    status: 'open',
    detectedAt: new Date().toISOString(),
  };
}

export function isDeviceOfflineExpired(
  device: Pick<RegisteredDevice, 'lastSyncAt' | 'registeredAt' | 'offlineAuthMaxDays' | 'status'>,
  nowMs: number = Date.now()
): boolean {
  if (device.status === 'revoked') return true;
  const maxDays = Math.max(1, device.offlineAuthMaxDays || 7);
  const anchor = new Date(device.lastSyncAt || device.registeredAt).getTime();
  if (!Number.isFinite(anchor)) return false;
  return nowMs - anchor > maxDays * 24 * 60 * 60 * 1000;
}

/**
 * Deterministic portable digest for verifying backup payload integrity across
 * browser and Node test environments. In browser runtime, firebaseService also
 * computes native Web Crypto SHA-256 when available.
 */
export function computePortableChecksum(content: string): string {
  let h1 = 0xdeadbeef ^ content.length;
  let h2 = 0x41c6ce57 ^ content.length;
  for (let i = 0; i < content.length; i++) {
    const ch = content.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `tn-${(h2 >>> 0).toString(16).padStart(8, '0')}${(h1 >>> 0).toString(16).padStart(8, '0')}`;
}

export function countBackupRecords(payload: DatabaseBackupPayload): number {
  return (
    (payload.businessProfile ? 1 : 0) +
    (payload.shops?.length ?? 0) +
    (payload.products?.length ?? 0) +
    (payload.customers?.length ?? 0) +
    (payload.suppliers?.length ?? 0) +
    (payload.invoices?.length ?? 0) +
    (payload.salesReturns?.length ?? 0) +
    (payload.customerLedger?.length ?? 0) +
    (payload.purchases?.length ?? 0) +
    (payload.purchaseReturns?.length ?? 0) +
    (payload.supplierLedger?.length ?? 0) +
    (payload.stockMovements?.length ?? 0) +
    (payload.stockBatches?.length ?? 0) +
    (payload.stockTransfers?.length ?? 0) +
    (payload.paymentVouchers?.length ?? 0) +
    (payload.accountingEntries?.length ?? 0) +
    (payload.customRoles?.length ?? 0) +
    (payload.securityLogs?.length ?? 0) +
    (payload.approvalRequests?.length ?? 0)
  );
}

export function validateBackupIntegrity(
  jsonText: string,
  expectedChecksum?: string
): { valid: boolean; error?: string; recordCount: number; payload?: DatabaseBackupPayload } {
  try {
    const parsed = JSON.parse(jsonText) as DatabaseBackupPayload;
    if (!parsed || parsed.format !== 'tradenova-erp-backup') {
      return { valid: false, error: 'Invalid backup format header.', recordCount: 0 };
    }
    if (typeof parsed.schemaVersion !== 'number' || parsed.schemaVersion < 1) {
      return { valid: false, error: 'Missing or invalid backup schema version.', recordCount: 0 };
    }
    if (expectedChecksum) {
      const actual = computePortableChecksum(jsonText);
      if (actual !== expectedChecksum) {
        return {
          valid: false,
          error: `Backup checksum mismatch (expected ${expectedChecksum}, got ${actual}). File may be corrupted.`,
          recordCount: 0,
        };
      }
    }
    return {
      valid: true,
      recordCount: countBackupRecords(parsed),
      payload: parsed,
    };
  } catch {
    return { valid: false, error: 'Backup JSON could not be parsed.', recordCount: 0 };
  }
}

export const DEFAULT_BACKUP_SCHEDULE: BackupScheduleConfig = {
  enabled: false,
  frequency: 'daily',
  retentionCount: 7,
};

/**
 * Pure mirror of firestore.rules authorization invariants for unit testing
 * cross-tenant isolation, shop assignment, RBAC, and immutable financial rules.
 */
export function evaluateCloudAccessPolicy(params: {
  actorAuthenticated: boolean;
  actorBusinessId: string | null;
  actorIsActive: boolean;
  actorRole: string;
  actorAllShopsAccess: boolean;
  actorAssignedShopIds: string[];
  targetBusinessId: string;
  targetShopId?: string;
  collection: string;
  operation: 'read' | 'create' | 'update' | 'delete';
  existingStatus?: string;
  incomingPayloadHasPasswordHash?: boolean;
}): { allowed: boolean; reason: string } {
  if (!params.actorAuthenticated) {
    return { allowed: false, reason: 'Unauthenticated request denied.' };
  }
  if (params.incomingPayloadHasPasswordHash) {
    return { allowed: false, reason: 'Local password hashes cannot be stored in Firestore.' };
  }
  if (!params.actorBusinessId || params.actorBusinessId !== params.targetBusinessId) {
    return { allowed: false, reason: 'Cross-tenant access denied.' };
  }
  if (!params.actorIsActive) {
    return { allowed: false, reason: 'Inactive business member denied.' };
  }

  const isAdmin = ['super_admin', 'business_owner', 'business_admin'].includes(params.actorRole);
  const isSuperAdmin = ['super_admin', 'business_owner'].includes(params.actorRole);

  // Shop isolation check
  if (
    params.targetShopId &&
    !isAdmin &&
    !params.actorAllShopsAccess &&
    !params.actorAssignedShopIds.includes(params.targetShopId)
  ) {
    return { allowed: false, reason: 'Unauthorized shop branch access denied.' };
  }

  // Never allow client deletion of financial/audit/member records
  if (
    params.operation === 'delete' &&
    (IMMUTABLE_FINANCIAL_ENTITIES.has(params.collection) ||
      ['members', 'shops', 'products', 'customers', 'suppliers', 'backups'].includes(params.collection))
  ) {
    return { allowed: false, reason: `Deleting ${params.collection} records is prohibited by policy.` };
  }

  // Protect finalized financial records from mutation
  if (params.operation === 'update' && IMMUTABLE_FINANCIAL_ENTITIES.has(params.collection)) {
    if (params.collection === 'invoices' && params.existingStatus === 'finalized' && isAdmin) {
      return { allowed: true, reason: 'Admin cancellation/payment metadata update permitted.' };
    }
    if (params.collection === 'invoices' && params.existingStatus === 'draft') {
      return { allowed: true, reason: 'Draft invoice update permitted.' };
    }
    return { allowed: false, reason: 'Finalized financial records are immutable.' };
  }

  // Role management restricted to Super Admin / Business Owner
  if (params.collection === 'roles' && params.operation !== 'read' && !isSuperAdmin) {
    return { allowed: false, reason: 'Only Super Admin or Business Owner can modify roles.' };
  }

  // Backup metadata restricted to Admins
  if (params.collection === 'backups' && !isAdmin) {
    return { allowed: false, reason: 'Only administrators can access cloud backup metadata.' };
  }

  // Viewer cannot mutate operational collections
  if (params.actorRole === 'viewer' && params.operation !== 'read') {
    return { allowed: false, reason: 'Viewer role is strictly read-only.' };
  }

  return { allowed: true, reason: 'Authorized.' };
}
