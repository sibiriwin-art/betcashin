import type { Timestamp } from 'firebase/firestore';

export type UserRole = 'player' | 'agent' | 'admin';

export interface UserProfile {
  uid: string;
  playerId?: string;
  email: string;
  displayName: string;
  phone: string;
  role: UserRole;
  country?: string;
  currency?: string;
  bonusChoice?: 'welcome' | 'deposit_boost' | 'none';
  promoCodeUsed?: string;
  acceptedTerms?: boolean;
  recoveryEmail?: string;
  mustChangePassword?: boolean;
  passwordResetRequested?: boolean;
  lastPasswordChangeAt?: Timestamp | string | null;
  lastAdminPasswordResetAt?: Timestamp | string | null;
  passwordResetRequestedAt?: Timestamp | string | null;
  balanceXof: number;
  affiliateBalanceXof: number;
  agentFloatXof: number;
  agentCommissionRate: number;
  agentCommissionBalanceXof: number;
  referralCode: string;
  referredByUid: string;
  referredByCode: string;
  firstDepositRewarded: boolean;
  totalDepositedXof: number;
  totalWithdrawnXof: number;
  totalWageredXof: number;
  totalWonXof: number;
  totalReferrals: number;
  totalAffiliateEarnedXof: number;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface AgentListing {
  agentUid: string;
  displayName: string;
  zone: string;
  networks: string;
  commissionPercent: number;
  active: boolean;
  updatedAt: Timestamp;
}

export type TransactionType =
  | 'deposit_saspay'
  | 'withdraw_saspay'
  | 'deposit_agent'
  | 'withdraw_agent'
  | 'affiliate_bonus'
  | 'affiliate_commission'
  | 'affiliate_transfer'
  | 'welcome_bonus'
  | 'agent_commission'
  | 'agent_float_topup';

export type TransactionStatus =
  | 'pending'
  | 'awaiting_otp'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface WalletTransaction {
  txId: string;
  userId: string;
  userLabel: string;
  type: TransactionType;
  amountXof: number;
  feeXof: number;
  currency: 'XOF';
  status: TransactionStatus;
  provider: 'saspay' | 'agent' | 'system';
  network: string;
  country: string;
  phone: string;
  agentUid: string;
  otpCode: string;
  providerRef: string;
  requiresAdminApproval?: boolean;
  note: string;
  sandbox: boolean;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface ReferralRecord {
  referralId: string;
  referrerUid: string;
  referredUid: string;
  referredLabel: string;
  codeUsed: string;
  qualified: boolean;
  firstDepositXof: number;
  bonusPaidXof: number;
  commissionEarnedXof: number;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface PlatformLimits {
  minDepositXof: number;
  maxDepositXof: number;
  dailyDepositLimitXof: number;
  minWithdrawXof: number;
  maxWithdrawXof: number;
  dailyWithdrawLimitXof: number;
  manualApprovalThresholdXof: number;
  minBetXof: number;
  maxBetXof: number;
}

export interface PlatformSettings extends PlatformLimits {
  realMoneyEnabled: boolean;
  agentCommissionPercent: number;
  referralSponsorBonusXof: number;
  referralFriendBonusXof: number;
  referralDepositCommissionPercent: number;
  updatedAt?: string | null;
  updatedBy?: string | null;
}

export interface PublicAffiliateRules {
  referrerBonusXof: number;
  refereeBonusXof: number;
  depositCommissionPercent: number;
  minQualifyDepositXof: number;
  minTransferXof: number;
}

export interface SasPayStatusInfo {
  configured: boolean;
  webhookConfigured: boolean;
  mode: string;
  currency: string;
  provider: string;
  realMoneyEnabled?: boolean;
  limits?: PlatformLimits;
  affiliate?: PublicAffiliateRules;
}

export interface SasPayDiagnostics {
  configured: boolean;
  keyFormat?: 'missing' | 'placeholder' | 'sk_test' | 'sk_live' | 'invalid_format';
  keyLength?: number;
  webhookConfigured: boolean;
  baseUrl: string;
  baseUrlAutoCorrected?: boolean;
  outboundIp?: string | null;
  mode: string;
  countriesOk: boolean;
  ratesOk: boolean;
  ratesError: string | null;
}

export interface AdminStats {
  totalUsers: number;
  totalPlayers: number;
  totalAgents: number;
  activeAgents: number;
  totalPlayerBalancesXof: number;
  totalAgentFloatXof: number;
  totalDepositedXof: number;
  totalWithdrawnXof: number;
  totalAffiliateBalanceXof: number;
  totalAgentCommissionsXof: number;
  pendingTransactions: number;
  completedVolumeXof: number;
}

export interface SerializedUserProfile extends Omit<UserProfile, 'createdAt' | 'updatedAt'> {
  createdAt: string | null;
  updatedAt: string | null;
}

export interface SerializedAgentListing extends Omit<AgentListing, 'updatedAt'> {
  updatedAt: string | null;
}

export interface SerializedTransaction extends Omit<WalletTransaction, 'createdAt' | 'updatedAt'> {
  createdAt: string | null;
  updatedAt: string | null;
}

export interface AdminOverviewResponse {
  realMoneyEnabled: boolean;
  approvalConfigured?: boolean;
  settings?: PlatformSettings;
  stats: AdminStats;
  users: SerializedUserProfile[];
  agents: SerializedAgentListing[];
  transactions: SerializedTransaction[];
}

export interface WebhookLogItem {
  id: string;
  event: string;
  reference: string;
  status: string;
  receivedAt: string;
}

export interface AuditLogItem {
  logId: string;
  actorUid: string;
  actorEmail?: string;
  actorRole: 'admin' | 'agent' | 'system';
  action: string;
  targetId?: string;
  details: string;
  createdAt: string | null;
}

export interface GameRoundRecord {
  roundId: string;
  userId: string;
  mode: string;
  bets: number[];
  totalBetXof: number;
  targetSlot: number;
  symbolId: number;
  multiplier: number;
  gainXof: number;
  netXof: number;
  balanceAfterXof: number;
  createdAt: string | null;
}

export interface SystemHealthResponse {
  checkedAt: string;
  runtime: {
    nodeEnv: 'production' | 'development';
    uptimeSeconds: number;
    memoryRssMb: number;
  };
  releaseGate: {
    realMoneyEnvMode: 'enabled' | 'disabled' | 'default_disabled';
    viteRealMoneyEnvMode: 'enabled' | 'disabled' | 'default_disabled';
    approvalConfigured: boolean;
    approvalLength: number;
    serverFlagEnabled: boolean;
    adminToggleEnabled: boolean;
    effectiveRealMoneyEnabled: boolean;
  };
  firebase: {
    projectId: string;
    serviceAccountProjectId?: string | null;
    envProjectIdMismatch?: boolean;
    databaseId: string;
    credentialsConfigured: boolean;
    credentialsSource: 'service_account_json' | 'service_account_file' | 'application_default';
    credentialsParseStatus?: 'valid_json' | 'valid_file' | 'invalid_json' | 'wrong_project' | 'missing_file' | 'none';
    firestoreOk: boolean;
    firestoreLatencyMs: number;
    firestoreError: string | null;
    lastWriteTestAt: string | null;
    authOk: boolean;
    authLatencyMs: number;
    authError: string | null;
    counts: {
      admins?: number;
      users: number;
      playerIds?: number;
      agents: number;
      transactions: number;
      transactionSecrets?: number;
      referrals?: number;
      referralCodes?: number;
      gameRounds: number;
      auditLogs: number;
      webhookEvents: number;
      platformSettings?: number;
      announcements?: number;
    };
  };
  saspay: {
    configured: boolean;
    webhookConfigured: boolean;
    mode: string;
    baseUrl: string;
  };
  settings: PlatformSettings;
}

export interface AgentPlayerLookupResult {
  realMoneyEnabled: boolean;
  player: {
    uid: string;
    playerId: string;
    displayName: string;
    emailMasked: string;
    phoneMasked: string;
    role: UserRole;
    balanceXof: number;
    dailyDepositedXof: number;
    dailyDepositLimitXof: number;
    dailyDepositRemainingXof: number;
    minDepositXof: number;
    maxDepositXof: number;
    isDepositEligible: boolean;
    eligibilityReason: string | null;
  };
}

export interface AgentDirectCashInResult {
  duplicate: boolean;
  txId: string;
  amountXof: number;
  commissionXof: number;
  bonusAwarded: number;
  network: string;
  note: string;
  createdAt: string;
  player: {
    uid: string;
    playerId: string;
    displayName: string;
    emailMasked: string;
    phoneMasked: string;
    newBalanceXof: number;
  };
  agent: {
    displayName: string;
    floatAfterXof: number;
    commissionBalanceAfterXof: number;
    commissionRatePercent: number;
  };
}

export interface AnnouncementItem {
  announcementId: string;
  title: string;
  message: string;
  level: 'info' | 'promo' | 'warning';
  audience: 'all' | 'players' | 'agents';
  active: boolean;
  createdBy?: string;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface DatabaseBootstrapResult {
  ok: boolean;
  schemaVersion: string;
  initializedAt: string;
  createdDocs: string[];
  existingDocs: string[];
  counts: Record<string, number>;
  collections: {
    name: string;
    label: string;
    access: string;
    count: number;
  }[];
}



