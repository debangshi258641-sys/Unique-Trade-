import React, { useMemo, useState } from 'react';
import { Plus, Search, Pencil, Trash2, Download, AlertCircle, Truck, BookOpen } from 'lucide-react';
import { useApp } from '@/src/contexts/AppContext';
import {
  INDIAN_STATES,
  exportToCsv,
  formatDate,
  formatINR,
  formatNumber,
  getErrorMessage,
  isValidEmail,
  isValidGSTIN,
  isValidPhone,
} from '@/src/lib/format';
import { fromPaise, toPaise } from '@/src/lib/billingMath';
import type { Supplier } from '@/src/types/erp';
import { Modal } from '@/src/components/ui/Modal';
import { ConfirmDialog } from '@/src/components/ui/ConfirmDialog';
import { useToast } from '@/src/components/ui/ToastProvider';

interface SupplierFormState {
  name: string;
  contactPerson: string;
  phone: string;
  email: string;
  gstin: string;
  category: string;
  address: string;
  city: string;
  state: string;
  pincode: string;
  paymentTermsDays: string;
  openingBalance: string;
  openingBalanceType: 'payable' | 'advance';
  shopId: string;
  notes: string;
}

const emptySupplierForm = (
  defaultShopId: string,
  defaultState: string,
  defaultTerms: number
): SupplierFormState => ({
  name: '',
  contactPerson: '',
  phone: '',
  email: '',
  gstin: '',
  category: '',
  address: '',
  city: '',
  state: defaultState,
  pincode: '',
  paymentTermsDays: String(defaultTerms),
  openingBalance: '0',
  openingBalanceType: 'payable',
  shopId: defaultShopId,
  notes: '',
});

