import assert from 'node:assert/strict';
import {
  ALL_PERMISSIONS,
  BUILTIN_ROLES,
  BUILTIN_ROLE_IDS,
  assertPermission,
  canAccessShop,
  computeSecurityAlerts,
  getRoleLabel,
  hasPermission,
  isAccountLocked,
  normalizeRoleId,
  resolveUserPermissions,
} from '../src/lib/permissions.ts';
import type { ApprovalRequest, RoleDefinition, SafeAdminUser, SecurityLogEntry, Shop } from '../src/types/erp.ts';

let passed = 0;

function test(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`PASS ${passed}: ${name}`);
}

const makeUser = (overrides: Partial<SafeAdminUser> = {}): SafeAdminUser => ({
  id: 'u1',
  fullName: 'Test User',
  email: 'test@tradenova.in',
  phone: '9876543210',
  role: 'billing_operator',
  createdAt: '2026-04-01T00:00:00.000Z',
  isActive: true,
  assignedShopIds: [],
  ...overrides,
});

const sampleShop = (id: string, name: string, isActive = true): Shop => ({
  id,
  name,
  code: id.toUpperCase(),
  managerName: 'Mgr',
  phone: '9876543210',
  email: 's@tradenova.in',
  gstin: '',
  address: 'Main Rd',
  city: 'Mumbai',
  state: 'Maharashtra',
  pincode: '400001',
  isPrimary: id === 's1',
  isActive,
  openingDate: '2026-04-01',
  notes: '',
  createdAt: '2026-04-01T00:00:00.000Z',
  updatedAt: '2026-04-01T00:00:00.000Z',
  version: 1,
  syncStatus: 'local_only',
  isDeleted: false,
});

test('All 10 built-in roles exist with unique IDs', () => {
  assert.equal(BUILTIN_ROLES.length, 10);
  const ids = new Set(BUILTIN_ROLES.map((r) => r.id));
  assert.equal(ids.size, 10);
  for (const expectedId of BUILTIN_ROLE_IDS) {
    assert.ok(ids.has(expectedId), `Missing role ${expectedId}`);
  }
});

test('Legacy role mapping preserves Phase 1-6 compatibility', () => {
  assert.equal(normalizeRoleId('admin'), 'super_admin');
  assert.equal(normalizeRoleId('manager'), 'shop_manager');
  assert.equal(normalizeRoleId('cashier'), 'billing_operator');
  assert.equal(hasPermission(makeUser({ role: 'admin' }), 'manage_roles'), true);
  assert.equal(hasPermission(makeUser({ role: 'manager' }), 'approve_purchase'), true);
  assert.equal(hasPermission(makeUser({ role: 'cashier' }), 'create_invoice'), true);
  assert.equal(hasPermission(makeUser({ role: 'cashier' }), 'manage_staff'), false);
});

test('All 32 core permission matrix keys are registered', () => {
  const required = [
    // Dashboard
    'view_dashboard', 'view_financial_summary', 'view_consolidated_reports',
    // Billing
    'create_invoice', 'edit_draft_invoice', 'finalize_invoice', 'cancel_invoice',
    'apply_discount', 'change_product_price', 'approve_credit_sales',
    'print_invoice', 'download_pdf', 'share_invoice',
    // Inventory
    'view_products', 'add_product', 'edit_product', 'archive_product',
    'view_purchase_price', 'adjust_stock', 'transfer_stock', 'manage_warehouse',
    // Purchases
    'create_purchase', 'approve_purchase', 'purchase_return', 'supplier_payment',
    // Accounts
    'view_customer_khata', 'receive_payment', 'view_supplier_khata',
    'manage_expenses', 'create_journal_entry', 'view_profit_loss', 'view_trial_balance',
  ];
  for (const key of required) {
    assert.ok((ALL_PERMISSIONS as string[]).includes(key), `Missing permission key: ${key}`);
  }
});

test('Least-privilege boundaries across operational roles', () => {
  const viewer = makeUser({ role: 'viewer' });
  assert.equal(hasPermission(viewer, 'view_dashboard'), true);
  assert.equal(hasPermission(viewer, 'create_invoice'), false);
  assert.equal(hasPermission(viewer, 'view_purchase_price'), false);
  assert.equal(hasPermission(viewer, 'view_profit_loss'), false);

  const accountant = makeUser({ role: 'accountant' });
  assert.equal(hasPermission(accountant, 'view_profit_loss'), true);
  assert.equal(hasPermission(accountant, 'view_trial_balance'), true);
  assert.equal(hasPermission(accountant, 'manage_expenses'), true);
  assert.equal(hasPermission(accountant, 'create_invoice'), false);
  assert.equal(hasPermission(accountant, 'manage_roles'), false);

  const invMgr = makeUser({ role: 'inventory_manager' });
  assert.equal(hasPermission(invMgr, 'adjust_stock'), true);
  assert.equal(hasPermission(invMgr, 'transfer_stock'), true);
  assert.equal(hasPermission(invMgr, 'view_purchase_price'), true);
  assert.equal(hasPermission(invMgr, 'cancel_invoice'), false);

  const purMgr = makeUser({ role: 'purchase_manager' });
  assert.equal(hasPermission(purMgr, 'create_purchase'), true);
  assert.equal(hasPermission(purMgr, 'purchase_return'), true);
  assert.equal(hasPermission(purMgr, 'manage_staff'), false);
});

