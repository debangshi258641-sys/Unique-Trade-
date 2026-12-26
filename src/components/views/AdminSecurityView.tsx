import React, { useMemo, useState } from 'react';
import {
  ShieldCheck,
  Users,
  KeyRound,
  ClipboardCheck,
  ScrollText,
  AlertTriangle,
  Database,
  CloudOff,
  Store,
  Plus,
  Search,
  Lock,
  Unlock,
  UserX,
  UserCheck,
  Edit3,
  Trash2,
  Download,
  CheckCircle2,
  XCircle,
  X,
} from 'lucide-react';
import { useApp } from '@/src/contexts/AppContext';
import { useToast } from '@/src/components/ui/ToastProvider';
import { formatINR, getErrorMessage, isValidEmail, isValidPhone } from '@/src/lib/format';
import {
  BUILTIN_ROLES,
  PERMISSION_GROUPS,
  computeSecurityAlerts,
  getAllRoles,
  getRoleLabel,
  isAccountLocked,
  isSuperAdminRole,
  normalizeRoleId,
  resolveUserPermissions,
} from '@/src/lib/permissions';
import { computeProfitAndLoss, getDateRangePresetBounds } from '@/src/lib/analyticsMath';
import type {
  ApprovalRequest,
  ApprovalRequestType,
  PermissionKey,
  RoleDefinition,
  SafeAdminUser,
  SecurityLogEventType,
  UserRoleId,
} from '@/src/types/erp';

type AdminTab = 'overview' | 'staff' | 'roles' | 'approvals' | 'logs';

const APPROVAL_TYPE_LABELS: Record<ApprovalRequestType, string> = {
  credit_sale: 'Credit Sale',
  purchase_order: 'Purchase Order',
  invoice_cancel: 'Invoice Cancellation',
  stock_adjustment: 'Stock Adjustment',
  discount_override: 'Discount Override',
};

