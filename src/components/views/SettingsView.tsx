import React, { useRef, useState } from 'react';
import {
  Download,
  Upload,
  Trash2,
  AlertCircle,
  Database,
  Building2,
  Shield,
  Sun,
  Moon,
  Monitor,
  SlidersHorizontal,
  FileText,
  Cloud,
} from 'lucide-react';
import { useApp } from '@/src/contexts/AppContext';
import { SQLITE_MIGRATION_BLUEPRINT, detectRuntimeEnvironment } from '@/src/db';
import {
  formatDateTime,
  getErrorMessage,
  isValidEmail,
  isValidPhone,
} from '@/src/lib/format';
import type { DatabaseBackupPayload, ThemeMode } from '@/src/types/erp';
import { ConfirmDialog } from '@/src/components/ui/ConfirmDialog';
import { useToast } from '@/src/components/ui/ToastProvider';
import { InvoiceSettingsPanel } from '@/src/components/settings/InvoiceSettingsPanel';
import { FirebaseSettingsPanel } from '@/src/components/settings/FirebaseSettingsPanel';

type SettingsTab = 'business' | 'invoice_templates' | 'cloud' | 'database' | 'account';

export function SettingsView() {
  const {
    businessProfile,
    openSetupWizard,
    currentUser,
    updateAdminProfile,
    changeAdminPassword,
    dbStats,
    exportBackupJson,
    importBackupJson,
    resetAllData,
    lastBackupAt,
    hasUserPermission,
    themeMode,
    setThemeMode,
    operatingMode,
    firebaseConfig,
  } = useApp();
  const toast = useToast();

  const [tab, setTab] = useState<SettingsTab>('business');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Account form
  const [fullName, setFullName] = useState(currentUser?.fullName ?? '');
  const [email, setEmail] = useState(currentUser?.email ?? '');
  const [phone, setPhone] = useState(currentUser?.phone ?? '');
  const [profileError, setProfileError] = useState<string | null>(null);
  const [isSavingProfile, setIsSavingProfile] = useState(false);

  // Password form
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [isSavingPassword, setIsSavingPassword] = useState(false);

  // Database actions
  const [dbError, setDbError] = useState<string | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [resetDialogOpen, setResetDialogOpen] = useState(false);
  const [isResetting, setIsResetting] = useState(false);

  const runtime = detectRuntimeEnvironment();

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileError(null);
    if (fullName.trim().length < 2) {
      setProfileError('Full name must be at least 2 characters.');
      return;
    }
    if (!isValidEmail(email)) {
      setProfileError('Enter a valid email address.');
      return;
    }
    if (!isValidPhone(phone)) {
      setProfileError('Enter a valid 10-digit phone number.');
      return;
    }
    setIsSavingProfile(true);
    try {
      await updateAdminProfile({
        fullName: fullName.trim(),
        email: email.trim(),
        phone: phone.trim(),
      });
      toast.success('Profile updated', 'Administrator details saved.');
    } catch (err) {
      setProfileError(getErrorMessage(err));
    } finally {
      setIsSavingProfile(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordError(null);
    if (!currentPassword) {
      setPasswordError('Enter your current password.');
      return;
    }
    if (newPassword.length < 8) {
      setPasswordError('New password must be at least 8 characters long.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError('New passwords do not match.');
      return;
    }
    setIsSavingPassword(true);
    try {
      await changeAdminPassword(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      toast.success('Password changed', 'Your local PBKDF2 password hash has been updated.');
    } catch (err) {
      setPasswordError(getErrorMessage(err));
    } finally {
      setIsSavingPassword(false);
    }
  };

  const handleExportBackup = async () => {
    setDbError(null);
    setIsExporting(true);
    try {
      const payload = await exportBackupJson();
      const json = JSON.stringify(payload, null, 2);
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `tradenova-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      toast.success('Backup downloaded', 'JSON backup exported from IndexedDB.');
    } catch (err) {
      setDbError(getErrorMessage(err));
    } finally {
      setIsExporting(false);
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setDbError(null);
    setIsImporting(true);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as DatabaseBackupPayload;
      await importBackupJson(parsed);
      toast.success('Backup restored', 'Business profile, shops, and master data restored.');
    } catch (err) {
      setDbError(getErrorMessage(err, 'Failed to restore backup file. Ensure it is valid TradeNova ERP JSON.'));
    } finally {
      setIsImporting(false);
    }
  };

  const handleReset = async () => {
    setIsResetting(true);
    try {
      await resetAllData();
      setResetDialogOpen(false);
      toast.info('Local database cleared', 'All browser IndexedDB records have been reset.');
    } catch (err) {
      toast.error('Reset failed', getErrorMessage(err));
      setResetDialogOpen(false);
    } finally {
      setIsResetting(false);
    }
  };

  const tabs: { id: SettingsTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
    { id: 'business', label: 'Business Profile', icon: Building2 },
    { id: 'invoice_templates', label: 'Invoice & Print', icon: FileText },
    { id: 'cloud', label: 'Cloud & Firebase', icon: Cloud },
    { id: 'database', label: 'Database & Desktop', icon: Database },
    { id: 'account', label: 'Account & Theme', icon: Shield },
  ];

  return (
    <div className="max-w-5xl space-y-6">
      <div>
        <h2 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-50">
          Settings
        </h2>
        <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
          Manage business configuration, IndexedDB storage, backups, and administrator security.
        </p>
      </div>

      {/* Interactive Tabs */}
      <div className="flex items-center gap-1 overflow-x-auto rounded-lg bg-slate-200/70 dark:bg-slate-800/80 p-1 w-fit max-w-full">
        {tabs.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`inline-flex items-center gap-2 rounded-md px-3.5 py-2 text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
              tab === id
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Icon className="h-4 w-4" />
            {label}
          </button>
        ))}
      </div>

      {tab === 'business' && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50">
                Business profile
              </h3>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Configured during onboarding and used across all modules.
              </p>
            </div>
            <button
              type="button"
              onClick={openSetupWizard}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 px-4 py-2 text-sm font-medium text-white cursor-pointer whitespace-nowrap"
            >
              <SlidersHorizontal className="h-4 w-4" />
              Edit in setup wizard
            </button>
          </div>

          <dl className="mt-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-5 text-sm">
            {[
              { label: 'Legal name', value: businessProfile?.legalName },
              { label: 'Trade name', value: businessProfile?.tradeName },
              { label: 'Business type', value: businessProfile?.businessType },
              { label: 'GSTIN', value: businessProfile?.gstin || 'Not provided', mono: true },
              { label: 'PAN', value: businessProfile?.pan || 'Not provided', mono: true },
              { label: 'Currency', value: 'INR (₹)' },
              { label: 'Phone', value: businessProfile?.phone, mono: true },
              { label: 'Email', value: businessProfile?.email || 'Not provided' },
              { label: 'Default GST rate', value: `${businessProfile?.defaultGstRate ?? 18}%`, mono: true },
              { label: 'Invoice prefix', value: businessProfile?.invoicePrefix || 'TN', mono: true },
              { label: 'Default credit terms', value: `${businessProfile?.defaultPaymentTermsDays ?? 15} days`, mono: true },
              {
                label: 'Location',
                value: [businessProfile?.city, businessProfile?.state, businessProfile?.pincode]
                  .filter(Boolean)
                  .join(', '),
              },
            ].map((item) => (
              <div key={item.label}>
                <dt className="text-xs text-slate-500 dark:text-slate-400">{item.label}</dt>
                <dd
                  className={`mt-1 font-medium text-slate-900 dark:text-slate-100 ${
                    item.mono ? 'font-mono tabular-nums' : ''
                  }`}
                >
                  {item.value || '—'}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      )}

      {tab === 'invoice_templates' && <InvoiceSettingsPanel />}

      {tab === 'cloud' && <FirebaseSettingsPanel />}

      {tab === 'database' && (
        <div className="space-y-6">
          {dbError && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-sm text-red-700 dark:text-red-300"
            >
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{dbError}</span>
            </div>
          )}

          {/* Active adapter summary */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50">
              Active local database
            </h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Live record counts read directly from the browser storage adapter.
            </p>

            <dl className="mt-5 grid grid-cols-2 sm:grid-cols-4 gap-4 border-t border-slate-200 dark:border-slate-800 pt-5 text-sm">
              <div>
                <dt className="text-xs text-slate-500 dark:text-slate-400">Active engine</dt>
                <dd className="mt-1 font-semibold text-slate-900 dark:text-slate-100">
                  {dbStats?.storageEngine ?? 'IndexedDB'}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500 dark:text-slate-400">Schema version</dt>
                <dd className="mt-1 font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                  v{dbStats?.schemaVersion ?? 1}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500 dark:text-slate-400">Outbox queue</dt>
                <dd className="mt-1 font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                  {dbStats?.pendingSyncCount ?? 0} pending
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500 dark:text-slate-400">Last updated</dt>
                <dd className="mt-1 text-xs font-medium tabular-nums text-slate-900 dark:text-slate-100">
                  {formatDateTime(dbStats?.lastUpdatedAt ?? undefined)}
                </dd>
              </div>
            </dl>

            <div className="mt-5 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 gap-3 border-t border-slate-100 dark:border-slate-800 pt-4 text-xs">
              {[
                { label: 'Admin users', count: dbStats?.usersCount ?? 0 },
                { label: 'Shops', count: dbStats?.shopsCount ?? 0 },
                { label: 'Products', count: dbStats?.productsCount ?? 0 },
                { label: 'Customers', count: dbStats?.customersCount ?? 0 },
                { label: 'Suppliers', count: dbStats?.suppliersCount ?? 0 },
                { label: 'Sales invoices', count: dbStats?.invoicesCount ?? 0 },
                { label: 'Sales returns', count: dbStats?.salesReturnsCount ?? 0 },
                { label: 'Customer ledger', count: dbStats?.ledgerEntriesCount ?? 0 },
                { label: 'Purchases', count: dbStats?.purchasesCount ?? 0 },
                { label: 'Purchase returns', count: dbStats?.purchaseReturnsCount ?? 0 },
                { label: 'Supplier ledger', count: dbStats?.supplierLedgerCount ?? 0 },
                { label: 'Stock movements', count: dbStats?.stockMovementsCount ?? 0 },
                { label: 'Stock batches', count: dbStats?.stockBatchesCount ?? 0 },
                { label: 'Transfers', count: dbStats?.stockTransfersCount ?? 0 },
                { label: 'Payment vouchers', count: dbStats?.paymentVouchersCount ?? 0 },
              ].map((stat) => (
                <div key={stat.label} className="rounded-lg bg-slate-50 dark:bg-slate-950 p-3">
                  <p className="text-slate-500 dark:text-slate-400">{stat.label}</p>
                  <p className="mt-1 font-mono text-base font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {stat.count}
                  </p>
                </div>
              ))}
            </div>

            <div className="mt-4 text-xs text-slate-500 dark:text-slate-400">
              Last JSON backup:{' '}
              <strong className="text-slate-800 dark:text-slate-200 tabular-nums">
                {lastBackupAt ? new Date(lastBackupAt).toLocaleString('en-IN') : 'Never exported'}
              </strong>
            </div>

            <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-slate-200 dark:border-slate-800 pt-5">
              <button
                type="button"
                onClick={handleExportBackup}
                disabled={isExporting || !hasUserPermission('manage_backups')}
                className="inline-flex items-center gap-2 rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 px-4 py-2 text-sm font-medium text-white cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
              >
                <Download className="h-4 w-4" />
                {isExporting ? 'Exporting...' : 'Export JSON backup'}
              </button>

              <input
                ref={fileInputRef}
                type="file"
                accept="application/json,.json"
                onChange={handleImportFile}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={isImporting || !hasUserPermission('manage_backups')}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
              >
                <Upload className="h-4 w-4" />
                {isImporting ? 'Restoring...' : 'Restore JSON backup'}
              </button>

              <button
                type="button"
                onClick={() => setResetDialogOpen(true)}
                disabled={!hasUserPermission('manage_backups')}
                className="inline-flex items-center gap-2 rounded-lg border border-red-200 dark:border-red-900/60 bg-white dark:bg-slate-900 px-4 py-2 text-sm font-medium text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed sm:ml-auto"
              >
                <Trash2 className="h-4 w-4" />
                Reset local database
              </button>
            </div>
          </div>

          {/* Future Architecture Blueprint */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50">
              Electron SQLite &amp; Firebase sync architecture
            </h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              Runtime detected: <strong className="text-slate-800 dark:text-slate-200">{runtime.platform}</strong>
              {' · '}
              Active adapter: <strong className="text-slate-800 dark:text-slate-200">{runtime.activeDatabaseAdapter}</strong>
              {' · '}
              Electron bridge: <strong className="text-slate-800 dark:text-slate-200">{runtime.electronBridgeDetected ? 'Connected (native SQLite)' : 'Not present (browser IndexedDB)'}</strong>
              {' · '}
              Cloud sync: <strong className="text-slate-800 dark:text-slate-200">{firebaseConfig ? operatingMode.replace(/_/g, ' ') : 'Disabled (Local Only Mode)'}</strong>
            </p>
            <p className="mt-3 text-sm text-slate-600 dark:text-slate-400">
              Every UI screen reads and writes exclusively through <code className="font-mono text-xs bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">DatabaseAdapter</code>.
              In browser mode it runs on IndexedDB; inside the Electron Windows desktop build it automatically
              switches to native SQLite via the hardened IPC preload bridge in <code className="font-mono text-xs bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">electron/</code> with zero Firebase dependency.
            </p>
            <ul className="mt-4 space-y-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-4 font-mono text-xs text-slate-700 dark:text-slate-300 overflow-x-auto">
              {SQLITE_MIGRATION_BLUEPRINT.map((tableDef) => (
                <li key={tableDef} className="whitespace-nowrap">
                  {tableDef}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {tab === 'account' && (
        <div className="space-y-6">
          {/* Theme */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50">
              Appearance
            </h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Choose Light, Dark, or follow your operating system theme.
            </p>
            <div className="mt-4 inline-flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-800 p-1">
              {(
                [
                  { id: 'light', label: 'Light', icon: Sun },
                  { id: 'dark', label: 'Dark', icon: Moon },
                  { id: 'system', label: 'System', icon: Monitor },
                ] as { id: ThemeMode; label: string; icon: React.ComponentType<{ className?: string }> }[]
              ).map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setThemeMode(id)}
                  className={`inline-flex items-center gap-2 rounded-md px-4 py-2 text-sm font-medium transition-colors cursor-pointer ${
                    themeMode === id
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Admin Profile */}
          <form
            onSubmit={handleSaveProfile}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4"
          >
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50">
              Administrator profile
            </h3>
            {profileError && (
              <p role="alert" className="text-sm text-red-600 dark:text-red-400">
                {profileError}
              </p>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Full name
                </label>
                <input
                  type="text"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Email
                </label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Phone
                </label>
                <input
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm tabular-nums focus:border-blue-600 focus:outline-none"
                />
              </div>
            </div>
            <div>
              <button
                type="submit"
                disabled={isSavingProfile}
                className="rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 px-4 py-2 text-sm font-medium text-white cursor-pointer disabled:opacity-60"
              >
                {isSavingProfile ? 'Saving...' : 'Save profile'}
              </button>
            </div>
          </form>

          {/* Change password */}
          <form
            onSubmit={handleChangePassword}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4"
          >
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50">
              Change password
            </h3>
            {passwordError && (
              <p role="alert" className="text-sm text-red-600 dark:text-red-400">
                {passwordError}
              </p>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Current password
                </label>
                <input
                  type="password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                  New password
                </label>
                <input
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Min. 8 characters"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Confirm new password
                </label>
                <input
                  type="password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                />
              </div>
            </div>
            <div>
              <button
                type="submit"
                disabled={isSavingPassword}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-2 text-sm font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer disabled:opacity-60"
              >
                {isSavingPassword ? 'Updating...' : 'Update password'}
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmDialog
        isOpen={resetDialogOpen}
        onClose={() => setResetDialogOpen(false)}
        onConfirm={handleReset}
        title="Reset local IndexedDB database?"
        message="This will permanently erase all saved admin accounts, business profile details, shops, products, customers, and suppliers from this browser. Export a JSON backup first if you want to keep your records."
        confirmLabel="Erase all local data"
        isSubmitting={isResetting}
      />
    </div>
  );
}
