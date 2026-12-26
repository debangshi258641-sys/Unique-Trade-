# TradeNova ERP — Electron Windows Desktop Build Guide

TradeNova ERP runs with **zero Firebase configuration** in **Local Only Mode** across both web browsers (IndexedDB) and Windows Desktop (native SQLite via `better-sqlite3`).

To keep the browser preview fast and free of native C++ binaries, Electron and `better-sqlite3` dependencies are isolated in `electron/package.desktop.json` rather than root `package.json`.

## Architecture
- **Browser Preview / Web App**: Uses `IndexedDBAdapter` automatically (`src/db/indexedDbAdapter.ts`).
- **Windows Desktop (Electron)**:
  - `electron/preload.ts` exposes a hardened `window.tradenovaElectron` bridge (`contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`).
  - `src/db/index.ts` automatically selects `ElectronSQLiteAdapter`, which routes all database calls through allowlisted IPC channels (`electron/ipcChannels.ts`).
  - `electron/sqliteService.ts` executes every operation in native SQLite with WAL mode, foreign keys ON, parameterized SQL, decimal-safe integer-paise arithmetic, atomic transactions, duplicate/idempotency guards, stock reversal, WAC costing, ledger updates, audit logs, and sync outbox entries.
  - `electron/main.ts` logs startup errors to `%APPDATA%\tradenova-erp\startup-error.log` and shows a visible HTML diagnostic screen if initialization or bundle loading fails (preventing silent black screens).
- **Optional Firebase Cloud Sync**: Disabled by default. Configure later under **Settings → Cloud & Firebase** if needed.

## Branding Assets
Generated and validated inside `electron/assets/`:
- `icon-512.png` — 512×512 PNG application emblem
- `icon-256.ico` — 256×256 single-size ICO
- `icon.ico` — Multi-resolution Windows ICO (16, 32, 48, 64, 128, 256 px)

## Packaging Configuration (`electron/electron-builder.yml`)
- **App ID**: `com.tradenova.erp`
- **Product Name**: `TradeNova ERP`
- **Version**: `1.0.0`
- **Target**: Windows x64 assisted NSIS installer (`release/TradeNova-ERP-Setup.exe`)
- **Per-user install**: `perMachine: false`, `oneClick: false`, `allowToChangeInstallationDirectory: true`
- **Data preservation**: `deleteAppDataOnUninstall: false`
- **Shortcuts**: Desktop + Start Menu (`TradeNova ERP`)
- **Native unpacking**: `asarUnpack: ["node_modules/better-sqlite3/**/*"]`

## Building on Windows 10/11 (Recommended)
Run the automated script from the repository root:
```bat
BUILD-WINDOWS.bat
```

## Manual Build Commands (Windows / Windows CI)
1. Install web dependencies:
   ```bash
   npm install
   ```
2. Install isolated desktop dependencies (do not save to root `package.json`):
   ```bash
   npm install --no-save electron@^35.0.0 electron-builder@^25.1.8 better-sqlite3@^11.8.1 @types/better-sqlite3@^7.6.12
   ```
3. Rebuild `better-sqlite3` against the Electron ABI:
   ```bash
   npm run rebuild:native
   ```
4. Verify types and run all 9 test suites:
   ```bash
   npm run typecheck
   npm run test
   ```
5. Build the Vite bundle with relative asset paths (`--base=./`) and compile Electron main/preload:
   ```bash
   npm run electron:build
   ```
6. Package the Windows NSIS installer:
   ```bash
   npm run dist
   ```
   Output: `release/TradeNova-ERP-Setup.exe`.

## Optional Code Signing
No certificates or passwords are bundled in this repository. To sign the Windows installer in CI or locally, set:
- `CSC_LINK` — path to your `.pfx` certificate
- `CSC_KEY_PASSWORD` — certificate password

Unsigned installers work normally but trigger a Windows SmartScreen prompt on first launch.

## Important Linux Sandbox Note
In Linux environments without Windows or Wine, you can run `npm run typecheck`, `npm run test` (including real SQLite integration tests via Node 22 `node:sqlite`), and `npm run electron:build`. Generating the actual `release/TradeNova-ERP-Setup.exe` and rebuilding the Windows `better-sqlite3` Electron binary must be executed on a Windows x64 machine or Windows CI runner.
