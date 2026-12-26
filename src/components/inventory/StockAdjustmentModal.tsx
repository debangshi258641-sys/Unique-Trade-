import React, { useEffect, useState } from 'react';
import { AlertCircle } from 'lucide-react';
import { Modal } from '@/src/components/ui/Modal';
import { formatINR, formatNumber, getErrorMessage } from '@/src/lib/format';
import { roundQty } from '@/src/lib/inventoryMath';
import type { Product, StockMovementType } from '@/src/types/erp';

type AdjustmentKind = Extract<
  StockMovementType,
  'opening_stock' | 'stock_in' | 'stock_out' | 'adjustment' | 'damaged'
>;

interface StockAdjustmentModalProps {
  product: Product | null;
  onClose: () => void;
  onSubmit: (payload: {
    productId: string;
    movementType: AdjustmentKind;
    movementDate: string;
    quantity: number;
    adjustmentMode?: 'add' | 'remove' | 'set';
    unitCost?: number;
    batchNumber?: string;
    expiryDate?: string;
    reason: string;
  }) => Promise<void>;
}

const KIND_OPTIONS: { id: AdjustmentKind; label: string }[] = [
  { id: 'stock_in', label: 'Stock In' },
  { id: 'stock_out', label: 'Stock Out' },
  { id: 'adjustment', label: 'Adjustment' },
  { id: 'damaged', label: 'Damaged' },
  { id: 'opening_stock', label: 'Opening Stock' },
];

export function StockAdjustmentModal({ product, onClose, onSubmit }: StockAdjustmentModalProps) {
  const [movementType, setMovementType] = useState<AdjustmentKind>('stock_in');
  const [adjustmentMode, setAdjustmentMode] = useState<'add' | 'remove' | 'set'>('set');
  const [movementDate, setMovementDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [quantity, setQuantity] = useState('');
  const [unitCost, setUnitCost] = useState('');
  const [batchNumber, setBatchNumber] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (product) {
      setMovementType('stock_in');
      setAdjustmentMode('set');
      setMovementDate(new Date().toISOString().slice(0, 10));
      setQuantity('');
      setUnitCost(String(product.purchasePrice || ''));
      setBatchNumber('');
      setExpiryDate('');
      setReason('');
      setError(null);
    }
  }, [product]);

  if (!product) return null;

  const qtyNum = Number(quantity) || 0;
  let projectedQty = product.stockQty;
  if (movementType === 'stock_in' || movementType === 'opening_stock') {
    projectedQty = roundQty(product.stockQty + qtyNum);
  } else if (movementType === 'stock_out' || movementType === 'damaged') {
    projectedQty = roundQty(product.stockQty - qtyNum);
  } else {
    if (adjustmentMode === 'add') projectedQty = roundQty(product.stockQty + qtyNum);
    else if (adjustmentMode === 'remove') projectedQty = roundQty(product.stockQty - qtyNum);
    else projectedQty = roundQty(qtyNum);
  }

  const isInward =
    movementType === 'stock_in' ||
    movementType === 'opening_stock' ||
    (movementType === 'adjustment' && adjustmentMode === 'add');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!Number.isFinite(qtyNum) || qtyNum < 0) {
      setError('Enter a valid non-negative quantity.');
      return;
    }
    if (movementType !== 'adjustment' && qtyNum <= 0) {
      setError('Quantity must be greater than 0.');
      return;
    }
    if (projectedQty < 0) {
      setError(`Negative stock is blocked. Resulting quantity would be ${projectedQty} ${product.unit}.`);
      return;
    }
    if (!reason.trim()) {
      setError('Please enter a reason for this stock movement.');
      return;
    }

    setIsSaving(true);
    try {
      await onSubmit({
        productId: product.id,
        movementType,
        movementDate,
        quantity: qtyNum,
        adjustmentMode: movementType === 'adjustment' ? adjustmentMode : undefined,
        unitCost: unitCost.trim() ? Number(unitCost) : undefined,
        batchNumber: batchNumber.trim() || undefined,
        expiryDate: expiryDate.trim() || undefined,
        reason: reason.trim(),
      });
      onClose();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Modal
      isOpen={Boolean(product)}
      onClose={onClose}
      title="Stock adjustment & movement"
      description={`${product.name} (${product.sku}) · Current: ${formatNumber(product.stockQty)} ${product.unit}`}
      size="md"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs text-red-700 dark:text-red-300"
          >
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <div>
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
            Movement Type
          </label>
          <div className="flex flex-wrap gap-1.5">
            {KIND_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setMovementType(opt.id)}
                className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium cursor-pointer transition-colors ${
                  movementType === opt.id
                    ? 'border-blue-700 bg-blue-50 dark:border-blue-500 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                    : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {movementType === 'adjustment' && (
          <div className="grid grid-cols-3 gap-1.5 text-xs">
            {(
              [
                { id: 'set', label: 'Set exact qty' },
                { id: 'add', label: 'Add qty (+)' },
                { id: 'remove', label: 'Remove qty (-)' },
              ] as const
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setAdjustmentMode(m.id)}
                className={`rounded-md border py-1.5 font-medium cursor-pointer ${
                  adjustmentMode === m.id
                    ? 'border-slate-800 dark:border-slate-200 bg-slate-800 dark:bg-slate-200 text-white dark:text-slate-900'
                    : 'border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
        )}

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Qty ({product.unit}) *
            </label>
            <input
              type="number"
              min="0"
              step="any"
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
              placeholder="0"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono tabular-nums focus:border-blue-600 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Unit Cost (₹)
            </label>
            <input
              type="number"
              min="0"
              step="0.01"
              value={unitCost}
              onChange={(e) => setUnitCost(e.target.value)}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono tabular-nums focus:border-blue-600 focus:outline-none"
            />
          </div>
          <div className="col-span-2 sm:col-span-1">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Date
            </label>
            <input
              type="date"
              value={movementDate}
              onChange={(e) => setMovementDate(e.target.value)}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm tabular-nums focus:border-blue-600 focus:outline-none"
            />
          </div>
        </div>

        {isInward && (
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Batch Number (optional)
              </label>
              <input
                type="text"
                value={batchNumber}
                onChange={(e) => setBatchNumber(e.target.value)}
                placeholder="e.g. B-2612"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono uppercase focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Expiry Date (optional)
              </label>
              <input
                type="date"
                value={expiryDate}
                onChange={(e) => setExpiryDate(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm tabular-nums focus:border-blue-600 focus:outline-none"
              />
            </div>
          </div>
        )}

        <div>
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
            Reason / Remarks *
          </label>
          <input
            type="text"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={
              movementType === 'damaged'
                ? 'Water damage, broken seal, expired stock write-off...'
                : 'Physical stock count variance, initial opening balance, sample inward...'
            }
            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
          />
        </div>

        <div className="rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 px-3.5 py-2.5 flex items-center justify-between text-xs">
          <span className="text-slate-500">
            Current WAC: <span className="font-mono">{formatINR(product.purchasePrice)}/{product.unit}</span>
          </span>
          <span className="font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
            New Balance:{' '}
            <span className={`font-mono ${projectedQty < 0 ? 'text-red-600' : ''}`}>
              {formatNumber(projectedQty)} {product.unit}
            </span>
          </span>
        </div>

        <div className="flex items-center justify-end gap-2.5 border-t border-slate-200 dark:border-slate-800 pt-4">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={isSaving || projectedQty < 0}
            className="rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 px-4 py-2 text-sm font-medium text-white cursor-pointer disabled:opacity-50"
          >
            {isSaving ? 'Posting...' : 'Record movement'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
