import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  APP_IPC_CHANNELS,
  DB_IPC_CHANNELS,
  isAllowedIpcChannel,
} from '../electron/ipcChannels';
import {
  SQLITE_DDL_STATEMENTS,
  SQLITE_PRAGMAS,
  SQLITE_SCHEMA_VERSION,
  SQLITE_TABLE_NAMES,
} from '../electron/sqliteSchema';
import { ElectronSQLiteAdapter } from '../src/db/electronSqliteAdapter';
import {
  getFirebaseInstances,
  loadEnvFirebaseConfig,
  loadStoredFirebaseConfig,
} from '../src/lib/firebaseService';
import { computeOperatingMode, validateFirebaseConfig } from '../src/lib/syncEngine';

let passed = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  await fn();
  passed += 1;
  console.log(`  PASS: ${name}`);
}

console.log('Running Phase 9 Optional Firebase & Electron SQLite Architecture Tests...');

await test('1. Missing Firebase env vars return null cleanly and start in Local Only Mode', () => {
  assert.equal(loadEnvFirebaseConfig(), null);
  assert.equal(loadStoredFirebaseConfig(), null);
  assert.equal(getFirebaseInstances(null), null);
  assert.equal(
    computeOperatingMode({
      firebaseConfigured: false,
      cloudAuthenticated: false,
      isOnline: true,
      pendingOpsCount: 0,
    }),
    'local_only'
  );
});

await test('2. .env.example leaves all optional Firebase variables empty with no fake keys', () => {
  const envPath = path.resolve(process.cwd(), '.env.example');
  const content = fs.readFileSync(envPath, 'utf8');
  assert.match(content, /^VITE_FIREBASE_API_KEY=""$/m);
  assert.match(content, /^VITE_FIREBASE_AUTH_DOMAIN=""$/m);
  assert.match(content, /^VITE_FIREBASE_PROJECT_ID=""$/m);
  assert.match(content, /^VITE_FIREBASE_APP_ID=""$/m);
  assert.equal(content.includes('AIzaSy'), false);
  assert.equal(validateFirebaseConfig({ apiKey: '', authDomain: '', projectId: '', appId: '' }).valid, false);
});

await test('3. IPC allowlist accepts valid db/app channels and blocks unauthorized channels', () => {
  assert.ok(DB_IPC_CHANNELS.length > 40);
  assert.ok(APP_IPC_CHANNELS.includes('app:savePdf'));
  assert.ok(isAllowedIpcChannel('db:finalizeInvoice'));
  assert.ok(isAllowedIpcChannel('db:listProducts'));
  assert.ok(isAllowedIpcChannel('app:printCurrent'));
  assert.equal(isAllowedIpcChannel('shell:exec'), false);
  assert.equal(isAllowedIpcChannel('fs:readFile'), false);
  assert.equal(isAllowedIpcChannel('child_process:spawn'), false);
  assert.equal(isAllowedIpcChannel('db:dropDatabase'), false);
});

await test('4. ElectronSQLiteAdapter routes allowlisted calls through bridge and reports SQLite engine', async () => {
  const calls: Array<{ channel: string; payload: unknown }> = [];
  const adapter = new ElectronSQLiteAdapter({
    isElectron: true,
    appVersion: '1.0.0',
    platform: 'win32',
    dbQuery: async <T,>(channel: string, payload?: unknown): Promise<T> => {
      calls.push({ channel, payload });
      if (channel === 'db:getUserCount') return 2 as T;
      if (channel === 'db:listProducts') return [] as T;
      return { ok: true } as T;
    },
  });

  assert.equal(adapter.adapterName, 'ElectronSQLiteAdapter');
  assert.equal(adapter.storageEngine, 'SQLite (Electron)');
  assert.equal(adapter.schemaVersion, SQLITE_SCHEMA_VERSION);

  await adapter.initialize();
  const count = await adapter.getUserCount();
  assert.equal(count, 2);
  await adapter.listProducts();
  assert.equal(calls[0]?.channel, 'db:initialize');
  assert.equal(calls[1]?.channel, 'db:getUserCount');
  assert.equal(calls[2]?.channel, 'db:listProducts');
});

await test('5. SQLite schema enforces WAL, foreign keys, and covers all core ERP tables', () => {
  assert.ok(SQLITE_PRAGMAS.some((p) => p.includes('journal_mode = WAL')));
  assert.ok(SQLITE_PRAGMAS.some((p) => p.includes('foreign_keys = ON')));
  const joinedDdl = SQLITE_DDL_STATEMENTS.join('\n');
  for (const table of SQLITE_TABLE_NAMES) {
    assert.ok(
      joinedDdl.includes(`CREATE TABLE IF NOT EXISTS ${table}`),
      `Missing DDL for SQLite table: ${table}`
    );
  }
  assert.ok(SQLITE_TABLE_NAMES.includes('invoices'));
  assert.ok(SQLITE_TABLE_NAMES.includes('customer_ledger'));
  assert.ok(SQLITE_TABLE_NAMES.includes('purchases'));
  assert.ok(SQLITE_TABLE_NAMES.includes('stock_movements'));
  assert.ok(SQLITE_TABLE_NAMES.includes('sync_operations'));
  assert.ok(SQLITE_TABLE_NAMES.includes('backup_metadata'));
});

await test('6. Electron main/preload enforce hardened sandbox, contextIsolation, and zero native deps in root package.json', () => {
  const pkg = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8')) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  assert.equal(pkg.dependencies?.electron, undefined);
  assert.equal(pkg.dependencies?.['better-sqlite3'], undefined);
  assert.equal(pkg.devDependencies?.electron, undefined);
  assert.equal(pkg.devDependencies?.['better-sqlite3'], undefined);

  const mainSource = fs.readFileSync(path.resolve(process.cwd(), 'electron/main.ts'), 'utf8');
  assert.ok(mainSource.includes('contextIsolation: true'));
  assert.ok(mainSource.includes('nodeIntegration: false'));
  assert.ok(mainSource.includes('sandbox: true'));
});

console.log(`\nPhase 9 test suite complete: ${passed}/6 passed.`);
