import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Cloud,
  CloudOff,
  Loader2,
  RefreshCw,
  Settings2,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { useApp } from '@/src/contexts/AppContext';
import { useToast } from '@/src/components/ui/ToastProvider';
import { FirebaseSetupWizard } from '@/src/components/cloud/FirebaseSetupWizard';
import { validateFirebaseConfig } from '@/src/lib/syncEngine';
import { getErrorMessage } from '@/src/lib/format';
import type { FirebaseClientConfig } from '@/src/types/erp';

export function FirebaseSettingsPanel() {
  const {
    operatingMode,
    firebaseConfig,
    firebaseStatus,
    firebaseStatusMessage,
    cloudUser,
    dbStats,
    hasUserPermission,
    saveFirebaseConfig,
    clearFirebaseConfig,
    verifyFirebaseConnection,
    signOutCloudAccount,
    setActiveModule,
  } = useApp();
  const toast = useToast();

  const canManage = hasUserPermission('manage_backups');
  const [wizardOpen, setWizardOpen] = useState(false);

  const [form, setForm] = useState<FirebaseClientConfig>(() => ({
    apiKey: firebaseConfig?.apiKey ?? '',
    authDomain: firebaseConfig?.authDomain ?? '',
    projectId: firebaseConfig?.projectId ?? '',
    storageBucket: firebaseConfig?.storageBucket ?? '',
    messagingSenderId: firebaseConfig?.messagingSenderId ?? '',
    appId: firebaseConfig?.appId ?? '',
    databaseId: firebaseConfig?.databaseId ?? '(default)',
    useEmulators: firebaseConfig?.useEmulators ?? false,
  }));
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string; latencyMs: number } | null>(null);

  const validation = useMemo(() => validateFirebaseConfig(form), [form]);
  const hasAnyInput = Boolean(
    form.apiKey.trim() || form.authDomain.trim() || form.projectId.trim() || form.appId.trim()
  );

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validation.valid) {
      toast.error('Invalid configuration', validation.errors[0] || 'Check the required Firebase fields.');
      return;
    }
    setSaving(true);
    try {
      await saveFirebaseConfig(form);
      toast.success('Firebase config saved', 'Cloud synchronization is now ready to verify and link.');
    } catch (err) {
      toast.error('Save failed', getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    try {
      const res = await verifyFirebaseConnection(hasAnyInput && validation.valid ? form : undefined);
      setTestResult(res);
      if (res.ok) {
        toast.success('Connection reachable', res.message);
      } else {
        toast.info('Local Only Mode', res.message);
      }
    } catch (err) {
      const msg = getErrorMessage(err);
      setTestResult({ ok: false, message: msg, latencyMs: 0 });
      toast.error('Connection failed', msg);
    } finally {
      setTesting(false);
    }
  };

  const handleReturnLocal = async () => {
    setClearing(true);
    try {
      if (cloudUser) {
        await signOutCloudAccount();
      }
      await clearFirebaseConfig();
      setForm({
        apiKey: '',
        authDomain: '',
        projectId: '',
        storageBucket: '',
        messagingSenderId: '',
        appId: '',
        databaseId: '(default)',
        useEmulators: false,
      });
      setTestResult(null);
      toast.info('Switched to Local Only Mode', 'Firebase configuration cleared. All local data is preserved.');
    } catch (err) {
      toast.error('Failed to disconnect', getErrorMessage(err));
    } finally {
      setClearing(false);
    }
  };

  const modeLabel =
    operatingMode === 'cloud_connected'
      ? 'Cloud Connected'
      : operatingMode === 'offline_pending'
        ? 'Offline / Pending Sync'
        : 'Local Only Mode';

  return (
    <div className="space-y-6">
      {/* Status overview */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              {operatingMode === 'cloud_connected' ? (
                <Cloud className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <CloudOff className="h-5 w-5 text-slate-500 dark:text-slate-400" />
              )}
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50">
                Optional Cloud Sync &amp; Firebase
              </h3>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              No Firebase environment variables are required to install, build, preview, or run
              TradeNova ERP. Billing, inventory, Khata, accounting, reports, PDF generation, and
              printing work completely offline in <strong>Local Only Mode</strong> using{' '}
              <strong>{dbStats?.storageEngine ?? 'IndexedDB'}</strong>.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setWizardOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 px-3.5 py-2 text-xs font-medium text-white cursor-pointer"
            >
              <Settings2 className="h-3.5 w-3.5" />
              Open Setup Wizard
            </button>
            <button
              type="button"
              onClick={() => setActiveModule('cloud_sync')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              Open Sync Center
            </button>
          </div>
        </div>

        <dl className="grid grid-cols-1 sm:grid-cols-3 gap-4 border-t border-slate-200 dark:border-slate-800 pt-4 text-xs">
          <div>
            <dt className="text-slate-500 dark:text-slate-400">Operating mode</dt>
            <dd className="mt-1 font-semibold text-slate-900 dark:text-slate-100">{modeLabel}</dd>
          </div>
          <div>
            <dt className="text-slate-500 dark:text-slate-400">Local storage engine</dt>
            <dd className="mt-1 font-semibold text-slate-900 dark:text-slate-100">
              {dbStats?.storageEngine ?? 'IndexedDB'}
            </dd>
          </div>
          <div>
            <dt className="text-slate-500 dark:text-slate-400">Cloud account</dt>
            <dd className="mt-1 font-medium text-slate-900 dark:text-slate-100">
              {cloudUser ? cloudUser.email : 'Disabled (local only)'}
            </dd>
          </div>
        </dl>

        <p className="text-xs text-slate-500 dark:text-slate-400">{firebaseStatusMessage}</p>
      </div>

      {/* Direct Admin Settings form */}
      <form
        onSubmit={handleSave}
        className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4"
      >
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50">
              Configure Firebase project (optional)
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Leave blank to keep TradeNova ERP in Local Only Mode. Never enter service-account JSON
              or private keys here.
            </p>
          </div>
          <span
            className={`text-xs font-medium shrink-0 ${
              firebaseStatus === 'connected'
                ? 'text-emerald-700 dark:text-emerald-400'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            {firebaseConfig ? 'Configured' : 'Not configured'}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
          <label className="block space-y-1">
            <span className="font-medium text-slate-700 dark:text-slate-300">API Key</span>
            <input
              type="text"
              disabled={!canManage}
              value={form.apiKey}
              onChange={(e) => setForm({ ...form, apiKey: e.target.value })}
              placeholder="Public Firebase Web API key"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono text-slate-900 dark:text-slate-100 focus:border-blue-600 focus:outline-none disabled:opacity-60"
            />
          </label>
          <label className="block space-y-1">
            <span className="font-medium text-slate-700 dark:text-slate-300">Project ID</span>
            <input
              type="text"
              disabled={!canManage}
              value={form.projectId}
              onChange={(e) => setForm({ ...form, projectId: e.target.value })}
              placeholder="your-firebase-project-id"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono text-slate-900 dark:text-slate-100 focus:border-blue-600 focus:outline-none disabled:opacity-60"
            />
          </label>
          <label className="block space-y-1">
            <span className="font-medium text-slate-700 dark:text-slate-300">Auth Domain</span>
            <input
              type="text"
              disabled={!canManage}
              value={form.authDomain}
              onChange={(e) => setForm({ ...form, authDomain: e.target.value })}
              placeholder="your-project.firebaseapp.com"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono text-slate-900 dark:text-slate-100 focus:border-blue-600 focus:outline-none disabled:opacity-60"
            />
          </label>
          <label className="block space-y-1">
            <span className="font-medium text-slate-700 dark:text-slate-300">App ID</span>
            <input
              type="text"
              disabled={!canManage}
              value={form.appId}
              onChange={(e) => setForm({ ...form, appId: e.target.value })}
              placeholder="1:000000000000:web:..."
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono text-slate-900 dark:text-slate-100 focus:border-blue-600 focus:outline-none disabled:opacity-60"
            />
          </label>
          <label className="block space-y-1">
            <span className="font-medium text-slate-700 dark:text-slate-300">
              Storage Bucket (optional)
            </span>
            <input
              type="text"
              disabled={!canManage}
              value={form.storageBucket ?? ''}
              onChange={(e) => setForm({ ...form, storageBucket: e.target.value })}
              placeholder="your-project.firebasestorage.app"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono text-slate-900 dark:text-slate-100 focus:border-blue-600 focus:outline-none disabled:opacity-60"
            />
          </label>
          <label className="block space-y-1">
            <span className="font-medium text-slate-700 dark:text-slate-300">Database ID</span>
            <input
              type="text"
              disabled={!canManage}
              value={form.databaseId ?? '(default)'}
              onChange={(e) => setForm({ ...form, databaseId: e.target.value })}
              placeholder="(default)"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono text-slate-900 dark:text-slate-100 focus:border-blue-600 focus:outline-none disabled:opacity-60"
            />
          </label>
        </div>

        <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 cursor-pointer">
          <input
            type="checkbox"
            disabled={!canManage}
            checked={Boolean(form.useEmulators)}
            onChange={(e) => setForm({ ...form, useEmulators: e.target.checked })}
            className="rounded border-slate-300 dark:border-slate-600"
          />
          Use local Firebase Emulator Suite (Auth 9099, Firestore 8080, Storage 9199)
        </label>

        {hasAnyInput && !validation.valid && (
          <div className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 p-3 text-xs text-red-700 dark:text-red-300 space-y-1">
            {validation.errors.map((err) => (
              <div key={err} className="flex items-start gap-1.5">
                <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                <span>{err}</span>
              </div>
            ))}
          </div>
        )}

        {testResult && (
          <div
            className={`rounded-lg border p-3 text-xs flex items-start gap-2 ${
              testResult.ok
                ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300'
                : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 text-slate-700 dark:text-slate-300'
            }`}
          >
            {testResult.ok ? (
              <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
            ) : (
              <ShieldCheck className="h-4 w-4 shrink-0 mt-0.5" />
            )}
            <span>
              {testResult.message}
              {testResult.latencyMs > 0 ? ` (${testResult.latencyMs} ms)` : ''}
            </span>
          </div>
        )}

        {!canManage && (
          <p className="text-xs text-amber-700 dark:text-amber-400">
            Only administrators with backup/cloud permission can modify Firebase settings.
          </p>
        )}

        <div className="flex flex-wrap items-center gap-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
          <button
            type="submit"
            disabled={!canManage || !validation.valid || saving}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 disabled:opacity-50 px-4 py-2 text-xs font-medium text-white cursor-pointer"
          >
            {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Save Firebase Config
          </button>
          <button
            type="button"
            disabled={testing}
            onClick={() => void handleTest()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer disabled:opacity-50"
          >
            {testing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
            Verify Connection
          </button>
          {(firebaseConfig || cloudUser) && canManage && (
            <button
              type="button"
              disabled={clearing}
              onClick={() => void handleReturnLocal()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 dark:border-red-900/60 px-3.5 py-2 text-xs font-medium text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer sm:ml-auto disabled:opacity-50"
            >
              {clearing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
              Disable Cloud &amp; Use Local Only
            </button>
          )}
        </div>
      </form>

      {wizardOpen && <FirebaseSetupWizard onClose={() => setWizardOpen(false)} />}
    </div>
  );
}
