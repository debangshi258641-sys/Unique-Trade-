import React, { useMemo, useState } from 'react';
import { Plus, Search, Pencil, Trash2, AlertCircle, Store, Check } from 'lucide-react';
import { useApp } from '@/src/contexts/AppContext';
import {
  INDIAN_STATES,
  formatDate,
  formatINR,
  formatNumber,
  getErrorMessage,
  isValidEmail,
  isValidGSTIN,
  isValidPhone,
} from '@/src/lib/format';
import type { Shop } from '@/src/types/erp';
import { Modal } from '@/src/components/ui/Modal';
import { ConfirmDialog } from '@/src/components/ui/ConfirmDialog';
import { useToast } from '@/src/components/ui/ToastProvider';

interface ShopFormState {
  name: string;
  code: string;
  managerName: string;
  phone: string;
  email: string;
  gstin: string;
  address: string;
  city: string;
  state: string;
  pincode: string;
  isPrimary: boolean;
  isActive: boolean;
  openingDate: string;
  notes: string;
}

const emptyShopForm = (defaultState: string, defaultGstin: string): ShopFormState => ({
  name: '',
  code: '',
  managerName: '',
  phone: '',
  email: '',
  gstin: defaultGstin,
  address: '',
  city: '',
  state: defaultState,
  pincode: '',
  isPrimary: false,
  isActive: true,
  openingDate: new Date().toISOString().slice(0, 10),
  notes: '',
});

