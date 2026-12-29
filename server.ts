import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import { FieldValue } from 'firebase-admin/firestore';
import { REAL_MONEY_ENABLED, getReleaseGateSummary } from './server/config/featureFlags';
import { financialFeatureGate } from './server/middleware/financialFeatureGate';
import { drawSecureTargetSlot, SYMBOL_MULTIPLIERS, TRACK_ORDER } from './server/game/engine';
import { createServer as createViteServer } from 'vite';
import {
  AFFILIATE_MIN_TRANSFER_XOF,
  INITIAL_ADMIN_EMAIL,
  INITIAL_WELCOME_XOF,
  adminAuth,
  adminDb,
  creditCompletedDepositInTransaction,
  extractDisabledProjectId,
  extractPlayerIdFromSyntheticEmail,
  firebaseCredentialsParseStatus,
  firebaseCredentialsSource,
  firebaseProjectId,
  firebaseServiceAccountProjectId,
  firebaseWebApiKey,
  firestoreDatabaseId,
  generateId,
  generateReferralCode,
  generateSecureOtp6,
  hasEnvProjectIdMismatch,
  hasGoogleCredentialsEnv,
  isIdentityToolkitDisabledError,
  isPermissionDeniedError,
  isSyntheticPlayerEmail,
  isUserAdmin,
  maskLabel,
  normalizeReferralCode,
  sendPasswordResetEmailOnAfrofaceRest,
  serverNow,
  signUpUserOnAfrofaceRest,
} from './server/walletAdmin';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

function normalizeSecretValue(raw: string | undefined): string {
  let val = (raw || '').trim();
  if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
    val = val.slice(1, -1).trim();
  }
  return val;
}

function normalizeSasPayApiKey(raw: string | undefined): string {
  let val = normalizeSecretValue(raw);
  if (val.startsWith('SASPAY_API_KEY=')) {
    val = normalizeSecretValue(val.slice('SASPAY_API_KEY='.length));
  }
  if (/^bearer\s+/i.test(val)) {
    val = val.replace(/^bearer\s+/i, '').trim();
  }
  return val;
}

function classifySasPayKeyFormat(key: string): 'missing' | 'placeholder' | 'sk_test' | 'sk_live' | 'invalid_format' {
  if (!key) return 'missing';
  if (/collez|your_|example|placeholder/i.test(key)) return 'placeholder';
  if (key.startsWith('sk_test_')) return 'sk_test';
  if (key.startsWith('sk_live_')) return 'sk_live';
  return 'invalid_format';
}

// SasPay server-side credentials (NEVER sent to frontend)
const SASPAY_API_KEY = normalizeSasPayApiKey(process.env.SASPAY_API_KEY);
const SASPAY_WEBHOOK_SECRET = normalizeSecretValue(process.env.SASPAY_WEBHOOK_SECRET);
const SASPAY_RAW_BASE_URL = normalizeSecretValue(process.env.SASPAY_API_BASE_URL).replace(/\/+$/, '');
const SASPAY_MODE = (
  SASPAY_API_KEY.startsWith('sk_live_')
    ? 'live'
    : SASPAY_API_KEY.startsWith('sk_test_')
    ? 'sandbox'
    : normalizeSecretValue(process.env.SASPAY_MODE) || 'sandbox'
).toLowerCase();

// Official SasPay docs: Live and Sandbox use completely separate databases and keys.
// sk_test_... ONLY works on https://sandbox-api.saspay.me/api/v1
// sk_live_... ONLY works on https://api.saspay.me/api/v1
const SASPAY_API_BASE_URL = (() => {
  if (SASPAY_API_KEY.startsWith('sk_test_')) {
    return 'https://sandbox-api.saspay.me/api/v1';
  }
  if (SASPAY_API_KEY.startsWith('sk_live_')) {
    return 'https://api.saspay.me/api/v1';
  }
  return SASPAY_RAW_BASE_URL || (SASPAY_MODE === 'live' ? 'https://api.saspay.me/api/v1' : 'https://sandbox-api.saspay.me/api/v1');
})();

const ALLOWED_NETWORKS = new Set([
  'orange_bf', 'moov_bf',
  'orange_ci', 'mtn_ci', 'moov_ci', 'wave_ci',
  'orange_sn', 'wave_sn',
  'mtn_bj', 'moov_bj',
  'moov_tg', 'mixx_tg',
  'orange_ml', 'moov_ml',
]);

const ALLOWED_COUNTRIES = new Set(['BF', 'CI', 'SN', 'BJ', 'TG', 'ML']);

interface AuthenticatedRequest extends Request {
  rawBody?: Buffer;
  authUid?: string;
  authEmail?: string;
  authEmailVerified?: boolean;
  authName?: string;
}

interface VerifiedWebhookEvent {
  id: string;
  event: string;
  reference: string;
  status: string;
  receivedAt: string;
}
const verifiedWebhookEvents: VerifiedWebhookEvent[] = [];

// ---------------------------------------------------------------------------
// Hot-reloadable Platform Settings (cached 15s from Firestore platformSettings/global)
// ---------------------------------------------------------------------------
interface PlatformSettings {
  realMoneyEnabled: boolean;
  minDepositXof: number;
  maxDepositXof: number;
  dailyDepositLimitXof: number;
  minWithdrawXof: number;
  maxWithdrawXof: number;
  dailyWithdrawLimitXof: number;
  manualApprovalThresholdXof: number;
  minBetXof: number;
  maxBetXof: number;
  agentCommissionPercent: number;
  referralSponsorBonusXof: number;
  referralFriendBonusXof: number;
  referralDepositCommissionPercent: number;
  updatedAt?: string | null;
  updatedBy?: string | null;
}

const DEFAULT_PLATFORM_SETTINGS: PlatformSettings = {
  realMoneyEnabled: REAL_MONEY_ENABLED,
  minDepositXof: 500,
  maxDepositXof: 1_000_000,
  dailyDepositLimitXof: 0,
  minWithdrawXof: 1_000,
  maxWithdrawXof: 500_000,
  dailyWithdrawLimitXof: 0,
  manualApprovalThresholdXof: 100_000,
  minBetXof: 10,
  maxBetXof: 100_000,
  agentCommissionPercent: 2,
  referralSponsorBonusXof: 300,
  referralFriendBonusXof: 200,
  referralDepositCommissionPercent: 5,
  updatedAt: null,
  updatedBy: null,
};

let cachedSettings: { value: PlatformSettings; expiresAt: number } | null = null;

function clampInt(raw: unknown, fallback: number, min: number, max: number): number {
  const n = Math.floor(Number(raw));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function clampFloat(raw: unknown, fallback: number, min: number, max: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.round(Math.max(min, Math.min(max, n)) * 10) / 10;
}

function normalizePlatformSettings(raw: Record<string, unknown> | undefined): PlatformSettings {
  if (!raw) return { ...DEFAULT_PLATFORM_SETTINGS };
  return {
    realMoneyEnabled:
      typeof raw.realMoneyEnabled === 'boolean'
        ? raw.realMoneyEnabled
        : DEFAULT_PLATFORM_SETTINGS.realMoneyEnabled,
    minDepositXof: clampInt(raw.minDepositXof, DEFAULT_PLATFORM_SETTINGS.minDepositXof, 100, 100_000),
    maxDepositXof: clampInt(raw.maxDepositXof, DEFAULT_PLATFORM_SETTINGS.maxDepositXof, 1_000, 5_000_000),
    dailyDepositLimitXof: clampInt(raw.dailyDepositLimitXof, DEFAULT_PLATFORM_SETTINGS.dailyDepositLimitXof, 0, 20_000_000),
    minWithdrawXof: clampInt(raw.minWithdrawXof, DEFAULT_PLATFORM_SETTINGS.minWithdrawXof, 500, 100_000),
    maxWithdrawXof: clampInt(raw.maxWithdrawXof, DEFAULT_PLATFORM_SETTINGS.maxWithdrawXof, 1_000, 5_000_000),
    dailyWithdrawLimitXof: clampInt(raw.dailyWithdrawLimitXof, DEFAULT_PLATFORM_SETTINGS.dailyWithdrawLimitXof, 0, 20_000_000),
    manualApprovalThresholdXof: clampInt(raw.manualApprovalThresholdXof, DEFAULT_PLATFORM_SETTINGS.manualApprovalThresholdXof, 0, 5_000_000),
    minBetXof: clampInt(raw.minBetXof, DEFAULT_PLATFORM_SETTINGS.minBetXof, 10, 10_000),
    maxBetXof: clampInt(raw.maxBetXof, DEFAULT_PLATFORM_SETTINGS.maxBetXof, 100, 1_000_000),
    agentCommissionPercent: clampFloat(raw.agentCommissionPercent, DEFAULT_PLATFORM_SETTINGS.agentCommissionPercent, 0, 15),
    referralSponsorBonusXof: clampInt(raw.referralSponsorBonusXof, DEFAULT_PLATFORM_SETTINGS.referralSponsorBonusXof, 0, 10_000),
    referralFriendBonusXof: clampInt(raw.referralFriendBonusXof, DEFAULT_PLATFORM_SETTINGS.referralFriendBonusXof, 0, 10_000),
    referralDepositCommissionPercent: clampFloat(raw.referralDepositCommissionPercent, DEFAULT_PLATFORM_SETTINGS.referralDepositCommissionPercent, 0, 25),
    updatedAt:
      raw.updatedAt && typeof (raw.updatedAt as { toDate?: () => Date }).toDate === 'function'
        ? (raw.updatedAt as { toDate: () => Date }).toDate().toISOString()
        : typeof raw.updatedAt === 'string'
        ? raw.updatedAt
        : null,
    updatedBy: typeof raw.updatedBy === 'string' ? raw.updatedBy : null,
  };
}

async function getPlatformSettings(): Promise<PlatformSettings> {
  if (cachedSettings && cachedSettings.expiresAt > Date.now()) {
    return cachedSettings.value;
  }
  try {
    const snap = await adminDb.collection('platformSettings').doc('global').get();
    const value = normalizePlatformSettings(snap.exists ? (snap.data() as Record<string, unknown>) : undefined);
    cachedSettings = { value, expiresAt: Date.now() + 15_000 };
    return value;
  } catch {
    return { ...DEFAULT_PLATFORM_SETTINGS };
  }
}

function invalidatePlatformSettingsCache(): void {
  cachedSettings = null;
}

function affiliateOverridesFromSettings(s: PlatformSettings) {
  return {
    referrerBonusXof: s.referralSponsorBonusXof,
    refereeBonusXof: s.referralFriendBonusXof,
    depositCommissionRate: s.referralDepositCommissionPercent / 100,
  };
}

// ---------------------------------------------------------------------------
// Immutable Audit Log helper
// ---------------------------------------------------------------------------
async function writeAuditLog(entry: {
  actorUid: string;
  actorEmail?: string;
  actorRole: 'admin' | 'agent' | 'system';
  action: string;
  targetId?: string;
  details: string;
  meta?: Record<string, unknown>;
}): Promise<void> {
  try {
    const logId = generateId('AUD');
    await adminDb.collection('auditLogs').doc(logId).set({
      logId,
      actorUid: entry.actorUid,
      actorEmail: String(entry.actorEmail || '').slice(0, 160),
      actorRole: entry.actorRole,
      action: entry.action.slice(0, 64),
      targetId: String(entry.targetId || '').slice(0, 128),
      details: entry.details.slice(0, 280),
      meta: entry.meta || {},
      createdAt: serverNow(),
    });
  } catch (err) {
    console.error('[audit-log] write failed:', err);
  }
}

// ---------------------------------------------------------------------------
// Anti-fraud: Daily deposit / withdraw volume per player (UTC day)
// ---------------------------------------------------------------------------
async function getUserDailyVolumeXof(uid: string, types: string[]): Promise<number> {
  const startOfDay = new Date();
  startOfDay.setUTCHours(0, 0, 0, 0);
  const startMs = startOfDay.getTime();
  const snap = await adminDb
    .collection('transactions')
    .where('userId', '==', uid)
    .limit(200)
    .get();
  let sum = 0;
  for (const doc of snap.docs) {
    const d = doc.data();
    if (!types.includes(String(d.type || ''))) continue;
    const status = String(d.status || '');
    if (status === 'failed' || status === 'cancelled') continue;
    if (String(d.network || '') === 'admin') continue;
    const createdMs = d.createdAt?.toDate ? d.createdAt.toDate().getTime() : 0;
    if (createdMs >= startMs) {
      sum += Number(d.amountXof || 0);
    }
  }
  return sum;
}

// ---------------------------------------------------------------------------
// Sequential Player ID counter (1, 2, 3...) & strong password generation
// ---------------------------------------------------------------------------
const PASSWORD_ALPHABET = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789!@#$%&*';

async function allocateNextPlayerId(): Promise<string> {
  return adminDb.runTransaction(async (t) => {
    const counterRef = adminDb.collection('platformSettings').doc('counters');
    const snap = await t.get(counterRef);
    const current = Math.max(0, Math.floor(Number(snap.data()?.lastPlayerNumber || 0)));
    const next = current + 1;
    t.set(
      counterRef,
      {
        lastPlayerNumber: next,
        updatedAt: serverNow(),
      },
      { merge: true }
    );
    return String(next);
  });
}

const PASSWORD_LOWER = 'abcdefghijkmnopqrstuvwxyz';
const PASSWORD_UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const PASSWORD_DIGITS = '23456789';
const PASSWORD_SYMBOLS = '!@#$%&*';

function generateStrongPassword(length = 12): string {
  const safeLen = Math.max(10, Math.min(32, Math.floor(length)));
  const chars: string[] = [
    PASSWORD_LOWER[crypto.randomInt(0, PASSWORD_LOWER.length)],
    PASSWORD_UPPER[crypto.randomInt(0, PASSWORD_UPPER.length)],
    PASSWORD_DIGITS[crypto.randomInt(0, PASSWORD_DIGITS.length)],
    PASSWORD_SYMBOLS[crypto.randomInt(0, PASSWORD_SYMBOLS.length)],
  ];
  while (chars.length < safeLen) {
    chars.push(PASSWORD_ALPHABET[crypto.randomInt(0, PASSWORD_ALPHABET.length)]);
  }
  // Fisher-Yates shuffle using CSPRNG
  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }
  return chars.join('');
}

function playerIdToSyntheticEmail(playerId: string): string {
  if (/^\d+$/.test(playerId)) {
    return `id-${playerId}@id.rondedesfruits.app`;
  }
  return `${playerId.toLowerCase()}@id.rondedesfruits.app`;
}

// ---------------------------------------------------------------------------
// Auth middlewares using Firebase Admin verifyIdToken (requires no IAM role)
// ---------------------------------------------------------------------------
async function extractOptionalAuth(req: AuthenticatedRequest): Promise<void> {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) return;
  const token = authHeader.slice(7).trim();
  if (!token) return;
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    req.authUid = decoded.uid;
    req.authEmail = decoded.email;
    req.authEmailVerified = Boolean(decoded.email_verified);
    req.authName = typeof decoded.name === 'string' ? decoded.name : undefined;
  } catch {
    // Ignore invalid optional token
  }
}

async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentification requise.' });
    return;
  }
  const token = authHeader.slice(7).trim();
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    req.authUid = decoded.uid;
    req.authEmail = decoded.email;
    req.authEmailVerified = Boolean(decoded.email_verified);
    req.authName = typeof decoded.name === 'string' ? decoded.name : undefined;
    next();
  } catch {
    res.status(401).json({ error: 'Session invalide ou expirée.' });
  }
}

async function isAuthorizedPlayerIdentity(req: AuthenticatedRequest): Promise<boolean> {
  if (!req.authUid) return false;
  if (req.authEmailVerified) return true;
  const email = (req.authEmail || '').trim().toLowerCase();
  if (isSyntheticPlayerEmail(email)) {
    const playerId = extractPlayerIdFromSyntheticEmail(email);
    if (playerId) {
      try {
        const snap = await adminDb.collection('playerIds').doc(playerId).get();
        return snap.exists && String(snap.data()?.uid || '') === req.authUid;
      } catch {
        return false;
      }
    }
  }
  return false;
}

async function requireVerifiedAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  await requireAuth(req, res, () => {
    void isAuthorizedPlayerIdentity(req)
      .then((allowed) => {
        if (allowed) {
          next();
          return;
        }
        res.status(403).json({ error: 'Adresse email vérifiée requise.' });
      })
      .catch(() => {
        res.status(403).json({ error: 'Adresse email vérifiée requise.' });
      });
  });
}

function handleServerError(res: Response, err: unknown, fallbackMessage: string): void {
  if (isPermissionDeniedError(err)) {
    const code = (err as { code?: unknown })?.code;
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[firestore-admin] permission denied:', code, msg);
    res.status(503).json({
      error:
        'Accès Firestore serveur non autorisé. Accordez le rôle roles/datastore.user au compte de service preview dans Google Cloud IAM.',
    });
    return;
  }
  if (isIdentityToolkitDisabledError(err)) {
    const disabledProj = extractDisabledProjectId(err) || 'hôte';
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[firebase-auth-admin] identitytoolkit unavailable on:', disabledProj, msg);
    const parseHint =
      firebaseCredentialsParseStatus === 'invalid_json'
        ? ' Le JSON GOOGLE_APPLICATION_CREDENTIALS est invalide.'
        : firebaseCredentialsParseStatus === 'wrong_project'
        ? ` La clé JSON fournie ne correspond pas à ${firebaseProjectId}.`
        : firebaseCredentialsParseStatus === 'missing_file'
        ? ' Le fichier GOOGLE_APPLICATION_CREDENTIALS est introuvable.'
        : '';
    res.status(503).json({
      code: 'AUTH_ADMIN_API_DISABLED',
      error: `L’opération Admin Auth nécessite la clé JSON de compte de service du projet ${firebaseProjectId} dans GOOGLE_APPLICATION_CREDENTIALS.${parseHint}`,
    });
    return;
  }
  const message = err instanceof Error ? err.message : '';
  const isSafeBusinessError =
    message.length > 0 &&
    message.length <= 160 &&
    !/PERMISSION_DENIED|stack|FirebaseError|DEADLINE_EXCEEDED|UNAVAILABLE|ECONN|ENOTFOUND|identitytoolkit/i.test(message);
  if (!isSafeBusinessError && isProduction) {
    console.error('[server-error]', fallbackMessage, message);
    res.status(500).json({ error: fallbackMessage });
    return;
  }
  res.status(isSafeBusinessError ? 400 : 500).json({ error: isSafeBusinessError ? message : fallbackMessage });
}

// ---------------------------------------------------------------------------
// Input validation & SasPay HTTP helper
// ---------------------------------------------------------------------------
function isValidDocId(id: unknown): id is string {
  return typeof id === 'string' && id.length >= 1 && id.length <= 128 && /^[a-zA-Z0-9_\-]+$/.test(id);
}

function parsePositiveAmount(raw: unknown, min: number, max: number): number | null {
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < min || n > max) {
    return null;
  }
  return n;
}

function formatSasPayAmount(amountXof: number): string {
  return `${amountXof}.00`;
}

function sanitizePhone(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.replace(/[\s\-()]/g, '').trim();
  if (!/^\+?[0-9]{8,15}$/.test(cleaned)) return null;
  return cleaned.startsWith('+') ? cleaned : `+${cleaned}`;
}

function isValidEmail(raw: unknown): raw is string {
  return typeof raw === 'string' && raw.length >= 5 && raw.length <= 160 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw.trim());
}

function isCountryNetworkMatch(country: string, network: string): boolean {
  return ALLOWED_COUNTRIES.has(country) && ALLOWED_NETWORKS.has(network) && network.endsWith(`_${country.toLowerCase()}`);
}

function isSafeHttpsUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function resolveSafeReturnOrigin(req: Request): string {
  const configured = normalizeSecretValue(process.env.APP_URL);
  if (configured) {
    try {
      const parsed = new URL(configured);
      if (parsed.protocol === 'https:' || (!isProduction && parsed.hostname === 'localhost')) {
        return parsed.origin;
      }
    } catch {
      // Fall through to safe host resolution
    }
  }
  const forwardedHost = String(req.headers['x-forwarded-host'] || '').split(',')[0].trim();
  const host = forwardedHost || String(req.get('host') || 'localhost:3000');
  const cleanHost = /^[a-zA-Z0-9.\-:]+$/.test(host) ? host : 'localhost:3000';
  const scheme = !isProduction && cleanHost.startsWith('localhost') ? 'http' : 'https';
  return `${scheme}://${cleanHost}`;
}

