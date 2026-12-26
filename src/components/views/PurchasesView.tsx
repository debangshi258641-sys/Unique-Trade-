import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Download,
  Eye,
  FilePlus2,
  Plus,
  RotateCcw,
  Save,
  Search,
  Trash2,
  Wallet,
} from 'lucide-react';
import { useApp } from '@/src/contexts/AppContext';
import { useToast } from '@/src/components/ui/ToastProvider';
import { ConfirmDialog } from '@/src/components/ui/ConfirmDialog';
import { PurchasePaymentModal } from '@/src/components/purchases/PurchasePaymentModal';
import { PurchaseReturnModal } from '@/src/components/purchases/PurchaseReturnModal';
import { PurchasePreviewModal } from '@/src/components/purchases/PurchasePreviewModal';
import { generateId } from '@/src/lib/crypto';
import {
  BILLING_UNITS,
  calculateInvoice,
  computeFinancialYear,
  fromPaise,
  resolveUnitConversionFactor,
  toPaise,
} from '@/src/lib/billingMath';
import {
  exportToCsv,
  formatDate,
  formatINR,
  formatNumber,
  getErrorMessage,
  GST_RATES,
} from '@/src/lib/format';
import type {
  DiscountType,
  InvoiceMode,
  InvoicePayment,
  PaymentMethod,
  Product,
  ProductUnit,
  PurchaseInvoice,
  PurchaseLineInput,
  TaxPricingMode,
} from '@/src/types/erp';

type PurchaseTab = 'new' | 'history' | 'returns';

const PAYMENT_STATUS_LABEL = {
  paid: 'Paid',
  partial: 'Partial',
  unpaid: 'Unpaid',
} as const;

