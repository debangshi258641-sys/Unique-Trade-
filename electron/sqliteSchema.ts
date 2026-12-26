/**
 * Native SQLite schema for TradeNova ERP Electron Desktop Edition.
 * Uses WAL journal mode, foreign key enforcement, and a JSON payload column
 * alongside indexed relational columns so every IndexedDB record round-trips
 * losslessly while enabling fast SQL filtering and atomic transactions.
 *
 * Pure TypeScript so Node tsx tests can verify schema completeness.
 */

export const SQLITE_SCHEMA_VERSION = 7;

export const SQLITE_PRAGMAS = [
  'PRAGMA journal_mode = WAL;',
  'PRAGMA synchronous = NORMAL;',
  'PRAGMA foreign_keys = ON;',
  'PRAGMA busy_timeout = 5000;',
] as const;

export const SQLITE_TABLE_NAMES = [
  'schema_meta',
  'users',
  'business_profile',
  'shops',
  'products',
  'customers',
  'suppliers',
  'invoices',
  'customer_ledger',
  'invoice_audit',
  'sales_returns',
  'invoice_counters',
  'purchases',
  'purchase_returns',
  'supplier_ledger',
  'stock_movements',
  'stock_batches',
  'stock_transfers',
  'payment_vouchers',
  'accounting_entries',
  'custom_roles',
  'security_logs',
  'approval_requests',
  'sync_operations',
  'sync_conflicts',
  'sync_logs',
  'devices',
  'backup_metadata',
  'sync_outbox',
] as const;

