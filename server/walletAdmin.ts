import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  applicationDefault,
  cert,
  getApp,
  getApps,
  initializeApp,
  type AppOptions,
  type ServiceAccount,
} from 'firebase-admin/app';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
import {
  FieldValue,
  getFirestore as getAdminFirestore,
  type Transaction,
} from 'firebase-admin/firestore';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const INITIAL_WELCOME_XOF = 500;
export const AFFILIATE_REFERRER_BONUS_XOF = 300;
export const AFFILIATE_REFEREE_BONUS_XOF = 200;
export const AFFILIATE_MIN_QUALIFY_DEPOSIT_XOF = 1000;
export const AFFILIATE_DEPOSIT_COMMISSION_RATE = 0.05;
export const AFFILIATE_MIN_TRANSFER_XOF = 500;
export const INITIAL_ADMIN_EMAIL = 'utofkaya@gmail.com';

interface FirebaseAppletConfig {
  projectId?: string;
  apiKey?: string;
  firestoreDatabaseId?: string;
}

function loadFirebaseAppletConfig(): FirebaseAppletConfig {
  try {
    const cfgPath = path.resolve(__dirname, '..', 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      return JSON.parse(fs.readFileSync(cfgPath, 'utf-8')) as FirebaseAppletConfig;
    }
  } catch {
    // Ignore read error
  }
  return {};
}

function stripWrappingQuotes(raw: string | undefined): string {
  let val = (raw || '').trim();
  if (
    val.length >= 2 &&
    ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'")))
  ) {
    val = val.slice(1, -1).trim();
  }
  return val;
}

const cfg = loadFirebaseAppletConfig();
// Strictly lock all server Firebase operations to the configured Afroface project.
export const firebaseProjectId = (cfg.projectId || 'afroface-a2a9b').trim();
export const firebaseWebApiKey = (cfg.apiKey || '').trim();
export const firestoreDatabaseId = (
  cfg.firestoreDatabaseId ||
  stripWrappingQuotes(process.env.FIREBASE_DATABASE_ID) ||
  ''
).trim();

const rawEnvProjectId = stripWrappingQuotes(process.env.FIREBASE_PROJECT_ID);
export const hasEnvProjectIdMismatch = Boolean(
  rawEnvProjectId && rawEnvProjectId !== firebaseProjectId
);

export type FirebaseCredentialsSource =
  | 'service_account_json'
  | 'service_account_file'
  | 'application_default';

export type FirebaseCredentialsParseStatus =
  | 'valid_json'
  | 'valid_file'
  | 'invalid_json'
  | 'wrong_project'
  | 'missing_file'
  | 'none';

const rawCredsEnv = stripWrappingQuotes(process.env.GOOGLE_APPLICATION_CREDENTIALS);
export const hasGoogleCredentialsEnv = Boolean(rawCredsEnv);

function tryParseServiceAccountJson(input: string): (ServiceAccount & {
  project_id?: string;
  private_key?: string;
  client_email?: string;
}) | null {
  const candidates: string[] = [input];

  // Attempt base64 decode if it doesn't look like raw JSON
  if (!input.startsWith('{') && !input.includes('/') && input.length > 64) {
    try {
      const decoded = Buffer.from(input, 'base64').toString('utf8').trim();
      if (decoded.startsWith('{')) candidates.push(decoded);
    } catch {
      // Ignore invalid base64
    }
  }

  for (const candidate of candidates) {
    try {
      let parsed: unknown = JSON.parse(candidate);
      // Handle double-stringified JSON pasted into Secrets Manager
      if (typeof parsed === 'string') {
        parsed = JSON.parse(parsed);
      }
      if (parsed && typeof parsed === 'object') {
        const obj = parsed as Record<string, unknown>;
        const privateKeyRaw =
          typeof obj.private_key === 'string'
            ? obj.private_key.replace(/\\n/g, '\n')
            : typeof obj.privateKey === 'string'
            ? obj.privateKey.replace(/\\n/g, '\n')
            : '';
        const clientEmail =
          typeof obj.client_email === 'string'
            ? obj.client_email.trim()
            : typeof obj.clientEmail === 'string'
            ? obj.clientEmail.trim()
            : '';
        const projectId =
          typeof obj.project_id === 'string'
            ? obj.project_id.trim()
            : typeof obj.projectId === 'string'
            ? obj.projectId.trim()
            : '';
        if (privateKeyRaw && clientEmail) {
          return {
            projectId: projectId || undefined,
            project_id: projectId || undefined,
            clientEmail,
            client_email: clientEmail,
            privateKey: privateKeyRaw,
            private_key: privateKeyRaw,
          };
        }
      }
    } catch {
      // Try next candidate
    }
  }
  return null;
}

