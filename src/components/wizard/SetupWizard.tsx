import React, { useState } from 'react';
import { ArrowLeft, ArrowRight, Check, AlertCircle, Building2, ReceiptText, Store, X } from 'lucide-react';
import { useApp } from '@/src/contexts/AppContext';
import {
  BUSINESS_TYPES,
  GST_RATES,
  INDIAN_STATES,
  MONTHS,
  getErrorMessage,
  isValidEmail,
  isValidGSTIN,
  isValidPAN,
  isValidPhone,
} from '@/src/lib/format';
import type { BusinessType } from '@/src/types/erp';
import { useToast } from '@/src/components/ui/ToastProvider';

interface SetupWizardProps {
  isRelaunch?: boolean;
  onCancel?: () => void;
}

export function SetupWizard({ isRelaunch = false, onCancel }: SetupWizardProps) {
  const { businessProfile, shops, currentUser, completeBusinessSetup } = useApp();
  const toast = useToast();

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  // Step 1: Business Identity
  const [legalName, setLegalName] = useState(businessProfile?.legalName ?? '');
  const [tradeName, setTradeName] = useState(businessProfile?.tradeName ?? '');
  const [businessType, setBusinessType] = useState<BusinessType>(
    businessProfile?.businessType ?? 'Wholesale Distributor'
  );
  const [gstin, setGstin] = useState(businessProfile?.gstin ?? '');
  const [pan, setPan] = useState(businessProfile?.pan ?? '');
  const [email, setEmail] = useState(businessProfile?.email ?? currentUser?.email ?? '');
  const [phone, setPhone] = useState(businessProfile?.phone ?? currentUser?.phone ?? '');
  const [address, setAddress] = useState(businessProfile?.address ?? '');
  const [city, setCity] = useState(businessProfile?.city ?? '');
  const [state, setState] = useState(businessProfile?.state ?? 'Maharashtra');
  const [pincode, setPincode] = useState(businessProfile?.pincode ?? '');

  // Step 2: Financial & Tax Settings
  const [financialYearStartMonth, setFinancialYearStartMonth] = useState<number>(
    businessProfile?.financialYearStartMonth ?? 4
  );
  const [defaultGstRate, setDefaultGstRate] = useState<number>(businessProfile?.defaultGstRate ?? 18);
  const [invoicePrefix, setInvoicePrefix] = useState(businessProfile?.invoicePrefix ?? 'TN');
  const [defaultPaymentTermsDays, setDefaultPaymentTermsDays] = useState<number>(
    businessProfile?.defaultPaymentTermsDays ?? 15
  );

  // Step 3: Primary Shop
  const hasExistingShops = shops.length > 0;
  const [shopName, setShopName] = useState(shops[0]?.name ?? 'Main Wholesale Branch');
  const [shopCode, setShopCode] = useState(shops[0]?.code ?? 'HO-01');
  const [shopManager, setShopManager] = useState(shops[0]?.managerName ?? currentUser?.fullName ?? '');
  const [shopPhone, setShopPhone] = useState(shops[0]?.phone ?? currentUser?.phone ?? '');
  const [shopCity, setShopCity] = useState(shops[0]?.city ?? '');
  const [shopState, setShopState] = useState(shops[0]?.state ?? 'Maharashtra');
  const [shopAddress, setShopAddress] = useState(shops[0]?.address ?? '');
  const [shopPincode, setShopPincode] = useState(shops[0]?.pincode ?? '');

  const validateStep1 = (): string | null => {
    if (legalName.trim().length < 2) return 'Please enter your legal business name.';
    if (!isValidPhone(phone)) return 'Please enter a valid business mobile/phone number.';
    if (email.trim() && !isValidEmail(email)) return 'Please enter a valid business email address.';
    if (!isValidGSTIN(gstin)) return 'GSTIN format is invalid. Expected 15-character alphanumeric GSTIN.';
    if (!isValidPAN(pan)) return 'PAN format is invalid. Expected format like ABCDE1234F.';
    if (!city.trim()) return 'Please enter your business city.';
    return null;
  };

  const validateStep2 = (): string | null => {
    if (!invoicePrefix.trim()) return 'Please provide an invoice prefix (e.g. TN or INV).';
    if (defaultPaymentTermsDays < 0 || defaultPaymentTermsDays > 365) {
      return 'Payment terms must be between 0 and 365 days.';
    }
    return null;
  };

  const validateStep3 = (): string | null => {
    if (hasExistingShops) return null;
    if (shopName.trim().length < 2) return 'Please enter a name for your primary shop.';
    if (!shopCode.trim()) return 'Please enter a short branch code (e.g. HO-01).';
    if (!isValidPhone(shopPhone)) return 'Please enter a valid contact phone number for the shop.';
    if (!(shopCity.trim() || city.trim())) return 'Please enter the shop city.';
    return null;
  };

  const handleNext = () => {
    setErrorMessage(null);
    if (step === 1) {
      const err = validateStep1();
      if (err) {
        setErrorMessage(err);
        return;
      }
      if (!shopCity && city) setShopCity(city);
      if (!shopAddress && address) setShopAddress(address);
      if (!shopPincode && pincode) setShopPincode(pincode);
      setShopState(state);
      setStep(2);
    } else if (step === 2) {
      const err = validateStep2();
      if (err) {
        setErrorMessage(err);
        return;
      }
      setStep(3);
    }
  };

  const handleFinish = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    const err = validateStep3();
    if (err) {
      setErrorMessage(err);
      return;
    }

    setIsSaving(true);
    try {
      await completeBusinessSetup(
        {
          legalName: legalName.trim(),
          tradeName: tradeName.trim() || legalName.trim(),
          businessType,
          gstin: gstin.trim().toUpperCase(),
          pan: pan.trim().toUpperCase(),
          email: email.trim(),
          phone: phone.trim(),
          address: address.trim(),
          city: city.trim(),
          state,
          pincode: pincode.trim(),
          currency: 'INR',
          financialYearStartMonth,
          defaultGstRate,
          invoicePrefix: invoicePrefix.trim().toUpperCase(),
          defaultPaymentTermsDays: Number(defaultPaymentTermsDays) || 0,
          setupCompleted: true,
        },
        hasExistingShops
          ? undefined
          : {
              name: shopName.trim(),
              code: shopCode.trim().toUpperCase(),
              managerName: shopManager.trim() || currentUser?.fullName || 'Owner',
              phone: shopPhone.trim(),
              email: email.trim(),
              gstin: gstin.trim().toUpperCase(),
              address: shopAddress.trim() || address.trim(),
              city: shopCity.trim() || city.trim(),
              state: shopState || state,
              pincode: shopPincode.trim() || pincode.trim(),
              isPrimary: true,
              isActive: true,
              openingDate: new Date().toISOString().slice(0, 10),
              notes: 'Primary branch created during initial setup.',
            }
      );
      toast.success('Business setup saved', `${tradeName.trim() || legalName.trim()} is ready to use.`);
    } catch (saveErr) {
      setErrorMessage(getErrorMessage(saveErr));
    } finally {
      setIsSaving(false);
    }
  };

  const steps = [
    { num: 1 as const, label: 'Business Identity', icon: Building2 },
    { num: 2 as const, label: 'INR & Tax Defaults', icon: ReceiptText },
    { num: 3 as const, label: 'Primary Shop', icon: Store },
  ];

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 px-4 py-8 sm:px-6 lg:py-12">
      <div className="mx-auto max-w-3xl">
        <div className="mb-8 flex items-start justify-between gap-4">
          <div>
            <p className="text-xs font-medium text-blue-700 dark:text-blue-400">
              TradeNova ERP · Setup Wizard
            </p>
            <h1 className="mt-1 text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 dark:text-slate-50">
              {isRelaunch ? 'Update business configuration' : 'Configure your wholesale business'}
            </h1>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
              Provide your business identity, tax preferences, and primary branch details. You can
              edit these anytime in Settings.
            </p>
          </div>
          {isRelaunch && onCancel && (
            <button
              type="button"
              onClick={onCancel}
              aria-label="Close setup wizard"
              className="rounded-lg p-2 text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
            >
              <X className="h-5 w-5" />
            </button>
          )}
        </div>

        {/* Step Indicator */}
        <ol className="mb-8 grid grid-cols-3 gap-3 border-b border-slate-200 dark:border-slate-800 pb-6">
          {steps.map(({ num, label, icon: Icon }) => {
            const active = step === num;
            const completed = step > num;
            return (
              <li key={num} className="flex items-center gap-3">
                <div
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border text-sm font-semibold tabular-nums transition-colors ${
                    completed
                      ? 'border-emerald-600 bg-emerald-600 text-white'
                      : active
                        ? 'border-blue-700 bg-blue-700 text-white dark:border-blue-500 dark:bg-blue-600'
                        : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {completed ? <Check className="h-4 w-4" /> : num}
                </div>
                <div className="min-w-0 hidden sm:block">
                  <p className="text-xs text-slate-500 dark:text-slate-400">Step {num} of 3</p>
                  <p
                    className={`truncate text-sm font-medium ${
                      active || completed
                        ? 'text-slate-900 dark:text-slate-100'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {label}
                  </p>
                </div>
                <Icon className="h-4 w-4 text-slate-400 sm:hidden" />
              </li>
            );
          })}
        </ol>

        <form
          onSubmit={handleFinish}
          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 sm:p-8"
        >
          {errorMessage && (
            <div
              role="alert"
              className="mb-6 flex items-start gap-2.5 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-sm text-red-700 dark:text-red-300"
            >
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{errorMessage}</span>
            </div>
          )}

          {step === 1 && (
            <div className="space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Legal business name *
                  </label>
                  <input
                    type="text"
                    value={legalName}
                    onChange={(e) => setLegalName(e.target.value)}
                    placeholder="Agarwal Trading Co. Pvt. Ltd."
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Trade / display name
                  </label>
                  <input
                    type="text"
                    value={tradeName}
                    onChange={(e) => setTradeName(e.target.value)}
                    placeholder="Agarwal Wholesale"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Business type
                  </label>
                  <select
                    value={businessType}
                    onChange={(e) => setBusinessType(e.target.value as BusinessType)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  >
                    {BUSINESS_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    GSTIN (optional)
                  </label>
                  <input
                    type="text"
                    value={gstin}
                    onChange={(e) => setGstin(e.target.value.toUpperCase())}
                    maxLength={15}
                    placeholder="27ABCDE1234F1Z5"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm font-mono text-slate-900 dark:text-slate-100 uppercase focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    PAN (optional)
                  </label>
                  <input
                    type="text"
                    value={pan}
                    onChange={(e) => setPan(e.target.value.toUpperCase())}
                    maxLength={10}
                    placeholder="ABCDE1234F"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm font-mono text-slate-900 dark:text-slate-100 uppercase focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Business phone *
                  </label>
                  <input
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+91 98765 43210"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm tabular-nums text-slate-900 dark:text-slate-100 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Business email
                  </label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="accounts@company.in"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  />
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Registered address
                </label>
                <input
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="Plot 14, Wholesale Market Road"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    City *
                  </label>
                  <input
                    type="text"
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    placeholder="Mumbai"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    State
                  </label>
                  <select
                    value={state}
                    onChange={(e) => setState(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  >
                    {INDIAN_STATES.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    PIN code
                  </label>
                  <input
                    type="text"
                    value={pincode}
                    onChange={(e) => setPincode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="400001"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  />
                </div>
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Base currency
                  </label>
                  <input
                    type="text"
                    value="INR — Indian Rupee (₹)"
                    disabled
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-800/60 px-3.5 py-2.5 text-sm text-slate-600 dark:text-slate-300 cursor-not-allowed"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Financial year start
                  </label>
                  <select
                    value={financialYearStartMonth}
                    onChange={(e) => setFinancialYearStartMonth(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  >
                    {MONTHS.map((m) => (
                      <option key={m.value} value={m.value}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Default GST rate (%)
                  </label>
                  <select
                    value={defaultGstRate}
                    onChange={(e) => setDefaultGstRate(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2.5 text-sm tabular-nums text-slate-900 dark:text-slate-100 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  >
                    {GST_RATES.map((rate) => (
                      <option key={rate} value={rate}>
                        {rate}% GST
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Invoice prefix *
                  </label>
                  <input
                    type="text"
                    value={invoicePrefix}
                    onChange={(e) => setInvoicePrefix(e.target.value.toUpperCase().slice(0, 8))}
                    placeholder="TN"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm font-mono uppercase text-slate-900 dark:text-slate-100 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  />
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    Used in Phase 2 billing (e.g. {invoicePrefix || 'TN'}/2026-27/0001)
                  </p>
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Default credit days
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={365}
                    value={defaultPaymentTermsDays}
                    onChange={(e) => setDefaultPaymentTermsDays(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm tabular-nums text-slate-900 dark:text-slate-100 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  />
                </div>
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-5">
              {hasExistingShops ? (
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-4 text-sm text-slate-600 dark:text-slate-300">
                  You already have <strong className="text-slate-900 dark:text-white">{shops.length}</strong>{' '}
                  shop branch(es) configured. Manage branches anytime from{' '}
                  <span className="font-medium text-slate-900 dark:text-white">Multi-Shop Management</span>.
                </div>
              ) : (
                <>
                  <p className="text-sm text-slate-600 dark:text-slate-400">
                    Set up your main warehouse or wholesale counter. You can add additional branches
                    later.
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div className="sm:col-span-2">
                      <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                        Primary shop name *
                      </label>
                      <input
                        type="text"
                        value={shopName}
                        onChange={(e) => setShopName(e.target.value)}
                        placeholder="Main Wholesale Branch"
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                        Branch code *
                      </label>
                      <input
                        type="text"
                        value={shopCode}
                        onChange={(e) => setShopCode(e.target.value.toUpperCase().slice(0, 12))}
                        placeholder="HO-01"
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm font-mono uppercase text-slate-900 dark:text-slate-100 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                        Manager / in-charge
                      </label>
                      <input
                        type="text"
                        value={shopManager}
                        onChange={(e) => setShopManager(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                        Shop phone *
                      </label>
                      <input
                        type="tel"
                        value={shopPhone}
                        onChange={(e) => setShopPhone(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm tabular-nums text-slate-900 dark:text-slate-100 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                      Shop address
                    </label>
                    <input
                      type="text"
                      value={shopAddress}
                      onChange={(e) => setShopAddress(e.target.value)}
                      placeholder="Same as registered address if left blank"
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div>
                      <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                        City *
                      </label>
                      <input
                        type="text"
                        value={shopCity}
                        onChange={(e) => setShopCity(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                        State
                      </label>
                      <select
                        value={shopState}
                        onChange={(e) => setShopState(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                      >
                        {INDIAN_STATES.map((st) => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                        PIN code
                      </label>
                      <input
                        type="text"
                        value={shopPincode}
                        onChange={(e) => setShopPincode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                      />
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

          <div className="mt-8 flex items-center justify-between border-t border-slate-200 dark:border-slate-800 pt-5">
            {step > 1 ? (
              <button
                type="button"
                onClick={() => {
                  setErrorMessage(null);
                  setStep((prev) => (prev - 1) as 1 | 2 | 3);
                }}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors cursor-pointer"
              >
                <ArrowLeft className="h-4 w-4" />
                Back
              </button>
            ) : (
              <span className="text-xs text-slate-500 dark:text-slate-400">
                Required fields marked with *
              </span>
            )}

            {step < 3 ? (
              <button
                type="button"
                onClick={handleNext}
                className="inline-flex items-center gap-2 rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 px-5 py-2 text-sm font-medium text-white transition-colors cursor-pointer"
              >
                Continue
                <ArrowRight className="h-4 w-4" />
              </button>
            ) : (
              <button
                type="submit"
                disabled={isSaving}
                className="inline-flex items-center gap-2 rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 px-5 py-2 text-sm font-medium text-white transition-colors cursor-pointer disabled:opacity-60"
              >
                <Check className="h-4 w-4" />
                {isSaving ? 'Saving setup...' : 'Save & launch ERP'}
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}
