import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  ExternalLink,
  KeyRound,
  Loader2,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useApp } from '@/src/contexts/AppContext';
import { useToast } from '@/src/components/ui/ToastProvider';
import { validateFirebaseConfig } from '@/src/lib/syncEngine';
import { getErrorMessage } from '@/src/lib/format';
import type { FirebaseClientConfig } from '@/src/types/erp';

interface FirebaseSetupWizardProps {
  onClose: () => void;
}

const TOTAL_STEPS = 10;

const STEP_TITLES = [
  'Create Firebase Project',
  'Register Web Application',
  'Enable Authentication',
  'Create Cloud Firestore',
  'Configure Web Variables',
  'Deploy Security Rules',
  'Configure Composite Indexes',
  'Verify Cloud Connection',
  'Link Business Account',
  'Enable Cloud Sync',
];

export function FirebaseSetupWizard({ onClose }: FirebaseSetupWizardProps) {
  const {
    firebaseConfig,
    saveFirebaseConfig,
    verifyFirebaseConnection,
    cloudUser,
    signInCloudAccount,
    registerCloudAdminAccount,
    sendCloudVerification,
    resetCloudPassword,
    currentUser,
    shops,
    registerCurrentDevice,
  } = useApp();
  const { showToast } = useToast();

  const [step, setStep] = useState(1);
  const [form, setForm] = useState<FirebaseClientConfig>(() => ({
    apiKey: firebaseConfig?.apiKey ?? '',
    authDomain: firebaseConfig?.authDomain ?? '',
    projectId: firebaseConfig?.projectId ?? '',
    storageBucket: firebaseConfig?.storageBucket ?? '',
    messagingSenderId: firebaseConfig?.messagingSenderId ?? '',
    appId: firebaseConfig?.appId ?? '',
    databaseId: firebaseConfig?.databaseId ?? '(default)',
    useEmulators: firebaseConfig?.useEmulators ?? false,
  }));
  const [savingConfig, setSavingConfig] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [verifyResult, setVerifyResult] = useState<{ ok: boolean; message: string; latencyMs: number } | null>(null);

  // Step 9: Auth form
  const [authTab, setAuthTab] = useState<'signin' | 'register' | 'reset'>('signin');
  const [authEmail, setAuthEmail] = useState(currentUser?.email ?? '');
  const [authPassword, setAuthPassword] = useState('');
  const [authName, setAuthName] = useState(currentUser?.fullName ?? '');
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Step 10: Device registration
  const [deviceName, setDeviceName] = useState('Primary Counter Terminal');
  const [deviceShopId, setDeviceShopId] = useState(shops[0]?.id ?? 'all');
  const [prefixCode, setPrefixCode] = useState('D01');
  const [offlineDays, setOfflineDays] = useState(7);
  const [finishing, setFinishing] = useState(false);

  const validation = useMemo(() => validateFirebaseConfig(form), [form]);

  const envSnippet = useMemo(
    () =>
      [
        `VITE_FIREBASE_API_KEY="${form.apiKey.trim()}"`,
        `VITE_FIREBASE_AUTH_DOMAIN="${form.authDomain.trim()}"`,
        `VITE_FIREBASE_PROJECT_ID="${form.projectId.trim()}"`,
        `VITE_FIREBASE_STORAGE_BUCKET="${(form.storageBucket ?? '').trim()}"`,
        `VITE_FIREBASE_MESSAGING_SENDER_ID="${(form.messagingSenderId ?? '').trim()}"`,
        `VITE_FIREBASE_APP_ID="${form.appId.trim()}"`,
        `VITE_FIREBASE_DATABASE_ID="${(form.databaseId ?? '(default)').trim()}"`,
        `VITE_FIREBASE_USE_EMULATORS="${form.useEmulators ? 'true' : 'false'}"`,
      ].join('\n'),
    [form]
  );

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      showToast('success', `${label} copied to clipboard.`);
    } catch {
      showToast('error', `Could not copy ${label}. Select and copy manually.`);
    }
  };

  const handleSaveConfig = async () => {
    if (!validation.valid) {
      showToast('error', validation.errors[0] || 'Fix configuration errors first.');
      return;
    }
    setSavingConfig(true);
    try {
      await saveFirebaseConfig(form);
      showToast('success', 'Firebase configuration saved locally.');
    } catch (err) {
      showToast('error', getErrorMessage(err, 'Failed to save Firebase configuration.'));
    } finally {
      setSavingConfig(false);
    }
  };

  const handleVerifyConnection = async () => {
    setVerifying(true);
    try {
      if (validation.valid) {
        await saveFirebaseConfig(form);
      }
      const res = await verifyFirebaseConnection(form);
      setVerifyResult(res);
      showToast(res.ok ? 'success' : 'error', res.message);
    } catch (err) {
      const msg = getErrorMessage(err, 'Connection test failed.');
      setVerifyResult({ ok: false, message: msg, latencyMs: 0 });
      showToast('error', msg);
    } finally {
      setVerifying(false);
    }
  };

  const handleCloudAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthBusy(true);
    try {
      if (authTab === 'signin') {
        await signInCloudAccount(authEmail, authPassword);
        showToast('success', 'Signed in to Firebase Authentication.');
      } else if (authTab === 'register') {
        await registerCloudAdminAccount(authEmail, authPassword, authName);
        showToast('success', 'Cloud admin created. Check your inbox for email verification.');
      } else {
        await resetCloudPassword(authEmail);
        showToast('success', 'Password reset email sent.');
      }
    } catch (err) {
      setAuthError(getErrorMessage(err, 'Authentication request failed.'));
    } finally {
      setAuthBusy(false);
    }
  };

  const handleFinish = async () => {
    setFinishing(true);
    try {
      await registerCurrentDevice({
        deviceName,
        assignedShopId: deviceShopId,
        offlineAuthMaxDays: offlineDays,
        invoicePrefixCode: prefixCode,
      });
      showToast('success', 'Device registered. Cloud sync is ready.');
      onClose();
    } catch (err) {
      showToast('error', getErrorMessage(err, 'Failed to register device.'));
    } finally {
      setFinishing(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="firebase-wizard-title"
    >
      <div className="flex max-h-[92vh] w-full max-w-3xl flex-col rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-6 py-4">
          <div>
            <p className="text-xs font-medium text-blue-700 dark:text-blue-400">
              Step {step} of {TOTAL_STEPS}
            </p>
            <h2
              id="firebase-wizard-title"
              className="text-base font-semibold text-slate-900 dark:text-slate-100"
            >
              Firebase Cloud Setup — {STEP_TITLES[step - 1]}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close setup wizard"
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Step progress bar */}
        <div className="h-1 w-full bg-slate-100 dark:bg-slate-800">
          <div
            className="h-full bg-blue-700 dark:bg-blue-500 transition-all duration-200"
            style={{ width: `${(step / TOTAL_STEPS) * 100}%` }}
          />
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-4 text-sm text-slate-700 dark:text-slate-300">
          {step === 1 && (
            <div className="space-y-3">
              <p>
                Create a dedicated Firebase project for your wholesale business in the Firebase
                Console. Keep one project per business or separate projects for staging and
                production.
              </p>
              <ol className="list-decimal pl-5 space-y-1.5 text-slate-600 dark:text-slate-400">
                <li>Open the Firebase Console and select <strong>Create a project</strong>.</li>
                <li>Name it clearly (for example, <code className="text-xs bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">tradenova-mybusiness</code>).</li>
                <li>Google Analytics is optional and can remain disabled for ERP workloads.</li>
                <li>Wait for provisioning to complete, then continue to Step 2.</li>
              </ol>
              <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 p-3.5 text-xs text-slate-600 dark:text-slate-400 flex items-start gap-2.5">
                <ShieldCheck className="h-4 w-4 text-blue-700 dark:text-blue-400 shrink-0 mt-0.5" />
                <span>
                  Firebase is completely optional. You can close this wizard anytime to continue
                  operating TradeNova ERP in <strong>Local-Only Mode (IndexedDB)</strong>.
                </span>
              </div>
              <p className="text-xs text-slate-500 flex items-center gap-1.5">
                <ExternalLink className="h-3.5 w-3.5" />
                Console URL: <code>https://console.firebase.google.com</code>
              </p>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-3">
              <p>
                Register a <strong>Web App</strong> inside your Firebase project to obtain the
                public client SDK identifiers.
              </p>
              <ol className="list-decimal pl-5 space-y-1.5 text-slate-600 dark:text-slate-400">
                <li>Inside Project Overview, click the <strong>Web (&lt;/&gt;)</strong> icon.</li>
                <li>Enter an app nickname such as <strong>TradeNova Web ERP</strong>.</li>
                <li>Copy the <code>firebaseConfig</code> values shown (API Key, Auth Domain, Project ID, Storage Bucket, Sender ID, App ID).</li>
                <li>Never generate or paste a <strong>Service Account JSON / private key</strong> into the browser.</li>
              </ol>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-3">
              <p>Enable Email/Password authentication so staff sign in with verified cloud credentials.</p>
              <ol className="list-decimal pl-5 space-y-1.5 text-slate-600 dark:text-slate-400">
                <li>Go to <strong>Build → Authentication → Get started</strong>.</li>
                <li>Open the <strong>Sign-in method</strong> tab and enable <strong>Email/Password</strong>.</li>
                <li>Under <strong>Settings → Authorized domains</strong>, add your deployed app domain (localhost is included by default).</li>
                <li>TradeNova never uploads local PBKDF2 password hashes or salts to Firestore.</li>
              </ol>
            </div>
          )}

          {step === 4 && (
            <div className="space-y-3">
              <p>Provision Cloud Firestore in <strong>Production mode</strong> for tenant-isolated ERP storage.</p>
              <ol className="list-decimal pl-5 space-y-1.5 text-slate-600 dark:text-slate-400">
                <li>Go to <strong>Build → Firestore Database → Create database</strong>.</li>
                <li>Choose a region close to your business (for India, <strong>asia-south1 (Mumbai)</strong> minimizes latency).</li>
                <li>Start in <strong>Production mode</strong> (deny-by-default). We deploy strict rules in Step 6.</li>
                <li>Optionally enable <strong>Cloud Storage</strong> if you want encrypted-in-transit JSON disaster-recovery backups uploaded off-device.</li>
              </ol>
            </div>
          )}

          {step === 5 && (
            <div className="space-y-4">
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Enter your public Firebase Web App config below, or set these values in your deployment
                environment via <code>.env</code>. Values entered here are saved only in this
                browser&apos;s local storage.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300">API Key *</span>
                  <input
                    type="text"
                    value={form.apiKey}
                    onChange={(e) => setForm({ ...form, apiKey: e.target.value })}
                    placeholder="AIzaSy..."
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100 focus:border-blue-600 focus:outline-none"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Project ID *</span>
                  <input
                    type="text"
                    value={form.projectId}
                    onChange={(e) => setForm({ ...form, projectId: e.target.value })}
                    placeholder="tradenova-mybusiness"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100 focus:border-blue-600 focus:outline-none"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Auth Domain *</span>
                  <input
                    type="text"
                    value={form.authDomain}
                    onChange={(e) => setForm({ ...form, authDomain: e.target.value })}
                    placeholder="tradenova-mybusiness.firebaseapp.com"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100 focus:border-blue-600 focus:outline-none"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300">App ID *</span>
                  <input
                    type="text"
                    value={form.appId}
                    onChange={(e) => setForm({ ...form, appId: e.target.value })}
                    placeholder="1:1234567890:web:abc123"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100 focus:border-blue-600 focus:outline-none"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Storage Bucket (optional)</span>
                  <input
                    type="text"
                    value={form.storageBucket ?? ''}
                    onChange={(e) => setForm({ ...form, storageBucket: e.target.value })}
                    placeholder="tradenova-mybusiness.firebasestorage.app"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100 focus:border-blue-600 focus:outline-none"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Database ID</span>
                  <input
                    type="text"
                    value={form.databaseId ?? '(default)'}
                    onChange={(e) => setForm({ ...form, databaseId: e.target.value })}
                    placeholder="(default)"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100 focus:border-blue-600 focus:outline-none"
                  />
                </label>
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(form.useEmulators)}
                  onChange={(e) => setForm({ ...form, useEmulators: e.target.checked })}
                  className="rounded border-slate-300 dark:border-slate-600"
                />
                Connect to local Firebase Emulator Suite (Auth 9099, Firestore 8080, Storage 9199)
              </label>

              {!validation.valid && (form.apiKey || form.projectId) && (
                <div className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 p-3 text-xs text-red-700 dark:text-red-300 space-y-1">
                  {validation.errors.map((err) => (
                    <div key={err} className="flex items-start gap-1.5">
                      <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                      <span>{err}</span>
                    </div>
                  ))}
                </div>
              )}

              {validation.valid && validation.warnings.length > 0 && (
                <div className="rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 p-3 text-xs text-amber-800 dark:text-amber-300 space-y-1">
                  {validation.warnings.map((w) => (
                    <p key={w}>{w}</p>
                  ))}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleSaveConfig()}
                  disabled={!validation.valid || savingConfig}
                  className="inline-flex items-center gap-2 rounded-lg bg-blue-700 hover:bg-blue-800 disabled:opacity-50 px-3.5 py-2 text-xs font-medium text-white cursor-pointer"
                >
                  {savingConfig && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Save Configuration
                </button>
                <button
                  type="button"
                  onClick={() => void copyText(envSnippet, '.env snippet')}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <Copy className="h-3.5 w-3.5" />
                  Copy .env Snippet
                </button>
              </div>
            </div>
          )}

          {step === 6 && (
            <div className="space-y-3">
              <p>
                Deploy the strict deny-by-default Firestore and Storage rules included in the
                repository root (<code className="text-xs">firestore.rules</code> and{' '}
                <code className="text-xs">storage.rules</code>).
              </p>
              <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-950 text-slate-100 p-3.5 font-mono text-xs space-y-1.5 overflow-x-auto">
                <div>firebase login</div>
                <div>firebase use {form.projectId || '<your-project-id>'}</div>
                <div>firebase deploy --only firestore:rules,storage</div>
              </div>
              <button
                type="button"
                onClick={() =>
                  void copyText(
                    `firebase use ${form.projectId || '<your-project-id>'} && firebase deploy --only firestore:rules,storage`,
                    'Rules deploy command'
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Copy className="h-3.5 w-3.5" />
                Copy Command
              </button>
              <p className="text-xs text-slate-500">
                Always review rules with the Firebase Emulator Suite before granting access to staff
                in production.
              </p>
            </div>
          )}

          {step === 7 && (
            <div className="space-y-3">
              <p>
                Deploy the composite indexes defined in{' '}
                <code className="text-xs">firestore.indexes.json</code> so shop-wise, date-range,
                and sync queries run fast without full-collection scans.
              </p>
              <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-950 text-slate-100 p-3.5 font-mono text-xs overflow-x-auto">
                firebase deploy --only firestore:indexes
              </div>
              <button
                type="button"
                onClick={() => void copyText('firebase deploy --only firestore:indexes', 'Indexes command')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Copy className="h-3.5 w-3.5" />
                Copy Command
              </button>
            </div>
          )}

          {step === 8 && (
            <div className="space-y-4">
              <p>
                Test live reachability to your Cloud Firestore database. If you have not signed in
                yet, a rules-protected response still confirms the project endpoint is reachable.
              </p>
              <button
                type="button"
                onClick={() => void handleVerifyConnection()}
                disabled={verifying || !validation.valid}
                className="inline-flex items-center gap-2 rounded-lg bg-blue-700 hover:bg-blue-800 disabled:opacity-50 px-4 py-2 text-xs font-medium text-white cursor-pointer"
              >
                {verifying ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <RefreshCw className="h-4 w-4" />
                )}
                Verify Cloud Connection
              </button>

              {verifyResult && (
                <div
                  className={`rounded-lg border p-3.5 text-xs flex items-start gap-2.5 ${
                    verifyResult.ok
                      ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300'
                      : 'border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300'
                  }`}
                >
                  {verifyResult.ok ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
                  ) : (
                    <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                  )}
                  <div>
                    <p className="font-medium">{verifyResult.message}</p>
                    {verifyResult.latencyMs > 0 && (
                      <p className="mt-1 opacity-80 tabular-nums">
                        Round-trip latency: {verifyResult.latencyMs} ms
                      </p>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {step === 9 && (
            <div className="space-y-4">
              {cloudUser ? (
                <div className="rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 p-4 space-y-2 text-xs text-emerald-900 dark:text-emerald-200">
                  <div className="flex items-center gap-2 font-semibold">
                    <CheckCircle2 className="h-4 w-4" />
                    Connected to Firebase Auth as {cloudUser.email}
                  </div>
                  <p>
                    Email verification status:{' '}
                    <strong>{cloudUser.emailVerified ? 'Verified' : 'Pending verification'}</strong>
                  </p>
                  {!cloudUser.emailVerified && (
                    <button
                      type="button"
                      onClick={() => void sendCloudVerification().then(() => showToast('success', 'Verification email sent.')).catch((e) => showToast('error', getErrorMessage(e, 'Could not send email.')))}
                      className="rounded-lg border border-emerald-300 dark:border-emerald-700 px-3 py-1.5 font-medium hover:bg-emerald-100 dark:hover:bg-emerald-900/40 cursor-pointer"
                    >
                      Resend Verification Email
                    </button>
                  )}
                </div>
              ) : (
                <form onSubmit={(e) => void handleCloudAuthSubmit(e)} className="space-y-3">
                  <div className="flex items-center gap-1 border-b border-slate-200 dark:border-slate-800 pb-2">
                    {(
                      [
                        ['signin', 'Sign In'],
                        ['register', 'Register Admin'],
                        ['reset', 'Reset Password'],
                      ] as const
                    ).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => {
                          setAuthTab(id);
                          setAuthError(null);
                        }}
                        className={`rounded-lg px-3 py-1.5 text-xs font-medium cursor-pointer ${
                          authTab === id
                            ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                            : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  {authTab === 'register' && (
                    <label className="block space-y-1">
                      <span className="text-xs font-medium">Full Name</span>
                      <input
                        type="text"
                        required
                        value={authName}
                        onChange={(e) => setAuthName(e.target.value)}
                        className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs focus:border-blue-600 focus:outline-none"
                      />
                    </label>
                  )}

                  <label className="block space-y-1">
                    <span className="text-xs font-medium">Firebase Email</span>
                    <input
                      type="email"
                      required
                      value={authEmail}
                      onChange={(e) => setAuthEmail(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs focus:border-blue-600 focus:outline-none"
                    />
                  </label>

                  {authTab !== 'reset' && (
                    <label className="block space-y-1">
                      <span className="text-xs font-medium">Password</span>
                      <input
                        type="password"
                        required
                        minLength={6}
                        value={authPassword}
                        onChange={(e) => setAuthPassword(e.target.value)}
                        className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs focus:border-blue-600 focus:outline-none"
                      />
                    </label>
                  )}

                  {authError && (
                    <p className="text-xs text-red-600 dark:text-red-400">{authError}</p>
                  )}

                  <button
                    type="submit"
                    disabled={authBusy || !firebaseConfig}
                    className="inline-flex items-center gap-2 rounded-lg bg-blue-700 hover:bg-blue-800 disabled:opacity-50 px-4 py-2 text-xs font-medium text-white cursor-pointer"
                  >
                    {authBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <KeyRound className="h-3.5 w-3.5" />}
                    {authTab === 'signin'
                      ? 'Sign In to Cloud'
                      : authTab === 'register'
                        ? 'Create Cloud Admin'
                        : 'Send Reset Email'}
                  </button>
                </form>
              )}
            </div>
          )}

          {step === 10 && (
            <div className="space-y-4">
              <p>
                Register this terminal with a unique invoice prefix code so offline bills issued on
                different counters never collide when synced.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-xs font-medium">Device Name</span>
                  <input
                    type="text"
                    value={deviceName}
                    onChange={(e) => setDeviceName(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs focus:border-blue-600 focus:outline-none"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-medium">Invoice Prefix Code</span>
                  <input
                    type="text"
                    value={prefixCode}
                    maxLength={6}
                    onChange={(e) => setPrefixCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
                    placeholder="D01"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs font-mono uppercase focus:border-blue-600 focus:outline-none"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-medium">Assigned Shop</span>
                  <select
                    value={deviceShopId}
                    onChange={(e) => setDeviceShopId(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs focus:border-blue-600 focus:outline-none"
                  >
                    {shops.length === 0 ? (
                      <option value="all">All Shops</option>
                    ) : (
                      shops.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name} ({s.code})
                        </option>
                      ))
                    )}
                  </select>
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-medium">Offline Auth Max Days</span>
                  <input
                    type="number"
                    min={1}
                    max={30}
                    value={offlineDays}
                    onChange={(e) => setOfflineDays(Number(e.target.value) || 7)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs tabular-nums focus:border-blue-600 focus:outline-none"
                  />
                </label>
              </div>
              <p className="text-xs text-slate-500">
                Sample collision-safe series:{' '}
                <code className="font-mono text-slate-800 dark:text-slate-200">
                  TN-{prefixCode || 'D01'}/2026-27/0001
                </code>
              </p>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-slate-200 dark:border-slate-800 px-6 py-3.5 bg-slate-50/70 dark:bg-slate-900">
          <button
            type="button"
            onClick={onClose}
            className="text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
          >
            Stay in Local-Only Mode
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={step === 1}
              onClick={() => setStep((s) => Math.max(1, s - 1))}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 disabled:opacity-40 hover:bg-white dark:hover:bg-slate-800 cursor-pointer"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              Back
            </button>
            {step < TOTAL_STEPS ? (
              <button
                type="button"
                onClick={() => setStep((s) => Math.min(TOTAL_STEPS, s + 1))}
                className="inline-flex items-center gap-1 rounded-lg bg-blue-700 hover:bg-blue-800 px-3.5 py-1.5 text-xs font-medium text-white cursor-pointer"
              >
                Next
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            ) : (
              <button
                type="button"
                disabled={finishing}
                onClick={() => void handleFinish()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 px-4 py-1.5 text-xs font-medium text-white cursor-pointer"
              >
                {finishing && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Register Device &amp; Finish
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
