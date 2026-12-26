import assert from 'node:assert/strict';
import {
  buildDeviceInvoicePrefix,
  computeNextBackoffMs,
  computeOperatingMode,
  computePortableChecksum,
  countBackupRecords,
  detectSyncConflict,
  evaluateCloudAccessPolicy,
  isDeviceOfflineExpired,
  isDuplicateOperation,
  sanitizeRecordForCloud,
  validateBackupIntegrity,
  validateFirebaseConfig,
} from '../src/lib/syncEngine';
import type { DatabaseBackupPayload } from '../src/types/erp';

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`  PASS: ${name}`);
}

console.log('Running Phase 8 Cloud Sync, Security Policy & Backup Tests...');

// 1. Firebase configuration validation
test('1. validateFirebaseConfig accepts valid public web config and warns on missing bucket', () => {
  const valid = validateFirebaseConfig({
    apiKey: 'AIzaSyTestPublicKey1234567890ABCDEF',
    authDomain: 'tradenova-prod.firebaseapp.com',
    projectId: 'tradenova-prod',
    appId: '1:123456789:web:abcdef123456',
    storageBucket: '',
  });
  assert.equal(valid.valid, true);
  assert.equal(valid.errors.length, 0);
  assert.equal(valid.warnings.length, 1);

  const missing = validateFirebaseConfig(null);
  assert.equal(missing.valid, false);
});

test('2. validateFirebaseConfig rejects placeholders and forbidden service-account keys', () => {
  const placeholder = validateFirebaseConfig({
    apiKey: 'demo-your-api-key-here',
    authDomain: 'bad',
    projectId: 'BAD_ID',
    appId: 'invalid',
  });
  assert.equal(placeholder.valid, false);
  assert.ok(placeholder.errors.length >= 3);

  const secretLeak = validateFirebaseConfig({
    apiKey: 'AIzaSyTestPublicKey1234567890ABCDEF',
    authDomain: 'tradenova-prod.firebaseapp.com',
    projectId: 'tradenova-prod',
    appId: '1:123456789:web:abcdef123456',
    storageBucket: '-----BEGIN PRIVATE KEY----- service_account firebase-adminsdk',
  });
  assert.equal(secretLeak.valid, false);
  assert.ok(secretLeak.errors.some((e) => e.toLowerCase().includes('service-account')));
});

// 2. Operating mode transitions
test('3. computeOperatingMode handles local_only, cloud_connected, and offline_pending', () => {
  assert.equal(
    computeOperatingMode({ firebaseConfigured: false, cloudAuthenticated: false, isOnline: true, pendingOpsCount: 0 }),
    'local_only'
  );
  assert.equal(
    computeOperatingMode({ firebaseConfigured: true, cloudAuthenticated: false, isOnline: true, pendingOpsCount: 0 }),
    'local_only'
  );
  assert.equal(
    computeOperatingMode({ firebaseConfigured: true, cloudAuthenticated: true, isOnline: true, pendingOpsCount: 0 }),
    'cloud_connected'
  );
  assert.equal(
    computeOperatingMode({ firebaseConfigured: true, cloudAuthenticated: true, isOnline: false, pendingOpsCount: 0 }),
    'offline_pending'
  );
  assert.equal(
    computeOperatingMode({ firebaseConfigured: true, cloudAuthenticated: true, isOnline: true, pendingOpsCount: 3 }),
    'offline_pending'
  );
});

// 3. Password hash sanitization
test('4. sanitizeRecordForCloud strips passwordHash, passwordSalt, and plaintext passwords', () => {
  const cleaned = sanitizeRecordForCloud('users', {
    id: 'u1',
    email: 'owner@tradenova.in',
    role: 'super_admin',
    passwordHash: 'deadbeefhash',
    passwordSalt: 'saltsalt',
    password: 'SecretPassword123',
    confirmPassword: 'SecretPassword123',
  });
  assert.equal(cleaned.email, 'owner@tradenova.in');
  assert.equal('passwordHash' in cleaned, false);
  assert.equal('passwordSalt' in cleaned, false);
  assert.equal('password' in cleaned, false);
  assert.equal('confirmPassword' in cleaned, false);
});