function createRateLimiter(options: { windowMs: number; max: number; keyPrefix: string }) {
  const hits = new Map<string, number[]>();
  const cleanupTimer = setInterval(() => {
    const cutoff = Date.now() - options.windowMs;
    for (const [key, timestamps] of hits.entries()) {
      const kept = timestamps.filter((t) => t > cutoff);
      if (kept.length === 0) hits.delete(key);
      else hits.set(key, kept);
    }
  }, Math.max(options.windowMs, 60_000));
  if (typeof cleanupTimer.unref === 'function') cleanupTimer.unref();

  return (req: Request, res: Response, next: NextFunction) => {
    const ip = String(req.ip || req.socket.remoteAddress || 'unknown').slice(0, 64);
    const key = `${options.keyPrefix}:${ip}`;
    const now = Date.now();
    const cutoff = now - options.windowMs;
    const recent = (hits.get(key) || []).filter((t) => t > cutoff);
    if (recent.length >= options.max) {
      const retryAfterSec = Math.max(1, Math.ceil((recent[0] + options.windowMs - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({ error: 'Trop de requêtes. Veuillez patienter avant de réessayer.' });
      return;
    }
    recent.push(now);
    hits.set(key, recent);
    next();
  };
}

function verifySameOrigin(req: Request, res: Response, next: NextFunction): void {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
    next();
    return;
  }
  if (req.path === '/api/webhooks/saspay') {
    next();
    return;
  }
  const originHeader = req.headers.origin;
  if (!originHeader || typeof originHeader !== 'string') {
    next();
    return;
  }
  try {
    const originHost = new URL(originHeader).host.toLowerCase();
    const allowedHosts = new Set<string>();
    const reqHost = String(req.get('host') || '').toLowerCase();
    if (reqHost) allowedHosts.add(reqHost);
    const forwardedHost = String(req.headers['x-forwarded-host'] || '').split(',')[0].trim().toLowerCase();
    if (forwardedHost) allowedHosts.add(forwardedHost);
    const appUrl = normalizeSecretValue(process.env.APP_URL);
    if (appUrl) {
      try {
        allowedHosts.add(new URL(appUrl).host.toLowerCase());
      } catch {
        // Ignore invalid APP_URL
      }
    }
    if (!isProduction) {
      allowedHosts.add(`localhost:${PORT}`);
      allowedHosts.add(`127.0.0.1:${PORT}`);
    }
    if (allowedHosts.has(originHost)) {
      next();
      return;
    }
    res.status(403).json({ error: 'Requête inter-origine refusée.' });
  } catch {
    res.status(403).json({ error: 'Origine de requête invalide.' });
  }
}

async function assertTransactionAccess(
  providerRef: string,
  req: AuthenticatedRequest
): Promise<{ allowed: boolean; status: number; error?: string }> {
  const txQuery = await adminDb
    .collection('transactions')
    .where('providerRef', '==', providerRef)
    .limit(1)
    .get();
  const adminFlag = await isUserAdmin(req.authUid!, req.authEmail, req.authEmailVerified);
  if (txQuery.empty) {
    if (adminFlag) return { allowed: true, status: 200 };
    return { allowed: false, status: 404, error: 'Transaction introuvable pour ce compte.' };
  }
  const ownerUid = String(txQuery.docs[0].data()?.userId || '');
  if (ownerUid !== req.authUid && !adminFlag) {
    return { allowed: false, status: 403, error: 'Accès refusé à cette transaction.' };
  }
  return { allowed: true, status: 200 };
}

function safeEqualStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf-8');
  const bufB = Buffer.from(b, 'utf-8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function validateSasPayBaseUrl(urlStr: string): string {
  const parsed = new URL(urlStr);
  if (parsed.protocol !== 'https:') {
    throw new Error('SASPAY_API_BASE_URL doit utiliser HTTPS.');
  }
  const allowedHosts = new Set(['api.saspay.me', 'sandbox-api.saspay.me']);
  if (!allowedHosts.has(parsed.hostname)) {
    throw new Error('Hôte SasPay non autorisé.');
  }
  return parsed.toString().replace(/\/+$/, '');
}

function splitCustomerName(fullName: string): { first_name: string; last_name: string } {
  const clean = (fullName || 'Joueur').trim().slice(0, 80);
  const parts = clean.split(/\s+/);
  const first_name = parts[0] || 'Joueur';
  const last_name = parts.slice(1).join(' ') || first_name;
  return { first_name, last_name };
}

function resolveIdempotencyKey(raw: unknown): string {
  if (typeof raw === 'string' && /^[a-zA-Z0-9_\-]{8,128}$/.test(raw.trim())) {
    return raw.trim();
  }
  return crypto.randomUUID();
}

function parseSasPayDecimalToIntXof(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === '') return null;
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.floor(num);
}

function unwrapSasPayPayload(raw: Record<string, unknown>): Record<string, unknown> {
  if (raw.data && typeof raw.data === 'object' && !Array.isArray(raw.data)) {
    return raw.data as Record<string, unknown>;
  }
  return raw;
}

function extractSasPayErrorCode(raw: Record<string, unknown>): string {
  const errObj = raw.error && typeof raw.error === 'object' ? (raw.error as Record<string, unknown>) : null;
  return String(errObj?.code || raw.code || '').toLowerCase();
}

function mapSasPayErrorMessage(status: number, raw: Record<string, unknown>, fallback: string): string {
  const errCode = extractSasPayErrorCode(raw);
  const errObj = raw.error && typeof raw.error === 'object' ? (raw.error as Record<string, unknown>) : null;
  const apiMsg =
    typeof errObj?.message === 'string'
      ? errObj.message
      : typeof errObj?.detail === 'string'
      ? errObj.detail
      : '';

  if (status === 401) {
    const keyFormat = classifySasPayKeyFormat(SASPAY_API_KEY);
    if (keyFormat === 'placeholder') {
      return 'Remplacez le texte d’exemple de SASPAY_API_KEY dans Settings → Secrets par votre vraie clé sk_test_... ou sk_live_....';
    }
    if (keyFormat === 'invalid_format') {
      return 'Format de SASPAY_API_KEY invalide : elle doit commencer par sk_test_ ou sk_live_ (sans guillemets ni "Bearer ").';
    }
    const envHint =
      keyFormat === 'sk_test'
        ? ' Vérifiez que cette clé sk_test_... est active dans votre compte Sandbox sur app.saspay.me (URL : sandbox-api.saspay.me).'
        : keyFormat === 'sk_live'
        ? ' Vérifiez que cette clé sk_live_... est active dans votre compte Live sur app.saspay.me (URL : api.saspay.me).'
        : '';
    return apiMsg
      ? `SasPay (401) : ${apiMsg}${envHint}`
      : `Clé API SasPay absente, invalide ou expirée.${envHint}`;
  }
  if (status === 403) {
    if (errCode === 'ip_not_whitelisted') {
      return 'IP du serveur non whitelistée dans le tableau de bord SasPay (ip_not_whitelisted). Consultez l’IP sortante dans Gestion → Administration → Tester SasPay et ajoutez-la sur app.saspay.me.';
    }
    return 'Accès SasPay refusé (compte suspendu ou ressource non autorisée).';
  }
  if (status === 404) return 'Paiement ou ressource SasPay introuvable.';
  if (status === 409) return 'Opération déjà en cours ou conflit d’idempotence. Vérifiez le statut avant de réessayer.';
  if (status === 410) return 'Lien ou session de paiement SasPay expiré.';
  if (status === 422) {
    if (errCode === 'insufficient_balance') return 'Solde marchand SasPay insuffisant.';
    if (errCode === 'currency_country_mismatch') return 'La devise ne correspond pas au pays sélectionné.';
    if (errCode === 'prepayment_otp_missing') return 'Code OTP de pré-paiement requis par cet opérateur.';
    return apiMsg || fallback;
  }
  if (status === 429) return 'Limite de requêtes SasPay atteinte. Patientez quelques secondes avant de réessayer.';
  return apiMsg || fallback;
}

function mapSasPayStatus(rawStatus: unknown): 'completed' | 'pending' | 'failed' {
  const s = String(rawStatus || 'PENDING').toUpperCase();
  if (s === 'SUCCESS') return 'completed';
  if (s === 'FAILED' || s === 'CANCELLED') return 'failed';
  return 'pending';
}

function parseRetryAfterSeconds(headerValue: string | null): number | undefined {
  if (!headerValue) return undefined;
  const trimmed = headerValue.trim();
  const asNum = Number(trimmed);
  if (Number.isFinite(asNum) && asNum >= 0) {
    return Math.min(Math.ceil(asNum), 3600);
  }
  const asDate = Date.parse(trimmed);
  if (Number.isFinite(asDate)) {
    const diffSec = Math.ceil((asDate - Date.now()) / 1000);
    return diffSec > 0 ? Math.min(diffSec, 3600) : 1;
  }
  return undefined;
}

interface SasPayFetchResult {
  ok: boolean;
  status: number;
  data: Record<string, unknown>;
  retryAfterSeconds?: number;
}

function sendSasPayError(res: Response, result: SasPayFetchResult, fallback: string): void {
  const httpStatus = result.status >= 400 && result.status < 600 ? result.status : 502;
  if (httpStatus === 429 && result.retryAfterSeconds !== undefined) {
    res.setHeader('Retry-After', String(result.retryAfterSeconds));
  }
  res.status(httpStatus).json({
    error: mapSasPayErrorMessage(result.status, result.data, fallback),
    code: extractSasPayErrorCode(result.data) || undefined,
    retryAfterSeconds: httpStatus === 429 ? result.retryAfterSeconds : undefined,
  });
}

async function saspayFetch(
  endpointPath: string,
  options: { method: 'GET' | 'POST'; body?: Record<string, unknown>; idempotencyKey?: string; auth?: boolean }
): Promise<SasPayFetchResult> {
  const safeBase = validateSasPayBaseUrl(SASPAY_API_BASE_URL);
  const url = `${safeBase}${endpointPath.startsWith('/') ? '' : '/'}${endpointPath}`;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (options.auth !== false && SASPAY_API_KEY) {
    headers.Authorization = `Bearer ${SASPAY_API_KEY}`;
  }
  if (options.idempotencyKey) {
    headers['Idempotency-Key'] = options.idempotencyKey;
  }
  const response = await fetch(url, {
    method: options.method,
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const retryAfterSeconds =
    response.status === 429 ? parseRetryAfterSeconds(response.headers.get('retry-after')) : undefined;
  let data: Record<string, unknown> = {};
  try {
    data = (await response.json()) as Record<string, unknown>;
  } catch {
    data = { detail: 'Réponse SasPay non JSON' };
  }
  return { ok: response.ok, status: response.status, data, retryAfterSeconds };
}

async function settlePendingSasPayDepositByRef(
  providerRef: string,
  mappedStatus: 'completed' | 'pending' | 'failed',
  options?: { netAmountXof?: number | null; chargedXof?: number | null; note?: string }
): Promise<{ found: boolean; settled: boolean; bonusAwarded: number; balanceXof: number | null; status: string }> {
  const txQuery = await adminDb
    .collection('transactions')
    .where('providerRef', '==', providerRef)
    .limit(1)
    .get();
  if (txQuery.empty) {
    return { found: false, settled: false, bonusAwarded: 0, balanceXof: null, status: mappedStatus };
  }
  const txDocRef = txQuery.docs[0].ref;
  return adminDb.runTransaction(async (t) => {
    const snap = await t.get(txDocRef);
    if (!snap.exists) {
      return { found: false, settled: false, bonusAwarded: 0, balanceXof: null, status: mappedStatus };
    }
    const txData = snap.data()!;
    const currentStatus = String(txData.status);
    if (['completed', 'failed', 'cancelled'].includes(currentStatus)) {
      return { found: true, settled: false, bonusAwarded: 0, balanceXof: null, status: currentStatus };
    }

    const txAmount = Number(txData.amountXof || 0);
    const creditAmount =
      options?.netAmountXof && options.netAmountXof > 0 ? options.netAmountXof : txAmount;
    const feeXof =
      options?.chargedXof && options?.netAmountXof && options.chargedXof >= options.netAmountXof
        ? options.chargedXof - options.netAmountXof
        : Number(txData.feeXof || 0);
    const userId = String(txData.userId || '');

    if (txData.type === 'deposit_saspay') {
      if (mappedStatus === 'completed') {
        const settings = await getPlatformSettings();
        const credited = await creditCompletedDepositInTransaction(t, {
          userId,
          depositAmountXof: creditAmount,
          overrides: affiliateOverridesFromSettings(settings),
        });
        t.update(txDocRef, {
          status: 'completed',
          feeXof,
          note: options?.note || 'Confirmé par SasPay (SUCCESS)',
          updatedAt: serverNow(),
        });
        return {
          found: true,
          settled: true,
          bonusAwarded: credited.bonusAwarded,
          balanceXof: credited.newBalanceXof,
          status: 'completed',
        };
      }
      if (mappedStatus === 'failed') {
        t.update(txDocRef, {
          status: 'failed',
          note: options?.note || 'Échec confirmé par SasPay',
          updatedAt: serverNow(),
        });
        return { found: true, settled: true, bonusAwarded: 0, balanceXof: null, status: 'failed' };
      }
    } else if (txData.type === 'withdraw_saspay') {
      if (mappedStatus === 'completed') {
        t.update(txDocRef, {
          status: 'completed',
          note: options?.note || 'Retrait confirmé par SasPay (SUCCESS)',
          updatedAt: serverNow(),
        });
        return { found: true, settled: true, bonusAwarded: 0, balanceXof: null, status: 'completed' };
      }
      if (mappedStatus === 'failed') {
        t.update(adminDb.collection('users').doc(userId), {
          balanceXof: FieldValue.increment(txAmount),
          totalWithdrawnXof: FieldValue.increment(-txAmount),
          updatedAt: serverNow(),
        });
        t.update(txDocRef, {
          status: 'failed',
          note: options?.note || 'Échec retrait SasPay — solde recrédité',
          updatedAt: serverNow(),
        });
        return { found: true, settled: true, bonusAwarded: 0, balanceXof: null, status: 'failed' };
      }
    }

    return { found: true, settled: false, bonusAwarded: 0, balanceXof: null, status: currentStatus };
  });
}

function toIsoOrNull(val: unknown): string | null {
  if (!val) return null;
  if (typeof (val as { toDate?: () => Date }).toDate === 'function') {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  return typeof val === 'string' ? val : null;
}

function serializeUserDoc(data: FirebaseFirestore.DocumentData | undefined) {
  if (!data) return null;
  return {
    ...data,
    createdAt: toIsoOrNull(data.createdAt),
    updatedAt: toIsoOrNull(data.updatedAt),
    acceptedTermsAt: toIsoOrNull(data.acceptedTermsAt),
    lastPasswordChangeAt: toIsoOrNull(data.lastPasswordChangeAt),
    lastAdminPasswordResetAt: toIsoOrNull(data.lastAdminPasswordResetAt),
    passwordResetRequestedAt: toIsoOrNull(data.passwordResetRequestedAt),
  };
}

// ---------------------------------------------------------------------------
// App bootstrap
// ---------------------------------------------------------------------------
async function bootstrap() {
  const app = express();
  app.set('trust proxy', true);

  // Baseline response hardening + HTTPS enforcement in production.
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
    if (isProduction && forwardedProto === 'http') {
      const targetHost = String(req.headers['x-forwarded-host'] || req.get('host') || '').split(',')[0].trim();
      if (/^[a-zA-Z0-9.\-:]+$/.test(targetHost)) {
        res.redirect(301, `https://${targetHost}${req.originalUrl}`);
        return;
      }
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (isProduction) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    if (req.path.startsWith('/api/')) {
      res.setHeader('X-Frame-Options', 'DENY');
      res.setHeader('Cache-Control', 'no-store');
    }
    next();
  });

  // Reject unexpected multipart file uploads on API endpoints (this app accepts no uploads).
  app.use('/api', (req, res, next) => {
    const contentType = String(req.headers['content-type'] || '').toLowerCase();
    if (contentType.includes('multipart/form-data')) {
      res.status(415).json({ error: 'Envoi de fichiers non autorisé sur cette interface.' });
      return;
    }
    next();
  });

  // Rate limiting & Origin/CSRF protection on API routes.
  app.use('/api', createRateLimiter({ windowMs: 60_000, max: 180, keyPrefix: 'api' }));
  const walletMutationLimiter = createRateLimiter({ windowMs: 60_000, max: 30, keyPrefix: 'wallet' });
  const profileBootstrapLimiter = createRateLimiter({ windowMs: 60_000, max: 60, keyPrefix: 'bootstrap' });
  app.use('/api/payments', createRateLimiter({ windowMs: 60_000, max: 30, keyPrefix: 'pay' }));
  app.use('/api/wallet', (req: Request, res: Response, next: NextFunction) => {
    if (req.path === '/profile/bootstrap') {
      profileBootstrapLimiter(req, res, next);
      return;
    }
    walletMutationLimiter(req, res, next);
  });
  const agentLookupLimiter = createRateLimiter({ windowMs: 60_000, max: 30, keyPrefix: 'agent_lookup' });
  const agentActionLimiter = createRateLimiter({ windowMs: 60_000, max: 20, keyPrefix: 'agent' });
  app.use('/api/agent', (req: Request, res: Response, next: NextFunction) => {
    if (req.path === '/player/lookup') {
      agentLookupLimiter(req, res, next);
      return;
    }
    agentActionLimiter(req, res, next);
  });
  app.use('/api/agent/cashout/approve', createRateLimiter({ windowMs: 60_000, max: 10, keyPrefix: 'otp' }));
  app.use('/api/admin', createRateLimiter({ windowMs: 60_000, max: 30, keyPrefix: 'admin' }));
  app.use('/api/auth/register-id', createRateLimiter({ windowMs: 60_000, max: 10, keyPrefix: 'regid' }));
  app.use('/api/auth/request-id-reset', createRateLimiter({ windowMs: 15 * 60_000, max: 5, keyPrefix: 'idreset' }));
  app.use('/api/auth/recovery-email', createRateLimiter({ windowMs: 15 * 60_000, max: 10, keyPrefix: 'recmail' }));
  app.use('/api/auth/password-changed-ack', createRateLimiter({ windowMs: 60_000, max: 10, keyPrefix: 'pwdack' }));
  app.use('/api/game/spin', createRateLimiter({ windowMs: 60_000, max: 60, keyPrefix: 'spin' }));
  app.use('/api/webhooks/saspay', createRateLimiter({ windowMs: 60_000, max: 60, keyPrefix: 'wh' }));
  app.use(verifySameOrigin);
  app.use(financialFeatureGate);

  app.use(
    express.json({
      limit: '128kb',
      verify: (req: AuthenticatedRequest, _res, buf) => {
        req.rawBody = buf;
      },
    })
  );

  // Public status endpoint (never exposes secrets)
  app.get('/api/payments/saspay/config', async (_req, res) => {
    const settings = await getPlatformSettings();
    res.json({
      configured: Boolean(SASPAY_API_KEY),
      webhookConfigured: Boolean(SASPAY_WEBHOOK_SECRET),
      mode: SASPAY_API_KEY ? SASPAY_MODE : 'sandbox',
      currency: 'XOF',
      provider: 'SasPay',
      serverAuthoritative: true,
      realMoneyEnabled: REAL_MONEY_ENABLED && settings.realMoneyEnabled,
      limits: {
        minDepositXof: settings.minDepositXof,
        maxDepositXof: settings.maxDepositXof,
        dailyDepositLimitXof: settings.dailyDepositLimitXof,
        minWithdrawXof: settings.minWithdrawXof,
        maxWithdrawXof: settings.maxWithdrawXof,
        dailyWithdrawLimitXof: settings.dailyWithdrawLimitXof,
        manualApprovalThresholdXof: settings.manualApprovalThresholdXof,
        minBetXof: settings.minBetXof,
        maxBetXof: settings.maxBetXof,
      },
      affiliate: {
        referrerBonusXof: settings.referralSponsorBonusXof,
        refereeBonusXof: settings.referralFriendBonusXof,
        depositCommissionPercent: settings.referralDepositCommissionPercent,
        minQualifyDepositXof: 1_000,
        minTransferXof: 500,
      },
    });
  });

  // -------------------------------------------------------------------------
  // 1-Click Registration: Server allocates sequential ID (1, 2, 3...) + strong password
  // Never stores plaintext password in Firestore or logs.
  // -------------------------------------------------------------------------
  app.post('/api/auth/register-id', async (req: Request, res: Response) => {
    try {
      const ALLOWED_REG_COUNTRIES = new Set([
        'BF', 'CI', 'SN', 'ML', 'TG', 'BJ', 'NE', 'GW', 'CM', 'GA', 'CG', 'CD', 'GN', 'OTHER',
      ]);
      const ALLOWED_REG_CURRENCIES = new Set(['XOF', 'XAF', 'EUR', 'USD']);
      const ALLOWED_BONUS_CHOICES = new Set(['welcome', 'deposit_boost', 'none']);

      const acceptedTerms = req.body?.acceptedTerms === true;
      if (!acceptedTerms) {
        res.status(400).json({
          error: 'Veuillez accepter les Conditions générales et la Politique de confidentialité.',
        });
        return;
      }

      const rawCountry = String(req.body?.country || 'BF').trim().toUpperCase().slice(0, 8);
      const country = ALLOWED_REG_COUNTRIES.has(rawCountry) ? rawCountry : 'BF';

      const rawCurrency = String(req.body?.currency || 'XOF').trim().toUpperCase().slice(0, 6);
      const currency = ALLOWED_REG_CURRENCIES.has(rawCurrency) ? rawCurrency : 'XOF';

      const rawBonus = String(req.body?.bonusChoice || 'welcome').trim().toLowerCase();
      const bonusChoice = (ALLOWED_BONUS_CHOICES.has(rawBonus) ? rawBonus : 'welcome') as
        | 'welcome'
        | 'deposit_boost'
        | 'none';

      const requestedName =
        typeof req.body?.displayName === 'string'
          ? req.body.displayName.trim().slice(0, 40)
          : '';
      const rawPromo = normalizeReferralCode(req.body?.promoCode);
      const pendingRef = rawPromo || normalizeReferralCode(req.body?.pendingRefCode);

      const playerId = await allocateNextPlayerId();
      if (!playerId) {
        res.status(503).json({ error: 'Impossible de générer un identifiant unique. Réessayez.' });
        return;
      }

      const password = generateStrongPassword(12);
      const syntheticEmail = playerIdToSyntheticEmail(playerId);
      const displayName = requestedName || `Joueur ${playerId}`;

      // Strictly create the account on afroface-a2a9b (never fall back to the host project).
      let uid = '';
      let usedAdminSdk = false;
      if (firebaseCredentialsSource !== 'application_default') {
        try {
          const userRecord = await adminAuth.createUser({
            email: syntheticEmail,
            password,
            displayName,
            emailVerified: true,
          });
          uid = userRecord.uid;
          usedAdminSdk = true;
        } catch (err) {
          if (!isIdentityToolkitDisabledError(err)) {
            throw err;
          }
          const created = await signUpUserOnAfrofaceRest({
            email: syntheticEmail,
            password,
            displayName,
          });
          uid = created.uid;
        }
      } else {
        const created = await signUpUserOnAfrofaceRest({
          email: syntheticEmail,
          password,
          displayName,
        });
        uid = created.uid;
      }
      const settings = await getPlatformSettings();

      await adminDb.runTransaction(async (t) => {
        const playerIdRef = adminDb.collection('playerIds').doc(playerId);
        const userRef = adminDb.collection('users').doc(uid);
        const pidSnap = await t.get(playerIdRef);
        if (pidSnap.exists) {
          throw new Error('Identifiant déjà attribué, veuillez réessayer.');
        }

        const referralCode = generateReferralCode(uid);
        let boundReferrerUid = '';
        let boundReferrerCode = '';
        if (pendingRef && pendingRef !== referralCode) {
          const codeSnap = await t.get(adminDb.collection('referralCodes').doc(pendingRef));
          if (codeSnap.exists) {
            const codeData = codeSnap.data()!;
            if (codeData.ownerUid && codeData.ownerUid !== uid) {
              boundReferrerUid = String(codeData.ownerUid);
              boundReferrerCode = pendingRef;
            }
          }
        }

        const welcomeXof =
          bonusChoice !== 'none' && REAL_MONEY_ENABLED && settings.realMoneyEnabled
            ? INITIAL_WELCOME_XOF
            : 0;
        t.set(playerIdRef, {
          playerId,
          playerNumber: /^\d+$/.test(playerId) ? Number(playerId) : null,
          uid,
          createdAt: serverNow(),
        });
        t.set(userRef, {
          uid,
          playerId,
          email: syntheticEmail,
          displayName,
          phone: '',
          role: 'player',
          country,
          currency,
          bonusChoice,
          promoCodeUsed: rawPromo || boundReferrerCode || '',
          acceptedTerms: true,
          acceptedTermsAt: serverNow(),
          balanceXof: welcomeXof,
          affiliateBalanceXof: 0,
          agentFloatXof: 0,
          agentCommissionRate: settings.agentCommissionPercent / 100,
          agentCommissionBalanceXof: 0,
          referralCode,
          referredByUid: boundReferrerUid,
          referredByCode: boundReferrerCode,
          firstDepositRewarded: false,
          totalDepositedXof: 0,
          totalWithdrawnXof: 0,
          totalWageredXof: 0,
          totalWonXof: 0,
          totalReferrals: 0,
          totalAffiliateEarnedXof: 0,
          createdAt: serverNow(),
          updatedAt: serverNow(),
        });
        t.set(adminDb.collection('referralCodes').doc(referralCode), {
          code: referralCode,
          ownerUid: uid,
          ownerLabel: maskLabel(displayName),
          createdAt: serverNow(),
        });
        if (boundReferrerUid) {
          t.set(adminDb.collection('referrals').doc(uid), {
            referralId: uid,
            referrerUid: boundReferrerUid,
            referredUid: uid,
            referredLabel: maskLabel(displayName),
            codeUsed: boundReferrerCode,
            qualified: false,
            firstDepositXof: 0,
            bonusPaidXof: 0,
            commissionEarnedXof: 0,
            createdAt: serverNow(),
            updatedAt: serverNow(),
          });
        }
        if (welcomeXof > 0) {
          const welcomeTxId = generateId('WLK');
          t.set(adminDb.collection('transactions').doc(welcomeTxId), {
            txId: welcomeTxId,
            userId: uid,
            userLabel: displayName,
            type: 'welcome_bonus',
            amountXof: welcomeXof,
            feeXof: 0,
            currency: 'XOF',
            status: 'completed',
            provider: 'system',
            network: '',
            country,
            phone: '',
            agentUid: '',
            otpCode: '',
            providerRef: welcomeTxId,
            note: `Bonus de bienvenue (${bonusChoice === 'deposit_boost' ? 'pack 1er dépôt' : 'inscription 1 clic'})`,
            sandbox: false,
            createdAt: serverNow(),
            updatedAt: serverNow(),
          });
        }
      });

      let customToken: string | null = null;
      if (usedAdminSdk) {
        try {
          customToken = await adminAuth.createCustomToken(uid);
        } catch {
          // Client will transparently sign in via email/password directly on afroface-a2a9b
          customToken = null;
        }
      }
      res.status(201).json({
        playerId,
        password,
        email: syntheticEmail,
        customToken,
        country,
        currency,
        bonusChoice,
        projectId: firebaseProjectId,
      });
    } catch (err) {
      handleServerError(res, err, 'Création du compte par identifiant impossible.');
    }
  });

  // -------------------------------------------------------------------------
  // Profile Bootstrap (creates welcome bonus + referral code server-side)
  // -------------------------------------------------------------------------
  app.post('/api/wallet/profile/bootstrap', requireVerifiedAuth, async (req: AuthenticatedRequest, res: Response) => {
    const uid = req.authUid!;
    const email = (req.authEmail || '').slice(0, 160);
    const displayName = (req.authName || email.split('@')[0] || 'Joueur').slice(0, 80);
    const pendingRef = normalizeReferralCode(req.body?.pendingRefCode);

    try {
      const profileData = await adminDb.runTransaction(async (t) => {
        const userRef = adminDb.collection('users').doc(uid);
        const counterRef = adminDb.collection('platformSettings').doc('counters');
        const [snap, counterSnap] = await Promise.all([t.get(userRef), t.get(counterRef)]);

        if (snap.exists) {
          const existing = snap.data()!;
          const needsPlayerId = !existing.playerId || typeof existing.playerId !== 'string';
          const codeSnap =
            pendingRef && !existing.referredByUid && pendingRef !== existing.referralCode
              ? await t.get(adminDb.collection('referralCodes').doc(pendingRef))
              : null;

          const patch: Record<string, unknown> = {};
          let assignedPlayerId = String(existing.playerId || '');
          if (needsPlayerId) {
            const currentNum = Math.max(0, Math.floor(Number(counterSnap.data()?.lastPlayerNumber || 0)));
            const nextNum = currentNum + 1;
            assignedPlayerId = String(nextNum);
            t.set(counterRef, { lastPlayerNumber: nextNum, updatedAt: serverNow() }, { merge: true });
            t.set(adminDb.collection('playerIds').doc(assignedPlayerId), {
              playerId: assignedPlayerId,
              playerNumber: nextNum,
              uid,
              createdAt: serverNow(),
            });
            patch.playerId = assignedPlayerId;
          }

          if (codeSnap && codeSnap.exists) {
            const codeData = codeSnap.data()!;
            if (codeData.ownerUid && codeData.ownerUid !== uid) {
              t.set(adminDb.collection('referrals').doc(uid), {
                referralId: uid,
                referrerUid: codeData.ownerUid,
                referredUid: uid,
                referredLabel: maskLabel(String(existing.displayName || displayName)),
                codeUsed: pendingRef,
                qualified: false,
                firstDepositXof: 0,
                bonusPaidXof: 0,
                commissionEarnedXof: 0,
                createdAt: serverNow(),
                updatedAt: serverNow(),
              });
              patch.referredByUid = codeData.ownerUid;
              patch.referredByCode = pendingRef;
            }
          }

          if (Object.keys(patch).length > 0) {
            patch.updatedAt = serverNow();
            t.update(userRef, patch);
            return { ...existing, ...patch };
          }
          return existing;
        }

        const referralCode = generateReferralCode(uid);
        let boundReferrerUid = '';
        let boundReferrerCode = '';
        if (pendingRef && pendingRef !== referralCode) {
          const codeSnap = await t.get(adminDb.collection('referralCodes').doc(pendingRef));
          if (codeSnap.exists) {
            const codeData = codeSnap.data()!;
            if (codeData.ownerUid && codeData.ownerUid !== uid) {
              boundReferrerUid = String(codeData.ownerUid);
              boundReferrerCode = pendingRef;
            }
          }
        }

        const currentNum = Math.max(0, Math.floor(Number(counterSnap.data()?.lastPlayerNumber || 0)));
        const nextNum = currentNum + 1;
        const playerId = String(nextNum);
        t.set(counterRef, { lastPlayerNumber: nextNum, updatedAt: serverNow() }, { merge: true });
        t.set(adminDb.collection('playerIds').doc(playerId), {
          playerId,
          playerNumber: nextNum,
          uid,
          createdAt: serverNow(),
        });

        const settingsSnap = await t.get(adminDb.collection('platformSettings').doc('global'));
        const realMoneyActiveNow =
          REAL_MONEY_ENABLED &&
          (settingsSnap.exists ? settingsSnap.data()?.realMoneyEnabled !== false : true);
        const welcomeXof = realMoneyActiveNow ? INITIAL_WELCOME_XOF : 0;

        const newProfile = {
          uid,
          playerId,
          email,
          displayName,
          phone: '',
          role: 'player',
          balanceXof: welcomeXof,
          affiliateBalanceXof: 0,
          agentFloatXof: 0,
          agentCommissionRate: 0.02,
          agentCommissionBalanceXof: 0,
          referralCode,
          referredByUid: boundReferrerUid,
          referredByCode: boundReferrerCode,
          firstDepositRewarded: false,
          totalDepositedXof: 0,
          totalWithdrawnXof: 0,
          totalWageredXof: 0,
          totalWonXof: 0,
          totalReferrals: 0,
          totalAffiliateEarnedXof: 0,
          createdAt: serverNow(),
          updatedAt: serverNow(),
        };

        t.set(userRef, newProfile);
        t.set(adminDb.collection('referralCodes').doc(referralCode), {
          code: referralCode,
          ownerUid: uid,
          ownerLabel: maskLabel(displayName),
          createdAt: serverNow(),
        });

        if (welcomeXof > 0) {
          const welcomeTxId = generateId('WLK');
          t.set(adminDb.collection('transactions').doc(welcomeTxId), {
          txId: welcomeTxId,
          userId: uid,
          userLabel: displayName,
          type: 'welcome_bonus',
          amountXof: welcomeXof,
          feeXof: 0,
          currency: 'XOF',
          status: 'completed',
          provider: 'system',
          network: '',
          country: '',
          phone: '',
          agentUid: '',
          otpCode: '',
          providerRef: welcomeTxId,
          note: 'Solde de bienvenue',
          sandbox: false,
          createdAt: serverNow(),
          updatedAt: serverNow(),
          });
        }

        if (boundReferrerUid && boundReferrerCode) {
          t.set(adminDb.collection('referrals').doc(uid), {
            referralId: uid,
            referrerUid: boundReferrerUid,
            referredUid: uid,
            referredLabel: maskLabel(displayName),
            codeUsed: boundReferrerCode,
            qualified: false,
            firstDepositXof: 0,
            bonusPaidXof: 0,
            commissionEarnedXof: 0,
            createdAt: serverNow(),
            updatedAt: serverNow(),
          });
        }

        return newProfile;
      });

      res.json({ profile: serializeUserDoc(profileData) });
    } catch (err) {
      handleServerError(res, err, 'Impossible d’initialiser le profil.');
    }
  });

  // -------------------------------------------------------------------------
  // Account Security: Forgot Password (ID request), Password-Change Ack & Recovery Email
  // Never accepts, stores, or logs any plaintext password in Firestore or audit logs.
  // -------------------------------------------------------------------------
  app.post('/api/auth/request-id-reset', async (req: Request, res: Response) => {
    const rawId = typeof req.body?.playerId === 'string' ? req.body.playerId.trim().toUpperCase() : '';
    const cleaned = rawId.replace(/[^A-Z0-9-]/g, '').slice(0, 20);
    const contact = typeof req.body?.contact === 'string' ? req.body.contact.trim().slice(0, 120) : '';
    const numMatch = /^(?:ID-?)?([0-9]+)$/.exec(cleaned);
    const normalizedId = numMatch
      ? String(Number(numMatch[1]))
      : cleaned.startsWith('RF') && cleaned.length === 8
      ? `RF-${cleaned.slice(2)}`
      : cleaned;

    // Anti-enumeration: always return the same generic confirmation response.
    const genericOk = {
      ok: true,
      message:
        'Si cet identifiant existe, une demande de réinitialisation a été transmise à l’administrateur. Vous pouvez également utiliser votre email si votre compte y est lié.',
    };

    if (!normalizedId || (!/^\d+$/.test(normalizedId) && !/^RF-[A-Z0-9]{6}$/.test(normalizedId))) {
      res.status(400).json({ error: 'Identifiant joueur invalide (ex. 1, 2, 3…).' });
      return;
    }

    try {
      const pidSnap = await adminDb.collection('playerIds').doc(normalizedId).get();
      if (pidSnap.exists) {
        const uid = String(pidSnap.data()?.uid || '');
        if (uid) {
          await adminDb.collection('users').doc(uid).set(
            {
              passwordResetRequested: true,
              passwordResetRequestedAt: serverNow(),
              updatedAt: serverNow(),
            },
            { merge: true }
          );
          await writeAuditLog({
            actorUid: uid,
            actorRole: 'system',
            action: 'password_reset_requested',
            targetId: uid,
            details: `Demande de réinitialisation de mot de passe pour l’ID ${normalizedId}${contact ? ' (contact fourni)' : ''}.`,
            meta: contact ? { hasContact: true } : {},
          });
        }
      }
      res.json(genericOk);
    } catch (err) {
      handleServerError(res, err, 'Impossible d’enregistrer la demande pour le moment.');
    }
  });

  app.post('/api/auth/password-changed-ack', requireVerifiedAuth, async (req: AuthenticatedRequest, res: Response) => {
    const uid = req.authUid!;
    try {
      await adminDb.collection('users').doc(uid).set(
        {
          mustChangePassword: false,
          passwordResetRequested: false,
          lastPasswordChangeAt: serverNow(),
          updatedAt: serverNow(),
        },
        { merge: true }
      );
      await writeAuditLog({
        actorUid: uid,
        actorEmail: req.authEmail,
        actorRole: 'system',
        action: 'password_changed',
        targetId: uid,
        details: 'Mot de passe modifié par le titulaire du compte.',
      });
      res.json({ ok: true });
    } catch (err) {
      handleServerError(res, err, 'Mise à jour du suivi de sécurité impossible.');
    }
  });

  app.post('/api/auth/recovery-email', requireVerifiedAuth, async (req: AuthenticatedRequest, res: Response) => {
    const uid = req.authUid!;
    const rawEmail = typeof req.body?.recoveryEmail === 'string' ? req.body.recoveryEmail.trim().toLowerCase() : '';
    if (rawEmail && (!isValidEmail(rawEmail) || isSyntheticPlayerEmail(rawEmail))) {
      res.status(400).json({ error: 'Veuillez saisir une adresse email réelle valide.' });
      return;
    }
    try {
      await adminDb.collection('users').doc(uid).set(
        {
          recoveryEmail: rawEmail,
          updatedAt: serverNow(),
        },
        { merge: true }
      );
      res.json({ ok: true, recoveryEmail: rawEmail });
    } catch (err) {
      handleServerError(res, err, 'Enregistrement de l’email de secours impossible.');
    }
  });

  // -------------------------------------------------------------------------
  // Apply Referral Code (atomic, once per account)
  // -------------------------------------------------------------------------
  app.post('/api/wallet/referral/apply', requireVerifiedAuth, async (req: AuthenticatedRequest, res: Response) => {
    const uid = req.authUid!;
    const code = normalizeReferralCode(req.body?.code);
    if (code.length < 6) {
      res.status(400).json({ error: 'Code de parrainage invalide (6 à 12 caractères).' });
      return;
    }

    try {
      const result = await adminDb.runTransaction(async (t) => {
        const userRef = adminDb.collection('users').doc(uid);
        const codeRef = adminDb.collection('referralCodes').doc(code);
        const [userSnap, codeSnap] = await Promise.all([t.get(userRef), t.get(codeRef)]);
        if (!userSnap.exists) throw new Error('Compte introuvable.');
        const userData = userSnap.data()!;
        if (userData.referredByUid) throw new Error('Votre compte est déjà lié à un parrain.');
        if (userData.referralCode === code) throw new Error('Auto-parrainage non autorisé.');
        if (!codeSnap.exists) throw new Error('Code de parrainage introuvable.');

        const codeData = codeSnap.data()!;
        if (!codeData.ownerUid || codeData.ownerUid === uid) {
          throw new Error('Auto-parrainage non autorisé.');
        }

        t.set(adminDb.collection('referrals').doc(uid), {
          referralId: uid,
          referrerUid: codeData.ownerUid,
          referredUid: uid,
          referredLabel: maskLabel(String(userData.displayName || 'Joueur')),
          codeUsed: code,
          qualified: false,
          firstDepositXof: 0,
          bonusPaidXof: 0,
          commissionEarnedXof: 0,
          createdAt: serverNow(),
          updatedAt: serverNow(),
        });
        t.update(userRef, {
          referredByUid: codeData.ownerUid,
          referredByCode: code,
          updatedAt: serverNow(),
        });
        return { ownerLabel: String(codeData.ownerLabel || 'Parrain') };
      });
      res.json(result);
    } catch (err) {
      handleServerError(res, err, 'Impossible d’appliquer ce code de parrainage.');
    }
  });

  // -------------------------------------------------------------------------
  // Transfer Affiliate Balance to Game Balance (atomic)
  // -------------------------------------------------------------------------
  app.post('/api/wallet/affiliate/transfer', requireVerifiedAuth, async (req: AuthenticatedRequest, res: Response) => {
    const uid = req.authUid!;
    const requestedAmount =
      req.body?.amount !== undefined ? parsePositiveAmount(req.body.amount, AFFILIATE_MIN_TRANSFER_XOF, 100_000_000) : null;

    try {
      const result = await adminDb.runTransaction(async (t) => {
        const userRef = adminDb.collection('users').doc(uid);
        const userSnap = await t.get(userRef);
        if (!userSnap.exists) throw new Error('Compte introuvable.');
        const userData = userSnap.data()!;
        const avail = Math.floor(Number(userData.affiliateBalanceXof || 0));
        const amount = requestedAmount ?? avail;

        if (amount < AFFILIATE_MIN_TRANSFER_XOF) {
          throw new Error(`Transfert minimum : ${AFFILIATE_MIN_TRANSFER_XOF} XOF.`);
        }
        if (amount > avail) {
          throw new Error('Solde d’affiliation insuffisant.');
        }

        const txId = generateId('AFF-TR');
        t.update(userRef, {
          affiliateBalanceXof: FieldValue.increment(-amount),
          balanceXof: FieldValue.increment(amount),
          updatedAt: serverNow(),
        });
        t.set(adminDb.collection('transactions').doc(txId), {
          txId,
          userId: uid,
          userLabel: String(userData.displayName || 'Joueur'),
          type: 'affiliate_transfer',
          amountXof: amount,
          feeXof: 0,
          currency: 'XOF',
          status: 'completed',
          provider: 'system',
          network: '',
          country: '',
          phone: '',
          agentUid: '',
          otpCode: '',
          providerRef: txId,
          note: 'Transfert gains affiliation vers solde jeu',
          sandbox: false,
          createdAt: serverNow(),
          updatedAt: serverNow(),
        });

        return {
          transferredXof: amount,
          balanceXof: Number(userData.balanceXof || 0) + amount,
          affiliateBalanceXof: avail - amount,
        };
      });
      res.json(result);
    } catch (err) {
      handleServerError(res, err, 'Impossible de transférer le solde d’affiliation.');
    }
  });

  // -------------------------------------------------------------------------
  // Authoritative Spin (atomic bet check + draw + settlement on Jouer mode)
  // -------------------------------------------------------------------------
  app.post('/api/game/spin', async (req: AuthenticatedRequest, res: Response) => {
    await extractOptionalAuth(req);
    if (req.authUid) {
      const adminFlag = await isUserAdmin(req.authUid, req.authEmail, req.authEmailVerified);
      if (adminFlag) {
        res.status(403).json({ error: 'Les comptes Administrateur ne sont pas autorisés à jouer.' });
        return;
      }
      try {
        const roleSnap = await adminDb.collection('users').doc(req.authUid).get();
        const role = String(roleSnap.data()?.role || 'player');
        if (role === 'agent' || role === 'admin') {
          res.status(403).json({ error: 'Les comptes Agent et Administrateur ne sont pas autorisés à jouer.' });
          return;
        }
      } catch {
        // Proceed only for unprivileged demo if Firestore is transiently unavailable
      }
    }
    const mode = req.body?.mode === 'gratuit' ? 'gratuit' : 'jouer';
    const settings = await getPlatformSettings();
    if (mode === 'jouer' && (!REAL_MONEY_ENABLED || !settings.realMoneyEnabled)) {
      res.status(423).json({ error: 'Mode argent réel temporairement désactivé par l’administration.' });
      return;
    }
    const rtp = mode === 'gratuit' ? 0.95 : 0.7;

    const rawBets = Array.isArray(req.body?.bets) ? req.body.bets : null;
    if (mode === 'jouer' && rawBets) {
      const authorized = await isAuthorizedPlayerIdentity(req);
      if (!authorized) {
        res.status(req.authUid ? 403 : 401).json({
          error: 'Connexion requise pour miser en mode Jouer.',
        });
        return;
      }
    }
    const shouldSettleCloud = Boolean(req.authUid && mode === 'jouer' && rawBets);

    if (!shouldSettleCloud) {
      const targetSlot = drawSecureTargetSlot(rtp);
      res.json({
        targetSlot,
        symbolId: TRACK_ORDER[targetSlot],
        mode,
        settledOnServer: false,
      });
      return;
    }

    if (rawBets.length !== 6) {
      res.status(400).json({ error: 'Grille de mises invalide.' });
      return;
    }

    const bets: number[] = [];
    let totalBet = 0;
    for (const v of rawBets) {
      const n = Number(v);
      if (!Number.isFinite(n) || !Number.isInteger(n) || n < 0 || n > settings.maxBetXof) {
        res.status(400).json({ error: 'Montant de mise invalide.' });
        return;
      }
      bets.push(n);
      totalBet += n;
    }
    if (totalBet < settings.minBetXof) {
      res.status(400).json({ error: `Mise minimale de ${settings.minBetXof} XOF requise.` });
      return;
    }
    if (totalBet > settings.maxBetXof) {
      res.status(400).json({ error: `Mise totale maximale : ${settings.maxBetXof.toLocaleString('fr-FR')} XOF.` });
      return;
    }

    try {
      const uid = req.authUid!;
      const outcome = await adminDb.runTransaction(async (t) => {
        const userRef = adminDb.collection('users').doc(uid);
        const snap = await t.get(userRef);
        if (!snap.exists) {
          throw new Error('Compte joueur introuvable.');
        }
        const currentBalance = Number(snap.data()?.balanceXof || 0);
        if (currentBalance < totalBet) {
          throw new Error('Solde insuffisant.');
        }

        const targetSlot = drawSecureTargetSlot(rtp);
        const symbolId = TRACK_ORDER[targetSlot];
        const gain =
          symbolId !== 6 ? (bets[symbolId] ?? 0) * SYMBOL_MULTIPLIERS[symbolId] : 0;
        const delta = gain - totalBet;
        const roundId = generateId('RND');

        t.update(userRef, {
          balanceXof: FieldValue.increment(delta),
          totalWageredXof: FieldValue.increment(totalBet),
          totalWonXof: FieldValue.increment(gain),
          updatedAt: serverNow(),
        });

        t.set(adminDb.collection('gameRounds').doc(roundId), {
          roundId,
          userId: uid,
          mode,
          bets,
          totalBetXof: totalBet,
          targetSlot,
          symbolId,
          multiplier: symbolId !== 6 ? SYMBOL_MULTIPLIERS[symbolId] : 0,
          gainXof: gain,
          netXof: delta,
          balanceAfterXof: currentBalance + delta,
          createdAt: serverNow(),
        });

        return {
          roundId,
          targetSlot,
          symbolId,
          mode,
          totalBet,
          gain,
          balanceXof: currentBalance + delta,
          settledOnServer: true,
        };
      });

      res.json(outcome);
    } catch (err) {
      handleServerError(res, err, 'Impossible de valider le lancer.');
    }
  });

  // Player real-money game rounds history (owner only)
  app.get('/api/game/rounds', requireVerifiedAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const uid = req.authUid!;
      const snap = await adminDb
        .collection('gameRounds')
        .where('userId', '==', uid)
        .limit(50)
        .get();
      const rounds = snap.docs
        .map((d) => serializeUserDoc(d.data()))
        .filter(Boolean)
        .sort((a, b) => String((b as { createdAt?: string }).createdAt || '').localeCompare(String((a as { createdAt?: string }).createdAt || '')));
      res.json({ rounds });
    } catch (err) {
      handleServerError(res, err, 'Impossible de charger l’historique des parties.');
    }
  });

  // -------------------------------------------------------------------------
  // SasPay Softpay Deposit (Idempotency-Key, envelope unwrap, checkout_url)
  // -------------------------------------------------------------------------
  app.post('/api/payments/saspay/deposit', requireVerifiedAuth, async (req: AuthenticatedRequest, res: Response) => {
    const uid = req.authUid!;
    const settings = await getPlatformSettings();
    if (!REAL_MONEY_ENABLED || !settings.realMoneyEnabled) {
      res.status(423).json({ error: 'Les dépôts sont temporairement suspendus par l’administration.' });
      return;
    }
    const amount = parsePositiveAmount(req.body?.amount, settings.minDepositXof, settings.maxDepositXof);
    const country = typeof req.body?.country === 'string' ? req.body.country.toUpperCase() : '';
    const network = typeof req.body?.network === 'string' ? req.body.network.toLowerCase() : '';
    const phone = sanitizePhone(req.body?.phone);
    const otp = typeof req.body?.otp === 'string' ? req.body.otp.trim().slice(0, 12) : '';
    const idempotencyKey = resolveIdempotencyKey(req.body?.idempotencyKey || req.headers['idempotency-key']);
    const email = isValidEmail(req.body?.email)
      ? req.body.email.trim()
      : req.authEmail || 'joueur@ronde-fruits.app';
    const description =
      typeof req.body?.description === 'string'
        ? req.body.description.trim().slice(0, 120)
        : 'Dépôt BETCASHIN';

    if (!amount) {
      res.status(400).json({
        error: `Montant invalide (entre ${settings.minDepositXof.toLocaleString('fr-FR')} et ${settings.maxDepositXof.toLocaleString('fr-FR')} XOF).`,
      });
      return;
    }
    if (!isCountryNetworkMatch(country, network)) {
      res.status(400).json({ error: 'Le réseau Mobile Money ne correspond pas au pays sélectionné.' });
      return;
    }
    if (!phone) {
      res.status(400).json({ error: 'Numéro de téléphone invalide.' });
      return;
    }
    if (settings.dailyDepositLimitXof > 0) {
      const todayDeposited = await getUserDailyVolumeXof(uid, ['deposit_saspay', 'deposit_agent']).catch(() => 0);
      if (todayDeposited + amount > settings.dailyDepositLimitXof) {
        res.status(400).json({
          error: `Plafond quotidien de dépôt atteint (${settings.dailyDepositLimitXof.toLocaleString('fr-FR')} XOF/jour).`,
        });
        return;
      }
    }

    let providerRef = '';
    let checkoutUrl: string | null = null;
    let mappedStatus: 'completed' | 'pending' | 'failed' = 'pending';
    let sandbox = true;
    let feeXof = 0;
    let netAmountXof: number | null = null;
    let message: string | undefined;

    if (!SASPAY_API_KEY) {
      providerRef = `SP-SBX-IN-${Date.now()}-${crypto.randomInt(1000, 9999)}`;
      mappedStatus = 'completed';
      sandbox = true;
      message =
        'Dépôt validé en mode Sandbox local (ajoutez SASPAY_API_KEY dans Settings → Secrets pour appeler SasPay).';
    } else {
      try {
        const nameParts = splitCustomerName(req.authName || email.split('@')[0] || 'Joueur');
        const payload: Record<string, unknown> = {
          amount: formatSasPayAmount(amount),
          currency: 'XOF',
          country,
          network,
          description,
          customer: {
            email,
            first_name: nameParts.first_name,
            last_name: nameParts.last_name,
            phone,
          },
          metadata: { uid, source: 'ronde-des-fruits' },
        };
        if (otp) payload.otp = otp;

        const result = await saspayFetch('/payments/softpay/', {
          method: 'POST',
          body: payload,
          idempotencyKey,
        });
        if (!result.ok) {
          sendSasPayError(res, result, 'Échec de la requête SasPay Softpay.');
          return;
        }

        const inner = unwrapSasPayPayload(result.data);
        providerRef = String(inner.id || `SP-${Date.now()}`);
        checkoutUrl = isSafeHttpsUrl(inner.checkout_url) ? inner.checkout_url : null;
        const initialStatus = mapSasPayStatus(inner.status);
        // Per official spec: only deliver after GET /payments/{payment_id}/verify/ returns SUCCESS
        if (initialStatus === 'completed' && inner.id) {
          const verifyRes = await saspayFetch(`/payments/${encodeURIComponent(providerRef)}/verify/`, {
            method: 'GET',
          });
          if (verifyRes.ok) {
            const vInner = unwrapSasPayPayload(verifyRes.data);
            mappedStatus = mapSasPayStatus(vInner.status);
            netAmountXof = parseSasPayDecimalToIntXof(vInner.net_amount);
            const debitedXof = parseSasPayDecimalToIntXof(vInner.debited_amount);
            if (debitedXof !== null && netAmountXof !== null && debitedXof >= netAmountXof) {
              feeXof = debitedXof - netAmountXof;
            }
          } else {
            mappedStatus = 'pending';
          }
        } else {
          mappedStatus = initialStatus === 'failed' ? 'failed' : 'pending';
        }
        sandbox = SASPAY_MODE !== 'live';
      } catch {
        res.status(502).json({ error: 'Impossible de joindre l’API SasPay.' });
        return;
      }
    }

    try {
      const txId = generateId('SP-IN');
      const ledgerResult = await adminDb.runTransaction(async (t) => {
        const userRef = adminDb.collection('users').doc(uid);
        const userSnap = await t.get(userRef);
        if (!userSnap.exists) throw new Error('Compte introuvable.');
        const userLabel = String(userSnap.data()?.displayName || 'Joueur');

        let bonusAwarded = 0;
        let newBalanceXof = Number(userSnap.data()?.balanceXof || 0);
        if (mappedStatus === 'completed') {
          const creditAmount = netAmountXof && netAmountXof > 0 ? netAmountXof : amount;
          const credited = await creditCompletedDepositInTransaction(t, {
            userId: uid,
            depositAmountXof: creditAmount,
            overrides: affiliateOverridesFromSettings(settings),
          });
          bonusAwarded = credited.bonusAwarded;
          newBalanceXof = credited.newBalanceXof;
        }

        t.set(adminDb.collection('transactions').doc(txId), {
          txId,
          userId: uid,
          userLabel,
          type: 'deposit_saspay',
          amountXof: amount,
          feeXof,
          currency: 'XOF',
          status: mappedStatus,
          provider: 'saspay',
          network,
          country,
          phone: phone.slice(0, 24),
          agentUid: '',
          otpCode: '',
          providerRef,
          note: checkoutUrl
            ? 'Validation requise sur la page SasPay'
            : sandbox
            ? 'Dépôt SasPay Sandbox'
            : 'Dépôt SasPay Mobile Money',
          sandbox,
          createdAt: serverNow(),
          updatedAt: serverNow(),
        });

        return { bonusAwarded, newBalanceXof };
      });

      res.json({
        txId,
        sandbox,
        status: mappedStatus,
        providerRef,
        checkoutUrl,
        amountXof: amount,
        netAmountXof,
        feeXof,
        currency: 'XOF',
        bonusAwarded: ledgerResult.bonusAwarded,
        balanceXof: ledgerResult.newBalanceXof,
        message,
      });
    } catch (err) {
      handleServerError(res, err, 'Erreur lors de l’enregistrement du dépôt.');
    }
  });

  // -------------------------------------------------------------------------
  // SasPay Hosted Checkout Session (official route: POST /checkout-sessions/)
  // -------------------------------------------------------------------------
  app.post('/api/payments/saspay/checkout', requireVerifiedAuth, async (req: AuthenticatedRequest, res: Response) => {
    const uid = req.authUid!;
    const settings = await getPlatformSettings();
    if (!REAL_MONEY_ENABLED || !settings.realMoneyEnabled) {
      res.status(423).json({ error: 'Les dépôts sont temporairement suspendus par l’administration.' });
      return;
    }
    const amount = parsePositiveAmount(req.body?.amount, settings.minDepositXof, settings.maxDepositXof);
    const email = isValidEmail(req.body?.email)
      ? req.body.email.trim()
      : req.authEmail || 'joueur@ronde-fruits.app';
    const customerName =
      typeof req.body?.customerName === 'string' && req.body.customerName.trim()
        ? req.body.customerName.trim().slice(0, 80)
        : req.authName || email.split('@')[0] || 'Joueur';
    const description =
      typeof req.body?.description === 'string'
        ? req.body.description.trim().slice(0, 120)
        : 'Recharge BETCASHIN';

    if (!amount) {
      res.status(400).json({
        error: `Montant invalide (entre ${settings.minDepositXof.toLocaleString('fr-FR')} et ${settings.maxDepositXof.toLocaleString('fr-FR')} XOF).`,
      });
      return;
    }
    if (settings.dailyDepositLimitXof > 0) {
      const todayDeposited = await getUserDailyVolumeXof(uid, ['deposit_saspay', 'deposit_agent']).catch(() => 0);
      if (todayDeposited + amount > settings.dailyDepositLimitXof) {
        res.status(400).json({
          error: `Plafond quotidien de dépôt atteint (${settings.dailyDepositLimitXof.toLocaleString('fr-FR')} XOF/jour).`,
        });
        return;
      }
    }

    if (!SASPAY_API_KEY) {
      res.json({
        sandbox: true,
        providerRef: `SP-SBX-CHK-${Date.now()}`,
        checkoutUrl: null,
        message:
          'Checkout SasPay simulé en mode Sandbox (ajoutez SASPAY_API_KEY dans Settings → Secrets pour générer un lien de paiement réel).',
      });
      return;
    }

    try {
      const origin = resolveSafeReturnOrigin(req);
      const result = await saspayFetch('/checkout-sessions/', {
        method: 'POST',
        body: {
          amount: formatSasPayAmount(amount),
          currency: 'XOF',
          description,
          customer_email: email,
          customer_name: customerName,
          return_url: origin,
          metadata: { uid, source: 'ronde-des-fruits' },
        },
      });
      if (!result.ok) {
        sendSasPayError(res, result, 'Échec de création de session SasPay Checkout.');
        return;
      }

      const inner = unwrapSasPayPayload(result.data);
      const providerRef = String(inner.id || inner.slug || `SP-CHK-${Date.now()}`);
      const checkoutUrl = isSafeHttpsUrl(inner.checkout_url) ? inner.checkout_url : null;

      const txId = generateId('SP-CHK');
      const userSnap = await adminDb.collection('users').doc(uid).get();
      const userLabel = String(userSnap.data()?.displayName || customerName);

      await adminDb.collection('transactions').doc(txId).set({
        txId,
        userId: uid,
        userLabel,
        type: 'deposit_saspay',
        amountXof: amount,
        feeXof: 0,
        currency: 'XOF',
        status: 'pending',
        provider: 'saspay',
        network: 'checkout',
        country: '',
        phone: '',
        agentUid: '',
        otpCode: '',
        providerRef,
        note: 'Session SasPay Checkout en attente',
        sandbox: SASPAY_MODE !== 'live',
        createdAt: serverNow(),
        updatedAt: serverNow(),
      });

      res.json({
        txId,
        sandbox: SASPAY_MODE !== 'live',
        providerRef,
        checkoutUrl,
      });
    } catch (err) {
      handleServerError(res, err, 'Impossible de joindre l’API SasPay Checkout.');
    }
  });

  // -------------------------------------------------------------------------
  // Verify Payment (GET /payments/{payment_id}/verify/) — delivers only on SUCCESS
  // -------------------------------------------------------------------------
  app.get('/api/payments/saspay/payment/:paymentId/verify', requireVerifiedAuth, async (req: AuthenticatedRequest, res: Response) => {
    const paymentId = String(req.params.paymentId || '').trim();
    if (!/^[a-zA-Z0-9_\-]{3,128}$/.test(paymentId)) {
      res.status(400).json({ error: 'Identifiant de paiement invalide.' });
      return;
    }
    if (!SASPAY_API_KEY) {
      res.json({ sandbox: true, paymentId, status: 'completed', settled: false });
      return;
    }
    try {
      const access = await assertTransactionAccess(paymentId, req);
      if (!access.allowed) {
        res.status(access.status).json({ error: access.error });
        return;
      }
      const result = await saspayFetch(`/payments/${encodeURIComponent(paymentId)}/verify/`, {
        method: 'GET',
      });
      if (!result.ok) {
        sendSasPayError(res, result, 'Vérification impossible auprès de SasPay.');
        return;
      }
      const inner = unwrapSasPayPayload(result.data);
      const mappedStatus = mapSasPayStatus(inner.status);
      const netAmountXof = parseSasPayDecimalToIntXof(inner.net_amount);
      const debitedAmountXof = parseSasPayDecimalToIntXof(inner.debited_amount);

      const settlement = await settlePendingSasPayDepositByRef(paymentId, mappedStatus, {
        netAmountXof,
        chargedXof: debitedAmountXof,
        note:
          mappedStatus === 'completed'
            ? 'Confirmé par vérification SasPay (SUCCESS)'
            : mappedStatus === 'failed'
            ? 'Échec confirmé par SasPay'
            : 'Paiement en attente de confirmation SasPay',
      });

      res.json({
        sandbox: SASPAY_MODE !== 'live',
        paymentId,
        rawStatus: String(inner.status || 'PENDING'),
        netAmountXof,
        debitedAmountXof,
        chargedXof: debitedAmountXof,
        currency: String(inner.currency || 'XOF'),
        ...settlement,
      });
    } catch (err) {
      handleServerError(res, err, 'Erreur réseau lors de la vérification SasPay.');
    }
  });

  // Check hosted Checkout session status (GET /checkout-sessions/{id}/status/)
  app.get('/api/payments/saspay/checkout/:sessionId/status', requireVerifiedAuth, async (req: AuthenticatedRequest, res: Response) => {
    const sessionId = String(req.params.sessionId || '').trim();
    if (!/^[a-zA-Z0-9_\-]{3,128}$/.test(sessionId)) {
      res.status(400).json({ error: 'Identifiant de session Checkout invalide.' });
      return;
    }
    if (!SASPAY_API_KEY) {
      res.json({ sandbox: true, sessionId, status: 'pending', settled: false });
      return;
    }
    try {
      const access = await assertTransactionAccess(sessionId, req);
      if (!access.allowed) {
        res.status(access.status).json({ error: access.error });
        return;
      }
      const result = await saspayFetch(`/checkout-sessions/${encodeURIComponent(sessionId)}/status/`, {
        method: 'GET',
      });
      if (!result.ok) {
        sendSasPayError(res, result, 'Vérification de la session Checkout impossible.');
        return;
      }
      const inner = unwrapSasPayPayload(result.data);
      const sessionStatus = String(inner.status || '').toUpperCase();
      const txIdFromSession = typeof inner.transaction_id === 'string' ? inner.transaction_id.trim() : '';
      let rawStatus = String(inner.transaction_status || inner.status || 'PENDING').toUpperCase();
      let mappedStatus = mapSasPayStatus(inner.transaction_status);
      let netAmountXof: number | null = null;
      let debitedAmountXof: number | null = null;

      // Per official spec: confirm underlying payment via GET /payments/{id}/verify/ before crediting
      if ((mappedStatus === 'completed' || sessionStatus === 'PAID') && /^[a-zA-Z0-9_\-]{3,128}$/.test(txIdFromSession)) {
        const verifyRes = await saspayFetch(`/payments/${encodeURIComponent(txIdFromSession)}/verify/`, {
          method: 'GET',
        });
        if (verifyRes.ok) {
          const vInner = unwrapSasPayPayload(verifyRes.data);
          rawStatus = String(vInner.status || rawStatus).toUpperCase();
          mappedStatus = mapSasPayStatus(vInner.status);
          netAmountXof = parseSasPayDecimalToIntXof(vInner.net_amount);
          debitedAmountXof = parseSasPayDecimalToIntXof(vInner.debited_amount);
        } else {
          mappedStatus = 'pending';
        }
      } else if (sessionStatus === 'CANCELLED' || sessionStatus === 'EXPIRED') {
        mappedStatus = 'failed';
      }

      const settlement = await settlePendingSasPayDepositByRef(sessionId, mappedStatus, {
        netAmountXof,
        chargedXof: debitedAmountXof,
        note:
          mappedStatus === 'completed'
            ? 'Checkout confirmé par vérification SasPay (SUCCESS)'
            : mappedStatus === 'failed'
            ? 'Checkout expiré, annulé ou échoué'
            : 'Session Checkout en attente',
      });
      res.json({
        sandbox: SASPAY_MODE !== 'live',
        sessionId,
        rawStatus,
        ...settlement,
      });
    } catch (err) {
      handleServerError(res, err, 'Erreur réseau lors de la vérification Checkout.');
    }
  });

  // Confirm post-push OTP (POST /payments/{payment_id}/confirm-otp/)
  app.post('/api/payments/saspay/payment/:paymentId/confirm-otp', requireVerifiedAuth, async (req: AuthenticatedRequest, res: Response) => {
    const paymentId = String(req.params.paymentId || '').trim();
    const otp = String(req.body?.otp || '').trim().slice(0, 12);
    if (!/^[a-zA-Z0-9_\-]{3,128}$/.test(paymentId) || !otp) {
      res.status(400).json({ error: 'Identifiant de paiement ou code OTP manquant.' });
      return;
    }
    if (!SASPAY_API_KEY) {
      res.json({ sandbox: true, paymentId, status: 'completed', settled: false });
      return;
    }
    try {
      const access = await assertTransactionAccess(paymentId, req);
      if (!access.allowed) {
        res.status(access.status).json({ error: access.error });
        return;
      }
      const result = await saspayFetch(`/payments/${encodeURIComponent(paymentId)}/confirm-otp/`, {
        method: 'POST',
        body: { otp },
      });
      if (!result.ok) {
        sendSasPayError(res, result, 'Code OTP refusé par SasPay.');
        return;
      }
      const inner = unwrapSasPayPayload(result.data);
      let mappedStatus = mapSasPayStatus(inner.status);
      let netAmountXof: number | null = null;
      let debitedAmountXof: number | null = null;

      // Per official spec: confirm final SUCCESS via GET /payments/{id}/verify/ before crediting
      if (mappedStatus === 'completed') {
        const verifyRes = await saspayFetch(`/payments/${encodeURIComponent(paymentId)}/verify/`, {
          method: 'GET',
        });
        if (verifyRes.ok) {
          const vInner = unwrapSasPayPayload(verifyRes.data);
          mappedStatus = mapSasPayStatus(vInner.status);
          netAmountXof = parseSasPayDecimalToIntXof(vInner.net_amount);
          debitedAmountXof = parseSasPayDecimalToIntXof(vInner.debited_amount);
        } else {
          mappedStatus = 'pending';
        }
      }

      const settlement = await settlePendingSasPayDepositByRef(paymentId, mappedStatus, {
        netAmountXof,
        chargedXof: debitedAmountXof,
        note: mappedStatus === 'completed' ? 'Confirmé par OTP et vérification SasPay (SUCCESS)' : undefined,
      });
      res.json({ sandbox: SASPAY_MODE !== 'live', paymentId, rawStatus: String(inner.status || 'PENDING'), ...settlement });
    } catch (err) {
      handleServerError(res, err, 'Erreur lors de la confirmation OTP SasPay.');
    }
  });

  // Retry failed payment (POST /payments/{payment_id}/retry/) with Idempotency-Key
  app.post('/api/payments/saspay/payment/:paymentId/retry', requireVerifiedAuth, async (req: AuthenticatedRequest, res: Response) => {
    const paymentId = String(req.params.paymentId || '').trim();
    const idempotencyKey = resolveIdempotencyKey(req.body?.idempotencyKey || req.headers['idempotency-key']);
    if (!/^[a-zA-Z0-9_\-]{3,128}$/.test(paymentId)) {
      res.status(400).json({ error: 'Identifiant de paiement invalide.' });
      return;
    }
    if (!SASPAY_API_KEY) {
      res.json({ sandbox: true, paymentId, status: 'pending' });
      return;
    }
    try {
      const access = await assertTransactionAccess(paymentId, req);
      if (!access.allowed) {
        res.status(access.status).json({ error: access.error });
        return;
      }
      const retryBody: Record<string, unknown> = {};
      if (Array.isArray(req.body?.methods)) {
        const filteredMethods = req.body.methods
          .map((m: unknown) => String(m || '').toLowerCase().trim())
          .filter((m: string) => ALLOWED_NETWORKS.has(m))
          .slice(0, 5);
        if (filteredMethods.length > 0) {
          retryBody.methods = filteredMethods;
        }
      }
      if (typeof req.body?.preferred_gateway === 'string' && req.body.preferred_gateway.trim()) {
        retryBody.preferred_gateway = req.body.preferred_gateway.trim().slice(0, 64);
      }

      const result = await saspayFetch(`/payments/${encodeURIComponent(paymentId)}/retry/`, {
        method: 'POST',
        body: Object.keys(retryBody).length > 0 ? retryBody : undefined,
        idempotencyKey,
      });
      if (!result.ok) {
        sendSasPayError(res, result, 'Relance du paiement SasPay impossible.');
        return;
      }
      const inner = unwrapSasPayPayload(result.data);
      res.json({
        sandbox: SASPAY_MODE !== 'live',
        paymentId,
        status: mapSasPayStatus(inner.status),
        checkoutUrl: isSafeHttpsUrl(inner.checkout_url) ? inner.checkout_url : null,
      });
    } catch (err) {
      handleServerError(res, err, 'Erreur lors de la relance du paiement.');
    }
  });

  // Player self-cancel for their own abandoned pending deposit (SasPay or Agent)
  app.post('/api/wallet/transactions/cancel', requireVerifiedAuth, async (req: AuthenticatedRequest, res: Response) => {
    const callerUid = req.authUid!;
    const refOrTxId = String(req.body?.txId || req.body?.providerRef || '').trim();
    if (!/^[a-zA-Z0-9_\-]{3,128}$/.test(refOrTxId)) {
      res.status(400).json({ error: 'Référence de transaction invalide.' });
      return;
    }
    try {
      const result = await adminDb.runTransaction(async (t) => {
        let txRef = adminDb.collection('transactions').doc(refOrTxId);
        let snap = await t.get(txRef);
        if (!snap.exists) {
          const byProviderRef = await t.get(
            adminDb.collection('transactions').where('providerRef', '==', refOrTxId).limit(1)
          );
          if (byProviderRef.empty) {
            throw new Error('Transaction introuvable.');
          }
          txRef = byProviderRef.docs[0].ref;
          snap = byProviderRef.docs[0];
        }
        const tx = snap.data()!;
        if (tx.userId !== callerUid) {
          const err = new Error('Accès refusé à cette transaction.') as Error & { statusCode?: number };
          err.statusCode = 403;
          throw err;
        }
        if (tx.status !== 'pending') {
          throw new Error('Seule une demande de dépôt en attente peut être annulée.');
        }
        if (tx.type !== 'deposit_saspay' && tx.type !== 'deposit_agent') {
          throw new Error('Les retraits ne peuvent pas être annulés directement. Contactez le support.');
        }
        t.update(txRef, {
          status: 'cancelled',
          note: 'Annulé par le joueur',
          updatedAt: serverNow(),
        });
        return {
          txId: String(tx.txId || snap.id),
          providerRef: String(tx.providerRef || ''),
          status: 'cancelled' as const,
        };
      });
      res.json(result);
    } catch (err) {
      if (err && typeof err === 'object' && (err as { statusCode?: number }).statusCode === 403) {
        res.status(403).json({ error: 'Accès refusé à cette transaction.' });
        return;
      }
      handleServerError(res, err, 'Impossible d’annuler cette demande.');
    }
  });

  // Admin SasPay diagnostics (GET /countries/ + GET /pricing/my-rates/)
  app.get('/api/payments/saspay/diagnostics', requireVerifiedAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const adminFlag = await isUserAdmin(req.authUid!, req.authEmail, req.authEmailVerified);
      if (!adminFlag) {
        res.status(403).json({ error: 'Accès administrateur requis.' });
        return;
      }
      const countriesRes = await saspayFetch('/countries/', { method: 'GET', auth: false });
      const ratesRes = SASPAY_API_KEY
        ? await saspayFetch('/pricing/my-rates/', { method: 'GET' })
        : null;
      let outboundIp: string | null = null;
      try {
        const ipRes = await fetch('https://api.ipify.org?format=json', {
          signal: AbortSignal.timeout(2500),
        });
        if (ipRes.ok) {
          const ipData = (await ipRes.json()) as { ip?: unknown };
          if (typeof ipData.ip === 'string' && /^[0-9a-fA-F.:]{3,45}$/.test(ipData.ip)) {
            outboundIp = ipData.ip;
          }
        }
      } catch {
        outboundIp = null;
      }

      res.json({
        configured: Boolean(SASPAY_API_KEY),
        keyFormat: classifySasPayKeyFormat(SASPAY_API_KEY),
        keyLength: SASPAY_API_KEY.length,
        webhookConfigured: Boolean(SASPAY_WEBHOOK_SECRET),
        baseUrl: SASPAY_API_BASE_URL,
        baseUrlAutoCorrected: Boolean(SASPAY_RAW_BASE_URL && SASPAY_RAW_BASE_URL !== SASPAY_API_BASE_URL),
        outboundIp,
        mode: SASPAY_API_KEY ? SASPAY_MODE : 'sandbox',
        countriesOk: countriesRes.ok,
        ratesOk: ratesRes ? ratesRes.ok : false,
        ratesError:
          ratesRes && !ratesRes.ok
            ? mapSasPayErrorMessage(ratesRes.status, ratesRes.data, 'Clé API SasPay refusée.')
            : null,
        ratesPreview: ratesRes && ratesRes.ok ? unwrapSasPayPayload(ratesRes.data) : null,
      });
    } catch (err) {
      handleServerError(res, err, 'Diagnostic SasPay impossible.');
    }
  });

  // -------------------------------------------------------------------------
  // SasPay Payout (Idempotency-Key + atomic reserve + automatic refund on fail)
  // -------------------------------------------------------------------------
  app.post('/api/payments/saspay/payout', requireVerifiedAuth, async (req: AuthenticatedRequest, res: Response) => {
    const uid = req.authUid!;
    const settings = await getPlatformSettings();
    if (!REAL_MONEY_ENABLED || !settings.realMoneyEnabled) {
      res.status(423).json({ error: 'Les retraits sont temporairement suspendus par l’administration.' });
      return;
    }
    const amount = parsePositiveAmount(req.body?.amount, settings.minWithdrawXof, settings.maxWithdrawXof);
    const country = typeof req.body?.country === 'string' ? req.body.country.toUpperCase() : '';
    const network = typeof req.body?.network === 'string' ? req.body.network.toLowerCase() : '';
    const phone = sanitizePhone(req.body?.phone);
    const idempotencyKey = resolveIdempotencyKey(req.body?.idempotencyKey || req.headers['idempotency-key']);
    const recipientName =
      typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 80) : 'Joueur';

    if (!amount) {
      res.status(400).json({
        error: `Montant invalide (entre ${settings.minWithdrawXof.toLocaleString('fr-FR')} et ${settings.maxWithdrawXof.toLocaleString('fr-FR')} XOF).`,
      });
      return;
    }
    if (!isCountryNetworkMatch(country, network)) {
      res.status(400).json({ error: 'Le réseau Mobile Money ne correspond pas au pays sélectionné.' });
      return;
    }
    if (!phone) {
      res.status(400).json({ error: 'Numéro bénéficiaire invalide.' });
      return;
    }
    if (settings.dailyWithdrawLimitXof > 0) {
      const todayWithdrawn = await getUserDailyVolumeXof(uid, ['withdraw_saspay', 'withdraw_agent']).catch(() => 0);
      if (todayWithdrawn + amount > settings.dailyWithdrawLimitXof) {
        res.status(400).json({
          error: `Plafond quotidien de retrait atteint (${settings.dailyWithdrawLimitXof.toLocaleString('fr-FR')} XOF/jour).`,
        });
        return;
      }
    }

    const txId = generateId('SP-OUT');
    const sandbox = !SASPAY_API_KEY || SASPAY_MODE !== 'live';
    const requiresAdminApproval =
      settings.manualApprovalThresholdXof > 0 && amount >= settings.manualApprovalThresholdXof;

    // Phase 1: Atomically reserve funds in Firestore before contacting provider
    let reservedBalance = 0;
    try {
      reservedBalance = await adminDb.runTransaction(async (t) => {
        const userRef = adminDb.collection('users').doc(uid);
        const snap = await t.get(userRef);
        if (!snap.exists) throw new Error('Compte introuvable.');
        const data = snap.data()!;
        const current = Number(data.balanceXof || 0);
        if (current < amount) throw new Error('Solde insuffisant pour ce retrait.');

        t.update(userRef, {
          balanceXof: FieldValue.increment(-amount),
          totalWithdrawnXof: FieldValue.increment(amount),
          updatedAt: serverNow(),
        });
        t.set(adminDb.collection('transactions').doc(txId), {
          txId,
          userId: uid,
          userLabel: String(data.displayName || recipientName),
          type: 'withdraw_saspay',
          amountXof: amount,
          feeXof: 0,
          currency: 'XOF',
          status: 'pending',
          provider: 'saspay',
          network,
          country,
          phone: phone.slice(0, 24),
          agentUid: '',
          otpCode: '',
          providerRef: txId,
          requiresAdminApproval,
          note: requiresAdminApproval
            ? `En attente de validation admin (seuil ${settings.manualApprovalThresholdXof.toLocaleString('fr-FR')} XOF)`
            : sandbox
            ? 'Retrait SasPay Sandbox'
            : 'Retrait SasPay Mobile Money',
          sandbox,
          createdAt: serverNow(),
          updatedAt: serverNow(),
        });
        return current - amount;
      });
    } catch (err) {
      handleServerError(res, err, 'Impossible de réserver les fonds pour le retrait.');
      return;
    }

    // Anti-fraud manual review for payouts at or above configured threshold
    if (requiresAdminApproval) {
      await writeAuditLog({
        actorUid: uid,
        actorEmail: req.authEmail,
        actorRole: 'system',
        action: 'payout_held_for_review',
        targetId: txId,
        details: `Retrait SasPay ${amount.toLocaleString('fr-FR')} XOF mis en file de validation admin.`,
      });
      res.json({
        txId,
        sandbox,
        status: 'pending',
        providerRef: txId,
        requiresAdminApproval: true,
        amountXof: amount,
        currency: 'XOF',
        balanceXof: reservedBalance,
        message: 'Retrait enregistré. En raison du montant élevé, une validation administrateur rapide est requise.',
      });
      return;
    }

    if (!SASPAY_API_KEY) {
      const ref = `SP-SBX-OUT-${Date.now()}-${crypto.randomInt(1000, 9999)}`;
      await adminDb.collection('transactions').doc(txId).update({
        status: 'completed',
        providerRef: ref,
        updatedAt: serverNow(),
      });
      res.json({
        txId,
        sandbox: true,
        status: 'completed',
        providerRef: ref,
        amountXof: amount,
        currency: 'XOF',
        balanceXof: reservedBalance,
        message: 'Retrait traité en mode Sandbox local.',
      });
      return;
    }

    // Phase 2: Call SasPay Payouts API with official schema + Idempotency-Key
    try {
      const nameParts = splitCustomerName(recipientName);
      const email = req.authEmail || 'joueur@ronde-fruits.app';
      const result = await saspayFetch('/payouts/initialize/', {
        method: 'POST',
        idempotencyKey,
        body: {
          amount: formatSasPayAmount(amount),
          currency: 'XOF',
          country,
          method: network,
          description: `Retrait ${recipientName}`,
          customer: {
            email,
            first_name: nameParts.first_name,
            last_name: nameParts.last_name,
            phone,
          },
          recipient: {
            msisdn: phone,
          },
          metadata: { uid, txId, source: 'ronde-des-fruits' },
        },
      });

      if (!result.ok) {
        // Do NOT auto-refund on 409 conflict without verifying status first
        if (result.status !== 409) {
          await adminDb.runTransaction(async (t) => {
            const txRef = adminDb.collection('transactions').doc(txId);
            const txSnap = await t.get(txRef);
            if (!txSnap.exists || txSnap.data()?.status !== 'pending') {
              return;
            }
            t.update(adminDb.collection('users').doc(uid), {
              balanceXof: FieldValue.increment(amount),
              totalWithdrawnXof: FieldValue.increment(-amount),
              updatedAt: serverNow(),
            });
            t.update(txRef, {
              status: 'failed',
              note: 'Retrait refusé par SasPay — solde recrédité',
              updatedAt: serverNow(),
            });
          });
        }

        sendSasPayError(
          res,
          result,
          result.status === 409
            ? 'Retrait déjà en cours côté SasPay. Vérifiez son statut.'
            : 'Échec du retrait SasPay (solde recrédité).'
        );
        return;
      }

      const inner = unwrapSasPayPayload(result.data);
      const providerRef = String(inner.id || txId);
      const mappedStatus = inner.status ? mapSasPayStatus(inner.status) : 'pending';

      await adminDb.collection('transactions').doc(txId).update({
        status: mappedStatus,
        providerRef,
        updatedAt: serverNow(),
      });

      res.json({
        txId,
        sandbox,
        status: mappedStatus,
        providerRef,
        amountXof: amount,
        currency: 'XOF',
        balanceXof: reservedBalance,
      });
    } catch {
      res.status(502).json({
        error:
          'Délai réseau dépassé lors de l’appel SasPay Payouts. Ne relancez pas sans vérifier le statut du retrait.',
      });
    }
  });

  // Verify payout status by ID (GET /payouts/{payout_id}/verify/)
  app.get('/api/payments/saspay/payout/:payoutId/verify', requireVerifiedAuth, async (req: AuthenticatedRequest, res: Response) => {
    const payoutId = String(req.params.payoutId || '').trim();
    if (!/^[a-zA-Z0-9_\-]{3,128}$/.test(payoutId)) {
      res.status(400).json({ error: 'Identifiant de retrait invalide.' });
      return;
    }
    if (!SASPAY_API_KEY) {
      res.json({ sandbox: true, payoutId, status: 'completed' });
      return;
    }
    try {
      const access = await assertTransactionAccess(payoutId, req);
      if (!access.allowed) {
        res.status(access.status).json({ error: access.error });
        return;
      }
      const result = await saspayFetch(`/payouts/${encodeURIComponent(payoutId)}/verify/`, {
        method: 'GET',
      });
      if (!result.ok) {
        sendSasPayError(res, result, 'Vérification impossible auprès de SasPay.');
        return;
      }
      const inner = unwrapSasPayPayload(result.data);
      const mappedStatus = mapSasPayStatus(inner.status);
      const settlement = await settlePendingSasPayDepositByRef(payoutId, mappedStatus, {
        note: mappedStatus === 'completed' ? 'Retrait confirmé par SasPay (SUCCESS)' : 'Échec retrait SasPay — solde recrédité',
      });
      res.json({ sandbox: SASPAY_MODE !== 'live', payoutId, rawStatus: inner.status, ...settlement });
    } catch (err) {
      handleServerError(res, err, 'Erreur réseau lors de la vérification SasPay.');
    }
  });

  // -------------------------------------------------------------------------
  // Agent Cash-In / Cash-Out Requests (server-authoritative)
  // -------------------------------------------------------------------------
  app.post('/api/wallet/agent/cashin-request', requireVerifiedAuth, async (req: AuthenticatedRequest, res: Response) => {
    const uid = req.authUid!;
    const settings = await getPlatformSettings();
    if (!REAL_MONEY_ENABLED || !settings.realMoneyEnabled) {
      res.status(423).json({ error: 'Les dépôts sont temporairement suspendus.' });
      return;
    }
    const agentUid = String(req.body?.agentUid || '').trim();
    const amount = parsePositiveAmount(req.body?.amount, settings.minDepositXof, settings.maxDepositXof);
    const phone = typeof req.body?.phone === 'string' ? req.body.phone.trim().slice(0, 24) : '';
    if (!isValidDocId(agentUid) || !amount) {
      res.status(400).json({ error: 'Paramètres de dépôt agent invalides.' });
      return;
    }
    try {
      if (settings.dailyDepositLimitXof > 0) {
        const todayDeposited = await getUserDailyVolumeXof(uid, ['deposit_saspay', 'deposit_agent']).catch(() => 0);
        if (todayDeposited + amount > settings.dailyDepositLimitXof) {
          res.status(400).json({
            error: `Plafond quotidien de dépôt atteint (${settings.dailyDepositLimitXof.toLocaleString('fr-FR')} XOF/jour).`,
          });
          return;
        }
      }
      const [userSnap, agentSnap] = await Promise.all([
        adminDb.collection('users').doc(uid).get(),
        adminDb.collection('agents').doc(agentUid).get(),
      ]);
      if (!userSnap.exists) throw new Error('Compte introuvable.');
      if (!agentSnap.exists || agentSnap.data()?.active !== true) {
        throw new Error('Agent sélectionné indisponible.');
      }

      const txId = generateId('AG-IN');
      await adminDb.collection('transactions').doc(txId).set({
        txId,
        userId: uid,
        userLabel: String(userSnap.data()?.displayName || 'Joueur'),
        type: 'deposit_agent',
        amountXof: amount,
        feeXof: 0,
        currency: 'XOF',
        status: 'pending',
        provider: 'agent',
        network: 'cash',
        country: 'BF',
        phone,
        agentUid,
        otpCode: '',
        providerRef: txId,
        note: 'Demande de dépôt auprès de l’agent',
        sandbox: false,
        createdAt: serverNow(),
        updatedAt: serverNow(),
      });
      res.json({ txId });
    } catch (err) {
      handleServerError(res, err, 'Impossible d’envoyer la demande à l’agent.');
    }
  });

  app.post('/api/wallet/agent/cashout-request', requireVerifiedAuth, async (req: AuthenticatedRequest, res: Response) => {
    const uid = req.authUid!;
    const settings = await getPlatformSettings();
    if (!REAL_MONEY_ENABLED || !settings.realMoneyEnabled) {
      res.status(423).json({ error: 'Les retraits sont temporairement suspendus.' });
      return;
    }
    const agentUid = String(req.body?.agentUid || '').trim();
    const amount = parsePositiveAmount(req.body?.amount, settings.minWithdrawXof, settings.maxWithdrawXof);
    const phone = typeof req.body?.phone === 'string' ? req.body.phone.trim().slice(0, 24) : '';
    if (!isValidDocId(agentUid) || !amount) {
      res.status(400).json({ error: 'Paramètres de retrait agent invalides.' });
      return;
    }
    try {
      if (settings.dailyWithdrawLimitXof > 0) {
        const todayWithdrawn = await getUserDailyVolumeXof(uid, ['withdraw_saspay', 'withdraw_agent']).catch(() => 0);
        if (todayWithdrawn + amount > settings.dailyWithdrawLimitXof) {
          res.status(400).json({
            error: `Plafond quotidien de retrait atteint (${settings.dailyWithdrawLimitXof.toLocaleString('fr-FR')} XOF/jour).`,
          });
          return;
        }
      }
      const txId = generateId('AG-OUT');
      const otpCode = generateSecureOtp6();
      const balanceXof = await adminDb.runTransaction(async (t) => {
        const userRef = adminDb.collection('users').doc(uid);
        const agentRef = adminDb.collection('agents').doc(agentUid);
        const [userSnap, agentSnap] = await Promise.all([t.get(userRef), t.get(agentRef)]);
        if (!userSnap.exists) throw new Error('Compte introuvable.');
        if (!agentSnap.exists || agentSnap.data()?.active !== true) {
          throw new Error('Agent sélectionné indisponible.');
        }
        const current = Number(userSnap.data()?.balanceXof || 0);
        if (current < amount) throw new Error('Solde insuffisant.');

        t.update(userRef, {
          balanceXof: FieldValue.increment(-amount),
          totalWithdrawnXof: FieldValue.increment(amount),
          updatedAt: serverNow(),
        });
        t.set(adminDb.collection('transactions').doc(txId), {
          txId,
          userId: uid,
          userLabel: String(userSnap.data()?.displayName || 'Joueur'),
          type: 'withdraw_agent',
          amountXof: amount,
          feeXof: 0,
          currency: 'XOF',
          status: 'awaiting_otp',
          provider: 'agent',
          network: 'cash',
          country: 'BF',
          phone,
          agentUid,
          providerRef: txId,
          note: 'Code OTP à remettre à l’agent',
          sandbox: false,
          createdAt: serverNow(),
          updatedAt: serverNow(),
        });
        // OTP verifier is isolated in a server-only collection (denied by Firestore rules).
        t.set(adminDb.collection('transactionSecrets').doc(txId), {
          otpHash: crypto.createHash('sha256').update(otpCode).digest('hex'),
          expiresAt: new Date(Date.now() + 5 * 60 * 1000),
          attempts: 0,
          createdAt: serverNow(),
        });
        return current - amount;
      });
      res.json({ txId, otpCode, balanceXof });
    } catch (err) {
      handleServerError(res, err, 'Impossible de créer la demande de retrait OTP.');
    }
  });

  // -------------------------------------------------------------------------
  // Agent Direct Deposit (Cash-In by Player ID, Email, Phone or UID)
  // -------------------------------------------------------------------------
  const DIRECT_CASHIN_NETWORKS = new Set([
    'Espèces',
    'Orange Money',
    'Moov Money',
    'Wave',
    'MTN MoMo',
    'Autre',
  ]);

  function maskEmailAddress(raw: string): string {
    const email = raw.trim();
    if (!email || !email.includes('@')) return '';
    if (email.endsWith('@id.rondedesfruits.app')) return 'Compte ID joueur';
    const [local, domain] = email.split('@');
    if (!local || !domain) return '***';
    const visible = local.length <= 2 ? local[0] : local.slice(0, 2);
    return `${visible}***@${domain}`;
  }

  function maskPhoneNumber(raw: string): string {
    const digits = raw.replace(/\D/g, '');
    if (digits.length < 6) return '';
    const prefix = raw.trim().startsWith('+') ? `+${digits.slice(0, 3)}` : digits.slice(0, 2);
    return `${prefix} •••• ${digits.slice(-4)}`;
  }

  function normalizePlayerIdInput(raw: string): string | null {
    const compact = raw.trim().toUpperCase().replace(/[\s_#]+/g, '');
    const numMatch = /^(?:ID-?)?([0-9]{1,10})$/.exec(compact);
    if (numMatch) {
      const n = Number(numMatch[1]);
      if (Number.isInteger(n) && n >= 1) return String(n);
    }
    const legacy = /^RF-?([A-Z0-9]{6})$/.exec(compact);
    return legacy ? `RF-${legacy[1]}` : null;
  }

  async function resolvePlayerDocByIdentifier(rawIdentifier: string) {
    const input = rawIdentifier.trim();
    if (!input || input.length < 1 || input.length > 160) return null;

    if (input.includes('@')) {
      const snap = await adminDb
        .collection('users')
        .where('email', '==', input.toLowerCase())
        .limit(1)
        .get();
      if (!snap.empty) return snap.docs[0];
      return null;
    }

    const normalizedPid = normalizePlayerIdInput(input);
    if (normalizedPid) {
      const mapSnap = await adminDb.collection('playerIds').doc(normalizedPid).get();
      if (mapSnap.exists) {
        const uid = String(mapSnap.data()?.uid || '');
        if (isValidDocId(uid)) {
          const userSnap = await adminDb.collection('users').doc(uid).get();
          if (userSnap.exists) return userSnap;
        }
      }
      const fallbackSnap = await adminDb
        .collection('users')
        .where('playerId', '==', normalizedPid)
        .limit(1)
        .get();
      if (!fallbackSnap.empty) return fallbackSnap.docs[0];
    }

    const cleanedPhone = input.replace(/[\s\-()]/g, '');
    if (/^\+?[0-9]{8,15}$/.test(cleanedPhone)) {
      const candidates = cleanedPhone.startsWith('+')
        ? [cleanedPhone, cleanedPhone.slice(1)]
        : [`+${cleanedPhone}`, cleanedPhone];
      for (const candidate of candidates) {
        const snap = await adminDb
          .collection('users')
          .where('phone', '==', candidate)
          .limit(1)
          .get();
        if (!snap.empty) return snap.docs[0];
      }
    }

    if (isValidDocId(input)) {
      const directSnap = await adminDb.collection('users').doc(input).get();
      if (directSnap.exists) return directSnap;
    }

    return null;
  }

  app.post('/api/agent/player/lookup', requireVerifiedAuth, async (req: AuthenticatedRequest, res: Response) => {
    const callerUid = req.authUid!;
    const identifier = String(req.body?.identifier || '').trim();
    if (identifier.length < 1 || identifier.length > 160) {
      res.status(400).json({ error: 'Saisissez un ID joueur (ex. 1, 2), un e-mail ou un téléphone.' });
      return;
    }

    try {
      const [callerSnap, adminFlag, settings] = await Promise.all([
        adminDb.collection('users').doc(callerUid).get(),
        isUserAdmin(callerUid, req.authEmail, req.authEmailVerified),
        getPlatformSettings(),
      ]);
      const callerData = callerSnap.data();
      if (!callerSnap.exists || (callerData?.role !== 'agent' && !adminFlag)) {
        res.status(403).json({ error: 'Droits agent requis.' });
        return;
      }

      const targetSnap = await resolvePlayerDocByIdentifier(identifier);
      if (!targetSnap || !targetSnap.exists) {
        res.status(404).json({ error: 'Aucun compte joueur trouvé pour cet identifiant, e-mail ou numéro.' });
        return;
      }

      const data = targetSnap.data() || {};
      const targetUid = targetSnap.id;
      const targetRole = String(data.role || 'player');
      const realMoneyActive = REAL_MONEY_ENABLED && settings.realMoneyEnabled;

      let eligibilityReason: string | null = null;
      let isDepositEligible = true;
      let dailyDepositedXof = 0;

      if (targetUid === callerUid) {
        isDepositEligible = false;
        eligibilityReason = 'Vous ne pouvez pas effectuer un dépôt joueur sur votre propre compte agent.';
      } else if (targetRole !== 'player') {
        isDepositEligible = false;
        eligibilityReason = 'Les comptes Agent et Administrateur ne peuvent pas recevoir de dépôt joueur.';
      } else if (!realMoneyActive) {
        isDepositEligible = false;
        eligibilityReason = 'Les dépôts en argent réel sont temporairement suspendus.';
      } else {
        dailyDepositedXof = await getUserDailyVolumeXof(targetUid, ['deposit_saspay', 'deposit_agent']);
        if (
          settings.dailyDepositLimitXof > 0 &&
          Math.max(0, settings.dailyDepositLimitXof - dailyDepositedXof) < settings.minDepositXof
        ) {
          isDepositEligible = false;
          eligibilityReason = 'Plafond quotidien de dépôt atteint pour ce joueur aujourd’hui.';
        }
      }

      const dailyDepositRemainingXof =
        targetRole === 'player'
          ? settings.dailyDepositLimitXof > 0
            ? Math.max(0, settings.dailyDepositLimitXof - dailyDepositedXof)
            : settings.maxDepositXof
          : 0;

      res.json({
        realMoneyEnabled: realMoneyActive,
        player: {
          uid: targetUid,
          playerId: String(data.playerId || ''),
          displayName: String(data.displayName || 'Joueur'),
          emailMasked: maskEmailAddress(String(data.email || '')),
          phoneMasked: maskPhoneNumber(String(data.phone || '')),
          role: targetRole,
          balanceXof: targetRole === 'player' ? Math.floor(Number(data.balanceXof || 0)) : 0,
          dailyDepositedXof,
          dailyDepositLimitXof: settings.dailyDepositLimitXof,
          dailyDepositRemainingXof,
          minDepositXof: settings.minDepositXof,
          maxDepositXof: settings.maxDepositXof,
          isDepositEligible,
          eligibilityReason,
        },
      });
    } catch (err) {
      handleServerError(res, err, 'Recherche du joueur impossible.');
    }
  });

  app.post('/api/agent/cashin/direct', requireVerifiedAuth, async (req: AuthenticatedRequest, res: Response) => {
    const callerUid = req.authUid!;
    const settings = await getPlatformSettings();
    if (!REAL_MONEY_ENABLED || !settings.realMoneyEnabled) {
      res.status(503).json({ error: 'Les dépôts en argent réel sont temporairement suspendus.' });
      return;
    }

    const identifier = String(req.body?.identifier || '').trim();
    const rawNetwork = String(req.body?.network || 'Espèces').trim();
    const network = DIRECT_CASHIN_NETWORKS.has(rawNetwork) ? rawNetwork : 'Espèces';
    const noteInput = String(req.body?.note || '').trim().slice(0, 120);
    const idempotencyKey = String(req.body?.idempotencyKey || '').trim();
    const amountXof = parsePositiveAmount(req.body?.amountXof, settings.minDepositXof, settings.maxDepositXof);

    if (identifier.length < 1 || identifier.length > 160) {
      res.status(400).json({ error: 'Identifiant joueur, e-mail ou téléphone requis.' });
      return;
    }
    if (amountXof === null) {
      res.status(400).json({
        error: `Montant invalide. Limites autorisées : ${settings.minDepositXof.toLocaleString('fr-FR')} à ${settings.maxDepositXof.toLocaleString('fr-FR')} XOF.`,
      });
      return;
    }
    if (!/^[a-zA-Z0-9_\-:]{8,100}$/.test(idempotencyKey)) {
      res.status(400).json({ error: 'Clé d’idempotence invalide. Veuillez réessayer.' });
      return;
    }

    try {
      const adminFlag = await isUserAdmin(callerUid, req.authEmail, req.authEmailVerified);
      const callerCheck = await adminDb.collection('users').doc(callerUid).get();
      if (!callerCheck.exists || (callerCheck.data()?.role !== 'agent' && !adminFlag)) {
        res.status(403).json({ error: 'Droits agent requis.' });
        return;
      }

      const targetLookupSnap = await resolvePlayerDocByIdentifier(identifier);
      if (!targetLookupSnap || !targetLookupSnap.exists) {
        res.status(404).json({ error: 'Aucun joueur trouvé pour cet identifiant, e-mail ou numéro.' });
        return;
      }

      const targetUid = targetLookupSnap.id;
      if (targetUid === callerUid) {
        res.status(400).json({ error: 'Dépôt impossible sur votre propre compte agent.' });
        return;
      }
      const targetPreData = targetLookupSnap.data() || {};
      if (String(targetPreData.role || 'player') !== 'player') {
        res.status(400).json({ error: 'Les comptes Agent et Administrateur ne peuvent pas recevoir de dépôt joueur.' });
        return;
      }

      if (settings.dailyDepositLimitXof > 0) {
        const dailyDeposited = await getUserDailyVolumeXof(targetUid, ['deposit_saspay', 'deposit_agent']);
        if (dailyDeposited + amountXof > settings.dailyDepositLimitXof) {
          const remaining = Math.max(0, settings.dailyDepositLimitXof - dailyDeposited);
          res.status(400).json({
            error: `Plafond quotidien dépassé pour ce joueur. Reste disponible aujourd’hui : ${remaining.toLocaleString('fr-FR')} XOF.`,
          });
          return;
        }
      }

      const txHash = crypto
        .createHash('sha256')
        .update(`${callerUid}:${idempotencyKey}`)
        .digest('hex')
        .slice(0, 16)
        .toUpperCase();
      const txId = `AGD-${txHash}`;

      const result = await adminDb.runTransaction(async (t) => {
        const txRef = adminDb.collection('transactions').doc(txId);
        const agentRef = adminDb.collection('users').doc(callerUid);
        const targetRef = adminDb.collection('users').doc(targetUid);
        const [txSnap, agentSnap, targetSnap] = await Promise.all([
          t.get(txRef),
          t.get(agentRef),
          t.get(targetRef),
        ]);

        if (!agentSnap.exists) throw new Error('Compte agent introuvable.');
        const agentData = agentSnap.data() || {};
        if (agentData.role !== 'agent' && !adminFlag) {
          throw new Error('Droits agent requis.');
        }

        if (txSnap.exists) {
          const prev = txSnap.data() || {};
          const prevTarget = targetSnap.data() || {};
          return {
            duplicate: true,
            txId,
            amountXof: Number(prev.amountXof || amountXof),
            commissionXof: Number(prev.commissionXof || 0),
            bonusAwarded: Number(prev.bonusAwarded || 0),
            network: String(prev.network || network),
            note: String(prev.note || ''),
            createdAt: prev.createdAt?.toDate ? prev.createdAt.toDate().toISOString() : new Date().toISOString(),
            player: {
              uid: targetUid,
              playerId: String(prevTarget.playerId || ''),
              displayName: String(prevTarget.displayName || prev.userLabel || 'Joueur'),
              emailMasked: maskEmailAddress(String(prevTarget.email || '')),
              phoneMasked: maskPhoneNumber(String(prevTarget.phone || '')),
              newBalanceXof: Math.floor(Number(prevTarget.balanceXof || 0)),
            },
            agent: {
              displayName: String(agentData.displayName || 'Agent'),
              floatAfterXof: Math.floor(Number(agentData.agentFloatXof || 0)),
              commissionBalanceAfterXof: Math.floor(Number(agentData.agentCommissionBalanceXof || 0)),
              commissionRatePercent:
                Math.round(
                  Number(agentData.agentCommissionRate ?? settings.agentCommissionPercent / 100) * 1000
                ) / 10,
            },
          };
        }

        if (!targetSnap.exists) throw new Error('Compte joueur introuvable.');
        const targetData = targetSnap.data() || {};
        if (String(targetData.role || 'player') !== 'player') {
          throw new Error('Les comptes Agent et Administrateur ne peuvent pas recevoir de dépôt joueur.');
        }

        const floatAvail = Number(agentData.agentFloatXof || 0);
        if (floatAvail < amountXof) {
          throw new Error(
            `Float insuffisant (${Math.floor(floatAvail).toLocaleString('fr-FR')} XOF disponible). Rechargez votre float avant de créditer ce joueur.`
          );
        }

        const commRate = Number(agentData.agentCommissionRate ?? settings.agentCommissionPercent / 100);
        const commission = Math.floor(amountXof * commRate);
        const agentDisplayName = String(agentData.displayName || 'Agent');
        const playerDisplayName = String(targetData.displayName || 'Joueur');
        const playerId = String(targetData.playerId || '');
        const maskedPhone = maskPhoneNumber(String(targetData.phone || ''));
        const noteText = noteInput
          ? `Dépôt direct (${network}) — ${noteInput}`
          : `Dépôt direct agent ${agentDisplayName} (${network})`;

        const credited = await creditCompletedDepositInTransaction(t, {
          userId: targetUid,
          depositAmountXof: amountXof,
          overrides: affiliateOverridesFromSettings(settings),
        });

        t.set(txRef, {
          txId,
          userId: targetUid,
          userLabel: playerId ? `${playerDisplayName} (${playerId})` : playerDisplayName,
          type: 'deposit_agent',
          amountXof,
          feeXof: 0,
          currency: 'XOF',
          status: 'completed',
          provider: 'agent',
          network,
          country: '',
          phone: maskedPhone,
          agentUid: callerUid,
          otpCode: '',
          providerRef: txId,
          directCashIn: true,
          commissionXof: commission,
          bonusAwarded: credited.bonusAwarded,
          note: noteText,
          sandbox: false,
          createdAt: serverNow(),
          updatedAt: serverNow(),
        });

        t.update(agentRef, {
          agentFloatXof: FieldValue.increment(-amountXof),
          agentCommissionBalanceXof: FieldValue.increment(commission),
          updatedAt: serverNow(),
        });

        if (commission > 0) {
          const commTxId = generateId('AGC');
          t.set(adminDb.collection('transactions').doc(commTxId), {
            txId: commTxId,
            userId: callerUid,
            userLabel: agentDisplayName,
            type: 'agent_commission',
            amountXof: commission,
            feeXof: 0,
            currency: 'XOF',
            status: 'completed',
            provider: 'system',
            network,
            country: '',
            phone: '',
            agentUid: callerUid,
            otpCode: '',
            providerRef: txId,
            note: `Commission dépôt direct ${playerId || playerDisplayName} (${amountXof.toLocaleString('fr-FR')} XOF)`,
            sandbox: false,
            createdAt: serverNow(),
            updatedAt: serverNow(),
          });
        }

        return {
          duplicate: false,
          txId,
          amountXof,
          commissionXof: commission,
          bonusAwarded: credited.bonusAwarded,
          network,
          note: noteText,
          createdAt: new Date().toISOString(),
          player: {
            uid: targetUid,
            playerId,
            displayName: playerDisplayName,
            emailMasked: maskEmailAddress(String(targetData.email || '')),
            phoneMasked: maskedPhone,
            newBalanceXof: Math.floor(credited.newBalanceXof),
          },
          agent: {
            displayName: agentDisplayName,
            floatAfterXof: Math.floor(floatAvail - amountXof),
            commissionBalanceAfterXof: Math.floor(Number(agentData.agentCommissionBalanceXof || 0) + commission),
            commissionRatePercent: Math.round(commRate * 1000) / 10,
          },
        };
      });

      if (!result.duplicate) {
        void writeAuditLog({
          actorUid: callerUid,
          actorEmail: req.authEmail,
          actorRole: adminFlag ? 'admin' : 'agent',
          action: 'agent_direct_cashin',
          targetId: result.player.uid,
          details: `Dépôt direct ${result.txId} de ${amountXof.toLocaleString('fr-FR')} XOF (${network}) pour ${result.player.playerId || result.player.displayName}. Commission : ${result.commissionXof.toLocaleString('fr-FR')} XOF.`,
          meta: {
            txId: result.txId,
            amountXof,
            commissionXof: result.commissionXof,
            bonusAwarded: result.bonusAwarded,
            network,
            playerId: result.player.playerId,
          },
        });
      }

      res.json(result);
    } catch (err) {
      handleServerError(res, err, 'Exécution du dépôt direct impossible.');
    }
  });

  // -------------------------------------------------------------------------
  // Agent Cash-In / Cash-Out Approvals (strict role + atomic float update)
  // -------------------------------------------------------------------------
  app.post('/api/agent/cashin/approve', requireVerifiedAuth, async (req: AuthenticatedRequest, res: Response) => {
    const callerUid = req.authUid!;
    const txId = String(req.body?.txId || '').trim();
    if (!isValidDocId(txId)) {
      res.status(400).json({ error: 'Transaction invalide.' });
      return;
    }
    try {
      const adminFlag = await isUserAdmin(callerUid, req.authEmail, req.authEmailVerified);
      await adminDb.runTransaction(async (t) => {
        const txRef = adminDb.collection('transactions').doc(txId);
        const agentRef = adminDb.collection('users').doc(callerUid);
        const [txSnap, agentSnap] = await Promise.all([t.get(txRef), t.get(agentRef)]);
        if (!txSnap.exists) throw new Error('Transaction introuvable.');
        if (!agentSnap.exists) throw new Error('Compte agent introuvable.');

        const txData = txSnap.data()!;
        const agentData = agentSnap.data()!;
        if (agentData.role !== 'agent' && !adminFlag) {
          throw new Error('Droits agent requis.');
        }
        if (txData.type !== 'deposit_agent' || txData.status !== 'pending') {
          throw new Error('Cette transaction ne peut plus être validée.');
        }
        if (txData.agentUid !== callerUid && !adminFlag) {
          throw new Error('Cette opération est assignée à un autre agent.');
        }

        const amount = Number(txData.amountXof || 0);
        const floatAvail = Number(agentData.agentFloatXof || 0);
        if (floatAvail < amount) {
          throw new Error('Liquidité agent (float) insuffisante.');
        }

        const settings = await getPlatformSettings();
        const commRate = Number(agentData.agentCommissionRate ?? settings.agentCommissionPercent / 100);
        const commission = Math.floor(amount * commRate);

        await creditCompletedDepositInTransaction(t, {
          userId: String(txData.userId),
          depositAmountXof: amount,
          overrides: affiliateOverridesFromSettings(settings),
        });

        t.update(txRef, {
          status: 'completed',
          note: `Validé par l’agent ${String(agentData.displayName || 'Agent')}`,
          updatedAt: serverNow(),
        });
        t.update(agentRef, {
          agentFloatXof: FieldValue.increment(-amount),
          agentCommissionBalanceXof: FieldValue.increment(commission),
          updatedAt: serverNow(),
        });

        if (commission > 0) {
          const commTxId = generateId('AGC');
          t.set(adminDb.collection('transactions').doc(commTxId), {
            txId: commTxId,
            userId: callerUid,
            userLabel: String(agentData.displayName || 'Agent'),
            type: 'agent_commission',
            amountXof: commission,
            feeXof: 0,
            currency: 'XOF',
            status: 'completed',
            provider: 'system',
            network: '',
            country: '',
            phone: '',
            agentUid: callerUid,
            otpCode: '',
            providerRef: txId,
            note: `Commission dépôt agent (${amount} XOF)`,
            sandbox: false,
            createdAt: serverNow(),
            updatedAt: serverNow(),
          });
        }
      });

      res.json({ approved: true });
    } catch (err) {
      handleServerError(res, err, 'Validation du dépôt agent impossible.');
    }
  });

  app.post('/api/agent/cashout/approve', requireVerifiedAuth, async (req: AuthenticatedRequest, res: Response) => {
    const callerUid = req.authUid!;
    const txId = String(req.body?.txId || '').trim();
    const enteredOtp = String(req.body?.otpCode || '').trim();
    if (!isValidDocId(txId) || !/^[0-9]{6}$/.test(enteredOtp)) {
      res.status(400).json({ error: 'Code OTP ou transaction invalide.' });
      return;
    }
    try {
      const adminFlag = await isUserAdmin(callerUid, req.authEmail, req.authEmailVerified);
      const outcome = await adminDb.runTransaction(async (t) => {
        const txRef = adminDb.collection('transactions').doc(txId);
        const secretRef = adminDb.collection('transactionSecrets').doc(txId);
        const agentRef = adminDb.collection('users').doc(callerUid);
        const [txSnap, secretSnap, agentSnap] = await Promise.all([t.get(txRef), t.get(secretRef), t.get(agentRef)]);
        if (!txSnap.exists) throw new Error('Transaction introuvable.');
        if (!agentSnap.exists) throw new Error('Compte agent introuvable.');

        const txData = txSnap.data()!;
        const secretData = secretSnap.data();
        const agentData = agentSnap.data()!;
        if (agentData.role !== 'agent' && !adminFlag) {
          throw new Error('Droits agent requis.');
        }
        if (txData.type !== 'withdraw_agent' || txData.status !== 'awaiting_otp') {
          throw new Error('Ce retrait ne peut plus être validé.');
        }
        if (txData.agentUid !== callerUid && !adminFlag) {
          throw new Error('Ce retrait est assigné à un autre agent.');
        }
        const storedOtpHash = String(secretData?.otpHash || '');
        const expiresAt = secretData?.expiresAt?.toDate ? secretData.expiresAt.toDate().getTime() : 0;
        const attempts = Number(secretData?.attempts || 0);
        if (!secretSnap.exists || !expiresAt || expiresAt < Date.now() || !storedOtpHash) {
          return { ok: false as const, status: 400, error: 'Code OTP expiré ou invalide.' };
        }
        if (attempts >= 5) {
          t.delete(secretRef);
          return { ok: false as const, status: 429, error: 'Trop de tentatives OTP. Code verrouillé par sécurité.' };
        }
        const enteredOtpHash = crypto.createHash('sha256').update(enteredOtp).digest('hex');
        if (!safeEqualStrings(storedOtpHash, enteredOtpHash)) {
          const nextAttempts = attempts + 1;
          if (nextAttempts >= 5) {
            t.delete(secretRef);
            return { ok: false as const, status: 429, error: 'Trop de tentatives OTP. Code verrouillé par sécurité.' };
          }
          t.update(secretRef, { attempts: nextAttempts });
          return {
            ok: false as const,
            status: 400,
            error: `Code OTP incorrect (${5 - nextAttempts} essai(s) restant(s)).`,
          };
        }

        const amount = Number(txData.amountXof || 0);
        const commRate = Number(agentData.agentCommissionRate ?? 0.02);
        const commission = Math.floor(amount * commRate);

        t.delete(secretRef);
        t.update(txRef, {
          status: 'completed',
          note: `Retrait cash payé par ${String(agentData.displayName || 'Agent')}`,
          updatedAt: serverNow(),
        });
        t.update(agentRef, {
          agentFloatXof: FieldValue.increment(amount),
          agentCommissionBalanceXof: FieldValue.increment(commission),
          updatedAt: serverNow(),
        });

        if (commission > 0) {
          const commTxId = generateId('AGC');
          t.set(adminDb.collection('transactions').doc(commTxId), {
            txId: commTxId,
            userId: callerUid,
            userLabel: String(agentData.displayName || 'Agent'),
            type: 'agent_commission',
            amountXof: commission,
            feeXof: 0,
            currency: 'XOF',
            status: 'completed',
            provider: 'system',
            network: '',
            country: '',
            phone: '',
            agentUid: callerUid,
            otpCode: '',
            providerRef: txId,
            note: `Commission retrait agent (${amount} XOF)`,
            sandbox: false,
            createdAt: serverNow(),
            updatedAt: serverNow(),
          });
        }
        return { ok: true as const };
      });

      if (!outcome.ok) {
        res.status(outcome.status).json({ error: outcome.error });
        return;
      }
      res.json({ approved: true });
    } catch (err) {
      handleServerError(res, err, 'Validation du retrait OTP impossible.');
    }
  });

  // -------------------------------------------------------------------------
  // Admin Agent Management (strict verified admin check)
  // -------------------------------------------------------------------------
  app.post('/api/admin/agents/promote', requireVerifiedAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const adminFlag = await isUserAdmin(req.authUid!, req.authEmail, req.authEmailVerified);
      if (!adminFlag) {
        res.status(403).json({ error: 'Accès administrateur requis.' });
        return;
      }
      const targetUid = String(req.body?.targetUid || '').trim();
      const zone = String(req.body?.zone || 'Ouagadougou').trim().slice(0, 80) || 'Ouagadougou';
      const networks =
        String(req.body?.networks || 'Orange Money, Moov, Wave').trim().slice(0, 120) ||
        'Orange Money, Moov, Wave';
      const initialFloatXof = parsePositiveAmount(req.body?.initialFloatXof ?? 50000, 0, 50_000_000);

      if (!isValidDocId(targetUid) || initialFloatXof === null) {
        res.status(400).json({ error: 'Paramètres invalides.' });
        return;
      }

      await adminDb.runTransaction(async (t) => {
        const userRef = adminDb.collection('users').doc(targetUid);
        const snap = await t.get(userRef);
        if (!snap.exists) throw new Error('Utilisateur introuvable.');
        const displayName = String(snap.data()?.displayName || 'Agent');

        t.update(userRef, {
          role: 'agent',
          agentFloatXof: FieldValue.increment(initialFloatXof),
          updatedAt: serverNow(),
        });
        t.set(adminDb.collection('agents').doc(targetUid), {
          agentUid: targetUid,
          displayName,
          zone,
          networks,
          commissionPercent: 2,
          active: true,
          updatedAt: serverNow(),
        });
        if (initialFloatXof > 0) {
          const txId = generateId('FLT');
          t.set(adminDb.collection('transactions').doc(txId), {
            txId,
            userId: targetUid,
            userLabel: displayName,
            type: 'agent_float_topup',
            amountXof: initialFloatXof,
            feeXof: 0,
            currency: 'XOF',
            status: 'completed',
            provider: 'system',
            network: '',
            country: '',
            phone: '',
            agentUid: targetUid,
            otpCode: '',
            providerRef: txId,
            note: 'Recharge initiale du float agent',
            sandbox: false,
            createdAt: serverNow(),
            updatedAt: serverNow(),
          });
        }
      });

      await writeAuditLog({
        actorUid: req.authUid!,
        actorEmail: req.authEmail,
        actorRole: 'admin',
        action: 'agent_promoted',
        targetId: targetUid,
        details: `Promotion en agent (zone: ${zone}, float initial: ${initialFloatXof.toLocaleString('fr-FR')} XOF)`,
      });

      res.json({ promoted: true });
    } catch (err) {
      handleServerError(res, err, 'Promotion agent impossible.');
    }
  });

  app.post('/api/admin/agents/topup-float', requireVerifiedAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const adminFlag = await isUserAdmin(req.authUid!, req.authEmail, req.authEmailVerified);
      if (!adminFlag) {
        res.status(403).json({ error: 'Accès administrateur requis.' });
        return;
      }
      const targetUid = String(req.body?.targetUid || '').trim();
      const amountXof = parsePositiveAmount(req.body?.amountXof ?? 25000, 1000, 50_000_000);
      if (!isValidDocId(targetUid) || !amountXof) {
        res.status(400).json({ error: 'Paramètres de recharge invalides.' });
        return;
      }

      await adminDb.runTransaction(async (t) => {
        const userRef = adminDb.collection('users').doc(targetUid);
        const snap = await t.get(userRef);
        if (!snap.exists) throw new Error('Agent introuvable.');
        const displayName = String(snap.data()?.displayName || 'Agent');
        const txId = generateId('FLT');

        t.update(userRef, {
          agentFloatXof: FieldValue.increment(amountXof),
          updatedAt: serverNow(),
        });
        t.set(adminDb.collection('transactions').doc(txId), {
          txId,
          userId: targetUid,
          userLabel: displayName,
          type: 'agent_float_topup',
          amountXof,
          feeXof: 0,
          currency: 'XOF',
          status: 'completed',
          provider: 'system',
          network: '',
          country: '',
          phone: '',
          agentUid: targetUid,
          otpCode: '',
          providerRef: txId,
          note: 'Recharge float agent par admin',
          sandbox: false,
          createdAt: serverNow(),
          updatedAt: serverNow(),
        });
      });

      await writeAuditLog({
        actorUid: req.authUid!,
        actorEmail: req.authEmail,
        actorRole: 'admin',
        action: 'agent_float_topup',
        targetId: targetUid,
        details: `Recharge float agent : +${amountXof.toLocaleString('fr-FR')} XOF`,
      });

      res.json({ toppedUp: true });
    } catch (err) {
      handleServerError(res, err, 'Recharge float impossible.');
    }
  });

  // Agent self-service profile update (zone, networks, availability)
  app.post('/api/agent/profile/update', requireVerifiedAuth, async (req: AuthenticatedRequest, res: Response) => {
    const callerUid = req.authUid!;
    const zone = typeof req.body?.zone === 'string' ? req.body.zone.trim().slice(0, 80) : '';
    const networks = typeof req.body?.networks === 'string' ? req.body.networks.trim().slice(0, 140) : '';
    const active = typeof req.body?.active === 'boolean' ? req.body.active : undefined;

    if (!zone || !networks) {
      res.status(400).json({ error: 'Zone et réseaux Mobile Money requis.' });
      return;
    }

    try {
      const adminFlag = await isUserAdmin(callerUid, req.authEmail, req.authEmailVerified);
      const userSnap = await adminDb.collection('users').doc(callerUid).get();
      if (!userSnap.exists) {
        res.status(404).json({ error: 'Compte introuvable.' });
        return;
      }
      const userData = userSnap.data()!;
      if (userData.role !== 'agent' && !adminFlag) {
        res.status(403).json({ error: 'Droits agent requis.' });
        return;
      }
      const agentRef = adminDb.collection('agents').doc(callerUid);
      const agentSnap = await agentRef.get();
      const payload: Record<string, unknown> = {
        agentUid: callerUid,
        displayName: String(userData.displayName || 'Agent'),
        zone,
        networks,
        updatedAt: serverNow(),
      };
      if (!agentSnap.exists) {
        payload.commissionPercent = Math.round(Number(userData.agentCommissionRate ?? 0.02) * 100);
        payload.active = active ?? true;
      } else if (active !== undefined) {
        payload.active = active;
      }
      await agentRef.set(payload, { merge: true });
      const updated = await agentRef.get();
      res.json({ agent: serializeUserDoc(updated.data()) });
    } catch (err) {
      handleServerError(res, err, 'Mise à jour du profil agent impossible.');
    }
  });

  // Agent reject pending cash-in request
  app.post('/api/agent/cashin/reject', requireVerifiedAuth, async (req: AuthenticatedRequest, res: Response) => {
    const callerUid = req.authUid!;
    const txId = String(req.body?.txId || '').trim();
    const reason =
      typeof req.body?.reason === 'string' && req.body.reason.trim()
        ? req.body.reason.trim().slice(0, 120)
        : 'Demande refusée par l’agent';
    if (!isValidDocId(txId)) {
      res.status(400).json({ error: 'Transaction invalide.' });
      return;
    }
    try {
      const adminFlag = await isUserAdmin(callerUid, req.authEmail, req.authEmailVerified);
      await adminDb.runTransaction(async (t) => {
        const txRef = adminDb.collection('transactions').doc(txId);
        const agentRef = adminDb.collection('users').doc(callerUid);
        const [txSnap, agentSnap] = await Promise.all([t.get(txRef), t.get(agentRef)]);
        if (!txSnap.exists) throw new Error('Transaction introuvable.');
        const txData = txSnap.data()!;
        const agentData = agentSnap.data() || {};
        if (agentData.role !== 'agent' && !adminFlag) {
          throw new Error('Droits agent requis.');
        }
        if (txData.type !== 'deposit_agent' || txData.status !== 'pending') {
          throw new Error('Cette transaction ne peut plus être refusée.');
        }
        if (txData.agentUid !== callerUid && !adminFlag) {
          throw new Error('Cette opération est assignée à un autre agent.');
        }
        t.update(txRef, {
          status: 'cancelled',
          note: reason,
          updatedAt: serverNow(),
        });
      });
      res.json({ cancelled: true });
    } catch (err) {
      handleServerError(res, err, 'Refus de la demande impossible.');
    }
  });

  // Agent converts earned commissions into available float (atomic)
  app.post('/api/agent/commission/convert', requireVerifiedAuth, async (req: AuthenticatedRequest, res: Response) => {
    const callerUid = req.authUid!;
    const requestedAmount =
      req.body?.amountXof !== undefined
        ? parsePositiveAmount(req.body.amountXof, 500, 50_000_000)
        : null;
    if (req.body?.amountXof !== undefined && !requestedAmount) {
      res.status(400).json({ error: 'Montant minimum de conversion : 500 XOF.' });
      return;
    }
    try {
      const adminFlag = await isUserAdmin(callerUid, req.authEmail, req.authEmailVerified);
      const result = await adminDb.runTransaction(async (t) => {
        const agentRef = adminDb.collection('users').doc(callerUid);
        const snap = await t.get(agentRef);
        if (!snap.exists) throw new Error('Compte agent introuvable.');
        const data = snap.data()!;
        if (data.role !== 'agent' && !adminFlag) {
          throw new Error('Droits agent requis.');
        }
        const avail = Math.floor(Number(data.agentCommissionBalanceXof || 0));
        const amount = requestedAmount ?? avail;
        if (amount < 500) {
          throw new Error('Solde commissions insuffisant (minimum 500 XOF).');
        }
        if (amount > avail) {
          throw new Error('Montant supérieur à vos commissions disponibles.');
        }
        const txId = generateId('AGC-FLT');
        t.update(agentRef, {
          agentCommissionBalanceXof: FieldValue.increment(-amount),
          agentFloatXof: FieldValue.increment(amount),
          updatedAt: serverNow(),
        });
        t.set(adminDb.collection('transactions').doc(txId), {
          txId,
          userId: callerUid,
          userLabel: String(data.displayName || 'Agent'),
          type: 'agent_float_topup',
          amountXof: amount,
          feeXof: 0,
          currency: 'XOF',
          status: 'completed',
          provider: 'system',
          network: 'commission',
          country: '',
          phone: '',
          agentUid: callerUid,
          otpCode: '',
          providerRef: txId,
          note: 'Conversion commissions agent vers float',
          sandbox: false,
          createdAt: serverNow(),
          updatedAt: serverNow(),
        });
        return {
          convertedXof: amount,
          agentFloatXof: Number(data.agentFloatXof || 0) + amount,
          agentCommissionBalanceXof: avail - amount,
        };
      });
      await writeAuditLog({
        actorUid: callerUid,
        actorEmail: req.authEmail,
        actorRole: 'agent',
        action: 'agent_commission_converted',
        targetId: callerUid,
        details: `Conversion commissions -> float : ${result.convertedXof.toLocaleString('fr-FR')} XOF`,
      });
      res.json(result);
    } catch (err) {
      handleServerError(res, err, 'Conversion des commissions impossible.');
    }
  });

  // Admin overview (server-authoritative KPIs, users, agents, recent ledger)
  app.get('/api/admin/overview', requireVerifiedAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const adminFlag = await isUserAdmin(req.authUid!, req.authEmail, req.authEmailVerified);
      if (!adminFlag) {
        res.status(403).json({ error: 'Accès administrateur requis.' });
        return;
      }
      const [usersSnap, agentsSnap, txsSnap] = await Promise.all([
        adminDb.collection('users').limit(200).get(),
        adminDb.collection('agents').limit(100).get(),
        adminDb.collection('transactions').orderBy('createdAt', 'desc').limit(150).get().catch(async () => {
          return adminDb.collection('transactions').limit(150).get();
        }),
      ]);

      const users = usersSnap.docs.map((d) => serializeUserDoc(d.data())).filter(Boolean) as Record<string, unknown>[];
      const agents = agentsSnap.docs.map((d) => serializeUserDoc(d.data())).filter(Boolean) as Record<string, unknown>[];
      const transactions = (txsSnap.docs.map((d) => serializeUserDoc(d.data())).filter(Boolean) as Record<string, unknown>[])
        .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

      let totalPlayers = 0;
      let totalAgents = 0;
      let totalPlayerBalancesXof = 0;
      let totalAgentFloatXof = 0;
      let totalDepositedXof = 0;
      let totalWithdrawnXof = 0;
      let totalAffiliateBalanceXof = 0;
      let totalAgentCommissionsXof = 0;

      for (const u of users) {
        const role = String(u.role || 'player');
        if (role === 'agent') {
          totalAgents += 1;
          totalAgentFloatXof += Number(u.agentFloatXof || 0);
          totalAgentCommissionsXof += Number(u.agentCommissionBalanceXof || 0);
        } else if (role === 'player') {
          totalPlayers += 1;
          totalPlayerBalancesXof += Number(u.balanceXof || 0);
        }
        totalDepositedXof += Number(u.totalDepositedXof || 0);
        totalWithdrawnXof += Number(u.totalWithdrawnXof || 0);
        totalAffiliateBalanceXof += Number(u.affiliateBalanceXof || 0);
      }

      const activeAgents = agents.filter((a) => a.active === true).length;
      const pendingTransactions = transactions.filter(
        (t) => t.status === 'pending' || t.status === 'awaiting_otp'
      ).length;
      const completedVolumeXof = transactions
        .filter((t) => t.status === 'completed' && ['deposit_saspay', 'withdraw_saspay', 'deposit_agent', 'withdraw_agent'].includes(String(t.type)))
        .reduce((acc, t) => acc + Number(t.amountXof || 0), 0);

      const settings = await getPlatformSettings();
      const gate = getReleaseGateSummary();
      res.json({
        realMoneyEnabled: REAL_MONEY_ENABLED && settings.realMoneyEnabled,
        approvalConfigured: gate.approvalConfigured,
        settings,
        stats: {
          totalUsers: users.length,
          totalPlayers,
          totalAgents,
          activeAgents,
          totalPlayerBalancesXof,
          totalAgentFloatXof,
          totalDepositedXof,
          totalWithdrawnXof,
          totalAffiliateBalanceXof,
          totalAgentCommissionsXof,
          pendingTransactions,
          completedVolumeXof,
        },
        users,
        agents,
        transactions,
      });
    } catch (err) {
      handleServerError(res, err, 'Impossible de charger la vue d’administration.');
    }
  });

  // Admin update agent configuration (zone, networks, active, commissionPercent)
  app.post('/api/admin/agents/update', requireVerifiedAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const adminFlag = await isUserAdmin(req.authUid!, req.authEmail, req.authEmailVerified);
      if (!adminFlag) {
        res.status(403).json({ error: 'Accès administrateur requis.' });
        return;
      }
      const targetUid = String(req.body?.targetUid || '').trim();
      if (!isValidDocId(targetUid)) {
        res.status(400).json({ error: 'Identifiant agent invalide.' });
        return;
      }
      const zone = typeof req.body?.zone === 'string' ? req.body.zone.trim().slice(0, 80) : '';
      const networks = typeof req.body?.networks === 'string' ? req.body.networks.trim().slice(0, 140) : '';
      const active = typeof req.body?.active === 'boolean' ? req.body.active : undefined;
      const rawComm = req.body?.commissionPercent;
      const commPct =
        rawComm !== undefined ? Number(rawComm) : undefined;
      if (commPct !== undefined && (!Number.isFinite(commPct) || commPct < 0 || commPct > 15)) {
        res.status(400).json({ error: 'Taux de commission invalide (0 à 15%).' });
        return;
      }

      await adminDb.runTransaction(async (t) => {
        const userRef = adminDb.collection('users').doc(targetUid);
        const agentRef = adminDb.collection('agents').doc(targetUid);
        const [userSnap, agentSnap] = await Promise.all([t.get(userRef), t.get(agentRef)]);
        if (!userSnap.exists) throw new Error('Compte agent introuvable.');
        const agentUpdate: Record<string, unknown> = {
          agentUid: targetUid,
          displayName: String(userSnap.data()?.displayName || 'Agent'),
          updatedAt: serverNow(),
        };
        if (zone) agentUpdate.zone = zone;
        if (networks) agentUpdate.networks = networks;
        if (active !== undefined) agentUpdate.active = active;
        if (commPct !== undefined) {
          agentUpdate.commissionPercent = Math.round(commPct * 10) / 10;
          t.update(userRef, {
            agentCommissionRate: Math.round(commPct * 10) / 1000,
            updatedAt: serverNow(),
          });
        }
        if (agentSnap.exists) {
          t.update(agentRef, agentUpdate);
        } else {
          t.set(agentRef, {
            zone: zone || 'Ouagadougou',
            networks: networks || 'Orange Money, Moov, Wave',
            commissionPercent: commPct ?? 2,
            active: active ?? true,
            ...agentUpdate,
          });
        }
      });

      await writeAuditLog({
        actorUid: req.authUid!,
        actorEmail: req.authEmail,
        actorRole: 'admin',
        action: 'agent_updated',
        targetId: targetUid,
        details: `Mise à jour agent (zone: ${zone || '—'}, commission: ${commPct ?? '—'}%, actif: ${active ?? '—'})`,
      });

      res.json({ updated: true });
    } catch (err) {
      handleServerError(res, err, 'Mise à jour agent impossible.');
    }
  });

  // Admin demote agent back to player
  app.post('/api/admin/agents/demote', requireVerifiedAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const adminFlag = await isUserAdmin(req.authUid!, req.authEmail, req.authEmailVerified);
      if (!adminFlag) {
        res.status(403).json({ error: 'Accès administrateur requis.' });
        return;
      }
      const targetUid = String(req.body?.targetUid || '').trim();
      if (!isValidDocId(targetUid) || targetUid === req.authUid) {
        res.status(400).json({ error: 'Compte cible invalide.' });
        return;
      }
      await adminDb.runTransaction(async (t) => {
        const userRef = adminDb.collection('users').doc(targetUid);
        const agentRef = adminDb.collection('agents').doc(targetUid);
        const snap = await t.get(userRef);
        if (!snap.exists) throw new Error('Utilisateur introuvable.');
        if (snap.data()?.role === 'admin') {
          throw new Error('Impossible de rétrograder un administrateur.');
        }
        t.update(userRef, { role: 'player', updatedAt: serverNow() });
        t.set(agentRef, { active: false, updatedAt: serverNow() }, { merge: true });
      });
      await writeAuditLog({
        actorUid: req.authUid!,
        actorEmail: req.authEmail,
        actorRole: 'admin',
        action: 'agent_demoted',
        targetId: targetUid,
        details: 'Rétrogradation d’agent vers joueur',
      });
      res.json({ demoted: true });
    } catch (err) {
      handleServerError(res, err, 'Rétrogradation impossible.');
    }
  });

  // Admin balance adjustment (atomic + mandatory audit note)
  app.post('/api/admin/users/adjust-balance', requireVerifiedAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const adminFlag = await isUserAdmin(req.authUid!, req.authEmail, req.authEmailVerified);
      if (!adminFlag) {
        res.status(403).json({ error: 'Accès administrateur requis.' });
        return;
      }
      const targetUid = String(req.body?.targetUid || '').trim();
      const rawDelta = Number(req.body?.deltaXof);
      const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 140) : '';
      if (!isValidDocId(targetUid) || !Number.isInteger(rawDelta) || rawDelta === 0 || Math.abs(rawDelta) > 5_000_000) {
        res.status(400).json({ error: 'Montant d’ajustement invalide (entier non nul, max 5 000 000 XOF).' });
        return;
      }
      if (reason.length < 4) {
        res.status(400).json({ error: 'Motif obligatoire (4 caractères minimum).' });
        return;
      }
      const newBalanceXof = await adminDb.runTransaction(async (t) => {
        const userRef = adminDb.collection('users').doc(targetUid);
        const snap = await t.get(userRef);
        if (!snap.exists) throw new Error('Utilisateur introuvable.');
        const current = Number(snap.data()?.balanceXof || 0);
        const next = current + rawDelta;
        if (next < 0) throw new Error('Le solde ne peut pas devenir négatif.');
        t.update(userRef, {
          balanceXof: FieldValue.increment(rawDelta),
          updatedAt: serverNow(),
        });
        const txId = generateId('ADM');
        t.set(adminDb.collection('transactions').doc(txId), {
          txId,
          userId: targetUid,
          userLabel: String(snap.data()?.displayName || 'Utilisateur'),
          type: rawDelta > 0 ? 'deposit_saspay' : 'withdraw_saspay',
          amountXof: Math.abs(rawDelta),
          feeXof: 0,
          currency: 'XOF',
          status: 'completed',
          provider: 'system',
          network: 'admin',
          country: '',
          phone: '',
          agentUid: '',
          otpCode: '',
          providerRef: txId,
          note: `Ajustement admin (${rawDelta > 0 ? '+' : ''}${rawDelta} XOF) : ${reason}`,
          sandbox: false,
          createdAt: serverNow(),
          updatedAt: serverNow(),
        });
        return next;
      });
      await writeAuditLog({
        actorUid: req.authUid!,
        actorEmail: req.authEmail,
        actorRole: 'admin',
        action: 'balance_adjusted',
        targetId: targetUid,
        details: `Ajustement ${rawDelta > 0 ? '+' : ''}${rawDelta.toLocaleString('fr-FR')} XOF — ${reason}`,
      });
      res.json({ adjusted: true, balanceXof: newBalanceXof });
    } catch (err) {
      handleServerError(res, err, 'Ajustement du solde impossible.');
    }
  });

  // Admin password reset (never stores plaintext password in Firestore or logs)
  app.post('/api/admin/users/reset-password', requireVerifiedAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const adminFlag = await isUserAdmin(req.authUid!, req.authEmail, req.authEmailVerified);
      if (!adminFlag) {
        res.status(403).json({ error: 'Accès administrateur requis.' });
        return;
      }
      const targetUid = String(req.body?.targetUid || '').trim();
      const requestedMode = req.body?.mode === 'email' ? 'email' : 'temp_password';
      if (!isValidDocId(targetUid)) {
        res.status(400).json({ error: 'Identifiant utilisateur invalide.' });
        return;
      }

      const targetSnap = await adminDb.collection('users').doc(targetUid).get();
      if (!targetSnap.exists) {
        res.status(404).json({ error: 'Utilisateur introuvable.' });
        return;
      }
      const target = targetSnap.data()!;
      const targetRole = String(target.role || 'player');
      const targetEmail = String(target.email || '');
      const targetPlayerId = String(target.playerId || '');
      const isSynthetic = isSyntheticPlayerEmail(targetEmail);

      if (targetRole === 'admin' && targetUid !== req.authUid) {
        res.status(403).json({ error: 'La réinitialisation d’un autre compte Administrateur est bloquée.' });
        return;
      }

      // Real email accounts: prefer Firebase's official reset email link (password never touches server)
      if (!isSynthetic && requestedMode === 'email' && isValidEmail(targetEmail)) {
        await sendPasswordResetEmailOnAfrofaceRest(targetEmail);
        await adminDb.collection('users').doc(targetUid).set(
          {
            passwordResetRequested: false,
            lastAdminPasswordResetAt: serverNow(),
            lastPasswordResetBy: String(req.authEmail || req.authUid),
            updatedAt: serverNow(),
          },
          { merge: true }
        );
        await writeAuditLog({
          actorUid: req.authUid!,
          actorEmail: req.authEmail,
          actorRole: 'admin',
          action: 'admin_password_reset_email',
          targetId: targetUid,
          details: `Lien de réinitialisation envoyé à ${maskEmailAddress(targetEmail)}.`,
        });
        res.json({
          mode: 'email',
          sentTo: targetEmail,
          message: `Email de réinitialisation envoyé à ${targetEmail}.`,
        });
        return;
      }

      // One-time temporary password (mainly for synthetic ID accounts without email)
      const tempPassword = generateStrongPassword(12);
      await adminAuth.updateUser(targetUid, { password: tempPassword });
      await adminAuth.revokeRefreshTokens(targetUid).catch(() => {
        // Non-blocking if token revocation isn't permitted
      });

      await adminDb.collection('users').doc(targetUid).set(
        {
          mustChangePassword: true,
          passwordResetRequested: false,
          lastAdminPasswordResetAt: serverNow(),
          lastPasswordResetBy: String(req.authEmail || req.authUid),
          updatedAt: serverNow(),
        },
        { merge: true }
      );

      await writeAuditLog({
        actorUid: req.authUid!,
        actorEmail: req.authEmail,
        actorRole: 'admin',
        action: 'admin_password_reset_temp',
        targetId: targetUid,
        details: `Mot de passe temporaire généré pour ${targetPlayerId ? `ID ${targetPlayerId}` : maskEmailAddress(targetEmail)} (sessions révoquées).`,
      });

      res.json({
        mode: 'temp_password',
        playerId: targetPlayerId,
        email: targetEmail,
        tempPassword,
        message: 'Mot de passe temporaire généré. Il est affiché une seule fois.',
      });
    } catch (err) {
      handleServerError(res, err, 'Réinitialisation du mot de passe impossible.');
    }
  });

  // Admin cancel pending agent transaction (with atomic player refund on cash-out)
  app.post('/api/admin/transactions/cancel', requireVerifiedAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const adminFlag = await isUserAdmin(req.authUid!, req.authEmail, req.authEmailVerified);
      if (!adminFlag) {
        res.status(403).json({ error: 'Accès administrateur requis.' });
        return;
      }
      const txId = String(req.body?.txId || '').trim();
      const reason =
        typeof req.body?.reason === 'string' && req.body.reason.trim()
          ? req.body.reason.trim().slice(0, 120)
          : 'Annulé par l’administrateur';
      if (!isValidDocId(txId)) {
        res.status(400).json({ error: 'Transaction invalide.' });
        return;
      }
      await adminDb.runTransaction(async (t) => {
        const txRef = adminDb.collection('transactions').doc(txId);
        const snap = await t.get(txRef);
        if (!snap.exists) throw new Error('Transaction introuvable.');
        const txData = snap.data()!;
        const status = String(txData.status);
        const type = String(txData.type);
        if (status !== 'pending' && status !== 'awaiting_otp') {
          throw new Error('Seules les opérations en attente peuvent être annulées.');
        }
        if (type === 'withdraw_agent' || type === 'withdraw_saspay') {
          const amount = Number(txData.amountXof || 0);
          t.update(adminDb.collection('users').doc(String(txData.userId)), {
            balanceXof: FieldValue.increment(amount),
            totalWithdrawnXof: FieldValue.increment(-amount),
            updatedAt: serverNow(),
          });
          if (type === 'withdraw_agent') {
            t.delete(adminDb.collection('transactionSecrets').doc(txId));
          }
        }
        t.update(txRef, {
          status: 'cancelled',
          requiresAdminApproval: false,
          note:
            type === 'withdraw_agent' || type === 'withdraw_saspay'
              ? `${reason} (solde recrédité)`
              : reason,
          updatedAt: serverNow(),
        });
      });
      await writeAuditLog({
        actorUid: req.authUid!,
        actorEmail: req.authEmail,
        actorRole: 'admin',
        action: 'transaction_cancelled',
        targetId: txId,
        details: reason,
      });
      res.json({ cancelled: true });
    } catch (err) {
      handleServerError(res, err, 'Annulation impossible.');
    }
  });

  // Admin approve a high-value held SasPay payout
  app.post('/api/admin/payouts/approve', requireVerifiedAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const adminFlag = await isUserAdmin(req.authUid!, req.authEmail, req.authEmailVerified);
      if (!adminFlag) {
        res.status(403).json({ error: 'Accès administrateur requis.' });
        return;
      }
      const txId = String(req.body?.txId || '').trim();
      if (!isValidDocId(txId)) {
        res.status(400).json({ error: 'Identifiant de transaction invalide.' });
        return;
      }
      const txRef = adminDb.collection('transactions').doc(txId);
      const txSnap = await txRef.get();
      if (!txSnap.exists) {
        res.status(404).json({ error: 'Transaction introuvable.' });
        return;
      }
      const txData = txSnap.data()!;
      if (txData.type !== 'withdraw_saspay' || txData.status !== 'pending' || !txData.requiresAdminApproval) {
        res.status(400).json({ error: 'Cette transaction ne requiert pas d’approbation manuelle.' });
        return;
      }

      const amount = Number(txData.amountXof || 0);
      const country = String(txData.country || '');
      const network = String(txData.network || '');
      const phone = String(txData.phone || '');
      const recipientName = String(txData.userLabel || 'Joueur');
      const userId = String(txData.userId || '');

      if (!SASPAY_API_KEY) {
        const ref = `SP-SBX-OUT-${Date.now()}-${crypto.randomInt(1000, 9999)}`;
        await txRef.update({
          status: 'completed',
          requiresAdminApproval: false,
          providerRef: ref,
          note: 'Approuvé par admin (Sandbox local)',
          updatedAt: serverNow(),
        });
        await writeAuditLog({
          actorUid: req.authUid!,
          actorEmail: req.authEmail,
          actorRole: 'admin',
          action: 'payout_approved',
          targetId: txId,
          details: `Retrait ${amount.toLocaleString('fr-FR')} XOF approuvé (Sandbox local).`,
        });
        res.json({ approved: true, status: 'completed', providerRef: ref });
        return;
      }

      const userSnap = await adminDb.collection('users').doc(userId).get();
      const email = String(userSnap.data()?.email || 'joueur@ronde-fruits.app');
      const nameParts = splitCustomerName(recipientName);
      const result = await saspayFetch('/payouts/initialize/', {
        method: 'POST',
        idempotencyKey: `adm-approve-${txId}`,
        body: {
          amount: formatSasPayAmount(amount),
          currency: 'XOF',
          country,
          method: network,
          description: `Retrait ${recipientName}`,
          customer: {
            email,
            first_name: nameParts.first_name,
            last_name: nameParts.last_name,
            phone,
          },
          recipient: {
            msisdn: phone,
          },
          metadata: { uid: userId, txId, approvedBy: req.authUid, source: 'ronde-des-fruits' },
        },
      });
      if (!result.ok) {
        sendSasPayError(res, result, 'Échec de l’envoi SasPay lors de l’approbation.');
        return;
      }
      const inner = unwrapSasPayPayload(result.data);
      const providerRef = String(inner.id || txId);
      const mappedStatus = inner.status ? mapSasPayStatus(inner.status) : 'pending';
      await txRef.update({
        status: mappedStatus,
        requiresAdminApproval: false,
        providerRef,
        note: 'Approuvé manuellement par admin — transmis à SasPay',
        updatedAt: serverNow(),
      });
      await writeAuditLog({
        actorUid: req.authUid!,
        actorEmail: req.authEmail,
        actorRole: 'admin',
        action: 'payout_approved',
        targetId: txId,
        details: `Retrait ${amount.toLocaleString('fr-FR')} XOF approuvé et transmis à SasPay (${providerRef}).`,
      });
      res.json({ approved: true, status: mappedStatus, providerRef });
    } catch (err) {
      handleServerError(res, err, 'Approbation du retrait impossible.');
    }
  });

  // Admin audit logs (latest 100 entries)
  app.get('/api/admin/audit-logs', requireVerifiedAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const adminFlag = await isUserAdmin(req.authUid!, req.authEmail, req.authEmailVerified);
      if (!adminFlag) {
        res.status(403).json({ error: 'Accès administrateur requis.' });
        return;
      }
      const snap = await adminDb
        .collection('auditLogs')
        .orderBy('createdAt', 'desc')
        .limit(100)
        .get()
        .catch(async () => adminDb.collection('auditLogs').limit(100).get());
      const logs = snap.docs
        .map((d) => serializeUserDoc(d.data()))
        .filter(Boolean)
        .sort((a, b) => String((b as { createdAt?: string }).createdAt || '').localeCompare(String((a as { createdAt?: string }).createdAt || '')));
      res.json({ logs });
    } catch (err) {
      handleServerError(res, err, 'Impossible de lire le journal d’audit.');
    }
  });

  // Admin hot-reloadable settings GET/POST
  app.get('/api/admin/settings', requireVerifiedAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const adminFlag = await isUserAdmin(req.authUid!, req.authEmail, req.authEmailVerified);
      if (!adminFlag) {
        res.status(403).json({ error: 'Accès administrateur requis.' });
        return;
      }
      const settings = await getPlatformSettings();
      res.json({ settings });
    } catch (err) {
      handleServerError(res, err, 'Impossible de lire les paramètres.');
    }
  });

  app.post('/api/admin/settings', requireVerifiedAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const adminFlag = await isUserAdmin(req.authUid!, req.authEmail, req.authEmailVerified);
      if (!adminFlag) {
        res.status(403).json({ error: 'Accès administrateur requis.' });
        return;
      }
      const next = normalizePlatformSettings(req.body as Record<string, unknown>);
      if (next.minDepositXof > next.maxDepositXof) {
        res.status(400).json({ error: 'Le dépôt minimum ne peut pas dépasser le maximum.' });
        return;
      }
      if (next.minWithdrawXof > next.maxWithdrawXof) {
        res.status(400).json({ error: 'Le retrait minimum ne peut pas dépasser le maximum.' });
        return;
      }
      if (next.minBetXof > next.maxBetXof) {
        res.status(400).json({ error: 'La mise minimale ne peut pas dépasser le maximum.' });
        return;
      }
      await adminDb.collection('platformSettings').doc('global').set({
        ...next,
        updatedAt: serverNow(),
        updatedBy: req.authEmail || req.authUid,
      });
      invalidatePlatformSettingsCache();
      await writeAuditLog({
        actorUid: req.authUid!,
        actorEmail: req.authEmail,
        actorRole: 'admin',
        action: 'settings_updated',
        targetId: 'global',
        details: `Paramètres mis à jour (argent réel: ${next.realMoneyEnabled ? 'ON' : 'OFF'}, seuil validation: ${next.manualApprovalThresholdXof.toLocaleString('fr-FR')} XOF)`,
      });
      const fresh = await getPlatformSettings();
      res.json({ settings: fresh });
    } catch (err) {
      handleServerError(res, err, 'Enregistrement des paramètres impossible.');
    }
  });

  // Admin live system health, Firebase infrastructure & compliance diagnostic (ZERO secrets leaked)
  app.get('/api/admin/system/health', requireVerifiedAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const adminFlag = await isUserAdmin(req.authUid!, req.authEmail, req.authEmailVerified);
      if (!adminFlag) {
        res.status(403).json({ error: 'Accès administrateur requis.' });
        return;
      }

      const gate = getReleaseGateSummary();
      const settings = await getPlatformSettings();

      let firestoreOk = false;
      let firestoreLatencyMs = 0;
      let firestoreError: string | null = null;
      let lastWriteTestAt: string | null = null;
      const counts = {
        admins: 0,
        users: 0,
        playerIds: 0,
        agents: 0,
        transactions: 0,
        transactionSecrets: 0,
        referrals: 0,
        referralCodes: 0,
        gameRounds: 0,
        auditLogs: 0,
        webhookEvents: 0,
        platformSettings: 0,
        announcements: 0,
      };

      const fsStart = Date.now();
      try {
        const hcSnap = await adminDb.collection('platformSettings').doc('healthcheck').get();
        firestoreLatencyMs = Date.now() - fsStart;
        firestoreOk = true;
        if (hcSnap.exists) {
          const ts = hcSnap.data()?.testedAt;
          lastWriteTestAt = ts && typeof ts.toDate === 'function' ? ts.toDate().toISOString() : null;
        }
        const [
          admC,
          uC,
          pidC,
          aC,
          tC,
          tsC,
          refC,
          rcC,
          gC,
          lC,
          wC,
          psC,
          annC,
        ] = await Promise.all([
          adminDb.collection('admins').count().get(),
          adminDb.collection('users').count().get(),
          adminDb.collection('playerIds').count().get(),
          adminDb.collection('agents').count().get(),
          adminDb.collection('transactions').count().get(),
          adminDb.collection('transactionSecrets').count().get(),
          adminDb.collection('referrals').count().get(),
          adminDb.collection('referralCodes').count().get(),
          adminDb.collection('gameRounds').count().get(),
          adminDb.collection('auditLogs').count().get(),
          adminDb.collection('webhookEvents').count().get(),
          adminDb.collection('platformSettings').count().get(),
          adminDb.collection('announcements').count().get(),
        ]);
        counts.admins = admC.data().count;
        counts.users = uC.data().count;
        counts.playerIds = pidC.data().count;
        counts.agents = aC.data().count;
        counts.transactions = tC.data().count;
        counts.transactionSecrets = tsC.data().count;
        counts.referrals = refC.data().count;
        counts.referralCodes = rcC.data().count;
        counts.gameRounds = gC.data().count;
        counts.auditLogs = lC.data().count;
        counts.webhookEvents = wC.data().count;
        counts.platformSettings = psC.data().count;
        counts.announcements = annC.data().count;
      } catch (err) {
        firestoreLatencyMs = Date.now() - fsStart;
        firestoreError = isPermissionDeniedError(err)
          ? 'Accès Firestore refusé (vérifiez le rôle roles/datastore.user).'
          : 'Erreur de lecture Firestore Admin.';
      }

      let authOk = false;
      let authLatencyMs = 0;
      let authError: string | null = null;
      const authStart = Date.now();
      try {
        if (firebaseCredentialsSource !== 'application_default') {
          await adminAuth.listUsers(1);
          authLatencyMs = Date.now() - authStart;
          authOk = true;
        } else {
          // Check Afroface Web Auth reachability directly without touching the host project ADC.
          if (!firebaseWebApiKey) {
            throw new Error('Missing Afroface Web API key');
          }
          const probeRes = await fetch(
            `https://identitytoolkit.googleapis.com/v1/accounts:createAuthUri?key=${encodeURIComponent(firebaseWebApiKey)}`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                identifier: INITIAL_ADMIN_EMAIL,
                continueUri: `https://${firebaseProjectId}.firebaseapp.com`,
              }),
            }
          );
          authLatencyMs = Date.now() - authStart;
          if (probeRes.ok) {
            authOk = true;
          } else {
            authError = `Auth REST ${firebaseProjectId} inaccessible (HTTP ${probeRes.status}).`;
          }
        }
      } catch (err) {
        authLatencyMs = Date.now() - authStart;
        if (isIdentityToolkitDisabledError(err)) {
          authError = `Auth Admin SDK nécessite la clé JSON de ${firebaseProjectId} dans GOOGLE_APPLICATION_CREDENTIALS${
            firebaseCredentialsParseStatus === 'invalid_json'
              ? ' (JSON invalide)'
              : firebaseCredentialsParseStatus === 'wrong_project'
              ? ' (mauvais projet)'
              : ''
          }. L’inscription/connexion reste active sur ${firebaseProjectId}.`;
        } else {
          authError = `Impossible de joindre Firebase Auth (${firebaseProjectId}).`;
        }
      }

      const mem = process.memoryUsage();
      res.json({
        checkedAt: new Date().toISOString(),
        runtime: {
          nodeEnv: isProduction ? 'production' : 'development',
          uptimeSeconds: Math.floor(process.uptime()),
          memoryRssMb: Math.round(mem.rss / (1024 * 1024)),
        },
        releaseGate: {
          ...gate,
          adminToggleEnabled: settings.realMoneyEnabled,
          effectiveRealMoneyEnabled: REAL_MONEY_ENABLED && settings.realMoneyEnabled,
        },
        firebase: {
          projectId: firebaseProjectId,
          serviceAccountProjectId: firebaseServiceAccountProjectId,
          envProjectIdMismatch: hasEnvProjectIdMismatch,
          databaseId: firestoreDatabaseId || '(default)',
          credentialsConfigured: hasGoogleCredentialsEnv,
          credentialsSource: firebaseCredentialsSource,
          credentialsParseStatus: firebaseCredentialsParseStatus,
          firestoreOk,
          firestoreLatencyMs,
          firestoreError,
          lastWriteTestAt,
          authOk,
          authLatencyMs,
          authError,
          counts,
        },
        saspay: {
          configured: Boolean(SASPAY_API_KEY),
          webhookConfigured: Boolean(SASPAY_WEBHOOK_SECRET),
          mode: SASPAY_API_KEY ? SASPAY_MODE : 'sandbox',
          baseUrl: SASPAY_API_BASE_URL,
        },
        settings,
      });
    } catch (err) {
      handleServerError(res, err, 'Diagnostic système impossible.');
    }
  });

  // Admin safe Firestore write/read probe (verifies roles/datastore.user write permission)
  app.post('/api/admin/system/test-write', requireVerifiedAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const adminFlag = await isUserAdmin(req.authUid!, req.authEmail, req.authEmailVerified);
      if (!adminFlag) {
        res.status(403).json({ error: 'Accès administrateur requis.' });
        return;
      }
      const start = Date.now();
      const ref = adminDb.collection('platformSettings').doc('healthcheck');
      await ref.set(
        {
          testedAt: serverNow(),
          testedBy: req.authEmail || req.authUid,
          ok: true,
        },
        { merge: true }
      );
      const snap = await ref.get();
      const latencyMs = Date.now() - start;
      const ts = snap.data()?.testedAt;
      const testedAt = ts && typeof ts.toDate === 'function' ? ts.toDate().toISOString() : new Date().toISOString();

      await writeAuditLog({
        actorUid: req.authUid!,
        actorEmail: req.authEmail,
        actorRole: 'admin',
        action: 'system_write_test',
        targetId: 'platformSettings/healthcheck',
        details: `Test lecture/écriture Firestore réussi (${latencyMs} ms)`,
      });

      res.json({ ok: true, latencyMs, testedAt });
    } catch (err) {
      handleServerError(res, err, 'Test d’écriture Firestore échoué.');
    }
  });

  // -------------------------------------------------------------------------
  // Database Foundations Bootstrap & Announcements CRUD
  // -------------------------------------------------------------------------
  const SCHEMA_VERSION = '5.2.0';
  const COLLECTIONS_CATALOG = [
    { name: 'admins', label: 'Administrateurs', access: 'Lecture propre/admin · Écriture serveur' },
    { name: 'users', label: 'Utilisateurs & portefeuilles', access: 'Propriétaire/admin · Écriture serveur' },
    { name: 'playerIds', label: 'Registre ID joueurs', access: 'Serveur uniquement' },
    { name: 'agents', label: 'Répertoire des agents', access: 'Lecture connectée · Écriture serveur' },
    { name: 'transactions', label: 'Grand livre transactions', access: 'Propriétaire/agent/admin · Écriture serveur' },
    { name: 'transactionSecrets', label: 'Secrets OTP hachés', access: 'Serveur uniquement' },
    { name: 'referrals', label: 'Graphe d’affiliation', access: 'Parrain/filleul/admin · Écriture serveur' },
    { name: 'referralCodes', label: 'Codes de parrainage', access: 'Lecture connectée · Écriture serveur' },
    { name: 'gameRounds', label: 'Historique parties réelles', access: 'Propriétaire/admin · Écriture serveur' },
    { name: 'auditLogs', label: 'Journal d’audit immuable', access: 'Serveur uniquement' },
    { name: 'webhookEvents', label: 'Événements webhook SasPay', access: 'Serveur uniquement' },
    { name: 'platformSettings', label: 'Paramètres à chaud & schéma', access: 'Serveur uniquement' },
    { name: 'announcements', label: 'Annonces & bannières', access: 'Lecture active · Écriture serveur' },
  ] as const;

  let cachedAnnouncements: { expiresAt: number; items: Record<string, unknown>[] } | null = null;

  function invalidateAnnouncementsCache(): void {
    cachedAnnouncements = null;
  }

  async function ensureDatabaseFoundations(opts: {
    actorUid: string;
    actorEmail?: string;
    actorRole: 'admin' | 'system';
  }) {
    const createdDocs: string[] = [];
    const existingDocs: string[] = [];

    const globalRef = adminDb.collection('platformSettings').doc('global');
    const schemaRef = adminDb.collection('platformSettings').doc('schemaVersion');
    const [globalSnap, schemaSnap] = await Promise.all([globalRef.get(), schemaRef.get()]);

    if (!globalSnap.exists) {
      await globalRef.set({
        ...DEFAULT_PLATFORM_SETTINGS,
        updatedAt: serverNow(),
        updatedBy: opts.actorEmail || opts.actorUid,
      });
      invalidatePlatformSettingsCache();
      createdDocs.push('platformSettings/global');
    } else {
      existingDocs.push('platformSettings/global');
      // One-time migration to schema 5.2.0: remove daily deposit/withdraw caps (0 = unlimited)
      const prevVersion = String(schemaSnap.data()?.version || '');
      if (prevVersion !== SCHEMA_VERSION) {
        await globalRef.set(
          {
            dailyDepositLimitXof: 0,
            dailyWithdrawLimitXof: 0,
            updatedAt: serverNow(),
            updatedBy: opts.actorEmail || opts.actorUid,
          },
          { merge: true }
        );
        invalidatePlatformSettingsCache();
      }
    }

    const countersRef = adminDb.collection('platformSettings').doc('counters');
    const countersSnap = await countersRef.get();
    if (!countersSnap.exists) {
      await countersRef.set({
        lastPlayerNumber: 0,
        updatedAt: serverNow(),
      });
      createdDocs.push('platformSettings/counters');
    } else {
      existingDocs.push('platformSettings/counters');
    }

    const isFirstSchemaInit = !schemaSnap.exists;
    let initializedAtIso = new Date().toISOString();
    if (schemaSnap.exists) {
      const prevInit = schemaSnap.data()?.initializedAt;
      initializedAtIso =
        typeof prevInit === 'string'
          ? prevInit
          : prevInit?.toDate
          ? prevInit.toDate().toISOString()
          : initializedAtIso;
      existingDocs.push('platformSettings/schemaVersion');
    } else {
      createdDocs.push('platformSettings/schemaVersion');
    }

    await schemaRef.set(
      {
        version: SCHEMA_VERSION,
        collections: COLLECTIONS_CATALOG.map((c) => c.name),
        initializedAt: initializedAtIso,
        lastVerifiedAt: serverNow(),
        lastVerifiedBy: opts.actorEmail || opts.actorUid,
      },
      { merge: true }
    );

    // Ensure initial admin marker doc exists only when SA credentials for afroface-a2a9b are available
    // (avoids calling Identity Toolkit on the Cloud Run host project during startup).
    if (firebaseCredentialsSource !== 'application_default') {
      try {
        const ownerRecord = await adminAuth.getUserByEmail(INITIAL_ADMIN_EMAIL);
        const adminMarkerRef = adminDb.collection('admins').doc(ownerRecord.uid);
        const markerSnap = await adminMarkerRef.get();
        if (!markerSnap.exists) {
          await adminMarkerRef.set({
            uid: ownerRecord.uid,
            email: ownerRecord.email || INITIAL_ADMIN_EMAIL,
            createdAt: serverNow(),
          });
          createdDocs.push(`admins/${ownerRecord.uid}`);
        } else {
          existingDocs.push(`admins/${ownerRecord.uid}`);
        }
      } catch {
        // Owner Auth record may not exist yet — safely skipped
      }
    }

    // Seed welcome announcement only once on very first schema bootstrap (never resurrects after deletion)
    if (isFirstSchemaInit) {
      const welcomeRef = adminDb.collection('announcements').doc('welcome');
      const welcomeSnap = await welcomeRef.get();
      if (!welcomeSnap.exists) {
        await welcomeRef.set({
          announcementId: 'welcome',
          title: 'Bienvenue sur BETCASHIN',
          message:
            'Jouez en mode Démo gratuit ou passez en mode Jouer via SasPay Mobile Money et nos agents agréés.',
          level: 'info',
          audience: 'all',
          active: true,
          createdBy: opts.actorEmail || 'system',
          createdAt: serverNow(),
          updatedAt: serverNow(),
        });
        invalidateAnnouncementsCache();
        createdDocs.push('announcements/welcome');
      }
    }

    const countsArr = await Promise.all(
      COLLECTIONS_CATALOG.map(async (c) => {
        try {
          const snap = await adminDb.collection(c.name).count().get();
          return [c.name, snap.data().count] as const;
        } catch {
          return [c.name, 0] as const;
        }
      })
    );
    const counts: Record<string, number> = Object.fromEntries(countsArr);

    if (opts.actorRole === 'admin') {
      await writeAuditLog({
        actorUid: opts.actorUid,
        actorEmail: opts.actorEmail,
        actorRole: 'admin',
        action: 'database_bootstrapped',
        targetId: 'platformSettings/schemaVersion',
        details: `Initialisation des bases v${SCHEMA_VERSION} (${createdDocs.length} créés, ${existingDocs.length} déjà prêts).`,
        meta: { createdDocs, counts },
      });
    }

    return {
      ok: true,
      schemaVersion: SCHEMA_VERSION,
      initializedAt: initializedAtIso,
      createdDocs,
      existingDocs,
      counts,
      collections: COLLECTIONS_CATALOG.map((c) => ({
        name: c.name,
        label: c.label,
        access: c.access,
        count: counts[c.name] ?? 0,
      })),
    };
  }

  app.post('/api/admin/system/bootstrap-db', requireVerifiedAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const adminFlag = await isUserAdmin(req.authUid!, req.authEmail, req.authEmailVerified);
      if (!adminFlag) {
        res.status(403).json({ error: 'Accès administrateur requis.' });
        return;
      }
      const report = await ensureDatabaseFoundations({
        actorUid: req.authUid!,
        actorEmail: req.authEmail,
        actorRole: 'admin',
      });
      res.json(report);
    } catch (err) {
      handleServerError(res, err, 'Initialisation des bases Firestore impossible.');
    }
  });

  app.get('/api/announcements/active', async (req: Request, res: Response) => {
    const requestedAudience = req.query.audience === 'agents' ? 'agents' : 'players';
    try {
      let items: Record<string, unknown>[];
      if (cachedAnnouncements && cachedAnnouncements.expiresAt > Date.now()) {
        items = cachedAnnouncements.items;
      } else {
        const snap = await adminDb
          .collection('announcements')
          .where('active', '==', true)
          .limit(15)
          .get();
        items = snap.docs
          .map((d) => serializeUserDoc(d.data()))
          .filter(Boolean)
          .sort((a, b) =>
            String((b as { createdAt?: string }).createdAt || '').localeCompare(
              String((a as { createdAt?: string }).createdAt || '')
            )
          ) as Record<string, unknown>[];
        cachedAnnouncements = { expiresAt: Date.now() + 20_000, items };
      }
      const filtered = items
        .filter((it) => it.audience === 'all' || it.audience === requestedAudience)
        .slice(0, 3);
      res.json({ announcements: filtered });
    } catch {
      res.json({ announcements: [] });
    }
  });

  app.get('/api/admin/announcements', requireVerifiedAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const adminFlag = await isUserAdmin(req.authUid!, req.authEmail, req.authEmailVerified);
      if (!adminFlag) {
        res.status(403).json({ error: 'Accès administrateur requis.' });
        return;
      }
      const snap = await adminDb.collection('announcements').limit(50).get();
      const announcements = snap.docs
        .map((d) => serializeUserDoc(d.data()))
        .filter(Boolean)
        .sort((a, b) =>
          String((b as { createdAt?: string }).createdAt || '').localeCompare(
            String((a as { createdAt?: string }).createdAt || '')
          )
        );
      res.json({ announcements });
    } catch (err) {
      handleServerError(res, err, 'Impossible de charger les annonces.');
    }
  });

  app.post('/api/admin/announcements', requireVerifiedAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const adminFlag = await isUserAdmin(req.authUid!, req.authEmail, req.authEmailVerified);
      if (!adminFlag) {
        res.status(403).json({ error: 'Accès administrateur requis.' });
        return;
      }
      const rawId = String(req.body?.announcementId || '').trim();
      const announcementId = rawId && isValidDocId(rawId) ? rawId : generateId('ANN');
      const title = String(req.body?.title || '').trim().slice(0, 100);
      const message = String(req.body?.message || '').trim().slice(0, 280);
      const level = ['info', 'promo', 'warning'].includes(String(req.body?.level))
        ? (String(req.body.level) as 'info' | 'promo' | 'warning')
        : 'info';
      const audience = ['all', 'players', 'agents'].includes(String(req.body?.audience))
        ? (String(req.body.audience) as 'all' | 'players' | 'agents')
        : 'all';
      const active = Boolean(req.body?.active ?? true);

      if (title.length < 3 || message.length < 5) {
        res.status(400).json({ error: 'Titre (min. 3 car.) et message (min. 5 car.) requis.' });
        return;
      }

      const ref = adminDb.collection('announcements').doc(announcementId);
      const existing = await ref.get();
      await ref.set({
        announcementId,
        title,
        message,
        level,
        audience,
        active,
        createdBy: req.authEmail || req.authUid,
        createdAt: existing.exists ? existing.data()?.createdAt || serverNow() : serverNow(),
        updatedAt: serverNow(),
      });
      invalidateAnnouncementsCache();

      await writeAuditLog({
        actorUid: req.authUid!,
        actorEmail: req.authEmail,
        actorRole: 'admin',
        action: existing.exists ? 'announcement_updated' : 'announcement_created',
        targetId: announcementId,
        details: `Annonce "${title}" (${audience}, ${active ? 'active' : 'masquée'}).`,
      });

      const savedSnap = await ref.get();
      res.json({ announcement: serializeUserDoc(savedSnap.data()!) });
    } catch (err) {
      handleServerError(res, err, 'Enregistrement de l’annonce impossible.');
    }
  });

  app.delete('/api/admin/announcements/:id', requireVerifiedAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const adminFlag = await isUserAdmin(req.authUid!, req.authEmail, req.authEmailVerified);
      if (!adminFlag) {
        res.status(403).json({ error: 'Accès administrateur requis.' });
        return;
      }
      const id = String(req.params.id || '').trim();
      if (!isValidDocId(id)) {
        res.status(400).json({ error: 'Identifiant d’annonce invalide.' });
        return;
      }
      await adminDb.collection('announcements').doc(id).delete();
      invalidateAnnouncementsCache();

      await writeAuditLog({
        actorUid: req.authUid!,
        actorEmail: req.authEmail,
        actorRole: 'admin',
        action: 'announcement_deleted',
        targetId: id,
        details: `Annonce ${id} supprimée.`,
      });

      res.json({ deleted: true });
    } catch (err) {
      handleServerError(res, err, 'Suppression de l’annonce impossible.');
    }
  });

  // -------------------------------------------------------------------------
  // SasPay Webhook receiver: X-Webhook-Timestamp + HMAC-SHA256(`${timestamp}.${rawBody}`)
  // -------------------------------------------------------------------------
  app.post('/api/webhooks/saspay', async (req: AuthenticatedRequest, res: Response) => {
    const signatureHeader = String(req.headers['x-webhook-signature'] || '').trim().toLowerCase();
    const timestampHeader = String(req.headers['x-webhook-timestamp'] || '').trim();
    const eventHeader = String(req.headers['x-webhook-event'] || '').trim();

    if (!SASPAY_WEBHOOK_SECRET) {
      res.status(503).json({ error: 'SASPAY_WEBHOOK_SECRET non configuré.' });
      return;
    }

    const tsNum = Number(timestampHeader);
    const nowSec = Math.floor(Date.now() / 1000);
    if (!timestampHeader || !Number.isFinite(tsNum) || Math.abs(nowSec - tsNum) > 300) {
      res.status(401).json({ error: 'Horodatage webhook expiré ou invalide.' });
      return;
    }

    if (!signatureHeader || !req.rawBody) {
      res.status(401).json({ error: 'Signature webhook manquante.' });
      return;
    }

    // Official spec: sign `${timestamp}.${rawBody}` with signing_secret
    const signedPayload = Buffer.concat([
      Buffer.from(`${timestampHeader}.`, 'utf-8'),
      req.rawBody,
    ]);
    const expectedHex = crypto
      .createHmac('sha256', SASPAY_WEBHOOK_SECRET)
      .update(signedPayload)
      .digest('hex')
      .toLowerCase();

    if (!safeEqualStrings(signatureHeader.replace(/^sha256=/, ''), expectedHex)) {
      res.status(401).json({ error: 'Signature webhook invalide.' });
      return;
    }

    const body = req.body as Record<string, unknown> | undefined;
    const eventName = String(eventHeader || body?.event || 'unknown').slice(0, 64);
    const dataObj = (
      body?.data && typeof body.data === 'object' ? body.data : {}
    ) as Record<string, unknown>;
    const ref = String(dataObj.id || dataObj.reference || dataObj.payout_id || '').slice(0, 128);
    const rawStatus = String(dataObj.status || 'unknown').toUpperCase().slice(0, 40);

    const whId = generateId('WH');
    const receivedAtIso = new Date().toISOString();
    const whRecord: VerifiedWebhookEvent = {
      id: whId,
      event: eventName,
      reference: ref,
      status: rawStatus,
      receivedAt: receivedAtIso,
    };
    verifiedWebhookEvents.unshift(whRecord);
    if (verifiedWebhookEvents.length > 50) {
      verifiedWebhookEvents.length = 50;
    }
    try {
      await adminDb.collection('webhookEvents').doc(whId).set({
        ...whRecord,
        createdAt: serverNow(),
      });
    } catch (err) {
      console.error('[webhook-persist] write failed:', err);
    }

    // Respond quickly after idempotent settlement.
    // Only act on documented final transaction.* events; ignore webhook.test,
    // settlement.* (payload shape still stabilizing), and wallet_transfer.* for player balances.
    const isFinalTransactionEvent =
      eventName === 'transaction.success' ||
      eventName === 'transaction.failed' ||
      eventName === 'transaction.cancelled';
    if (ref && isFinalTransactionEvent) {
      try {
        const mappedStatus = eventName === 'transaction.success' ? 'completed' : 'failed';
        await settlePendingSasPayDepositByRef(ref, mappedStatus, {
          netAmountXof: parseSasPayDecimalToIntXof(dataObj.net_amount),
          chargedXof: parseSasPayDecimalToIntXof(dataObj.debited_amount),
          note:
            mappedStatus === 'completed'
              ? `Confirmé par webhook SasPay (${eventName})`
              : `Terminé par webhook SasPay (${eventName})`,
        });
      } catch (err) {
        console.error('Webhook settlement error:', err);
      }
    }

    res.status(200).json({ received: true });
  });

  // Expose recent verified webhook references for verified Admin only (persisted in Firestore)
  app.get('/api/payments/saspay/webhooks/recent', requireVerifiedAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const adminFlag = await isUserAdmin(req.authUid!, req.authEmail, req.authEmailVerified);
      if (!adminFlag) {
        res.status(403).json({ error: 'Accès administrateur requis.' });
        return;
      }
      try {
        const snap = await adminDb
          .collection('webhookEvents')
          .orderBy('createdAt', 'desc')
          .limit(30)
          .get();
        const events = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: String(data.id || d.id),
            event: String(data.event || 'unknown'),
            reference: String(data.reference || ''),
            status: String(data.status || 'UNKNOWN'),
            receivedAt:
              data.receivedAt ||
              (data.createdAt?.toDate ? data.createdAt.toDate().toISOString() : new Date().toISOString()),
          };
        });
        res.json({ events });
        return;
      } catch {
        res.json({ events: verifiedWebhookEvents.slice(0, 30) });
      }
    } catch (err) {
      handleServerError(res, err, 'Impossible de lire les webhooks récents.');
    }
  });

  // Mount Vite middleware in dev or serve built assets in production
  if (!isProduction) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.use((_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `BETCASHIN server listening on http://localhost:${PORT} (SasPay mode: ${
        SASPAY_API_KEY ? SASPAY_MODE : 'sandbox-simulation'
      }, server-authoritative wallet enabled)`
    );
    void ensureDatabaseFoundations({ actorUid: 'system', actorRole: 'system' }).catch(() => {
      // Non-fatal if Firestore credentials are unavailable during local startup
    });
  });
}

bootstrap().catch((err) => {
  console.error('Server bootstrap failed:', err);
  process.exit(1);
});
