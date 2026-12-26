import type { RuntimeEnvironmentInfo } from '@/src/types/erp';
import { loadStoredFirebaseConfig } from '@/src/lib/firebaseService';
import type { DatabaseAdapter } from './databaseAdapter';
import { IndexedDBAdapter } from './indexedDbAdapter';
import { ElectronSQLiteAdapter } from './electronSqliteAdapter';

let activeAdapterInstance: DatabaseAdapter | null = null;

export function detectRuntimeEnvironment(): RuntimeEnvironmentInfo {
  const electronDetected =
    typeof window !== 'undefined' && Boolean(window.tradenovaElectron?.isElectron);
  const firebaseConfigured = Boolean(loadStoredFirebaseConfig());

  return {
    platform: electronDetected ? 'electron' : 'browser',
    activeDatabaseAdapter: electronDetected ? 'electron-sqlite' : 'indexeddb',
    cloudSyncProvider: firebaseConfigured ? 'firebase' : 'none',
    electronBridgeDetected: electronDetected,
  };
}

/**
 * Factory returning the active DatabaseAdapter:
 * - Browser mode: IndexedDBAdapter (zero native dependencies required)
 * - Electron desktop mode: ElectronSQLiteAdapter over hardened IPC -> better-sqlite3
 *
 * Works identically in Local Only Mode with zero Firebase configuration.
 */
export function getDatabaseAdapter(): DatabaseAdapter {
  if (!activeAdapterInstance) {
    if (typeof window !== 'undefined' && window.tradenovaElectron?.isElectron) {
      activeAdapterInstance = new ElectronSQLiteAdapter(window.tradenovaElectron);
    } else {
      activeAdapterInstance = new IndexedDBAdapter();
    }
  }
  return activeAdapterInstance;
}

export * from './databaseAdapter';
export * from './electronSqliteAdapter';
export * from './futureAdapters';