// 4. Access policy checks mirroring firestore.rules
test('5. evaluateCloudAccessPolicy enforces auth, tenant isolation, active member & password hash prohibition', () => {
  const base = {
    actorAuthenticated: true,
    actorBusinessId: 'biz_a',
    actorIsActive: true,
    actorRole: 'shop_manager',
    actorAllShopsAccess: false,
    actorAssignedShopIds: ['shop_1'],
    targetBusinessId: 'biz_a',
    targetShopId: 'shop_1',
    collection: 'products',
    operation: 'update' as const,
  };
  assert.equal(evaluateCloudAccessPolicy(base).allowed, true);
  assert.equal(evaluateCloudAccessPolicy({ ...base, actorAuthenticated: false }).allowed, false);
  assert.equal(evaluateCloudAccessPolicy({ ...base, targetBusinessId: 'biz_b' }).allowed, false);
  assert.equal(evaluateCloudAccessPolicy({ ...base, actorIsActive: false }).allowed, false);
  assert.equal(evaluateCloudAccessPolicy({ ...base, targetShopId: 'shop_2' }).allowed, false);
  assert.equal(evaluateCloudAccessPolicy({ ...base, incomingPayloadHasPasswordHash: true }).allowed, false);
});

test('6. evaluateCloudAccessPolicy enforces immutability, no client deletes, viewer read-only, roles & backups RBAC', () => {
  const managerBase = {
    actorAuthenticated: true,
    actorBusinessId: 'biz_a',
    actorIsActive: true,
    actorRole: 'shop_manager',
    actorAllShopsAccess: true,
    actorAssignedShopIds: [],
    targetBusinessId: 'biz_a',
  };
  assert.equal(
    evaluateCloudAccessPolicy({ ...managerBase, collection: 'invoices', operation: 'delete' }).allowed,
    false
  );
  assert.equal(
    evaluateCloudAccessPolicy({
      ...managerBase,
      collection: 'invoices',
      operation: 'update',
      existingStatus: 'finalized',
    }).allowed,
    false
  );
  assert.equal(
    evaluateCloudAccessPolicy({
      ...managerBase,
      collection: 'invoices',
      operation: 'update',
      existingStatus: 'draft',
    }).allowed,
    true
  );
  assert.equal(
    evaluateCloudAccessPolicy({
      ...managerBase,
      actorRole: 'super_admin',
      collection: 'invoices',
      operation: 'update',
      existingStatus: 'finalized',
    }).allowed,
    true
  );
  assert.equal(
    evaluateCloudAccessPolicy({ ...managerBase, collection: 'roles', operation: 'update' }).allowed,
    false
  );
  assert.equal(
    evaluateCloudAccessPolicy({ ...managerBase, actorRole: 'business_owner', collection: 'roles', operation: 'update' }).allowed,
    true
  );
  assert.equal(
    evaluateCloudAccessPolicy({ ...managerBase, collection: 'backups', operation: 'read' }).allowed,
    false
  );
  assert.equal(
    evaluateCloudAccessPolicy({ ...managerBase, actorRole: 'business_admin', collection: 'backups', operation: 'read' }).allowed,
    true
  );
  assert.equal(
    evaluateCloudAccessPolicy({ ...managerBase, actorRole: 'viewer', collection: 'products', operation: 'create' }).allowed,
    false
  );
  assert.equal(
    evaluateCloudAccessPolicy({ ...managerBase, actorRole: 'viewer', collection: 'products', operation: 'read' }).allowed,
    true
  );
});

// 5. Offline queue idempotency & backoff + prefixing
test('7. isDuplicateOperation prevents duplicate queued ops and allows retrying failed ops', () => {
  const ops = [
    { idempotencyKey: 'invoices:inv1:v1:create', syncStatus: 'pending' as const },
    { idempotencyKey: 'products:p1:v2:update', syncStatus: 'failed' as const },
  ];
  assert.equal(isDuplicateOperation(ops, 'invoices:inv1:v1:create'), true);
  assert.equal(isDuplicateOperation(ops, 'products:p1:v2:update'), false);
  assert.equal(isDuplicateOperation(ops, 'products:p2:v1:create'), false);

  assert.equal(computeNextBackoffMs(0), 2000);
  assert.equal(computeNextBackoffMs(2), 8000);
  assert.equal(computeNextBackoffMs(20), 5 * 60 * 1000);
  assert.equal(buildDeviceInvoicePrefix('tn', 'd02!'), 'TN-D02');
});

