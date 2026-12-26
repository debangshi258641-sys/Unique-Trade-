import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeftRight,
  Download,
  Package,
  Pencil,
  Plus,
  Search,
  SlidersHorizontal,
  Trash2,
  Upload,
} from 'lucide-react';
import { useApp } from '@/src/contexts/AppContext';
import {
  GST_RATES,
  PRODUCT_UNITS,
  exportToCsv,
  formatDate,
  formatINR,
  formatNumber,
  getErrorMessage,
} from '@/src/lib/format';
import { resolveBatchExpiryStatus, resolveStockHealth } from '@/src/lib/inventoryMath';
import type { Product, ProductUnit, StockMovementType } from '@/src/types/erp';
import { Modal } from '@/src/components/ui/Modal';
import { ConfirmDialog } from '@/src/components/ui/ConfirmDialog';
import { useToast } from '@/src/components/ui/ToastProvider';
import { StockAdjustmentModal } from '@/src/components/inventory/StockAdjustmentModal';
import { StockTransferModal } from '@/src/components/inventory/StockTransferModal';
import { CsvImportModal } from '@/src/components/inventory/CsvImportModal';

type InventoryTab = 'catalog' | 'movements' | 'batches' | 'transfers' | 'reports';
type StockFilter = 'all' | 'in_stock' | 'low_stock' | 'critical' | 'out_of_stock';

const MOVEMENT_LABELS: Record<StockMovementType, string> = {
  opening_stock: 'Opening Stock',
  purchase_in: 'Purchase In',
  purchase_return_out: 'Purchase Return',
  sale_out: 'Sale Out',
  sale_cancel_restore: 'Sale Cancel Restore',
  sales_return_in: 'Sales Return In',
  stock_in: 'Stock In',
  stock_out: 'Stock Out',
  adjustment: 'Adjustment',
  damaged: 'Damaged Write-Off',
  transfer_out: 'Transfer Out',
  transfer_in: 'Transfer In',
};

interface ProductFormState {
  name: string;
  sku: string;
  hsnCode: string;
  barcode: string;
  category: string;
  brand: string;
  unit: ProductUnit;
  purchasePrice: string;
  sellingPrice: string;
  mrp: string;
  gstRate: string;
  stockQty: string;
  reorderLevel: string;
  minStockLevel: string;
  warehouseLocation: string;
  shopId: string;
  notes: string;
}

const emptyForm = (defaultShopId: string, defaultGstRate: number): ProductFormState => ({
  name: '',
  sku: '',
  hsnCode: '',
  barcode: '',
  category: '',
  brand: '',
  unit: 'pcs',
  purchasePrice: '',
  sellingPrice: '',
  mrp: '',
  gstRate: String(defaultGstRate),
  stockQty: '0',
  reorderLevel: '10',
  minStockLevel: '0',
  warehouseLocation: '',
  shopId: defaultShopId,
  notes: '',
});

