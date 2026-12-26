# TradeNova ERP — Firebase Setup & Cloud Sync Guide (Phase 8)

TradeNova ERP runs in **Local Only Mode** (IndexedDB) by default. You can optionally connect your own Firebase project at any time using either environment variables or the in-app **Cloud Sync → Firebase Setup Wizard**.

## 1. Create & Register a Firebase Project
1. Go to [Firebase Console](https://console.firebase.google.com/) and create a project.
2. Add a **Web App** (`</>`). Copy the public Web SDK config values (`apiKey`, `authDomain`, `projectId`, `storageBucket`, `messagingSenderId`, `appId`).
3. **Never** put service-account private keys or Firebase Admin credentials in frontend code or `VITE_*` variables.

## 2. Enable Required Services
- **Authentication**: Enable **Email/Password**. Enable email verification templates. Optionally configure TOTP MFA if your Firebase plan supports Identity Platform.
- **Cloud Firestore**: Create a database (Production mode). Choose a region closest to your business (e.g., `asia-south1` Mumbai).
- **Firebase Storage** *(optional for cloud disaster-recovery backups)*: Enable Storage in the same region.

## 3. Configure Environment Variables
Copy `.env.example` to `.env` and populate the public `VITE_FIREBASE_*` keys:

```env
VITE_FIREBASE_API_KEY="your-api-key"
VITE_FIREBASE_AUTH_DOMAIN="your-project.firebaseapp.com"
VITE_FIREBASE_PROJECT_ID="your-project-id"
VITE_FIREBASE_STORAGE_BUCKET="your-project.appspot.com"
VITE_FIREBASE_MESSAGING_SENDER_ID="123456789"
VITE_FIREBASE_APP_ID="1:123456789:web:abcdef"
VITE_FIREBASE_DATABASE_ID="(default)"
```

Alternatively, enter these values directly inside **Cloud Sync Center → Configure Firebase**.

## 4. Deploy Rules & Composite Indexes
Install Firebase CLI (`npm install -g firebase-tools`), sign in, and deploy from the project root:

```bash
firebase login
firebase use <your-project-id>
firebase deploy --only firestore:rules,firestore:indexes,storage
```

> **Note on Backups & Scheduler**: Scheduled backups triggered from the browser only execute while the TradeNova ERP tab/app is running. For unattended daily backups, deploy a Firebase Cloud Function with Cloud Scheduler (requires Blaze plan).

## 5. Run Local Emulator Suite (Testing)
```bash
firebase emulators:start
```
Set `VITE_FIREBASE_USE_EMULATORS="true"` in `.env` while testing locally against Auth (`9099`), Firestore (`8080`), and Storage (`9199`).

## 6. Security & Offline Notes
- Local PBKDF2 password hashes (`passwordHash`, `passwordSalt`) are **never** uploaded to Firestore.
- Finalized invoices, returns, payments, ledgers, stock movements, and journal entries are append-only/protected against destructive client-side edits in `firestore.rules`.
- Disconnected devices cannot enforce immediate remote revocation or globally serialized stock counts; overselling and concurrent conflicts are flagged in the **Conflict Resolution Center** for authorized review.
- Browser preview offline support preserves saved data in IndexedDB, though loading uncached JS/CSS assets after a hard reload without internet requires a PWA service worker or future Electron desktop build.
