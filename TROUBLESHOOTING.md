# TradeNova ERP — Troubleshooting Guide

## 1. Native SQLite (`better-sqlite3`) Build or ABI Mismatch Errors
**Symptom**: `NODE_MODULE_VERSION mismatch` or `Could not locate the bindings file` when launching Electron.

**Fix**:
1. Install Windows C++ prerequisites if prebuilt binaries are unavailable for your Node/Electron version:
   - **Python 3** (added to PATH)
   - **Visual Studio Build Tools** with the *"Desktop development with C++"* workload
2. Rebuild `better-sqlite3` for Electron's ABI:
   ```bash
   npm run rebuild:native
   ```
3. Or run `BUILD-WINDOWS.bat` from the root folder to execute all steps cleanly.

## 2. Startup Diagnostic Screen or Log File Location
If TradeNova ERP fails to initialize SQLite or cannot locate `dist/index.html`, it displays a visible dark diagnostic window instead of a blank screen and appends full stack details to:
```
%APPDATA%\tradenova-erp\startup-error.log
```
Check the newest entry in that file for the exact error message and path.

## 3. Blank Screen in Packaged Desktop App
- Verify the frontend was built with **relative asset paths**:
  ```bash
  npx vite build --base=./
  ```
- Confirm `dist/index.html` and `dist-electron/main.js` exist before running `electron-builder`.
- Do **not** launch packaged builds expecting `http://localhost:3000`.

## 4. Windows SmartScreen Warning on Install
If `TradeNova-ERP-Setup.exe` was built without `CSC_LINK` / `CSC_KEY_PASSWORD` code-signing credentials, Windows Defender SmartScreen will show *"Windows protected your PC"*.
- Click **More info → Run anyway** for self-built/internal installers.
- For public customer distribution, sign the installer with an OV or EV Windows code-signing certificate.

## 5. Missing `electron` or `better-sqlite3` Commands
Those packages are intentionally kept out of root `package.json` so web previews remain lightweight. Install them for desktop packaging with:
```bash
npm install --no-save electron@^35.0.0 electron-builder@^25.1.8 better-sqlite3@^11.8.1 @types/better-sqlite3@^7.6.12
```

## 6. Database Integrity Check & Backup Recovery
- Run an integrity check inside the desktop app or via IPC (`db:validateIntegrity`), which executes SQLite `PRAGMA integrity_check` and `PRAGMA foreign_key_check`.
- Always close TradeNova ERP cleanly before copying `%APPDATA%\tradenova-erp\tradenova-erp.sqlite3` manually (WAL mode also uses `.sqlite3-wal` and `.sqlite3-shm` companion files while open).
- Prefer **Settings → Database & Desktop → Export JSON Backup** for portable, cross-device backups and browser-to-desktop migrations.

## 7. Automated SQLite Test Fails on Older Node.js
`scripts/test_phase10_sqlite.ts` runs real SQLite integration tests using Node.js 22's built-in `node:sqlite` (`DatabaseSync`). Ensure you are running **Node.js 22+** when executing `npm run test`.
