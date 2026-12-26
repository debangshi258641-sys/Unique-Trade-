import React, { useState } from 'react';
import { AlertCircle, Download, Upload } from 'lucide-react';
import { Modal } from '@/src/components/ui/Modal';
import { exportToCsv, formatNumber, getErrorMessage, PRODUCT_UNITS } from '@/src/lib/format';
import { parseCsvText } from '@/src/lib/inventoryMath';
import type { BulkProductImportResult, CsvProductImportRow } from '@/src/db/databaseAdapter';
import type { ProductUnit, Shop } from '@/src/types/erp';

interface CsvImportModalProps {
  isOpen: boolean;
  shops: Shop[];
  onClose: () => void;
  onImport: (rows: CsvProductImportRow[], shopId: string) => Promise<BulkProductImportResult>;
}

const VALID_UNITS = new Set<string>(PRODUCT_UNITS.map((u) => u.value));

function mapCsvToRows(headers: string[], rows: string[][]): CsvProductImportRow[] {
  const norm = headers.map((h) => h.trim().toLowerCase().replace(/[^a-z0-9]/g, ''));
  const col = (...aliases: string[]) => norm.findIndex((h) => aliases.includes(h));

  const idxName = col('name', 'productname', 'itemname');
  const idxSku = col('sku', 'code', 'itemcode');
  const idxHsn = col('hsn', 'hsncode');
  const idxBarcode = col('barcode', 'ean', 'upc');
  const idxCategory = col('category', 'group');
  const idxBrand = col('brand');
  const idxUnit = col('unit', 'uom');
  const idxPurchase = col('purchaseprice', 'cost', 'costprice', 'purchaserate');
  const idxSelling = col('sellingprice', 'rate', 'wholesaleprice', 'saleprice');
  const idxMrp = col('mrp');
  const idxGst = col('gstrate', 'gst', 'taxrate');
  const idxStock = col('stockqty', 'stock', 'openingstock', 'qty');
  const idxReorder = col('reorderlevel', 'reorder');
  const idxMin = col('minstocklevel', 'minstock');
  const idxLoc = col('warehouselocation', 'location', 'rack', 'bin');
  const idxNotes = col('notes', 'remarks');

  return rows.map((r) => {
    const rawUnit = (idxUnit >= 0 ? r[idxUnit] : '').trim().toLowerCase();
    const unit: ProductUnit = VALID_UNITS.has(rawUnit) ? (rawUnit as ProductUnit) : 'pcs';
    return {
      name: idxName >= 0 ? (r[idxName] ?? '') : '',
      sku: idxSku >= 0 ? (r[idxSku] ?? '') : '',
      hsnCode: idxHsn >= 0 ? r[idxHsn] : '',
      barcode: idxBarcode >= 0 ? r[idxBarcode] : '',
      category: idxCategory >= 0 ? r[idxCategory] : 'General',
      brand: idxBrand >= 0 ? r[idxBrand] : '',
      unit,
      purchasePrice: idxPurchase >= 0 ? Number(r[idxPurchase]) || 0 : 0,
      sellingPrice: idxSelling >= 0 ? Number(r[idxSelling]) || 0 : 0,
      mrp: idxMrp >= 0 ? Number(r[idxMrp]) || 0 : 0,
      gstRate: idxGst >= 0 ? Number(r[idxGst]) : 18,
      stockQty: idxStock >= 0 ? Number(r[idxStock]) || 0 : 0,
      reorderLevel: idxReorder >= 0 ? Number(r[idxReorder]) || 10 : 10,
      minStockLevel: idxMin >= 0 ? Number(r[idxMin]) || 0 : 0,
      warehouseLocation: idxLoc >= 0 ? r[idxLoc] : '',
      notes: idxNotes >= 0 ? r[idxNotes] : '',
    };
  });
}

