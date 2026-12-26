import React, { useMemo, useState } from 'react';
import { Plus, Search, Pencil, Trash2, Download, AlertCircle, Users, BookOpen } from 'lucide-react';
import { useApp } from '@/src/contexts/AppContext';
import {
  CUSTOMER_TYPES,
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
import type { Customer, CustomerType } from '@/src/types/erp';
import { Modal } from '@/src/components/ui/Modal';
import { ConfirmDialog } from '@/src/components/ui/ConfirmDialog';
import { useToast } from '@/src/components/ui/ToastProvider';

interface CustomerFormState {
  name: string;
  contactPerson: string;
  phone: string;
  email: string;
  gstin: string;
  customerType: CustomerType;
  address: string;
  city: string;
  state: string;
  pincode: string;
  creditLimit: string;
  openingBalance: string;
  openingBalanceType: 'receivable' | 'advance';
  shopId: string;
  notes: string;
}

const emptyCustomerForm = (defaultShopId: string, defaultState: string): CustomerFormState => ({
  name: '',
  contactPerson: '',
  phone: '',
  email: '',
  gstin: '',
  customerType: 'Retailer',
  address: '',
  city: '',
  state: defaultState,
  pincode: '',
  creditLimit: '0',
  openingBalance: '0',
  openingBalanceType: 'receivable',
  shopId: defaultShopId,
  notes: '',
});

export function CustomersView() {
  const {
    customers,
    shops,
    customerLedger,
    businessProfile,
    activeShopFilter,
    createCustomer,
    updateCustomer,
    deleteCustomer,
  } = useApp();
  const toast = useToast();

  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | CustomerType>('all');

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editing, setEditing] = useState<Customer | null>(null);
  const [form, setForm] = useState<CustomerFormState>(() =>
    emptyCustomerForm(shops[0]?.id ?? '', businessProfile?.state ?? 'Maharashtra')
  );
  const [formError, setFormError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const [deleting, setDeleting] = useState<Customer | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const [ledgerCustomer, setLedgerCustomer] = useState<Customer | null>(null);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return customers.filter((c) => {
      if (activeShopFilter !== 'all' && c.shopId !== activeShopFilter) return false;
      if (typeFilter !== 'all' && c.customerType !== typeFilter) return false;
      if (q) {
        const hay = `${c.name} ${c.contactPerson} ${c.phone} ${c.email} ${c.gstin} ${c.city} ${c.state}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [customers, activeShopFilter, typeFilter, searchQuery]);

  const summary = useMemo(() => {
    return filtered.reduce(
      (acc, c) => {
        acc.totalCreditLimit += c.creditLimit;
        if (c.openingBalanceType === 'receivable') acc.receivable += c.openingBalance;
        else acc.advance += c.openingBalance;
        return acc;
      },
      { totalCreditLimit: 0, receivable: 0, advance: 0 }
    );
  }, [filtered]);

  const openAdd = () => {
    const defaultShop =
      activeShopFilter !== 'all' ? activeShopFilter : shops.find((s) => s.isPrimary)?.id ?? shops[0]?.id ?? '';
    setEditing(null);
    setForm(emptyCustomerForm(defaultShop, businessProfile?.state ?? 'Maharashtra'));
    setFormError(null);
    setIsModalOpen(true);
  };

  const openEdit = (c: Customer) => {
    setEditing(c);
    setForm({
      name: c.name,
      contactPerson: c.contactPerson,
      phone: c.phone,
      email: c.email,
      gstin: c.gstin,
      customerType: c.customerType,
      address: c.address,
      city: c.city,
      state: c.state,
      pincode: c.pincode,
      creditLimit: String(c.creditLimit),
      openingBalance: String(c.openingBalance),
      openingBalanceType: c.openingBalanceType,
      shopId: c.shopId,
      notes: c.notes,
    });
    setFormError(null);
    setIsModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!form.name.trim()) {
      setFormError('Customer or firm name is required.');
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

    const creditLimit = Number(form.creditLimit || 0);
    const openingBalance = Number(form.openingBalance || 0);
    if (!Number.isFinite(creditLimit) || creditLimit < 0) {
      setFormError('Credit limit must be 0 or greater.');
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
        customerType: form.customerType,
        address: form.address.trim(),
        city: form.city.trim(),
        state: form.state,
        pincode: form.pincode.trim(),
        creditLimit,
        openingBalance,
        openingBalanceType: form.openingBalanceType,
        shopId: form.shopId,
        notes: form.notes.trim(),
      };
      if (editing) {
        await updateCustomer(editing.id, payload);
        toast.success('Customer updated', `${payload.name} saved.`);
      } else {
        await createCustomer(payload);
        toast.success('Customer added', `${payload.name} added to your directory.`);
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
      await deleteCustomer(deleting.id);
      toast.success('Customer deleted', `${deleting.name} was removed.`);
      setDeleting(null);
    } catch (err) {
      toast.error('Delete failed', getErrorMessage(err));
    } finally {
      setIsDeleting(false);
    }
  };

  const handleExport = () => {
    exportToCsv(
      `tradenova-customers-${new Date().toISOString().slice(0, 10)}.csv`,
      ['Name', 'Contact Person', 'Phone', 'Email', 'Type', 'GSTIN', 'City', 'State', 'Credit Limit (INR)', 'Opening Balance (INR)', 'Balance Type'],
      filtered.map((c) => [
        c.name,
        c.contactPerson,
        c.phone,
        c.email,
        c.customerType,
        c.gstin,
        c.city,
        c.state,
        c.creditLimit.toFixed(2),
        c.openingBalance.toFixed(2),
        c.openingBalanceType,
      ])
    );
    toast.success('CSV exported', `Exported ${filtered.length} customer record(s).`);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-50">
            Customers
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {formatNumber(filtered.length)} parties · Opening receivable {formatINR(summary.receivable)} ·
            Credit limit {formatINR(summary.totalCreditLimit, false)}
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
            Add customer
          </button>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-col sm:flex-row gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by business name, contact person, phone, GSTIN, or city..."
            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pl-9 pr-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
          />
        </div>
        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value as 'all' | CustomerType)}
          className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-800 dark:text-slate-100 cursor-pointer"
        >
          <option value="all">All customer types</option>
          {CUSTOMER_TYPES.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
      </div>

      {/* Table */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        {filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 mb-4">
              <Users className="h-6 w-6" />
            </div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {customers.length === 0 ? 'No customers added yet' : 'No matching customers found'}
            </h3>
            <p className="mt-1.5 max-w-md text-sm text-slate-500 dark:text-slate-400">
              {customers.length === 0
                ? 'Store wholesale buyers, retailers, GSTIN details, credit limits, and opening Khata balances.'
                : 'Try adjusting your search term or filter.'}
            </p>
            {customers.length === 0 && (
              <button
                type="button"
                onClick={openAdd}
                className="mt-5 inline-flex items-center gap-2 rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 px-4 py-2 text-sm font-medium text-white cursor-pointer"
              >
                <Plus className="h-4 w-4" />
                Add first customer
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-4">Party / Business</th>
                  <th className="py-3 px-4">Contact</th>
                  <th className="py-3 px-4">Location &amp; GSTIN</th>
                  <th className="py-3 px-4 text-right">Credit Limit</th>
                  <th className="py-3 px-4 text-right">Opening Balance</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-sm">
                {filtered.map((c) => (
                  <tr
                    key={c.id}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <td className="py-3 px-4 min-w-[200px]">
                      <p className="font-medium text-slate-900 dark:text-slate-100">{c.name}</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {c.customerType}
                        {c.contactPerson ? ` · ${c.contactPerson}` : ''}
                      </p>
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <p className="font-mono text-xs tabular-nums text-slate-800 dark:text-slate-200">
                        {c.phone}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {c.email || '—'}
                      </p>
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <p className="text-xs text-slate-800 dark:text-slate-200">
                        {[c.city, c.state].filter(Boolean).join(', ') || '—'}
                      </p>
                      <p className="font-mono text-xs text-slate-500 dark:text-slate-400">
                        {c.gstin || 'Unregistered'}
                      </p>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {formatINR(c.creditLimit, false)}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <p
                        className={`font-mono tabular-nums font-medium ${
                          c.openingBalance === 0
                            ? 'text-slate-500 dark:text-slate-400'
                            : c.openingBalanceType === 'receivable'
                              ? 'text-amber-700 dark:text-amber-400'
                              : 'text-emerald-700 dark:text-emerald-400'
                        }`}
                      >
                        {formatINR(c.openingBalance)}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {c.openingBalance === 0
                          ? 'Settled'
                          : c.openingBalanceType === 'receivable'
                            ? 'To receive'
                            : 'Advance'}
                      </p>
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setLedgerCustomer(c)}
                          title={`View ledger for ${c.name}`}
                          aria-label={`View ledger for ${c.name}`}
                          className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-blue-700 dark:hover:text-blue-400 cursor-pointer"
                        >
                          <BookOpen className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openEdit(c)}
                          aria-label={`Edit ${c.name}`}
                          className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-blue-700 dark:hover:text-blue-400 cursor-pointer"
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleting(c)}
                          aria-label={`Delete ${c.name}`}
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
        title={editing ? 'Edit customer' : 'Add customer'}
        description="Customer records connect directly to Phase 2 wholesale billing and Customer Khata."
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
                Business / customer name *
              </label>
              <input
                type="text"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="Shree Ganesh Kirana Store"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                Customer type
              </label>
              <select
                value={form.customerType}
                onChange={(e) => setForm({ ...form, customerType: e.target.value as CustomerType })}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
              >
                {CUSTOMER_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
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
                placeholder="+91 98765 43210"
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
                placeholder="27ABCDE1234F1Z5"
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
                Credit limit (₹)
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={form.creditLimit}
                onChange={(e) => setForm({ ...form, creditLimit: e.target.value })}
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
                  setForm({ ...form, openingBalanceType: e.target.value as 'receivable' | 'advance' })
                }
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
              >
                <option value="receivable">To receive (Debit)</option>
                <option value="advance">Advance received (Credit)</option>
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
              placeholder="Delivery route, billing instructions, or references"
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
              {isSaving ? 'Saving...' : editing ? 'Save changes' : 'Add customer'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        isOpen={Boolean(deleting)}
        onClose={() => setDeleting(null)}
        onConfirm={handleDelete}
        title="Delete customer?"
        message={
          deleting
            ? `Remove "${deleting.name}" from your customer directory? This change will be persisted to IndexedDB.`
            : ''
        }
        confirmLabel="Delete customer"
        isSubmitting={isDeleting}
      />

      {/* Customer Ledger Modal (Live Phase 2 billing postings) */}
      <Modal
        isOpen={Boolean(ledgerCustomer)}
        onClose={() => setLedgerCustomer(null)}
        title={ledgerCustomer ? `Ledger — ${ledgerCustomer.name}` : 'Customer ledger'}
        description="Opening balance plus all transactional invoice, payment, return, and cancellation entries."
        size="xl"
      >
        {ledgerCustomer && (() => {
          const openingPaise =
            ledgerCustomer.openingBalanceType === 'receivable'
              ? toPaise(ledgerCustomer.openingBalance)
              : -toPaise(ledgerCustomer.openingBalance);
          const entries = customerLedger.filter((e) => e.customerId === ledgerCustomer.id);
          let runningPaise = openingPaise;
          const rows = entries.map((e) => {
            runningPaise += toPaise(e.debit) - toPaise(e.credit);
            return { ...e, balance: fromPaise(runningPaise) };
          });
          const closingBalance = fromPaise(runningPaise);

          return (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 px-4 py-3 text-xs">
                <div>
                  <span className="text-slate-500 dark:text-slate-400">Opening balance: </span>
                  <span className="font-mono font-semibold tabular-nums">
                    {formatINR(ledgerCustomer.openingBalance)}{' '}
                    ({ledgerCustomer.openingBalanceType === 'receivable' ? 'Dr' : 'Cr'})
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 dark:text-slate-400">Closing balance: </span>
                  <span
                    className={`font-mono text-sm font-semibold tabular-nums ${
                      closingBalance > 0
                        ? 'text-amber-700 dark:text-amber-400'
                        : closingBalance < 0
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : ''
                    }`}
                  >
                    {formatINR(Math.abs(closingBalance))}{' '}
                    {closingBalance > 0 ? 'Dr' : closingBalance < 0 ? 'Cr' : ''}
                  </span>
                </div>
              </div>

              {rows.length === 0 ? (
                <p className="py-8 text-center text-sm text-slate-500 dark:text-slate-400">
                  No finalized invoices or payment entries recorded for this customer yet.
                </p>
              ) : (
                <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                      <tr>
                        <th className="py-2.5 px-3">Date</th>
                        <th className="py-2.5 px-3">Reference</th>
                        <th className="py-2.5 px-3">Description</th>
                        <th className="py-2.5 px-3 text-right">Debit (₹)</th>
                        <th className="py-2.5 px-3 text-right">Credit (₹)</th>
                        <th className="py-2.5 px-3 text-right">Balance (₹)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {rows.map((r) => (
                        <tr key={r.id}>
                          <td className="py-2.5 px-3 tabular-nums whitespace-nowrap">
                            {formatDate(r.entryDate)}
                          </td>
                          <td className="py-2.5 px-3 font-mono whitespace-nowrap">
                            {r.referenceNumber}
                          </td>
                          <td className="py-2.5 px-3 text-slate-700 dark:text-slate-300">
                            {r.description}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                            {r.debit > 0 ? formatINR(r.debit) : '—'}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                            {r.credit > 0 ? formatINR(r.credit) : '—'}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums font-medium whitespace-nowrap">
                            {formatINR(Math.abs(r.balance))}{' '}
                            {r.balance > 0 ? 'Dr' : r.balance < 0 ? 'Cr' : ''}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          );
        })()}
      </Modal>
    </div>
  );
}
