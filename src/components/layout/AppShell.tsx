import React, { useState } from 'react';
import {
  LayoutDashboard,
  Receipt,
  Package,
  Users,
  Truck,
  ShoppingCart,
  BookOpen,
  BarChart3,
  TrendingUp,
  Store,
  Settings,
  Sun,
  Moon,
  Menu,
  X,
  LogOut,
  ChevronRight,
  ShieldCheck,
  Cloud,
  CloudOff,
  WifiOff,
} from 'lucide-react';
import { useApp } from '@/src/contexts/AppContext';
import { getRoleLabel } from '@/src/lib/permissions';
import type { NavModule } from '@/src/types/erp';

interface NavItem {
  id: NavModule;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  planned?: string;
}

const NAV_GROUPS: { heading: string; items: NavItem[] }[] = [
  {
    heading: 'Overview',
    items: [
      { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
      { id: 'billing', label: 'Billing', icon: Receipt },
      { id: 'purchases', label: 'Purchases', icon: ShoppingCart },
      { id: 'khata', label: 'Customer Khata', icon: BookOpen },
    ],
  },
  {
    heading: 'Master Data',
    items: [
      { id: 'inventory', label: 'Inventory', icon: Package },
      { id: 'customers', label: 'Customers', icon: Users },
      { id: 'suppliers', label: 'Suppliers', icon: Truck },
      { id: 'shops', label: 'Multi-Shop Management', icon: Store },
    ],
  },
  {
    heading: 'Analytics & Finance',
    items: [
      { id: 'reports', label: 'Reports', icon: BarChart3 },
      { id: 'profit_loss', label: 'Profit & Loss', icon: TrendingUp },
    ],
  },
  {
    heading: 'System',
    items: [
      { id: 'admin_security', label: 'Admin & Security', icon: ShieldCheck },
      { id: 'cloud_sync', label: 'Cloud Sync Center', icon: Cloud },
      { id: 'settings', label: 'Settings', icon: Settings },
    ],
  },
];

export const MODULE_LABELS: Record<NavModule, string> = {
  dashboard: 'Dashboard',
  billing: 'Billing',
  inventory: 'Inventory',
  customers: 'Customers',
  suppliers: 'Suppliers',
  purchases: 'Purchases',
  khata: 'Customer Khata',
  reports: 'Reports',
  profit_loss: 'Profit & Loss',
  shops: 'Multi-Shop Management',
  admin_security: 'Admin & Security',
  cloud_sync: 'Cloud Sync Center',
  settings: 'Settings',
};

interface AppShellProps {
  children: React.ReactNode;
}

export function AppShell({ children }: AppShellProps) {
  const {
    activeModule,
    setActiveModule,
    businessProfile,
    currentUser,
    logoutAdmin,
    shops,
    activeShopFilter,
    setActiveShopFilter,
    resolvedTheme,
    toggleTheme,
    customRoles,
    hasUserPermission,
    isOnline,
    operatingMode,
    pendingSyncOpsCount,
    openConflictsCount,
  } = useApp();

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const handleSelectModule = (id: NavModule) => {
    setActiveModule(id);
    setMobileMenuOpen(false);
  };

  const initials = (currentUser?.fullName || 'A')
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join('');

  const showShopFilter =
    shops.length > 0 &&
    (activeModule === 'dashboard' ||
      activeModule === 'inventory' ||
      activeModule === 'purchases' ||
      activeModule === 'khata' ||
      activeModule === 'customers' ||
      activeModule === 'suppliers' ||
      activeModule === 'reports' ||
      activeModule === 'profit_loss');

  const isNavItemVisible = (id: NavModule): boolean => {
    switch (id) {
      case 'dashboard':
        return hasUserPermission('view_dashboard');
      case 'billing':
        return (
          hasUserPermission('create_invoice') ||
          hasUserPermission('edit_draft_invoice') ||
          hasUserPermission('finalize_invoice') ||
          hasUserPermission('print_invoice') ||
          hasUserPermission('download_pdf')
        );
      case 'purchases':
        return (
          hasUserPermission('create_purchase') ||
          hasUserPermission('approve_purchase') ||
          hasUserPermission('purchase_return') ||
          hasUserPermission('supplier_payment')
        );
      case 'khata':
        return (
          hasUserPermission('view_customer_khata') ||
          hasUserPermission('view_supplier_khata') ||
          hasUserPermission('receive_payment')
        );
      case 'inventory':
        return hasUserPermission('view_products');
      case 'profit_loss':
        return hasUserPermission('view_profit_loss');
      case 'reports':
        return (
          hasUserPermission('view_consolidated_reports') ||
          hasUserPermission('view_trial_balance') ||
          hasUserPermission('view_profit_loss')
        );
      case 'shops':
        return hasUserPermission('manage_shops');
      case 'admin_security':
        return (
          hasUserPermission('manage_staff') ||
          hasUserPermission('manage_roles') ||
          hasUserPermission('manage_approvals') ||
          hasUserPermission('view_audit_logs') ||
          hasUserPermission('manage_backups')
        );
      case 'cloud_sync':
        return true;
      default:
        return true;
    }
  };

  const sidebarContent = (
    <div className="flex h-full flex-col bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800">
      {/* Brand header */}
      <div className="flex h-16 shrink-0 items-center justify-between px-5 border-b border-slate-200 dark:border-slate-800">
        <button
          type="button"
          onClick={() => handleSelectModule('dashboard')}
          className="flex items-center gap-2.5 text-left min-w-0 cursor-pointer"
        >
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-700 dark:bg-blue-600 text-white font-display font-bold text-base">
            T
          </div>
          <span className="truncate font-display text-base font-semibold tracking-tight text-slate-900 dark:text-white whitespace-nowrap">
            TradeNova ERP
          </span>
        </button>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          aria-label="Close navigation menu"
          className="lg:hidden rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Navigation */}
      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-6" aria-label="Primary navigation">
        {NAV_GROUPS.map((group) => {
          const visibleItems = group.items.filter((item) => isNavItemVisible(item.id));
          if (visibleItems.length === 0) return null;
          return (
          <div key={group.heading}>
            <p className="px-3 mb-1.5 text-xs font-medium text-slate-500 dark:text-slate-400">
              {group.heading}
            </p>
            <ul className="space-y-0.5">
              {visibleItems.map((item) => {
                const Icon = item.icon;
                const isActive = activeModule === item.id;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => handleSelectModule(item.id)}
                      className={`group flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-colors cursor-pointer ${
                        isActive
                          ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                          : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <Icon
                          className={`h-4 w-4 shrink-0 ${
                            isActive
                              ? 'text-blue-700 dark:text-blue-400'
                              : item.planned
                                ? 'text-slate-400 dark:text-slate-500'
                                : 'text-slate-500 dark:text-slate-400 group-hover:text-slate-700 dark:group-hover:text-slate-200'
                          }`}
                        />
                        <span className="truncate whitespace-nowrap">{item.label}</span>
                      </span>
                      {item.planned && (
                        <span className="shrink-0 text-[11px] font-normal text-slate-400 dark:text-slate-500">
                          {item.planned}
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
          );
        })}
      </nav>

      {/* Signed-in admin footer */}
      <div className="shrink-0 border-t border-slate-200 dark:border-slate-800 p-4">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-200 dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200">
            {initials}
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium text-slate-900 dark:text-slate-100">
              {currentUser?.fullName}
            </p>
            <p className="truncate text-xs text-slate-500 dark:text-slate-400">
              {getRoleLabel(currentUser?.role, customRoles)} · {businessProfile?.tradeName || businessProfile?.legalName || 'Workspace'}
            </p>
          </div>
          <button
            type="button"
            onClick={logoutAdmin}
            title="Sign out"
            aria-label="Sign out"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-red-600 dark:hover:text-red-400 transition-colors cursor-pointer"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:fixed lg:inset-y-0 lg:left-0 lg:z-30 lg:flex lg:w-64 lg:flex-col">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/50"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 flex w-72 max-w-[82vw] flex-col">{sidebarContent}</aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col lg:pl-64">
        <header className="sticky top-0 z-20 flex h-16 shrink-0 items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur px-4 sm:px-6 lg:px-8">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden rounded-lg p-2 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex items-center gap-1.5 text-sm min-w-0">
              <span className="hidden sm:inline truncate text-slate-500 dark:text-slate-400">
                {businessProfile?.tradeName || businessProfile?.legalName || 'TradeNova ERP'}
              </span>
              <ChevronRight className="hidden sm:inline h-4 w-4 shrink-0 text-slate-400" />
              <h1 className="truncate font-semibold text-slate-900 dark:text-slate-50 whitespace-nowrap">
                {MODULE_LABELS[activeModule]}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {showShopFilter && (
              <label className="hidden md:flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                <span className="sr-only">Filter by shop</span>
                <select
                  value={activeShopFilter}
                  onChange={(e) => setActiveShopFilter(e.target.value)}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-100 focus:border-blue-600 focus:outline-none max-w-[190px] truncate cursor-pointer"
                >
                  <option value="all">All shops ({shops.length})</option>
                  {shops.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.code})
                    </option>
                  ))}
                </select>
              </label>
            )}

            <button
              type="button"
              onClick={() => handleSelectModule('cloud_sync')}
              title="Open Cloud Sync Center"
              className="hidden sm:inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 h-9 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors cursor-pointer"
            >
              {!isOnline ? (
                <WifiOff className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
              ) : operatingMode === 'cloud_connected' ? (
                <Cloud className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <CloudOff className="h-3.5 w-3.5 text-slate-400" />
              )}
              <span className="whitespace-nowrap">
                {!isOnline
                  ? 'Offline'
                  : operatingMode === 'cloud_connected'
                    ? 'Cloud Synced'
                    : 'Local Mode'}
              </span>
              {pendingSyncOpsCount > 0 && (
                <span className="tabular-nums text-[11px] text-amber-700 dark:text-amber-400">
                  ({pendingSyncOpsCount})
                </span>
              )}
              {openConflictsCount > 0 && (
                <span className="tabular-nums text-[11px] text-red-600 dark:text-red-400">
                  !{openConflictsCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              aria-label={resolvedTheme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              title={resolvedTheme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors cursor-pointer"
            >
              {resolvedTheme === 'dark' ? (
                <Sun className="h-4 w-4" />
              ) : (
                <Moon className="h-4 w-4" />
              )}
            </button>
          </div>
        </header>

        <main className="flex-1 px-4 py-6 sm:px-6 lg:px-8 max-w-[1440px] w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
