import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DB_IPC_CHANNELS, isAllowedIpcChannel } from './ipcChannels';
import { NativeSqliteService } from './sqliteService';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const isDev = process.env.NODE_ENV === 'development' || !app.isPackaged;
const APP_USER_MODEL_ID = 'com.tradenova.erp';
let mainWindow: BrowserWindow | null = null;
let sqliteService: NativeSqliteService | null = null;
let diagnosticShown = false;

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getStartupLogPath(): string {
  try {
    return path.join(app.getPath('userData'), 'startup-error.log');
  } catch {
    return path.join(process.cwd(), 'tradenova-startup-error.log');
  }
}

function writeStartupLog(context: string, err: unknown): string {
  const logPath = getStartupLogPath();
  const detail = err instanceof Error ? `${err.name}: ${err.message}\n${err.stack ?? ''}` : String(err);
  const entry = `[${new Date().toISOString()}] [${context}]\n${detail}\n\n`;
  try {
    fs.mkdirSync(path.dirname(logPath), { recursive: true });
    fs.appendFileSync(logPath, entry, 'utf8');
  } catch {
    // Ignore filesystem errors during fatal crash reporting
  }
  return logPath;
}

function resolveAppIcon(): string | undefined {
  const candidates = [
    path.join(__dirname, '..', 'electron', 'assets', 'icon.ico'),
    path.join(process.resourcesPath ?? '', 'icon.ico'),
    path.join(__dirname, '..', 'electron', 'assets', 'icon-512.png'),
  ];
  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

function buildDiagnosticHtml(title: string, message: string, logPath: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>TradeNova ERP — Startup Diagnostic</title>
<style>
  body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #0f172a; color: #f8fafc; display: flex; align-items: center; justify-content: center; min-height: 100vh; padding: 24px; box-sizing: border-box; }
  .card { max-width: 680px; width: 100%; background: #1e293b; border: 1px solid #334155; border-radius: 14px; padding: 28px; box-shadow: 0 20px 50px rgba(0,0,0,0.45); }
  h1 { margin: 0 0 10px; font-size: 20px; color: #f8fafc; }
  p { margin: 0 0 14px; font-size: 14px; line-height: 1.55; color: #cbd5e1; }
  pre { margin: 14px 0; padding: 14px; border-radius: 10px; background: #0f172a; border: 1px solid #334155; color: #fca5a5; font-size: 12px; white-space: pre-wrap; word-break: break-word; max-height: 220px; overflow: auto; }
  .meta { font-size: 12px; color: #94a3b8; margin-top: 12px; }
  .badge { display: inline-block; background: #1d4ed8; color: #fff; font-size: 11px; font-weight: 600; padding: 3px 9px; border-radius: 6px; margin-bottom: 12px; letter-spacing: 0.04em; text-transform: uppercase; }
</style>
</head>
<body>
  <div class="card">
    <span class="badge">TradeNova ERP Diagnostic</span>
    <h1>${escapeHtml(title)}</h1>
    <p>TradeNova ERP could not finish starting normally. Your local database files have not been deleted.</p>
    <pre>${escapeHtml(message)}</pre>
    <p class="meta"><strong>Diagnostic Log:</strong> ${escapeHtml(logPath)}</p>
    <p class="meta">Please share this message with support or review <strong>TROUBLESHOOTING.md</strong>. Common causes: missing native SQLite module rebuild for Electron, missing <code>dist/index.html</code> build output, or file permissions in the app data folder.</p>
  </div>
</body>
</html>`;
}

function showDiagnosticWindow(title: string, detail: string, logPath: string): void {
  if (diagnosticShown && mainWindow && !mainWindow.isDestroyed()) {
    const html = buildDiagnosticHtml(title, detail, logPath);
    void mainWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    mainWindow.show();
    return;
  }
  diagnosticShown = true;
  const diagWindow = new BrowserWindow({
    width: 780,
    height: 540,
    title: 'TradeNova ERP — Startup Error',
    icon: resolveAppIcon(),
    backgroundColor: '#0f172a',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  const html = buildDiagnosticHtml(title, detail, logPath);
  void diagWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
}

// Enforce Windows AppUserModelId for proper taskbar grouping and icon association
if (process.platform === 'win32') {
  app.setAppUserModelId(APP_USER_MODEL_ID);
}

process.on('uncaughtException', (err) => {
  const logPath = writeStartupLog('uncaughtException', err);
  if (app.isReady() && !diagnosticShown) {
    showDiagnosticWindow('Unexpected Application Error', err.message || String(err), logPath);
  }
});

process.on('unhandledRejection', (reason) => {
  writeStartupLog('unhandledRejection', reason);
});

// Enforce single running desktop instance to prevent concurrent SQLite lock contention
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

function registerIpcHandlers(service: NativeSqliteService): void {
  for (const channel of DB_IPC_CHANNELS) {
    ipcMain.handle(channel, async (_event, payload?: unknown) => {
      if (!isAllowedIpcChannel(channel)) {
        throw new Error(`Unauthorized IPC channel: ${channel}`);
      }
      return service.dispatch(channel, payload);
    });
  }

  ipcMain.handle('app:getInfo', () => ({
    appVersion: app.getVersion(),
    appId: APP_USER_MODEL_ID,
    platform: process.platform,
    arch: process.arch,
    electronVersion: process.versions.electron,
    userDataPath: app.getPath('userData'),
    startupLogPath: getStartupLogPath(),
  }));

  ipcMain.handle('app:getDatabaseInfo', () => service.getDatabaseInfo());

  ipcMain.handle('app:printCurrent', async (event, options?: { silent?: boolean; deviceName?: string }) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) return { ok: false, error: 'Active window not found.' };
    return new Promise((resolve) => {
      win.webContents.print(
        {
          silent: Boolean(options?.silent),
          printBackground: true,
          deviceName: options?.deviceName,
        },
        (success, failureReason) => {
          resolve({ ok: success, error: success ? undefined : failureReason });
        }
      );
    });
  });

  ipcMain.handle(
    'app:savePdf',
    async (_event, args: { defaultFilename: string; base64Data: string }) => {
      const safeName = path.basename(args.defaultFilename || 'tradenova-invoice.pdf');
      const result = await dialog.showSaveDialog({
        title: 'Save PDF Document',
        defaultPath: safeName,
        filters: [{ name: 'PDF Documents', extensions: ['pdf'] }],
      });
      if (result.canceled || !result.filePath) {
        return { saved: false };
      }
      const buffer = Buffer.from(args.base64Data, 'base64');
      fs.writeFileSync(result.filePath, buffer);
      return { saved: true, filePath: result.filePath };
    }
  );

  ipcMain.handle(
    'app:saveBackupFile',
    async (_event, args: { defaultFilename: string; jsonText: string }) => {
      const safeName = path.basename(args.defaultFilename || 'tradenova-backup.json');
      const result = await dialog.showSaveDialog({
        title: 'Export TradeNova ERP Backup',
        defaultPath: safeName,
        filters: [{ name: 'JSON Backup', extensions: ['json'] }],
      });
      if (result.canceled || !result.filePath) {
        return { saved: false };
      }
      fs.writeFileSync(result.filePath, args.jsonText, 'utf8');
      return { saved: true, filePath: result.filePath };
    }
  );

  ipcMain.handle('app:openBackupFile', async () => {
    const result = await dialog.showOpenDialog({
      title: 'Restore TradeNova ERP Backup',
      properties: ['openFile'],
      filters: [{ name: 'JSON Backup', extensions: ['json'] }],
    });
    if (result.canceled || result.filePaths.length === 0) {
      return { canceled: true };
    }
    const filePath = result.filePaths[0];
    const jsonText = fs.readFileSync(filePath, 'utf8');
    return { canceled: false, jsonText, filePath };
  });
}

function createMainWindow(): void {
  const preloadPath = path.join(__dirname, 'preload.js');
  if (!fs.existsSync(preloadPath)) {
    const err = new Error(`Missing Electron preload script: ${preloadPath}`);
    const logPath = writeStartupLog('missing-preload', err);
    showDiagnosticWindow('Preload Script Missing', err.message, logPath);
    return;
  }

  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    title: 'TradeNova ERP',
    icon: resolveAppIcon(),
    backgroundColor: '#0f172a',
    show: false,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });

  // Prevent silent black screens if the renderer fails to load
  mainWindow.webContents.on(
    'did-fail-load',
    (_event, errorCode, errorDescription, validatedURL) => {
      if (errorCode === -3) return; // Ignore aborted navigation
      const detail = `Failed to load UI (${errorCode}: ${errorDescription})\nURL: ${validatedURL}`;
      const logPath = writeStartupLog('did-fail-load', detail);
      showDiagnosticWindow('Failed to Load Application Interface', detail, logPath);
    }
  );

  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    const detail = `Renderer process exited unexpectedly (reason: ${details.reason}, exitCode: ${details.exitCode}).`;
    const logPath = writeStartupLog('render-process-gone', detail);
    showDiagnosticWindow('Interface Process Stopped', detail, logPath);
  });

  // Restrict external navigation strictly to HTTPS URLs opened in the OS browser
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'https:') {
        void shell.openExternal(url);
      }
    } catch {
      // Ignore malformed URLs
    }
    return { action: 'deny' };
  });

  // Block unintended navigation away from the local desktop bundle
  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    if (isDev && targetUrl.startsWith('http://localhost:3000')) {
      return;
    }
    if (targetUrl.startsWith('file://') || targetUrl.startsWith('data:text/html')) {
      return;
    }
    event.preventDefault();
  });

  if (isDev) {
    void mainWindow.loadURL('http://localhost:3000');
  } else {
    const indexHtmlPath = path.join(__dirname, '..', 'dist', 'index.html');
    if (!fs.existsSync(indexHtmlPath)) {
      const err = new Error(
        `Built frontend bundle not found at: ${indexHtmlPath}\nRun "npx vite build --base=./" before launching or packaging.`
      );
      const logPath = writeStartupLog('missing-dist-index', err);
      showDiagnosticWindow('Frontend Build Missing', err.message, logPath);
      return;
    }
    void mainWindow.loadFile(indexHtmlPath);
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(() => {
  try {
    sqliteService = new NativeSqliteService(app.getPath('userData'));
    sqliteService.initialize();
    registerIpcHandlers(sqliteService);
    createMainWindow();
  } catch (err) {
    const logPath = writeStartupLog('startup-sqlite-init', err);
    const message = err instanceof Error ? err.message : String(err);
    showDiagnosticWindow('Database Initialization Failed', message, logPath);
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
    }
  });
});

app.on('window-all-closed', () => {
  sqliteService?.close();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('before-quit', () => {
  sqliteService?.close();
});
