import { initializeApp, deleteApp, type FirebaseApp } from 'firebase/app';
import {
  getAuth,
  connectAuthEmulator,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  signOut,
  onAuthStateChanged,
  updateProfile,
  type Auth,
  type User,
} from 'firebase/auth';
import {
  getFirestore,
  connectFirestoreEmulator,
  doc,
  setDoc,
  getDoc,
  getDocs,
  getDocFromServer,
  collection,
  query,
  limit,
  orderBy,
  serverTimestamp,
  type Firestore,
} from 'firebase/firestore';
import {
  getStorage,
  connectStorageEmulator,
  ref as storageRef,
  uploadString,
  getDownloadURL,
  type FirebaseStorage,
} from 'firebase/storage';
import type {
  CloudBackupMetadata,
  CloudUserIdentity,
  FirebaseClientConfig,
  RegisteredDevice,
  SyncOperationRecord,
} from '@/src/types/erp';
import { sanitizeRecordForCloud, validateFirebaseConfig } from './syncEngine';

const FIREBASE_CONFIG_STORAGE_KEY = 'tradenova_firebase_config_v1';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

let activeApp: FirebaseApp | null = null;
let activeAuth: Auth | null = null;
let activeDb: Firestore | null = null;
let activeStorage: FirebaseStorage | null = null;
let activeConfigKey: string | null = null;
let emulatorsConnected = false;

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: activeAuth?.currentUser?.uid ?? null,
      email: activeAuth?.currentUser?.email ?? null,
      emailVerified: activeAuth?.currentUser?.emailVerified ?? null,
      isAnonymous: activeAuth?.currentUser?.isAnonymous ?? null,
      tenantId: activeAuth?.currentUser?.tenantId ?? null,
      providerInfo:
        activeAuth?.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function loadEnvFirebaseConfig(): FirebaseClientConfig | null {
  try {
    const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {};
    const apiKey = env.VITE_FIREBASE_API_KEY?.trim() ?? '';
    const authDomain = env.VITE_FIREBASE_AUTH_DOMAIN?.trim() ?? '';
    const projectId = env.VITE_FIREBASE_PROJECT_ID?.trim() ?? '';
    const appId = env.VITE_FIREBASE_APP_ID?.trim() ?? '';
    if (!apiKey || !projectId || !authDomain || !appId) return null;
    const candidate: FirebaseClientConfig = {
      apiKey,
      authDomain,
      projectId,
      storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET?.trim() || '',
      messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID?.trim() || '',
      appId,
      databaseId: env.VITE_FIREBASE_DATABASE_ID?.trim() || '(default)',
      useEmulators: env.VITE_FIREBASE_USE_EMULATORS === 'true',
    };
    return validateFirebaseConfig(candidate).valid ? candidate : null;
  } catch {
    return null;
  }
}

export function loadStoredFirebaseConfig(): FirebaseClientConfig | null {
  if (typeof window === 'undefined') return loadEnvFirebaseConfig();
  try {
    const raw = window.localStorage.getItem(FIREBASE_CONFIG_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as FirebaseClientConfig;
      if (validateFirebaseConfig(parsed).valid) return parsed;
    }
  } catch {
    // Ignore storage read issues and fall back to Local Only Mode
  }
  return loadEnvFirebaseConfig();
}

export function persistFirebaseConfig(config: FirebaseClientConfig): void {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(FIREBASE_CONFIG_STORAGE_KEY, JSON.stringify(config));
}

export function removeStoredFirebaseConfig(): void {
  if (typeof window === 'undefined') return;
  window.localStorage.removeItem(FIREBASE_CONFIG_STORAGE_KEY);
}

