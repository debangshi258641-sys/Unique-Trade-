import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Search,
  Trash2,
  Plus,
  Eye,
  Save,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  Barcode,
  CreditCard,
  RotateCcw,
  Ban,
  Download,
  FileEdit,
  Receipt,
} from 'lucide-react';
import { useApp } from '@/src/contexts/AppContext';
import {
  BILLING_UNITS,
  calculateInvoice,
  computeFinancialYear,
  resolveUnitConversionFactor,
} from '@/src/lib/billingMath';
import {
  GST_RATES,
  INDIAN_STATES,
  exportToCsv,
  formatDate,
  formatINR,
  formatNumber,
  getErrorMessage,
} from '@/src/lib/format';
import { generateId } from '@/src/lib/crypto';
import type {
  DiscountType,
  Invoice,
  InvoiceLineInput,
  InvoiceMode,
  InvoicePayment,
  InvoiceStatus,
  PaymentMethod,
  PaymentStatus,
  Product,
  ProductUnit,
  TaxPricingMode,
} from '@/src/types/erp';
import { useToast } from '@/src/components/ui/ToastProvider';
import { ConfirmDialog } from '@/src/components/ui/ConfirmDialog';
import { InvoicePreviewModal } from '@/src/components/billing/InvoicePreviewModal';
import { RecordPaymentModal } from '@/src/components/billing/RecordPaymentModal';
import { SalesReturnModal } from '@/src/components/billing/SalesReturnModal';
import { CancelInvoiceModal } from '@/src/components/billing/CancelInvoiceModal';

type BillingTab = 'pos' | 'history' | 'returns';

const todayStr = () => new Date().toISOString().slice(0, 10);