// 6. Conflict detection
test('8. detectSyncConflict catches invoice collision, stock oversell, immutable overwrite, delete & permission edits', () => {
  const invCollision = detectSyncConflict({
    businessId: 'biz_a',
    shopId: 'shop_1',
    entityType: 'invoices',
    recordId: 'inv_1',
    referenceLabel: 'TN-D01/2026-27/0012',
    localVersion: 1,
    remoteVersion: 1,
    localUpdatedAt: '2026-12-01T10:00:00Z',
    remoteUpdatedAt: '2026-12-01T10:05:00Z',
    localStatus: 'finalized',
    remoteStatus: 'finalized',
    localInvoiceNumber: 'TN-D01/2026-27/0012',
    remoteInvoiceNumber: 'TN-D01/2026-27/0012',
    localSummary: 'Customer A ₹12000',
    remoteSummary: 'Customer B ₹9500',
  });
  assert.ok(invCollision);
  assert.equal(invCollision.category, 'invoice_number');
  assert.equal(invCollision.isImmutableFinancial, true);

  const stockOversell = detectSyncConflict({
    businessId: 'biz_a',
    shopId: 'shop_1',
    entityType: 'products',
    recordId: 'prod_1',
    referenceLabel: 'SKU-101',
    localVersion: 2,
    remoteVersion: 3,
    localUpdatedAt: '2026-12-01T10:00:00Z',
    remoteUpdatedAt: '2026-12-01T10:05:00Z',
    localStockQty: -4,
    remoteStockQty: 2,
    localSummary: '-4 pcs',
    remoteSummary: '2 pcs',
  });
  assert.ok(stockOversell);
  assert.equal(stockOversell.category, 'stock');

  const delEdit = detectSyncConflict({
    businessId: 'biz_a',
    shopId: 'shop_1',
    entityType: 'customers',
    recordId: 'cust_1',
    referenceLabel: 'Bharat Traders',
    localVersion: 2,
    remoteVersion: 3,
    localUpdatedAt: '2026-12-01T10:00:00Z',
    remoteUpdatedAt: '2026-12-01T10:05:00Z',
    localDeleted: false,
    remoteDeleted: true,
    localSummary: 'Updated phone',
    remoteSummary: 'Archived',
  });
  assert.ok(delEdit);
  assert.equal(delEdit.category, 'deleted_record');

  const permEdit = detectSyncConflict({
    businessId: 'biz_a',
    shopId: 'all',
    entityType: 'custom_roles',
    recordId: 'role_1',
    referenceLabel: 'Cashier',
    localVersion: 1,
    remoteVersion: 1,
    localUpdatedAt: '2026-12-01T10:00:00Z',
    remoteUpdatedAt: '2026-12-01T10:02:00Z',
    localSummary: 'Discount allowed',
    remoteSummary: 'Discount blocked',
  });
  assert.ok(permEdit);
  assert.equal(permEdit.category, 'permission');
});

// 7. Device offline expiry
test('9. isDeviceOfflineExpired flags revoked and stale devices accurately', () => {
  const now = Date.parse('2026-12-26T00:00:00Z');
  assert.equal(
    isDeviceOfflineExpired(
      { status: 'active', registeredAt: '2026-12-20T00:00:00Z', lastSyncAt: '2026-12-24T00:00:00Z', offlineAuthMaxDays: 7 },
      now
    ),
    false
  );
  assert.equal(
    isDeviceOfflineExpired(
      { status: 'active', registeredAt: '2026-12-01T00:00:00Z', lastSyncAt: '2026-12-10T00:00:00Z', offlineAuthMaxDays: 7 },
      now
    ),
    true
  );
  assert.equal(
    isDeviceOfflineExpired(
      { status: 'revoked', registeredAt: '2026-12-25T00:00:00Z', lastSyncAt: '2026-12-25T00:00:00Z', offlineAuthMaxDays: 30 },
      now
    ),
    true
  );
});

// 8. Backup integrity verification
test('10. Backup checksum, record count, and corruption detection work accurately', () => {
  const samplePayload: DatabaseBackupPayload = {
    format: 'tradenova-erp-backup',
    schemaVersion: 7,
    exportedAt: '2026-12-26T00:00:00Z',
    businessProfile: null,
    shops: [{ id: 's1' } as never],
    products: [{ id: 'p1' } as never, { id: 'p2' } as never],
    customers: [{ id: 'c1' } as never],
    suppliers: [],
  };
  assert.equal(countBackupRecords(samplePayload), 4);
  const json = JSON.stringify(samplePayload);
  const checksum = computePortableChecksum(json);

  const ok = validateBackupIntegrity(json, checksum);
  assert.equal(ok.valid, true);
  assert.equal(ok.recordCount, 4);

  const tampered = validateBackupIntegrity(json.replace('p1', 'p9'), checksum);
  assert.equal(tampered.valid, false);
  assert.ok(tampered.error?.includes('checksum mismatch'));

  const badFormat = validateBackupIntegrity('{"format":"other"}');
  assert.equal(badFormat.valid, false);
});

console.log(`\nPhase 8 test suite complete: ${passed}/10 passed.`);