export function getFirebaseInstances(config: FirebaseClientConfig | null): {
  app: FirebaseApp;
  auth: Auth;
  db: Firestore;
  storage: FirebaseStorage | null;
} | null {
  if (!config) return null;
  const validation = validateFirebaseConfig(config);
  if (!validation.valid) return null;

  const key = `${config.projectId}__${config.appId}__${config.databaseId || '(default)'}__${config.useEmulators ? 'emu' : 'prod'}`;
  if (activeApp && activeAuth && activeDb && activeConfigKey === key) {
    return { app: activeApp, auth: activeAuth, db: activeDb, storage: activeStorage };
  }

  try {
    if (activeApp) {
      void deleteApp(activeApp).catch(() => {});
    }
    const app = initializeApp(
      {
        apiKey: config.apiKey,
        authDomain: config.authDomain,
        projectId: config.projectId,
        storageBucket: config.storageBucket || undefined,
        messagingSenderId: config.messagingSenderId || undefined,
        appId: config.appId,
      },
      `tradenova_${Date.now().toString(36)}`
    );
    const auth = getAuth(app);
    const db =
      config.databaseId && config.databaseId !== '(default)'
        ? getFirestore(app, config.databaseId)
        : getFirestore(app);
    const storage = config.storageBucket ? getStorage(app) : null;

    if (config.useEmulators && !emulatorsConnected && typeof window !== 'undefined') {
      try {
        connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
        connectFirestoreEmulator(db, '127.0.0.1', 8080);
        if (storage) connectStorageEmulator(storage, '127.0.0.1', 9199);
        emulatorsConnected = true;
      } catch {
        // Already connected
      }
    }

    activeApp = app;
    activeAuth = auth;
    activeDb = db;
    activeStorage = storage;
    activeConfigKey = key;
    return { app, auth, db, storage };
  } catch (err) {
    console.warn('Firebase initialization skipped:', err);
    return null;
  }
}

export async function disconnectFirebaseClient(): Promise<void> {
  if (activeAuth) {
    try {
      await signOut(activeAuth);
    } catch {
      // Ignore sign-out errors when offline
    }
  }
  if (activeApp) {
    try {
      await deleteApp(activeApp);
    } catch {
      // Ignore
    }
  }
  activeApp = null;
  activeAuth = null;
  activeDb = null;
  activeStorage = null;
  activeConfigKey = null;
  emulatorsConnected = false;
}

export async function testFirebaseConnection(
  config: FirebaseClientConfig
): Promise<{ ok: boolean; message: string; latencyMs: number }> {
  const validation = validateFirebaseConfig(config);
  if (!validation.valid) {
    return { ok: false, message: validation.errors.join(' '), latencyMs: 0 };
  }
  const inst = getFirebaseInstances(config);
  if (!inst) {
    return { ok: false, message: 'Firebase SDK could not initialize with these settings.', latencyMs: 0 };
  }
  const start = Date.now();
  try {
    await getDocFromServer(doc(inst.db, 'test', 'connection'));
    return { ok: true, message: 'Connected to Cloud Firestore successfully.', latencyMs: Date.now() - start };
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (msg.includes('permission') || msg.includes('Missing or insufficient')) {
      return {
        ok: true,
        message: 'Reachable! Sign in with a verified Firebase account to satisfy Firestore security rules.',
        latencyMs: Date.now() - start,
      };
    }
    if (msg.includes('the client is offline')) {
      return {
        ok: false,
        message: 'Client appears offline or Firebase configuration is unreachable. Verify project ID and network.',
        latencyMs: Date.now() - start,
      };
    }
    return { ok: false, message: msg, latencyMs: Date.now() - start };
  }
}

function mapFirebaseUser(user: User): CloudUserIdentity {
  return {
    uid: user.uid,
    email: user.email ?? '',
    displayName: user.displayName ?? user.email?.split('@')[0] ?? 'User',
    emailVerified: user.emailVerified,
  };
}

export function subscribeCloudAuth(
  config: FirebaseClientConfig | null,
  cb: (user: CloudUserIdentity | null) => void
): () => void {
  const inst = getFirebaseInstances(config);
  if (!inst) {
    cb(null);
    return () => {};
  }
  return onAuthStateChanged(inst.auth, (user) => {
    cb(user ? mapFirebaseUser(user) : null);
  });
}

export async function signInCloudUser(
  config: FirebaseClientConfig,
  email: string,
  password: string
): Promise<CloudUserIdentity> {
  const inst = getFirebaseInstances(config);
  if (!inst) throw new Error('Firebase is not configured or configuration is invalid.');
  const cred = await signInWithEmailAndPassword(inst.auth, email.trim(), password);
  return mapFirebaseUser(cred.user);
}

export async function registerCloudAdminUser(
  config: FirebaseClientConfig,
  params: { email: string; password: string; fullName: string }
): Promise<CloudUserIdentity> {
  const inst = getFirebaseInstances(config);
  if (!inst) throw new Error('Firebase is not configured or configuration is invalid.');
  const cred = await createUserWithEmailAndPassword(inst.auth, params.email.trim(), params.password);
  if (params.fullName.trim()) {
    await updateProfile(cred.user, { displayName: params.fullName.trim() });
  }
  await sendEmailVerification(cred.user);
  return mapFirebaseUser(cred.user);
}