export function ShopsView() {
  const {
    shops,
    products,
    businessProfile,
    createShop,
    updateShop,
    deleteShop,
    setActiveShopFilter,
    setActiveModule,
  } = useApp();
  const toast = useToast();

  const [searchQuery, setSearchQuery] = useState('');
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editing, setEditing] = useState<Shop | null>(null);
  const [form, setForm] = useState<ShopFormState>(() =>
    emptyShopForm(businessProfile?.state ?? 'Maharashtra', businessProfile?.gstin ?? '')
  );
  const [formError, setFormError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const [deleting, setDeleting] = useState<Shop | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const shopStatsMap = useMemo(() => {
    const map = new Map<string, { skuCount: number; units: number; costValue: number }>();
    for (const p of products) {
      const current = map.get(p.shopId) ?? { skuCount: 0, units: 0, costValue: 0 };
      current.skuCount += 1;
      current.units += p.stockQty;
      current.costValue += p.stockQty * p.purchasePrice;
      map.set(p.shopId, current);
    }
    return map;
  }, [products]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return shops;
    return shops.filter((s) =>
      `${s.name} ${s.code} ${s.managerName} ${s.city} ${s.state} ${s.phone}`.toLowerCase().includes(q)
    );
  }, [shops, searchQuery]);

  const openAdd = () => {
    setEditing(null);
    setForm(emptyShopForm(businessProfile?.state ?? 'Maharashtra', businessProfile?.gstin ?? ''));
    setFormError(null);
    setIsModalOpen(true);
  };

  const openEdit = (s: Shop) => {
    setEditing(s);
    setForm({
      name: s.name,
      code: s.code,
      managerName: s.managerName,
      phone: s.phone,
      email: s.email,
      gstin: s.gstin,
      address: s.address,
      city: s.city,
      state: s.state,
      pincode: s.pincode,
      isPrimary: s.isPrimary,
      isActive: s.isActive,
      openingDate: s.openingDate,
      notes: s.notes,
    });
    setFormError(null);
    setIsModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (form.name.trim().length < 2) {
      setFormError('Shop name is required.');
      return;
    }
    if (!form.code.trim()) {
      setFormError('Branch code is required (e.g. BR-02).');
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
      setFormError('GSTIN format is invalid.');
      return;
    }

    setIsSaving(true);
    try {
      const payload = {
        name: form.name.trim(),
        code: form.code.trim().toUpperCase(),
        managerName: form.managerName.trim(),
        phone: form.phone.trim(),
        email: form.email.trim(),
        gstin: form.gstin.trim().toUpperCase(),
        address: form.address.trim(),
        city: form.city.trim(),
        state: form.state,
        pincode: form.pincode.trim(),
        isPrimary: form.isPrimary,
        isActive: form.isActive,
        openingDate: form.openingDate || new Date().toISOString().slice(0, 10),
        notes: form.notes.trim(),
      };
      if (editing) {
        await updateShop(editing.id, payload);
        toast.success('Shop updated', `${payload.name} (${payload.code}) saved.`);
      } else {
        await createShop(payload);
        toast.success('Shop created', `${payload.name} (${payload.code}) added.`);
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
      await deleteShop(deleting.id);
      toast.success('Shop deleted', `${deleting.name} was removed.`);
      setDeleting(null);
    } catch (err) {
      toast.error('Cannot delete shop', getErrorMessage(err));
      setDeleting(null);
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-50">
            Multi-shop management
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {shops.length} branch{shops.length === 1 ? '' : 'es'} configured ·{' '}
            {shops.filter((s) => s.isActive).length} active
          </p>
        </div>

        <button
          type="button"
          onClick={openAdd}
          className="inline-flex items-center gap-2 rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 px-4 py-2 text-sm font-medium text-white cursor-pointer whitespace-nowrap"
        >
          <Plus className="h-4 w-4" />
          Add shop branch
        </button>
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search shops by name, branch code, manager, or city..."
            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pl-9 pr-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
          />
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-6 py-16 text-center">
          <Store className="h-8 w-8 text-slate-400 mb-3" />
          <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            No matching shops found
          </h3>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Create your first warehouse or branch location to organize inventory.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filtered.map((shop) => {
            const stats = shopStatsMap.get(shop.id) ?? { skuCount: 0, units: 0, costValue: 0 };
            return (
              <div
                key={shop.id}
                className="flex flex-col justify-between rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5"
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs font-mono text-slate-500 dark:text-slate-400">
                        {shop.code}
                        {shop.isPrimary ? ' · Primary branch' : ''}
                        {' · '}
                        <span
                          className={
                            shop.isActive
                              ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                              : 'text-slate-500 dark:text-slate-400'
                          }
                        >
                          {shop.isActive ? 'Active' : 'Inactive'}
                        </span>
                      </p>
                      <h3 className="mt-1 truncate text-base font-semibold text-slate-900 dark:text-slate-50">
                        {shop.name}
                      </h3>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => openEdit(shop)}
                        aria-label={`Edit ${shop.name}`}
                        className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-blue-700 dark:hover:text-blue-400 cursor-pointer"
                      >
                        <Pencil className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleting(shop)}
                        aria-label={`Delete ${shop.name}`}
                        className="rounded-lg p-1.5 text-slate-500 hover:bg-red-50 dark:hover:bg-red-950/50 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  <dl className="mt-4 space-y-1.5 text-xs text-slate-600 dark:text-slate-400">
                    <div className="flex justify-between gap-2">
                      <dt>Manager</dt>
                      <dd className="text-slate-900 dark:text-slate-200 font-medium truncate">
                        {shop.managerName || '—'}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt>Phone</dt>
                      <dd className="font-mono tabular-nums text-slate-900 dark:text-slate-200">
                        {shop.phone}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt>Location</dt>
                      <dd className="text-slate-900 dark:text-slate-200 truncate">
                        {[shop.city, shop.state].filter(Boolean).join(', ') || '—'}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt>Opened</dt>
                      <dd className="tabular-nums text-slate-900 dark:text-slate-200">
                        {formatDate(shop.openingDate)}
                      </dd>
                    </div>
                  </dl>
                </div>

                <div className="mt-5 border-t border-slate-100 dark:border-slate-800 pt-4">
                  <div className="flex items-baseline justify-between gap-2">
                    <div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">Inventory value</p>
                      <p className="font-mono text-base font-semibold tabular-nums text-slate-900 dark:text-slate-50">
                        {formatINR(stats.costValue, false)}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">Stock</p>
                      <p className="font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300">
                        {formatNumber(stats.skuCount)} SKUs · {formatNumber(stats.units)} units
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveShopFilter(shop.id);
                      setActiveModule('inventory');
                    }}
                    className="mt-3 w-full rounded-lg border border-slate-200 dark:border-slate-700 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                  >
                    Open shop inventory
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <Modal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        title={editing ? 'Edit shop branch' : 'Add shop branch'}
        description="Assign products, customers, and suppliers to individual wholesale counters or warehouses."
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
                Shop / branch name *
              </label>
              <input
                type="text"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="Andheri Depot"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                Branch code *
              </label>
              <input
                type="text"
                value={form.code}
                onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase().slice(0, 12) })}
                placeholder="BR-02"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono uppercase focus:border-blue-600 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                Manager name
              </label>
              <input
                type="text"
                value={form.managerName}
                onChange={(e) => setForm({ ...form, managerName: e.target.value })}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                Phone *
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
                Opening date
              </label>
              <input
                type="date"
                value={form.openingDate}
                onChange={(e) => setForm({ ...form, openingDate: e.target.value })}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm tabular-nums focus:border-blue-600 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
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
            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                Branch GSTIN (optional)
              </label>
              <input
                type="text"
                maxLength={15}
                value={form.gstin}
                onChange={(e) => setForm({ ...form, gstin: e.target.value.toUpperCase() })}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono uppercase focus:border-blue-600 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
              Address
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

          <div className="flex flex-wrap items-center gap-6 pt-1">
            <label className="inline-flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={form.isActive}
                onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
                className="h-4 w-4 rounded border-slate-300 text-blue-700 focus:ring-blue-600"
              />
              Branch is active
            </label>
            <label className="inline-flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={form.isPrimary}
                onChange={(e) => setForm({ ...form, isPrimary: e.target.checked })}
                className="h-4 w-4 rounded border-slate-300 text-blue-700 focus:ring-blue-600"
              />
              Set as primary branch
            </label>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
              Notes
            </label>
            <input
              type="text"
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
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
              className="inline-flex items-center gap-2 rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 px-5 py-2 text-sm font-medium text-white cursor-pointer disabled:opacity-60"
            >
              <Check className="h-4 w-4" />
              {isSaving ? 'Saving...' : editing ? 'Save changes' : 'Add shop'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        isOpen={Boolean(deleting)}
        onClose={() => setDeleting(null)}
        onConfirm={handleDelete}
        title="Delete shop branch?"
        message={
          deleting
            ? `Remove "${deleting.name}" (${deleting.code})? Shops with assigned products cannot be deleted until products are reassigned.`
            : ''
        }
        confirmLabel="Delete shop"
        isSubmitting={isDeleting}
      />
    </div>
  );
}
