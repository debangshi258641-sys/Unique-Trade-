import React from 'react';
import {
  BarChart3,
  TrendingUp,
  ArrowRight,
  Clock,
} from 'lucide-react';
import { useApp } from '@/src/contexts/AppContext';
import type { NavModule } from '@/src/types/erp';

type PlannedModuleId = 'reports' | 'profit_loss';

const SPECS: Record<
  PlannedModuleId,
  {
    title: string;
    phase: string;
    summary: string;
    icon: React.ComponentType<{ className?: string }>;
    plannedCapabilities: string[];
    primaryReadyAction: { label: string; target: NavModule };
  }
> = {
  reports: {
    title: 'Business Reports & GST Exports',
    phase: 'Phase 5',
    summary:
      'Comprehensive financial and GST reports are scheduled for Phase 5. CSV and printable PDF exports are currently available inside Billing, Purchases, Inventory, and Khata.',
    icon: BarChart3,
    plannedCapabilities: [
      'Sales register, purchase register, and day book summaries',
      'GSTR-1 and GSTR-3B preparation sheets with HSN summary',
      'Branch-wise inventory valuation and low-stock reorder reports',
      'PDF and Excel/CSV download bundles',
    ],
    primaryReadyAction: { label: 'Open Khata & Aging', target: 'khata' },
  },
  profit_loss: {
    title: 'Profit & Loss Statement',
    phase: 'Phase 5',
    summary:
      'Automated P&L accounting is scheduled for Phase 5. Currently, the Dashboard tracks live finalized billing sales, purchases, Khata payables, receivables, and wholesale catalog margin.',
    icon: TrendingUp,
    plannedCapabilities: [
      'Gross profit computed from actual invoice sales minus COGS',
      'Operating expense categories (rent, freight, salaries, utilities)',
      'Branch-wise profitability comparison across multiple shops',
      'Monthly and financial-year (April–March) comparison views',
    ],
    primaryReadyAction: { label: 'View live Dashboard metrics', target: 'dashboard' },
  },
};

export function PlannedModuleView({ moduleId }: { moduleId: PlannedModuleId }) {
  const { products, invoices, purchases, stockMovements, setActiveModule } = useApp();
  const spec = SPECS[moduleId];
  const Icon = spec.icon;

  return (
    <div className="max-w-4xl space-y-6">
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 sm:p-8">
        <div className="flex items-start gap-4">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
            <Icon className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 text-xs font-medium text-amber-700 dark:text-amber-400">
              <Clock className="h-3.5 w-3.5" />
              <span>Not yet implemented · Scheduled for {spec.phase}</span>
            </div>
            <h2 className="mt-1.5 text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-50">
              {spec.title}
            </h2>
            <p className="mt-2.5 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              {spec.summary}
            </p>
          </div>
        </div>

        <div className="mt-7 grid grid-cols-2 sm:grid-cols-4 gap-4 border-y border-slate-200 dark:border-slate-800 py-5">
          <div>
            <p className="text-xs text-slate-500 dark:text-slate-400">Saved products</p>
            <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-slate-900 dark:text-slate-100">
              {products.length}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500 dark:text-slate-400">Sales invoices</p>
            <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-slate-900 dark:text-slate-100">
              {invoices.length}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500 dark:text-slate-400">Purchase bills</p>
            <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-slate-900 dark:text-slate-100">
              {purchases.length}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500 dark:text-slate-400">Stock movements</p>
            <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-slate-900 dark:text-slate-100">
              {stockMovements.length}
            </p>
          </div>
        </div>

        <div className="mt-6">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Planned scope for {spec.phase}
          </h3>
          <ul className="mt-3 space-y-2.5 text-sm text-slate-600 dark:text-slate-400">
            {spec.plannedCapabilities.map((item) => (
              <li key={item} className="flex items-start gap-2.5">
                <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-slate-400 dark:bg-slate-600" />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="mt-8 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => setActiveModule(spec.primaryReadyAction.target)}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 px-4 py-2 text-sm font-medium text-white cursor-pointer"
          >
            {spec.primaryReadyAction.label}
            <ArrowRight className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setActiveModule('dashboard')}
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer"
          >
            Return to Dashboard
          </button>
        </div>
      </div>
    </div>
  );
}