export async function sendCloudEmailVerificationForCurrent(config: FirebaseClientConfig): Promise<void> {
  const inst = getFirebaseInstances(config);
  if (!inst || !inst.auth.currentUser) throw new Error('Sign in to your cloud account first.');
  await sendEmailVerification(inst.auth.currentUser);
}

export async function sendCloudPasswordResetMail(config: FirebaseClientConfig, email: string): Promise<void> {
  const inst = getFirebaseInstances(config);
  if (!inst) throw new Error('Firebase is not configured.');
  await sendPasswordResetEmail(inst.auth, email.trim());
}

export async function signOutCloudUser(config: FirebaseClientConfig | null): Promise<void> {
  const inst = getFirebaseInstances(config);
  if (inst) {
    await signOut(inst.auth);
  }
}

export async function pushSyncOperationToFirestore(
  config: FirebaseClientConfig,
  op: SyncOperationRecord
): Promise<void> {
  const inst = getFirebaseInstances(config);
  if (!inst || !inst.auth.currentUser) {
    throw new Error('Not authenticated with Firebase. Operation remains safely queued locally.');
  }

  const collectionPath = `businesses/${op.businessId}/${op.entityType}`;
  const docPath = `${collectionPath}/${op.recordId}`;
  try {
    const rawPayload = op.payloadJson ? (JSON.parse(op.payloadJson) as Record<string, unknown>) : {};
    const sanitized = sanitizeRecordForCloud(op.entityType, rawPayload);
    await setDoc(
      doc(inst.db, collectionPath, op.recordId),
      {
        ...sanitized,
        id: op.recordId,
        businessId: op.businessId,
        shopId: op.shopId,
        recordVersion: op.recordVersion,
        idempotencyKey: op.idempotencyKey,
        lastSyncedByDeviceId: op.deviceId,
        lastSyncedByUid: inst.auth.currentUser.uid,
        serverUpdatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, docPath);
  }
}

export async function pullRecentRemoteChanges(
  config: FirebaseClientConfig,
  businessId: string,
  entityCollection: string,
  maxDocs = 50
): Promise<Record<string, unknown>[]> {
  const inst = getFirebaseInstances(config);
  if (!inst || !inst.auth.currentUser) return [];
  const path = `businesses/${businessId}/${entityCollection}`;
  try {
    const q = query(collection(inst.db, path), orderBy('updatedAt', 'desc'), limit(maxDocs));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function syncDeviceRecordToCloud(
  config: FirebaseClientConfig,
  device: RegisteredDevice
): Promise<void> {
  const inst = getFirebaseInstances(config);
  if (!inst || !inst.auth.currentUser) return;
  const path = `businesses/${device.businessId}/devices/${device.deviceId}`;
  try {
    await setDoc(
      doc(inst.db, `businesses/${device.businessId}/devices`, device.deviceId),
      {
        ...device,
        isCurrentDevice: undefined,
        serverUpdatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function uploadCloudBackupToStorage(
  config: FirebaseClientConfig,
  metadata: CloudBackupMetadata,
  jsonText: string
): Promise<string> {
  const inst = getFirebaseInstances(config);
  if (!inst || !inst.auth.currentUser) {
    throw new Error('Sign in with a verified Firebase account to upload cloud backups.');
  }
  if (!inst.storage) {
    throw new Error('Firebase Storage Bucket is not configured. Backup was saved locally as a snapshot.');
  }

  const fileRef = storageRef(inst.storage, metadata.storagePath);
  await uploadString(fileRef, jsonText, 'raw', { contentType: 'application/json' });
  const downloadUrl = await getDownloadURL(fileRef);

  const metaPath = `businesses/${metadata.businessId}/backups/${metadata.id}`;
  try {
    const cleanMeta = { ...metadata };
    delete cleanMeta.snapshotJson;
    await setDoc(doc(inst.db, `businesses/${metadata.businessId}/backups`, metadata.id), {
      ...cleanMeta,
      createdByUid: inst.auth.currentUser.uid,
      serverCreatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, metaPath);
  }

  return downloadUrl;
}

export async function fetchCloudDoc(
  config: FirebaseClientConfig,
  pathSegments: string
): Promise<Record<string, unknown> | null> {
  const inst = getFirebaseInstances(config);
  if (!inst || !inst.auth.currentUser) return null;
  try {
    const snap = await getDoc(doc(inst.db, pathSegments));
    return snap.exists() ? (snap.data() as Record<string, unknown>) : null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, pathSegments);
  }
}
