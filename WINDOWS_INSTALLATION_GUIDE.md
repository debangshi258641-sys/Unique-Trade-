# TradeNova ERP — Windows Installation & Migration Guide

## System Requirements
- **Operating System**: Windows 10 (64-bit) or Windows 11 (64-bit)
- **Processor**: Dual-core x64 processor or better
- **Memory**: 4 GB RAM minimum (8 GB recommended for large catalogs/reports)
- **Disk Space**: 500 MB free space for application files, plus space for database backups
- **Internet**: Not required for Local Only Mode (only needed for optional WhatsApp links or optional Firebase Cloud Sync)

## Installing TradeNova ERP
1. Download or copy **`TradeNova-ERP-Setup.exe`** produced by `BUILD-WINDOWS.bat` on your Windows build PC.
2. Double-click **`TradeNova-ERP-Setup.exe`**.
   - **Unsigned Installer Prompt**: If the installer was built without an EV/OV Windows code-signing certificate, Windows SmartScreen may show *"Windows protected your PC"*. Click **More info → Run anyway** only if you built or received the installer from a trusted source.
3. In the assisted setup wizard:
   - Choose your preferred installation folder (per-user install, no Administrator privileges required).
   - Keep **Create Desktop Shortcut** and **Start Menu Shortcut** checked if desired.
4. Click **Install**, then **Finish** to launch **TradeNova ERP**.

## First Launch & Local Database Location
- On first launch, TradeNova ERP automatically creates its local SQLite database inside your Windows user data folder:
  ```
  %APPDATA%\tradenova-erp\tradenova-erp.sqlite3
  ```
- Complete the **Business Setup Wizard** and create your Admin account.
- Zero Firebase configuration is required — all billing, stock, Khata, PDF, and reporting features work offline immediately.

## Migrating Data from the Browser Version
1. Open the browser version of TradeNova ERP.
2. Go to **Settings → Database & Desktop → Export JSON Backup** and save the `.json` file.
3. Launch **TradeNova ERP Desktop** on Windows.
4. Go to **Settings → Database & Desktop → Restore JSON Backup** and select the exported `.json` file.
5. All business profile details, shops, products, customers, suppliers, invoices, purchases, returns, stock movements, batches, transfers, ledgers, vouchers, accounting entries, custom roles, and logs are restored atomically into SQLite.

## Upgrading & Uninstalling
- **Upgrading**: Run the newer `TradeNova-ERP-Setup.exe` directly over your existing installation. Your SQLite database under `%APPDATA%\tradenova-erp\` is preserved.
- **Uninstalling**: Open **Windows Settings → Apps → Installed apps → TradeNova ERP → Uninstall**. The uninstaller sets `deleteAppDataOnUninstall: false`, so your business database and backups remain safely intact on disk. Always export a JSON backup before reinstalling Windows or changing computers.

## Optional Windows Code Signing
To remove SmartScreen warnings for commercial distribution, configure an OV or EV code-signing certificate using environment variables on your Windows build machine or CI runner:
- `CSC_LINK`: Path or base64 content of your `.pfx` certificate
- `CSC_KEY_PASSWORD`: Certificate password

Do **not** commit `.pfx` certificates or passwords into source control.
