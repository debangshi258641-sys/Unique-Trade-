import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  CloudOff,
  DatabaseBackup,
  HardDrive,
  Laptop,
  Loader2,
  RefreshCw,
  RotateCcw,
  Settings2,
  ShieldAlert,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { useApp } from '@/src/contexts/AppContext';
import { useToast } from '@/src/components/ui/ToastProvider';
import { FirebaseSetupWizard } from '@/src/components/cloud/FirebaseSetupWizard';
import { buildDeviceInvoicePrefix, isDeviceOfflineExpired } from '@/src/lib/syncEngine';
import { formatDateTime, getErrorMessage } from '@/src/lib/format';
import type { CloudBackupMetadata, SyncConflictRecord, SyncConflictResolutionAction } from '@/src/types/erp';

type CloudTab = 'overview' | 'queue' | 'conflicts' | 'devices' | 'backups';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function CloudSyncView() {
  const {
    isOnline,
    operatingMode,
    localDeviceId,
    firebaseConfig,
    firebaseStatus,
    firebaseStatusMessage,
    cloudUser,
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
    shops,
    hasUserPermission,
    triggerManualSync,
    retryFailedSyncOperations,
    signOutCloudAccount,
    clearFirebaseConfig,
    resolveSyncConflict,
    registerCurrentDevice,
    revokeDevice,
    createCloudBackup,
    executeCloudRestore,
    updateBackupSchedule,
  } = useApp();
  const { showToast } = useToast();

  const canManage = hasUserPermission('manage_backups');
  const [activeTab, setActiveTab] = useState<CloudTab>('overview');
  const [wizardOpen, setWizardOpen] = useState(false);

  // Device registration form
  const [devName, setDevName] = useState('Billing Counter 1');
  const [devShopId, setDevShopId] = useState(shops[0]?.id ?? 'all');
  const [devPrefix, setDevPrefix] = useState('D01');
  const [devMaxDays, setDevMaxDays] = useState(7);
  const [devBusy, setDevBusy] = useState(false);

  // Backup notes
  const [backupNotes, setBackupNotes] = useState('');
  const [backupBusy, setBackupBusy] = useState(false);

  // Restore preview modal
  const [restorePreview, setRestorePreview] = useState<CloudBackupMetadata | null>(null);
  const [restoring, setRestoring] = useState(false);

  // Conflict resolution modal
  const [selectedConflict, setSelectedConflict] = useState<SyncConflictRecord | null>(null);
  const [resolutionNotes, setResolutionNotes] = useState('');
  const [resolving, setResolving] = useState(false);

  const syncedCount = syncOperations.filter((op) => op.syncStatus === 'synced').length;

  const modeLabel =
    operatingMode === 'cloud_connected'
      ? 'Cloud Connected'
      : operatingMode === 'offline_pending'
        ? 'Offline / Pending Sync'
        : 'Local-Only Mode';

  const handleManualSync = async () => {
    try {
      const res = await triggerManualSync();
      if (res.skippedReason) {
        showToast('info', res.skippedReason);
      } else {
        showToast(
          res.failedCount > 0 ? 'error' : 'success',
          `Synced ${res.syncedCount} operation(s)${res.failedCount > 0 ? `, ${res.failedCount} failed (queued safely).` : '.'}`
        );
      }
    } catch (err) {
      showToast('error', getErrorMessage(err, 'Sync failed.'));
    }
  };

  const handleRetryFailed = async () => {
    try {
      const res = await retryFailedSyncOperations();
      showToast(
        res.failedCount > 0 ? 'error' : 'success',
        `Retried failed queue: ${res.syncedCount} synced, ${res.failedCount} still failing.`
      );
    } catch (err) {
      showToast('error', getErrorMessage(err, 'Retry failed.'));
    }
  };

  const handleDisconnectCloud = async () => {
    try {
      if (cloudUser) {
        await signOutCloudAccount();
      } else {
        await clearFirebaseConfig();
      }
      showToast('info', 'Cloud account disconnected. Local records remain intact.');
    } catch (err) {
      showToast('error', getErrorMessage(err, 'Could not disconnect cloud account.'));
    }
  };

  const handleRegisterDevice = async (e: React.FormEvent) => {
    e.preventDefault();
    setDevBusy(true);
    try {
      await registerCurrentDevice({
        deviceName: devName,
        assignedShopId: devShopId,
        offlineAuthMaxDays: devMaxDays,
        invoicePrefixCode: devPrefix,
      });
      showToast('success', 'Current device registered for collision-safe billing.');
    } catch (err) {
      showToast('error', getErrorMessage(err, 'Failed to register device.'));
    } finally {
      setDevBusy(false);
    }
  };

  const handleRevokeDevice = async (deviceId: string) => {
    try {
      await revokeDevice(deviceId);
      showToast('warning', 'Device marked revoked. Applies on next reconnect if offline.');
    } catch (err) {
      showToast('error', getErrorMessage(err, 'Failed to revoke device.'));
    }
  };

  const handleCreateBackup = async () => {
    setBackupBusy(true);
    try {
      const meta = await createCloudBackup('manual', backupNotes || 'Manual Cloud Sync Center backup');
      setBackupNotes('');
      showToast(
        'success',
        meta.status === 'verified'
          ? `Verified cloud backup uploaded (${meta.recordCount} records).`
          : `Local snapshot saved (${meta.recordCount} records, checksum ${meta.checksumSha256}).`
      );
    } catch (err) {
      showToast('error', getErrorMessage(err, 'Backup creation failed.'));
    } finally {
      setBackupBusy(false);
    }
  };

  const handleConfirmRestore = async () => {
    if (!restorePreview) return;
    setRestoring(true);
    try {
      const result = await executeCloudRestore(restorePreview.id);
      setRestorePreview(null);
      showToast(
        'success',
        `Restored ${result.restoredRecords} records. Automatic safety backup ${result.safetyBackupId} created first.`
      );
    } catch (err) {
      showToast('error', getErrorMessage(err, 'Restore failed.'));
    } finally {
      setRestoring(false);
    }
  };

  const handleResolveConflict = async (action: SyncConflictResolutionAction) => {
    if (!selectedConflict) return;
    setResolving(true);
    try {
      await resolveSyncConflict(selectedConflict.id, action, resolutionNotes);
      setSelectedConflict(null);
      setResolutionNotes('');
      showToast('success', 'Conflict resolved and recorded in audit logs.');
    } catch (err) {
      showToast('error', getErrorMessage(err, 'Could not resolve conflict.'));
    } finally {
      setResolving(false);
    }
  };

  const tabs: { id: CloudTab; label: string; count?: number }[] = [
    { id: 'overview', label: 'Sync Dashboard' },
    { id: 'queue', label: 'Queue & Logs', count: pendingSyncOpsCount + failedSyncOpsCount },
    { id: 'conflicts', label: 'Conflicts', count: openConflictsCount },
    { id: 'devices', label: 'Devices', count: devices.length },
    { id: 'backups', label: 'Backups & Restore', count: backupMetadataList.length },
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="font-display text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Cloud Sync Center
          </h2>
          <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
            Optional Firebase Cloud Sync, offline outbox queue, conflict resolution, device registry &amp; backups
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={isSyncing}
            onClick={() => void handleManualSync()}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-700 hover:bg-blue-800 disabled:opacity-50 px-3.5 py-2 text-xs font-medium text-white cursor-pointer"
          >
            {isSyncing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
            Sync Now
          </button>
          <button
            type="button"
            onClick={() => setWizardOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            <Settings2 className="h-3.5 w-3.5" />
            Configure Firebase
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-1 overflow-x-auto border-b border-slate-200 dark:border-slate-800">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`inline-flex items-center gap-1.5 whitespace-nowrap border-b-2 px-3.5 py-2.5 text-xs font-medium transition-colors cursor-pointer ${
              activeTab === tab.id
                ? 'border-blue-700 dark:border-blue-500 text-blue-700 dark:text-blue-400'
                : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            <span>{tab.label}</span>
            {typeof tab.count === 'number' && tab.count > 0 && (
              <span className="tabular-nums text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                ({tab.count})
              </span>
            )}
          </button>
        ))}
      </div>

      {/* OVERVIEW TAB */}
      {activeTab === 'overview' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
              <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                <span>Operating Mode</span>
                {operatingMode === 'cloud_connected' ? (
                  <Cloud className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                ) : (
                  <CloudOff className="h-4 w-4 text-slate-400" />
                )}
              </div>
              <p className="mt-2 text-base font-semibold text-slate-900 dark:text-slate-100">
                {modeLabel}
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1">
                {isOnline ? (
                  <>
                    <Wifi className="h-3.5 w-3.5 text-emerald-600" /> Online
                  </>
                ) : (
                  <>
                    <WifiOff className="h-3.5 w-3.5 text-amber-600" /> Offline
                  </>
                )}
              </p>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
              <p className="text-xs text-slate-500 dark:text-slate-400">Pending Outbox</p>
              <p className="mt-2 text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                {pendingSyncOpsCount}
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {syncedCount} synced · {failedSyncOpsCount} failed
              </p>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
              <p className="text-xs text-slate-500 dark:text-slate-400">Open Conflicts</p>
              <p
                className={`mt-2 text-2xl font-semibold tabular-nums ${
                  openConflictsCount > 0
                    ? 'text-red-600 dark:text-red-400'
                    : 'text-slate-900 dark:text-slate-100'
                }`}
              >
                {openConflictsCount}
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Financial docs never auto-overwrite
              </p>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
              <p className="text-xs text-slate-500 dark:text-slate-400">Backups &amp; Devices</p>
              <p className="mt-2 text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                {backupMetadataList.length}
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {devices.filter((d) => d.status === 'active').length} active device(s)
              </p>
            </div>
          </div>

          {/* Connection status detail panel */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
              <div className="space-y-1">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Firebase Project &amp; Authentication Status
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-400">{firebaseStatusMessage}</p>
              </div>
              <span
                className={`text-xs font-medium ${
                  firebaseStatus === 'connected'
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {firebaseStatus === 'connected'
                  ? 'Connected'
                  : firebaseStatus === 'unconfigured'
                    ? 'Not Configured'
                    : 'Standby / Offline'}
              </span>
            </div>

            <dl className="grid grid-cols-1 sm:grid-cols-3 gap-4 border-t border-slate-100 dark:border-slate-800 pt-4 text-xs">
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Project ID</dt>
                <dd className="mt-1 font-mono text-slate-900 dark:text-slate-100">
                  {firebaseConfig?.projectId || 'Local-Only (IndexedDB)'}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Cloud Account</dt>
                <dd className="mt-1 text-slate-900 dark:text-slate-100">
                  {cloudUser ? `${cloudUser.email} (${cloudUser.emailVerified ? 'Verified' : 'Unverified'})` : 'Not signed in'}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Last Cloud Sync</dt>
                <dd className="mt-1 tabular-nums text-slate-900 dark:text-slate-100">
                  {lastCloudSyncAt ? formatDateTime(lastCloudSyncAt) : 'Never synced yet'}
                </dd>
              </div>
            </dl>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              {failedSyncOpsCount > 0 && (
                <button
                  type="button"
                  disabled={isSyncing}
                  onClick={() => void handleRetryFailed()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/30 px-3 py-1.5 text-xs font-medium text-amber-800 dark:text-amber-300 cursor-pointer"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Retry Failed Operations ({failedSyncOpsCount})
                </button>
              )}
              {(firebaseConfig || cloudUser) && canManage && (
                <button
                  type="button"
                  onClick={() => void handleDisconnectCloud()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  {cloudUser ? 'Sign Out Cloud Account' : 'Disconnect Cloud Account'}
                </button>
              )}
            </div>
          </div>

          {/* Honest architecture & browser limitation note */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 p-4 text-xs text-slate-600 dark:text-slate-400 space-y-1.5">
            <p className="font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
              <HardDrive className="h-3.5 w-3.5 text-blue-700 dark:text-blue-400" />
              Offline-First Storage &amp; Browser Limitations
            </p>
            <ul className="list-disc pl-5 space-y-1">
              <li>All billing, stock, and khata records commit locally to IndexedDB first — zero blank screens or blocking when offline or unconfigured.</li>
              <li>Browser-scheduled backups run only while the TradeNova tab is open. Deploy Cloud Scheduler + Cloud Functions for unattended off-hours backups.</li>
              <li>Revoking a staff account or device takes effect on disconnected terminals only when they next reconnect.</li>
              <li>Hard-reloading the app completely offline requires PWA service worker caching or the future Windows Electron build.</li>
            </ul>
          </div>
        </div>
      )}

      {/* QUEUE & LOGS TAB */}
      {activeTab === 'queue' && (
        <div className="space-y-6">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-5 py-3.5">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Persistent Sync Outbox ({syncOperations.length})
              </h3>
              {failedSyncOpsCount > 0 && (
                <button
                  type="button"
                  onClick={() => void handleRetryFailed()}
                  className="text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline cursor-pointer"
                >
                  Retry failed ({failedSyncOpsCount})
                </button>
              )}
            </div>
            {syncOperations.length === 0 ? (
              <p className="px-5 py-8 text-center text-xs text-slate-500">
                No queued operations yet. Create or update products, invoices, purchases, or vouchers to see them queued here.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">Entity</th>
                      <th className="px-4 py-2.5 font-medium">Summary</th>
                      <th className="px-4 py-2.5 font-medium">Op</th>
                      <th className="px-4 py-2.5 font-medium">Status</th>
                      <th className="px-4 py-2.5 font-medium text-right">Retries</th>
                      <th className="px-4 py-2.5 font-medium">Queued At</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {syncOperations.slice(0, 100).map((op) => (
                      <tr key={op.operationId} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="px-4 py-2.5 font-mono text-slate-700 dark:text-slate-300">
                          {op.entityType}
                        </td>
                        <td className="px-4 py-2.5 text-slate-900 dark:text-slate-100 max-w-xs truncate">
                          {op.payloadSummary || op.recordId}
                          {op.lastError && (
                            <span className="block text-[11px] text-red-600 dark:text-red-400 truncate">
                              {op.lastError}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 uppercase text-slate-600 dark:text-slate-400">
                          {op.operationType}
                        </td>
                        <td
                          className={`px-4 py-2.5 font-medium ${
                            op.syncStatus === 'synced'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : op.syncStatus === 'failed'
                                ? 'text-red-600 dark:text-red-400'
                                : 'text-amber-700 dark:text-amber-400'
                          }`}
                        >
                          {op.syncStatus}
                        </td>
                        <td className="px-4 py-2.5 text-right tabular-nums text-slate-600 dark:text-slate-400">
                          {op.retryCount}
                        </td>
                        <td className="px-4 py-2.5 tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                          {formatDateTime(op.localTimestamp)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="border-b border-slate-200 dark:border-slate-800 px-5 py-3.5">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Recent Sync Activity Logs ({syncLogs.length})
              </h3>
            </div>
            {syncLogs.length === 0 ? (
              <p className="px-5 py-6 text-center text-xs text-slate-500">No sync events recorded yet.</p>
            ) : (
              <ul className="divide-y divide-slate-100 dark:divide-slate-800 text-xs max-h-80 overflow-y-auto">
                {syncLogs.slice(0, 80).map((log) => (
                  <li key={log.id} className="px-5 py-3 flex items-start justify-between gap-4">
                    <div>
                      <span
                        className={`font-semibold uppercase mr-2 ${
                          log.level === 'error'
                            ? 'text-red-600 dark:text-red-400'
                            : log.level === 'warning'
                              ? 'text-amber-700 dark:text-amber-400'
                              : 'text-blue-700 dark:text-blue-400'
                        }`}
                      >
                        {log.level}
                      </span>
                      <span className="text-slate-900 dark:text-slate-100">{log.message}</span>
                      {log.details && (
                        <span className="block mt-0.5 text-slate-500 dark:text-slate-400 font-mono">
                          {log.details}
                        </span>
                      )}
                    </div>
                    <span className="shrink-0 tabular-nums text-slate-400 whitespace-nowrap">
                      {formatDateTime(log.timestamp)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {/* CONFLICTS TAB */}
      {activeTab === 'conflicts' && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="border-b border-slate-200 dark:border-slate-800 px-5 py-3.5">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Sync Conflict Center ({syncConflicts.length})
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Finalized financial records never use silent last-write-wins overwrites. Resolve discrepancies explicitly with audit notes.
            </p>
          </div>
          {syncConflicts.length === 0 ? (
            <div className="px-5 py-10 text-center space-y-2">
              <CheckCircle2 className="h-6 w-6 text-emerald-600 dark:text-emerald-400 mx-auto" />
              <p className="text-sm font-medium text-slate-800 dark:text-slate-200">No sync conflicts</p>
              <p className="text-xs text-slate-500">All local and cloud records are clean.</p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {syncConflicts.map((c) => (
                <div key={c.id} className="p-5 space-y-2.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      {c.isImmutableFinancial ? (
                        <ShieldAlert className="h-4 w-4 text-red-600 dark:text-red-400" />
                      ) : (
                        <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                      )}
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        {c.referenceLabel}
                      </span>
                      <span className="font-mono text-slate-500">{c.category}</span>
                      {c.isImmutableFinancial && (
                        <span className="font-semibold text-red-600 dark:text-red-400">
                          Immutable Financial Record
                        </span>
                      )}
                    </div>
                    <span
                      className={`font-medium ${
                        c.status === 'resolved'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-red-600 dark:text-red-400'
                      }`}
                    >
                      {c.status === 'resolved' ? `Resolved (${c.resolutionAction?.replace(/_/g, ' ')})` : 'Action Required'}
                    </span>
                  </div>
                  <p className="text-slate-600 dark:text-slate-400">{c.reason}</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-lg border border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 p-3">
                    <div>
                      <span className="font-medium text-slate-500">Local (v{c.localVersion})</span>
                      <p className="mt-0.5 text-slate-800 dark:text-slate-200">{c.localSummary}</p>
                    </div>
                    <div>
                      <span className="font-medium text-slate-500">Remote (v{c.remoteVersion})</span>
                      <p className="mt-0.5 text-slate-800 dark:text-slate-200">{c.remoteSummary}</p>
                    </div>
                  </div>
                  {c.status === 'open' && canManage && (
                    <button
                      type="button"
                      onClick={() => setSelectedConflict(c)}
                      className="rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/40 px-3 py-1.5 font-medium text-blue-700 dark:text-blue-300 cursor-pointer"
                    >
                      Resolve Conflict
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* DEVICES TAB */}
      {activeTab === 'devices' && (
        <div className="space-y-6">
          {canManage && (
            <form
              onSubmit={(e) => void handleRegisterDevice(e)}
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4"
            >
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Register Current Device
                </h3>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Device ID: <code className="font-mono">{localDeviceId}</code> · Assign a unique prefix code to avoid offline invoice collisions.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <label className="block space-y-1 text-xs">
                  <span className="font-medium">Device Name</span>
                  <input
                    type="text"
                    required
                    value={devName}
                    onChange={(e) => setDevName(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 focus:border-blue-600 focus:outline-none"
                  />
                </label>
                <label className="block space-y-1 text-xs">
                  <span className="font-medium">Assigned Shop</span>
                  <select
                    value={devShopId}
                    onChange={(e) => setDevShopId(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 focus:border-blue-600 focus:outline-none"
                  >
                    {shops.length === 0 ? (
                      <option value="all">All Shops</option>
                    ) : (
                      shops.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name} ({s.code})
                        </option>
                      ))
                    )}
                  </select>
                </label>
                <label className="block space-y-1 text-xs">
                  <span className="font-medium">Prefix Code</span>
                  <input
                    type="text"
                    maxLength={6}
                    required
                    value={devPrefix}
                    onChange={(e) => setDevPrefix(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 font-mono uppercase focus:border-blue-600 focus:outline-none"
                  />
                </label>
                <label className="block space-y-1 text-xs">
                  <span className="font-medium">Offline Auth Days</span>
                  <input
                    type="number"
                    min={1}
                    max={30}
                    value={devMaxDays}
                    onChange={(e) => setDevMaxDays(Number(e.target.value) || 7)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 tabular-nums focus:border-blue-600 focus:outline-none"
                  />
                </label>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-slate-500">
                  Invoice Prefix Preview:{' '}
                  <code className="font-mono text-slate-800 dark:text-slate-200">
                    {buildDeviceInvoicePrefix('TN', devPrefix)}/2026-27/0001
                  </code>
                </p>
                <button
                  type="submit"
                  disabled={devBusy}
                  className="inline-flex items-center gap-2 rounded-lg bg-blue-700 hover:bg-blue-800 disabled:opacity-50 px-4 py-2 text-xs font-medium text-white cursor-pointer"
                >
                  {devBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Laptop className="h-3.5 w-3.5" />}
                  Register / Update Device
                </button>
              </div>
            </form>
          )}

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="border-b border-slate-200 dark:border-slate-800 px-5 py-3.5">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Registered Terminals ({devices.length})
              </h3>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Remote device revocation takes effect when an offline device next connects to Firebase.
              </p>
            </div>
            {devices.length === 0 ? (
              <p className="px-5 py-8 text-center text-xs text-slate-500">No devices registered yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">Device</th>
                      <th className="px-4 py-2.5 font-medium">Shop</th>
                      <th className="px-4 py-2.5 font-medium">Prefix</th>
                      <th className="px-4 py-2.5 font-medium">Last Sync</th>
                      <th className="px-4 py-2.5 font-medium">Status</th>
                      <th className="px-4 py-2.5 font-medium text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {devices.map((dev) => {
                      const expired = isDeviceOfflineExpired(dev);
                      return (
                        <tr key={dev.deviceId}>
                          <td className="px-4 py-2.5">
                            <p className="font-medium text-slate-900 dark:text-slate-100">
                              {dev.deviceName} {dev.isCurrentDevice ? '(This device)' : ''}
                            </p>
                            <p className="font-mono text-[11px] text-slate-400">{dev.deviceId}</p>
                          </td>
                          <td className="px-4 py-2.5 text-slate-600 dark:text-slate-400">{dev.assignedShopName}</td>
                          <td className="px-4 py-2.5 font-mono text-slate-800 dark:text-slate-200">
                            {buildDeviceInvoicePrefix('TN', dev.invoicePrefixCode)}
                          </td>
                          <td className="px-4 py-2.5 tabular-nums text-slate-500">
                            {dev.lastSyncAt ? formatDateTime(dev.lastSyncAt) : 'Never'}
                          </td>
                          <td
                            className={`px-4 py-2.5 font-medium ${
                              dev.status === 'revoked'
                                ? 'text-red-600 dark:text-red-400'
                                : expired
                                  ? 'text-amber-700 dark:text-amber-400'
                                  : 'text-emerald-700 dark:text-emerald-400'
                            }`}
                          >
                            {dev.status === 'revoked'
                              ? 'Revoked'
                              : expired
                                ? 'Offline Auth Expired'
                                : 'Active'}
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            {dev.status === 'active' && canManage && (
                              <button
                                type="button"
                                onClick={() => void handleRevokeDevice(dev.deviceId)}
                                className="text-red-600 dark:text-red-400 hover:underline font-medium cursor-pointer"
                              >
                                Revoke
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* BACKUPS & RESTORE TAB */}
      {activeTab === 'backups' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Manual Cloud / Snapshot Backup
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Generates a verified JSON snapshot with integrity checksum. Uploads to Firebase Storage when configured and signed in; otherwise stores safely locally.
              </p>
              <input
                type="text"
                value={backupNotes}
                onChange={(e) => setBackupNotes(e.target.value)}
                placeholder="Optional backup note (e.g. Month-end FY closing)"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs focus:border-blue-600 focus:outline-none"
              />
              <button
                type="button"
                disabled={!canManage || backupBusy}
                onClick={() => void handleCreateBackup()}
                className="inline-flex items-center gap-2 rounded-lg bg-blue-700 hover:bg-blue-800 disabled:opacity-50 px-4 py-2 text-xs font-medium text-white cursor-pointer"
              >
                {backupBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <DatabaseBackup className="h-3.5 w-3.5" />}
                Create Backup Snapshot
              </button>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Backup Schedule Preferences
              </h3>
              <p className="text-xs text-amber-700 dark:text-amber-400">
                Browser scheduling runs only while TradeNova ERP is open. For unattended backups, configure Cloud Scheduler with Cloud Functions.
              </p>
              <label className="flex items-center gap-2 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!canManage}
                  checked={backupSchedule.enabled}
                  onChange={(e) => updateBackupSchedule({ ...backupSchedule, enabled: e.target.checked })}
                />
                Enable automatic browser-session backups
              </label>
              <div className="grid grid-cols-2 gap-3 text-xs">
                <label className="block space-y-1">
                  <span className="font-medium">Frequency</span>
                  <select
                    disabled={!canManage}
                    value={backupSchedule.frequency}
                    onChange={(e) =>
                      updateBackupSchedule({
                        ...backupSchedule,
                        frequency: e.target.value === 'weekly' ? 'weekly' : 'daily',
                      })
                    }
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5"
                  >
                    <option value="daily">Daily</option>
                    <option value="weekly">Weekly</option>
                  </select>
                </label>
                <label className="block space-y-1">
                  <span className="font-medium">Retention Count</span>
                  <input
                    type="number"
                    min={1}
                    max={50}
                    disabled={!canManage}
                    value={backupSchedule.retentionCount}
                    onChange={(e) =>
                      updateBackupSchedule({
                        ...backupSchedule,
                        retentionCount: Math.max(1, Math.min(50, Number(e.target.value) || 7)),
                      })
                    }
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 tabular-nums"
                  />
                </label>
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="border-b border-slate-200 dark:border-slate-800 px-5 py-3.5">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Backup History ({backupMetadataList.length})
              </h3>
            </div>
            {backupMetadataList.length === 0 ? (
              <p className="px-5 py-8 text-center text-xs text-slate-500">
                No backup snapshots created yet.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">Created</th>
                      <th className="px-4 py-2.5 font-medium">Type</th>
                      <th className="px-4 py-2.5 font-medium text-right">Records</th>
                      <th className="px-4 py-2.5 font-medium text-right">Size</th>
                      <th className="px-4 py-2.5 font-medium">Checksum</th>
                      <th className="px-4 py-2.5 font-medium">Status</th>
                      <th className="px-4 py-2.5 font-medium text-right">Restore</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {backupMetadataList.map((b) => (
                      <tr key={b.id}>
                        <td className="px-4 py-2.5 tabular-nums whitespace-nowrap text-slate-700 dark:text-slate-300">
                          {formatDateTime(b.createdAt)}
                          {b.notes && <span className="block text-[11px] text-slate-400">{b.notes}</span>}
                        </td>
                        <td className="px-4 py-2.5 capitalize text-slate-600 dark:text-slate-400">
                          {b.backupType.replace(/_/g, ' ')}
                        </td>
                        <td className="px-4 py-2.5 text-right tabular-nums">{b.recordCount}</td>
                        <td className="px-4 py-2.5 text-right tabular-nums">{formatBytes(b.sizeBytes)}</td>
                        <td className="px-4 py-2.5 font-mono text-[11px] text-slate-500">
                          {b.checksumSha256}
                        </td>
                        <td
                          className={`px-4 py-2.5 font-medium ${
                            b.status === 'verified'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : b.status === 'failed'
                                ? 'text-red-600 dark:text-red-400'
                                : 'text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          {b.status === 'verified' ? 'Cloud Verified' : b.status === 'local_snapshot' ? 'Local Snapshot' : 'Failed'}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          {b.snapshotJson && canManage && (
                            <button
                              type="button"
                              onClick={() => setRestorePreview(b)}
                              className="text-blue-700 dark:text-blue-400 hover:underline font-medium cursor-pointer"
                            >
                              Preview Restore
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Restore Preview Modal */}
      {restorePreview && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
            <div className="flex items-start justify-between">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Restore Backup Preview
              </h3>
              <button
                type="button"
                onClick={() => setRestorePreview(null)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <dl className="space-y-1.5 text-xs">
              <div className="flex justify-between">
                <dt className="text-slate-500">Backup ID</dt>
                <dd className="font-mono">{restorePreview.id}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-500">Created At</dt>
                <dd className="tabular-nums">{formatDateTime(restorePreview.createdAt)}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-500">Total Records</dt>
                <dd className="tabular-nums font-medium">{restorePreview.recordCount}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-500">Integrity Checksum</dt>
                <dd className="font-mono">{restorePreview.checksumSha256}</dd>
              </div>
            </dl>
            <div className="rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 p-3 text-xs text-amber-800 dark:text-amber-300">
              TradeNova will automatically create a <strong>pre-restore safety backup</strong> of your current database before restoring and verifying this checksum.
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRestorePreview(null)}
                className="rounded-lg border border-slate-200 dark:border-slate-700 px-3.5 py-2 text-xs font-medium cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={restoring}
                onClick={() => void handleConfirmRestore()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-amber-700 hover:bg-amber-800 disabled:opacity-50 px-4 py-2 text-xs font-medium text-white cursor-pointer"
              >
                {restoring && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Create Safety Backup &amp; Restore
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Conflict Resolution Modal */}
      {selectedConflict && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-lg rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
            <div className="flex items-start justify-between">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Resolve Conflict — {selectedConflict.referenceLabel}
              </h3>
              <button
                type="button"
                onClick={() => setSelectedConflict(null)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400">{selectedConflict.reason}</p>
            <textarea
              rows={3}
              value={resolutionNotes}
              onChange={(e) => setResolutionNotes(e.target.value)}
              placeholder="Document the audit reason for this resolution..."
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs focus:border-blue-600 focus:outline-none"
            />
            <div className="flex flex-wrap justify-end gap-2">
              {!selectedConflict.isImmutableFinancial ? (
                <>
                  <button
                    type="button"
                    disabled={resolving}
                    onClick={() => void handleResolveConflict('keep_local')}
                    className="rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-medium cursor-pointer"
                  >
                    Keep Local
                  </button>
                  <button
                    type="button"
                    disabled={resolving}
                    onClick={() => void handleResolveConflict('accept_remote')}
                    className="rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-medium cursor-pointer"
                  >
                    Accept Remote
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={resolving}
                    onClick={() => void handleResolveConflict('renumbered_invoice')}
                    className="rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/40 px-3 py-1.5 text-xs font-medium text-blue-700 dark:text-blue-300 cursor-pointer"
                  >
                    Renumber Invoice
                  </button>
                  <button
                    type="button"
                    disabled={resolving}
                    onClick={() => void handleResolveConflict('reconciled_reversal')}
                    className="rounded-lg bg-blue-700 hover:bg-blue-800 px-3.5 py-1.5 text-xs font-medium text-white cursor-pointer"
                  >
                    Mark Reconciled / Reversal
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {wizardOpen && <FirebaseSetupWizard onClose={() => setWizardOpen(false)} />}
    </div>
  );
}
