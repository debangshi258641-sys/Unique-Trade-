import { fromPaise, toPaise } from './billingMath';

/**
 * Weighted-Average Inventory Costing (WAC) — documented method for TradeNova ERP.
 *
 * Formula:
 *   When currentQty <= 0:  newAvgCost = incomingUnitCost
 *   When addedQty <= 0:    newAvgCost = currentUnitCost
 *   Otherwise:
 *     newAvgCost = ((currentQty * currentUnitCost) + (addedQty * incomingUnitCost))
 *                  / (currentQty + addedQty)
 *
 * Computed using integer paise for deterministic rounding with zero IEEE-754 drift.
 */
export function calculateWeightedAverageCost(
  currentQty: number,
  currentUnitCost: number,
  addedQty: number,
  incomingUnitCost: number
): number {
  const safeCurrentQty = Number.isFinite(currentQty) ? Math.max(0, currentQty) : 0;
  const safeAddedQty = Number.isFinite(addedQty) ? Math.max(0, addedQty) : 0;
  const safeCurrentCostPaise = Math.max(0, toPaise(currentUnitCost));
  const safeIncomingCostPaise = Math.max(0, toPaise(incomingUnitCost));

  if (safeAddedQty === 0) return fromPaise(safeCurrentCostPaise);
  if (safeCurrentQty === 0) return fromPaise(safeIncomingCostPaise);

  const totalQty = safeCurrentQty + safeAddedQty;
  const totalValuePaise =
    safeCurrentQty * safeCurrentCostPaise + safeAddedQty * safeIncomingCostPaise;

  return fromPaise(Math.round(totalValuePaise / totalQty));
}

export type StockHealthStatus = 'out_of_stock' | 'critical' | 'low' | 'healthy';

export function resolveStockHealth(
  stockQty: number,
  reorderLevel: number,
  minStockLevel = 0
): StockHealthStatus {
  if (stockQty <= 0) return 'out_of_stock';
  if (minStockLevel > 0 && stockQty <= minStockLevel) return 'critical';
  if (stockQty <= reorderLevel) return 'low';
  return 'healthy';
}

export type BatchExpiryStatus = 'expired' | 'expiring_soon' | 'valid' | 'none';

export function resolveBatchExpiryStatus(
  expiryDate?: string,
  referenceDateIso?: string,
  soonThresholdDays = 30
): BatchExpiryStatus {
  if (!expiryDate || !expiryDate.trim()) return 'none';
  const expiry = new Date(`${expiryDate.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(expiry.getTime())) return 'none';

  const now = referenceDateIso ? new Date(`${referenceDateIso.slice(0, 10)}T00:00:00`) : new Date();
  now.setHours(0, 0, 0, 0);

  const diffDays = Math.floor((expiry.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
  if (diffDays < 0) return 'expired';
  if (diffDays <= soonThresholdDays) return 'expiring_soon';
  return 'valid';
}

export function formatPurchaseRef(prefix: string, financialYear: string, sequence: number): string {
  const cleanPrefix = (prefix || 'TN').trim().toUpperCase().replace(/[^A-Z0-9-]/g, '') || 'TN';
  return `${cleanPrefix}-PUR/${financialYear}/${String(Math.max(1, Math.floor(sequence))).padStart(4, '0')}`;
}

export function formatPurchaseReturnRef(prefix: string, financialYear: string, sequence: number): string {
  const cleanPrefix = (prefix || 'TN').trim().toUpperCase().replace(/[^A-Z0-9-]/g, '') || 'TN';
  return `${cleanPrefix}-DN/${financialYear}/${String(Math.max(1, Math.floor(sequence))).padStart(4, '0')}`;
}

export function formatTransferRef(prefix: string, financialYear: string, sequence: number): string {
  const cleanPrefix = (prefix || 'TN').trim().toUpperCase().replace(/[^A-Z0-9-]/g, '') || 'TN';
  return `${cleanPrefix}-TR/${financialYear}/${String(Math.max(1, Math.floor(sequence))).padStart(4, '0')}`;
}

/**
 * RFC-4180 aware CSV parser for importing product & opening stock sheets safely.
 */
export function parseCsvText(csvText: string): { headers: string[]; rows: string[][] } {
  const clean = csvText.replace(/^\uFEFF/, '');
  const records: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i];
    const next = clean[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(cell.trim());
      if (row.some((v) => v.length > 0)) records.push(row);
      row = [];
      cell = '';
      i += 1;
    } else if (ch === '\n' || ch === '\r') {
      row.push(cell.trim());
      if (row.some((v) => v.length > 0)) records.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  row.push(cell.trim());
  if (row.some((v) => v.length > 0)) records.push(row);

  if (records.length === 0) return { headers: [], rows: [] };
  const [headers, ...rows] = records;
  return { headers, rows };
}

export function roundQty(qty: number): number {
  if (!Number.isFinite(qty)) return 0;
  return Math.round((qty + Number.EPSILON) * 1000) / 1000;
}