export const SQLITE_DDL_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS schema_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT UNIQUE NOT NULL,
    role TEXT NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 1,
    is_deleted INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    payload_json TEXT NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS business_profile (
    id TEXT PRIMARY KEY,
    setup_completed INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    payload_json TEXT NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS shops (
    id TEXT PRIMARY KEY,
    code TEXT NOT NULL,
    is_primary INTEGER NOT NULL DEFAULT 0,
    is_active INTEGER NOT NULL DEFAULT 1,
    is_deleted INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    payload_json TEXT NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS products (
    id TEXT PRIMARY KEY,
    sku TEXT NOT NULL,
    barcode TEXT,
    shop_id TEXT,
    stock_qty REAL NOT NULL DEFAULT 0,
    is_deleted INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    payload_json TEXT NOT NULL
  );`,
  `CREATE INDEX IF NOT EXISTS idx_products_sku ON products(sku);`,
  `CREATE INDEX IF NOT EXISTS idx_products_barcode ON products(barcode);`,
  `CREATE INDEX IF NOT EXISTS idx_products_shop ON products(shop_id);`,

  `CREATE TABLE IF NOT EXISTS customers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    phone TEXT,
    shop_id TEXT,
    is_deleted INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    payload_json TEXT NOT NULL
  );`,
  `CREATE INDEX IF NOT EXISTS idx_customers_shop ON customers(shop_id);`,

  `CREATE TABLE IF NOT EXISTS suppliers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    phone TEXT,
    shop_id TEXT,
    is_deleted INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    payload_json TEXT NOT NULL
  );`,
  `CREATE INDEX IF NOT EXISTS idx_suppliers_shop ON suppliers(shop_id);`,

  `CREATE TABLE IF NOT EXISTS invoices (
    id TEXT PRIMARY KEY,
    invoice_number TEXT UNIQUE NOT NULL,
    idempotency_key TEXT UNIQUE,
    status TEXT NOT NULL,
    mode TEXT NOT NULL,
    invoice_date TEXT NOT NULL,
    financial_year TEXT NOT NULL,
    shop_id TEXT NOT NULL,
    customer_id TEXT,
    grand_total REAL NOT NULL DEFAULT 0,
    balance_due REAL NOT NULL DEFAULT 0,
    is_deleted INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    payload_json TEXT NOT NULL
  );`,
  `CREATE INDEX IF NOT EXISTS idx_invoices_shop_date ON invoices(shop_id, invoice_date);`,
  `CREATE INDEX IF NOT EXISTS idx_invoices_customer ON invoices(customer_id);`,

  `CREATE TABLE IF NOT EXISTS customer_ledger (
    id TEXT PRIMARY KEY,
    customer_id TEXT NOT NULL,
    shop_id TEXT,
    invoice_id TEXT,
    reference_number TEXT,
    entry_date TEXT NOT NULL,
    is_deleted INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    payload_json TEXT NOT NULL
  );`,
  `CREATE INDEX IF NOT EXISTS idx_customer_ledger_cid ON customer_ledger(customer_id, entry_date);`,

  `CREATE TABLE IF NOT EXISTS invoice_audit (
    id TEXT PRIMARY KEY,
    invoice_id TEXT NOT NULL,
    timestamp TEXT NOT NULL,
    payload_json TEXT NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS sales_returns (
    id TEXT PRIMARY KEY,
    return_number TEXT UNIQUE NOT NULL,
    original_invoice_id TEXT NOT NULL,
    shop_id TEXT NOT NULL,
    customer_id TEXT,
    return_date TEXT NOT NULL,
    is_deleted INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    payload_json TEXT NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS invoice_counters (
    id TEXT PRIMARY KEY,
    last_sequence INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS purchases (
    id TEXT PRIMARY KEY,
    purchase_ref TEXT UNIQUE NOT NULL,
    idempotency_key TEXT UNIQUE,
    supplier_id TEXT,
    supplier_invoice_number TEXT,
    shop_id TEXT NOT NULL,
    status TEXT NOT NULL,
    purchase_date TEXT NOT NULL,
    financial_year TEXT NOT NULL,
    grand_total REAL NOT NULL DEFAULT 0,
    balance_due REAL NOT NULL DEFAULT 0,
    is_deleted INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    payload_json TEXT NOT NULL
  );`,
  `CREATE INDEX IF NOT EXISTS idx_purchases_shop_date ON purchases(shop_id, purchase_date);`,
  `CREATE INDEX IF NOT EXISTS idx_purchases_supplier ON purchases(supplier_id);`,

  `CREATE TABLE IF NOT EXISTS purchase_returns (
    id TEXT PRIMARY KEY,
    return_number TEXT UNIQUE NOT NULL,
    original_purchase_id TEXT NOT NULL,
    supplier_id TEXT,
    shop_id TEXT NOT NULL,
    return_date TEXT NOT NULL,
    is_deleted INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    payload_json TEXT NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS supplier_ledger (
    id TEXT PRIMARY KEY,
    supplier_id TEXT NOT NULL,
    shop_id TEXT,
    purchase_id TEXT,
    entry_date TEXT NOT NULL,
    is_deleted INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    payload_json TEXT NOT NULL
  );`,
  `CREATE INDEX IF NOT EXISTS idx_supplier_ledger_sid ON supplier_ledger(supplier_id, entry_date);`,

  `CREATE TABLE IF NOT EXISTS stock_movements (
    id TEXT PRIMARY KEY,
    product_id TEXT NOT NULL,
    shop_id TEXT,
    movement_date TEXT NOT NULL,
    is_deleted INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    payload_json TEXT NOT NULL
  );`,
  `CREATE INDEX IF NOT EXISTS idx_stock_movements_pid ON stock_movements(product_id, movement_date);`,

  `CREATE TABLE IF NOT EXISTS stock_batches (
    id TEXT PRIMARY KEY,
    product_id TEXT NOT NULL,
    shop_id TEXT,
    expiry_date TEXT,
    is_deleted INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    payload_json TEXT NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS stock_transfers (
    id TEXT PRIMARY KEY,
    transfer_number TEXT UNIQUE NOT NULL,
    from_shop_id TEXT NOT NULL,
    to_shop_id TEXT NOT NULL,
    transfer_date TEXT NOT NULL,
    is_deleted INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    payload_json TEXT NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS payment_vouchers (
    id TEXT PRIMARY KEY,
    voucher_number TEXT UNIQUE NOT NULL,
    idempotency_key TEXT UNIQUE,
    party_type TEXT NOT NULL,
    party_id TEXT NOT NULL,
    shop_id TEXT,
    voucher_date TEXT NOT NULL,
    is_deleted INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    payload_json TEXT NOT NULL
  );`,
  `CREATE INDEX IF NOT EXISTS idx_vouchers_party ON payment_vouchers(party_type, party_id);`,

  `CREATE TABLE IF NOT EXISTS accounting_entries (
    id TEXT PRIMARY KEY,
    entry_number TEXT UNIQUE NOT NULL,
    entry_kind TEXT NOT NULL,
    shop_id TEXT,
    entry_date TEXT NOT NULL,
    is_deleted INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    payload_json TEXT NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS custom_roles (
    id TEXT PRIMARY KEY,
    name TEXT UNIQUE NOT NULL,
    is_deleted INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    payload_json TEXT NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS security_logs (
    id TEXT PRIMARY KEY,
    event_type TEXT NOT NULL,
    severity TEXT NOT NULL,
    timestamp TEXT NOT NULL,
    payload_json TEXT NOT NULL
  );`,
  `CREATE INDEX IF NOT EXISTS idx_security_logs_ts ON security_logs(timestamp DESC);`,

  `CREATE TABLE IF NOT EXISTS approval_requests (
    id TEXT PRIMARY KEY,
    request_number TEXT UNIQUE NOT NULL,
    status TEXT NOT NULL,
    created_at TEXT NOT NULL,
    payload_json TEXT NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS sync_operations (
    operation_id TEXT PRIMARY KEY,
    idempotency_key UNIQUE NOT NULL,
    entity_type TEXT NOT NULL,
    record_id TEXT NOT NULL,
    sync_status TEXT NOT NULL,
    local_timestamp TEXT NOT NULL,
    payload_json TEXT NOT NULL
  );`,
  `CREATE INDEX IF NOT EXISTS idx_sync_ops_status ON sync_operations(sync_status);`,

  `CREATE TABLE IF NOT EXISTS sync_conflicts (
    id TEXT PRIMARY KEY,
    status TEXT NOT NULL,
    detected_at TEXT NOT NULL,
    payload_json TEXT NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS sync_logs (
    id TEXT PRIMARY KEY,
    level TEXT NOT NULL,
    timestamp TEXT NOT NULL,
    payload_json TEXT NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS devices (
    device_id TEXT PRIMARY KEY,
    status TEXT NOT NULL,
    registered_at TEXT NOT NULL,
    payload_json TEXT NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS backup_metadata (
    id TEXT PRIMARY KEY,
    checksum_sha256 TEXT NOT NULL,
    created_at TEXT NOT NULL,
    payload_json TEXT NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS sync_outbox (
    id TEXT PRIMARY KEY,
    entity_type TEXT NOT NULL,
    synced INTEGER NOT NULL DEFAULT 0,
    timestamp TEXT NOT NULL,
    payload_json TEXT NOT NULL
  );`,
];
