@echo off
setlocal enabledelayedexpansion

echo ============================================================================
echo   TradeNova ERP v1.0.0 - Windows x64 Production Installer Builder
echo ============================================================================
echo.

where node >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Node.js is not installed or not in PATH.
  echo Please install Node.js 20 LTS or 22 LTS from https://nodejs.org/
  exit /b 1
)

where npm >nul 2>&1
if errorlevel 1 (
  echo [ERROR] npm is not installed or not in PATH.
  exit /b 1
)

for /f "tokens=*" %%v in ('node -v') do set NODE_VER=%%v
echo [OK] Detected Node.js %NODE_VER%
echo.

echo [1/6] Installing web dependencies...
call npm install
if errorlevel 1 (
  echo [ERROR] Failed to install root web dependencies.
  exit /b 1
)

echo.
echo [2/6] Installing isolated Electron + SQLite desktop dependencies...
call npm install --no-save electron@^35.0.0 electron-builder@^25.1.8 better-sqlite3@^11.8.1 @types/better-sqlite3@^7.6.12
if errorlevel 1 (
  echo [ERROR] Failed to install Electron desktop dependencies.
  echo Ensure Python 3 and Visual Studio C++ Build Tools are installed if building better-sqlite3 from source.
  exit /b 1
)

echo.
echo [3/6] Rebuilding native better-sqlite3 module for Electron ABI...
call npx electron-builder install-app-deps
if errorlevel 1 (
  echo [ERROR] Failed to rebuild better-sqlite3 for Electron.
  echo See TROUBLESHOOTING.md for native module rebuild steps.
  exit /b 1
)

echo.
echo [4/6] Running TypeScript checks and automated test suites...
call npm run typecheck
if errorlevel 1 (
  echo [ERROR] TypeScript typecheck failed. Fix errors before packaging.
  exit /b 1
)

call npm run test
if errorlevel 1 (
  echo [ERROR] Automated tests failed. Installer build aborted.
  exit /b 1
)

echo.
echo [5/6] Building production frontend (--base=./) and Electron main process...
call npx vite build --base=./
if errorlevel 1 (
  echo [ERROR] Vite production build failed.
  exit /b 1
)

call npx tsc -p electron/tsconfig.electron.json
if errorlevel 1 (
  echo [ERROR] Electron TypeScript compilation failed.
  exit /b 1
)

echo.
echo [6/6] Packaging Windows NSIS installer...
call npx electron-builder --config electron/electron-builder.yml --win nsis
if errorlevel 1 (
  echo [ERROR] electron-builder failed to package the Windows installer.
  exit /b 1
)

echo.
echo ============================================================================
echo   SUCCESS! Installer created at:
echo   release\TradeNova-ERP-Setup.exe
echo ============================================================================
echo.
echo Note: Unless CSC_LINK and CSC_KEY_PASSWORD were provided, the installer is
echo unsigned and Windows SmartScreen may prompt "More info -> Run anyway".
echo.
endlocal