function resolveAdminInit(): {
  options: AppOptions;
  source: FirebaseCredentialsSource;
  parseStatus: FirebaseCredentialsParseStatus;
  serviceAccountProjectId: string | null;
} {
  // Always pin Admin SDK strictly to afroface-a2a9b
  const options: AppOptions = { projectId: firebaseProjectId };

  // Case 1: Inline, double-stringified, or base64 service-account JSON pasted into Secrets manager
  if (rawCredsEnv) {
    const parsed = tryParseServiceAccountJson(rawCredsEnv);
    if (parsed) {
      if (parsed.project_id && parsed.project_id !== firebaseProjectId) {
        return {
          options,
          source: 'application_default',
          parseStatus: 'wrong_project',
          serviceAccountProjectId: parsed.project_id,
        };
      }
      options.credential = cert(parsed);
      return {
        options,
        source: 'service_account_json',
        parseStatus: 'valid_json',
        serviceAccountProjectId: parsed.project_id || firebaseProjectId,
      };
    }

    // Case 2: Path to an existing JSON credentials file
    if (!rawCredsEnv.startsWith('{') && fs.existsSync(rawCredsEnv)) {
      try {
        const fileContent = fs.readFileSync(rawCredsEnv, 'utf8').trim();
        const fileParsed = tryParseServiceAccountJson(fileContent);
        if (fileParsed) {
          if (fileParsed.project_id && fileParsed.project_id !== firebaseProjectId) {
            return {
              options,
              source: 'application_default',
              parseStatus: 'wrong_project',
              serviceAccountProjectId: fileParsed.project_id,
            };
          }
          options.credential = cert(fileParsed);
          return {
            options,
            source: 'service_account_file',
            parseStatus: 'valid_file',
            serviceAccountProjectId: fileParsed.project_id || firebaseProjectId,
          };
        }
        options.credential = applicationDefault();
        return {
          options,
          source: 'service_account_file',
          parseStatus: 'valid_file',
          serviceAccountProjectId: null,
        };
      } catch {
        return {
          options,
          source: 'application_default',
          parseStatus: 'invalid_json',
          serviceAccountProjectId: null,
        };
      }
    }

    return {
      options,
      source: 'application_default',
      parseStatus: rawCredsEnv.startsWith('{') ? 'invalid_json' : 'missing_file',
      serviceAccountProjectId: null,
    };
  }

  // Case 3: Workload Identity / Application Default Credentials (still pinned to afroface-a2a9b)
  return {
    options,
    source: 'application_default',
    parseStatus: 'none',
    serviceAccountProjectId: null,
  };
}

const resolvedInit = resolveAdminInit();
export const firebaseCredentialsSource: FirebaseCredentialsSource = resolvedInit.source;
export const firebaseCredentialsParseStatus: FirebaseCredentialsParseStatus = resolvedInit.parseStatus;
export const firebaseServiceAccountProjectId: string | null = resolvedInit.serviceAccountProjectId;

const adminApp = getApps().length ? getApp() : initializeApp(resolvedInit.options);

export const adminAuth = getAdminAuth(adminApp);
export const adminDb =
  firestoreDatabaseId && firestoreDatabaseId !== '(default)'
    ? getAdminFirestore(adminApp, firestoreDatabaseId)
    : getAdminFirestore(adminApp);

export const serverNow = () => FieldValue.serverTimestamp();

/**
 * Creates a Firebase Auth user directly on afroface-a2a9b using the project's
 * public Web API key (never calls the Cloud Run host project's Identity Toolkit).
 */