test('Custom roles resolve cleanly with custom permission overrides', () => {
  const customRoles: RoleDefinition[] = [
    {
      id: 'custom_senior_cashier',
      name: 'Senior Cashier',
      description: 'Billing plus discounts',
      isSystem: false,
      permissions: ['view_dashboard', 'create_invoice', 'finalize_invoice', 'apply_discount'],
    },
  ];
  const user = makeUser({
    role: 'custom_senior_cashier',
    customPermissions: {
      view_profit_loss: true,
      apply_discount: false,
    },
  });
  assert.equal(getRoleLabel(user.role, customRoles), 'Senior Cashier');
  assert.equal(hasPermission(user, 'finalize_invoice', customRoles), true);
  assert.equal(hasPermission(user, 'view_profit_loss', customRoles), true);
  assert.equal(hasPermission(user, 'apply_discount', customRoles), false);
  assert.equal(hasPermission(user, 'manage_staff', customRoles), false);
});

test('Disabled user resolves to zero permissions and fails assertPermission', () => {
  const disabledAdmin = makeUser({ role: 'super_admin', isActive: false });
  assert.equal(resolveUserPermissions(disabledAdmin).size, 0);
  assert.throws(() => assertPermission(disabledAdmin, 'view_dashboard'), /disabled/i);
});

test('assertPermission throws descriptive error when unauthorized and passes when allowed', () => {
  const salesExec = makeUser({ role: 'sales_executive' });
  assert.doesNotThrow(() => assertPermission(salesExec, 'create_invoice'));
  assert.throws(() => assertPermission(salesExec, 'cancel_invoice'), /Permission denied/i);
  assert.throws(() => assertPermission(null, 'view_dashboard'), /sign in/i);
});

test('Shop scoping restricts assigned staff while leaving owners unrestricted', () => {
  const admin = makeUser({ role: 'super_admin', assignedShopIds: ['s1'] });
  const owner = makeUser({ role: 'business_owner', assignedShopIds: ['s1'] });
  const scopedStaff = makeUser({ role: 'shop_manager', assignedShopIds: ['s1'] });
  const allShopStaff = makeUser({ role: 'billing_operator', assignedShopIds: [] });

  assert.equal(canAccessShop(admin, 's2'), true);
  assert.equal(canAccessShop(owner, 's2'), true);
  assert.equal(canAccessShop(scopedStaff, 's1'), true);
  assert.equal(canAccessShop(scopedStaff, 's2'), false);
  assert.equal(canAccessShop(allShopStaff, 's2'), true);
});

test('Account lockout helper checks expiration accurately', () => {
  const now = new Date('2026-06-15T12:00:00.000Z').getTime();
  assert.equal(isAccountLocked({ lockedUntil: '2026-06-15T12:10:00.000Z' }, now), true);
  assert.equal(isAccountLocked({ lockedUntil: '2026-06-15T11:55:00.000Z' }, now), false);
  assert.equal(isAccountLocked({ lockedUntil: undefined }, now), false);
});

test('computeSecurityAlerts surfaces real lockouts, failed spikes, approvals, backups, and inactive shops', () => {
  const now = new Date('2026-06-15T12:00:00.000Z').getTime();
  const users = [
    makeUser({ id: 'u1', role: 'super_admin', isActive: true }),
    makeUser({ id: 'u2', email: 'locked@test.in', role: 'billing_operator', lockedUntil: '2026-06-15T12:15:00.000Z' }),
    makeUser({ id: 'u3', email: 'off@test.in', role: 'viewer', isActive: false }),
  ];
  const logs: SecurityLogEntry[] = [1, 2, 3, 4].map((i) => ({
    id: `l${i}`,
    eventType: 'login_failed',
    severity: 'warning',
    actorName: 'Unknown',
    module: 'Auth',
    summary: 'Failed login',
    timestamp: '2026-06-15T10:00:00.000Z',
  }));
  const approvals: ApprovalRequest[] = [
    {
      id: 'a1',
      requestNumber: 'TN-APR/2026-27/0001',
      requestType: 'credit_sale',
      status: 'pending',
      title: 'Override',
      description: 'Test',
      requestedByName: 'Staff',
      createdAt: '2026-06-15T09:00:00.000Z',
    },
  ];
  const shops = [sampleShop('s1', 'Main', true), sampleShop('s2', 'Godown', false)];

  const alerts = computeSecurityAlerts({
    users,
    shops,
    securityLogs: logs,
    approvalRequests: approvals,
    lastBackupAt: null,
    nowMs: now,
  });

  const ids = new Set(alerts.map((a) => a.id));
  assert.ok(ids.has('locked-accounts'));
  assert.ok(ids.has('failed-login-spike'));
  assert.ok(ids.has('single-admin'));
  assert.ok(ids.has('disabled-accounts'));
  assert.ok(ids.has('pending-approvals'));
  assert.ok(ids.has('no-backup'));
  assert.ok(ids.has('inactive-shops'));
});

console.log(`\nALL ${passed}/${passed} PHASE 7 TESTS PASSED`);
