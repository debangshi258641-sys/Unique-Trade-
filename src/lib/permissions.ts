import type {
  AdminUser,
  BuiltinRoleId,
  PermissionKey,
  RoleDefinition,
  SafeAdminUser,
  SecurityLogEntry,
  ApprovalRequest,
  Shop,
} from '@/src/types/erp';

export interface PermissionMeta {
  key: PermissionKey;
  label: string;
  description: string;
}

export interface PermissionGroup {
  id: 'dashboard' | 'billing' | 'inventory' | 'purchases' | 'accounts' | 'administration';
  label: string;
  permissions: PermissionMeta[];
}

export const PERMISSION_GROUPS: PermissionGroup[] = [
  {
    id: 'dashboard',
    label: 'Dashboard',
    permissions: [
      { key: 'view_dashboard', label: 'View Dashboard', description: 'Access main operational KPIs and charts' },
      { key: 'view_financial_summary', label: 'View Financial Summary', description: 'See profit, cash/bank balances, and margins' },
      { key: 'view_consolidated_reports', label: 'View Consolidated Reports', description: 'View cross-shop analytics and reports' },
    ],
  },
  {
    id: 'billing',
    label: 'Billing',
    permissions: [
      { key: 'create_invoice', label: 'Create Invoice', description: 'Start new GST and Non-GST wholesale bills' },
      { key: 'edit_draft_invoice', label: 'Edit Draft Invoice', description: 'Modify saved draft invoices' },
      { key: 'finalize_invoice', label: 'Finalize Invoice', description: 'Post invoice, deduct stock, and update ledger' },
      { key: 'cancel_invoice', label: 'Cancel Invoice', description: 'Cancel finalized invoices with audit reason' },
      { key: 'apply_discount', label: 'Apply Discount', description: 'Apply line or invoice-level discounts' },
      { key: 'change_product_price', label: 'Change Product Price', description: 'Override default selling rate on bills' },
      { key: 'approve_credit_sales', label: 'Approve Credit Sales', description: 'Approve credit bills exceeding limits or policy' },
      { key: 'print_invoice', label: 'Print Invoice', description: 'Print A4/A5/thermal invoices and receipts' },
      { key: 'download_pdf', label: 'Download PDF', description: 'Export invoice PDF documents' },
      { key: 'share_invoice', label: 'Share Invoice', description: 'Share invoice messages via WhatsApp' },
    ],
  },
  {
    id: 'inventory',
    label: 'Inventory',
    permissions: [
      { key: 'view_products', label: 'View Products', description: 'Browse product catalog and stock levels' },
      { key: 'add_product', label: 'Add Product', description: 'Create new SKU records and import CSV' },
      { key: 'edit_product', label: 'Edit Product', description: 'Update catalog prices, HSN, and reorder levels' },
      { key: 'archive_product', label: 'Archive Product', description: 'Soft-delete or archive catalog items' },
      { key: 'view_purchase_price', label: 'View Purchase Price', description: 'See unit cost and inventory valuation' },
      { key: 'adjust_stock', label: 'Adjust Stock', description: 'Record stock in/out, opening, damaged, or audits' },
      { key: 'transfer_stock', label: 'Transfer Stock', description: 'Transfer inventory between shop branches' },
      { key: 'manage_warehouse', label: 'Manage Warehouse', description: 'Manage rack/warehouse bins and batches' },
    ],
  },
  {
    id: 'purchases',
    label: 'Purchases',
    permissions: [
      { key: 'create_purchase', label: 'Create Purchase', description: 'Create and save supplier purchase bills' },
      { key: 'approve_purchase', label: 'Approve Purchase', description: 'Finalize purchases and approve purchase requests' },
      { key: 'purchase_return', label: 'Purchase Return', description: 'Issue debit notes and return stock to suppliers' },
      { key: 'supplier_payment', label: 'Supplier Payment', description: 'Record payments against supplier bills' },
    ],
  },
  {
    id: 'accounts',
    label: 'Accounts',
    permissions: [
      { key: 'view_customer_khata', label: 'View Customer Khata', description: 'Inspect customer ledgers and aging reports' },
      { key: 'receive_payment', label: 'Receive Payment', description: 'Record customer receipts and invoice payments' },
      { key: 'view_supplier_khata', label: 'View Supplier Khata', description: 'Inspect supplier payables and statements' },
      { key: 'manage_expenses', label: 'Manage Expenses', description: 'Add or remove operating expense and income entries' },
      { key: 'create_journal_entry', label: 'Create Journal Entry', description: 'Post credit/debit notes and ledger adjustments' },
      { key: 'view_profit_loss', label: 'View Profit & Loss', description: 'Access Profit & Loss and margin statements' },
      { key: 'view_trial_balance', label: 'View Trial Balance', description: 'Access Trial Balance and Balance Sheet reports' },
    ],
  },
  {
    id: 'administration',
    label: 'Administration',
    permissions: [
      { key: 'manage_staff', label: 'Manage Staff', description: 'Create, edit, disable, and unlock staff accounts' },
      { key: 'manage_roles', label: 'Manage Roles', description: 'Create, edit, and delete custom roles and permissions' },
      { key: 'view_audit_logs', label: 'View Audit Logs', description: 'Inspect login history, failed attempts, and activity logs' },
      { key: 'manage_approvals', label: 'Manage Approvals', description: 'Approve or reject pending operational requests' },
      { key: 'manage_shops', label: 'Manage Shops', description: 'Create, edit, and activate/deactivate shop branches' },
      { key: 'manage_backups', label: 'Manage Backups', description: 'Export/import backups and business configuration' },
    ],
  },
];

