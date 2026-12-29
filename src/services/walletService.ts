import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  EmailAuthProvider,
  reauthenticateWithCredential,
  sendPasswordResetEmail,
  signInWithCustomToken,
  signInWithEmailAndPassword,
  updatePassword,
  type User,
} from 'firebase/auth';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import type {
  AdminOverviewResponse,
  AgentDirectCashInResult,
  AgentListing,
  AgentPlayerLookupResult,
  AnnouncementItem,
  AuditLogItem,
  DatabaseBootstrapResult,
  GameRoundRecord,
  PlatformSettings,
  ReferralRecord,
  SasPayDiagnostics,
  SasPayStatusInfo,
  SerializedAgentListing,
  SystemHealthResponse,
  TransactionStatus,
  UserProfile,
  WalletTransaction,
  WebhookLogItem,
} from '../types/wallet';

const PENDING_REF_KEY = 'ronde-fruits-pending-ref';

export function captureReferralFromUrl(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const params = new URLSearchParams(window.location.search);
    const refParam = (params.get('ref') || '')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, 12);
    if (refParam.length >= 6) {
      window.localStorage.setItem(PENDING_REF_KEY, refParam);
      return refParam;
    }
    return window.localStorage.getItem(PENDING_REF_KEY);
  } catch {
    return null;
  }
}

export function getPendingReferralCode(): string {
  try {
    return window.localStorage.getItem(PENDING_REF_KEY) || '';
  } catch {
    return '';
  }
}

export function clearPendingReferral(): void {
  try {
    window.localStorage.removeItem(PENDING_REF_KEY);
  } catch {
    // Ignore storage error
  }
}

export async function getAuthHeaders(user: User): Promise<HeadersInit> {
  const token = await user.getIdToken();
  return {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  };
}

async function postJson<T>(url: string, headers: HeadersInit, body: Record<string, unknown>): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || 'Requête serveur refusée.');
  }
  return data;
}

export async function fetchSasPayConfig(): Promise<SasPayStatusInfo> {
  const res = await fetch('/api/payments/saspay/config');
  if (!res.ok) {
    throw new Error('Impossible de lire la configuration SasPay.');
  }
  return (await res.json()) as SasPayStatusInfo;
}

export async function ensureUserProfile(user: User): Promise<UserProfile> {
  const headers = await getAuthHeaders(user);
  const pendingRefCode = captureReferralFromUrl() || '';
  const data = await postJson<{ profile: UserProfile }>('/api/wallet/profile/bootstrap', headers, {
    pendingRefCode,
  });
  if (data.profile?.referredByUid && pendingRefCode) {
    clearPendingReferral();
  }
  return data.profile;
}

export async function applyReferralCode(
  user: User,
  _profile: UserProfile,
  rawCode: string
): Promise<string> {
  const headers = await getAuthHeaders(user);
  const data = await postJson<{ ownerLabel: string }>('/api/wallet/referral/apply', headers, {
    code: rawCode,
  });
  clearPendingReferral();
  return data.ownerLabel;
}

function generateIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `idem-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export async function requestSasPayDeposit(
  user: User,
  profile: UserProfile,
  params: {
    amount: number;
    country: string;
    network: string;
    phone: string;
    otp?: string;
    idempotencyKey?: string;
  }
): Promise<{
  status: TransactionStatus;
  providerRef: string;
  checkoutUrl?: string | null;
  sandbox: boolean;
  bonusAwarded: number;
  balanceXof: number;
  feeXof?: number;
  netAmountXof?: number | null;
  message?: string;
}> {
  const headers = await getAuthHeaders(user);
  return postJson('/api/payments/saspay/deposit', headers, {
    amount: params.amount,
    country: params.country,
    network: params.network,
    phone: params.phone,
    otp: params.otp || '',
    email: profile.email,
    description: `Dépôt ${profile.displayName}`,
    idempotencyKey: params.idempotencyKey || generateIdempotencyKey(),
  });
}

export async function requestSasPayCheckout(
  user: User,
  profile: UserProfile,
  amount: number
): Promise<{
  checkoutUrl: string | null;
  providerRef?: string;
  message?: string;
  sandbox: boolean;
}> {
  const headers = await getAuthHeaders(user);
  const data = await postJson<{
    checkoutUrl?: string | null;
    providerRef?: string;
    message?: string;
    sandbox?: boolean;
  }>('/api/payments/saspay/checkout', headers, {
    amount,
    email: profile.email,
    customerName: profile.displayName,
    description: `Recharge ${profile.displayName}`,
  });
  return {
    checkoutUrl: data.checkoutUrl || null,
    providerRef: data.providerRef,
    message: data.message,
    sandbox: Boolean(data.sandbox),
  };
}

export async function verifySasPayPayment(
  user: User,
  paymentId: string
): Promise<{
  status: TransactionStatus;
  rawStatus?: string;
  settled?: boolean;
  bonusAwarded?: number;
  balanceXof?: number | null;
}> {
  const headers = await getAuthHeaders(user);
  const res = await fetch(
    `/api/payments/saspay/payment/${encodeURIComponent(paymentId)}/verify`,
    { headers }
  );
  const data = (await res.json().catch(() => ({}))) as {
    error?: string;
    status: TransactionStatus;
    rawStatus?: string;
    settled?: boolean;
    bonusAwarded?: number;
    balanceXof?: number | null;
  };
  if (!res.ok) throw new Error(data.error || 'Vérification du paiement impossible.');
  return data;
}

export async function verifySasPayCheckoutStatus(
  user: User,
  sessionId: string
): Promise<{ status: TransactionStatus; settled?: boolean; bonusAwarded?: number }> {
  const headers = await getAuthHeaders(user);
  const res = await fetch(
    `/api/payments/saspay/checkout/${encodeURIComponent(sessionId)}/status`,
    { headers }
  );
  const data = (await res.json().catch(() => ({}))) as {
    error?: string;
    status: TransactionStatus;
    settled?: boolean;
    bonusAwarded?: number;
  };
  if (!res.ok) throw new Error(data.error || 'Vérification de la session Checkout impossible.');
  return data;
}

export async function verifySasPayPayout(
  user: User,
  payoutId: string
): Promise<{ status: TransactionStatus; settled?: boolean }> {
  const headers = await getAuthHeaders(user);
  const res = await fetch(
    `/api/payments/saspay/payout/${encodeURIComponent(payoutId)}/verify`,
    { headers }
  );
  const data = (await res.json().catch(() => ({}))) as {
    error?: string;
    status: TransactionStatus;
    settled?: boolean;
  };
  if (!res.ok) throw new Error(data.error || 'Vérification du retrait impossible.');
  return data;
}

export async function confirmSasPayOtp(
  user: User,
  paymentId: string,
  otp: string
): Promise<{ status: TransactionStatus; settled?: boolean }> {
  const headers = await getAuthHeaders(user);
  return postJson(
    `/api/payments/saspay/payment/${encodeURIComponent(paymentId)}/confirm-otp`,
    headers,
    { otp: otp.trim() }
  );
}

export async function fetchSasPayDiagnostics(user: User): Promise<SasPayDiagnostics> {
  const headers = await getAuthHeaders(user);
  const res = await fetch('/api/payments/saspay/diagnostics', { headers });
  const data = (await res.json().catch(() => ({}))) as SasPayDiagnostics & { error?: string };
  if (!res.ok) throw new Error(data.error || 'Diagnostic SasPay impossible.');
  return data;
}

export async function requestSasPayWithdrawal(
  user: User,
  profile: UserProfile,
  params: {
    amount: number;
    country: string;
    network: string;
    phone: string;
    idempotencyKey?: string;
  }
): Promise<{
  status: TransactionStatus;
  providerRef: string;
  sandbox: boolean;
  balanceXof: number;
  message?: string;
}> {
  const headers = await getAuthHeaders(user);
  return postJson('/api/payments/saspay/payout', headers, {
    amount: params.amount,
    country: params.country,
    network: params.network,
    phone: params.phone,
    name: profile.displayName,
    idempotencyKey: params.idempotencyKey || generateIdempotencyKey(),
  });
}

export async function createAgentCashInRequest(
  user: User,
  _profile: UserProfile,
  agentUid: string,
  amount: number,
  phone: string
): Promise<string> {
  const headers = await getAuthHeaders(user);
  const data = await postJson<{ txId: string }>('/api/wallet/agent/cashin-request', headers, {
    agentUid,
    amount,
    phone,
  });
  return data.txId;
}

export async function createAgentCashOutRequest(
  user: User,
  _profile: UserProfile,
  agentUid: string,
  amount: number,
  phone: string
): Promise<{ txId: string; otpCode: string; balanceXof: number }> {
  const headers = await getAuthHeaders(user);
  return postJson('/api/wallet/agent/cashout-request', headers, {
    agentUid,
    amount,
    phone,
  });
}

export async function transferAffiliateToMain(
  user: User,
  _profile: UserProfile,
  amount: number
): Promise<{ transferredXof: number; balanceXof: number; affiliateBalanceXof: number }> {
  const headers = await getAuthHeaders(user);
  return postJson('/api/wallet/affiliate/transfer', headers, { amount });
}

export async function agentApproveCashIn(
  user: User,
  tx: WalletTransaction
): Promise<void> {
  const headers = await getAuthHeaders(user);
  await postJson('/api/agent/cashin/approve', headers, { txId: tx.txId });
}

export async function agentApproveCashOutWithOtp(
  user: User,
  tx: WalletTransaction,
  enteredOtp: string
): Promise<void> {
  const headers = await getAuthHeaders(user);
  await postJson('/api/agent/cashout/approve', headers, {
    txId: tx.txId,
    otpCode: enteredOtp.trim(),
  });
}

export async function adminPromoteToAgent(
  user: User,
  targetUser: UserProfile,
  zone: string,
  networks: string,
  initialFloatXof: number
): Promise<void> {
  const headers = await getAuthHeaders(user);
  await postJson('/api/admin/agents/promote', headers, {
    targetUid: targetUser.uid,
    zone,
    networks,
    initialFloatXof,
  });
}

export async function adminTopUpAgentFloat(
  user: User,
  targetUid: string,
  amountXof: number
): Promise<void> {
  const headers = await getAuthHeaders(user);
  await postJson('/api/admin/agents/topup-float', headers, {
    targetUid,
    amountXof,
  });
}

export async function agentRejectCashIn(
  user: User,
  txId: string,
  reason?: string
): Promise<void> {
  const headers = await getAuthHeaders(user);
  await postJson('/api/agent/cashin/reject', headers, {
    txId,
    reason: reason || 'Demande refusée par l’agent',
  });
}

export async function agentUpdateProfile(
  user: User,
  params: { zone: string; networks: string; active?: boolean }
): Promise<SerializedAgentListing> {
  const headers = await getAuthHeaders(user);
  const data = await postJson<{ agent: SerializedAgentListing }>('/api/agent/profile/update', headers, params);
  return data.agent;
}

export async function agentLookupPlayer(
  user: User,
  identifier: string
): Promise<AgentPlayerLookupResult> {
  const headers = await getAuthHeaders(user);
  return postJson<AgentPlayerLookupResult>('/api/agent/player/lookup', headers, {
    identifier: identifier.trim(),
  });
}

export async function agentDirectCashIn(
  user: User,
  params: {
    identifier: string;
    amountXof: number;
    network: string;
    note?: string;
    idempotencyKey?: string;
  }
): Promise<AgentDirectCashInResult> {
  const headers = await getAuthHeaders(user);
  return postJson<AgentDirectCashInResult>('/api/agent/cashin/direct', headers, {
    identifier: params.identifier.trim(),
    amountXof: Math.floor(params.amountXof),
    network: params.network,
    note: (params.note || '').trim(),
    idempotencyKey: params.idempotencyKey || generateIdempotencyKey(),
  });
}

export async function fetchAdminOverview(user: User): Promise<AdminOverviewResponse> {
  const headers = await getAuthHeaders(user);
  const res = await fetch('/api/admin/overview', { headers });
  const data = (await res.json().catch(() => ({}))) as AdminOverviewResponse & { error?: string };
  if (!res.ok) throw new Error(data.error || 'Impossible de charger la console d’administration.');
  return data;
}

export async function fetchRecentWebhooks(user: User): Promise<WebhookLogItem[]> {
  const headers = await getAuthHeaders(user);
  const res = await fetch('/api/payments/saspay/webhooks/recent', { headers });
  const data = (await res.json().catch(() => ({}))) as { events?: WebhookLogItem[]; error?: string };
  if (!res.ok) throw new Error(data.error || 'Impossible de lire les webhooks.');
  return data.events || [];
}

export async function adminUpdateAgent(
  user: User,
  params: { targetUid: string; zone?: string; networks?: string; active?: boolean; commissionPercent?: number }
): Promise<void> {
  const headers = await getAuthHeaders(user);
  await postJson('/api/admin/agents/update', headers, params);
}

export async function adminDemoteAgent(user: User, targetUid: string): Promise<void> {
  const headers = await getAuthHeaders(user);
  await postJson('/api/admin/agents/demote', headers, { targetUid });
}

export async function adminAdjustUserBalance(
  user: User,
  targetUid: string,
  deltaXof: number,
  reason: string
): Promise<number> {
  const headers = await getAuthHeaders(user);
  const data = await postJson<{ balanceXof: number }>('/api/admin/users/adjust-balance', headers, {
    targetUid,
    deltaXof,
    reason,
  });
  return data.balanceXof;
}

export async function adminCancelTransaction(
  user: User,
  txId: string,
  reason?: string
): Promise<void> {
  const headers = await getAuthHeaders(user);
  await postJson('/api/admin/transactions/cancel', headers, { txId, reason });
}

export async function adminApprovePayout(
  user: User,
  txId: string
): Promise<{ approved: boolean; status: string; providerRef: string }> {
  const headers = await getAuthHeaders(user);
  return postJson('/api/admin/payouts/approve', headers, { txId });
}

export async function fetchAdminAuditLogs(user: User): Promise<AuditLogItem[]> {
  const headers = await getAuthHeaders(user);
  const res = await fetch('/api/admin/audit-logs', { headers });
  const data = (await res.json().catch(() => ({}))) as { logs?: AuditLogItem[]; error?: string };
  if (!res.ok) throw new Error(data.error || 'Impossible de charger le journal d’audit.');
  return data.logs || [];
}

export async function fetchAdminSettings(user: User): Promise<PlatformSettings> {
  const headers = await getAuthHeaders(user);
  const res = await fetch('/api/admin/settings', { headers });
  const data = (await res.json().catch(() => ({}))) as { settings: PlatformSettings; error?: string };
  if (!res.ok) throw new Error(data.error || 'Impossible de charger les paramètres.');
  return data.settings;
}

export async function updateAdminSettings(
  user: User,
  settings: Partial<PlatformSettings>
): Promise<PlatformSettings> {
  const headers = await getAuthHeaders(user);
  const data = await postJson<{ settings: PlatformSettings }>('/api/admin/settings', headers, settings as Record<string, unknown>);
  return data.settings;
}

export async function fetchAdminSystemHealth(user: User): Promise<SystemHealthResponse> {
  const headers = await getAuthHeaders(user);
  const res = await fetch('/api/admin/system/health', { headers });
  const data = (await res.json().catch(() => ({}))) as SystemHealthResponse & { error?: string };
  if (!res.ok) throw new Error(data.error || 'Diagnostic système impossible.');
  return data;
}

export async function runAdminSystemWriteTest(
  user: User
): Promise<{ ok: boolean; latencyMs: number; testedAt: string }> {
  const headers = await getAuthHeaders(user);
  return postJson('/api/admin/system/test-write', headers, {});
}

export async function agentConvertCommission(
  user: User,
  amountXof?: number
): Promise<{ convertedXof: number; agentFloatXof: number; agentCommissionBalanceXof: number }> {
  const headers = await getAuthHeaders(user);
  return postJson('/api/agent/commission/convert', headers, amountXof ? { amountXof } : {});
}

export async function fetchGameRounds(user: User): Promise<GameRoundRecord[]> {
  const headers = await getAuthHeaders(user);
  const res = await fetch('/api/game/rounds', { headers });
  const data = (await res.json().catch(() => ({}))) as { rounds?: GameRoundRecord[]; error?: string };
  if (!res.ok) throw new Error(data.error || 'Impossible de charger l’historique des parties.');
  return data.rounds || [];
}

export function normalizePlayerIdInput(raw: string): string {
  const cleaned = raw.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
  if (!cleaned) return '';
  const numOnly = /^(?:ID-?)?([0-9]+)$/.exec(cleaned);
  if (numOnly) {
    const n = Number(numOnly[1]);
    if (Number.isInteger(n) && n >= 1) return String(n);
  }
  if (cleaned.startsWith('RF-')) return cleaned.slice(0, 9);
  if (cleaned.startsWith('RF') && cleaned.length === 8) return `RF-${cleaned.slice(2)}`;
  return cleaned.slice(0, 12);
}

export interface OneClickRegisterOptions {
  displayName?: string;
  country: string;
  currency: string;
  bonusChoice: 'welcome' | 'deposit_boost' | 'none';
  promoCode?: string;
  acceptedTerms: boolean;
}

export async function registerWithGeneratedId(options: OneClickRegisterOptions): Promise<{
  user: User;
  playerId: string;
  password: string;
  country: string;
  currency: string;
  bonusChoice: 'welcome' | 'deposit_boost' | 'none';
}> {
  const capturedRef = captureReferralFromUrl() || '';
  const promoCode = (options.promoCode || '').trim().toUpperCase().slice(0, 20);
  const data = await postJson<{
    playerId: string;
    password: string;
    email?: string;
    customToken?: string | null;
    country?: string;
    currency?: string;
    bonusChoice?: 'welcome' | 'deposit_boost' | 'none';
  }>('/api/auth/register-id', { 'Content-Type': 'application/json' }, {
    displayName: (options.displayName || '').trim().slice(0, 40),
    country: options.country,
    currency: options.currency,
    bonusChoice: options.bonusChoice,
    promoCode,
    pendingRefCode: promoCode || capturedRef,
    acceptedTerms: options.acceptedTerms,
  });
  const syntheticEmail =
    data.email ||
    (/^\d+$/.test(data.playerId)
      ? `id-${data.playerId}@id.rondedesfruits.app`
      : `${data.playerId.toLowerCase()}@id.rondedesfruits.app`);
  const cred = data.customToken
    ? await signInWithCustomToken(auth, data.customToken)
    : await signInWithEmailAndPassword(auth, syntheticEmail, data.password);
  if (capturedRef || promoCode) {
    clearPendingReferral();
  }
  return {
    user: cred.user,
    playerId: data.playerId,
    password: data.password,
    country: data.country || options.country,
    currency: data.currency || options.currency,
    bonusChoice: data.bonusChoice || options.bonusChoice,
  };
}

export async function loginWithPlayerId(playerIdInput: string, password: string): Promise<User> {
  const normalized = normalizePlayerIdInput(playerIdInput);
  const isNumeric = /^\d+$/.test(normalized) && Number(normalized) >= 1;
  const isLegacy = /^RF-[A-Z0-9]{6}$/.test(normalized);
  if (!isNumeric && !isLegacy) {
    throw new Error('Identifiant invalide (ex. 1, 2, 3…).');
  }
  if (!password || password.length < 6) {
    throw new Error('Mot de passe requis (6 caractères minimum).');
  }
  const syntheticEmail = isNumeric
    ? `id-${normalized}@id.rondedesfruits.app`
    : `${normalized.toLowerCase()}@id.rondedesfruits.app`;
  try {
    const cred = await signInWithEmailAndPassword(auth, syntheticEmail, password);
    return cred.user;
  } catch (err) {
    const code = err && typeof err === 'object' ? String((err as { code?: unknown }).code || '') : '';
    if (code === 'auth/operation-not-allowed') {
      throw new Error(
        'La connexion ID/mot de passe nécessite l’activation du fournisseur Email/Password dans la console Firebase Authentication.'
      );
    }
    if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
      throw new Error('Identifiant ou mot de passe incorrect.');
    }
    if (code === 'auth/too-many-requests') {
      throw new Error('Trop de tentatives. Patientez quelques instants avant de réessayer.');
    }
    throw new Error('Connexion impossible pour le moment.');
  }
}

// ---------------------------------------------------------------------------
// Read-only Firestore queries (strictly scoped by firestore.rules)
// ---------------------------------------------------------------------------
export async function listUserTransactions(uid: string): Promise<WalletTransaction[]> {
  try {
    const q = query(
      collection(db, 'transactions'),
      where('userId', '==', uid),
      orderBy('createdAt', 'desc'),
      limit(30)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as WalletTransaction);
  } catch {
    try {
      const q = query(collection(db, 'transactions'), where('userId', '==', uid), limit(30));
      const snap = await getDocs(q);
      return snap.docs
        .map((d) => d.data() as WalletTransaction)
        .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'transactions');
    }
  }
}

export async function listAgentTransactions(agentUid: string): Promise<WalletTransaction[]> {
  try {
    const q = query(collection(db, 'transactions'), where('agentUid', '==', agentUid), limit(40));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => d.data() as WalletTransaction)
      .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'transactions');
  }
}

export async function listActiveAgents(): Promise<AgentListing[]> {
  try {
    const q = query(collection(db, 'agents'), where('active', '==', true), limit(30));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as AgentListing);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'agents');
  }
}

export async function listUserReferrals(referrerUid: string): Promise<ReferralRecord[]> {
  try {
    const q = query(collection(db, 'referrals'), where('referrerUid', '==', referrerUid), limit(50));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => d.data() as ReferralRecord)
      .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'referrals');
  }
}

export async function getAgentSelfListing(agentUid: string): Promise<AgentListing | null> {
  try {
    const snap = await getDoc(doc(db, 'agents', agentUid));
    return snap.exists() ? (snap.data() as AgentListing) : null;
  } catch {
    return null;
  }
}

export async function retrySasPayPayment(
  user: User,
  paymentId: string
): Promise<{ status: TransactionStatus; checkoutUrl: string | null }> {
  const headers = await getAuthHeaders(user);
  return postJson<{ status: TransactionStatus; checkoutUrl: string | null }>(
    `/api/payments/saspay/payment/${encodeURIComponent(paymentId)}/retry`,
    headers,
    { idempotencyKey: `retry-${paymentId}-${Date.now()}` }
  );
}

export async function cancelOwnPendingDeposit(
  user: User,
  refOrTxId: string
): Promise<{ txId: string; providerRef: string; status: 'cancelled' }> {
  const headers = await getAuthHeaders(user);
  return postJson('/api/wallet/transactions/cancel', headers, { txId: refOrTxId });
}

export async function updateOwnProfileDisplay(
  uid: string,
  displayName: string,
  phone?: string
): Promise<void> {
  const trimmedName = displayName.trim().slice(0, 80);
  if (!trimmedName) throw new Error('Le pseudo ne peut pas être vide.');
  const patch: Record<string, unknown> = {
    displayName: trimmedName,
    updatedAt: serverTimestamp(),
  };
  if (typeof phone === 'string') {
    patch.phone = phone.trim().slice(0, 24);
  }
  await updateDoc(doc(db, 'users', uid), patch);
}

export async function adminListAllUsers(): Promise<UserProfile[]> {
  try {
    const q = query(collection(db, 'users'), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as UserProfile);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'users');
  }
}

export async function fetchActiveAnnouncements(
  audience: 'players' | 'agents' = 'players'
): Promise<AnnouncementItem[]> {
  const res = await fetch(`/api/announcements/active?audience=${encodeURIComponent(audience)}`);
  if (!res.ok) return [];
  const data = (await res.json().catch(() => ({}))) as { announcements?: AnnouncementItem[] };
  return Array.isArray(data.announcements) ? data.announcements : [];
}

export async function fetchAdminAnnouncements(user: User): Promise<AnnouncementItem[]> {
  const headers = await getAuthHeaders(user);
  const res = await fetch('/api/admin/announcements', { headers });
  const data = (await res.json().catch(() => ({}))) as {
    announcements?: AnnouncementItem[];
    error?: string;
  };
  if (!res.ok) throw new Error(data.error || 'Chargement des annonces impossible.');
  return Array.isArray(data.announcements) ? data.announcements : [];
}

export async function saveAdminAnnouncement(
  user: User,
  payload: {
    announcementId?: string;
    title: string;
    message: string;
    level: 'info' | 'promo' | 'warning';
    audience: 'all' | 'players' | 'agents';
    active: boolean;
  }
): Promise<AnnouncementItem> {
  const headers = await getAuthHeaders(user);
  const data = await postJson<{ announcement: AnnouncementItem }>('/api/admin/announcements', headers, payload);
  return data.announcement;
}

export async function deleteAdminAnnouncement(user: User, announcementId: string): Promise<void> {
  const headers = await getAuthHeaders(user);
  const res = await fetch(`/api/admin/announcements/${encodeURIComponent(announcementId)}`, {
    method: 'DELETE',
    headers,
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new Error(data.error || 'Suppression de l’annonce impossible.');
}

export async function bootstrapAdminDatabase(user: User): Promise<DatabaseBootstrapResult> {
  const headers = await getAuthHeaders(user);
  return postJson<DatabaseBootstrapResult>('/api/admin/system/bootstrap-db', headers, {});
}

export function isSyntheticEmailAddress(email: string | null | undefined): boolean {
  if (!email) return false;
  return /^(id-\d+|rf-[a-z0-9]{6})@id\.rondedesfruits\.app$/i.test(email.trim());
}

export async function changeOwnPassword(
  user: User,
  currentPassword: string,
  newPassword: string
): Promise<void> {
  if (!user.email) {
    throw new Error('Aucun identifiant email associé à ce compte.');
  }
  if (!currentPassword) {
    throw new Error('Saisissez votre mot de passe actuel.');
  }
  if (newPassword.length < 8) {
    throw new Error('Le nouveau mot de passe doit contenir au moins 8 caractères.');
  }
  if (currentPassword === newPassword) {
    throw new Error('Choisissez un mot de passe différent de l’ancien.');
  }
  try {
    const credential = EmailAuthProvider.credential(user.email, currentPassword);
    await reauthenticateWithCredential(user, credential);
    await updatePassword(user, newPassword);
  } catch (err) {
    const code = err && typeof err === 'object' ? String((err as { code?: unknown }).code || '') : '';
    if (code === 'auth/wrong-password' || code === 'auth/invalid-credential') {
      throw new Error('Mot de passe actuel incorrect.');
    }
    if (code === 'auth/weak-password') {
      throw new Error('Mot de passe trop faible. Utilisez au moins 8 caractères avec chiffres et symboles.');
    }
    if (code === 'auth/too-many-requests') {
      throw new Error('Trop de tentatives. Patientez quelques minutes avant de réessayer.');
    }
    if (code === 'auth/requires-recent-login') {
      throw new Error('Veuillez vous reconnecter puis réessayer.');
    }
    throw new Error('Modification du mot de passe impossible pour le moment.');
  }

  // Acknowledge change in Firestore metadata + audit log (never sends password!)
  try {
    const headers = await getAuthHeaders(user);
    await postJson('/api/auth/password-changed-ack', headers, {});
  } catch {
    // Non-blocking: Firebase Auth password is already updated
  }
}

export async function sendForgotPasswordEmail(email: string): Promise<void> {
  const clean = email.trim().toLowerCase();
  if (!clean || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean) || isSyntheticEmailAddress(clean)) {
    throw new Error('Veuillez saisir une adresse email réelle valide.');
  }
  try {
    await sendPasswordResetEmail(auth, clean);
  } catch (err) {
    const code = err && typeof err === 'object' ? String((err as { code?: unknown }).code || '') : '';
    if (code === 'auth/too-many-requests') {
      throw new Error('Trop de demandes. Patientez quelques minutes avant de réessayer.');
    }
    if (code === 'auth/invalid-email') {
      throw new Error('Adresse email invalide.');
    }
    // Anti-enumeration: treat user-not-found silently as success
    if (code === 'auth/user-not-found') {
      return;
    }
    throw new Error('Envoi de l’email de réinitialisation impossible pour le moment.');
  }
}

export async function requestIdPasswordReset(
  playerIdInput: string,
  contact?: string
): Promise<{ ok: boolean; message: string }> {
  const normalized = normalizePlayerIdInput(playerIdInput);
  if (!normalized || (!/^\d+$/.test(normalized) && !/^RF-[A-Z0-9]{6}$/.test(normalized))) {
    throw new Error('Identifiant joueur invalide (ex. 1, 2, 3…).');
  }
  return postJson<{ ok: boolean; message: string }>(
    '/api/auth/request-id-reset',
    { 'Content-Type': 'application/json' },
    {
      playerId: normalized,
      contact: (contact || '').trim().slice(0, 120),
    }
  );
}

export async function saveOwnRecoveryEmail(user: User, recoveryEmail: string): Promise<string> {
  const headers = await getAuthHeaders(user);
  const data = await postJson<{ ok: boolean; recoveryEmail: string }>(
    '/api/auth/recovery-email',
    headers,
    { recoveryEmail: recoveryEmail.trim().toLowerCase() }
  );
  return data.recoveryEmail;
}

export async function adminResetUserPassword(
  user: User,
  targetUid: string,
  mode: 'email' | 'temp_password'
): Promise<{
  mode: 'email' | 'temp_password';
  message: string;
  sentTo?: string;
  tempPassword?: string;
  playerId?: string;
  email?: string;
}> {
  const headers = await getAuthHeaders(user);
  return postJson('/api/admin/users/reset-password', headers, { targetUid, mode });
}