export function CsvImportModal({ isOpen, shops, onClose, onImport }: CsvImportModalProps) {
  const [targetShopId, setTargetShopId] = useState(shops.find((s) => s.isPrimary)?.id ?? shops[0]?.id ?? '');
  const [parsedRows, setParsedRows] = useState<CsvProductImportRow[]>([]);
  const [fileName, setFileName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<BulkProductImportResult | null>(null);
  const [isImporting, setIsImporting] = useState(false);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setError(null);
    setResult(null);
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const { headers, rows } = parseCsvText(text);
      if (headers.length === 0 || rows.length === 0) {
        setError('CSV file is empty or missing data rows.');
        return;
      }
      const mapped = mapCsvToRows(headers, rows);
      setFileName(file.name);
      setParsedRows(mapped);
    } catch (err) {
      setError(getErrorMessage(err, 'Could not parse the selected CSV file.'));
    }
  };

  const handleDownloadTemplate = () => {
    exportToCsv(
      'tradenova-inventory-template.csv',
      [
        'name',
        'sku',
        'hsnCode',
        'barcode',
        'category',
        'brand',
        'unit',
        'purchasePrice',
        'sellingPrice',
        'mrp',
        'gstRate',
        'stockQty',
        'reorderLevel',
        'minStockLevel',
        'warehouseLocation',
      ],
      [
        [
          'Sunflower Oil 1L Pouch',
          'OIL-SUN-1L',
          '1512',
          '8901234567890',
          'FMCG',
          'SunPure',
          'pcs',
          118,
          135,
          155,
          5,
          120,
          30,
          15,
          'Rack A-02',
        ],
      ]
    );
  };

  const handleImport = async () => {
    setError(null);
    if (!targetShopId) {
      setError('Select a target shop/warehouse.');
      return;
    }
    if (!parsedRows.length) {
      setError('Upload a CSV file with at least one product row.');
      return;
    }
    setIsImporting(true);
    try {
      const res = await onImport(parsedRows, targetShopId);
      setResult(res);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setIsImporting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Import products & opening stock (CSV)"
      description="Bulk-import inventory items with automatic opening stock movement logging and duplicate SKU skipping."
      size="lg"
    >
      <div className="space-y-4">
        {error && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs text-red-700 dark:text-red-300"
          >
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div className="flex-1">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Target Shop / Warehouse
            </label>
            <select
              value={targetShopId}
              onChange={(e) => setTargetShopId(e.target.value)}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            >
              {shops.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.code})
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            onClick={handleDownloadTemplate}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            Download template CSV
          </button>
        </div>

        <label className="flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950/60 px-6 py-8 text-center cursor-pointer hover:border-blue-600 transition-colors">
          <Upload className="h-6 w-6 text-slate-400 mb-2" />
          <span className="text-sm font-medium text-slate-800 dark:text-slate-200">
            {fileName || 'Click to choose a CSV file'}
          </span>
          <span className="text-xs text-slate-500 mt-1">
            Required columns: name, sku · Optional: hsnCode, barcode, unit, purchasePrice, sellingPrice, gstRate, stockQty, reorderLevel, minStockLevel, warehouseLocation
          </span>
          <input type="file" accept=".csv,text/csv" onChange={handleFileChange} className="sr-only" />
        </label>

        {parsedRows.length > 0 && !result && (
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs font-medium text-slate-600 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
              Previewing {Math.min(5, parsedRows.length)} of {parsedRows.length} row(s)
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="text-slate-500 border-b border-slate-100 dark:border-slate-800">
                  <tr>
                    <th className="py-1.5 px-3">Name</th>
                    <th className="py-1.5 px-3">SKU</th>
                    <th className="py-1.5 px-3">Unit</th>
                    <th className="py-1.5 px-3 text-right">Cost</th>
                    <th className="py-1.5 px-3 text-right">Opening Stock</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {parsedRows.slice(0, 5).map((r, i) => (
                    <tr key={i}>
                      <td className="py-1.5 px-3 font-medium">{r.name || '—'}</td>
                      <td className="py-1.5 px-3 font-mono">{r.sku || '—'}</td>
                      <td className="py-1.5 px-3">{r.unit}</td>
                      <td className="py-1.5 px-3 text-right font-mono tabular-nums">{r.purchasePrice}</td>
                      <td className="py-1.5 px-3 text-right font-mono tabular-nums">
                        {formatNumber(r.stockQty ?? 0)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {result && (
          <div className="rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30 p-3.5 text-xs space-y-1.5">
            <p className="font-semibold text-emerald-900 dark:text-emerald-200">
              Import completed: {result.createdCount} created · {result.skippedCount} skipped
            </p>
            {result.errors.length > 0 && (
              <ul className="list-disc pl-4 space-y-0.5 text-amber-800 dark:text-amber-300 max-h-28 overflow-y-auto">
                {result.errors.map((err, i) => (
                  <li key={i}>{err}</li>
                ))}
              </ul>
            )}
          </div>
        )}

        <div className="flex items-center justify-end gap-2.5 border-t border-slate-200 dark:border-slate-800 pt-4">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
          >
            Close
          </button>
          {!result && (
            <button
              type="button"
              disabled={isImporting || parsedRows.length === 0}
              onClick={handleImport}
              className="rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 px-4 py-2 text-sm font-medium text-white cursor-pointer disabled:opacity-50"
            >
              {isImporting ? 'Importing...' : `Import ${parsedRows.length} product(s)`}
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}