export const ALL_PERMISSIONS: PermissionKey[] = PERMISSION_GROUPS.flatMap((g) =>
  g.permissions.map((p) => p.key)
);

export const BUILTIN_ROLE_IDS: BuiltinRoleId[] = [
  'super_admin',
  'business_owner',
  'business_admin',
  'shop_manager',
  'accountant',
  'billing_operator',
  'inventory_manager',
  'purchase_manager',
  'sales_executive',
  'viewer',
];

const PICK = (...keys: PermissionKey[]): PermissionKey[] => Array.from(new Set(keys));

const ALL_DASHBOARD: PermissionKey[] = ['view_dashboard', 'view_financial_summary', 'view_consolidated_reports'];
const ALL_BILLING: PermissionKey[] = [
  'create_invoice',
  'edit_draft_invoice',
  'finalize_invoice',
  'cancel_invoice',
  'apply_discount',
  'change_product_price',
  'approve_credit_sales',
  'print_invoice',
  'download_pdf',
  'share_invoice',
];
const ALL_INVENTORY: PermissionKey[] = [
  'view_products',
  'add_product',
  'edit_product',
  'archive_product',
  'view_purchase_price',
  'adjust_stock',
  'transfer_stock',
  'manage_warehouse',
];
const ALL_PURCHASES: PermissionKey[] = [
  'create_purchase',
  'approve_purchase',
  'purchase_return',
  'supplier_payment',
];
const ALL_ACCOUNTS: PermissionKey[] = [
  'view_customer_khata',
  'receive_payment',
  'view_supplier_khata',
  'manage_expenses',
  'create_journal_entry',
  'view_profit_loss',
  'view_trial_balance',
];

