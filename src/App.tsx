/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { AlertCircle, Loader2, RotateCcw } from 'lucide-react';
import { AppProvider, useApp } from '@/src/contexts/AppContext';
import { ErrorBoundary } from '@/src/components/ui/ErrorBoundary';
import { ToastProvider } from '@/src/components/ui/ToastProvider';
import { AuthScreen } from '@/src/components/auth/AuthScreen';
import { SetupWizard } from '@/src/components/wizard/SetupWizard';
import { AppShell, MODULE_LABELS } from '@/src/components/layout/AppShell';
import { DashboardView } from '@/src/components/views/DashboardView';
import { BillingView } from '@/src/components/views/BillingView';
import { ProductsView } from '@/src/components/views/ProductsView';
import { CustomersView } from '@/src/components/views/CustomersView';
import { SuppliersView } from '@/src/components/views/SuppliersView';
import { PurchasesView } from '@/src/components/views/PurchasesView';
import { KhataView } from '@/src/components/views/KhataView';
import { ShopsView } from '@/src/components/views/ShopsView';
import { ReportsView } from '@/src/components/views/ReportsView';
import { ProfitLossView } from '@/src/components/views/ProfitLossView';
import { AdminSecurityView } from '@/src/components/views/AdminSecurityView';
import { CloudSyncView } from '@/src/components/views/CloudSyncView';
import { SettingsView } from '@/src/components/views/SettingsView';

function WorkspaceRouter() {
  const {
    isBooting,
    bootError,
    retryBoot,
    currentUser,
    needsSetupWizard,
    wizardModalForced,
    closeSetupWizard,
    activeModule,
  } = useApp();

  if (isBooting) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-slate-50 dark:bg-slate-950 px-6 text-center">
        <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-blue-700 dark:bg-blue-600 text-white font-display text-xl font-bold mb-5">
          T
        </div>
        <div className="flex items-center gap-2.5 text-sm font-medium text-slate-700 dark:text-slate-200">
          <Loader2 className="h-4 w-4 animate-spin text-blue-700 dark:text-blue-400" />
          Initializing TradeNova ERP &amp; IndexedDB...
        </div>
        <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
          Loading local business configuration and master records
        </p>
      </div>
    );
  }

  if (bootError) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 dark:bg-slate-950 p-6">
        <div
          role="alert"
          className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-sm"
        >
          <div className="flex items-start gap-3">
            <AlertCircle className="h-5 w-5 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
            <div>
              <h1 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Local storage failed to initialize
              </h1>
              <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                {bootError}
              </p>
              <button
                type="button"
                onClick={() => void retryBoot()}
                className="mt-4 inline-flex items-center gap-2 rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 px-4 py-2 text-sm font-medium text-white cursor-pointer"
              >
                <RotateCcw className="h-4 w-4" />
                Retry initialization
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (!currentUser) {
    return <AuthScreen />;
  }

  if (needsSetupWizard || wizardModalForced) {
    return (
      <SetupWizard
        isRelaunch={wizardModalForced && !needsSetupWizard}
        onCancel={wizardModalForced ? closeSetupWizard : undefined}
      />
    );
  }

  const renderModule = () => {
    switch (activeModule) {
      case 'dashboard':
        return <DashboardView />;
      case 'billing':
        return <BillingView />;
      case 'inventory':
        return <ProductsView />;
      case 'customers':
        return <CustomersView />;
      case 'suppliers':
        return <SuppliersView />;
      case 'shops':
        return <ShopsView />;
      case 'purchases':
        return <PurchasesView />;
      case 'khata':
        return <KhataView />;
      case 'reports':
        return <ReportsView />;
      case 'profit_loss':
        return <ProfitLossView />;
      case 'admin_security':
        return <AdminSecurityView />;
      case 'cloud_sync':
        return <CloudSyncView />;
      case 'settings':
        return <SettingsView />;
      default:
        return <DashboardView />;
    }
  };

  return (
    <AppShell>
      <ErrorBoundary key={activeModule} scope={MODULE_LABELS[activeModule]}>
        {renderModule()}
      </ErrorBoundary>
    </AppShell>
  );
}

export default function App() {
  return (
    <ErrorBoundary scope="root">
      <ToastProvider>
        <AppProvider>
          <WorkspaceRouter />
        </AppProvider>
      </ToastProvider>
    </ErrorBoundary>
  );
}
