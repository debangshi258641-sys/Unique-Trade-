import React, { useState } from 'react';
import { Eye, EyeOff, Sun, Moon, AlertCircle, ShieldCheck, Database, Store } from 'lucide-react';
import { useApp } from '@/src/contexts/AppContext';
import { getErrorMessage, isValidEmail, isValidPhone } from '@/src/lib/format';
import { useToast } from '@/src/components/ui/ToastProvider';

export function AuthScreen() {
  const { hasAnyUser, registerAdmin, loginAdmin, resolvedTheme, toggleTheme } = useApp();
  const toast = useToast();

  const [mode, setMode] = useState<'register' | 'login'>(hasAnyUser ? 'login' : 'register');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const switchMode = (next: 'register' | 'login') => {
    setMode(next);
    setErrorMessage(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    if (!isValidEmail(email)) {
      setErrorMessage('Please enter a valid email address.');
      return;
    }

    if (mode === 'register') {
      if (fullName.trim().length < 2) {
        setErrorMessage('Please enter the administrator full name.');
        return;
      }
      if (!isValidPhone(phone)) {
        setErrorMessage('Please enter a valid 10-digit mobile number.');
        return;
      }
      if (password.length < 8) {
        setErrorMessage('Password must be at least 8 characters long.');
        return;
      }
      if (password !== confirmPassword) {
        setErrorMessage('Passwords do not match.');
        return;
      }
    } else if (!password) {
      setErrorMessage('Please enter your password.');
      return;
    }

    setIsSubmitting(true);
    try {
      if (mode === 'register') {
        await registerAdmin({
          fullName: fullName.trim(),
          email: email.trim(),
          phone: phone.trim(),
          password,
        });
        toast.success('Admin account created', 'Complete the business setup wizard to launch TradeNova ERP.');
      } else {
        await loginAdmin(email.trim(), password);
        toast.success('Signed in', 'Welcome back to TradeNova ERP.');
      }
    } catch (err) {
      setErrorMessage(getErrorMessage(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen grid grid-cols-1 lg:grid-cols-12 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Left Brand Panel */}
      <aside className="hidden lg:flex lg:col-span-5 flex-col justify-between bg-slate-900 dark:bg-slate-900 text-slate-100 p-12 border-r border-slate-800">
        <div>
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-blue-600 text-white font-display font-bold text-lg">
              T
            </div>
            <span className="font-display text-xl font-semibold tracking-tight text-white">
              TradeNova ERP
            </span>
          </div>

          <h1 className="mt-14 text-3xl xl:text-4xl font-semibold tracking-tight leading-tight text-white max-w-md">
            Structured wholesale operations built for Indian trade.
          </h1>
          <p className="mt-4 text-sm text-slate-300 leading-relaxed max-w-md">
            Manage product catalogs, customers, suppliers, and multi-shop branches in INR with
            offline-first IndexedDB persistence—engineered to transition cleanly to desktop SQLite
            and cloud synchronization.
          </p>

          <dl className="mt-12 space-y-6 border-t border-slate-800 pt-8">
            <div className="flex items-start gap-3.5">
              <Database className="h-5 w-5 text-blue-400 shrink-0 mt-0.5" />
              <div>
                <dt className="text-sm font-medium text-white">Persistent IndexedDB Storage</dt>
                <dd className="mt-1 text-xs text-slate-400 leading-relaxed">
                  All master records are stored directly in your browser behind a storage-agnostic
                  database adapter prepared for Electron SQLite.
                </dd>
              </div>
            </div>
            <div className="flex items-start gap-3.5">
              <ShieldCheck className="h-5 w-5 text-blue-400 shrink-0 mt-0.5" />
              <div>
                <dt className="text-sm font-medium text-white">Salted Local Encryption</dt>
                <dd className="mt-1 text-xs text-slate-400 leading-relaxed">
                  Admin passwords are hashed client-side using Web Crypto PBKDF2 with random
                  per-account salts. Plaintext passwords are never persisted.
                </dd>
              </div>
            </div>
            <div className="flex items-start gap-3.5">
              <Store className="h-5 w-5 text-blue-400 shrink-0 mt-0.5" />
              <div>
                <dt className="text-sm font-medium text-white">INR &amp; Multi-Shop Foundation</dt>
                <dd className="mt-1 text-xs text-slate-400 leading-relaxed">
                  Built with Indian Rupee formatting, GST/HSN fields, and branch-level stock
                  tracking ready for wholesale billing workflows.
                </dd>
              </div>
            </div>
          </dl>
        </div>

        <p className="text-xs text-slate-500">
          TradeNova ERP · Role-Based Access &amp; Local Security · INR Currency
        </p>
      </aside>

      {/* Right Auth Form */}
      <main className="lg:col-span-7 flex flex-col justify-between p-6 sm:p-10 lg:p-14">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5 lg:invisible">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-700 text-white font-display font-bold text-base">
              T
            </div>
            <span className="font-display text-lg font-semibold text-slate-900 dark:text-white">
              TradeNova ERP
            </span>
          </div>
          <button
            type="button"
            onClick={toggleTheme}
            aria-label="Toggle color theme"
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            {resolvedTheme === 'dark' ? (
              <>
                <Sun className="h-4 w-4" />
                Light mode
              </>
            ) : (
              <>
                <Moon className="h-4 w-4" />
                Dark mode
              </>
            )}
          </button>
        </div>

        <div className="mx-auto w-full max-w-md py-10">
          <div className="mb-8">
            <h2 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-50">
              {mode === 'register' ? 'Create admin account' : 'Sign in to TradeNova ERP'}
            </h2>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
              {mode === 'register'
                ? 'Register the primary owner account stored in your local IndexedDB workspace.'
                : 'Enter your administrator credentials to access your business workspace.'}
            </p>
          </div>

          {/* Interactive mode switch */}
          <div className="mb-6 grid grid-cols-2 gap-1 rounded-lg bg-slate-200/70 dark:bg-slate-800/80 p-1">
            <button
              type="button"
              onClick={() => switchMode('login')}
              className={`rounded-md py-2 text-sm font-medium transition-colors cursor-pointer ${
                mode === 'login'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Sign in
            </button>
            <button
              type="button"
              onClick={() => switchMode('register')}
              className={`rounded-md py-2 text-sm font-medium transition-colors cursor-pointer ${
                mode === 'register'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Register admin
            </button>
          </div>

          {errorMessage && (
            <div
              role="alert"
              className="mb-5 flex items-start gap-2.5 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-3.5 py-3 text-sm text-red-700 dark:text-red-300"
            >
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{errorMessage}</span>
            </div>
          )}

          {!hasAnyUser && mode === 'login' && (
            <div className="mb-5 rounded-lg border border-blue-200 dark:border-blue-900/60 bg-blue-50 dark:bg-blue-950/40 px-3.5 py-3 text-xs text-blue-800 dark:text-blue-200 leading-relaxed">
              No administrator account exists in this browser yet. Switch to{' '}
              <button
                type="button"
                onClick={() => switchMode('register')}
                className="font-semibold underline underline-offset-2 cursor-pointer"
              >
                Register admin
              </button>{' '}
              to create your first account.
            </div>
          )}

          {hasAnyUser && mode === 'register' && (
            <div className="mb-5 rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/40 px-3.5 py-3 text-xs text-amber-800 dark:text-amber-200 leading-relaxed">
              Initial owner setup is already complete. For security, additional staff accounts must be
              created by an authorized administrator inside <strong>Admin &amp; Security &rarr; Staff Management</strong>.
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4" noValidate>
            {mode === 'register' && (
              <div>
                <label
                  htmlFor="auth-fullname"
                  className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Full name
                </label>
                <input
                  id="auth-fullname"
                  type="text"
                  autoComplete="name"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Rajesh Agarwal"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                />
              </div>
            )}

            <div>
              <label
                htmlFor="auth-email"
                className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Email address
              </label>
              <input
                id="auth-email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="admin@company.in"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
              />
            </div>

            {mode === 'register' && (
              <div>
                <label
                  htmlFor="auth-phone"
                  className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Mobile number
                </label>
                <input
                  id="auth-phone"
                  type="tel"
                  autoComplete="tel"
                  required
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+91 98765 43210"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20 tabular-nums"
                />
              </div>
            )}

            <div>
              <label
                htmlFor="auth-password"
                className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Password
              </label>
              <div className="relative">
                <input
                  id="auth-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={mode === 'register' ? 'Minimum 8 characters' : 'Enter your password'}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2.5 pr-10 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            {mode === 'register' && (
              <div>
                <label
                  htmlFor="auth-confirm-password"
                  className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Confirm password
                </label>
                <input
                  id="auth-confirm-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  required
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter password"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                />
              </div>
            )}

            <button
              type="submit"
              disabled={isSubmitting || (mode === 'register' && hasAnyUser)}
              className="mt-2 w-full rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 px-4 py-2.5 text-sm font-medium text-white transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {isSubmitting
                ? mode === 'register'
                  ? 'Creating account...'
                  : 'Signing in...'
                : mode === 'register'
                  ? 'Create admin account'
                  : 'Sign in'}
            </button>
          </form>
        </div>

        <p className="text-center text-xs text-slate-500 dark:text-slate-500">
          Offline-first browser workspace · PBKDF2 hashing &amp; automatic lockout after 5 failed attempts
        </p>
      </main>
    </div>
  );
}