export function PurchasesView() {
  const {
    businessProfile,
    shops,
    suppliers,
    products,
    purchases,
    purchaseReturns,
    stockBatches,
    activeShopFilter,
    getNextPurchaseRefPreview,
    saveDraftPurchase,
    finalizePurchase,
    deleteDraftPurchase,
    recordPurchasePayment,
    createPurchaseReturn,
    setActiveModule,
  } = useApp();
  const { showToast } = useToast();

  const [activeTab, setActiveTab] = useState<PurchaseTab>('new');

  // Form state
  const [draftId, setDraftId] = useState<string | undefined>(undefined);
  const [idempotencyKey, setIdempotencyKey] = useState<string>(() => generateId('pikey'));
  const [nextRefPreview, setNextRefPreview] = useState('TN-PUR/—/0001');
  const [mode, setMode] = useState<InvoiceMode>('gst');
  const [taxPricingMode, setTaxPricingMode] = useState<TaxPricingMode>('exclusive');
  const [purchaseDate, setPurchaseDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [shopId, setShopId] = useState('');
  const [supplierId, setSupplierId] = useState('');
  const [supplierInvoiceNumber, setSupplierInvoiceNumber] = useState('');
  const [lines, setLines] = useState<PurchaseLineInput[]>([]);
  const [productQuery, setProductQuery] = useState('');
  const [invoiceDiscountType, setInvoiceDiscountType] = useState<DiscountType>('fixed');
  const [invoiceDiscountValue, setInvoiceDiscountValue] = useState('0');
  const [freightCharge, setFreightCharge] = useState('0');
  const [packingCharge, setPackingCharge] = useState('0');
  const [freightTaxRate, setFreightTaxRate] = useState(18);
  const [applyRoundOff, setApplyRoundOff] = useState(true);
  const [payments, setPayments] = useState<InvoicePayment[]>([]);
  const [payMethod, setPayMethod] = useState<PaymentMethod>('bank_transfer');
  const [payAmount, setPayAmount] = useState('');
  const [payRef, setPayRef] = useState('');
  const [notes, setNotes] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // History filters & modals
  const [historySearch, setHistorySearch] = useState('');
  const [historyStatus, setHistoryStatus] = useState<'all' | 'finalized' | 'draft'>('all');
  const [historyPayment, setHistoryPayment] = useState<'all' | 'paid' | 'partial' | 'unpaid'>('all');
  const [previewPurchase, setPreviewPurchase] = useState<PurchaseInvoice | null>(null);
  const [paymentTarget, setPaymentTarget] = useState<PurchaseInvoice | null>(null);
  const [returnTarget, setReturnTarget] = useState<PurchaseInvoice | null>(null);
  const [deleteDraftTarget, setDeleteDraftTarget] = useState<PurchaseInvoice | null>(null);

  useEffect(() => {
    if (!shopId && shops.length > 0) {
      const preferred =
        activeShopFilter !== 'all'
          ? shops.find((s) => s.id === activeShopFilter)
          : shops.find((s) => s.isPrimary) ?? shops[0];
      if (preferred) setShopId(preferred.id);
    }
  }, [shops, activeShopFilter, shopId]);

  useEffect(() => {
    const fy = computeFinancialYear(purchaseDate, businessProfile?.financialYearStartMonth ?? 4);
    const prefix = businessProfile?.invoicePrefix || 'TN';
    void getNextPurchaseRefPreview(prefix, fy).then(setNextRefPreview).catch(() => {});
  }, [purchaseDate, businessProfile, purchases.length, getNextPurchaseRefPreview]);

  const selectedShop = useMemo(
    () => shops.find((s) => s.id === shopId) ?? shops[0] ?? null,
    [shops, shopId]
  );

  const selectedSupplier = useMemo(
    () => suppliers.find((s) => s.id === supplierId) ?? null,
    [suppliers, supplierId]
  );

  // Real-time duplicate supplier invoice detection
  const duplicatePurchaseMatch = useMemo(() => {
    const norm = supplierInvoiceNumber.trim().toUpperCase();
    if (!supplierId || !norm) return null;
    return (
      purchases.find(
        (p) =>
          p.status === 'finalized' &&
          p.id !== draftId &&
          p.supplierId === supplierId &&
          p.supplierInvoiceNumber.trim().toUpperCase() === norm
      ) ?? null
    );
  }, [purchases, supplierId, supplierInvoiceNumber, draftId]);

  const filteredProducts = useMemo(() => {
    const q = productQuery.trim().toLowerCase();
    if (!q) return [];
    return products
      .filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          p.sku.toLowerCase().includes(q) ||
          (p.barcode && p.barcode.toLowerCase().includes(q)) ||
          (p.hsnCode && p.hsnCode.toLowerCase().includes(q))
      )
      .slice(0, 8);
  }, [products, productQuery]);

  const calc = useMemo(() => {
    const shopState = selectedShop?.state || businessProfile?.state || '';
    const supState = selectedSupplier?.state || shopState;
    return calculateInvoice({
      lines,
      mode,
      taxPricingMode,
      businessState: supState,
      placeOfSupply: shopState,
      invoiceDiscountType,
      invoiceDiscountValue: Number(invoiceDiscountValue) || 0,
      freightCharge: Number(freightCharge) || 0,
      packingCharge: Number(packingCharge) || 0,
      freightTaxRate: mode === 'gst' ? freightTaxRate : 0,
      applyRoundOff,
      payments,
    });
  }, [
    lines,
    mode,
    taxPricingMode,
    selectedShop,
    selectedSupplier,
    businessProfile,
    invoiceDiscountType,
    invoiceDiscountValue,
    freightCharge,
    packingCharge,
    freightTaxRate,
    applyRoundOff,
    payments,
  ]);

  const resetForm = () => {
    setDraftId(undefined);
    setIdempotencyKey(generateId('pikey'));
    setSupplierInvoiceNumber('');
    setLines([]);
    setProductQuery('');
    setInvoiceDiscountType('fixed');
    setInvoiceDiscountValue('0');
    setFreightCharge('0');
    setPackingCharge('0');
    setPayments([]);
    setPayAmount('');
    setPayRef('');
    setNotes('');
    setFormError(null);
  };

  const addProductLine = (product: Product) => {
    setFormError(null);
    setLines((prev) => [
      ...prev,
      {
        lineId: generateId('pln'),
        productId: product.id,
        productName: product.name,
        sku: product.sku,
        hsnCode: product.hsnCode,
        baseUnit: product.unit,
        selectedUnit: product.unit,
        conversionFactor: 1,
        quantity: 1,
        unitPrice: product.purchasePrice,
        discountType: 'percent',
        discountValue: 0,
        gstRate: product.gstRate,
        batchNumber: '',
        expiryDate: '',
      },
    ]);
    setProductQuery('');
  };

  const updateLine = (lineId: string, patch: Partial<PurchaseLineInput>) => {
    setLines((prev) =>
      prev.map((l) => {
        if (l.lineId !== lineId) return l;
        const next = { ...l, ...patch };
        if (patch.selectedUnit && patch.selectedUnit !== l.selectedUnit) {
          const factor = resolveUnitConversionFactor(l.baseUnit, patch.selectedUnit as ProductUnit);
          next.conversionFactor = factor;
        }
        return next;
      })
    );
  };

  const removeLine = (lineId: string) => {
    setLines((prev) => prev.filter((l) => l.lineId !== lineId));
  };

  const handleAddPayment = () => {
    const amt = payMethod === 'credit' ? calc.totals.balanceDue : Number(payAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      setFormError('Enter a payment amount greater than ₹0.00.');
      return;
    }
    setFormError(null);
    setPayments((prev) => [
      ...prev,
      {
        id: generateId('ppay'),
        method: payMethod,
        amount: fromPaise(toPaise(amt)),
        reference: payRef.trim(),
        paidAt: `${purchaseDate}T${new Date().toISOString().slice(11)}`,
      },
    ]);
    setPayAmount('');
    setPayRef('');
  };

  const handleSaveDraft = async () => {
    setFormError(null);
    if (!lines.length) {
      setFormError('Add at least one item before saving a draft purchase.');
      return;
    }
    if (!selectedShop) {
      setFormError('Please create or select a receiving shop/warehouse first.');
      return;
    }
    setIsSubmitting(true);
    try {
      const saved = await saveDraftPurchase({
        draftId,
        idempotencyKey,
        supplierInvoiceNumber,
        supplierId: selectedSupplier?.id ?? '',
        supplierName: selectedSupplier?.name ?? '',
        supplierPhone: selectedSupplier?.phone ?? '',
        supplierGstin: selectedSupplier?.gstin ?? '',
        supplierState: selectedSupplier?.state ?? selectedShop.state,
        shopId: selectedShop.id,
        mode,
        taxPricingMode,
        purchaseDate,
        lines,
        invoiceDiscountType,
        invoiceDiscountValue: Number(invoiceDiscountValue) || 0,
        freightCharge: Number(freightCharge) || 0,
        packingCharge: Number(packingCharge) || 0,
        freightTaxRate: mode === 'gst' ? freightTaxRate : 0,
        applyRoundOff,
        payments,
        notes,
      });
      setDraftId(saved.id);
      showToast(`Draft purchase saved (${saved.purchaseRef}).`, 'success');
    } catch (err) {
      setFormError(getErrorMessage(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleFinalize = async () => {
    setFormError(null);
    if (!selectedShop) {
      setFormError('Select a receiving shop/warehouse.');
      return;
    }
    if (!selectedSupplier) {
      setFormError('Select a supplier before finalizing this purchase invoice.');
      return;
    }
    if (!supplierInvoiceNumber.trim()) {
      setFormError('Enter the supplier invoice number for duplicate detection and audit tracking.');
      return;
    }
    if (duplicatePurchaseMatch) {
      setFormError(
        `Duplicate supplier invoice blocked: Bill "${supplierInvoiceNumber.trim().toUpperCase()}" already exists under ${duplicatePurchaseMatch.purchaseRef}.`
      );
      return;
    }
    if (!lines.length) {
      setFormError('Add at least one product line.');
      return;
    }

    setIsSubmitting(true);
    try {
      const finalized = await finalizePurchase({
        draftId,
        idempotencyKey,
        supplierInvoiceNumber,
        supplierId: selectedSupplier.id,
        supplierName: selectedSupplier.name,
        supplierPhone: selectedSupplier.phone,
        supplierGstin: selectedSupplier.gstin,
        supplierState: selectedSupplier.state || selectedShop.state,
        shopId: selectedShop.id,
        mode,
        taxPricingMode,
        purchaseDate,
        lines,
        invoiceDiscountType,
        invoiceDiscountValue: Number(invoiceDiscountValue) || 0,
        freightCharge: Number(freightCharge) || 0,
        packingCharge: Number(packingCharge) || 0,
        freightTaxRate: mode === 'gst' ? freightTaxRate : 0,
        applyRoundOff,
        payments,
        notes,
      });
      showToast(
        `Purchase ${finalized.purchaseRef} finalized. Stock & weighted-average cost updated.`,
        'success'
      );
      resetForm();
      setPreviewPurchase(finalized);
    } catch (err) {
      setFormError(getErrorMessage(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  const loadDraftIntoForm = (draft: PurchaseInvoice) => {
    setDraftId(draft.id);
    setIdempotencyKey(draft.idempotencyKey || generateId('pikey'));
    setMode(draft.mode);
    setTaxPricingMode(draft.taxPricingMode);
    setPurchaseDate(draft.purchaseDate);
    setShopId(draft.shopId);
    setSupplierId(draft.supplierId);
    setSupplierInvoiceNumber(draft.supplierInvoiceNumber);
    setLines(
      draft.items.map((item) => ({
        lineId: item.lineId,
        productId: item.productId,
        productName: item.productName,
        sku: item.sku,
        hsnCode: item.hsnCode,
        baseUnit: item.baseUnit,
        selectedUnit: item.selectedUnit,
        conversionFactor: item.conversionFactor,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        discountType: item.discountType,
        discountValue: item.discountValue,
        gstRate: item.gstRate,
        batchNumber: item.batchNumber ?? '',
        expiryDate: item.expiryDate ?? '',
      }))
    );
    setInvoiceDiscountType(draft.invoiceDiscountType);
    setInvoiceDiscountValue(String(draft.invoiceDiscountValue));
    setFreightCharge(String(draft.freightCharge));
    setPackingCharge(String(draft.packingCharge));
    setFreightTaxRate(draft.freightTaxRate);
    setApplyRoundOff(draft.applyRoundOff);
    setPayments(draft.payments);
    setNotes(draft.notes);
    setFormError(null);
    setActiveTab('new');
  };

  const scopedPurchases = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    return purchases.filter((p) => {
      if (activeShopFilter !== 'all' && p.shopId !== activeShopFilter) return false;
      if (historyStatus !== 'all' && p.status !== historyStatus) return false;
      if (historyPayment !== 'all' && p.paymentStatus !== historyPayment) return false;
      if (!q) return true;
      return (
        p.purchaseRef.toLowerCase().includes(q) ||
        p.supplierInvoiceNumber.toLowerCase().includes(q) ||
        p.supplierName.toLowerCase().includes(q)
      );
    });
  }, [purchases, activeShopFilter, historySearch, historyStatus, historyPayment]);

  const historySummary = useMemo(() => {
    const finalized = scopedPurchases.filter((p) => p.status === 'finalized');
    const totalPurchased = fromPaise(finalized.reduce((s, p) => s + toPaise(p.totals.grandTotal), 0));
    const totalDue = fromPaise(finalized.reduce((s, p) => s + toPaise(p.balanceDue), 0));
    const totalReturned = fromPaise(finalized.reduce((s, p) => s + toPaise(p.returnedAmount), 0));
    return { count: finalized.length, totalPurchased, totalDue, totalReturned };
  }, [scopedPurchases]);

  const handleExportPurchasesCsv = () => {
    exportToCsv(
      `tradenova-purchases-${new Date().toISOString().slice(0, 10)}.csv`,
      [
        'Purchase Ref',
        'Supplier Bill No',
        'Date',
        'Supplier',
        'Shop',
        'Mode',
        'Status',
        'Taxable',
        'GST',
        'Grand Total',
        'Paid',
        'Returned',
        'Balance Due',
        'Payment Status',
      ],
      scopedPurchases.map((p) => [
        p.purchaseRef,
        p.supplierInvoiceNumber,
        p.purchaseDate,
        p.supplierName,
        p.shopName,
        p.mode,
        p.status,
        p.totals.taxableSubtotal,
        p.totals.totalTax,
        p.totals.grandTotal,
        p.amountPaid,
        p.returnedAmount,
        p.balanceDue,
        p.paymentStatus,
      ])
    );
    showToast(`Exported ${scopedPurchases.length} purchase record(s) to CSV.`, 'success');
  };

  return (
    <div className="space-y-5">
      {/* Header & Tabs */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-50 tracking-tight">
            Purchases & Supplier Bills
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Inward stock procurement, weighted-average costing, batch tracking, and supplier debit notes.
          </p>
        </div>

        <div className="flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-1">
          {(
            [
              { id: 'new', label: 'New Purchase' },
              { id: 'history', label: `History (${purchases.length})` },
              { id: 'returns', label: `Returns (${purchaseReturns.length})` },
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
      </div>

      {/* NEW PURCHASE TAB */}
      {activeTab === 'new' && (
        <div className="space-y-4">
          {suppliers.length === 0 || products.length === 0 ? (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center space-y-3">
              <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                Add at least one supplier and one product to record purchases.
              </p>
              <div className="flex items-center justify-center gap-2.5">
                {suppliers.length === 0 && (
                  <button
                    type="button"
                    onClick={() => setActiveModule('suppliers')}
                    className="rounded-lg bg-blue-700 px-4 py-2 text-xs font-medium text-white cursor-pointer"
                  >
                    Add supplier
                  </button>
                )}
                {products.length === 0 && (
                  <button
                    type="button"
                    onClick={() => setActiveModule('inventory')}
                    className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                  >
                    Add products
                  </button>
                )}
              </div>
            </div>
          ) : (
            <>
              {formError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-sm text-red-700 dark:text-red-300"
                >
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>{formError}</span>
                </div>
              )}

              {duplicatePurchaseMatch && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-4 py-3 text-xs text-amber-900 dark:text-amber-200"
                >
                  <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>
                    Duplicate supplier invoice detected: Bill{' '}
                    <span className="font-mono font-semibold">
                      {duplicatePurchaseMatch.supplierInvoiceNumber}
                    </span>{' '}
                    is already finalized under{' '}
                    <span className="font-mono font-semibold">{duplicatePurchaseMatch.purchaseRef}</span>{' '}
                    ({formatDate(duplicatePurchaseMatch.purchaseDate)},{' '}
                    {formatINR(duplicatePurchaseMatch.totals.grandTotal)}).
                  </span>
                </div>
              )}

              {/* Header Controls */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-3">
                  <div className="flex items-center gap-3 text-xs">
                    <span className="text-slate-500 dark:text-slate-400">Next Ref:</span>
                    <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                      {draftId ? 'Editing Draft' : nextRefPreview}
                    </span>
                    <span className="text-slate-300 dark:text-slate-700">·</span>
                    <span className="text-slate-500 dark:text-slate-400">
                      Costing: Weighted-Average (WAC)
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="flex rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 text-xs">
                      <button
                        type="button"
                        onClick={() => setMode('gst')}
                        className={`rounded-md px-2.5 py-1 font-medium cursor-pointer ${
                          mode === 'gst'
                            ? 'bg-blue-700 text-white'
                            : 'text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        GST
                      </button>
                      <button
                        type="button"
                        onClick={() => setMode('non_gst')}
                        className={`rounded-md px-2.5 py-1 font-medium cursor-pointer ${
                          mode === 'non_gst'
                            ? 'bg-slate-800 dark:bg-slate-200 text-white dark:text-slate-900'
                            : 'text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        Non-GST
                      </button>
                    </div>
                    {mode === 'gst' && (
                      <div className="flex rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 text-xs">
                        <button
                          type="button"
                          onClick={() => setTaxPricingMode('exclusive')}
                          className={`rounded-md px-2.5 py-1 font-medium cursor-pointer ${
                            taxPricingMode === 'exclusive'
                              ? 'bg-slate-800 dark:bg-slate-200 text-white dark:text-slate-900'
                              : 'text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          Tax Excl.
                        </button>
                        <button
                          type="button"
                          onClick={() => setTaxPricingMode('inclusive')}
                          className={`rounded-md px-2.5 py-1 font-medium cursor-pointer ${
                            taxPricingMode === 'inclusive'
                              ? 'bg-slate-800 dark:bg-slate-200 text-white dark:text-slate-900'
                              : 'text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          Tax Incl.
                        </button>
                      </div>
                    )}
                    {draftId && (
                      <button
                        type="button"
                        onClick={resetForm}
                        className="rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 py-1 text-xs font-medium text-slate-600 dark:text-slate-300 cursor-pointer"
                      >
                        Discard edit
                      </button>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Supplier *
                    </label>
                    <select
                      value={supplierId}
                      onChange={(e) => setSupplierId(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                    >
                      <option value="">Select supplier...</option>
                      {suppliers.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name} {s.state ? `(${s.state})` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Supplier Invoice No. *
                    </label>
                    <input
                      type="text"
                      value={supplierInvoiceNumber}
                      onChange={(e) => setSupplierInvoiceNumber(e.target.value)}
                      placeholder="e.g. SUP/2026/089"
                      className={`w-full rounded-lg border px-3 py-2 text-sm font-mono uppercase focus:outline-none ${
                        duplicatePurchaseMatch
                          ? 'border-amber-500 bg-amber-50/40 dark:bg-amber-950/20'
                          : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 focus:border-blue-600'
                      }`}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Purchase Date
                    </label>
                    <input
                      type="date"
                      value={purchaseDate}
                      onChange={(e) => setPurchaseDate(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm tabular-nums focus:border-blue-600 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Receiving Shop / Warehouse *
                    </label>
                    <select
                      value={shopId}
                      onChange={(e) => setShopId(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                    >
                      {shops.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name} ({s.code})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Product Search */}
                <div className="relative">
                  <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={productQuery}
                    onChange={(e) => setProductQuery(e.target.value)}
                    placeholder="Search products by name, SKU, barcode, or HSN to add to purchase bill..."
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 pl-9 pr-3 py-2.5 text-sm focus:border-blue-600 focus:outline-none"
                  />
                  {filteredProducts.length > 0 && (
                    <div className="absolute z-20 left-0 right-0 mt-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-lg max-h-64 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                      {filteredProducts.map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => addProductLine(p)}
                          className="w-full flex items-center justify-between px-3.5 py-2.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          <div>
                            <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                              {p.name}
                            </p>
                            <p className="text-xs font-mono text-slate-500">
                              {p.sku}
                              {p.barcode ? ` · Barcode ${p.barcode}` : ''} · Stock: {p.stockQty} {p.unit}
                            </p>
                          </div>
                          <div className="text-right text-xs font-mono tabular-nums">
                            <p className="font-semibold text-slate-900 dark:text-slate-100">
                              Cost {formatINR(p.purchasePrice)}
                            </p>
                            <p className="text-slate-500">GST {p.gstRate}%</p>
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Line Items Table */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                      <tr>
                        <th className="py-2.5 px-3 min-w-[180px]">Product</th>
                        <th className="py-2.5 px-2 min-w-[110px]">Batch / Exp</th>
                        <th className="py-2.5 px-2 w-24 text-right">Qty</th>
                        <th className="py-2.5 px-2 w-24">Unit</th>
                        <th className="py-2.5 px-2 w-28 text-right">Rate (₹)</th>
                        <th className="py-2.5 px-2 w-28 text-right">Discount</th>
                        {mode === 'gst' && <th className="py-2.5 px-2 w-20 text-right">GST %</th>}
                        <th className="py-2.5 px-3 text-right min-w-[100px]">Line Total</th>
                        <th className="py-2.5 px-2 w-10"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {lines.length === 0 ? (
                        <tr>
                          <td
                            colSpan={mode === 'gst' ? 9 : 8}
                            className="py-10 text-center text-sm text-slate-400 dark:text-slate-500"
                          >
                            Search and select products above to start building this purchase invoice.
                          </td>
                        </tr>
                      ) : (
                        lines.map((line, idx) => {
                          const cl = calc.calculatedLines[idx];
                          return (
                            <tr key={line.lineId} className="align-top">
                              <td className="py-2.5 px-3">
                                <p className="font-medium text-slate-900 dark:text-slate-100">
                                  {line.productName}
                                </p>
                                <p className="font-mono text-[11px] text-slate-500 mt-0.5">
                                  {line.sku}
                                  {line.hsnCode ? ` · HSN ${line.hsnCode}` : ''}
                                </p>
                                {cl && cl.conversionFactor !== 1 && (
                                  <p className="font-mono text-[10px] text-blue-700 dark:text-blue-400 mt-0.5">
                                    +{formatNumber(cl.baseQtyDeducted)} {line.baseUnit} into stock
                                  </p>
                                )}
                              </td>
                              <td className="py-2.5 px-2 space-y-1">
                                <input
                                  type="text"
                                  value={line.batchNumber ?? ''}
                                  onChange={(e) => updateLine(line.lineId, { batchNumber: e.target.value })}
                                  placeholder="Batch #"
                                  className="w-28 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-1.5 py-1 text-[11px] font-mono uppercase"
                                />
                                <input
                                  type="date"
                                  value={line.expiryDate ?? ''}
                                  onChange={(e) => updateLine(line.lineId, { expiryDate: e.target.value })}
                                  className="w-28 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-1.5 py-1 text-[11px] tabular-nums"
                                />
                              </td>
                              <td className="py-2.5 px-2">
                                <input
                                  type="number"
                                  min="0.001"
                                  step="any"
                                  value={line.quantity}
                                  onChange={(e) =>
                                    updateLine(line.lineId, { quantity: Number(e.target.value) || 0 })
                                  }
                                  className="w-20 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-right font-mono tabular-nums"
                                />
                              </td>
                              <td className="py-2.5 px-2">
                                <select
                                  value={line.selectedUnit}
                                  onChange={(e) =>
                                    updateLine(line.lineId, { selectedUnit: e.target.value as ProductUnit })
                                  }
                                  className="w-24 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-1.5 py-1 text-xs"
                                >
                                  {BILLING_UNITS.map((u) => (
                                    <option key={u.unit} value={u.unit}>
                                      {u.unit}
                                    </option>
                                  ))}
                                </select>
                              </td>
                              <td className="py-2.5 px-2">
                                <input
                                  type="number"
                                  min="0"
                                  step="0.01"
                                  value={line.unitPrice}
                                  onChange={(e) =>
                                    updateLine(line.lineId, { unitPrice: Number(e.target.value) || 0 })
                                  }
                                  className="w-24 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-right font-mono tabular-nums"
                                />
                              </td>
                              <td className="py-2.5 px-2">
                                <div className="flex items-center gap-1 justify-end">
                                  <input
                                    type="number"
                                    min="0"
                                    step="0.01"
                                    value={line.discountValue}
                                    onChange={(e) =>
                                      updateLine(line.lineId, {
                                        discountValue: Number(e.target.value) || 0,
                                      })
                                    }
                                    className="w-16 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-1.5 py-1 text-right font-mono tabular-nums"
                                  />
                                  <select
                                    value={line.discountType}
                                    onChange={(e) =>
                                      updateLine(line.lineId, {
                                        discountType: e.target.value as DiscountType,
                                      })
                                    }
                                    className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-1 py-1 text-[11px]"
                                  >
                                    <option value="percent">%</option>
                                    <option value="fixed">₹</option>
                                  </select>
                                </div>
                              </td>
                              {mode === 'gst' && (
                                <td className="py-2.5 px-2">
                                  <select
                                    value={line.gstRate}
                                    onChange={(e) =>
                                      updateLine(line.lineId, { gstRate: Number(e.target.value) })
                                    }
                                    className="w-16 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-1 py-1 text-right font-mono tabular-nums"
                                  >
                                    {GST_RATES.map((r) => (
                                      <option key={r} value={r}>
                                        {r}%
                                      </option>
                                    ))}
                                  </select>
                                </td>
                              )}
                              <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                                <p className="font-semibold text-slate-900 dark:text-slate-100">
                                  {formatINR(cl?.lineTotal ?? 0)}
                                </p>
                                {mode === 'gst' && cl && (
                                  <p className="text-[10px] text-slate-500">
                                    Tax {formatINR(cl.totalTaxAmount)}
                                  </p>
                                )}
                              </td>
                              <td className="py-2.5 px-2 text-center">
                                <button
                                  type="button"
                                  onClick={() => removeLine(line.lineId)}
                                  aria-label="Remove item"
                                  className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Charges, Payments & Totals */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                <div className="lg:col-span-7 space-y-4">
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
                    <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Bill Adjustments & Charges
                    </h2>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                      <div>
                        <label className="block text-slate-600 dark:text-slate-400 mb-1">
                          Bill Discount
                        </label>
                        <div className="flex gap-1">
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            value={invoiceDiscountValue}
                            onChange={(e) => setInvoiceDiscountValue(e.target.value)}
                            className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 font-mono tabular-nums"
                          />
                          <select
                            value={invoiceDiscountType}
                            onChange={(e) => setInvoiceDiscountType(e.target.value as DiscountType)}
                            className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-1.5"
                          >
                            <option value="fixed">₹</option>
                            <option value="percent">%</option>
                          </select>
                        </div>
                      </div>
                      <div>
                        <label className="block text-slate-600 dark:text-slate-400 mb-1">
                          Freight (₹)
                        </label>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={freightCharge}
                          onChange={(e) => setFreightCharge(e.target.value)}
                          className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 font-mono tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block text-slate-600 dark:text-slate-400 mb-1">
                          Packing (₹)
                        </label>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={packingCharge}
                          onChange={(e) => setPackingCharge(e.target.value)}
                          className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 font-mono tabular-nums"
                        />
                      </div>
                      {mode === 'gst' && (
                        <div>
                          <label className="block text-slate-600 dark:text-slate-400 mb-1">
                            Freight GST %
                          </label>
                          <select
                            value={freightTaxRate}
                            onChange={(e) => setFreightTaxRate(Number(e.target.value))}
                            className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 font-mono tabular-nums"
                          >
                            {GST_RATES.map((r) => (
                              <option key={r} value={r}>
                                {r}%
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                    </div>
                    <input
                      type="text"
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="LR / Transport number, delivery remarks, internal purchase notes..."
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs focus:border-blue-600 focus:outline-none"
                    />
                  </div>

                  {/* Payments */}
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
                    <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Supplier Payments (Leave empty for full credit purchase)
                    </h2>
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 text-xs">
                      <select
                        value={payMethod}
                        onChange={(e) => setPayMethod(e.target.value as PaymentMethod)}
                        className="sm:col-span-3 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2"
                      >
                        <option value="bank_transfer">Bank Transfer</option>
                        <option value="upi">UPI</option>
                        <option value="cash">Cash</option>
                        <option value="credit">On Credit</option>
                      </select>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        disabled={payMethod === 'credit'}
                        value={payAmount}
                        onChange={(e) => setPayAmount(e.target.value)}
                        placeholder={payMethod === 'credit' ? 'Full due' : 'Amount (₹)'}
                        className="sm:col-span-3 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 font-mono tabular-nums disabled:opacity-50"
                      />
                      <input
                        type="text"
                        value={payRef}
                        onChange={(e) => setPayRef(e.target.value)}
                        placeholder="UTR / Ref"
                        className="sm:col-span-4 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 font-mono"
                      />
                      <button
                        type="button"
                        onClick={handleAddPayment}
                        className="sm:col-span-2 inline-flex items-center justify-center gap-1 rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 px-2.5 py-2 font-medium cursor-pointer"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Add
                      </button>
                    </div>
                    {payments.length > 0 && (
                      <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                        {payments.map((p) => (
                          <div key={p.id} className="flex items-center justify-between py-1.5 font-mono">
                            <span>
                              {p.method.replace('_', ' ').toUpperCase()}
                              {p.reference ? ` · ${p.reference}` : ''}
                            </span>
                            <div className="flex items-center gap-2">
                              <span className="tabular-nums">{formatINR(p.amount)}</span>
                              <button
                                type="button"
                                onClick={() => setPayments((prev) => prev.filter((x) => x.id !== p.id))}
                                className="text-slate-400 hover:text-red-600 cursor-pointer"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {/* Live Summary */}
                <div className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-col justify-between gap-4">
                  <div className="space-y-2 text-xs">
                    <div className="flex justify-between">
                      <span className="text-slate-500">Taxable subtotal</span>
                      <span className="font-mono tabular-nums">{formatINR(calc.totals.taxableSubtotal)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Total discount</span>
                      <span className="font-mono tabular-nums">-{formatINR(calc.totals.totalDiscount)}</span>
                    </div>
                    {mode === 'gst' && (
                      <>
                        {!calc.totals.isInterState ? (
                          <>
                            <div className="flex justify-between">
                              <span className="text-slate-500">CGST (Intra-state)</span>
                              <span className="font-mono tabular-nums">{formatINR(calc.totals.cgstTotal)}</span>
                            </div>
                            <div className="flex justify-between">
                              <span className="text-slate-500">SGST (Intra-state)</span>
                              <span className="font-mono tabular-nums">{formatINR(calc.totals.sgstTotal)}</span>
                            </div>
                          </>
                        ) : (
                          <div className="flex justify-between">
                            <span className="text-slate-500">IGST (Inter-state)</span>
                            <span className="font-mono tabular-nums">{formatINR(calc.totals.igstTotal)}</span>
                          </div>
                        )}
                      </>
                    )}
                    <div className="flex justify-between">
                      <span className="text-slate-500">Freight & packing</span>
                      <span className="font-mono tabular-nums">
                        {formatINR(calc.totals.freightCharge + calc.totals.packingCharge)}
                      </span>
                    </div>
                    <label className="flex items-center justify-between cursor-pointer pt-1">
                      <span className="flex items-center gap-1.5 text-slate-500">
                        <input
                          type="checkbox"
                          checked={applyRoundOff}
                          onChange={(e) => setApplyRoundOff(e.target.checked)}
                          className="rounded border-slate-300"
                        />
                        Round off
                      </span>
                      <span className="font-mono tabular-nums">{formatINR(calc.totals.roundOff)}</span>
                    </label>
                    <div className="border-t border-slate-200 dark:border-slate-800 pt-2.5 flex justify-between text-base font-semibold text-slate-900 dark:text-slate-50">
                      <span>Grand Total</span>
                      <span className="font-mono tabular-nums">{formatINR(calc.totals.grandTotal)}</span>
                    </div>
                    <div className="flex justify-between text-emerald-700 dark:text-emerald-400">
                      <span>Paid now</span>
                      <span className="font-mono tabular-nums">{formatINR(calc.totals.amountPaid)}</span>
                    </div>
                    <div className="flex justify-between font-semibold text-slate-900 dark:text-slate-100">
                      <span>Outstanding payable</span>
                      <span className="font-mono tabular-nums">{formatINR(calc.totals.balanceDue)}</span>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5 pt-2 border-t border-slate-200 dark:border-slate-800">
                    <button
                      type="button"
                      disabled={isSubmitting}
                      onClick={handleSaveDraft}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 py-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer disabled:opacity-50"
                    >
                      <Save className="h-3.5 w-3.5" />
                      Save draft
                    </button>
                    <button
                      type="button"
                      disabled={isSubmitting || Boolean(duplicatePurchaseMatch)}
                      onClick={handleFinalize}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 py-2.5 text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
                    >
                      <FilePlus2 className="h-3.5 w-3.5" />
                      {isSubmitting ? 'Posting...' : 'Finalize purchase'}
                    </button>
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* PURCHASE HISTORY TAB */}
      {activeTab === 'history' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
              <p className="text-xs text-slate-500 dark:text-slate-400">Finalized Bills</p>
              <p className="text-xl font-semibold font-mono tabular-nums mt-1">{historySummary.count}</p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
              <p className="text-xs text-slate-500 dark:text-slate-400">Total Purchases</p>
              <p className="text-xl font-semibold font-mono tabular-nums mt-1">
                {formatINR(historySummary.totalPurchased)}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
              <p className="text-xs text-slate-500 dark:text-slate-400">Payables Due</p>
              <p className="text-xl font-semibold font-mono tabular-nums text-amber-700 dark:text-amber-400 mt-1">
                {formatINR(historySummary.totalDue)}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
              <p className="text-xs text-slate-500 dark:text-slate-400">Returns / Debit Notes</p>
              <p className="text-xl font-semibold font-mono tabular-nums mt-1">
                {formatINR(historySummary.totalReturned)}
              </p>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-2.5">
            <div className="relative flex-1">
              <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={historySearch}
                onChange={(e) => setHistorySearch(e.target.value)}
                placeholder="Search by ref, supplier bill #, or supplier name..."
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 pl-9 pr-3 py-2 text-sm"
              />
            </div>
            <select
              value={historyStatus}
              onChange={(e) => setHistoryStatus(e.target.value as 'all' | 'finalized' | 'draft')}
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm"
            >
              <option value="all">All statuses</option>
              <option value="finalized">Finalized</option>
              <option value="draft">Draft</option>
            </select>
            <select
              value={historyPayment}
              onChange={(e) =>
                setHistoryPayment(e.target.value as 'all' | 'paid' | 'partial' | 'unpaid')
              }
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm"
            >
              <option value="all">All payments</option>
              <option value="paid">Paid</option>
              <option value="partial">Partial</option>
              <option value="unpaid">Unpaid</option>
            </select>
            <button
              type="button"
              onClick={handleExportPurchasesCsv}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              Export CSV
            </button>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2.5 px-3">Ref / Bill No.</th>
                    <th className="py-2.5 px-3">Date</th>
                    <th className="py-2.5 px-3">Supplier</th>
                    <th className="py-2.5 px-3">Shop</th>
                    <th className="py-2.5 px-3 text-right">Total</th>
                    <th className="py-2.5 px-3 text-right">Balance Due</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {scopedPurchases.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-10 text-center text-sm text-slate-400">
                        No purchase bills match the current filters.
                      </td>
                    </tr>
                  ) : (
                    scopedPurchases.map((p) => (
                      <tr key={p.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="py-2.5 px-3">
                          <p className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                            {p.purchaseRef}
                          </p>
                          <p className="font-mono text-[11px] text-slate-500">
                            Bill: {p.supplierInvoiceNumber || '—'} · {p.mode === 'gst' ? 'GST' : 'Non-GST'}
                          </p>
                        </td>
                        <td className="py-2.5 px-3 tabular-nums whitespace-nowrap">
                          {formatDate(p.purchaseDate)}
                        </td>
                        <td className="py-2.5 px-3 font-medium text-slate-900 dark:text-slate-100">
                          {p.supplierName}
                        </td>
                        <td className="py-2.5 px-3 text-slate-500">{p.shopName}</td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums font-medium">
                          {formatINR(p.totals.grandTotal)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold">
                          {formatINR(p.balanceDue)}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <span
                            className={`font-medium ${
                              p.status === 'draft'
                                ? 'text-slate-500'
                                : p.paymentStatus === 'paid'
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : p.paymentStatus === 'partial'
                                ? 'text-amber-700 dark:text-amber-400'
                                : 'text-red-700 dark:text-red-400'
                            }`}
                          >
                            {p.status === 'draft' ? 'Draft' : PAYMENT_STATUS_LABEL[p.paymentStatus]}
                          </span>
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="flex items-center justify-end gap-1">
                            <button
                              type="button"
                              onClick={() => setPreviewPurchase(p)}
                              title="View / Print voucher"
                              className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 cursor-pointer"
                            >
                              <Eye className="h-3.5 w-3.5" />
                            </button>
                            {p.status === 'draft' ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => loadDraftIntoForm(p)}
                                  className="rounded px-2 py-1 text-[11px] font-medium text-blue-700 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40 cursor-pointer"
                                >
                                  Edit
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setDeleteDraftTarget(p)}
                                  title="Delete draft"
                                  className="p-1.5 rounded hover:bg-red-50 dark:hover:bg-red-950/40 text-red-600 cursor-pointer"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </>
                            ) : (
                              <>
                                {p.balanceDue > 0.009 && (
                                  <button
                                    type="button"
                                    onClick={() => setPaymentTarget(p)}
                                    title="Record supplier payment"
                                    className="p-1.5 rounded hover:bg-emerald-50 dark:hover:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 cursor-pointer"
                                  >
                                    <Wallet className="h-3.5 w-3.5" />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => setReturnTarget(p)}
                                  title="Purchase return / debit note"
                                  className="p-1.5 rounded hover:bg-amber-50 dark:hover:bg-amber-950/40 text-amber-700 dark:text-amber-400 cursor-pointer"
                                >
                                  <RotateCcw className="h-3.5 w-3.5" />
                                </button>
                              </>
                            )}
                          </div>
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

      {/* PURCHASE RETURNS TAB */}
      {activeTab === 'returns' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Supplier debit notes issued against finalized purchase bills.
            </p>
            <button
              type="button"
              onClick={() => {
                exportToCsv(
                  `tradenova-purchase-returns-${new Date().toISOString().slice(0, 10)}.csv`,
                  ['Debit Note No', 'Date', 'Original Purchase Ref', 'Supplier', 'Items', 'Tax Reversed', 'Total Credit', 'Reason'],
                  purchaseReturns.map((r) => [
                    r.returnNumber,
                    r.returnDate,
                    r.originalPurchaseRef,
                    r.supplierName,
                    r.items.length,
                    r.totalTaxReversed,
                    r.totalCreditAmount,
                    r.reason,
                  ])
                );
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              Export CSV
            </button>
          </div>
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2.5 px-3">Debit Note</th>
                    <th className="py-2.5 px-3">Original Bill</th>
                    <th className="py-2.5 px-3">Date</th>
                    <th className="py-2.5 px-3">Supplier</th>
                    <th className="py-2.5 px-3 text-right">Tax Reversed</th>
                    <th className="py-2.5 px-3 text-right">Credit Value</th>
                    <th className="py-2.5 px-3">Reason</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {purchaseReturns.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-sm text-slate-400">
                        No purchase returns or debit notes have been issued yet.
                      </td>
                    </tr>
                  ) : (
                    purchaseReturns.map((r) => (
                      <tr key={r.id}>
                        <td className="py-2.5 px-3 font-mono font-semibold text-slate-900 dark:text-slate-100">
                          {r.returnNumber}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-slate-600 dark:text-slate-400">
                          {r.originalPurchaseRef}
                        </td>
                        <td className="py-2.5 px-3 tabular-nums whitespace-nowrap">{formatDate(r.returnDate)}</td>
                        <td className="py-2.5 px-3 font-medium">{r.supplierName}</td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          {formatINR(r.totalTaxReversed)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold">
                          {formatINR(r.totalCreditAmount)}
                        </td>
                        <td className="py-2.5 px-3 text-slate-500 max-w-xs truncate">{r.reason}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Modals */}
      <PurchasePreviewModal
        purchase={previewPurchase}
        businessProfile={businessProfile}
        returns={purchaseReturns}
        onClose={() => setPreviewPurchase(null)}
      />
      <PurchasePaymentModal
        purchase={paymentTarget}
        onClose={() => setPaymentTarget(null)}
        onSubmit={async (id, payment) => {
          await recordPurchasePayment(id, payment);
          showToast('Supplier payment recorded and posted to ledger.', 'success');
        }}
      />
      <PurchaseReturnModal
        purchase={returnTarget}
        existingReturns={purchaseReturns}
        stockBatches={stockBatches}
        onClose={() => setReturnTarget(null)}
        onSubmit={async (payload) => {
          const ret = await createPurchaseReturn(payload);
          showToast(`Debit note ${ret.returnNumber} issued and stock deducted.`, 'success');
        }}
      />
      <ConfirmDialog
        isOpen={Boolean(deleteDraftTarget)}
        title="Delete draft purchase?"
        message={`Delete draft "${deleteDraftTarget?.purchaseRef}"? No stock or supplier ledger entries have been posted yet.`}
        confirmLabel="Delete draft"
        onClose={() => setDeleteDraftTarget(null)}
        onConfirm={async () => {
          if (!deleteDraftTarget) return;
          try {
            await deleteDraftPurchase(deleteDraftTarget.id);
            showToast('Draft purchase deleted.', 'success');
          } catch (err) {
            showToast(getErrorMessage(err), 'error');
          } finally {
            setDeleteDraftTarget(null);
          }
        }}
      />
    </div>
  );
}
