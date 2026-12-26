import type { SyncOutboxItem } from '@/src/types/erp';
import type { CloudSyncAdapter } from './databaseAdapter';

/**
 * Electron IPC bridge exposed via contextBridge in electron/preload.ts.
 * In Electron desktop builds, `window.tradenovaElectron` connects the UI
 * exclusively through allowlisted IPC channels to native better-sqlite3 in
 * the main process — zero Node globals leak into the renderer.
 */
export interface ElectronDatabaseInfo {
  dbPath: string;
  engine: 'SQLite (Electron)';
  walMode: boolean;
  schemaVersion: number;
  sizeBytes: number;
}

export interface ElectronBridge {
  isElectron: true;
  appVersion: string;
  platform: string;
  dbQuery: <T = unknown>(channel: string, payload?: unknown) => Promise<T>;
  getDatabaseInfo?: () => Promise<ElectronDatabaseInfo>;
  printCurrent?: (options?: { silent?: boolean; deviceName?: string }) => Promise<{ ok: boolean; error?: string }>;
  savePdf?: (defaultFilename: string, base64Data: string) => Promise<{ saved: boolean; filePath?: string }>;
  saveBackupFile?: (defaultFilename: string, jsonText: string) => Promise<{ saved: boolean; filePath?: string }>;
  openBackupFile?: () => Promise<{ canceled: boolean; jsonText?: string; filePath?: string }>;
}

declare global {
  interface Window {
    tradenovaElectron?: ElectronBridge;
  }
}

export const SQLITE_MIGRATION_BLUEPRINT = [
  'users (id, full_name, email UNIQUE, phone, role, password_hash, password_salt, version, sync_status, updated_at, is_deleted)',
  'business_profile (id, legal_name, trade_name, gstin, pan, currency, default_gst_rate, invoice_prefix, setup_completed)',
  'shops (id, name, code, manager_name, phone, gstin, city, state, is_primary, is_active, updated_at, is_deleted)',
  'products (id, sku UNIQUE, hsn_code, name, category, brand, unit, purchase_price, selling_price, mrp, gst_rate, stock_qty, reorder_level, shop_id)',
  'customers (id, name, contact_person, phone, email, gstin, customer_type, credit_limit, opening_balance, opening_balance_type, shop_id)',
  'suppliers (id, name, contact_person, phone, email, gstin, category, payment_terms_days, opening_balance, opening_balance_type, shop_id)',
  'invoices (id, invoice_number UNIQUE, idempotency_key, mode, tax_pricing_mode, status, invoice_date, financial_year, shop_id, customer_id, grand_total, amount_paid, balance_due, returned_amount)',
  'customer_ledger (id, customer_id, shop_id, invoice_id, reference_number, entry_type, entry_date, debit, credit, description)',
  'invoice_audit (id, invoice_id, invoice_number, action, actor_name, timestamp, details)',
  'sales_returns (id, return_number UNIQUE, original_invoice_id, shop_id, customer_id, return_date, total_refund_amount, total_tax_reversed)',
  'invoice_counters (id, last_sequence, updated_at)',
  'purchases (id, purchase_ref UNIQUE, idempotency_key, supplier_invoice_number, supplier_id, shop_id, mode, status, purchase_date, financial_year, grand_total, amount_paid, balance_due, returned_amount)',
  'purchase_returns (id, return_number UNIQUE, original_purchase_id, supplier_id, shop_id, return_date, total_credit_amount, total_tax_reversed)',
  'supplier_ledger (id, supplier_id, shop_id, purchase_id, reference_number, entry_type, entry_date, debit, credit, description)',
  'stock_movements (id, product_id, shop_id, movement_type, movement_date, qty_change, balance_after, unit_cost, total_value, reference_number, batch_number, actor_name)',
  'stock_batches (id, product_id, shop_id, batch_number, expiry_date, quantity, unit_cost, supplier_id, reference_number)',
  'stock_transfers (id, transfer_number UNIQUE, from_shop_id, to_shop_id, product_id, destination_product_id, quantity, unit_cost, total_value, transfer_date)',
  'payment_vouchers (id, voucher_number UNIQUE, idempotency_key, party_type, party_id, shop_id, kind, amount, payment_method, reference, voucher_date, linked_document_id, created_by)',
  'accounting_entries (id, entry_number UNIQUE, entry_kind, category, shop_id, amount, payment_method, entry_date, reference, party_or_vendor, notes, created_by)',
  'custom_roles (id, name UNIQUE, description, permissions_json, is_system, updated_at, is_deleted)',
  'security_logs (id, event_type, severity, user_id, actor_name, actor_email, module, summary, details, shop_id, timestamp)',
  'approval_requests (id, request_number UNIQUE, request_type, status, title, description, amount, shop_id, reference_number, requested_by_name, reviewed_by_name, review_notes, created_at, reviewed_at)',
  'sync_operations (operation_id PRIMARY KEY, record_id, entity_type, business_id, shop_id, device_id, user_id, operation_type, record_version, local_timestamp, retry_count, sync_status, idempotency_key UNIQUE, last_error, next_retry_at, synced_at)',
  'sync_conflicts (id PRIMARY KEY, business_id, shop_id, category, entity_type, record_id, is_immutable_financial, status, resolution_action, detected_at, resolved_at)',
  'sync_logs (id PRIMARY KEY, level, action, message, details, timestamp)',
  'devices (device_id PRIMARY KEY, business_id, device_name, assigned_shop_id, assigned_user_id, invoice_prefix_code, status, offline_auth_max_days, registered_at, last_active_at, last_sync_at)',
  'backup_metadata (id PRIMARY KEY, business_id, storage_path, checksum_sha256, schema_version, size_bytes, record_count, backup_type, status, created_at, created_by_name)',
  'sync_outbox (id, entity_type, entity_id, operation, timestamp, synced, attempts, last_error)',
];

/**
 * Phase 3 stub for Firebase Cloud Synchronization.
 * Intentionally unconfigured in Phase 1 offline browser preview.
 */
export class FirebaseSyncAdapterStub implements CloudSyncAdapter {
  readonly providerName = 'Firebase Firestore Sync (Planned — Phase 3)';
  readonly isConfigured = false;

  async pushPendingChanges(_items: SyncOutboxItem[]): Promise<{ syncedIds: string[]; errors: string[] }> {
    throw new Error(
      'Firebase cloud sync is not configured in Phase 1. All records are persisted locally in IndexedDB and queued in the sync outbox.'
    );
  }

  async pullRemoteChanges(_sinceIso: string | null): Promise<{ appliedCount: number; conflicts: number }> {
    throw new Error(
      'Firebase cloud sync is not configured in Phase 1. Connect a Firebase project in Phase 3 to enable cross-device sync.'
    );
  }
}