export async function signUpUserOnAfrofaceRest(params: {
  email: string;
  password: string;
  displayName?: string;
}): Promise<{ uid: string; email: string }> {
  if (!firebaseWebApiKey) {
    throw new Error(`Clé Web Firebase manquante pour ${firebaseProjectId}.`);
  }
  const signUpRes = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${encodeURIComponent(firebaseWebApiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: params.email,
        password: params.password,
        returnSecureToken: true,
      }),
    }
  );
  const signUpData = (await signUpRes.json().catch(() => ({}))) as {
    localId?: string;
    email?: string;
    idToken?: string;
    error?: { message?: string };
  };
  if (!signUpRes.ok || !signUpData.localId) {
    const code = String(signUpData.error?.message || '').toUpperCase();
    if (code.includes('OPERATION_NOT_ALLOWED')) {
      throw new Error(
        `Activez le fournisseur Email/Mot de passe dans Firebase Authentication sur le projet ${firebaseProjectId}.`
      );
    }
    if (code.includes('EMAIL_EXISTS')) {
      throw new Error('Identifiant déjà attribué, veuillez réessayer.');
    }
    if (code.includes('WEAK_PASSWORD')) {
      throw new Error('Mot de passe généré trop faible, veuillez réessayer.');
    }
    throw new Error(`Création du compte impossible sur ${firebaseProjectId}.`);
  }

  if (params.displayName && signUpData.idToken) {
    // Best-effort profile displayName update on afroface-a2a9b
    await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:update?key=${encodeURIComponent(firebaseWebApiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          idToken: signUpData.idToken,
          displayName: params.displayName.slice(0, 60),
          returnSecureToken: false,
        }),
      }
    ).catch(() => {
      // Non-blocking
    });
  }

  return {
    uid: signUpData.localId,
    email: signUpData.email || params.email,
  };
}

/**
 * Triggers Firebase Authentication's built-in password reset email directly
 * on afroface-a2a9b (never touches or stores any plaintext password).
 */
export async function sendPasswordResetEmailOnAfrofaceRest(email: string): Promise<void> {
  if (!firebaseWebApiKey) {
    throw new Error(`Clé Web Firebase manquante pour ${firebaseProjectId}.`);
  }
  const cleanEmail = email.trim().toLowerCase();
  const res = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:sendOobCode?key=${encodeURIComponent(firebaseWebApiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        requestType: 'PASSWORD_RESET',
        email: cleanEmail,
      }),
    }
  );
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
    const code = String(data.error?.message || '').toUpperCase();
    if (code.includes('TOO_MANY_ATTEMPTS')) {
      throw new Error('Trop de demandes d’email. Veuillez patienter avant de réessayer.');
    }
    throw new Error(`Impossible d’envoyer l’email de réinitialisation sur ${firebaseProjectId}.`);
  }
}

export function isPermissionDeniedError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: unknown; message?: unknown };
  const code = e.code;
  const msg = String(e.message || '');
  return (
    code === 7 ||
    code === 'permission-denied' ||
    code === 'PERMISSION_DENIED' ||
    msg.includes('PERMISSION_DENIED') ||
    msg.includes('Missing or insufficient permissions')
  );
}

export function isIdentityToolkitDisabledError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: unknown; message?: unknown };
  const code = String(e.code || '');
  const msg = String(e.message || '');
  return (
    /identitytoolkit\.googleapis\.com/i.test(msg) ||
    /Identity Toolkit API/i.test(msg) ||
    /SERVICE_DISABLED/i.test(msg) ||
    code === 'auth/insufficient-permission' ||
    (code === 'auth/internal-error' && /identitytoolkit|disabled|permission/i.test(msg)) ||
    /iam\.serviceAccounts\.signBlob/i.test(msg) ||
    /CONFIGURATION_NOT_FOUND/i.test(msg)
  );
}

export function extractDisabledProjectId(err: unknown): string | null {
  const msg = err instanceof Error ? err.message : String(err || '');
  const match = msg.match(/project[= ](\d{6,}|[a-z][a-z0-9-]{4,})/i);
  return match ? match[1] : null;
}

export function isSyntheticPlayerEmail(email: string | undefined): boolean {
  if (!email) return false;
  return /^(id-\d+|rf-[a-z0-9]{6})@id\.rondedesfruits\.app$/i.test(email.trim());
}

