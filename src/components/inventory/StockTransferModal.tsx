import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle } from 'lucide-react';
import { Modal } from '@/src/components/ui/Modal';
import { formatINR, formatNumber, getErrorMessage } from '@/src/lib/format';
import type { Product, Shop } from '@/src/types/erp';

interface StockTransferModalProps {
  isOpen: boolean;
  shops: Shop[];
  products: Product[];
  onClose: () => void;
  onSubmit: (payload: {
    fromShopId: string;
    toShopId: string;
    productId: string;
    quantity: number;
    transferDate: string;
    notes: string;
  }) => Promise<void>;
}

export function StockTransferModal({
  isOpen,
  shops,
  products,
  onClose,
  onSubmit,
}: StockTransferModalProps) {
  const [fromShopId, setFromShopId] = useState('');
  const [toShopId, setToShopId] = useState('');
  const [productId, setProductId] = useState('');
  const [quantity, setQuantity] = useState('');
  const [transferDate, setTransferDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (isOpen) {
      const first = shops[0]?.id ?? '';
      const second = shops.find((s) => s.id !== first)?.id ?? '';
      setFromShopId(first);
      setToShopId(second);
      setProductId('');
      setQuantity('');
      setTransferDate(new Date().toISOString().slice(0, 10));
      setNotes('');
      setError(null);
    }
  }, [isOpen, shops]);

  const sourceProducts = useMemo(
    () => products.filter((p) => p.shopId === fromShopId && p.stockQty > 0),
    [products, fromShopId]
  );

  const selectedProduct = useMemo(
    () => sourceProducts.find((p) => p.id === productId) ?? null,
    [sourceProducts, productId]
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!fromShopId || !toShopId || fromShopId === toShopId) {
      setError('Select two different shops for source and destination.');
      return;
    }
    if (!selectedProduct) {
      setError('Select a product with available stock in the source shop.');
      return;
    }
    const qty = Number(quantity);
    if (!Number.isFinite(qty) || qty <= 0) {
      setError('Enter a transfer quantity greater than 0.');
      return;
    }
    if (qty > selectedProduct.stockQty) {
      setError(
        `Transfer quantity exceeds available stock (${selectedProduct.stockQty} ${selectedProduct.unit}).`
      );
      return;
    }

    setIsSaving(true);
    try {
      await onSubmit({
        fromShopId,
        toShopId,
        productId: selectedProduct.id,
        quantity: qty,
        transferDate,
        notes: notes.trim(),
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
      isOpen={isOpen}
      onClose={onClose}
      title="Transfer stock between shops"
      description="Atomically deducts stock from the source branch and adds it to the destination branch."
      size="md"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {shops.length < 2 ? (
          <div className="rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 p-3.5 text-xs text-amber-800 dark:text-amber-300">
            Add at least two shops/warehouses in Multi-Shop Management before performing stock transfers.
          </div>
        ) : (
          <>
            {error && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs text-red-700 dark:text-red-300"
              >
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  From Shop *
                </label>
                <select
                  value={fromShopId}
                  onChange={(e) => {
                    const nextFrom = e.target.value;
                    setFromShopId(nextFrom);
                    setProductId('');
                    if (nextFrom === toShopId) {
                      setToShopId(shops.find((s) => s.id !== nextFrom)?.id ?? '');
                    }
                  }}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                >
                  {shops.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.code})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  To Shop *
                </label>
                <select
                  value={toShopId}
                  onChange={(e) => setToShopId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                >
                  {shops
                    .filter((s) => s.id !== fromShopId)
                    .map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.code})
                      </option>
                    ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Product to Transfer *
              </label>
              <select
                value={productId}
                onChange={(e) => setProductId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              >
                <option value="">Select product with available stock...</option>
                {sourceProducts.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.sku}) — {formatNumber(p.stockQty)} {p.unit} available
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Transfer Qty {selectedProduct ? `(${selectedProduct.unit})` : ''} *
                </label>
                <input
                  type="number"
                  min="0.001"
                  max={selectedProduct?.stockQty}
                  step="any"
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value)}
                  placeholder="0"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Transfer Date
                </label>
                <input
                  type="date"
                  value={transferDate}
                  onChange={(e) => setTransferDate(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm tabular-nums"
                />
              </div>
            </div>

            {selectedProduct && Number(quantity) > 0 && (
              <div className="rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 px-3.5 py-2 text-xs flex justify-between tabular-nums">
                <span className="text-slate-500">Transfer Valuation (at WAC)</span>
                <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                  {formatINR(Number(quantity) * selectedProduct.purchasePrice)}
                </span>
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Notes / Dispatch Reference
              </label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Vehicle number, challan reference, remarks..."
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
          </>
        )}

        <div className="flex items-center justify-end gap-2.5 border-t border-slate-200 dark:border-slate-800 pt-4">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
          >
            Cancel
          </button>
          {shops.length >= 2 && (
            <button
              type="submit"
              disabled={isSaving}
              className="rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 px-4 py-2 text-sm font-medium text-white cursor-pointer disabled:opacity-50"
            >
              {isSaving ? 'Transferring...' : 'Execute transfer'}
            </button>
          )}
        </div>
      </form>
    </Modal>
  );
}