export const BUILTIN_ROLES: RoleDefinition[] = [
  {
    id: 'super_admin',
    name: 'Super Admin',
    description: 'Unrestricted access to all modules, security policies, roles, shops, and backups.',
    isSystem: true,
    permissions: [...ALL_PERMISSIONS],
  },
  {
    id: 'business_owner',
    name: 'Business Owner',
    description: 'Full operational, financial, approval, and multi-shop oversight.',
    isSystem: true,
    permissions: PICK(
      ...ALL_DASHBOARD,
      ...ALL_BILLING,
      ...ALL_INVENTORY,
      ...ALL_PURCHASES,
      ...ALL_ACCOUNTS,
      'manage_staff',
      'manage_roles',
      'view_audit_logs',
      'manage_approvals',
      'manage_shops',
      'manage_backups'
    ),
  },
  {
    id: 'business_admin',
    name: 'Business Admin',
    description: 'Manages daily operations, staff accounts, approvals, and branch configurations.',
    isSystem: true,
    permissions: PICK(
      ...ALL_DASHBOARD,
      ...ALL_BILLING,
      ...ALL_INVENTORY,
      ...ALL_PURCHASES,
      ...ALL_ACCOUNTS,
      'manage_staff',
      'view_audit_logs',
      'manage_approvals',
      'manage_shops',
      'manage_backups'
    ),
  },
  {
    id: 'shop_manager',
    name: 'Shop Manager',
    description: 'Runs assigned shop billing, inventory, purchases, receipts, and branch approvals.',
    isSystem: true,
    permissions: PICK(
      'view_dashboard',
      'view_financial_summary',
      'create_invoice',
      'edit_draft_invoice',
      'finalize_invoice',
      'cancel_invoice',
      'apply_discount',
      'change_product_price',
      'approve_credit_sales',
      'print_invoice',
      'download_pdf',
      'share_invoice',
      'view_products',
      'add_product',
      'edit_product',
      'view_purchase_price',
      'adjust_stock',
      'transfer_stock',
      'manage_warehouse',
      'create_purchase',
      'approve_purchase',
      'purchase_return',
      'supplier_payment',
      'view_customer_khata',
      'receive_payment',
      'view_supplier_khata',
      'manage_expenses',
      'view_profit_loss',
      'manage_approvals'
    ),
  },
  {
    id: 'accountant',
    name: 'Accountant',
    description: 'Full access to Khata ledgers, vouchers, expenses, P&L, Trial Balance, and financial reports.',
    isSystem: true,
    permissions: PICK(
      ...ALL_DASHBOARD,
      'print_invoice',
      'download_pdf',
      'share_invoice',
      'view_products',
      'view_purchase_price',
      'supplier_payment',
      ...ALL_ACCOUNTS,
      'view_audit_logs'
    ),
  },
  {
    id: 'billing_operator',
    name: 'Billing Operator',
    description: 'Creates, finalizes, prints, and shares invoices and receives customer payments.',
    isSystem: true,
    permissions: PICK(
      'view_dashboard',
      'create_invoice',
      'edit_draft_invoice',
      'finalize_invoice',
      'print_invoice',
      'download_pdf',
      'share_invoice',
      'view_products',
      'view_customer_khata',
      'receive_payment'
    ),
  },
  {
    id: 'inventory_manager',
    name: 'Inventory Manager',
    description: 'Controls catalog, stock adjustments, warehouse locations, batches, and inter-shop transfers.',
    isSystem: true,
    permissions: PICK(
      'view_dashboard',
      ...ALL_INVENTORY
    ),
  },
  {
    id: 'purchase_manager',
    name: 'Purchase Manager',
    description: 'Manages supplier bills, purchase returns, purchase pricing, and supplier khata.',
    isSystem: true,
    permissions: PICK(
      'view_dashboard',
      'view_products',
      'view_purchase_price',
      'adjust_stock',
      ...ALL_PURCHASES,
      'view_supplier_khata'
    ),
  },
  {
    id: 'sales_executive',
    name: 'Sales Executive',
    description: 'Prepares draft bills, shares quotes/invoices, views customer balances, and collects payments.',
    isSystem: true,
    permissions: PICK(
      'view_dashboard',
      'create_invoice',
      'edit_draft_invoice',
      'apply_discount',
      'print_invoice',
      'download_pdf',
      'share_invoice',
      'view_products',
      'view_customer_khata',
      'receive_payment'
    ),
  },
  {
    id: 'viewer',
    name: 'Viewer',
    description: 'Read-only access to dashboard, product catalog, and printable invoices.',
    isSystem: true,
    permissions: PICK(
      'view_dashboard',
      'view_products',
      'print_invoice',
      'download_pdf'
    ),
  },
];

export const LOCKOUT_THRESHOLD = 5;
export const LOCKOUT_DURATION_MS = 15 * 60 * 1000;

/**
 * Backward-compatible mapping from Phase 1-6 legacy roles ('admin', 'manager', 'cashier')
 * to Phase 7 built-in RBAC role IDs.
 */
export function normalizeRoleId(role: string | undefined | null): string {
  if (!role) return 'viewer';
  const clean = role.trim().toLowerCase();
  if (clean === 'admin') return 'super_admin';
  if (clean === 'manager') return 'shop_manager';
  if (clean === 'cashier') return 'billing_operator';
  return clean;
}