function formatDateTime(iso?: string): string {
  if (!iso) return 'Never';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatEventLabel(eventType: SecurityLogEventType): string {
  return eventType
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function AdminSecurityView() {
  const {
    currentUser,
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
    accountingOpeningConfig,
    staffUsers,
    customRoles,
    securityLogs,
    approvalRequests,
    dbStats,
    lastBackupAt,
    hasUserPermission,
    createStaffUser,
    updateStaffUser,
    toggleStaffActive,
    resetStaffPassword,
    unlockStaffAccount,
    saveCustomRole,
    deleteCustomRole,
    createApprovalRequest,
    resolveApprovalRequest,
    exportBackupJson,
  } = useApp();
  const toast = useToast();

  const [activeTab, setActiveTab] = useState<AdminTab>('overview');
  const [staffSearch, setStaffSearch] = useState('');
  const [staffRoleFilter, setStaffRoleFilter] = useState('all');
  const [staffStatusFilter, setStaffStatusFilter] = useState<'all' | 'active' | 'disabled' | 'locked'>('all');

  // Staff modal
  const [staffModalOpen, setStaffModalOpen] = useState(false);
  const [editingStaff, setEditingStaff] = useState<SafeAdminUser | null>(null);
  const [staffName, setStaffName] = useState('');
  const [staffEmail, setStaffEmail] = useState('');
  const [staffPhone, setStaffPhone] = useState('');
  const [staffPassword, setStaffPassword] = useState('');
  const [staffRole, setStaffRole] = useState<UserRoleId>('billing_operator');
  const [allShopsAccess, setAllShopsAccess] = useState(true);
  const [selectedShopIds, setSelectedShopIds] = useState<string[]>([]);
  const [staffSubmitting, setStaffSubmitting] = useState(false);
  const [staffError, setStaffError] = useState<string | null>(null);

  // Reset password modal
  const [pwdTarget, setPwdTarget] = useState<SafeAdminUser | null>(null);
  const [newStaffPwd, setNewStaffPwd] = useState('');
  const [pwdSubmitting, setPwdSubmitting] = useState(false);

  // Roles state
  const allRoles = useMemo(() => getAllRoles(customRoles), [customRoles]);
  const [selectedRoleId, setSelectedRoleId] = useState<string>('super_admin');
  const [roleModalOpen, setRoleModalOpen] = useState(false);
  const [editingRole, setEditingRole] = useState<RoleDefinition | null>(null);
  const [roleName, setRoleName] = useState('');
  const [roleDesc, setRoleDesc] = useState('');
  const [rolePerms, setRolePerms] = useState<PermissionKey[]>(['view_dashboard', 'view_products']);
  const [roleSubmitting, setRoleSubmitting] = useState(false);
  const [roleError, setRoleError] = useState<string | null>(null);

  // Approvals state
  const [approvalStatusFilter, setApprovalStatusFilter] = useState<'pending' | 'approved' | 'rejected' | 'all'>('pending');
  const [newApprovalOpen, setNewApprovalOpen] = useState(false);
  const [aprType, setAprType] = useState<ApprovalRequestType>('credit_sale');
  const [aprTitle, setAprTitle] = useState('');
  const [aprDesc, setAprDesc] = useState('');
  const [aprAmount, setAprAmount] = useState('');
  const [aprShopId, setAprShopId] = useState(shops[0]?.id ?? '');
  const [aprRef, setAprRef] = useState('');
  const [aprSubmitting, setAprSubmitting] = useState(false);
  const [reviewTarget, setReviewTarget] = useState<{ request: ApprovalRequest; action: 'approved' | 'rejected' } | null>(null);
  const [reviewNotes, setReviewNotes] = useState('');

  // Audit logs state
  const [logSearch, setLogSearch] = useState('');
  const [logFilter, setLogFilter] = useState<'all' | 'logins' | 'failed' | 'security' | 'approvals' | 'business'>('all');

  const [exportingBackup, setExportingBackup] = useState(false);

  const canManageStaff = hasUserPermission('manage_staff');
  const canManageRoles = hasUserPermission('manage_roles');
  const canManageApprovals = hasUserPermission('manage_approvals');
  const canViewLogs = hasUserPermission('view_audit_logs');
  const canManageBackups = hasUserPermission('manage_backups');
  const isCurrentSuperAdmin = isSuperAdminRole(currentUser?.role);

  const canAccessAdminModule = canManageStaff || canManageRoles || canManageApprovals || canViewLogs || canManageBackups;

  // Derived metrics (strictly from real IndexedDB records)
  const activeShopsCount = shops.filter((s) => s.isActive).length;
  const activeStaffCount = staffUsers.filter((u) => u.isActive !== false).length;
  const disabledStaffCount = staffUsers.filter((u) => u.isActive === false).length;
  const lockedStaffCount = staffUsers.filter((u) => isAccountLocked(u)).length;
  const pendingApprovalsCount = approvalRequests.filter((r) => r.status === 'pending').length;

  const failedLogins24h = useMemo(() => {
    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    return securityLogs.filter(
      (l) => (l.eventType === 'login_failed' || l.eventType === 'account_locked') && new Date(l.timestamp).getTime() >= cutoff
    ).length;
  }, [securityLogs]);

  const securityAlerts = useMemo(
    () =>
      computeSecurityAlerts({
        users: staffUsers,
        shops,
        securityLogs,
        approvalRequests,
        lastBackupAt,
      }),
    [staffUsers, shops, securityLogs, approvalRequests, lastBackupAt]
  );

  const analyticsDataset = useMemo(
    () => ({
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
      openingConfig: accountingOpeningConfig,
    }),
    [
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
      accountingOpeningConfig,
    ]
  );

  const shopPerformance = useMemo(() => {
    const bounds = getDateRangePresetBounds('current_fy');
    return shops.map((shop) => {
      const pl = computeProfitAndLoss(analyticsDataset, bounds, shop.id);
      const stockValue = products
        .filter((p) => p.shopId === shop.id && !p.isDeleted)
        .reduce((sum, p) => sum + Math.max(0, p.stockQty) * Math.max(0, p.purchasePrice), 0);
      return {
        shop,
        sales: pl.netRevenue,
        grossProfit: pl.grossProfit,
        netProfit: pl.netProfit,
        stockValue,
      };
    });
  }, [shops, products, analyticsDataset]);

  const recentLoginLogs = useMemo(
    () =>
      securityLogs
        .filter((l) => ['login_success', 'login_failed', 'account_locked', 'account_unlocked', 'logout'].includes(l.eventType))
        .slice(0, 8),
    [securityLogs]
  );

  const recentBusinessLogs = useMemo(
    () => securityLogs.filter((l) => l.eventType === 'business_activity').slice(0, 8),
    [securityLogs]
  );

  const filteredStaff = useMemo(() => {
    const q = staffSearch.trim().toLowerCase();
    return staffUsers.filter((u) => {
      if (staffRoleFilter !== 'all' && normalizeRoleId(u.role) !== staffRoleFilter) return false;
      if (staffStatusFilter === 'active' && u.isActive === false) return false;
      if (staffStatusFilter === 'disabled' && u.isActive !== false) return false;
      if (staffStatusFilter === 'locked' && !isAccountLocked(u)) return false;
      if (q) {
        return (
          u.fullName.toLowerCase().includes(q) ||
          u.email.toLowerCase().includes(q) ||
          u.phone.toLowerCase().includes(q) ||
          getRoleLabel(u.role, customRoles).toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [staffUsers, staffSearch, staffRoleFilter, staffStatusFilter, customRoles]);

  const selectedRole = useMemo(
    () => allRoles.find((r) => r.id === selectedRoleId) ?? BUILTIN_ROLES[0],
    [allRoles, selectedRoleId]
  );

  const filteredApprovals = useMemo(() => {
    return approvalRequests.filter(
      (r) => approvalStatusFilter === 'all' || r.status === approvalStatusFilter
    );
  }, [approvalRequests, approvalStatusFilter]);

  const filteredLogs = useMemo(() => {
    const q = logSearch.trim().toLowerCase();
    return securityLogs.filter((l) => {
      if (logFilter === 'logins' && !['login_success', 'logout', 'account_unlocked'].includes(l.eventType)) return false;
      if (logFilter === 'failed' && !['login_failed', 'account_locked'].includes(l.eventType)) return false;
      if (
        logFilter === 'security' &&
        !['staff_created', 'staff_updated', 'staff_status_changed', 'password_changed', 'role_created', 'role_updated', 'role_deleted', 'backup_exported', 'backup_imported'].includes(l.eventType)
      ) {
        return false;
      }
      if (logFilter === 'approvals' && !['approval_requested', 'approval_approved', 'approval_rejected'].includes(l.eventType)) return false;
      if (logFilter === 'business' && l.eventType !== 'business_activity') return false;
      if (q) {
        return (
          l.summary.toLowerCase().includes(q) ||
          l.actorName.toLowerCase().includes(q) ||
          (l.actorEmail ?? '').toLowerCase().includes(q) ||
          l.module.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [securityLogs, logFilter, logSearch]);

  // Handlers
  const openCreateStaff = () => {
    setEditingStaff(null);
    setStaffName('');
    setStaffEmail('');
    setStaffPhone('');
    setStaffPassword('');
    setStaffRole('billing_operator');
    setAllShopsAccess(true);
    setSelectedShopIds([]);
    setStaffError(null);
    setStaffModalOpen(true);
  };

  const openEditStaff = (u: SafeAdminUser) => {
    setEditingStaff(u);
    setStaffName(u.fullName);
    setStaffEmail(u.email);
    setStaffPhone(u.phone);
    setStaffPassword('');
    setStaffRole(normalizeRoleId(u.role));
    const hasAll = !u.assignedShopIds || u.assignedShopIds.length === 0 || u.assignedShopIds.includes('all');
    setAllShopsAccess(hasAll);
    setSelectedShopIds(hasAll ? [] : u.assignedShopIds ?? []);
    setStaffError(null);
    setStaffModalOpen(true);
  };

  const handleSaveStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    setStaffError(null);
    if (staffName.trim().length < 2) {
      setStaffError('Please enter a valid full name.');
      return;
    }
    if (!isValidEmail(staffEmail)) {
      setStaffError('Please enter a valid email address.');
      return;
    }
    if (!isValidPhone(staffPhone)) {
      setStaffError('Please enter a valid 10-digit mobile number.');
      return;
    }
    if (!editingStaff && staffPassword.length < 8) {
      setStaffError('Initial password must be at least 8 characters long.');
      return;
    }
    const shopScope = allShopsAccess ? [] : selectedShopIds;
    if (!allShopsAccess && shopScope.length === 0) {
      setStaffError('Select at least one shop or enable All Shops access.');
      return;
    }

    setStaffSubmitting(true);
    try {
      if (editingStaff) {
        await updateStaffUser(editingStaff.id, {
          fullName: staffName.trim(),
          email: staffEmail.trim(),
          phone: staffPhone.trim(),
          role: staffRole,
          assignedShopIds: shopScope,
        });
        toast.success('Staff updated', `${staffName.trim()} permissions and shop scope saved.`);
      } else {
        await createStaffUser({
          fullName: staffName.trim(),
          email: staffEmail.trim(),
          phone: staffPhone.trim(),
          password: staffPassword,
          role: staffRole,
          assignedShopIds: shopScope,
        });
        toast.success('Staff created', `${staffName.trim()} can now sign in with their role.`);
      }
      setStaffModalOpen(false);
    } catch (err) {
      setStaffError(getErrorMessage(err));
    } finally {
      setStaffSubmitting(false);
    }
  };

  const handleToggleStaff = async (u: SafeAdminUser) => {
    try {
      const next = u.isActive === false;
      await toggleStaffActive(u.id, next);
      toast.success(next ? 'Account enabled' : 'Account disabled', u.email);
    } catch (err) {
      toast.error('Action failed', getErrorMessage(err));
    }
  };

  const handleUnlockStaff = async (u: SafeAdminUser) => {
    try {
      await unlockStaffAccount(u.id);
      toast.success('Account unlocked', `${u.email} can sign in again.`);
    } catch (err) {
      toast.error('Unlock failed', getErrorMessage(err));
    }
  };

  const handleResetStaffPwd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pwdTarget) return;
    setPwdSubmitting(true);
    try {
      await resetStaffPassword(pwdTarget.id, newStaffPwd);
      toast.success('Password reset', `Password updated for ${pwdTarget.email}.`);
      setPwdTarget(null);
      setNewStaffPwd('');
    } catch (err) {
      toast.error('Reset failed', getErrorMessage(err));
    } finally {
      setPwdSubmitting(false);
    }
  };

  const openCreateRole = () => {
    setEditingRole(null);
    setRoleName('');
    setRoleDesc('');
    setRolePerms(['view_dashboard', 'view_products']);
    setRoleError(null);
    setRoleModalOpen(true);
  };

  const openEditRole = (role: RoleDefinition) => {
    setEditingRole(role);
    setRoleName(role.name);
    setRoleDesc(role.description);
    setRolePerms([...role.permissions]);
    setRoleError(null);
    setRoleModalOpen(true);
  };

  const toggleRolePerm = (perm: PermissionKey) => {
    setRolePerms((prev) => (prev.includes(perm) ? prev.filter((p) => p !== perm) : [...prev, perm]));
  };

  const handleSaveRole = async (e: React.FormEvent) => {
    e.preventDefault();
    setRoleError(null);
    if (roleName.trim().length < 2) {
      setRoleError('Enter a role name of at least 2 characters.');
      return;
    }
    setRoleSubmitting(true);
    try {
      const saved = await saveCustomRole({
        id: editingRole?.id,
        name: roleName.trim(),
        description: roleDesc.trim(),
        permissions: rolePerms,
      });
      setSelectedRoleId(saved.id);
      setRoleModalOpen(false);
      toast.success(editingRole ? 'Role updated' : 'Role created', saved.name);
    } catch (err) {
      setRoleError(getErrorMessage(err));
    } finally {
      setRoleSubmitting(false);
    }
  };

  const handleDeleteRole = async (role: RoleDefinition) => {
    try {
      await deleteCustomRole(role.id);
      setSelectedRoleId('super_admin');
      toast.success('Role deleted', role.name);
    } catch (err) {
      toast.error('Cannot delete role', getErrorMessage(err));
    }
  };

  const handleCreateApproval = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!aprTitle.trim()) {
      toast.error('Title required', 'Describe what requires approval.');
      return;
    }
    setAprSubmitting(true);
    try {
      const shop = shops.find((s) => s.id === aprShopId);
      const parsedAmount = Number(aprAmount);
      await createApprovalRequest({
        requestType: aprType,
        title: aprTitle.trim(),
        description: aprDesc.trim() || aprTitle.trim(),
        amount: Number.isFinite(parsedAmount) && parsedAmount > 0 ? parsedAmount : undefined,
        shopId: shop?.id,
        shopName: shop?.name,
        referenceNumber: aprRef.trim() || undefined,
      });
      setNewApprovalOpen(false);
      setAprTitle('');
      setAprDesc('');
      setAprAmount('');
      setAprRef('');
      toast.success('Request submitted', 'Added to pending approvals queue.');
    } catch (err) {
      toast.error('Submission failed', getErrorMessage(err));
    } finally {
      setAprSubmitting(false);
    }
  };

  const handleConfirmReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reviewTarget) return;
    try {
      await resolveApprovalRequest(reviewTarget.request.id, reviewTarget.action, reviewNotes.trim());
      toast.success(
        reviewTarget.action === 'approved' ? 'Request approved' : 'Request rejected',
        reviewTarget.request.requestNumber
      );
      setReviewTarget(null);
      setReviewNotes('');
    } catch (err) {
      toast.error('Review failed', getErrorMessage(err));
    }
  };

  const handleQuickBackup = async () => {
    setExportingBackup(true);
    try {
      const payload = await exportBackupJson();
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `tradenova-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      toast.success('Backup exported', 'Database backup downloaded as JSON.');
    } catch (err) {
      toast.error('Backup failed', getErrorMessage(err));
    } finally {
      setExportingBackup(false);
    }
  };

  if (!canAccessAdminModule) {
    return (
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-10 text-center">
        <Lock className="mx-auto h-8 w-8 text-slate-400" />
        <h2 className="mt-3 text-base font-semibold text-slate-900 dark:text-slate-100">
          Administrator access required
        </h2>
        <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400 max-w-md mx-auto">
          Your role ({getRoleLabel(currentUser?.role, customRoles)}) does not have permission to manage staff, roles, approvals, or security audit logs.
        </p>
      </div>
    );
  }

  const actorPerms = resolveUserPermissions(currentUser, customRoles);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-50">
            Admin &amp; Security
          </h2>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Centralized staff access, role permissions, approvals, audit logs, and multi-shop oversight.
          </p>
        </div>
        <div className="flex items-center gap-2.5 flex-wrap">
          {canManageBackups && (
            <button
              type="button"
              onClick={() => void handleQuickBackup()}
              disabled={exportingBackup}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-60"
            >
              <Download className="h-3.5 w-3.5" />
              {exportingBackup ? 'Exporting...' : 'Export Backup'}
            </button>
          )}
          {canManageStaff && (
            <button
              type="button"
              onClick={openCreateStaff}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 px-3.5 py-2 text-xs font-medium text-white cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Staff
            </button>
          )}
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-1 border-b border-slate-200 dark:border-slate-800">
        {(
          [
            { id: 'overview', label: 'Overview', icon: ShieldCheck },
            { id: 'staff', label: `Staff (${staffUsers.length})`, icon: Users },
            { id: 'roles', label: `Roles & Permissions (${allRoles.length})`, icon: KeyRound },
            { id: 'approvals', label: `Approvals (${pendingApprovalsCount})`, icon: ClipboardCheck },
            { id: 'logs', label: 'Audit & Logins', icon: ScrollText },
          ] as { id: AdminTab; label: string; icon: React.ComponentType<{ className?: string }> }[]
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 transition-colors cursor-pointer ${
                active
                  ? 'border-blue-700 dark:border-blue-500 text-blue-700 dark:text-blue-400'
                  : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              <Icon className="h-4 w-4" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* -------------------- TAB: OVERVIEW -------------------- */}
      {activeTab === 'overview' && (
        <div className="space-y-6">
          {/* KPI Grid */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Shops</p>
              <p className="mt-1.5 text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-50">
                {activeShopsCount}
                <span className="ml-1.5 text-sm font-normal text-slate-500 dark:text-slate-400">
                  / {shops.length} active
                </span>
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Staff &amp; Users</p>
              <p className="mt-1.5 text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-50">
                {activeStaffCount}
                <span className="ml-1.5 text-sm font-normal text-slate-500 dark:text-slate-400">
                  active · {disabledStaffCount} disabled
                </span>
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Failed Logins (24h)</p>
              <p
                className={`mt-1.5 text-2xl font-semibold tabular-nums ${
                  failedLogins24h >= 3
                    ? 'text-red-700 dark:text-red-400'
                    : 'text-slate-900 dark:text-slate-50'
                }`}
              >
                {failedLogins24h}
                {lockedStaffCount > 0 && (
                  <span className="ml-1.5 text-xs font-medium text-red-600 dark:text-red-400">
                    ({lockedStaffCount} locked)
                  </span>
                )}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Pending Approvals</p>
              <p className="mt-1.5 text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-50">
                {pendingApprovalsCount}
                <span className="ml-1.5 text-sm font-normal text-slate-500 dark:text-slate-400">
                  {securityAlerts.length} alert(s)
                </span>
              </p>
            </div>
          </div>

          {/* Backup & Cloud Sync Status Row */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex items-start gap-3.5">
              <Database className="h-5 w-5 text-blue-700 dark:text-blue-400 shrink-0 mt-0.5" />
              <div className="min-w-0 flex-1">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Database Backup Status
                </h3>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-400 tabular-nums">
                  Engine: <strong>{dbStats?.storageEngine ?? 'IndexedDB'}</strong> (schema v{dbStats?.schemaVersion ?? 6}) · Last backup:{' '}
                  <strong>{lastBackupAt ? formatDateTime(lastBackupAt) : 'Not exported yet'}</strong>
                </p>
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex items-start gap-3.5">
              <CloudOff className="h-5 w-5 text-slate-500 dark:text-slate-400 shrink-0 mt-0.5" />
              <div className="min-w-0 flex-1">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Cloud Sync Readiness
                </h3>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-400 tabular-nums">
                  Outbox queued: <strong>{dbStats?.pendingSyncCount ?? 0}</strong> record change(s) ready · Provider: <strong>Local-only (no cloud server connected)</strong>
                </p>
              </div>
            </div>
          </div>

          {/* Security Alerts */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
            <div className="flex items-center justify-between gap-2 mb-3">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                Security Alerts ({securityAlerts.length})
              </h3>
            </div>
            {securityAlerts.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-slate-400">
                No active security or backup alerts detected.
              </p>
            ) : (
              <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                {securityAlerts.map((alert) => (
                  <li key={alert.id} className="py-2.5 flex items-start justify-between gap-4">
                    <div>
                      <p
                        className={`text-sm font-medium ${
                          alert.severity === 'critical'
                            ? 'text-red-700 dark:text-red-400'
                            : alert.severity === 'warning'
                              ? 'text-amber-700 dark:text-amber-400'
                              : 'text-slate-800 dark:text-slate-200'
                        }`}
                      >
                        {alert.title}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                        {alert.description}
                      </p>
                    </div>
                    <span className="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400 shrink-0">
                      {alert.severity}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* Shop-wise Sales, Profit & Stock Value */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <Store className="h-4 w-4 text-blue-700 dark:text-blue-400" />
                Shop-wise Performance (Current Financial Year)
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 dark:bg-slate-800/60 text-left text-xs font-medium text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="px-5 py-3">Shop Branch</th>
                    <th className="px-5 py-3">Status</th>
                    <th className="px-5 py-3 text-right">Net Sales</th>
                    <th className="px-5 py-3 text-right">Gross Profit</th>
                    <th className="px-5 py-3 text-right">Net Profit</th>
                    <th className="px-5 py-3 text-right">Stock Value</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {shopPerformance.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-5 py-8 text-center text-slate-500 dark:text-slate-400">
                        No shop branches configured yet.
                      </td>
                    </tr>
                  ) : (
                    shopPerformance.map(({ shop, sales, grossProfit, netProfit, stockValue }) => (
                      <tr key={shop.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="px-5 py-3 font-medium text-slate-900 dark:text-slate-100">
                          {shop.name} <span className="text-xs font-normal text-slate-500">({shop.code})</span>
                        </td>
                        <td className="px-5 py-3 text-xs text-slate-600 dark:text-slate-400">
                          {shop.isActive ? 'Active' : 'Inactive'}
                        </td>
                        <td className="px-5 py-3 text-right tabular-nums text-slate-900 dark:text-slate-100">
                          {formatINR(sales)}
                        </td>
                        <td className="px-5 py-3 text-right tabular-nums text-slate-900 dark:text-slate-100">
                          {formatINR(grossProfit)}
                        </td>
                        <td
                          className={`px-5 py-3 text-right tabular-nums font-medium ${
                            netProfit < 0
                              ? 'text-red-700 dark:text-red-400'
                              : 'text-emerald-700 dark:text-emerald-400'
                          }`}
                        >
                          {formatINR(netProfit)}
                        </td>
                        <td className="px-5 py-3 text-right tabular-nums text-slate-900 dark:text-slate-100">
                          {formatINR(stockValue)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>

          {/* Recent Login Activity & Business Activities */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-3">
                Recent Login Activity
              </h3>
              {recentLoginLogs.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400">No login events recorded yet.</p>
              ) : (
                <ul className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                  {recentLoginLogs.map((log) => (
                    <li key={log.id} className="py-2.5 flex items-start justify-between gap-3">
                      <div>
                        <p className="font-medium text-slate-800 dark:text-slate-200">{log.summary}</p>
                        <p className="mt-0.5 text-slate-500 dark:text-slate-400">{log.actorEmail || log.actorName}</p>
                      </div>
                      <span className="shrink-0 tabular-nums text-slate-500 dark:text-slate-400">
                        {formatDateTime(log.timestamp)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-3">
                Recent Business Activities
              </h3>
              {recentBusinessLogs.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400">No business activity logged yet.</p>
              ) : (
                <ul className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                  {recentBusinessLogs.map((log) => (
                    <li key={log.id} className="py-2.5 flex items-start justify-between gap-3">
                      <div>
                        <p className="font-medium text-slate-800 dark:text-slate-200">{log.summary}</p>
                        <p className="mt-0.5 text-slate-500 dark:text-slate-400">
                          {log.module} · {log.actorName}
                        </p>
                      </div>
                      <span className="shrink-0 tabular-nums text-slate-500 dark:text-slate-400">
                        {formatDateTime(log.timestamp)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </div>
      )}

      {/* -------------------- TAB: STAFF MANAGEMENT -------------------- */}
      {activeTab === 'staff' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
              <input
                type="text"
                value={staffSearch}
                onChange={(e) => setStaffSearch(e.target.value)}
                placeholder="Search staff by name, email, phone, or role..."
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 pl-9 pr-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-blue-600 focus:outline-none"
              />
            </div>
            <select
              value={staffRoleFilter}
              onChange={(e) => setStaffRoleFilter(e.target.value)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 cursor-pointer"
            >
              <option value="all">All Roles</option>
              {allRoles.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
            <select
              value={staffStatusFilter}
              onChange={(e) => setStaffStatusFilter(e.target.value as typeof staffStatusFilter)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 cursor-pointer"
            >
              <option value="all">All Status</option>
              <option value="active">Active</option>
              <option value="disabled">Disabled</option>
              <option value="locked">Locked</option>
            </select>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 dark:bg-slate-800/60 text-left text-xs font-medium text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="px-5 py-3">Staff Member</th>
                    <th className="px-5 py-3">Role</th>
                    <th className="px-5 py-3">Shop Scope</th>
                    <th className="px-5 py-3">Status</th>
                    <th className="px-5 py-3">Last Login</th>
                    <th className="px-5 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredStaff.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-5 py-8 text-center text-slate-500 dark:text-slate-400">
                        No matching staff accounts found.
                      </td>
                    </tr>
                  ) : (
                    filteredStaff.map((u) => {
                      const locked = isAccountLocked(u);
                      const disabled = u.isActive === false;
                      const scopeText =
                        !u.assignedShopIds || u.assignedShopIds.length === 0 || u.assignedShopIds.includes('all')
                          ? 'All shops'
                          : u.assignedShopIds
                              .map((id) => shops.find((s) => s.id === id)?.code ?? id)
                              .join(', ');
                      return (
                        <tr key={u.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                          <td className="px-5 py-3">
                            <p className="font-medium text-slate-900 dark:text-slate-100">
                              {u.fullName}
                              {u.id === currentUser?.id && (
                                <span className="ml-2 text-xs font-normal text-blue-700 dark:text-blue-400">(You)</span>
                              )}
                            </p>
                            <p className="text-xs text-slate-500 dark:text-slate-400">
                              {u.email} · {u.phone}
                            </p>
                          </td>
                          <td className="px-5 py-3 text-slate-800 dark:text-slate-200">
                            {getRoleLabel(u.role, customRoles)}
                          </td>
                          <td className="px-5 py-3 text-xs text-slate-600 dark:text-slate-400">{scopeText}</td>
                          <td className="px-5 py-3 text-xs font-medium">
                            {locked ? (
                              <span className="text-red-700 dark:text-red-400">Locked</span>
                            ) : disabled ? (
                              <span className="text-slate-500 dark:text-slate-400">Disabled</span>
                            ) : (
                              <span className="text-emerald-700 dark:text-emerald-400">Active</span>
                            )}
                          </td>
                          <td className="px-5 py-3 text-xs tabular-nums text-slate-500 dark:text-slate-400">
                            {formatDateTime(u.lastLoginAt)}
                          </td>
                          <td className="px-5 py-3 text-right">
                            {canManageStaff ? (
                              <div className="inline-flex items-center gap-1.5">
                                {locked && (
                                  <button
                                    type="button"
                                    onClick={() => void handleUnlockStaff(u)}
                                    title="Unlock account"
                                    className="rounded-md border border-slate-200 dark:border-slate-700 p-1.5 text-emerald-700 dark:text-emerald-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                                  >
                                    <Unlock className="h-3.5 w-3.5" />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => openEditStaff(u)}
                                  title="Edit staff"
                                  className="rounded-md border border-slate-200 dark:border-slate-700 p-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                                >
                                  <Edit3 className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setPwdTarget(u);
                                    setNewStaffPwd('');
                                  }}
                                  title="Reset password"
                                  className="rounded-md border border-slate-200 dark:border-slate-700 p-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                                >
                                  <KeyRound className="h-3.5 w-3.5" />
                                </button>
                                {u.id !== currentUser?.id && (
                                  <button
                                    type="button"
                                    onClick={() => void handleToggleStaff(u)}
                                    title={disabled ? 'Enable account' : 'Disable account'}
                                    className={`rounded-md border border-slate-200 dark:border-slate-700 p-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer ${
                                      disabled
                                        ? 'text-emerald-700 dark:text-emerald-400'
                                        : 'text-red-600 dark:text-red-400'
                                    }`}
                                  >
                                    {disabled ? <UserCheck className="h-3.5 w-3.5" /> : <UserX className="h-3.5 w-3.5" />}
                                  </button>
                                )}
                              </div>
                            ) : (
                              <span className="text-xs text-slate-400">Read-only</span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* -------------------- TAB: ROLES & PERMISSIONS -------------------- */}
      {activeTab === 'roles' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <aside className="lg:col-span-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Roles ({allRoles.length})
              </h3>
              {canManageRoles && (
                <button
                  type="button"
                  onClick={openCreateRole}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 px-3 py-1.5 text-xs font-medium text-white cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Custom Role
                </button>
              )}
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
              {allRoles.map((role) => {
                const active = role.id === selectedRole.id;
                const assignedCount = staffUsers.filter((u) => normalizeRoleId(u.role) === role.id).length;
                return (
                  <button
                    key={role.id}
                    type="button"
                    onClick={() => setSelectedRoleId(role.id)}
                    className={`w-full text-left px-4 py-3 transition-colors cursor-pointer ${
                      active
                        ? 'bg-blue-50 dark:bg-blue-950/50 text-blue-900 dark:text-blue-100'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/50 text-slate-800 dark:text-slate-200'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-medium">{role.name}</span>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">
                        {role.isSystem ? 'Built-in' : 'Custom'}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      {role.permissions.length} permission(s) · {assignedCount} user(s)
                    </p>
                  </button>
                );
              })}
            </div>
          </aside>

          <section className="lg:col-span-8 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  {selectedRole.name}
                </h3>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  {selectedRole.description}
                </p>
              </div>
              {!selectedRole.isSystem && canManageRoles && (
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => openEditRole(selectedRole)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                    Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeleteRole(selectedRole)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 dark:border-red-900/60 px-3 py-1.5 text-xs font-medium text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Delete
                  </button>
                </div>
              )}
            </div>

            <div className="space-y-5">
              {PERMISSION_GROUPS.map((group) => (
                <div key={group.id}>
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2.5">
                    {group.label}
                  </h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {group.permissions.map((perm) => {
                      const allowed = selectedRole.permissions.includes(perm.key);
                      return (
                        <div
                          key={perm.key}
                          className={`rounded-lg border px-3 py-2.5 flex items-start gap-2.5 ${
                            allowed
                              ? 'border-blue-200 dark:border-blue-900/60 bg-blue-50/40 dark:bg-blue-950/20'
                              : 'border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-900/40 opacity-65'
                          }`}
                        >
                          {allowed ? (
                            <CheckCircle2 className="h-4 w-4 text-blue-700 dark:text-blue-400 shrink-0 mt-0.5" />
                          ) : (
                            <XCircle className="h-4 w-4 text-slate-400 shrink-0 mt-0.5" />
                          )}
                          <div className="min-w-0">
                            <p className="text-xs font-medium text-slate-900 dark:text-slate-100">
                              {perm.label}
                            </p>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                              {perm.description}
                            </p>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {/* -------------------- TAB: APPROVALS QUEUE -------------------- */}
      {activeTab === 'approvals' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              {(['pending', 'approved', 'rejected', 'all'] as const).map((status) => (
                <button
                  key={status}
                  type="button"
                  onClick={() => setApprovalStatusFilter(status)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium border cursor-pointer ${
                    approvalStatusFilter === status
                      ? 'border-blue-700 dark:border-blue-500 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                      : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {status.charAt(0).toUpperCase() + status.slice(1)}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setNewApprovalOpen(true)}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 px-3.5 py-2 text-xs font-medium text-white cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              New Approval Request
            </button>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 dark:bg-slate-800/60 text-left text-xs font-medium text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="px-5 py-3">Request</th>
                    <th className="px-5 py-3">Type</th>
                    <th className="px-5 py-3">Shop</th>
                    <th className="px-5 py-3 text-right">Amount</th>
                    <th className="px-5 py-3">Status</th>
                    <th className="px-5 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredApprovals.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-5 py-8 text-center text-slate-500 dark:text-slate-400">
                        No approval requests in this queue.
                      </td>
                    </tr>
                  ) : (
                    filteredApprovals.map((req) => (
                      <tr key={req.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="px-5 py-3">
                          <p className="font-medium text-slate-900 dark:text-slate-100">{req.title}</p>
                          <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                            {req.requestNumber} · by {req.requestedByName} · {formatDateTime(req.createdAt)}
                          </p>
                          {req.reviewNotes && (
                            <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                              Note: {req.reviewNotes}
                            </p>
                          )}
                        </td>
                        <td className="px-5 py-3 text-xs text-slate-700 dark:text-slate-300">
                          {APPROVAL_TYPE_LABELS[req.requestType]}
                        </td>
                        <td className="px-5 py-3 text-xs text-slate-600 dark:text-slate-400">
                          {req.shopName || 'All'}
                        </td>
                        <td className="px-5 py-3 text-right tabular-nums text-slate-900 dark:text-slate-100">
                          {req.amount ? formatINR(req.amount) : '—'}
                        </td>
                        <td className="px-5 py-3 text-xs font-medium capitalize">
                          <span
                            className={
                              req.status === 'approved'
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : req.status === 'rejected'
                                  ? 'text-red-700 dark:text-red-400'
                                  : 'text-amber-700 dark:text-amber-400'
                            }
                          >
                            {req.status}
                          </span>
                        </td>
                        <td className="px-5 py-3 text-right">
                          {req.status === 'pending' && canManageApprovals ? (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setReviewTarget({ request: req, action: 'approved' });
                                  setReviewNotes('');
                                }}
                                className="rounded-md bg-emerald-700 hover:bg-emerald-800 px-2.5 py-1 text-xs font-medium text-white cursor-pointer"
                              >
                                Approve
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setReviewTarget({ request: req, action: 'rejected' });
                                  setReviewNotes('');
                                }}
                                className="rounded-md border border-red-300 dark:border-red-800 px-2.5 py-1 text-xs font-medium text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                              >
                                Reject
                              </button>
                            </div>
                          ) : (
                            <span className="text-xs text-slate-400">
                              {req.reviewedByName ? `By ${req.reviewedByName}` : 'Pending'}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* -------------------- TAB: AUDIT & LOGIN LOGS -------------------- */}
      {activeTab === 'logs' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
              <input
                type="text"
                value={logSearch}
                onChange={(e) => setLogSearch(e.target.value)}
                placeholder="Search audit events, actor, email, or module..."
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 pl-9 pr-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-blue-600 focus:outline-none"
              />
            </div>
            <select
              value={logFilter}
              onChange={(e) => setLogFilter(e.target.value as typeof logFilter)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 cursor-pointer"
            >
              <option value="all">All Events</option>
              <option value="logins">Successful Logins &amp; Logouts</option>
              <option value="failed">Failed Logins &amp; Lockouts</option>
              <option value="security">Staff, Roles &amp; Backups</option>
              <option value="approvals">Approvals</option>
              <option value="business">Business Activity</option>
            </select>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800/60 text-left font-medium text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="px-4 py-3">Timestamp</th>
                    <th className="px-4 py-3">Severity</th>
                    <th className="px-4 py-3">Event</th>
                    <th className="px-4 py-3">Actor</th>
                    <th className="px-4 py-3">Summary</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredLogs.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-8 text-center text-slate-500 dark:text-slate-400">
                        No audit entries match your filter.
                      </td>
                    </tr>
                  ) : (
                    filteredLogs.map((log) => (
                      <tr key={log.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="px-4 py-2.5 whitespace-nowrap tabular-nums text-slate-500 dark:text-slate-400">
                          {formatDateTime(log.timestamp)}
                        </td>
                        <td
                          className={`px-4 py-2.5 uppercase font-medium ${
                            log.severity === 'critical'
                              ? 'text-red-700 dark:text-red-400'
                              : log.severity === 'warning'
                                ? 'text-amber-700 dark:text-amber-400'
                                : 'text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          {log.severity}
                        </td>
                        <td className="px-4 py-2.5 whitespace-nowrap font-medium text-slate-800 dark:text-slate-200">
                          {formatEventLabel(log.eventType)}
                        </td>
                        <td className="px-4 py-2.5 text-slate-700 dark:text-slate-300">
                          {log.actorName}
                          {log.actorEmail && <span className="block text-[11px] text-slate-400">{log.actorEmail}</span>}
                        </td>
                        <td className="px-4 py-2.5 text-slate-800 dark:text-slate-200">
                          {log.summary}
                          {log.details && <span className="block text-[11px] text-slate-500 dark:text-slate-400">{log.details}</span>}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* -------------------- MODAL: CREATE / EDIT STAFF -------------------- */}
      {staffModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-lg rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {editingStaff ? 'Edit Staff Member' : 'Add Staff Member'}
              </h3>
              <button
                type="button"
                onClick={() => setStaffModalOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {staffError && (
              <div className="mb-4 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs text-red-700 dark:text-red-300">
                {staffError}
              </div>
            )}
            <form onSubmit={handleSaveStaff} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Full Name</label>
                <input
                  type="text"
                  required
                  value={staffName}
                  onChange={(e) => setStaffName(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Email</label>
                  <input
                    type="email"
                    required
                    value={staffEmail}
                    onChange={(e) => setStaffEmail(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Mobile Number</label>
                  <input
                    type="tel"
                    required
                    value={staffPhone}
                    onChange={(e) => setStaffPhone(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm tabular-nums"
                  />
                </div>
              </div>
              {!editingStaff && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Initial Password (min 8 chars)</label>
                  <input
                    type="password"
                    required
                    value={staffPassword}
                    onChange={(e) => setStaffPassword(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                  />
                </div>
              )}
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Role</label>
                <select
                  value={staffRole}
                  onChange={(e) => setStaffRole(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm cursor-pointer"
                >
                  {allRoles
                    .filter((r) => isCurrentSuperAdmin || !isSuperAdminRole(r.id))
                    .map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                </select>
              </div>
              <div className="space-y-2">
                <label className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={allShopsAccess}
                    onChange={(e) => setAllShopsAccess(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  Allow access to all shops
                </label>
                {!allShopsAccess && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                    {shops.map((s) => (
                      <label key={s.id} className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={selectedShopIds.includes(s.id)}
                          onChange={(e) => {
                            setSelectedShopIds((prev) =>
                              e.target.checked ? [...prev, s.id] : prev.filter((id) => id !== s.id)
                            );
                          }}
                          className="rounded border-slate-300"
                        />
                        {s.name} ({s.code})
                      </label>
                    ))}
                  </div>
                )}
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setStaffModalOpen(false)}
                  className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={staffSubmitting}
                  className="rounded-lg bg-blue-700 hover:bg-blue-800 px-4 py-2 text-xs font-medium text-white cursor-pointer disabled:opacity-60"
                >
                  {staffSubmitting ? 'Saving...' : editingStaff ? 'Save Changes' : 'Create Staff'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* -------------------- MODAL: RESET PASSWORD -------------------- */}
      {pwdTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-sm rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Reset Password
            </h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Set a new password for {pwdTarget.fullName} ({pwdTarget.email}). This also clears any active lockout.
            </p>
            <form onSubmit={handleResetStaffPwd} className="mt-4 space-y-4">
              <input
                type="password"
                required
                minLength={8}
                placeholder="New password (min 8 chars)"
                value={newStaffPwd}
                onChange={(e) => setNewStaffPwd(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPwdTarget(null)}
                  className="rounded-lg border border-slate-300 dark:border-slate-700 px-3.5 py-2 text-xs font-medium cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={pwdSubmitting}
                  className="rounded-lg bg-blue-700 hover:bg-blue-800 px-3.5 py-2 text-xs font-medium text-white cursor-pointer disabled:opacity-60"
                >
                  {pwdSubmitting ? 'Updating...' : 'Update Password'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* -------------------- MODAL: CREATE / EDIT CUSTOM ROLE -------------------- */}
      {roleModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-2xl rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {editingRole ? `Edit Role: ${editingRole.name}` : 'Create Custom Role'}
              </h3>
              <button
                type="button"
                onClick={() => setRoleModalOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {roleError && (
              <div className="mb-4 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs text-red-700 dark:text-red-300">
                {roleError}
              </div>
            )}
            <form onSubmit={handleSaveRole} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Role Name</label>
                  <input
                    type="text"
                    required
                    value={roleName}
                    onChange={(e) => setRoleName(e.target.value)}
                    placeholder="e.g. Senior Cashier"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Description</label>
                  <input
                    type="text"
                    value={roleDesc}
                    onChange={(e) => setRoleDesc(e.target.value)}
                    placeholder="Role responsibility summary"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div className="space-y-4 pt-2">
                {PERMISSION_GROUPS.map((group) => (
                  <div key={group.id} className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5">
                    <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
                      {group.label}
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {group.permissions.map((perm) => {
                        const checked = rolePerms.includes(perm.key);
                        const lockedByActor = !isCurrentSuperAdmin && !actorPerms.has(perm.key);
                        return (
                          <label
                            key={perm.key}
                            className={`flex items-start gap-2 text-xs ${
                              lockedByActor ? 'opacity-45 cursor-not-allowed' : 'cursor-pointer'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              disabled={lockedByActor}
                              onChange={() => toggleRolePerm(perm.key)}
                              className="mt-0.5 rounded border-slate-300"
                            />
                            <span className="text-slate-800 dark:text-slate-200">{perm.label}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setRoleModalOpen(false)}
                  className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-medium cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={roleSubmitting}
                  className="rounded-lg bg-blue-700 hover:bg-blue-800 px-4 py-2 text-xs font-medium text-white cursor-pointer disabled:opacity-60"
                >
                  {roleSubmitting ? 'Saving...' : 'Save Role'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* -------------------- MODAL: NEW APPROVAL REQUEST -------------------- */}
      {newApprovalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100 mb-4">
              Submit Approval Request
            </h3>
            <form onSubmit={handleCreateApproval} className="space-y-3.5">
              <div>
                <label className="block text-xs font-medium mb-1">Request Type</label>
                <select
                  value={aprType}
                  onChange={(e) => setAprType(e.target.value as ApprovalRequestType)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm cursor-pointer"
                >
                  {(Object.keys(APPROVAL_TYPE_LABELS) as ApprovalRequestType[]).map((k) => (
                    <option key={k} value={k}>
                      {APPROVAL_TYPE_LABELS[k]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Title</label>
                <input
                  type="text"
                  required
                  value={aprTitle}
                  onChange={(e) => setAprTitle(e.target.value)}
                  placeholder="e.g. Credit limit override for Sharma Traders"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">Amount (INR)</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={aprAmount}
                    onChange={(e) => setAprAmount(e.target.value)}
                    placeholder="Optional"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Shop Branch</label>
                  <select
                    value={aprShopId}
                    onChange={(e) => setAprShopId(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm cursor-pointer"
                  >
                    {shops.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Reference No. (Optional)</label>
                <input
                  type="text"
                  value={aprRef}
                  onChange={(e) => setAprRef(e.target.value)}
                  placeholder="Invoice / PO reference"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Details</label>
                <textarea
                  rows={2}
                  value={aprDesc}
                  onChange={(e) => setAprDesc(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setNewApprovalOpen(false)}
                  className="rounded-lg border border-slate-300 dark:border-slate-700 px-3.5 py-2 text-xs font-medium cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={aprSubmitting}
                  className="rounded-lg bg-blue-700 hover:bg-blue-800 px-3.5 py-2 text-xs font-medium text-white cursor-pointer disabled:opacity-60"
                >
                  {aprSubmitting ? 'Submitting...' : 'Submit'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* -------------------- MODAL: APPROVE / REJECT -------------------- */}
      {reviewTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-sm rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {reviewTarget.action === 'approved' ? 'Approve Request' : 'Reject Request'}
            </h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {reviewTarget.request.requestNumber} — {reviewTarget.request.title}
            </p>
            <form onSubmit={handleConfirmReview} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-medium mb-1">Review Notes (Optional)</label>
                <textarea
                  rows={2}
                  value={reviewNotes}
                  onChange={(e) => setReviewNotes(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setReviewTarget(null)}
                  className="rounded-lg border border-slate-300 dark:border-slate-700 px-3.5 py-2 text-xs font-medium cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className={`rounded-lg px-3.5 py-2 text-xs font-medium text-white cursor-pointer ${
                    reviewTarget.action === 'approved'
                      ? 'bg-emerald-700 hover:bg-emerald-800'
                      : 'bg-red-700 hover:bg-red-800'
                  }`}
                >
                  Confirm {reviewTarget.action === 'approved' ? 'Approval' : 'Rejection'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
