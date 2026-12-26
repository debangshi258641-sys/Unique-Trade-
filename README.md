# TradeNova ERP

**TradeNova ERP** is a wholesale billing, inventory, accounting, and multi-shop management application designed for Indian wholesale businesses (`INR ₹`, GST & Non-GST invoicing, Light & Dark Mode).

It operates in **Local Only Mode** by default with **zero required cloud credentials**:
- **Web Browser**: Uses persistent **IndexedDB** storage.
- **Windows Desktop (Electron)**: Uses native **SQLite (`better-sqlite3`)** with WAL mode, foreign keys, atomic transactions, and full offline operation.
- **Optional Firebase Cloud Sync**: Disabled by default. Can be configured later from **Settings → Cloud & Firebase** when cross-device sync or cloud backup is desired.

## Core Modules
- **Billing Engine**: GST & Non-GST invoices, HSN summary, CGST/SGST/IGST split, inclusive/exclusive tax pricing, carton/box/packet/piece unit conversions, freight/packing/round-off, partial payments, draft save, invoice cancellation reversals, and sales returns (Credit Notes).
- **Purchases & Stock**: Purchase invoices, duplicate supplier invoice detection, Weighted Average Cost (WAC), batch & expiry tracking, stock adjustments, damaged stock, inter-shop stock transfers, and purchase returns (Debit Notes).
- **Customer & Supplier Khata**: Automatic ledger postings, credit limits, payment due dates, aging analysis, receipts, payments, journal vouchers, and expense/income accounting.
- **PDF, Print & WhatsApp**: GST Tax Invoice, Non-GST Bill, Bill of Supply, Quotation, Proforma, Purchase Invoice, Credit/Debit Notes, Receipts, Delivery Challans, UPI QR codes, thermal & A4 print layouts.
- **Reports & Profit & Loss**: Database-driven analytics, sales/purchase/profit trends, GST summary, Excel/CSV/PDF exports.
- **Security & Multi-Shop**: Role-Based Access Control (RBAC), custom roles, approvals queue, login/security audit trail, and shop-level scoping.

## Quick Start (Web Development)
```bash
npm install
npm run dev
```

## Verification Commands
```bash
npm run typecheck
npm run test
npm run build
```

## Building the Windows `.exe` Installer
Windows desktop dependencies (`electron`, `electron-builder`, `better-sqlite3`) are isolated in `electron/package.desktop.json` so browser builds never pull native C++ binaries.

On a **Windows 10/11 (x64)** machine:
1. Run `BUILD-WINDOWS.bat` from the project root.
2. Collect the installer from `release\TradeNova-ERP-Setup.exe`.

See:
- `electron/ELECTRON_BUILD.md` — Manual build commands & architecture
- `WINDOWS_INSTALLATION_GUIDE.md` — End-user installation, data migration & upgrades
- `TROUBLESHOOTING.md` — Native module rebuilds, logs, SmartScreen & backup recovery

> **Build Environment Note**: The installer `release/TradeNova-ERP-Setup.exe` must be generated on a Windows host (or Windows CI runner). It is **not** pre-compiled inside Linux browser sandboxes.