export function getAllRoles(customRoles: RoleDefinition[] = []): RoleDefinition[] {
  return [...BUILTIN_ROLES, ...customRoles];
}

export function getRoleDefinition(roleId: string | undefined | null, customRoles: RoleDefinition[] = []): RoleDefinition | undefined {
  const normalized = normalizeRoleId(roleId);
  return (
    BUILTIN_ROLES.find((r) => r.id === normalized) ??
    customRoles.find((r) => r.id === normalized || r.id === roleId)
  );
}

export function getRoleLabel(roleId: string | undefined | null, customRoles: RoleDefinition[] = []): string {
  return getRoleDefinition(roleId, customRoles)?.name ?? (roleId || 'Unknown');
}

export function isSuperAdminRole(roleId: string | undefined | null): boolean {
  return normalizeRoleId(roleId) === 'super_admin';
}

export function resolveUserPermissions(
  user: Pick<SafeAdminUser | AdminUser, 'role' | 'customPermissions' | 'isActive'> | null | undefined,
  customRoles: RoleDefinition[] = []
): Set<PermissionKey> {
  if (!user) return new Set();
  if (user.isActive === false) return new Set();

  const normalizedRole = normalizeRoleId(user.role);
  if (normalizedRole === 'super_admin') {
    return new Set(ALL_PERMISSIONS);
  }

  const roleDef = getRoleDefinition(normalizedRole, customRoles);
  const perms = new Set<PermissionKey>(roleDef?.permissions ?? []);

  if (user.customPermissions) {
    for (const [key, allowed] of Object.entries(user.customPermissions)) {
      if (!ALL_PERMISSIONS.includes(key as PermissionKey)) continue;
      if (allowed === true) perms.add(key as PermissionKey);
      if (allowed === false) perms.delete(key as PermissionKey);
    }
  }

  return perms;
}

export function hasPermission(
  user: Pick<SafeAdminUser | AdminUser, 'role' | 'customPermissions' | 'isActive'> | null | undefined,
  permission: PermissionKey,
  customRoles: RoleDefinition[] = []
): boolean {
  if (!user) return false;
  return resolveUserPermissions(user, customRoles).has(permission);
}

export function getPermissionLabel(permission: PermissionKey): string {
  for (const group of PERMISSION_GROUPS) {
    const found = group.permissions.find((p) => p.key === permission);
    if (found) return found.label;
  }
  return permission;
}

/**
 * Service-layer authorization guard. Throws a clear, user-friendly error when
 * an authenticated user lacks the required permission.
 */
export function assertPermission(
  user: Pick<SafeAdminUser | AdminUser, 'role' | 'customPermissions' | 'isActive' | 'fullName'> | null | undefined,
  permission: PermissionKey,
  customRoles: RoleDefinition[] = []
): void {
  if (!user) {
    throw new Error('Please sign in to perform this action.');
  }
  if (user.isActive === false) {
    throw new Error('This user account is disabled. Contact a Super Admin.');
  }
  if (!hasPermission(user, permission, customRoles)) {
    throw new Error(
      `Permission denied: Your role (${getRoleLabel(user.role, customRoles)}) does not have "${getPermissionLabel(permission)}" access.`
    );
  }
}

export function canAccessShop(
  user: Pick<SafeAdminUser | AdminUser, 'role' | 'assignedShopIds'> | null | undefined,
  shopId: string | undefined | null
): boolean {
  if (!user) return false;
  if (isSuperAdminRole(user.role)) return true;
  if (normalizeRoleId(user.role) === 'business_owner') return true;
  const assigned = user.assignedShopIds;
  if (!assigned || assigned.length === 0 || assigned.includes('all')) return true;
  if (!shopId || shopId === 'all') return true;
  return assigned.includes(shopId);
}

export function isAccountLocked(
  user: Pick<AdminUser | SafeAdminUser, 'lockedUntil'> | null | undefined,
  nowMs: number = Date.now()
): boolean {
  if (!user?.lockedUntil) return false;
  const untilMs = new Date(user.lockedUntil).getTime();
  return Number.isFinite(untilMs) && untilMs > nowMs;
}