export function SuppliersView() {
  const {
    suppliers,
    shops,
    purchases,
    supplierLedger,
    businessProfile,
    activeShopFilter,
    createSupplier,
    updateSupplier,
    deleteSupplier,
  } = useApp();
  const toast = useToast();

  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editing, setEditing] = useState<Supplier | null>(null);
  const [form, setForm] = useState<SupplierFormState>(() =>
    emptySupplierForm(
      shops[0]?.id ?? '',
      businessProfile?.state ?? 'Maharashtra',
      businessProfile?.defaultPaymentTermsDays ?? 15
    )
  );
  const [formError, setFormError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const [deleting, setDeleting] = useState<Supplier | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [ledgerSupplier, setLedgerSupplier] = useState<Supplier | null>(null);

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const s of suppliers) {
      if (s.category.trim()) set.add(s.category.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [suppliers]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return suppliers.filter((s) => {
      if (activeShopFilter !== 'all' && s.shopId !== activeShopFilter) return false;
      if (categoryFilter !== 'all' && s.category.trim() !== categoryFilter) return false;
      if (q) {
        const hay = `${s.name} ${s.contactPerson} ${s.phone} ${s.email} ${s.gstin} ${s.category} ${s.city}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [suppliers, activeShopFilter, categoryFilter, searchQuery]);

  const supplierPayableMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const s of suppliers) {
      let balPaise = s.openingBalanceType === 'payable' ? toPaise(s.openingBalance) : -toPaise(s.openingBalance);
      for (const entry of supplierLedger) {
        if (entry.supplierId !== s.id) continue;
        balPaise += toPaise(entry.credit) - toPaise(entry.debit);
      }
      map.set(s.id, fromPaise(balPaise));
    }
    return map;
  }, [suppliers, supplierLedger]);

  const ledgerRows = useMemo(() => {
    if (!ledgerSupplier) return { opening: 0, entries: [] as (typeof supplierLedger[number] & { runningBalance: number })[], closing: 0, totalBills: 0, totalPaid: 0, totalReturns: 0 };
    const openingPaise =
      ledgerSupplier.openingBalanceType === 'payable'
        ? toPaise(ledgerSupplier.openingBalance)
        : -toPaise(ledgerSupplier.openingBalance);
    let runningPaise = openingPaise;
    let totalBillsPaise = 0;
    let totalPaidPaise = 0;
    let totalReturnsPaise = 0;

    const sorted = supplierLedger
      .filter((e) => e.supplierId === ledgerSupplier.id)
      .sort((a, b) => {
        const cmp = a.entryDate.localeCompare(b.entryDate);
        return cmp !== 0 ? cmp : a.createdAt.localeCompare(b.createdAt);
      });

    const entries = sorted.map((e) => {
      runningPaise += toPaise(e.credit) - toPaise(e.debit);
      if (e.entryType === 'purchase_bill') totalBillsPaise += toPaise(e.credit);
      if (e.entryType === 'payment_paid') totalPaidPaise += toPaise(e.debit);
      if (e.entryType === 'purchase_return') totalReturnsPaise += toPaise(e.debit);
      return { ...e, runningBalance: fromPaise(runningPaise) };
    });

    return {
      opening: fromPaise(openingPaise),
      entries,
      closing: fromPaise(runningPaise),
      totalBills: fromPaise(totalBillsPaise),
      totalPaid: fromPaise(totalPaidPaise),
      totalReturns: fromPaise(totalReturnsPaise),
    };
  }, [ledgerSupplier, supplierLedger]);

  const summary = useMemo(() => {
    return filtered.reduce(
      (acc, s) => {
        const bal = supplierPayableMap.get(s.id) ?? 0;
        if (bal >= 0) acc.payable += bal;
        else acc.advance += Math.abs(bal);
        return acc;
      },
      { payable: 0, advance: 0 }
    );
  }, [filtered, supplierPayableMap]);

  const openAdd = () => {
    const defaultShop =
      activeShopFilter !== 'all' ? activeShopFilter : shops.find((s) => s.isPrimary)?.id ?? shops[0]?.id ?? '';
    setEditing(null);
    setForm(
      emptySupplierForm(
        defaultShop,
        businessProfile?.state ?? 'Maharashtra',
        businessProfile?.defaultPaymentTermsDays ?? 15
      )
    );
    setFormError(null);
    setIsModalOpen(true);
  };

  const openEdit = (s: Supplier) => {
    setEditing(s);
    setForm({
      name: s.name,
      contactPerson: s.contactPerson,
      phone: s.phone,
      email: s.email,
      gstin: s.gstin,
      category: s.category,
      address: s.address,
      city: s.city,
      state: s.state,
      pincode: s.pincode,
      paymentTermsDays: String(s.paymentTermsDays),
      openingBalance: String(s.openingBalance),
      openingBalanceType: s.openingBalanceType,
      shopId: s.shopId,
      notes: s.notes,
    });
    setFormError(null);
    setIsModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!form.name.trim()) {
      setFormError('Supplier / company name is required.');
      return;
    }
    if (!isValidPhone(form.phone)) {
      setFormError('Please enter a valid 10-digit phone number.');
      return;
    }
    if (form.email.trim() && !isValidEmail(form.email)) {
      setFormError('Please enter a valid email address.');
      return;
    }
    if (!isValidGSTIN(form.gstin)) {
      setFormError('GSTIN format is invalid. Expected 15-character alphanumeric GSTIN.');
      return;
    }

    const paymentTermsDays = Number(form.paymentTermsDays || 0);
    const openingBalance = Number(form.openingBalance || 0);
    if (!Number.isFinite(paymentTermsDays) || paymentTermsDays < 0 || paymentTermsDays > 365) {
      setFormError('Payment terms must be between 0 and 365 days.');
      return;
    }
    if (!Number.isFinite(openingBalance) || openingBalance < 0) {
      setFormError('Opening balance must be 0 or greater.');
      return;
    }

    setIsSaving(true);
    try {
      const payload = {
        name: form.name.trim(),
        contactPerson: form.contactPerson.trim(),
        phone: form.phone.trim(),
        email: form.email.trim(),
        gstin: form.gstin.trim().toUpperCase(),
        category: form.category.trim() || 'General',
        address: form.address.trim(),
        city: form.city.trim(),
        state: form.state,
        pincode: form.pincode.trim(),
        paymentTermsDays,
        openingBalance,
        openingBalanceType: form.openingBalanceType,
        shopId: form.shopId,
        notes: form.notes.trim(),
      };
      if (editing) {
        await updateSupplier(editing.id, payload);
        toast.success('Supplier updated', `${payload.name} saved.`);
      } else {
        await createSupplier(payload);
        toast.success('Supplier added', `${payload.name} added to your vendor directory.`);
      }
      setIsModalOpen(false);
    } catch (err) {
      setFormError(getErrorMessage(err));
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleting) return;
    setIsDeleting(true);
    try {
      await deleteSupplier(deleting.id);
      toast.success('Supplier deleted', `${deleting.name} was removed.`);
      setDeleting(null);
    } catch (err) {
      toast.error('Delete failed', getErrorMessage(err));
    } finally {
      setIsDeleting(false);
    }
  };

  const handleExport = () => {
    exportToCsv(
      `tradenova-suppliers-${new Date().toISOString().slice(0, 10)}.csv`,
      ['Name', 'Contact Person', 'Phone', 'Email', 'Category', 'GSTIN', 'City', 'State', 'Payment Terms (Days)', 'Opening Balance (INR)', 'Balance Type'],
      filtered.map((s) => [
        s.name,
        s.contactPerson,
        s.phone,
        s.email,
        s.category,
        s.gstin,
        s.city,
        s.state,
        s.paymentTermsDays,
        s.openingBalance.toFixed(2),
        s.openingBalanceType,
      ])
    );
    toast.success('CSV exported', `Exported ${filtered.length} supplier record(s).`);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-50">
            Suppliers
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {formatNumber(filtered.length)} vendor{filtered.length === 1 ? '' : 's'} · Net payable{' '}
            {formatINR(summary.payable)} · Advance {formatINR(summary.advance, false)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {filtered.length > 0 && (
            <button
              type="button"
              onClick={handleExport}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
            >
              <Download className="h-4 w-4" />
              Export CSV
            </button>
          )}
          <button
            type="button"
            onClick={openAdd}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 px-4 py-2 text-sm font-medium text-white cursor-pointer whitespace-nowrap"
          >
            <Plus className="h-4 w-4" />
            Add supplier
          </button>
        </div>
      </div>

      <div className="flex flex-col sm:flex-row gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by supplier name, contact, phone, GSTIN, or category..."
            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pl-9 pr-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
          />
        </div>
        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-800 dark:text-slate-100 cursor-pointer"
        >
          <option value="all">All categories</option>
          {categories.map((cat) => (
            <option key={cat} value={cat}>
              {cat}
            </option>
          ))}
        </select>
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        {filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 mb-4">
              <Truck className="h-6 w-6" />
            </div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {suppliers.length === 0 ? 'No suppliers added yet' : 'No matching suppliers found'}
            </h3>
            <p className="mt-1.5 max-w-md text-sm text-slate-500 dark:text-slate-400">
              {suppliers.length === 0
                ? 'Maintain distributor and manufacturer details, GSTIN, credit periods, and opening payables.'
                : 'Try adjusting your search query or category filter.'}
            </p>
            {suppliers.length === 0 && (
              <button
                type="button"
                onClick={openAdd}
                className="mt-5 inline-flex items-center gap-2 rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 px-4 py-2 text-sm font-medium text-white cursor-pointer"
              >
                <Plus className="h-4 w-4" />
                Add first supplier
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-4">Supplier / Firm</th>
                  <th className="py-3 px-4">Contact</th>
                  <th className="py-3 px-4">Location &amp; GSTIN</th>
                  <th className="py-3 px-4 text-right">Payment Terms</th>
                  <th className="py-3 px-4 text-right">Live Payable</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-sm">
                {filtered.map((s) => (
                  <tr
                    key={s.id}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <td className="py-3 px-4 min-w-[200px]">
                      <p className="font-medium text-slate-900 dark:text-slate-100">{s.name}</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {s.category}
                        {s.contactPerson ? ` · ${s.contactPerson}` : ''}
                      </p>
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <p className="font-mono text-xs tabular-nums text-slate-800 dark:text-slate-200">
                        {s.phone}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {s.email || '—'}
                      </p>
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <p className="text-xs text-slate-800 dark:text-slate-200">
                        {[s.city, s.state].filter(Boolean).join(', ') || '—'}
                      </p>
                      <p className="font-mono text-xs text-slate-500 dark:text-slate-400">
                        {s.gstin || 'Unregistered'}
                      </p>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {s.paymentTermsDays === 0 ? 'Cash' : `${s.paymentTermsDays} days`}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      {(() => {
                        const bal = supplierPayableMap.get(s.id) ?? 0;
                        const purchaseCount = purchases.filter((p) => p.supplierId === s.id && p.status === 'finalized').length;
                        return (
                          <>
                            <p
                              className={`font-mono tabular-nums font-medium ${
                                Math.abs(bal) < 0.01
                                  ? 'text-slate-500 dark:text-slate-400'
                                  : bal > 0
                                    ? 'text-red-700 dark:text-red-400'
                                    : 'text-emerald-700 dark:text-emerald-400'
                              }`}
                            >
                              {formatINR(Math.abs(bal))}
                            </p>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400">
                              {Math.abs(bal) < 0.01 ? 'Settled' : bal > 0 ? 'To pay (Cr)' : 'Advance (Dr)'}
                              {purchaseCount > 0 ? ` · ${purchaseCount} bill${purchaseCount === 1 ? '' : 's'}` : ''}
                            </p>
                          </>
                        );
                      })()}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setLedgerSupplier(s)}
                          title="View supplier ledger statement"
                          aria-label={`View ledger for ${s.name}`}
                          className="rounded-lg p-1.5 text-slate-500 hover:bg-blue-50 dark:hover:bg-blue-950/50 hover:text-blue-700 dark:hover:text-blue-400 cursor-pointer"
                        >
                          <BookOpen className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openEdit(s)}
                          aria-label={`Edit ${s.name}`}
                          className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-blue-700 dark:hover:text-blue-400 cursor-pointer"
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleting(s)}
                          aria-label={`Delete ${s.name}`}
                          className="rounded-lg p-1.5 text-slate-500 hover:bg-red-50 dark:hover:bg-red-950/50 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <Modal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        title={editing ? 'Edit supplier' : 'Add supplier'}
        description="Supplier records connect directly to Phase 2 purchase entry and payables tracking."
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
                Supplier / company name *
              </label>
              <input
                type="text"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="Bharat Agro Mills Pvt. Ltd."
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                Category
              </label>
              <input
                type="text"
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value })}
                placeholder="Grains / FMCG"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                Contact person
              </label>
              <input
                type="text"
                value={form.contactPerson}
                onChange={(e) => setForm({ ...form, contactPerson: e.target.value })}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                Phone number *
              </label>
              <input
                type="tel"
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm tabular-nums focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                Email
              </label>
              <input
                type="email"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                GSTIN (optional)
              </label>
              <input
                type="text"
                maxLength={15}
                value={form.gstin}
                onChange={(e) => setForm({ ...form, gstin: e.target.value.toUpperCase() })}
                placeholder="24ABCDE1234F1Z5"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono uppercase focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                Assigned shop
              </label>
              <select
                value={form.shopId}
                onChange={(e) => setForm({ ...form, shopId: e.target.value })}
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

          <div>
            <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
              Street address
            </label>
            <input
              type="text"
              value={form.address}
              onChange={(e) => setForm({ ...form, address: e.target.value })}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                City
              </label>
              <input
                type="text"
                value={form.city}
                onChange={(e) => setForm({ ...form, city: e.target.value })}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                State
              </label>
              <select
                value={form.state}
                onChange={(e) => setForm({ ...form, state: e.target.value })}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
              >
                {INDIAN_STATES.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                PIN code
              </label>
              <input
                type="text"
                value={form.pincode}
                onChange={(e) => setForm({ ...form, pincode: e.target.value.replace(/\D/g, '').slice(0, 6) })}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono tabular-nums focus:border-blue-600 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                Payment terms (days)
              </label>
              <input
                type="number"
                min="0"
                max="365"
                value={form.paymentTermsDays}
                onChange={(e) => setForm({ ...form, paymentTermsDays: e.target.value })}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono tabular-nums focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                Opening balance (₹)
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={form.openingBalance}
                onChange={(e) => setForm({ ...form, openingBalance: e.target.value })}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono tabular-nums focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                Balance type
              </label>
              <select
                value={form.openingBalanceType}
                onChange={(e) =>
                  setForm({ ...form, openingBalanceType: e.target.value as 'payable' | 'advance' })
                }
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
              >
                <option value="payable">To pay (Credit)</option>
                <option value="advance">Advance paid (Debit)</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
              Notes
            </label>
            <input
              type="text"
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              placeholder="Transport agency, bank account reference, or supply schedule"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
            />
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
              {isSaving ? 'Saving...' : editing ? 'Save changes' : 'Add supplier'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Supplier Ledger Statement Modal */}
      <Modal
        isOpen={Boolean(ledgerSupplier)}
        onClose={() => setLedgerSupplier(null)}
        title={`Supplier Ledger · ${ledgerSupplier?.name ?? ''}`}
        description={`Opening balance, credit purchases, payments, and purchase return adjustments.`}
        size="xl"
      >
        {ledgerSupplier && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3">
                <p className="text-slate-500">Opening Balance</p>
                <p className="font-mono tabular-nums text-sm font-semibold mt-0.5">
                  {formatINR(Math.abs(ledgerRows.opening))}{' '}
                  <span className="text-[10px] font-normal text-slate-500">
                    {ledgerRows.opening >= 0 ? 'Cr' : 'Dr'}
                  </span>
                </p>
              </div>
              <div className="rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3">
                <p className="text-slate-500">Total Purchases</p>
                <p className="font-mono tabular-nums text-sm font-semibold mt-0.5">
                  {formatINR(ledgerRows.totalBills)}
                </p>
              </div>
              <div className="rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3">
                <p className="text-slate-500">Paid + Returns</p>
                <p className="font-mono tabular-nums text-sm font-semibold text-emerald-700 dark:text-emerald-400 mt-0.5">
                  {formatINR(ledgerRows.totalPaid + ledgerRows.totalReturns)}
                </p>
              </div>
              <div className="rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3">
                <p className="text-slate-500">Closing Payable</p>
                <p className="font-mono tabular-nums text-sm font-semibold mt-0.5">
                  {formatINR(Math.abs(ledgerRows.closing))}{' '}
                  <span className="text-[10px] font-normal text-slate-500">
                    {Math.abs(ledgerRows.closing) < 0.01 ? 'Settled' : ledgerRows.closing > 0 ? 'Cr' : 'Dr'}
                  </span>
                </p>
              </div>
            </div>

            <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
              <table className="w-full text-left border-collapse">
                <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2 px-3">Date</th>
                    <th className="py-2 px-3">Reference</th>
                    <th className="py-2 px-3">Particulars</th>
                    <th className="py-2 px-3 text-right">Debit (Paid/Ret)</th>
                    <th className="py-2 px-3 text-right">Credit (Bill)</th>
                    <th className="py-2 px-3 text-right">Balance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  <tr>
                    <td className="py-2 px-3 text-slate-500">—</td>
                    <td className="py-2 px-3 font-mono">OPENING</td>
                    <td className="py-2 px-3 text-slate-600 dark:text-slate-400">Opening balance brought forward</td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums">
                      {ledgerRows.opening < 0 ? formatINR(Math.abs(ledgerRows.opening)) : '—'}
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums">
                      {ledgerRows.opening > 0 ? formatINR(ledgerRows.opening) : '—'}
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums font-medium">
                      {formatINR(Math.abs(ledgerRows.opening))} {ledgerRows.opening >= 0 ? 'Cr' : 'Dr'}
                    </td>
                  </tr>
                  {ledgerRows.entries.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-slate-400">
                        No purchase bills, payments, or debit notes posted for this supplier yet.
                      </td>
                    </tr>
                  ) : (
                    ledgerRows.entries.map((entry) => (
                      <tr key={entry.id}>
                        <td className="py-2 px-3 tabular-nums whitespace-nowrap">{formatDate(entry.entryDate)}</td>
                        <td className="py-2 px-3 font-mono whitespace-nowrap">{entry.referenceNumber}</td>
                        <td className="py-2 px-3 text-slate-700 dark:text-slate-300">{entry.description}</td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                          {entry.debit > 0 ? formatINR(entry.debit) : '—'}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums text-red-700 dark:text-red-400">
                          {entry.credit > 0 ? formatINR(entry.credit) : '—'}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums font-medium whitespace-nowrap">
                          {formatINR(Math.abs(entry.runningBalance))}{' '}
                          <span className="text-[10px] text-slate-500">
                            {entry.runningBalance >= 0 ? 'Cr' : 'Dr'}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => {
                  exportToCsv(
                    `supplier-ledger-${ledgerSupplier.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.csv`,
                    ['Date', 'Reference', 'Type', 'Description', 'Debit (Paid/Return)', 'Credit (Purchase)', 'Running Balance'],
                    ledgerRows.entries.map((e) => [
                      e.entryDate,
                      e.referenceNumber,
                      e.entryType,
                      e.description,
                      e.debit.toFixed(2),
                      e.credit.toFixed(2),
                      `${Math.abs(e.runningBalance).toFixed(2)} ${e.runningBalance >= 0 ? 'Cr' : 'Dr'}`,
                    ])
                  );
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3.5 py-2 text-xs font-medium cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                Export statement CSV
              </button>
              <button
                type="button"
                onClick={() => setLedgerSupplier(null)}
                className="rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 px-4 py-2 text-xs font-medium text-white cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        )}
      </Modal>

      <ConfirmDialog
        isOpen={Boolean(deleting)}
        onClose={() => setDeleting(null)}
        onConfirm={handleDelete}
        title="Delete supplier?"
        message={
          deleting
            ? `Remove "${deleting.name}" from your supplier directory? This change will be persisted to IndexedDB.`
            : ''
        }
        confirmLabel="Delete supplier"
        isSubmitting={isDeleting}
      />
    </div>
  );
}