export function ProductsView() {
  const {
    products,
    shops,
    stockMovements,
    stockBatches,
    stockTransfers,
    businessProfile,
    activeShopFilter,
    createProduct,
    updateProduct,
    deleteProduct,
    adjustStock,
    transferStock,
    importProductsCsvRows,
  } = useApp();
  const toast = useToast();

  const [activeTab, setActiveTab] = useState<InventoryTab>('catalog');
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [stockFilter, setStockFilter] = useState<StockFilter>('all');

  const [movementSearch, setMovementSearch] = useState('');
  const [movementTypeFilter, setMovementTypeFilter] = useState<'all' | StockMovementType>('all');
  const [batchFilter, setBatchFilter] = useState<'all' | 'expired' | 'expiring_soon' | 'valid'>('all');

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [form, setForm] = useState<ProductFormState>(() =>
    emptyForm(shops[0]?.id ?? '', businessProfile?.defaultGstRate ?? 18)
  );
  const [formError, setFormError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const [deletingProduct, setDeletingProduct] = useState<Product | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const [adjustingProduct, setAdjustingProduct] = useState<Product | null>(null);
  const [isTransferOpen, setIsTransferOpen] = useState(false);
  const [isCsvImportOpen, setIsCsvImportOpen] = useState(false);

  const shopNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of shops) map.set(s.id, `${s.name} (${s.code})`);
    return map;
  }, [shops]);

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const p of products) {
      if (p.category.trim()) set.add(p.category.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [products]);

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return products.filter((p) => {
      if (activeShopFilter !== 'all' && p.shopId !== activeShopFilter) return false;
      if (categoryFilter !== 'all' && p.category.trim() !== categoryFilter) return false;
      const health = resolveStockHealth(p.stockQty, p.reorderLevel, p.minStockLevel ?? 0);
      if (stockFilter === 'out_of_stock' && health !== 'out_of_stock') return false;
      if (stockFilter === 'critical' && health !== 'critical') return false;
      if (stockFilter === 'low_stock' && health !== 'low' && health !== 'critical') return false;
      if (stockFilter === 'in_stock' && health !== 'healthy') return false;
      if (q) {
        const hay = `${p.name} ${p.sku} ${p.hsnCode} ${p.brand} ${p.category} ${p.barcode} ${p.warehouseLocation ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [products, activeShopFilter, categoryFilter, stockFilter, searchQuery]);

  const totals = useMemo(() => {
    return filteredProducts.reduce(
      (acc, p) => {
        acc.units += p.stockQty;
        acc.costValue += p.stockQty * p.purchasePrice;
        acc.sellingValue += p.stockQty * p.sellingPrice;
        return acc;
      },
      { units: 0, costValue: 0, sellingValue: 0 }
    );
  }, [filteredProducts]);

  const filteredMovements = useMemo(() => {
    const q = movementSearch.trim().toLowerCase();
    return stockMovements.filter((m) => {
      if (activeShopFilter !== 'all' && m.shopId !== activeShopFilter) return false;
      if (movementTypeFilter !== 'all' && m.movementType !== movementTypeFilter) return false;
      if (!q) return true;
      return (
        m.productName.toLowerCase().includes(q) ||
        m.sku.toLowerCase().includes(q) ||
        (m.referenceNumber ?? '').toLowerCase().includes(q) ||
        (m.batchNumber ?? '').toLowerCase().includes(q) ||
        m.reason.toLowerCase().includes(q)
      );
    });
  }, [stockMovements, activeShopFilter, movementTypeFilter, movementSearch]);

  const enrichedBatches = useMemo(() => {
    return stockBatches
      .filter((b) => activeShopFilter === 'all' || b.shopId === activeShopFilter)
      .map((b) => ({
        ...b,
        expiryStatus: resolveBatchExpiryStatus(b.expiryDate),
      }))
      .filter((b) => {
        if (batchFilter === 'all') return true;
        return b.expiryStatus === batchFilter;
      });
  }, [stockBatches, activeShopFilter, batchFilter]);

  const shopValuationRows = useMemo(() => {
    return shops.map((s) => {
      const shopProds = products.filter((p) => p.shopId === s.id);
      const skuCount = shopProds.length;
      const units = shopProds.reduce((sum, p) => sum + p.stockQty, 0);
      const costValue = shopProds.reduce((sum, p) => sum + p.stockQty * p.purchasePrice, 0);
      const retailValue = shopProds.reduce((sum, p) => sum + p.stockQty * p.sellingPrice, 0);
      const alertCount = shopProds.filter(
        (p) => resolveStockHealth(p.stockQty, p.reorderLevel, p.minStockLevel ?? 0) !== 'healthy'
      ).length;
      return { shop: s, skuCount, units, costValue, retailValue, alertCount };
    });
  }, [shops, products]);

  const lowStockReportRows = useMemo(() => {
    return products
      .filter((p) => activeShopFilter === 'all' || p.shopId === activeShopFilter)
      .map((p) => ({
        product: p,
        health: resolveStockHealth(p.stockQty, p.reorderLevel, p.minStockLevel ?? 0),
        suggestedReorderQty: Math.max(0, Math.ceil(p.reorderLevel * 2 - p.stockQty)),
      }))
      .filter((row) => row.health !== 'healthy')
      .sort((a, b) => a.product.stockQty - b.product.stockQty);
  }, [products, activeShopFilter]);

  const openAddModal = () => {
    const defaultShop =
      activeShopFilter !== 'all' ? activeShopFilter : shops.find((s) => s.isPrimary)?.id ?? shops[0]?.id ?? '';
    setEditingProduct(null);
    setForm(emptyForm(defaultShop, businessProfile?.defaultGstRate ?? 18));
    setFormError(null);
    setIsModalOpen(true);
  };

  const openEditModal = (product: Product) => {
    setEditingProduct(product);
    setForm({
      name: product.name,
      sku: product.sku,
      hsnCode: product.hsnCode,
      barcode: product.barcode,
      category: product.category,
      brand: product.brand,
      unit: product.unit,
      purchasePrice: String(product.purchasePrice),
      sellingPrice: String(product.sellingPrice),
      mrp: String(product.mrp),
      gstRate: String(product.gstRate),
      stockQty: String(product.stockQty),
      reorderLevel: String(product.reorderLevel),
      minStockLevel: String(product.minStockLevel ?? 0),
      warehouseLocation: product.warehouseLocation ?? '',
      shopId: product.shopId,
      notes: product.notes,
    });
    setFormError(null);
    setIsModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!form.name.trim()) {
      setFormError('Product name is required.');
      return;
    }
    if (!form.sku.trim()) {
      setFormError('SKU code is required.');
      return;
    }
    if (!form.shopId) {
      setFormError('Please assign this product to a shop branch.');
      return;
    }

    const purchasePrice = Number(form.purchasePrice);
    const sellingPrice = Number(form.sellingPrice);
    const mrp = form.mrp.trim() === '' ? sellingPrice : Number(form.mrp);
    const stockQty = Number(form.stockQty);
    const reorderLevel = Number(form.reorderLevel);
    const minStockLevel = Number(form.minStockLevel || 0);
    const gstRate = Number(form.gstRate);

    if (!Number.isFinite(purchasePrice) || purchasePrice < 0) {
      setFormError('Purchase price must be a non-negative number.');
      return;
    }
    if (!Number.isFinite(sellingPrice) || sellingPrice < 0) {
      setFormError('Wholesale selling price must be a non-negative number.');
      return;
    }
    if (!Number.isFinite(mrp) || mrp < 0) {
      setFormError('MRP must be a non-negative number.');
      return;
    }
    if (!Number.isFinite(stockQty) || stockQty < 0) {
      setFormError('Stock quantity must be 0 or greater.');
      return;
    }
    if (!Number.isFinite(reorderLevel) || reorderLevel < 0 || minStockLevel < 0) {
      setFormError('Reorder level and minimum stock level must be 0 or greater.');
      return;
    }

    setIsSaving(true);
    try {
      const payload = {
        name: form.name.trim(),
        sku: form.sku.trim().toUpperCase(),
        hsnCode: form.hsnCode.trim(),
        barcode: form.barcode.trim(),
        category: form.category.trim() || 'General',
        brand: form.brand.trim(),
        unit: form.unit,
        purchasePrice,
        sellingPrice,
        mrp,
        gstRate,
        stockQty,
        reorderLevel,
        minStockLevel,
        warehouseLocation: form.warehouseLocation.trim(),
        shopId: form.shopId,
        notes: form.notes.trim(),
      };

      if (editingProduct) {
        await updateProduct(editingProduct.id, payload);
        toast.success('Product updated', `${payload.name} (${payload.sku}) saved.`);
      } else {
        await createProduct(payload);
        toast.success('Product added', `${payload.name} (${payload.sku}) added to inventory.`);
      }
      setIsModalOpen(false);
    } catch (err) {
      setFormError(getErrorMessage(err));
    } finally {
      setIsSaving(false);
    }
  };

  const handleDeleteConfirm = async () => {
    if (!deletingProduct) return;
    setIsDeleting(true);
    try {
      await deleteProduct(deletingProduct.id);
      toast.success('Product deleted', `${deletingProduct.name} was removed.`);
      setDeletingProduct(null);
    } catch (err) {
      toast.error('Delete failed', getErrorMessage(err));
    } finally {
      setIsDeleting(false);
    }
  };

  const handleExportCsv = () => {
    exportToCsv(
      `tradenova-inventory-${new Date().toISOString().slice(0, 10)}.csv`,
      [
        'SKU',
        'Name',
        'HSN',
        'Barcode',
        'Category',
        'Brand',
        'Unit',
        'WAC Cost (INR)',
        'Wholesale Price (INR)',
        'MRP (INR)',
        'GST (%)',
        'Stock Qty',
        'Reorder Level',
        'Min Stock Level',
        'Rack Location',
        'Stock Cost Value (INR)',
        'Shop',
      ],
      filteredProducts.map((p) => [
        p.sku,
        p.name,
        p.hsnCode,
        p.barcode,
        p.category,
        p.brand,
        p.unit,
        p.purchasePrice.toFixed(2),
        p.sellingPrice.toFixed(2),
        p.mrp.toFixed(2),
        p.gstRate,
        p.stockQty,
        p.reorderLevel,
        p.minStockLevel ?? 0,
        p.warehouseLocation ?? '',
        (p.stockQty * p.purchasePrice).toFixed(2),
        shopNameMap.get(p.shopId) ?? '',
      ])
    );
    toast.success('CSV exported', `Exported ${filteredProducts.length} product record(s).`);
  };

  return (
    <div className="space-y-5">
      {/* Header & Tabs */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-50">
            Inventory &amp; stock management
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {formatNumber(filteredProducts.length)} SKU{filteredProducts.length === 1 ? '' : 's'}
            {' · '}
            {formatNumber(totals.units)} units
            {' · '}
            WAC Valuation {formatINR(totals.costValue)}
            {' · '}
            {lowStockReportRows.length} alert{lowStockReportRows.length === 1 ? '' : 's'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setIsCsvImportOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Upload className="h-3.5 w-3.5" />
            Import CSV
          </button>
          <button
            type="button"
            onClick={() => setIsTransferOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ArrowLeftRight className="h-3.5 w-3.5" />
            Transfer stock
          </button>
          <button
            type="button"
            onClick={openAddModal}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 px-3.5 py-2 text-xs font-medium text-white whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            Add product
          </button>
        </div>
      </div>

      {/* Sub-Tabs */}
      <div className="flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-1 overflow-x-auto">
        {(
          [
            { id: 'catalog', label: `Products & Stock (${products.length})` },
            { id: 'movements', label: `Movements (${stockMovements.length})` },
            { id: 'batches', label: `Batches & Expiry (${stockBatches.length})` },
            { id: 'transfers', label: `Transfers (${stockTransfers.length})` },
            { id: 'reports', label: 'Valuation & Reports' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              activeTab === tab.id
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-50 border border-slate-200 dark:border-slate-700'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* CATALOG TAB */}
      {activeTab === 'catalog' && (
        <div className="space-y-4">
          <div className="flex flex-col md:flex-row md:items-center gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search name, SKU, HSN, brand, barcode, or rack location..."
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pl-9 pr-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
              />
            </div>

            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm cursor-pointer"
            >
              <option value="all">All categories</option>
              {categories.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>

            <div className="flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-800 p-1 overflow-x-auto">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'in_stock', label: 'Healthy' },
                  { id: 'low_stock', label: 'Low' },
                  { id: 'critical', label: 'Critical' },
                  { id: 'out_of_stock', label: 'Out' },
                ] as { id: StockFilter; label: string }[]
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStockFilter(tab.id)}
                  className={`rounded-md px-2.5 py-1.5 text-xs font-medium whitespace-nowrap cursor-pointer ${
                    stockFilter === tab.id
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {filteredProducts.length > 0 && (
              <button
                type="button"
                onClick={handleExportCsv}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                CSV
              </button>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            {filteredProducts.length === 0 ? (
              <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
                <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-500 mb-4">
                  <Package className="h-6 w-6" />
                </div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  {products.length === 0 ? 'No products in inventory yet' : 'No matching products found'}
                </h3>
                <p className="mt-1.5 max-w-md text-sm text-slate-500 dark:text-slate-400">
                  {products.length === 0
                    ? 'Add your first product or import a CSV catalog with opening stock.'
                    : 'Try adjusting your search query, category, or stock health filter.'}
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 text-xs font-medium text-slate-500 dark:text-slate-400">
                      <th className="py-3 px-4">Product</th>
                      <th className="py-3 px-4">SKU / Barcode</th>
                      <th className="py-3 px-4 text-right">WAC Cost</th>
                      <th className="py-3 px-4 text-right">Wholesale</th>
                      <th className="py-3 px-4 text-right">GST</th>
                      <th className="py-3 px-4 text-right">Stock</th>
                      <th className="py-3 px-4 text-right">Valuation</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-sm">
                    {filteredProducts.map((product) => {
                      const health = resolveStockHealth(
                        product.stockQty,
                        product.reorderLevel,
                        product.minStockLevel ?? 0
                      );
                      const marginPct =
                        product.sellingPrice > 0
                          ? ((product.sellingPrice - product.purchasePrice) / product.sellingPrice) * 100
                          : 0;

                      return (
                        <tr
                          key={product.id}
                          className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                        >
                          <td className="py-3 px-4 min-w-[200px]">
                            <p className="font-medium text-slate-900 dark:text-slate-100">
                              {product.name}
                            </p>
                            <p className="text-xs text-slate-500 dark:text-slate-400">
                              {product.category}
                              {product.warehouseLocation ? ` · ${product.warehouseLocation}` : ''}
                              {' · '}
                              {shopNameMap.get(product.shopId) ?? 'Unassigned'}
                            </p>
                          </td>
                          <td className="py-3 px-4 font-mono text-xs whitespace-nowrap">
                            <p className="text-slate-800 dark:text-slate-200">{product.sku}</p>
                            <p className="text-slate-500 dark:text-slate-400">
                              {product.barcode ? product.barcode : product.hsnCode ? `HSN ${product.hsnCode}` : '—'}
                            </p>
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                            {formatINR(product.purchasePrice)}
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <p className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                              {formatINR(product.sellingPrice)}
                            </p>
                            <p className="text-[11px] font-mono tabular-nums text-slate-500">
                              Margin {marginPct.toFixed(1)}%
                            </p>
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                            {product.gstRate}%
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <p
                              className={`font-mono tabular-nums font-medium ${
                                health === 'out_of_stock' || health === 'critical'
                                  ? 'text-red-700 dark:text-red-400'
                                  : health === 'low'
                                  ? 'text-amber-700 dark:text-amber-400'
                                  : 'text-slate-900 dark:text-slate-100'
                              }`}
                            >
                              {formatNumber(product.stockQty)} {product.unit}
                            </p>
                            <p className="text-[11px] text-slate-500">
                              {health === 'out_of_stock'
                                ? 'Out of stock'
                                : health === 'critical'
                                ? `Critical (≤${product.minStockLevel})`
                                : health === 'low'
                                ? `Low (≤${product.reorderLevel})`
                                : 'Healthy'}
                            </p>
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200 whitespace-nowrap">
                            {formatINR(product.stockQty * product.purchasePrice, false)}
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => setAdjustingProduct(product)}
                                title="Adjust stock / damaged / stock in"
                                className="rounded-lg p-1.5 text-slate-500 hover:bg-blue-50 dark:hover:bg-blue-950/50 hover:text-blue-700 dark:hover:text-blue-400 cursor-pointer"
                              >
                                <SlidersHorizontal className="h-4 w-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => openEditModal(product)}
                                aria-label={`Edit ${product.name}`}
                                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-blue-700 dark:hover:text-blue-400 cursor-pointer"
                              >
                                <Pencil className="h-4 w-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setDeletingProduct(product)}
                                aria-label={`Delete ${product.name}`}
                                className="rounded-lg p-1.5 text-slate-500 hover:bg-red-50 dark:hover:bg-red-950/50 hover:text-red-600 cursor-pointer"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* MOVEMENTS TAB */}
      {activeTab === 'movements' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row gap-2.5">
            <div className="relative flex-1">
              <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={movementSearch}
                onChange={(e) => setMovementSearch(e.target.value)}
                placeholder="Search movement by product, SKU, reference #, batch, or reason..."
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 pl-9 pr-3 py-2 text-sm"
              />
            </div>
            <select
              value={movementTypeFilter}
              onChange={(e) => setMovementTypeFilter(e.target.value as 'all' | StockMovementType)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm"
            >
              <option value="all">All movement types</option>
              {Object.entries(MOVEMENT_LABELS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => {
                exportToCsv(
                  `tradenova-stock-movements-${new Date().toISOString().slice(0, 10)}.csv`,
                  ['Date', 'Type', 'Product', 'SKU', 'Shop', 'Qty Change', 'Balance After', 'Unit Cost', 'Ref', 'Batch', 'Reason', 'Actor'],
                  filteredMovements.map((m) => [
                    m.movementDate,
                    MOVEMENT_LABELS[m.movementType],
                    m.productName,
                    m.sku,
                    m.shopName,
                    m.qtyChange,
                    m.balanceAfter,
                    m.unitCost,
                    m.referenceNumber ?? '',
                    m.batchNumber ?? '',
                    m.reason,
                    m.actorName,
                  ])
                );
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 text-xs font-medium cursor-pointer whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" />
              Export CSV
            </button>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2.5 px-3">Date</th>
                    <th className="py-2.5 px-3">Type</th>
                    <th className="py-2.5 px-3">Product / Batch</th>
                    <th className="py-2.5 px-3">Shop</th>
                    <th className="py-2.5 px-3 text-right">Qty Change</th>
                    <th className="py-2.5 px-3 text-right">Balance</th>
                    <th className="py-2.5 px-3 text-right">Unit Cost</th>
                    <th className="py-2.5 px-3">Reference / Reason</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredMovements.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-10 text-center text-sm text-slate-400">
                        No stock movements recorded yet.
                      </td>
                    </tr>
                  ) : (
                    filteredMovements.map((m) => (
                      <tr key={m.id}>
                        <td className="py-2.5 px-3 tabular-nums whitespace-nowrap">
                          {formatDate(m.movementDate)}
                        </td>
                        <td className="py-2.5 px-3 font-medium whitespace-nowrap">
                          {MOVEMENT_LABELS[m.movementType]}
                        </td>
                        <td className="py-2.5 px-3">
                          <p className="font-medium text-slate-900 dark:text-slate-100">{m.productName}</p>
                          <p className="font-mono text-[11px] text-slate-500">
                            {m.sku}
                            {m.batchNumber ? ` · Batch ${m.batchNumber}` : ''}
                          </p>
                        </td>
                        <td className="py-2.5 px-3 text-slate-500 whitespace-nowrap">{m.shopName}</td>
                        <td
                          className={`py-2.5 px-3 text-right font-mono tabular-nums font-semibold whitespace-nowrap ${
                            m.qtyChange >= 0
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-red-700 dark:text-red-400'
                          }`}
                        >
                          {m.qtyChange >= 0 ? '+' : ''}
                          {formatNumber(m.qtyChange)} {m.baseUnit}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                          {formatNumber(m.balanceAfter)} {m.baseUnit}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                          {formatINR(m.unitCost)}
                        </td>
                        <td className="py-2.5 px-3 max-w-xs">
                          <p className="font-mono text-[11px] text-slate-700 dark:text-slate-300">
                            {m.referenceNumber || '—'}
                          </p>
                          <p className="text-slate-500 truncate">{m.reason}</p>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* BATCHES & EXPIRY TAB */}
      {activeTab === 'batches' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-800 p-1 text-xs">
              {(
                [
                  { id: 'all', label: 'All Batches' },
                  { id: 'expired', label: 'Expired' },
                  { id: 'expiring_soon', label: 'Expiring ≤ 30d' },
                  { id: 'valid', label: 'Valid' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setBatchFilter(f.id)}
                  className={`rounded-md px-3 py-1.5 font-medium cursor-pointer ${
                    batchFilter === f.id
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
            <p className="text-xs text-slate-500">
              Batches are recorded automatically from Purchase Invoices or inward Stock Adjustments.
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2.5 px-3">Batch #</th>
                    <th className="py-2.5 px-3">Product</th>
                    <th className="py-2.5 px-3">Shop</th>
                    <th className="py-2.5 px-3">Expiry Date</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3 text-right">Qty</th>
                    <th className="py-2.5 px-3 text-right">Unit Cost</th>
                    <th className="py-2.5 px-3 text-right">Value</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {enrichedBatches.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-10 text-center text-sm text-slate-400">
                        No batch records match this filter.
                      </td>
                    </tr>
                  ) : (
                    enrichedBatches.map((b) => (
                      <tr key={b.id}>
                        <td className="py-2.5 px-3 font-mono font-semibold">{b.batchNumber}</td>
                        <td className="py-2.5 px-3">
                          <p className="font-medium">{b.productName}</p>
                          <p className="font-mono text-[11px] text-slate-500">{b.sku}</p>
                        </td>
                        <td className="py-2.5 px-3 text-slate-500">{shopNameMap.get(b.shopId) ?? '—'}</td>
                        <td className="py-2.5 px-3 font-mono tabular-nums">
                          {b.expiryDate ? formatDate(b.expiryDate) : 'No expiry'}
                        </td>
                        <td className="py-2.5 px-3 font-medium">
                          <span
                            className={
                              b.expiryStatus === 'expired'
                                ? 'text-red-700 dark:text-red-400'
                                : b.expiryStatus === 'expiring_soon'
                                ? 'text-amber-700 dark:text-amber-400'
                                : 'text-emerald-700 dark:text-emerald-400'
                            }
                          >
                            {b.expiryStatus === 'expired'
                              ? 'Expired'
                              : b.expiryStatus === 'expiring_soon'
                              ? 'Expiring Soon'
                              : b.expiryStatus === 'valid'
                              ? 'Valid'
                              : 'Open'}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          {formatNumber(b.quantity)} {b.baseUnit}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          {formatINR(b.unitCost)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums font-medium">
                          {formatINR(b.quantity * b.unitCost)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TRANSFERS TAB */}
      {activeTab === 'transfers' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Atomic inter-shop stock transfer log with dual movement entries.
            </p>
            <button
              type="button"
              onClick={() => setIsTransferOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-medium text-white cursor-pointer"
            >
              <ArrowLeftRight className="h-3.5 w-3.5" />
              New transfer
            </button>
          </div>
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2.5 px-3">Transfer #</th>
                    <th className="py-2.5 px-3">Date</th>
                    <th className="py-2.5 px-3">Product</th>
                    <th className="py-2.5 px-3">From → To</th>
                    <th className="py-2.5 px-3 text-right">Qty</th>
                    <th className="py-2.5 px-3 text-right">Value (WAC)</th>
                    <th className="py-2.5 px-3">Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {stockTransfers.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-sm text-slate-400">
                        No inter-shop transfers recorded yet.
                      </td>
                    </tr>
                  ) : (
                    stockTransfers.map((t) => (
                      <tr key={t.id}>
                        <td className="py-2.5 px-3 font-mono font-semibold">{t.transferNumber}</td>
                        <td className="py-2.5 px-3 tabular-nums whitespace-nowrap">{formatDate(t.transferDate)}</td>
                        <td className="py-2.5 px-3">
                          <p className="font-medium">{t.productName}</p>
                          <p className="font-mono text-[11px] text-slate-500">{t.sku}</p>
                        </td>
                        <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300">
                          {t.fromShopName} → {t.toShopName}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums font-medium">
                          {formatNumber(t.quantity)} {t.baseUnit}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          {formatINR(t.totalValue)}
                        </td>
                        <td className="py-2.5 px-3 text-slate-500 max-w-xs truncate">{t.notes || '—'}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* REPORTS & VALUATION TAB */}
      {activeTab === 'reports' && (
        <div className="space-y-5">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Shop-wise Inventory Valuation
                </h3>
                <p className="text-xs text-slate-500">
                  Calculated using Weighted-Average Cost (WAC) across live IndexedDB stock balances.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  exportToCsv(
                    `tradenova-shop-stock-report-${new Date().toISOString().slice(0, 10)}.csv`,
                    ['Shop', 'Code', 'SKUs', 'Units', 'Cost Valuation (WAC)', 'Retail Valuation', 'Low/Out Alerts'],
                    shopValuationRows.map((r) => [
                      r.shop.name,
                      r.shop.code,
                      r.skuCount,
                      r.units,
                      r.costValue.toFixed(2),
                      r.retailValue.toFixed(2),
                      r.alertCount,
                    ])
                  );
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                Export CSV
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2.5 px-4">Shop / Warehouse</th>
                    <th className="py-2.5 px-4 text-right">SKUs</th>
                    <th className="py-2.5 px-4 text-right">Total Units</th>
                    <th className="py-2.5 px-4 text-right">Cost Value (WAC)</th>
                    <th className="py-2.5 px-4 text-right">Wholesale Value</th>
                    <th className="py-2.5 px-4 text-right">Alerts</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {shopValuationRows.map((r) => (
                    <tr key={r.shop.id}>
                      <td className="py-2.5 px-4 font-medium">
                        {r.shop.name} ({r.shop.code})
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">{r.skuCount}</td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">{formatNumber(r.units)}</td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold">
                        {formatINR(r.costValue)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                        {formatINR(r.retailValue)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                        <span className={r.alertCount > 0 ? 'text-amber-700 dark:text-amber-400 font-semibold' : 'text-slate-400'}>
                          {r.alertCount}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Low Stock &amp; Reorder Action List ({lowStockReportRows.length})
                </h3>
                <p className="text-xs text-slate-500">
                  Products at or below minimum stock level, reorder level, or out of stock.
                </p>
              </div>
              <button
                type="button"
                onClick={handleExportCsv}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                Product Report CSV
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2.5 px-4">Product</th>
                    <th className="py-2.5 px-4">Status</th>
                    <th className="py-2.5 px-4 text-right">Current</th>
                    <th className="py-2.5 px-4 text-right">Min / Reorder</th>
                    <th className="py-2.5 px-4 text-right">Suggested Order</th>
                    <th className="py-2.5 px-4 text-right">Est. Cost</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {lowStockReportRows.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-sm text-slate-400">
                        All products are currently above reorder thresholds.
                      </td>
                    </tr>
                  ) : (
                    lowStockReportRows.map(({ product, health, suggestedReorderQty }) => (
                      <tr key={product.id}>
                        <td className="py-2.5 px-4">
                          <p className="font-medium">{product.name}</p>
                          <p className="font-mono text-[11px] text-slate-500">{product.sku}</p>
                        </td>
                        <td className="py-2.5 px-4 font-medium">
                          <span
                            className={
                              health === 'out_of_stock' || health === 'critical'
                                ? 'text-red-700 dark:text-red-400'
                                : 'text-amber-700 dark:text-amber-400'
                            }
                          >
                            {health === 'out_of_stock'
                              ? 'Out of stock'
                              : health === 'critical'
                              ? 'Critical'
                              : 'Low stock'}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                          {formatNumber(product.stockQty)} {product.unit}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-500">
                          {formatNumber(product.minStockLevel ?? 0)} / {formatNumber(product.reorderLevel)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold">
                          {formatNumber(suggestedReorderQty)} {product.unit}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                          {formatINR(suggestedReorderQty * product.purchasePrice)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Add / Edit Product Modal */}
      <Modal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        title={editingProduct ? 'Edit product' : 'Add new product'}
        description="Opening stock on new products is automatically logged in Stock Movements."
        size="lg"
      >
        <form onSubmit={handleSave} className="space-y-4">
          {formError && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-3.5 py-2.5 text-sm text-red-700 dark:text-red-300"
            >
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{formError}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                Product name *
              </label>
              <input
                type="text"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="Basmati Rice 25kg Bag"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                SKU code *
              </label>
              <input
                type="text"
                value={form.sku}
                onChange={(e) => setForm({ ...form, sku: e.target.value.toUpperCase() })}
                placeholder="GRN-BAS-25"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono uppercase focus:border-blue-600 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                Category
              </label>
              <input
                type="text"
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value })}
                placeholder="Grains & Pulses"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                Brand
              </label>
              <input
                type="text"
                value={form.brand}
                onChange={(e) => setForm({ ...form, brand: e.target.value })}
                placeholder="Royal Heritage"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                HSN / SAC code
              </label>
              <input
                type="text"
                value={form.hsnCode}
                onChange={(e) => setForm({ ...form, hsnCode: e.target.value })}
                placeholder="1006"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono focus:border-blue-600 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                Purchase / WAC (₹) *
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={form.purchasePrice}
                onChange={(e) => setForm({ ...form, purchasePrice: e.target.value })}
                placeholder="0.00"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono tabular-nums focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                Wholesale price (₹) *
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={form.sellingPrice}
                onChange={(e) => setForm({ ...form, sellingPrice: e.target.value })}
                placeholder="0.00"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono tabular-nums focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                MRP (₹)
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={form.mrp}
                onChange={(e) => setForm({ ...form, mrp: e.target.value })}
                placeholder="Optional"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono tabular-nums focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                GST rate (%)
              </label>
              <select
                value={form.gstRate}
                onChange={(e) => setForm({ ...form, gstRate: e.target.value })}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono tabular-nums focus:border-blue-600 focus:outline-none"
              >
                {GST_RATES.map((rate) => (
                  <option key={rate} value={rate}>
                    {rate}%
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                Unit
              </label>
              <select
                value={form.unit}
                onChange={(e) => setForm({ ...form, unit: e.target.value as ProductUnit })}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              >
                {PRODUCT_UNITS.map((u) => (
                  <option key={u.value} value={u.value}>
                    {u.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                Current stock
              </label>
              <input
                type="number"
                step="any"
                min="0"
                value={form.stockQty}
                onChange={(e) => setForm({ ...form, stockQty: e.target.value })}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono tabular-nums"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                Min stock
              </label>
              <input
                type="number"
                step="any"
                min="0"
                value={form.minStockLevel}
                onChange={(e) => setForm({ ...form, minStockLevel: e.target.value })}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono tabular-nums"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                Reorder level
              </label>
              <input
                type="number"
                step="any"
                min="0"
                value={form.reorderLevel}
                onChange={(e) => setForm({ ...form, reorderLevel: e.target.value })}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono tabular-nums"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                Barcode
              </label>
              <input
                type="text"
                value={form.barcode}
                onChange={(e) => setForm({ ...form, barcode: e.target.value })}
                placeholder="EAN / UPC"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                Assigned shop *
              </label>
              <select
                value={form.shopId}
                onChange={(e) => setForm({ ...form, shopId: e.target.value })}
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
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                Warehouse / Rack location
              </label>
              <input
                type="text"
                value={form.warehouseLocation}
                onChange={(e) => setForm({ ...form, warehouseLocation: e.target.value })}
                placeholder="Rack A-03 / Bin 2"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                Notes
              </label>
              <input
                type="text"
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
                placeholder="Packaging or batch notes"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-3 border-t border-slate-200 dark:border-slate-800 pt-4">
            <button
              type="button"
              onClick={() => setIsModalOpen(false)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 px-5 py-2 text-sm font-medium text-white cursor-pointer disabled:opacity-60"
            >
              {isSaving ? 'Saving...' : editingProduct ? 'Save changes' : 'Add product'}
            </button>
          </div>
        </form>
      </Modal>

      <StockAdjustmentModal
        product={adjustingProduct}
        onClose={() => setAdjustingProduct(null)}
        onSubmit={async (payload) => {
          const res = await adjustStock(payload);
          toast.success(
            'Stock updated',
            `${res.product.name} balance is now ${formatNumber(res.product.stockQty)} ${res.product.unit}.`
          );
        }}
      />

      <StockTransferModal
        isOpen={isTransferOpen}
        shops={shops}
        products={products}
        onClose={() => setIsTransferOpen(false)}
        onSubmit={async (payload) => {
          const trf = await transferStock(payload);
          toast.success(
            'Transfer complete',
            `${trf.transferNumber}: moved ${formatNumber(trf.quantity)} ${trf.baseUnit} to ${trf.toShopName}.`
          );
        }}
      />

      <CsvImportModal
        isOpen={isCsvImportOpen}
        shops={shops}
        onClose={() => setIsCsvImportOpen(false)}
        onImport={async (rows, shopId) => {
          const res = await importProductsCsvRows(rows, shopId);
          toast.success('CSV processed', `Created ${res.createdCount}, skipped ${res.skippedCount}.`);
          return res;
        }}
      />

      <ConfirmDialog
        isOpen={Boolean(deletingProduct)}
        onClose={() => setDeletingProduct(null)}
        onConfirm={handleDeleteConfirm}
        title="Delete product?"
        message={
          deletingProduct
            ? `Remove "${deletingProduct.name}" (${deletingProduct.sku}) from your inventory catalog?`
            : ''
        }
        confirmLabel="Delete product"
        isSubmitting={isDeleting}
      />
    </div>
  );
}