export interface SecurityAlertItem {
  id: string;
  severity: 'critical' | 'warning' | 'info';
  title: string;
  description: string;
  category: 'auth' | 'access' | 'backup' | 'approvals';
}

export function computeSecurityAlerts(params: {
  users: (AdminUser | SafeAdminUser)[];
  shops: Shop[];
  securityLogs: SecurityLogEntry[];
  approvalRequests: ApprovalRequest[];
  lastBackupAt: string | null;
  nowMs?: number;
}): SecurityAlertItem[] {
  const { users, shops, securityLogs, approvalRequests, lastBackupAt, nowMs = Date.now() } = params;
  const alerts: SecurityAlertItem[] = [];

  const activeUsers = users.filter((u) => u.isActive !== false);
  const disabledUsers = users.filter((u) => u.isActive === false);
  const activeAdmins = activeUsers.filter((u) => isSuperAdminRole(u.role));
  const lockedUsers = users.filter((u) => isAccountLocked(u, nowMs));

  const dayAgo = nowMs - 24 * 60 * 60 * 1000;
  const recentFailedLogins = securityLogs.filter(
    (l) => l.eventType === 'login_failed' && new Date(l.timestamp).getTime() >= dayAgo
  );

  if (lockedUsers.length > 0) {
    alerts.push({
      id: 'locked-accounts',
      severity: 'critical',
      title: `${lockedUsers.length} account${lockedUsers.length > 1 ? 's' : ''} temporarily locked`,
      description: `Locked after ${LOCKOUT_THRESHOLD} consecutive failed login attempts: ${lockedUsers.map((u) => u.email).join(', ')}.`,
      category: 'auth',
    });
  }

  if (recentFailedLogins.length >= 3) {
    alerts.push({
      id: 'failed-login-spike',
      severity: recentFailedLogins.length >= 5 ? 'critical' : 'warning',
      title: `${recentFailedLogins.length} failed login attempts in the last 24 hours`,
      description: 'Review Login Activity logs to verify unrecognized access attempts.',
      category: 'auth',
    });
  }

  if (activeAdmins.length <= 1) {
    alerts.push({
      id: 'single-admin',
      severity: 'warning',
      title: 'Single active Super Admin account',
      description: 'Assign a trusted backup owner or Business Admin to prevent workspace lockout.',
      category: 'access',
    });
  }

  if (disabledUsers.length > 0) {
    alerts.push({
      id: 'disabled-accounts',
      severity: 'info',
      title: `${disabledUsers.length} disabled staff account${disabledUsers.length > 1 ? 's' : ''}`,
      description: 'Disabled accounts retain audit history and cannot sign in until re-enabled.',
      category: 'access',
    });
  }

  const pendingApprovals = approvalRequests.filter((r) => r.status === 'pending');
  if (pendingApprovals.length > 0) {
    alerts.push({
      id: 'pending-approvals',
      severity: 'warning',
      title: `${pendingApprovals.length} pending approval request${pendingApprovals.length > 1 ? 's' : ''}`,
      description: 'Credit sales, purchases, cancellations, or adjustments await administrator review.',
      category: 'approvals',
    });
  }

  if (!lastBackupAt) {
    alerts.push({
      id: 'no-backup',
      severity: 'warning',
      title: 'No JSON database backup exported yet',
      description: 'Export a local backup from Settings or Admin & Security to safeguard offline data.',
      category: 'backup',
    });
  } else {
    const backupAgeDays = Math.floor((nowMs - new Date(lastBackupAt).getTime()) / (24 * 60 * 60 * 1000));
    if (backupAgeDays >= 7) {
      alerts.push({
        id: 'stale-backup',
        severity: 'warning',
        title: `Last database backup is ${backupAgeDays} days old`,
        description: 'Weekly backups are recommended for browser-stored wholesale ERP data.',
        category: 'backup',
      });
    }
  }

  const inactiveShops = shops.filter((s) => !s.isActive);
  if (inactiveShops.length > 0) {
    alerts.push({
      id: 'inactive-shops',
      severity: 'info',
      title: `${inactiveShops.length} inactive shop branch${inactiveShops.length > 1 ? 'es' : ''}`,
      description: `Inactive branches: ${inactiveShops.map((s) => s.name).join(', ')}.`,
      category: 'access',
    });
  }

  return alerts;
}