export function extractPlayerIdFromSyntheticEmail(email: string | undefined): string | null {
  if (!email) return null;
  const trimmed = email.trim().toLowerCase();
  const numMatch = trimmed.match(/^id-(\d+)@id\.rondedesfruits\.app$/);
  if (numMatch) return numMatch[1];
  const legacyMatch = trimmed.match(/^rf-([a-z0-9]{6})@id\.rondedesfruits\.app$/);
  if (legacyMatch) return `RF-${legacyMatch[1].toUpperCase()}`;
  return null;
}

export function generateId(prefix: string): string {
  return `${prefix}-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

export function generateReferralCode(uid: string): string {
  const clean = uid.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const base = clean.slice(0, 5).padEnd(5, 'X');
  let hash = 0;
  for (let i = 0; i < uid.length; i++) {
    hash = (hash * 31 + uid.charCodeAt(i)) % 46656;
  }
  return `${base}${hash.toString(36).toUpperCase().padStart(3, '0')}`.slice(0, 8);
}

export function generateSecureOtp6(): string {
  return String(crypto.randomInt(100000, 1000000));
}

export function maskLabel(name: string): string {
  const clean = (name || 'Joueur').trim().slice(0, 60);
  const parts = clean.split(/\s+/);
  if (parts.length > 1) {
    return `${parts[0]} ${parts[1][0]}.`.slice(0, 60);
  }
  return clean.slice(0, 24);
}

export function normalizeReferralCode(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
}

export async function isUserAdmin(
  uid: string,
  email?: string,
  emailVerified?: boolean
): Promise<boolean> {
  if (!emailVerified || isSyntheticPlayerEmail(email)) return false;
  if (email && email.toLowerCase() === INITIAL_ADMIN_EMAIL.toLowerCase()) {
    return true;
  }
  const adminSnap = await adminDb.collection('admins').doc(uid).get();
  return adminSnap.exists;
}

export interface AffiliateSettingsOverrides {
  referrerBonusXof?: number;
  refereeBonusXof?: number;
  depositCommissionRate?: number;
}

export async function applyAffiliateRewardsInTransaction(
  t: Transaction,
  params: {
    referredUid: string;
    referredLabel: string;
    referrerUid: string;
    depositAmountXof: number;
    isFirstQualified: boolean;
    overrides?: AffiliateSettingsOverrides;
  }
): Promise<void> {
  const { referredUid, referredLabel, referrerUid, depositAmountXof, isFirstQualified, overrides } = params;
  if (!referrerUid || referrerUid === referredUid) return;

  const commRate =
    typeof overrides?.depositCommissionRate === 'number' &&
    overrides.depositCommissionRate >= 0 &&
    overrides.depositCommissionRate <= 0.25
      ? overrides.depositCommissionRate
      : AFFILIATE_DEPOSIT_COMMISSION_RATE;
  const referrerBonusAmt =
    typeof overrides?.referrerBonusXof === 'number' && overrides.referrerBonusXof >= 0
      ? Math.floor(overrides.referrerBonusXof)
      : AFFILIATE_REFERRER_BONUS_XOF;

  const commission = Math.floor(depositAmountXof * commRate);
  const referrerBonus = isFirstQualified ? referrerBonusAmt : 0;
  const totalForReferrer = commission + referrerBonus;
  if (totalForReferrer <= 0) return;

  const refDocRef = adminDb.collection('referrals').doc(referredUid);
  const referrerRef = adminDb.collection('users').doc(referrerUid);
  const [refSnap, referrerSnap] = await Promise.all([t.get(refDocRef), t.get(referrerRef)]);
  if (!refSnap.exists || !referrerSnap.exists) return;

  const existingRef = refSnap.data() || {};
  t.update(refDocRef, {
    qualified: isFirstQualified || Boolean(existingRef.qualified),
    firstDepositXof: isFirstQualified
      ? depositAmountXof
      : Number(existingRef.firstDepositXof || 0),
    bonusPaidXof: FieldValue.increment(referrerBonus),
    commissionEarnedXof: FieldValue.increment(commission),
    updatedAt: serverNow(),
  });

  t.update(referrerRef, {
    affiliateBalanceXof: FieldValue.increment(totalForReferrer),
    totalAffiliateEarnedXof: FieldValue.increment(totalForReferrer),
    totalReferrals: isFirstQualified ? FieldValue.increment(1) : FieldValue.increment(0),
    updatedAt: serverNow(),
  });

  if (referrerBonus > 0) {
    const bonusTxId = generateId('AFF-B');
    t.set(adminDb.collection('transactions').doc(bonusTxId), {
      txId: bonusTxId,
      userId: referrerUid,
      userLabel: maskLabel(referredLabel),
      type: 'affiliate_bonus',
      amountXof: referrerBonus,
      feeXof: 0,
      currency: 'XOF',
      status: 'completed',
      provider: 'system',
      network: '',
      country: '',
      phone: '',
      agentUid: '',
      otpCode: '',
      providerRef: referredUid,
      note: `Bonus parrainage (1er dépôt de ${maskLabel(referredLabel)})`,
      sandbox: false,
      createdAt: serverNow(),
      updatedAt: serverNow(),
    });
  }

  if (commission > 0) {
    const commTxId = generateId('AFF-C');
    const pctLabel = Math.round(commRate * 1000) / 10;
    t.set(adminDb.collection('transactions').doc(commTxId), {
      txId: commTxId,
      userId: referrerUid,
      userLabel: maskLabel(referredLabel),
      type: 'affiliate_commission',
      amountXof: commission,
      feeXof: 0,
      currency: 'XOF',
      status: 'completed',
      provider: 'system',
      network: '',
      country: '',
      phone: '',
      agentUid: '',
      otpCode: '',
      providerRef: referredUid,
      note: `Commission ${pctLabel}% dépôt ${depositAmountXof.toLocaleString('fr-FR')} XOF`,
      sandbox: false,
      createdAt: serverNow(),
      updatedAt: serverNow(),
    });
  }
}

export async function creditCompletedDepositInTransaction(
  t: Transaction,
  params: {
    userId: string;
    depositAmountXof: number;
    overrides?: AffiliateSettingsOverrides;
  }
): Promise<{ bonusAwarded: number; newBalanceXof: number }> {
  const userRef = adminDb.collection('users').doc(params.userId);
  const userSnap = await t.get(userRef);
  if (!userSnap.exists) {
    throw new Error('Compte utilisateur introuvable.');
  }
  const userData = userSnap.data() || {};
  const referredByUid = String(userData.referredByUid || '');
  const firstDepositRewarded = Boolean(userData.firstDepositRewarded);
  const displayName = String(userData.displayName || 'Joueur');
  const currentBalance = Number(userData.balanceXof || 0);

  const shouldQualify =
    Boolean(referredByUid) &&
    !firstDepositRewarded &&
    params.depositAmountXof >= AFFILIATE_MIN_QUALIFY_DEPOSIT_XOF;

  const refereeBonusAmt =
    typeof params.overrides?.refereeBonusXof === 'number' && params.overrides.refereeBonusXof >= 0
      ? Math.floor(params.overrides.refereeBonusXof)
      : AFFILIATE_REFEREE_BONUS_XOF;

  const bonusAwarded = shouldQualify ? refereeBonusAmt : 0;

  if (referredByUid) {
    await applyAffiliateRewardsInTransaction(t, {
      referredUid: params.userId,
      referredLabel: displayName,
      referrerUid: referredByUid,
      depositAmountXof: params.depositAmountXof,
      isFirstQualified: shouldQualify,
      overrides: params.overrides,
    });
  }

  t.update(userRef, {
    balanceXof: FieldValue.increment(params.depositAmountXof + bonusAwarded),
    totalDepositedXof: FieldValue.increment(params.depositAmountXof),
    firstDepositRewarded: firstDepositRewarded || shouldQualify,
    updatedAt: serverNow(),
  });

  if (bonusAwarded > 0) {
    const refereeTxId = generateId('AFF-R');
    t.set(adminDb.collection('transactions').doc(refereeTxId), {
      txId: refereeTxId,
      userId: params.userId,
      userLabel: displayName,
      type: 'affiliate_bonus',
      amountXof: bonusAwarded,
      feeXof: 0,
      currency: 'XOF',
      status: 'completed',
      provider: 'system',
      network: '',
      country: '',
      phone: '',
      agentUid: '',
      otpCode: '',
      providerRef: referredByUid,
      note: 'Bonus filleul (1er dépôt qualifié)',
      sandbox: false,
      createdAt: serverNow(),
      updatedAt: serverNow(),
    });
  }

  return {
    bonusAwarded,
    newBalanceXof: currentBalance + params.depositAmountXof + bonusAwarded,
  };
}