export function BillingView() {
  const {
    businessProfile,
    shops,
    products,
    customers,
    invoices,
    salesReturns,
    activeShopFilter,
    getNextInvoiceNumberPreview,
    saveDraftInvoice,
    finalizeInvoice,
    recordInvoicePayment,
    cancelInvoice,
    deleteDraftInvoice,
    createSalesReturn,
  } = useApp();
  const toast = useToast();

  const [activeTab, setActiveTab] = useState<BillingTab>('pos');

  // ---------- POS Form State ----------
  const defaultShopId =
    activeShopFilter !== 'all'
      ? activeShopFilter
      : shops.find((s) => s.isPrimary)?.id ?? shops[0]?.id ?? '';

  const [draftId, setDraftId] = useState<string | undefined>(undefined);
  const [idempotencyKey, setIdempotencyKey] = useState<string>(() => generateId('idem'));
  const [mode, setMode] = useState<InvoiceMode>('gst');
  const [taxPricingMode, setTaxPricingMode] = useState<TaxPricingMode>('exclusive');
  const [invoiceDate, setInvoiceDate] = useState<string>(todayStr());
  const [shopId, setShopId] = useState<string>(defaultShopId);
  const [nextNumberPreview, setNextNumberPreview] = useState<string>('—');

  const [customerId, setCustomerId] = useState<string>('');
  const [customerGstin, setCustomerGstin] = useState<string>('');
  const [billingAddress, setBillingAddress] = useState<string>('');
  const [shippingAddress, setShippingAddress] = useState<string>('');
  const [placeOfSupply, setPlaceOfSupply] = useState<string>(
    businessProfile?.state || shops[0]?.state || 'Maharashtra'
  );

  const [lines, setLines] = useState<InvoiceLineInput[]>([]);
  const [invoiceDiscountType, setInvoiceDiscountType] = useState<DiscountType>('fixed');
  const [invoiceDiscountValue, setInvoiceDiscountValue] = useState<string>('0');
  const [freightCharge, setFreightCharge] = useState<string>('0');
  const [packingCharge, setPackingCharge] = useState<string>('0');
  const [freightTaxRate, setFreightTaxRate] = useState<string>('0');
  const [applyRoundOff, setApplyRoundOff] = useState<boolean>(true);
  const [notes, setNotes] = useState<string>('');

  const [payments, setPayments] = useState<InvoicePayment[]>([]);
  const [payMethod, setPayMethod] = useState<PaymentMethod>('cash');
  const [payAmount, setPayAmount] = useState<string>('');
  const [payRef, setPayRef] = useState<string>('');

  const [posError, setPosError] = useState<string | null>(null);
  const [isSavingDraft, setIsSavingDraft] = useState(false);
  const [isFinalizing, setIsFinalizing] = useState(false);

  // Fast product/barcode search
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const [productQuery, setProductQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [highlightedIdx, setHighlightedIdx] = useState(0);

  // ---------- History Filters & Modals ----------
  const [historyQuery, setHistoryQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | InvoiceStatus>('all');
  const [modeFilter, setModeFilter] = useState<'all' | InvoiceMode>('all');
  const [paymentFilter, setPaymentFilter] = useState<'all' | PaymentStatus>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const [previewInvoice, setPreviewInvoice] = useState<Invoice | null>(null);
  const [paymentInvoice, setPaymentInvoice] = useState<Invoice | null>(null);
  const [returnInvoice, setReturnInvoice] = useState<Invoice | null>(null);
  const [cancelTarget, setCancelTarget] = useState<Invoice | null>(null);
  const [deleteDraftTarget, setDeleteDraftTarget] = useState<Invoice | null>(null);
  const [isDeletingDraft, setIsDeletingDraft] = useState(false);

  // Keep shop synced if none selected
  useEffect(() => {
    if (!shopId && shops.length > 0) {
      setShopId(shops.find((s) => s.isPrimary)?.id ?? shops[0].id);
    }
  }, [shopId, shops]);

  const selectedShop = useMemo(
    () => shops.find((s) => s.id === shopId) ?? null,
    [shops, shopId]
  );
  const selectedCustomer = useMemo(
    () => customers.find((c) => c.id === customerId) ?? null,
    [customers, customerId]
  );

  const businessState = businessProfile?.state || selectedShop?.state || 'Maharashtra';
  const financialYear = useMemo(
    () => computeFinancialYear(invoiceDate, businessProfile?.financialYearStartMonth ?? 4),
    [invoiceDate, businessProfile?.financialYearStartMonth]
  );

  // Load next invoice number preview
  useEffect(() => {
    let cancelled = false;
    void getNextInvoiceNumberPreview(
      businessProfile?.invoicePrefix || 'TN',
      financialYear,
      mode
    )
      .then((num) => {
        if (!cancelled) setNextNumberPreview(num);
      })
      .catch(() => {
        if (!cancelled) setNextNumberPreview('—');
      });
    return () => {
      cancelled = true;
    };
  }, [businessProfile?.invoicePrefix, financialYear, mode, invoices.length, getNextInvoiceNumberPreview]);

  // Product pool scoped to chosen shop (or fallback to all if shop has none)
  const shopProducts = useMemo(() => {
    return products.filter((p) => !shopId || p.shopId === shopId);
  }, [products, shopId]);

  const searchResults = useMemo(() => {
    const q = productQuery.trim().toLowerCase();
    const list = shopProducts.length > 0 ? shopProducts : products;
    if (!q) return list.slice(0, 8);
    return list
      .filter((p) =>
        `${p.name} ${p.sku} ${p.barcode} ${p.hsnCode} ${p.brand} ${p.category}`
          .toLowerCase()
          .includes(q)
      )
      .slice(0, 10);
  }, [productQuery, shopProducts, products]);

  const productStockMap = useMemo(() => {
    const map = new Map<string, Product>();
    for (const p of products) map.set(p.id, p);
    return map;
  }, [products]);

  // Live invoice calculation (decimal-safe paise engine)
  const calculation = useMemo(
    () =>
      calculateInvoice({
        lines,
        mode,
        taxPricingMode,
        businessState,
        placeOfSupply: placeOfSupply || businessState,
        invoiceDiscountType,
        invoiceDiscountValue: Number(invoiceDiscountValue || 0),
        freightCharge: Number(freightCharge || 0),
        packingCharge: Number(packingCharge || 0),
        freightTaxRate: mode === 'gst' ? Number(freightTaxRate || 0) : 0,
        applyRoundOff,
        payments,
      }),
    [
      lines,
      mode,
      taxPricingMode,
      businessState,
      placeOfSupply,
      invoiceDiscountType,
      invoiceDiscountValue,
      freightCharge,
      packingCharge,
      freightTaxRate,
      applyRoundOff,
      payments,
    ]
  );

  // Check stock warnings per product aggregated across lines
  const stockShortageMap = useMemo(() => {
    const required = new Map<string, number>();
    for (const cl of calculation.calculatedLines) {
      required.set(cl.productId, (required.get(cl.productId) ?? 0) + cl.baseQtyDeducted);
    }
    const shortages = new Map<string, { available: number; required: number; unit: ProductUnit }>();
    for (const [pid, reqQty] of required.entries()) {
      const prod = productStockMap.get(pid);
      if (prod && reqQty > prod.stockQty) {
        shortages.set(pid, { available: prod.stockQty, required: reqQty, unit: prod.unit });
      }
    }
    return shortages;
  }, [calculation.calculatedLines, productStockMap]);

  const handleSelectCustomer = (nextCustomerId: string) => {
    setCustomerId(nextCustomerId);
    setPosError(null);
    const cust = customers.find((c) => c.id === nextCustomerId);
    if (!cust) {
      setCustomerGstin('');
      setBillingAddress('');
      setShippingAddress('');
      return;
    }
    const fullAddr = [cust.address, cust.city, cust.state, cust.pincode].filter(Boolean).join(', ');
    setCustomerGstin(cust.gstin);
    setBillingAddress(fullAddr);
    setShippingAddress(fullAddr);
    if (cust.state) setPlaceOfSupply(cust.state);
  };

  const addProductLine = useCallback(
    (product: Product) => {
      setPosError(null);
      setLines((prev) => {
        const existingIdx = prev.findIndex(
          (l) => l.productId === product.id && l.selectedUnit === product.unit
        );
        if (existingIdx >= 0) {
          const next = [...prev];
          next[existingIdx] = {
            ...next[existingIdx],
            quantity: Math.round((next[existingIdx].quantity + 1 + Number.EPSILON) * 1000) / 1000,
          };
          return next;
        }
        return [
          ...prev,
          {
            lineId: generateId('ln'),
            productId: product.id,
            productName: product.name,
            sku: product.sku,
            hsnCode: product.hsnCode,
            baseUnit: product.unit,
            selectedUnit: product.unit,
            conversionFactor: 1,
            quantity: 1,
            unitPrice: product.sellingPrice,
            discountType: 'percent',
            discountValue: 0,
            gstRate: product.gstRate,
          },
        ];
      });
      setProductQuery('');
      setSearchOpen(false);
      setHighlightedIdx(0);
    },
    []
  );

  const updateLine = (lineId: string, patch: Partial<InvoiceLineInput>) => {
    setPosError(null);
    setLines((prev) => prev.map((l) => (l.lineId === lineId ? { ...l, ...patch } : l)));
  };

  const handleLineUnitChange = (line: InvoiceLineInput, nextUnit: ProductUnit) => {
    const product = productStockMap.get(line.productId);
    const nextFactor = resolveUnitConversionFactor(nextUnit, line.baseUnit);
    const baseRate = product?.sellingPrice ?? line.unitPrice / Math.max(line.conversionFactor, 0.0001);
    const nextPrice = Math.round(baseRate * nextFactor * 100) / 100;
    updateLine(line.lineId, {
      selectedUnit: nextUnit,
      conversionFactor: nextFactor,
      unitPrice: nextPrice,
    });
  };

  const removeLine = (lineId: string) => {
    setLines((prev) => prev.filter((l) => l.lineId !== lineId));
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSearchOpen(true);
      setHighlightedIdx((i) => Math.min(searchResults.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightedIdx((i) => Math.max(0, i - 1));
    } else if (e.key === 'Escape') {
      setSearchOpen(false);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const q = productQuery.trim().toLowerCase();
      if (!q) return;
      const pool = shopProducts.length > 0 ? shopProducts : products;
      const exactMatch = pool.find(
        (p) => (p.barcode && p.barcode.toLowerCase() === q) || p.sku.toLowerCase() === q
      );
      if (exactMatch) {
        addProductLine(exactMatch);
      } else if (searchResults[highlightedIdx]) {
        addProductLine(searchResults[highlightedIdx]);
      }
    }
  };

  const handleAddPayment = () => {
    setPosError(null);
    if (payMethod === 'credit') {
      setPayments([{ id: generateId('pay'), method: 'credit', amount: 0, reference: 'Credit Sale', paidAt: `${invoiceDate}T${new Date().toISOString().slice(11)}` }]);
      setPayAmount('');
      return;
    }
    const amt = Number(payAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      setPosError('Enter a payment amount greater than ₹0.00.');
      return;
    }
    setPayments((prev) => [
      ...prev.filter((p) => p.method !== 'credit'),
      {
        id: generateId('pay'),
        method: payMethod,
        amount: amt,
        reference: payRef.trim(),
        paidAt: `${invoiceDate}T${new Date().toISOString().slice(11)}`,
      },
    ]);
    setPayAmount('');
    setPayRef('');
  };

  const applyQuickPayment = (kind: 'full' | 'credit' | 'half') => {
    const gt = calculation.totals.grandTotal;
    const paidAt = `${invoiceDate}T${new Date().toISOString().slice(11)}`;
    if (kind === 'credit') {
      setPayments([{ id: generateId('pay'), method: 'credit', amount: 0, reference: 'Credit Terms', paidAt }]);
    } else if (kind === 'full') {
      setPayments([{ id: generateId('pay'), method: payMethod === 'credit' ? 'cash' : payMethod, amount: gt, reference: payRef.trim(), paidAt }]);
    } else {
      const half = Math.round((gt / 2) * 100) / 100;
      setPayments([{ id: generateId('pay'), method: payMethod === 'credit' ? 'cash' : payMethod, amount: half, reference: payRef.trim(), paidAt }]);
    }
  };

  const resetComposer = () => {
    setDraftId(undefined);
    setIdempotencyKey(generateId('idem'));
    setLines([]);
    setPayments([]);
    setPayAmount('');
    setPayRef('');
    setInvoiceDiscountValue('0');
    setFreightCharge('0');
    setPackingCharge('0');
    setFreightTaxRate('0');
    setNotes('');
    setPosError(null);
  };

  const buildSubmission = () => ({
    draftId,
    idempotencyKey,
    mode,
    taxPricingMode,
    invoiceDate,
    shopId,
    customerId,
    customerName: selectedCustomer?.name ?? '',
    customerPhone: selectedCustomer?.phone ?? '',
    customerGstin: customerGstin.trim(),
    billingAddress: billingAddress.trim(),
    shippingAddress: shippingAddress.trim(),
    placeOfSupply: placeOfSupply || businessState,
    lines,
    invoiceDiscountType,
    invoiceDiscountValue: Number(invoiceDiscountValue || 0),
    freightCharge: Number(freightCharge || 0),
    packingCharge: Number(packingCharge || 0),
    freightTaxRate: mode === 'gst' ? Number(freightTaxRate || 0) : 0,
    applyRoundOff,
    payments,
    notes: notes.trim(),
  });

  const handleSaveDraft = useCallback(async () => {
    if (isSavingDraft || isFinalizing) return;
    setPosError(null);
    setIsSavingDraft(true);
    try {
      const saved = await saveDraftInvoice(buildSubmission());
      setDraftId(saved.id);
      toast.success('Draft saved', `${saved.invoiceNumber} saved without deducting stock.`);
    } catch (err) {
      setPosError(getErrorMessage(err));
    } finally {
      setIsSavingDraft(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    isSavingDraft,
    isFinalizing,
    draftId,
    idempotencyKey,
    mode,
    taxPricingMode,
    invoiceDate,
    shopId,
    customerId,
    selectedCustomer,
    customerGstin,
    billingAddress,
    shippingAddress,
    placeOfSupply,
    businessState,
    lines,
    invoiceDiscountType,
    invoiceDiscountValue,
    freightCharge,
    packingCharge,
    freightTaxRate,
    applyRoundOff,
    payments,
    notes,
    saveDraftInvoice,
    toast,
  ]);

  const handleFinalize = useCallback(async () => {
    if (isFinalizing || isSavingDraft) return;
    setPosError(null);

    if (!customerId) {
      setPosError('Please select a customer before finalizing the invoice.');
      return;
    }
    if (!lines.length) {
      setPosError('Add at least one product line to finalize the invoice.');
      return;
    }
    if (stockShortageMap.size > 0) {
      const firstEntry = Array.from(stockShortageMap.entries())[0];
      const prod = productStockMap.get(firstEntry[0]);
      setPosError(
        `Insufficient stock for "${prod?.name ?? 'product'}". Available: ${firstEntry[1].available} ${firstEntry[1].unit}, required: ${firstEntry[1].required} ${firstEntry[1].unit}. Negative stock is blocked.`
      );
      return;
    }

    setIsFinalizing(true);
    try {
      const finalized = await finalizeInvoice(buildSubmission());
      toast.success(
        'Invoice finalized',
        `${finalized.invoiceNumber} saved for ${formatINR(finalized.totals.grandTotal)}. Stock & ledger updated.`
      );
      setPreviewInvoice(finalized);
      resetComposer();
    } catch (err) {
      setPosError(getErrorMessage(err));
    } finally {
      setIsFinalizing(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    isFinalizing,
    isSavingDraft,
    customerId,
    lines,
    stockShortageMap,
    productStockMap,
    finalizeInvoice,
    toast,
  ]);

  // Keyboard shortcuts for desktop POS speed
  useEffect(() => {
    if (activeTab !== 'pos') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F2') {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void handleSaveDraft();
      } else if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        void handleFinalize();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeTab, handleSaveDraft, handleFinalize]);

  const loadDraftIntoPos = (inv: Invoice) => {
    setDraftId(inv.id);
    setIdempotencyKey(inv.idempotencyKey || generateId('idem'));
    setMode(inv.mode);
    setTaxPricingMode(inv.taxPricingMode);
    setInvoiceDate(inv.invoiceDate);
    setShopId(inv.shopId);
    setCustomerId(inv.customerId);
    setCustomerGstin(inv.customerGstin);
    setBillingAddress(inv.billingAddress);
    setShippingAddress(inv.shippingAddress);
    setPlaceOfSupply(inv.placeOfSupply);
    setLines(
      inv.items.map((item) => ({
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
      }))
    );
    setInvoiceDiscountType(inv.invoiceDiscountType);
    setInvoiceDiscountValue(String(inv.invoiceDiscountValue));
    setFreightCharge(String(inv.freightCharge));
    setPackingCharge(String(inv.packingCharge));
    setFreightTaxRate(String(inv.freightTaxRate));
    setApplyRoundOff(inv.applyRoundOff);
    setPayments(inv.payments);
    setNotes(inv.notes);
    setPosError(null);
    setActiveTab('pos');
    toast.info('Draft loaded', `Editing ${inv.invoiceNumber}.`);
  };

  // ---------- Filtered History ----------
  const filteredInvoices = useMemo(() => {
    const q = historyQuery.trim().toLowerCase();
    return invoices.filter((inv) => {
      if (activeShopFilter !== 'all' && inv.shopId !== activeShopFilter) return false;
      if (statusFilter !== 'all' && inv.status !== statusFilter) return false;
      if (modeFilter !== 'all' && inv.mode !== modeFilter) return false;
      if (paymentFilter !== 'all' && inv.paymentStatus !== paymentFilter) return false;
      if (dateFrom && inv.invoiceDate < dateFrom) return false;
      if (dateTo && inv.invoiceDate > dateTo) return false;
      if (q) {
        const hay = `${inv.invoiceNumber} ${inv.customerName} ${inv.customerPhone} ${inv.customerGstin} ${inv.shopName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [invoices, activeShopFilter, statusFilter, modeFilter, paymentFilter, dateFrom, dateTo, historyQuery]);

  const historyTotals = useMemo(() => {
    return filteredInvoices.reduce(
      (acc, inv) => {
        if (inv.status === 'finalized') {
          acc.sales += inv.totals.grandTotal;
          acc.paid += inv.amountPaid;
          acc.due += inv.balanceDue;
        }
        return acc;
      },
      { sales: 0, paid: 0, due: 0 }
    );
  }, [filteredInvoices]);

  const handleExportHistoryCsv = () => {
    exportToCsv(
      `tradenova-invoices-${todayStr()}.csv`,
      ['Invoice No', 'Date', 'FY', 'Mode', 'Status', 'Customer', 'GSTIN', 'Shop', 'Taxable (INR)', 'Tax (INR)', 'Grand Total (INR)', 'Paid (INR)', 'Balance Due (INR)', 'Payment Status'],
      filteredInvoices.map((inv) => [
        inv.invoiceNumber,
        inv.invoiceDate,
        inv.financialYear,
        inv.mode.toUpperCase(),
        inv.status,
        inv.customerName,
        inv.customerGstin,
        inv.shopName,
        inv.totals.taxableSubtotal.toFixed(2),
        inv.totals.totalTax.toFixed(2),
        inv.totals.grandTotal.toFixed(2),
        inv.amountPaid.toFixed(2),
        inv.balanceDue.toFixed(2),
        inv.paymentStatus,
      ])
    );
    toast.success('CSV exported', `Exported ${filteredInvoices.length} invoice(s).`);
  };

  const handleDeleteDraftConfirm = async () => {
    if (!deleteDraftTarget) return;
    setIsDeletingDraft(true);
    try {
      await deleteDraftInvoice(deleteDraftTarget.id);
      if (draftId === deleteDraftTarget.id) resetComposer();
      toast.success('Draft deleted', `${deleteDraftTarget.invoiceNumber} removed.`);
      setDeleteDraftTarget(null);
    } catch (err) {
      toast.error('Delete failed', getErrorMessage(err));
    } finally {
      setIsDeletingDraft(false);
    }
  };

  const isInterState = calculation.totals.isInterState;
  const creditOverLimit =
    selectedCustomer &&
    selectedCustomer.creditLimit > 0 &&
    (selectedCustomer.openingBalanceType === 'receivable' ? selectedCustomer.openingBalance : 0) +
      calculation.totals.balanceDue >
      selectedCustomer.creditLimit;

  // Keep previewInvoice fresh if updated by payment / return / cancel
  const livePreviewInvoice = useMemo(() => {
    if (!previewInvoice) return null;
    return invoices.find((i) => i.id === previewInvoice.id) ?? previewInvoice;
  }, [previewInvoice, invoices]);

  return (
    <div className="space-y-5">
      {/* Header & Tabs */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-50">
            Wholesale billing
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {invoices.filter((i) => i.status === 'finalized').length} finalized ·{' '}
            {invoices.filter((i) => i.status === 'draft').length} draft ·{' '}
            {salesReturns.length} return{salesReturns.length === 1 ? '' : 's'}
            {' · '}
            Shortcuts: F2 Search · Ctrl+S Draft · Ctrl+Enter Finalize
          </p>
        </div>

        <div className="flex items-center gap-1 rounded-lg bg-slate-200/70 dark:bg-slate-800/80 p-1 w-fit">
          {(
            [
              { id: 'pos', label: 'New Invoice' },
              { id: 'history', label: `History (${invoices.length})` },
              { id: 'returns', label: `Returns (${salesReturns.length})` },
            ] as { id: BillingTab; label: string }[]
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                activeTab === t.id
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* ================== POS BILLING TAB ================== */}
      {activeTab === 'pos' && (
        <div className="space-y-4">
          {/* Controls bar */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-wrap items-end gap-4">
            <div>
              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                Invoice mode
              </label>
              <div className="flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-800 p-1">
                <button
                  type="button"
                  onClick={() => setMode('gst')}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium cursor-pointer transition-colors ${
                    mode === 'gst'
                      ? 'bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-400 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  GST Invoice
                </button>
                <button
                  type="button"
                  onClick={() => setMode('non_gst')}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium cursor-pointer transition-colors ${
                    mode === 'non_gst'
                      ? 'bg-white dark:bg-slate-900 text-amber-700 dark:text-amber-400 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Non-GST Bill
                </button>
              </div>
            </div>

            {mode === 'gst' && (
              <div>
                <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                  Tax pricing
                </label>
                <div className="flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-800 p-1">
                  <button
                    type="button"
                    onClick={() => setTaxPricingMode('exclusive')}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium cursor-pointer transition-colors ${
                      taxPricingMode === 'exclusive'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Exclusive
                  </button>
                  <button
                    type="button"
                    onClick={() => setTaxPricingMode('inclusive')}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium cursor-pointer transition-colors ${
                      taxPricingMode === 'inclusive'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Inclusive
                  </button>
                </div>
              </div>
            )}

            <div>
              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                Shop / branch
              </label>
              <select
                value={shopId}
                onChange={(e) => setShopId(e.target.value)}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs font-medium focus:border-blue-600 focus:outline-none"
              >
                {shops.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.code})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                Invoice date
              </label>
              <input
                type="date"
                value={invoiceDate}
                onChange={(e) => setInvoiceDate(e.target.value)}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs tabular-nums focus:border-blue-600 focus:outline-none"
              />
            </div>

            <div className="ml-auto text-right">
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                FY {financialYear} · {draftId ? 'Editing Draft' : 'Next Invoice No.'}
              </p>
              <p className="font-mono text-sm font-semibold text-blue-700 dark:text-blue-400">
                {draftId ? 'DRAFT (assigned on finalize)' : nextNumberPreview}
              </p>
            </div>
          </div>

          {mode === 'non_gst' && (
            <div className="flex items-start gap-2.5 rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 px-4 py-2.5 text-xs text-amber-800 dark:text-amber-300">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>
                Non-GST billing is intended strictly for exempt or eligible non-GST supplies. It
                must not be used to bypass applicable GST obligations.
              </span>
            </div>
          )}

          {posError && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-sm text-red-700 dark:text-red-300"
            >
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{posError}</span>
            </div>
          )}

          {/* Main 2-column POS Workspace */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
            {/* Left: Product Search + Item Table */}
            <div className="xl:col-span-8 space-y-4">
              {/* Product / Barcode Search */}
              <div className="relative rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5">
                <div className="relative flex items-center gap-2">
                  <div className="relative flex-1">
                    <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                    <input
                      ref={searchInputRef}
                      type="text"
                      value={productQuery}
                      onFocus={() => setSearchOpen(true)}
                      onBlur={() => window.setTimeout(() => setSearchOpen(false), 180)}
                      onChange={(e) => {
                        setProductQuery(e.target.value);
                        setSearchOpen(true);
                        setHighlightedIdx(0);
                      }}
                      onKeyDown={handleSearchKeyDown}
                      placeholder="Scan barcode or search product name, SKU, HSN code (F2)..."
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pl-9 pr-9 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                    />
                    <Barcode className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                  </div>
                </div>

                {searchOpen && (
                  <div className="absolute left-3.5 right-3.5 top-full mt-1 z-30 max-h-72 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl divide-y divide-slate-100 dark:divide-slate-800">
                    {searchResults.length === 0 ? (
                      <div className="px-4 py-4 text-xs text-slate-500 dark:text-slate-400 text-center">
                        {products.length === 0
                          ? 'No products saved yet. Add products in Inventory first.'
                          : 'No matching products found for that query or barcode.'}
                      </div>
                    ) : (
                      searchResults.map((p, idx) => (
                        <button
                          key={p.id}
                          type="button"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            addProductLine(p);
                          }}
                          className={`w-full flex items-center justify-between gap-3 px-4 py-2.5 text-left text-xs transition-colors cursor-pointer ${
                            idx === highlightedIdx
                              ? 'bg-blue-50 dark:bg-blue-950/60'
                              : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'
                          }`}
                        >
                          <div className="min-w-0">
                            <p className="font-medium text-slate-900 dark:text-slate-100 truncate">
                              {p.name}
                            </p>
                            <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                              {p.sku}
                              {p.barcode ? ` · ${p.barcode}` : ''}
                              {p.hsnCode ? ` · HSN ${p.hsnCode}` : ''}
                              {' · '}GST {p.gstRate}%
                            </p>
                          </div>
                          <div className="text-right shrink-0">
                            <p className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                              {formatINR(p.sellingPrice)}
                            </p>
                            <p
                              className={`font-mono text-[11px] tabular-nums ${
                                p.stockQty <= 0
                                  ? 'text-red-600 dark:text-red-400'
                                  : p.stockQty <= p.reorderLevel
                                    ? 'text-amber-600 dark:text-amber-400'
                                    : 'text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              Stock: {formatNumber(p.stockQty)} {p.unit}
                            </p>
                          </div>
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>

              {/* Editable Invoice Items Table */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
                {calculation.calculatedLines.length === 0 ? (
                  <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
                    <Receipt className="h-8 w-8 text-slate-300 dark:text-slate-700 mb-3" />
                    <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                      No line items added yet
                    </p>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 max-w-sm">
                      Search by product name, SKU, or scan a barcode above (press F2) to build this
                      wholesale invoice.
                    </p>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 font-medium text-slate-500 dark:text-slate-400">
                          <th className="py-2.5 px-3 min-w-[170px]">Product</th>
                          <th className="py-2.5 px-2 w-28">Unit</th>
                          <th className="py-2.5 px-2 w-20 text-right">Qty</th>
                          <th className="py-2.5 px-2 w-24 text-right">Rate (₹)</th>
                          <th className="py-2.5 px-2 w-28 text-right">Discount</th>
                          {mode === 'gst' && <th className="py-2.5 px-2 w-20 text-right">GST%</th>}
                          <th className="py-2.5 px-3 text-right">Total (₹)</th>
                          <th className="py-2.5 px-2 w-9"></th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                        {calculation.calculatedLines.map((cl) => {
                          const prod = productStockMap.get(cl.productId);
                          const shortage = stockShortageMap.get(cl.productId);
                          return (
                            <tr key={cl.lineId} className="align-top">
                              <td className="py-2.5 px-3">
                                <p className="font-medium text-slate-900 dark:text-slate-100">
                                  {cl.productName}
                                </p>
                                <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                  {cl.sku}
                                  {cl.hsnCode ? ` · HSN ${cl.hsnCode}` : ''}
                                </p>
                                <p
                                  className={`mt-0.5 text-[11px] font-mono tabular-nums ${
                                    shortage
                                      ? 'text-red-600 dark:text-red-400 font-medium'
                                      : 'text-slate-500 dark:text-slate-400'
                                  }`}
                                >
                                  Deducts {formatNumber(cl.baseQtyDeducted)} {cl.baseUnit} (Stock:{' '}
                                  {formatNumber(prod?.stockQty ?? 0)} {cl.baseUnit})
                                </p>
                              </td>
                              <td className="py-2.5 px-2">
                                <select
                                  value={cl.selectedUnit}
                                  onChange={(e) =>
                                    handleLineUnitChange(cl, e.target.value as ProductUnit)
                                  }
                                  className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-1.5 py-1 text-xs focus:border-blue-600 focus:outline-none"
                                >
                                  {BILLING_UNITS.map((u) => (
                                    <option key={u.unit} value={u.unit}>
                                      {u.unit}
                                    </option>
                                  ))}
                                </select>
                                {cl.selectedUnit !== cl.baseUnit && (
                                  <div className="mt-1 flex items-center gap-1 text-[10px] text-slate-500">
                                    <span>×</span>
                                    <input
                                      type="number"
                                      min="0.001"
                                      step="any"
                                      title={`Base ${cl.baseUnit} per 1 ${cl.selectedUnit}`}
                                      value={cl.conversionFactor}
                                      onChange={(e) =>
                                        updateLine(cl.lineId, {
                                          conversionFactor: Math.max(
                                            0.001,
                                            Number(e.target.value) || 1
                                          ),
                                        })
                                      }
                                      className="w-12 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-1 py-0.5 font-mono tabular-nums text-[10px]"
                                    />
                                    <span>{cl.baseUnit}</span>
                                  </div>
                                )}
                              </td>
                              <td className="py-2.5 px-2">
                                <input
                                  type="number"
                                  min="0.001"
                                  step="any"
                                  value={cl.quantity}
                                  onChange={(e) =>
                                    updateLine(cl.lineId, {
                                      quantity: Math.max(0, Number(e.target.value) || 0),
                                    })
                                  }
                                  className={`w-full rounded border px-1.5 py-1 text-right font-mono tabular-nums focus:border-blue-600 focus:outline-none ${
                                    shortage
                                      ? 'border-red-400 bg-red-50/60 dark:bg-red-950/30 text-red-700 dark:text-red-300'
                                      : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950'
                                  }`}
                                />
                              </td>
                              <td className="py-2.5 px-2">
                                <input
                                  type="number"
                                  min="0"
                                  step="0.01"
                                  value={cl.unitPrice}
                                  onChange={(e) =>
                                    updateLine(cl.lineId, {
                                      unitPrice: Math.max(0, Number(e.target.value) || 0),
                                    })
                                  }
                                  className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-1.5 py-1 text-right font-mono tabular-nums focus:border-blue-600 focus:outline-none"
                                />
                              </td>
                              <td className="py-2.5 px-2">
                                <div className="flex items-center gap-1">
                                  <input
                                    type="number"
                                    min="0"
                                    step="0.01"
                                    value={cl.discountValue}
                                    onChange={(e) =>
                                      updateLine(cl.lineId, {
                                        discountValue: Math.max(0, Number(e.target.value) || 0),
                                      })
                                    }
                                    className="w-14 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-1 py-1 text-right font-mono tabular-nums focus:border-blue-600 focus:outline-none"
                                  />
                                  <button
                                    type="button"
                                    onClick={() =>
                                      updateLine(cl.lineId, {
                                        discountType:
                                          cl.discountType === 'percent' ? 'fixed' : 'percent',
                                      })
                                    }
                                    title="Toggle % or fixed ₹ discount"
                                    className="rounded border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-1.5 py-1 font-mono text-[10px] font-medium cursor-pointer"
                                  >
                                    {cl.discountType === 'percent' ? '%' : '₹'}
                                  </button>
                                </div>
                              </td>
                              {mode === 'gst' && (
                                <td className="py-2.5 px-2">
                                  <select
                                    value={cl.gstRate}
                                    onChange={(e) =>
                                      updateLine(cl.lineId, { gstRate: Number(e.target.value) })
                                    }
                                    className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-1 py-1 text-right font-mono tabular-nums focus:border-blue-600 focus:outline-none"
                                  >
                                    {GST_RATES.map((r) => (
                                      <option key={r} value={r}>
                                        {r}%
                                      </option>
                                    ))}
                                  </select>
                                </td>
                              )}
                              <td className="py-2.5 px-3 text-right whitespace-nowrap">
                                <p className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                                  {formatINR(cl.lineTotal)}
                                </p>
                                {mode === 'gst' && (
                                  <p className="font-mono text-[10px] tabular-nums text-slate-500 dark:text-slate-400">
                                    Tax {formatINR(cl.totalTaxAmount)}
                                  </p>
                                )}
                              </td>
                              <td className="py-2.5 px-2 text-right">
                                <button
                                  type="button"
                                  onClick={() => removeLine(cl.lineId)}
                                  aria-label={`Remove ${cl.productName}`}
                                  className="rounded p-1 text-slate-400 hover:bg-red-50 dark:hover:bg-red-950/40 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Extra Charges & Notes */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                    Invoice discount
                  </label>
                  <div className="flex gap-1">
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={invoiceDiscountValue}
                      onChange={(e) => setInvoiceDiscountValue(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs font-mono tabular-nums focus:border-blue-600 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setInvoiceDiscountType((t) => (t === 'percent' ? 'fixed' : 'percent'))
                      }
                      className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-2.5 text-xs font-mono font-medium cursor-pointer"
                    >
                      {invoiceDiscountType === 'percent' ? '%' : '₹'}
                    </button>
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                    Freight charges (₹)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={freightCharge}
                    onChange={(e) => setFreightCharge(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs font-mono tabular-nums focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                    Packing charges (₹)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={packingCharge}
                    onChange={(e) => setPackingCharge(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs font-mono tabular-nums focus:border-blue-600 focus:outline-none"
                  />
                </div>
                {mode === 'gst' ? (
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                      Freight GST (%)
                    </label>
                    <select
                      value={freightTaxRate}
                      onChange={(e) => setFreightTaxRate(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs font-mono tabular-nums focus:border-blue-600 focus:outline-none"
                    >
                      {GST_RATES.map((r) => (
                        <option key={r} value={r}>
                          {r}%
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <div className="flex items-end pb-1.5 text-[11px] text-slate-400">
                    No tax applied in Non-GST mode
                  </div>
                )}
                <div className="sm:col-span-4">
                  <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                    Invoice remarks / transport notes
                  </label>
                  <input
                    type="text"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="LR number, vehicle details, or delivery terms..."
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs focus:border-blue-600 focus:outline-none"
                  />
                </div>
              </div>
            </div>

            {/* Right: Customer Panel, Live Tax Totals, Payment Summary */}
            <aside className="xl:col-span-4 space-y-4">
              {/* Customer Panel */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
                    Customer details
                  </h3>
                  {mode === 'gst' && (
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      {isInterState ? 'IGST' : 'CGST + SGST'}
                    </span>
                  )}
                </div>

                <select
                  value={customerId}
                  onChange={(e) => handleSelectCustomer(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                >
                  <option value="">Select customer...</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.phone})
                    </option>
                  ))}
                </select>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                      Place of supply
                    </label>
                    <select
                      value={placeOfSupply}
                      onChange={(e) => setPlaceOfSupply(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 text-xs focus:border-blue-600 focus:outline-none"
                    >
                      {INDIAN_STATES.map((st) => (
                        <option key={st} value={st}>
                          {st}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                      Customer GSTIN
                    </label>
                    <input
                      type="text"
                      maxLength={15}
                      value={customerGstin}
                      onChange={(e) => setCustomerGstin(e.target.value.toUpperCase())}
                      placeholder="Unregistered"
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 text-xs font-mono uppercase focus:border-blue-600 focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                    Billing address
                  </label>
                  <input
                    type="text"
                    value={billingAddress}
                    onChange={(e) => setBillingAddress(e.target.value)}
                    placeholder="Billing street, city, state"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs focus:border-blue-600 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                    Shipping address
                  </label>
                  <input
                    type="text"
                    value={shippingAddress}
                    onChange={(e) => setShippingAddress(e.target.value)}
                    placeholder="Same as billing address if blank"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs focus:border-blue-600 focus:outline-none"
                  />
                </div>

                {creditOverLimit && (
                  <p className="rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-300">
                    Credit alert: balance due exceeds customer limit ({formatINR(selectedCustomer.creditLimit, false)}).
                  </p>
                )}
              </div>

              {/* Tax & Totals Summary */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2.5 text-xs">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
                  Invoice summary
                </h3>

                <div className="flex justify-between">
                  <span className="text-slate-500 dark:text-slate-400">Gross subtotal</span>
                  <span className="font-mono tabular-nums">{formatINR(calculation.totals.grossSubtotal)}</span>
                </div>
                {calculation.totals.totalDiscount > 0 && (
                  <div className="flex justify-between text-emerald-700 dark:text-emerald-400">
                    <span>Total discount</span>
                    <span className="font-mono tabular-nums">-{formatINR(calculation.totals.totalDiscount)}</span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span className="text-slate-500 dark:text-slate-400">Taxable subtotal</span>
                  <span className="font-mono tabular-nums">{formatINR(calculation.totals.taxableSubtotal)}</span>
                </div>

                {mode === 'gst' && !isInterState && (
                  <>
                    <div className="flex justify-between">
                      <span className="text-slate-500 dark:text-slate-400">CGST</span>
                      <span className="font-mono tabular-nums">{formatINR(calculation.totals.cgstTotal)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500 dark:text-slate-400">SGST</span>
                      <span className="font-mono tabular-nums">{formatINR(calculation.totals.sgstTotal)}</span>
                    </div>
                  </>
                )}
                {mode === 'gst' && isInterState && (
                  <div className="flex justify-between">
                    <span className="text-slate-500 dark:text-slate-400">IGST</span>
                    <span className="font-mono tabular-nums">{formatINR(calculation.totals.igstTotal)}</span>
                  </div>
                )}
                {calculation.totals.freightCharge > 0 && (
                  <div className="flex justify-between">
                    <span className="text-slate-500 dark:text-slate-400">Freight</span>
                    <span className="font-mono tabular-nums">{formatINR(calculation.totals.freightCharge)}</span>
                  </div>
                )}
                {calculation.totals.packingCharge > 0 && (
                  <div className="flex justify-between">
                    <span className="text-slate-500 dark:text-slate-400">Packing</span>
                    <span className="font-mono tabular-nums">{formatINR(calculation.totals.packingCharge)}</span>
                  </div>
                )}

                <div className="flex items-center justify-between pt-0.5">
                  <label className="inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={applyRoundOff}
                      onChange={(e) => setApplyRoundOff(e.target.checked)}
                      className="rounded border-slate-300 text-blue-700"
                    />
                    Round-off
                  </label>
                  <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                    {calculation.totals.roundOff > 0 ? '+' : ''}
                    {formatINR(calculation.totals.roundOff)}
                  </span>
                </div>

                <div className="flex items-baseline justify-between border-t border-slate-200 dark:border-slate-800 pt-3">
                  <span className="text-sm font-semibold text-slate-900 dark:text-slate-50">
                    Grand Total
                  </span>
                  <span className="font-mono text-xl font-semibold tabular-nums text-slate-900 dark:text-white">
                    {formatINR(calculation.totals.grandTotal)}
                  </span>
                </div>
              </div>

              {/* Payment Summary */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3 text-xs">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
                    Payment
                  </h3>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => applyQuickPayment('full')}
                      className="rounded border border-slate-200 dark:border-slate-700 px-2 py-0.5 text-[11px] hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      Full
                    </button>
                    <button
                      type="button"
                      onClick={() => applyQuickPayment('half')}
                      className="rounded border border-slate-200 dark:border-slate-700 px-2 py-0.5 text-[11px] hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      50%
                    </button>
                    <button
                      type="button"
                      onClick={() => applyQuickPayment('credit')}
                      className="rounded border border-slate-200 dark:border-slate-700 px-2 py-0.5 text-[11px] hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      Credit
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-12 gap-1.5">
                  <select
                    value={payMethod}
                    onChange={(e) => setPayMethod(e.target.value as PaymentMethod)}
                    className="col-span-4 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 text-xs focus:border-blue-600 focus:outline-none"
                  >
                    <option value="cash">Cash</option>
                    <option value="upi">UPI</option>
                    <option value="bank_transfer">Bank</option>
                    <option value="credit">Credit</option>
                  </select>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    disabled={payMethod === 'credit'}
                    value={payAmount}
                    onChange={(e) => setPayAmount(e.target.value)}
                    placeholder="Amount ₹"
                    className="col-span-5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 text-xs font-mono tabular-nums disabled:opacity-40 focus:border-blue-600 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleAddPayment}
                    className="col-span-3 inline-flex items-center justify-center gap-1 rounded-lg bg-slate-900 dark:bg-slate-700 text-white py-1.5 font-medium hover:bg-slate-800 dark:hover:bg-slate-600 cursor-pointer"
                  >
                    <Plus className="h-3 w-3" />
                    Add
                  </button>
                </div>

                {payMethod !== 'credit' && (
                  <input
                    type="text"
                    value={payRef}
                    onChange={(e) => setPayRef(e.target.value)}
                    placeholder="UPI / bank reference (optional)"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 text-xs font-mono focus:border-blue-600 focus:outline-none"
                  />
                )}

                {payments.length > 0 && (
                  <ul className="space-y-1.5 border-t border-slate-100 dark:border-slate-800 pt-2">
                    {payments.map((p) => (
                      <li
                        key={p.id}
                        className="flex items-center justify-between gap-2 text-xs"
                      >
                        <span className="text-slate-600 dark:text-slate-300">
                          {p.method.replace('_', ' ').toUpperCase()}
                          {p.reference ? ` · ${p.reference}` : ''}
                        </span>
                        <span className="flex items-center gap-2 font-mono tabular-nums">
                          {p.method === 'credit' ? 'Credit Due' : formatINR(p.amount)}
                          <button
                            type="button"
                            onClick={() => setPayments((prev) => prev.filter((x) => x.id !== p.id))}
                            className="text-slate-400 hover:text-red-500 cursor-pointer"
                            aria-label="Remove payment"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </span>
                      </li>
                    ))}
                  </ul>
                )}

                <div className="border-t border-slate-200 dark:border-slate-800 pt-2.5 space-y-1">
                  <div className="flex justify-between text-emerald-700 dark:text-emerald-400 font-medium">
                    <span>Amount paid</span>
                    <span className="font-mono tabular-nums">{formatINR(calculation.totals.amountPaid)}</span>
                  </div>
                  <div className="flex justify-between font-semibold text-slate-900 dark:text-slate-50">
                    <span>Balance due</span>
                    <span className="font-mono tabular-nums">{formatINR(calculation.totals.balanceDue)}</span>
                  </div>
                </div>

                {/* Action buttons */}
                <div className="pt-2 space-y-2">
                  <button
                    type="button"
                    disabled={isFinalizing || isSavingDraft}
                    onClick={() => void handleFinalize()}
                    className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 py-2.5 text-sm font-medium text-white transition-colors cursor-pointer disabled:opacity-60"
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    {isFinalizing ? 'Finalizing...' : 'Finalize invoice'}
                  </button>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={isSavingDraft || isFinalizing}
                      onClick={() => void handleSaveDraft()}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer disabled:opacity-60"
                    >
                      <Save className="h-3.5 w-3.5" />
                      {isSavingDraft ? 'Saving...' : 'Save draft'}
                    </button>
                    <button
                      type="button"
                      onClick={resetComposer}
                      className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer"
                    >
                      Clear invoice
                    </button>
                  </div>
                </div>
              </div>
            </aside>
          </div>
        </div>
      )}

      {/* ================== INVOICE HISTORY TAB ================== */}
      {activeTab === 'history' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              Finalized total: <strong className="font-mono text-slate-900 dark:text-slate-100">{formatINR(historyTotals.sales)}</strong>
              {' · '}Paid: <strong className="font-mono text-emerald-700 dark:text-emerald-400">{formatINR(historyTotals.paid)}</strong>
              {' · '}Due: <strong className="font-mono text-amber-700 dark:text-amber-400">{formatINR(historyTotals.due)}</strong>
            </p>
            {filteredInvoices.length > 0 && (
              <button
                type="button"
                onClick={handleExportHistoryCsv}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                Export CSV
              </button>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 grid grid-cols-1 md:grid-cols-6 gap-2.5">
            <div className="relative md:col-span-2">
              <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
              <input
                type="text"
                value={historyQuery}
                onChange={(e) => setHistoryQuery(e.target.value)}
                placeholder="Search invoice #, customer, GSTIN..."
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pl-9 pr-3 py-2 text-xs focus:border-blue-600 focus:outline-none"
              />
            </div>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'all' | InvoiceStatus)}
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-2 text-xs"
            >
              <option value="all">All statuses</option>
              <option value="finalized">Finalized</option>
              <option value="draft">Draft</option>
              <option value="cancelled">Cancelled</option>
            </select>
            <select
              value={modeFilter}
              onChange={(e) => setModeFilter(e.target.value as 'all' | InvoiceMode)}
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-2 text-xs"
            >
              <option value="all">GST &amp; Non-GST</option>
              <option value="gst">GST only</option>
              <option value="non_gst">Non-GST only</option>
            </select>
            <select
              value={paymentFilter}
              onChange={(e) => setPaymentFilter(e.target.value as 'all' | PaymentStatus)}
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-2 text-xs"
            >
              <option value="all">All payments</option>
              <option value="paid">Paid</option>
              <option value="partial">Partial</option>
              <option value="unpaid">Unpaid</option>
            </select>
            <div className="flex gap-1.5">
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                title="From date"
                className="w-1/2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-1.5 py-2 text-[11px] tabular-nums"
              />
              <input
                type="date"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
                title="To date"
                className="w-1/2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-1.5 py-2 text-[11px] tabular-nums"
              />
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            {filteredInvoices.length === 0 ? (
              <div className="px-6 py-14 text-center">
                <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                  {invoices.length === 0 ? 'No invoices created yet' : 'No invoices match these filters'}
                </p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Finalize or save a draft invoice from the New Invoice tab.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 text-xs font-medium text-slate-500 dark:text-slate-400">
                      <th className="py-3 px-4">Invoice</th>
                      <th className="py-3 px-4">Customer</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4 text-right">Total</th>
                      <th className="py-3 px-4 text-right">Paid</th>
                      <th className="py-3 px-4 text-right">Balance</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                    {filteredInvoices.map((inv) => (
                      <tr
                        key={inv.id}
                        className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        <td className="py-3 px-4 whitespace-nowrap">
                          <p className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                            {inv.invoiceNumber}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                            {formatDate(inv.invoiceDate)} · {inv.mode === 'gst' ? 'GST' : 'Non-GST'} · FY {inv.financialYear}
                          </p>
                        </td>
                        <td className="py-3 px-4 min-w-[160px]">
                          <p className="font-medium text-slate-900 dark:text-slate-100">
                            {inv.customerName}
                          </p>
                          <p className="text-xs text-slate-500 dark:text-slate-400">
                            {inv.shopName}
                            {inv.customerGstin ? ` · ${inv.customerGstin}` : ''}
                          </p>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap text-xs">
                          <span
                            className={`font-medium ${
                              inv.status === 'cancelled'
                                ? 'text-red-700 dark:text-red-400'
                                : inv.status === 'draft'
                                  ? 'text-amber-700 dark:text-amber-400'
                                  : 'text-emerald-700 dark:text-emerald-400'
                            }`}
                          >
                            {inv.status.charAt(0).toUpperCase() + inv.status.slice(1)}
                          </span>
                          <span className="text-slate-400 mx-1">·</span>
                          <span className="text-slate-600 dark:text-slate-400 capitalize">
                            {inv.status === 'cancelled' ? 'Voided' : inv.paymentStatus}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-xs tabular-nums font-semibold whitespace-nowrap">
                          {formatINR(inv.totals.grandTotal)}
                          {(inv.returnedAmount ?? 0) > 0 && (
                            <p className="text-[10px] font-normal text-amber-700 dark:text-amber-400">
                              Ret. -{formatINR(inv.returnedAmount)}
                            </p>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-xs tabular-nums text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                          {formatINR(inv.amountPaid)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                          {formatINR(inv.balanceDue)}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => setPreviewInvoice(inv)}
                              title="Preview / Print / Audit"
                              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-blue-700 cursor-pointer"
                            >
                              <Eye className="h-4 w-4" />
                            </button>
                            {inv.status === 'draft' && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => loadDraftIntoPos(inv)}
                                  title="Edit draft"
                                  className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-blue-700 cursor-pointer"
                                >
                                  <FileEdit className="h-4 w-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setDeleteDraftTarget(inv)}
                                  title="Delete draft"
                                  className="rounded-lg p-1.5 text-slate-500 hover:bg-red-50 dark:hover:bg-red-950/40 hover:text-red-600 cursor-pointer"
                                >
                                  <Trash2 className="h-4 w-4" />
                                </button>
                              </>
                            )}
                            {inv.status === 'finalized' && inv.balanceDue > 0 && (
                              <button
                                type="button"
                                onClick={() => setPaymentInvoice(inv)}
                                title="Record payment"
                                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-emerald-700 cursor-pointer"
                              >
                                <CreditCard className="h-4 w-4" />
                              </button>
                            )}
                            {inv.status === 'finalized' && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => setReturnInvoice(inv)}
                                  title="Create sales return"
                                  className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-amber-700 cursor-pointer"
                                >
                                  <RotateCcw className="h-4 w-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setCancelTarget(inv)}
                                  title="Cancel invoice"
                                  className="rounded-lg p-1.5 text-slate-500 hover:bg-red-50 dark:hover:bg-red-950/40 hover:text-red-600 cursor-pointer"
                                >
                                  <Ban className="h-4 w-4" />
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ================== SALES RETURNS TAB ================== */}
      {activeTab === 'returns' && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          {salesReturns.length === 0 ? (
            <div className="px-6 py-14 text-center">
              <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                No sales returns recorded
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Open any finalized invoice in History to issue a partial or full sales return.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 text-xs font-medium text-slate-500 dark:text-slate-400">
                    <th className="py-3 px-4">Credit Note #</th>
                    <th className="py-3 px-4">Original Invoice</th>
                    <th className="py-3 px-4">Customer</th>
                    <th className="py-3 px-4">Reason</th>
                    <th className="py-3 px-4 text-right">Tax Reversed</th>
                    <th className="py-3 px-4 text-right">Refund Value</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                  {salesReturns.map((ret) => (
                    <tr key={ret.id}>
                      <td className="py-3 px-4 font-mono font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                        {ret.returnNumber}
                        <p className="font-sans font-normal text-[11px] text-slate-500 tabular-nums">
                          {formatDate(ret.returnDate)}
                        </p>
                      </td>
                      <td className="py-3 px-4 font-mono text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        {ret.originalInvoiceNumber}
                      </td>
                      <td className="py-3 px-4 text-slate-900 dark:text-slate-100">
                        {ret.customerName}
                      </td>
                      <td className="py-3 px-4 text-slate-600 dark:text-slate-400">
                        {ret.reason}
                        <p className="text-[11px] text-slate-500">
                          {ret.items.length} line item(s) restocked
                        </p>
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {formatINR(ret.totalTaxReversed)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-amber-700 dark:text-amber-400">
                        {formatINR(ret.totalRefundAmount)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Modals */}
      <InvoicePreviewModal
        invoice={livePreviewInvoice}
        onClose={() => setPreviewInvoice(null)}
        onRecordPayment={(inv) => setPaymentInvoice(inv)}
        onCreateReturn={(inv) => setReturnInvoice(inv)}
        onCancel={(inv) => setCancelTarget(inv)}
      />

      <RecordPaymentModal
        invoice={paymentInvoice}
        onClose={() => setPaymentInvoice(null)}
        onSubmit={async (invId, payment) => {
          await recordInvoicePayment(invId, payment);
          toast.success('Payment recorded', `${formatINR(payment.amount)} applied to invoice.`);
        }}
      />

      <SalesReturnModal
        invoice={returnInvoice}
        existingReturns={salesReturns}
        onClose={() => setReturnInvoice(null)}
        onSubmit={async (payload) => {
          const ret = await createSalesReturn(payload);
          toast.success(
            'Sales return processed',
            `${ret.returnNumber} created for ${formatINR(ret.totalRefundAmount)}. Stock & ledger updated.`
          );
        }}
      />

      <CancelInvoiceModal
        invoice={cancelTarget}
        onClose={() => setCancelTarget(null)}
        onConfirm={async (invId, reason) => {
          const cancelled = await cancelInvoice(invId, reason);
          toast.info(
            'Invoice cancelled',
            `${cancelled.invoiceNumber} marked cancelled. Stock restored & ledger reversed.`
          );
        }}
      />

      <ConfirmDialog
        isOpen={Boolean(deleteDraftTarget)}
        onClose={() => setDeleteDraftTarget(null)}
        onConfirm={handleDeleteDraftConfirm}
        title="Delete draft invoice?"
        message={
          deleteDraftTarget
            ? `Permanently remove draft "${deleteDraftTarget.invoiceNumber}"? Finalized invoices are not affected.`
            : ''
        }
        confirmLabel="Delete draft"
        isSubmitting={isDeletingDraft}
      />
    </div>
  );
}
