import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import { collection, limit, onSnapshot, query, where } from 'firebase/firestore';
import {
  AlertTriangle,
  ArrowRightLeft,
  Check,
  CheckCircle2,
  Copy,
  Download,
  History,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  Printer,
  Receipt,
  RefreshCw,
  Search,
  Share2,
  ShieldCheck,
  Store,
  UserCheck,
  Volume2,
  VolumeX,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import { AccountSecurityModal } from './AccountSecurityModal';
import { playTone } from '../game/audio';
import { db } from '../lib/firebase';
import {
  agentApproveCashIn,
  agentApproveCashOutWithOtp,
  agentConvertCommission,
  agentDirectCashIn,
  agentLookupPlayer,
  agentRejectCashIn,
  agentUpdateProfile,
  fetchActiveAnnouncements,
  getAgentSelfListing,
  listAgentTransactions,
} from '../services/walletService';
import type {
  AgentDirectCashInResult,
  AgentPlayerLookupResult,
  AnnouncementItem,
  TransactionStatus,
  UserProfile,
  WalletTransaction,
} from '../types/wallet';

interface AgentPortalProps {
  user: User;
  profile: UserProfile;
  onRefreshProfile: () => Promise<UserProfile | null>;
  onSignOut: () => Promise<void>;
}

type AgentSection = 'overview' | 'direct' | 'desk' | 'history' | 'store';
type DeskFilter = 'pending' | 'deposits' | 'withdrawals' | 'all';

const SECTION_LABELS: Record<AgentSection, string> = {
  overview: 'Vue d’ensemble',
  direct: 'Dépôt direct',
  desk: 'Guichet & OTP',
  history: 'Historique',
  store: 'Point de vente',
};

const DIRECT_NETWORKS = [
  'Espèces',
  'Orange Money',
  'Moov Money',
  'Wave',
  'MTN MoMo',
  'Autre',
] as const;

const QUICK_AMOUNTS = [500, 1000, 2000, 5000, 10000, 25000, 50000] as const;
const LOW_FLOAT_THRESHOLD_XOF = 25000;

const TX_TYPE_LABEL: Record<string, string> = {
  deposit_agent: 'Dépôt joueur',
  withdraw_agent: 'Retrait cash',
  agent_commission: 'Commission',
  agent_float_topup: 'Recharge float',
};

const STATUS_META: Record<TransactionStatus, { label: string; colorClass: string }> = {
  pending: { label: 'En attente', colorClass: 'text-amber-400' },
  awaiting_otp: { label: 'OTP requis', colorClass: 'text-amber-400' },
  completed: { label: 'Validée', colorClass: 'text-emerald-400' },
  failed: { label: 'Échouée', colorClass: 'text-rose-400' },
  cancelled: { label: 'Annulée', colorClass: 'text-[#F4F1EA]/50' },
};

function formatDate(ts: WalletTransaction['createdAt']): string {
  try {
    const d = ts?.toDate ? ts.toDate() : null;
    if (!d) return '—';
    return d.toLocaleString('fr-FR', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '—';
  }
}

function formatIsoDate(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleString('fr-FR', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '—';
  }
}

function isSameLocalDay(d: Date, ref: Date): boolean {
  return (
    d.getFullYear() === ref.getFullYear() &&
    d.getMonth() === ref.getMonth() &&
    d.getDate() === ref.getDate()
  );
}

function csvSafeCell(value: unknown): string {
  const raw = String(value ?? '');
  const neutralized = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

function exportAgentCsv(filename: string, headers: string[], rows: unknown[][]): void {
  const lines = [
    headers.map(csvSafeCell).join(';'),
    ...rows.map((r) => r.map(csvSafeCell).join(';')),
  ];
  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function makeClientIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `agt-${crypto.randomUUID()}`;
  }
  return `agt-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

interface ReceiptViewData {
  txId: string;
  operationLabel: string;
  statusLabel: string;
  userLabel: string;
  playerId?: string;
  phone?: string;
  network?: string;
  amountXof: number;
  commissionXof?: number;
  bonusAwarded?: number;
  newBalanceXof?: number;
  dateText: string;
  note?: string;
}

export const AgentPortal: React.FC<AgentPortalProps> = ({
  user,
  profile,
  onRefreshProfile,
  onSignOut,
}) => {
  const [section, setSection] = useState<AgentSection>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [txs, setTxs] = useState<WalletTransaction[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [otpMap, setOtpMap] = useState<Record<string, string>>({});
  const [deskFilter, setDeskFilter] = useState<DeskFilter>('pending');
  const [search, setSearch] = useState('');
  const [copiedUid, setCopiedUid] = useState(false);
  const [securityOpen, setSecurityOpen] = useState(false);

  const [zone, setZone] = useState('Ouagadougou Centre');
  const [networks, setNetworks] = useState('Orange Money, Moov, Wave');
  const [isAvailable, setIsAvailable] = useState(true);
  const [savingStore, setSavingStore] = useState(false);

  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [receiptData, setReceiptData] = useState<ReceiptViewData | null>(null);
  const [copiedReceipt, setCopiedReceipt] = useState(false);
  const [convertAmount, setConvertAmount] = useState('');
  const [converting, setConverting] = useState(false);
  const [soundMuted, setSoundMuted] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('rf_agent_sound_muted') === '1';
    } catch {
      return false;
    }
  });
  const soundMutedRef = useRef(soundMuted);
  useEffect(() => {
    soundMutedRef.current = soundMuted;
    try {
      window.localStorage.setItem('rf_agent_sound_muted', soundMuted ? '1' : '0');
    } catch {
      // Optional storage
    }
  }, [soundMuted]);

  // Direct deposit by Player ID or Email state
  const [lookupInput, setLookupInput] = useState('');
  const [lookingUp, setLookingUp] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [lookupResult, setLookupResult] = useState<AgentPlayerLookupResult | null>(null);
  const [directAmount, setDirectAmount] = useState('');
  const [directNetwork, setDirectNetwork] = useState<string>('Espèces');
  const [directNote, setDirectNote] = useState('');
  const [directConfirmOpen, setDirectConfirmOpen] = useState(false);
  const [directSubmitting, setDirectSubmitting] = useState(false);
  const [directIdempotencyKey, setDirectIdempotencyKey] = useState<string>('');
  const [activeAnnouncement, setActiveAnnouncement] = useState<AnnouncementItem | null>(null);
  const [dismissedAnnId, setDismissedAnnId] = useState<string | null>(null);

  const knownPendingIdsRef = useRef<Set<string> | null>(null);

  const onRefreshProfileRef = useRef(onRefreshProfile);
  useEffect(() => {
    onRefreshProfileRef.current = onRefreshProfile;
  }, [onRefreshProfile]);

  const loadAgentData = useCallback(async (refreshOwnProfile = true) => {
    setLoading(true);
    try {
      const tasks: Promise<unknown>[] = [
        listAgentTransactions(profile.uid),
        getAgentSelfListing(profile.uid),
      ];
      if (refreshOwnProfile) {
        tasks.push(onRefreshProfileRef.current());
      }
      const [list, mine] = (await Promise.all(tasks)) as [
        WalletTransaction[],
        Awaited<ReturnType<typeof getAgentSelfListing>>,
      ];
      setTxs(list);
      if (mine) {
        setZone(mine.zone || 'Ouagadougou Centre');
        setNetworks(mine.networks || 'Orange Money, Moov, Wave');
        setIsAvailable(mine.active);
      }
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Chargement des opérations impossible.',
      });
    } finally {
      setLoading(false);
    }
  }, [profile.uid]);

  useEffect(() => {
    void loadAgentData(false);
  }, [loadAgentData]);

  useEffect(() => {
    let active = true;
    fetchActiveAnnouncements('agents')
      .then((list) => {
        if (!active) return;
        setActiveAnnouncement(list[0] || null);
      })
      .catch(() => {
        // Non-blocking banner
      });
    return () => {
      active = false;
    };
  }, []);

  // Real-time queue listener with subtle alert chime on new pending requests
  useEffect(() => {
    const q = query(
      collection(db, 'transactions'),
      where('agentUid', '==', profile.uid),
      limit(100)
    );
    const unsubscribe = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as WalletTransaction)
          .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
        setTxs(list);
        setLoading(false);

        const currentPending = new Set(
          list
            .filter((t) => t.status === 'pending' || t.status === 'awaiting_otp')
            .map((t) => t.txId)
        );
        if (knownPendingIdsRef.current !== null) {
          let hasNew = false;
          for (const id of currentPending) {
            if (!knownPendingIdsRef.current.has(id)) {
              hasNew = true;
              break;
            }
          }
          if (hasNew && !soundMutedRef.current) {
            playTone(784, 1, 0.14);
          }
        }
        knownPendingIdsRef.current = currentPending;
      },
      () => {
        // Fallback already handled by loadAgentData
      }
    );
    return () => unsubscribe();
  }, [profile.uid]);

  const pendingTxs = useMemo(
    () => txs.filter((t) => t.status === 'pending' || t.status === 'awaiting_otp'),
    [txs]
  );

  const processedVolume = useMemo(
    () =>
      txs
        .filter(
          (t) =>
            t.status === 'completed' &&
            (t.type === 'deposit_agent' || t.type === 'withdraw_agent')
        )
        .reduce((sum, t) => sum + Number(t.amountXof || 0), 0),
    [txs]
  );

  const dailyShift = useMemo(() => {
    const today = new Date();
    let depositsCount = 0;
    let depositsVolume = 0;
    let withdrawalsCount = 0;
    let withdrawalsVolume = 0;
    let commissionsVolume = 0;
    for (const t of txs) {
      if (t.status !== 'completed') continue;
      const d = t.createdAt?.toDate ? t.createdAt.toDate() : null;
      if (!d || !isSameLocalDay(d, today)) continue;
      const amt = Number(t.amountXof || 0);
      if (t.type === 'deposit_agent') {
        depositsCount += 1;
        depositsVolume += amt;
      } else if (t.type === 'withdraw_agent') {
        withdrawalsCount += 1;
        withdrawalsVolume += amt;
      } else if (t.type === 'agent_commission') {
        commissionsVolume += amt;
      }
    }
    return {
      depositsCount,
      depositsVolume,
      withdrawalsCount,
      withdrawalsVolume,
      commissionsVolume,
    };
  }, [txs]);

  const recentClients = useMemo(() => {
    const seen = new Set<string>();
    const out: { identifier: string; label: string; sub: string }[] = [];
    for (const t of txs) {
      if (t.type !== 'deposit_agent' && t.type !== 'withdraw_agent') continue;
      if (!t.userId || seen.has(t.userId)) continue;
      seen.add(t.userId);
      const pidMatch = /\((\d+|RF-[A-Z0-9]{6})\)/i.exec(t.userLabel || '');
      const cleanName = (t.userLabel || 'Joueur').replace(/\s*\((?:\d+|RF-[A-Z0-9]{6})\)\s*/i, '').trim();
      out.push({
        identifier: pidMatch ? pidMatch[1].toUpperCase() : t.userId,
        label: cleanName || 'Joueur',
        sub: pidMatch ? `ID ${pidMatch[1].toUpperCase()}` : t.phone || 'Client récent',
      });
      if (out.length >= 6) break;
    }
    return out;
  }, [txs]);

  const filteredDeskTxs = useMemo(() => {
    return txs.filter((t) => {
      if (deskFilter === 'pending') return t.status === 'pending' || t.status === 'awaiting_otp';
      if (deskFilter === 'deposits') return t.type === 'deposit_agent';
      if (deskFilter === 'withdrawals') return t.type === 'withdraw_agent';
      return true;
    });
  }, [txs, deskFilter]);

  const filteredHistoryTxs = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return txs;
    return txs.filter(
      (t) =>
        t.txId.toLowerCase().includes(q) ||
        t.userLabel.toLowerCase().includes(q) ||
        (t.network || '').toLowerCase().includes(q) ||
        (t.phone || '').toLowerCase().includes(q) ||
        (TX_TYPE_LABEL[t.type] || t.type).toLowerCase().includes(q)
    );
  }, [txs, search]);

  const commissionRate = Number(profile.agentCommissionRate ?? 0.02);
  const commissionRatePercent = Math.round(commissionRate * 1000) / 10;
  const floatAvail = Math.floor(Number(profile.agentFloatXof || 0));
  const isLowFloat = floatAvail < LOW_FLOAT_THRESHOLD_XOF;

  const parsedDirectAmount = useMemo(() => {
    const n = Number(directAmount.replace(/\s/g, ''));
    if (!Number.isFinite(n) || !Number.isInteger(n) || n <= 0) return 0;
    return n;
  }, [directAmount]);

  const estimatedDirectCommission = Math.floor(parsedDirectAmount * commissionRate);
  const floatAfterDirect = floatAvail - parsedDirectAmount;
  const minDirectDeposit = lookupResult?.player.minDepositXof ?? 100;
  const maxDirectDeposit = lookupResult?.player.maxDepositXof ?? 1000000;
  const hasDailyDirectCap = (lookupResult?.player.dailyDepositLimitXof ?? 0) > 0;
  const remainingDirectDeposit = lookupResult?.player.dailyDepositRemainingXof ?? 0;

  const directAmountError = useMemo(() => {
    if (!lookupResult || !directAmount.trim()) return null;
    if (parsedDirectAmount <= 0) return 'Entrez un montant entier positif en XOF.';
    if (parsedDirectAmount < minDirectDeposit) {
      return `Minimum : ${minDirectDeposit.toLocaleString('fr-FR')} XOF.`;
    }
    if (parsedDirectAmount > maxDirectDeposit) {
      return `Maximum par opération : ${maxDirectDeposit.toLocaleString('fr-FR')} XOF.`;
    }
    if (hasDailyDirectCap && parsedDirectAmount > remainingDirectDeposit) {
      return `Dépasse le plafond restant du joueur (${remainingDirectDeposit.toLocaleString('fr-FR')} XOF).`;
    }
    if (parsedDirectAmount > floatAvail) {
      return `Float insuffisant (${floatAvail.toLocaleString('fr-FR')} XOF disponible).`;
    }
    return null;
  }, [lookupResult, directAmount, parsedDirectAmount, minDirectDeposit, maxDirectDeposit, hasDailyDirectCap, remainingDirectDeposit, floatAvail]);

  const canOpenDirectConfirm =
    Boolean(lookupResult?.player.isDepositEligible) &&
    parsedDirectAmount > 0 &&
    !directAmountError &&
    !directSubmitting;

  const handleApproveCashIn = async (tx: WalletTransaction) => {
    setFeedback(null);
    setBusyId(tx.txId);
    try {
      await agentApproveCashIn(user, tx);
      setFeedback({
        kind: 'success',
        text: `Dépôt validé : ${tx.amountXof.toLocaleString('fr-FR')} XOF pour ${tx.userLabel}.`,
      });
      await loadAgentData();
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Validation impossible.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleRejectCashIn = async (tx: WalletTransaction) => {
    setFeedback(null);
    setBusyId(tx.txId);
    try {
      await agentRejectCashIn(user, tx.txId, 'Refusé depuis l’espace agent');
      setFeedback({
        kind: 'success',
        text: `Demande ${tx.txId} annulée.`,
      });
      await loadAgentData();
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Annulation impossible.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleApproveCashOut = async (tx: WalletTransaction) => {
    const code = (otpMap[tx.txId] || '').trim();
    if (!/^[0-9]{6}$/.test(code)) {
      setFeedback({ kind: 'error', text: 'Saisissez un code OTP valide à 6 chiffres.' });
      return;
    }
    setFeedback(null);
    setBusyId(tx.txId);
    try {
      await agentApproveCashOutWithOtp(user, tx, code);
      setOtpMap((prev) => ({ ...prev, [tx.txId]: '' }));
      setFeedback({
        kind: 'success',
        text: `Retrait payé : ${tx.amountXof.toLocaleString('fr-FR')} XOF confirmé par OTP.`,
      });
      await loadAgentData();
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Code OTP refusé.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveStore = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setSavingStore(true);
    try {
      await agentUpdateProfile(user, { zone: zone.trim(), networks: networks.trim(), active: isAvailable });
      setFeedback({ kind: 'success', text: 'Paramètres du point de vente enregistrés.' });
      await loadAgentData();
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Enregistrement impossible.',
      });
    } finally {
      setSavingStore(false);
    }
  };

  const handleCopyUid = async () => {
    try {
      await navigator.clipboard.writeText(profile.uid);
      setCopiedUid(true);
      window.setTimeout(() => setCopiedUid(false), 1800);
    } catch {
      // Clipboard optional
    }
  };

  const handleConvertCommission = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const trimmed = convertAmount.trim();
    const parsed = trimmed ? Math.floor(Number(trimmed)) : undefined;
    if (trimmed && (!parsed || parsed < 500)) {
      setFeedback({ kind: 'error', text: 'Montant minimum de conversion : 500 XOF.' });
      return;
    }
    setConverting(true);
    try {
      const res = await agentConvertCommission(user, parsed);
      setConvertAmount('');
      setFeedback({
        kind: 'success',
        text: `${res.convertedXof.toLocaleString('fr-FR')} XOF transférés vers votre float disponible.`,
      });
      await loadAgentData();
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Conversion des commissions impossible.',
      });
    } finally {
      setConverting(false);
    }
  };

  const openReceiptFromTx = (tx: WalletTransaction) => {
    setReceiptData({
      txId: tx.txId,
      operationLabel: TX_TYPE_LABEL[tx.type] || tx.type,
      statusLabel: STATUS_META[tx.status]?.label || tx.status,
      userLabel: tx.userLabel || '—',
      phone: tx.phone || undefined,
      network: tx.network || undefined,
      amountXof: tx.amountXof,
      dateText: formatDate(tx.createdAt),
      note: tx.note || undefined,
    });
  };

  const openReceiptFromDirect = (res: AgentDirectCashInResult) => {
    setReceiptData({
      txId: res.txId,
      operationLabel: 'Dépôt direct joueur',
      statusLabel: 'Validée',
      userLabel: res.player.displayName,
      playerId: res.player.playerId || undefined,
      phone: res.player.phoneMasked || undefined,
      network: res.network,
      amountXof: res.amountXof,
      commissionXof: res.commissionXof,
      bonusAwarded: res.bonusAwarded > 0 ? res.bonusAwarded : undefined,
      newBalanceXof: res.player.newBalanceXof,
      dateText: formatIsoDate(res.createdAt),
      note: res.note || undefined,
    });
  };

  const runPlayerLookup = async (rawIdentifier?: string) => {
    const value = (rawIdentifier ?? lookupInput).trim();
    if (value.length < 1) {
      setLookupError('Saisissez un ID joueur (ex. 1, 2), un e-mail ou un téléphone.');
      return;
    }
    setLookupInput(value);
    setLookupError(null);
    setLookupResult(null);
    setLookingUp(true);
    try {
      const res = await agentLookupPlayer(user, value);
      setLookupResult(res);
    } catch (err) {
      setLookupError(err instanceof Error ? err.message : 'Recherche joueur impossible.');
    } finally {
      setLookingUp(false);
    }
  };

  const handleDirectLookupSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void runPlayerLookup();
  };

  const handleOpenDirectConfirm = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canOpenDirectConfirm) return;
    setDirectIdempotencyKey(makeClientIdempotencyKey());
    setDirectConfirmOpen(true);
  };

  const handleExecuteDirectDeposit = async () => {
    if (!lookupResult || !canOpenDirectConfirm) return;
    setDirectSubmitting(true);
    setFeedback(null);
    try {
      const targetIdentifier = lookupResult.player.playerId || lookupResult.player.uid;
      const res = await agentDirectCashIn(user, {
        identifier: targetIdentifier,
        amountXof: parsedDirectAmount,
        network: directNetwork,
        note: directNote.trim(),
        idempotencyKey: directIdempotencyKey || makeClientIdempotencyKey(),
      });
      setDirectConfirmOpen(false);
      setDirectAmount('');
      setDirectNote('');
      setLookupResult((prev) =>
        prev && prev.player.uid === res.player.uid
          ? {
              ...prev,
              player: {
                ...prev.player,
                balanceXof: res.player.newBalanceXof,
                dailyDepositedXof: prev.player.dailyDepositedXof + (res.duplicate ? 0 : res.amountXof),
                dailyDepositRemainingXof: Math.max(
                  0,
                  prev.player.dailyDepositRemainingXof - (res.duplicate ? 0 : res.amountXof)
                ),
              },
            }
          : prev
      );
      setFeedback({
        kind: 'success',
        text: res.duplicate
          ? `Opération ${res.txId} déjà enregistrée (aucun double débit).`
          : `Dépôt direct de ${res.amountXof.toLocaleString('fr-FR')} XOF crédité à ${res.player.displayName}${res.commissionXof > 0 ? ` (+${res.commissionXof.toLocaleString('fr-FR')} XOF commission)` : ''}.`,
      });
      openReceiptFromDirect(res);
      if (!soundMutedRef.current) {
        playTone(880, 1, 0.12);
      }
      await loadAgentData(true);
    } catch (err) {
      setDirectConfirmOpen(false);
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Exécution du dépôt direct impossible.',
      });
    } finally {
      setDirectSubmitting(false);
    }
  };

  const handleExportHistoryCsv = () => {
    const stamp = new Date().toISOString().slice(0, 10);
    exportAgentCsv(
      `ronde-des-fruits-agent-${stamp}.csv`,
      ['Référence', 'Opération', 'Joueur', 'Réseau', 'Téléphone', 'Statut', 'Date', 'Montant XOF', 'Note'],
      filteredHistoryTxs.map((t) => [
        t.txId,
        TX_TYPE_LABEL[t.type] || t.type,
        t.userLabel || '',
        t.network || '',
        t.phone || '',
        STATUS_META[t.status]?.label || t.status,
        formatDate(t.createdAt),
        t.amountXof,
        t.note || '',
      ])
    );
  };

  const formatReceiptText = (data: ReceiptViewData) => {
    return [
      'BETCASHIN — REÇU AGENT',
      '-----------------------------',
      `Référence : ${data.txId}`,
      `Opération : ${data.operationLabel}`,
      `Statut    : ${data.statusLabel}`,
      `Montant   : ${data.amountXof.toLocaleString('fr-FR')} XOF`,
      data.network ? `Canal     : ${data.network}` : null,
      `Joueur    : ${data.userLabel}${data.playerId ? ` (${data.playerId})` : ''}`,
      data.phone ? `Téléphone : ${data.phone}` : null,
      data.bonusAwarded ? `Bonus     : +${data.bonusAwarded.toLocaleString('fr-FR')} XOF` : null,
      `Agent     : ${profile.displayName || 'Agent'} (${zone})`,
      `Date      : ${data.dateText}`,
    ]
      .filter(Boolean)
      .join('\n');
  };

  const handleCopyReceipt = async (data: ReceiptViewData) => {
    try {
      await navigator.clipboard.writeText(formatReceiptText(data));
      setCopiedReceipt(true);
      window.setTimeout(() => setCopiedReceipt(false), 1800);
    } catch {
      // Clipboard optional
    }
  };

  const navItems: { id: AgentSection; label: string; icon: React.ComponentType<{ className?: string }>; count?: number }[] = [
    { id: 'overview', label: 'Vue d’ensemble', icon: LayoutDashboard },
    { id: 'direct', label: 'Dépôt direct', icon: Wallet },
    { id: 'desk', label: 'Guichet & OTP', icon: KeyRound, count: pendingTxs.length },
    { id: 'history', label: 'Historique', icon: History },
    { id: 'store', label: 'Point de vente', icon: Store },
  ];

  const renderOperationCard = (tx: WalletTransaction) => {
    const isDepositPending = tx.type === 'deposit_agent' && tx.status === 'pending';
    const isCashOutOtp = tx.type === 'withdraw_agent' && tx.status === 'awaiting_otp';
    const statusInfo = STATUS_META[tx.status] || { label: tx.status, colorClass: 'text-[#F4F1EA]/60' };
    const isBusy = busyId === tx.txId;

    return (
      <div
        key={tx.txId}
        className="flex flex-col gap-3 rounded-xl border border-white/[0.08] bg-[#0F1626] p-4 sm:flex-row sm:items-center sm:justify-between"
      >
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
            <strong className="font-semibold text-[#F4F1EA]">{tx.userLabel || 'Joueur'}</strong>
            <span className="text-[#F4F1EA]/30" aria-hidden="true">·</span>
            <span className="text-[#F4F1EA]/70">{TX_TYPE_LABEL[tx.type] || tx.type}</span>
            <span className="text-[#F4F1EA]/30" aria-hidden="true">·</span>
            <span className={`text-xs font-medium ${statusInfo.colorClass}`}>{statusInfo.label}</span>
          </div>
          <div className="flex flex-wrap items-center gap-x-2 text-xs text-[#F4F1EA]/50 font-mono tabular-nums">
            <span>{tx.txId}</span>
            {tx.phone && (
              <>
                <span aria-hidden="true">·</span>
                <span>{tx.phone}</span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span>{formatDate(tx.createdAt)}</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 sm:justify-end">
          <span className="font-mono text-base font-bold tabular-nums text-[#E2B857] mr-2">
            {tx.amountXof.toLocaleString('fr-FR')} XOF
          </span>

          {isDepositPending && (
            <>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void handleRejectCashIn(tx)}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#151F33] px-3 text-xs font-medium text-[#F4F1EA]/80 hover:border-rose-400/50 hover:text-rose-300 disabled:opacity-50 whitespace-nowrap cursor-pointer"
              >
                <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Refuser</span>
              </button>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void handleApproveCashIn(tx)}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[#E2B857] px-3.5 text-xs font-bold text-[#080C16] hover:bg-[#ECC86E] disabled:opacity-50 whitespace-nowrap cursor-pointer"
              >
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{isBusy ? 'Validation…' : 'Valider le dépôt'}</span>
              </button>
            </>
          )}

          {isCashOutOtp && (
            <div className="flex items-center gap-2">
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                placeholder="OTP 6 chiffres"
                value={otpMap[tx.txId] || ''}
                onChange={(e) =>
                  setOtpMap((prev) => ({
                    ...prev,
                    [tx.txId]: e.target.value.replace(/\D/g, '').slice(0, 6),
                  }))
                }
                aria-label={`Code OTP pour ${tx.txId}`}
                className="h-[38px] w-32 rounded-lg border border-white/[0.14] bg-[#080C16] px-2.5 text-center font-mono text-sm tracking-widest text-[#F4F1EA] placeholder:text-[#F4F1EA]/30 placeholder:tracking-normal"
              />
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void handleApproveCashOut(tx)}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[#E2B857] px-3.5 text-xs font-bold text-[#080C16] hover:bg-[#ECC86E] disabled:opacity-50 whitespace-nowrap cursor-pointer"
              >
                <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{isBusy ? 'Vérification…' : 'Payer cash'}</span>
              </button>
            </div>
          )}

          {tx.status === 'completed' && (tx.type === 'deposit_agent' || tx.type === 'withdraw_agent') && (
            <button
              type="button"
              onClick={() => openReceiptFromTx(tx)}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#151F33] px-3 text-xs font-medium text-[#F4F1EA]/85 hover:border-[#E2B857]/50 whitespace-nowrap cursor-pointer"
            >
              <Receipt className="h-3.5 w-3.5 text-[#E2B857]" aria-hidden="true" />
              <span>Reçu</span>
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="min-h-dvh w-full bg-[#080C16] text-[#F4F1EA] flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex w-64 shrink-0 flex-col border-r border-white/[0.08] bg-[#0B1120]">
        <div className="flex h-16 items-center px-6 border-b border-white/[0.08]">
          <span className="font-display text-lg font-bold tracking-tight text-[#E2B857] whitespace-nowrap">
            BETCASHIN
          </span>
        </div>

        <nav aria-label="Navigation agent" className="flex-1 p-4 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSection(item.id)}
                className={`flex w-full min-h-[42px] items-center justify-between rounded-lg px-3.5 text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-[#151F33] text-[#E2B857]'
                    : 'text-[#F4F1EA]/70 hover:bg-white/[0.04] hover:text-[#F4F1EA]'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{item.label}</span>
                </span>
                {typeof item.count === 'number' && item.count > 0 && (
                  <span className="font-mono text-xs tabular-nums text-amber-400">
                    {item.count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="border-t border-white/[0.08] p-4 space-y-3">
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-[#F4F1EA]">{profile.displayName || 'Agent'}</p>
            <p className="truncate text-xs text-[#F4F1EA]/50">
              Compte Agent · {isAvailable ? 'Actif' : 'En pause'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setSecurityOpen(true)}
            className="flex w-full min-h-[38px] items-center justify-center gap-2 rounded-lg border border-white/[0.1] bg-[#0F1626] text-xs font-medium text-[#E2B857] hover:border-[#E2B857]/50 cursor-pointer"
          >
            <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Sécurité & mot de passe</span>
          </button>
          <button
            type="button"
            onClick={() => void onSignOut()}
            className="flex w-full min-h-[38px] items-center justify-center gap-2 rounded-lg border border-white/[0.1] bg-[#0F1626] text-xs font-medium text-[#F4F1EA]/80 hover:border-[#E2B857]/50 cursor-pointer"
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Déconnexion</span>
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-black/70" onClick={() => setMobileMenuOpen(false)} />
          <div className="relative z-10 flex w-64 flex-col bg-[#0B1120] border-r border-white/[0.08]">
            <div className="flex h-14 items-center justify-between px-5 border-b border-white/[0.08]">
              <span className="font-display text-base font-bold text-[#E2B857]">BETCASHIN</span>
              <button
                type="button"
                aria-label="Fermer le menu"
                onClick={() => setMobileMenuOpen(false)}
                className="flex h-9 w-9 items-center justify-center rounded-lg text-[#F4F1EA]/70 hover:bg-white/[0.06] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <nav className="flex-1 p-3 space-y-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = section === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setSection(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`flex w-full min-h-[44px] items-center justify-between rounded-lg px-3.5 text-sm font-medium ${
                      active ? 'bg-[#151F33] text-[#E2B857]' : 'text-[#F4F1EA]/75'
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <Icon className="h-4 w-4" />
                      <span>{item.label}</span>
                    </span>
                    {typeof item.count === 'number' && item.count > 0 && (
                      <span className="font-mono text-xs text-amber-400">{item.count}</span>
                    )}
                  </button>
                );
              })}
            </nav>
            <div className="border-t border-white/[0.08] p-4 space-y-2">
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  setSecurityOpen(true);
                }}
                className="flex w-full min-h-[40px] items-center justify-center gap-2 rounded-lg border border-white/[0.1] bg-[#0F1626] text-xs font-medium text-[#E2B857]"
              >
                <KeyRound className="h-3.5 w-3.5" />
                <span>Sécurité & mot de passe</span>
              </button>
              <button
                type="button"
                onClick={() => void onSignOut()}
                className="flex w-full min-h-[40px] items-center justify-center gap-2 rounded-lg border border-white/[0.1] bg-[#0F1626] text-xs font-medium text-[#F4F1EA]/85"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span>Déconnexion</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 flex h-14 sm:h-16 items-center justify-between gap-4 border-b border-white/[0.08] bg-[#080C16]/95 px-4 sm:px-8 backdrop-blur-md pt-safe">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              aria-label="Ouvrir le menu"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-white/[0.1] bg-[#0F1626] text-[#F4F1EA]/85 cursor-pointer"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="flex items-center gap-2 text-sm truncate">
              <span className="text-[#F4F1EA]/50 hidden sm:inline">Espace Agent</span>
              <span className="text-[#F4F1EA]/25 hidden sm:inline">/</span>
              <span className="font-semibold text-[#F4F1EA] truncate">{SECTION_LABELS[section]}</span>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <span className={`hidden sm:inline font-mono text-xs font-semibold tabular-nums ${isLowFloat ? 'text-amber-400' : 'text-[#E2B857]'}`}>
              Float : {floatAvail.toLocaleString('fr-FR')} XOF
            </span>
            <button
              type="button"
              onClick={() => setSoundMuted((m) => !m)}
              title={soundMuted ? 'Activer les alertes sonores' : 'Couper les alertes sonores'}
              aria-label={soundMuted ? 'Activer les alertes sonores' : 'Couper les alertes sonores'}
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-white/[0.1] bg-[#0F1626] text-[#F4F1EA]/80 hover:border-[#E2B857]/50 cursor-pointer"
            >
              {soundMuted ? (
                <VolumeX className="h-4 w-4 text-[#F4F1EA]/45" aria-hidden="true" />
              ) : (
                <Volume2 className="h-4 w-4 text-[#E2B857]" aria-hidden="true" />
              )}
            </button>
            <button
              type="button"
              disabled={loading}
              onClick={() => void loadAgentData()}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#0F1626] px-3 text-xs font-medium text-[#F4F1EA]/85 hover:border-[#E2B857]/50 disabled:opacity-50 whitespace-nowrap cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span className="hidden sm:inline">Actualiser</span>
            </button>
          </div>
        </header>

        {activeAnnouncement && dismissedAnnId !== activeAnnouncement.announcementId && (
          <div
            role="status"
            className={`flex items-center justify-between gap-3 border-b px-4 sm:px-8 py-2 text-xs ${
              activeAnnouncement.level === 'warning'
                ? 'border-amber-400/20 bg-amber-500/10 text-amber-200'
                : activeAnnouncement.level === 'promo'
                ? 'border-[#E2B857]/25 bg-[#E2B857]/10 text-[#F4F1EA]'
                : 'border-white/[0.08] bg-[#0B1120] text-[#F4F1EA]/80'
            }`}
          >
            <p className="truncate">
              <strong className="font-semibold text-[#E2B857] mr-1.5">{activeAnnouncement.title}</strong>
              <span>{activeAnnouncement.message}</span>
            </p>
            <button
              type="button"
              aria-label="Fermer l’annonce"
              onClick={() => setDismissedAnnId(activeAnnouncement.announcementId)}
              className="shrink-0 text-[#F4F1EA]/55 hover:text-[#F4F1EA] cursor-pointer"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        )}

        <main className="flex-1 w-full max-w-6xl mx-auto p-4 sm:p-8 space-y-6 pb-safe">
          {feedback && (
            <div
              role="status"
              className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm ${
                feedback.kind === 'success'
                  ? 'border-emerald-400/25 bg-emerald-500/10 text-emerald-200'
                  : 'border-rose-400/25 bg-rose-500/10 text-rose-200'
              }`}
            >
              <span>{feedback.text}</span>
              <button
                type="button"
                aria-label="Fermer le message"
                onClick={() => setFeedback(null)}
                className="text-current/70 hover:text-current cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          )}

          {isLowFloat && (
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 rounded-xl border border-amber-400/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-400" aria-hidden="true" />
                <div>
                  <p className="font-semibold text-amber-100">Float bas ({floatAvail.toLocaleString('fr-FR')} XOF)</p>
                  <p className="text-xs text-amber-200/80">
                    Contactez un administrateur pour recharger votre liquidité ou convertissez vos commissions disponibles.
                  </p>
                </div>
              </div>
              {Number(profile.agentCommissionBalanceXof || 0) >= 500 && (
                <button
                  type="button"
                  onClick={() => setSection('store')}
                  className="inline-flex min-h-[34px] shrink-0 items-center justify-center rounded-lg border border-amber-300/40 bg-amber-500/20 px-3 text-xs font-semibold text-amber-100 hover:bg-amber-500/30 whitespace-nowrap cursor-pointer"
                >
                  Convertir mes commissions
                </button>
              )}
            </div>
          )}

          {section === 'overview' && (
            <div className="space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
                <div>
                  <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#F4F1EA]">
                    Tableau de bord agent
                  </h1>
                  <p className="mt-1 text-sm text-[#F4F1EA]/60">
                    Gérez les dépôts directs, demandes et retraits cash OTP de votre zone en toute sécurité.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSection('direct')}
                  className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl bg-[#E2B857] px-5 text-sm font-bold text-[#080C16] hover:bg-[#ECC86E] whitespace-nowrap cursor-pointer self-start sm:self-auto"
                >
                  <Wallet className="h-4 w-4" aria-hidden="true" />
                  <span>Nouveau dépôt direct</span>
                </button>
              </div>

              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
                <div className="rounded-xl border border-white/[0.08] bg-[#0F1626] p-4">
                  <p className="text-xs text-[#F4F1EA]/55">Float disponible</p>
                  <p className={`mt-2 font-mono text-xl font-bold tabular-nums ${isLowFloat ? 'text-amber-400' : 'text-[#E2B857]'}`}>
                    {floatAvail.toLocaleString('fr-FR')}
                    <span className="ml-1 text-xs font-sans font-medium text-[#F4F1EA]/60">XOF</span>
                  </p>
                </div>
                <div className="rounded-xl border border-white/[0.08] bg-[#0F1626] p-4">
                  <p className="text-xs text-[#F4F1EA]/55">Commissions cumulées</p>
                  <p className="mt-2 font-mono text-xl font-bold tabular-nums text-emerald-400">
                    {Number(profile.agentCommissionBalanceXof || 0).toLocaleString('fr-FR')}
                    <span className="ml-1 text-xs font-sans font-medium text-[#F4F1EA]/60">XOF</span>
                  </p>
                </div>
                <div className="rounded-xl border border-white/[0.08] bg-[#0F1626] p-4">
                  <p className="text-xs text-[#F4F1EA]/55">Demandes en attente</p>
                  <p className="mt-2 font-mono text-xl font-bold tabular-nums text-amber-400">
                    {pendingTxs.length}
                  </p>
                </div>
                <div className="rounded-xl border border-white/[0.08] bg-[#0F1626] p-4">
                  <p className="text-xs text-[#F4F1EA]/55">Volume total traité</p>
                  <p className="mt-2 font-mono text-xl font-bold tabular-nums text-[#F4F1EA]">
                    {processedVolume.toLocaleString('fr-FR')}
                    <span className="ml-1 text-xs font-sans font-medium text-[#F4F1EA]/60">XOF</span>
                  </p>
                </div>
              </div>

              <section className="rounded-xl border border-white/[0.08] bg-[#0F1626] p-4 sm:p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="font-display text-sm font-semibold text-[#F4F1EA]">Activité du jour</h2>
                  <span className="font-mono text-xs text-[#F4F1EA]/45">
                    {new Date().toLocaleDateString('fr-FR', { weekday: 'short', day: '2-digit', month: 'short' })}
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
                  <div className="rounded-lg border border-white/[0.06] bg-[#080C16]/70 px-4 py-3">
                    <p className="text-xs text-[#F4F1EA]/55">Dépôts validés ({dailyShift.depositsCount})</p>
                    <p className="mt-1 font-mono text-base font-bold tabular-nums text-[#E2B857]">
                      {dailyShift.depositsVolume.toLocaleString('fr-FR')} XOF
                    </p>
                  </div>
                  <div className="rounded-lg border border-white/[0.06] bg-[#080C16]/70 px-4 py-3">
                    <p className="text-xs text-[#F4F1EA]/55">Retraits OTP ({dailyShift.withdrawalsCount})</p>
                    <p className="mt-1 font-mono text-base font-bold tabular-nums text-[#F4F1EA]">
                      {dailyShift.withdrawalsVolume.toLocaleString('fr-FR')} XOF
                    </p>
                  </div>
                  <div className="rounded-lg border border-white/[0.06] bg-[#080C16]/70 px-4 py-3">
                    <p className="text-xs text-[#F4F1EA]/55">Commissions du jour</p>
                    <p className="mt-1 font-mono text-base font-bold tabular-nums text-emerald-400">
                      +{dailyShift.commissionsVolume.toLocaleString('fr-FR')} XOF
                    </p>
                  </div>
                </div>
              </section>

              <section className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="font-display text-lg font-semibold text-[#F4F1EA]">
                    Demandes à traiter
                  </h2>
                  <button
                    type="button"
                    onClick={() => setSection('desk')}
                    className="text-xs font-medium text-[#E2B857] hover:underline whitespace-nowrap cursor-pointer"
                  >
                    Ouvrir le guichet complet
                  </button>
                </div>

                {loading ? (
                  <div className="space-y-2.5">
                    {[1, 2].map((i) => (
                      <div key={i} className="h-[72px] rounded-xl border border-white/[0.06] bg-[#0F1626] animate-pulse" />
                    ))}
                  </div>
                ) : pendingTxs.length === 0 ? (
                  <div className="rounded-xl border border-white/[0.08] bg-[#0F1626] p-8 text-center">
                    <p className="text-sm font-medium text-[#F4F1EA]/80">Aucune demande en attente</p>
                    <p className="mt-1 text-xs text-[#F4F1EA]/50">
                      Les nouveaux dépôts et retraits OTP assignés à votre point de vente apparaîtront ici.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2.5">{pendingTxs.slice(0, 6).map(renderOperationCard)}</div>
                )}
              </section>
            </div>
          )}

          {section === 'direct' && (
            <div className="max-w-3xl space-y-6">
              <div>
                <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#F4F1EA]">
                  Dépôt direct joueur
                </h1>
                <p className="mt-1 text-sm text-[#F4F1EA]/60">
                  Créditez instantanément un joueur en saisissant son ID (<span className="font-mono text-[#E2B857]">1, 2, 3…</span>), son adresse e-mail ou son numéro de téléphone.
                </p>
              </div>

              {/* Step 1: Player Lookup */}
              <section className="rounded-xl border border-white/[0.08] bg-[#0F1626] p-5 space-y-4">
                <div className="flex items-center justify-between gap-3">
                  <h2 className="font-display text-base font-semibold text-[#F4F1EA]">
                    1. Identifier le joueur
                  </h2>
                  <span className="text-xs font-mono text-[#F4F1EA]/45">Float : {floatAvail.toLocaleString('fr-FR')} XOF</span>
                </div>

                <form onSubmit={handleDirectLookupSubmit} className="flex flex-col sm:flex-row gap-2.5">
                  <div className="relative flex-1">
                    <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[#F4F1EA]/40" />
                    <input
                      type="text"
                      value={lookupInput}
                      onChange={(e) => {
                        setLookupInput(e.target.value);
                        if (lookupError) setLookupError(null);
                      }}
                      placeholder="Ex. 1, 2, joueur@email.com ou +226…"
                      aria-label="ID joueur, e-mail ou téléphone"
                      className="h-11 w-full rounded-lg border border-white/[0.12] bg-[#080C16] pl-10 pr-9 text-sm text-[#F4F1EA] placeholder:text-[#F4F1EA]/35 focus:border-[#E2B857]/60 focus:outline-none"
                    />
                    {lookupInput && (
                      <button
                        type="button"
                        aria-label="Effacer la recherche"
                        onClick={() => {
                          setLookupInput('');
                          setLookupResult(null);
                          setLookupError(null);
                        }}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#F4F1EA]/40 hover:text-[#F4F1EA] cursor-pointer"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                  <button
                    type="submit"
                    disabled={lookingUp || lookupInput.trim().length < 1}
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-[#E2B857] px-5 text-sm font-bold text-[#080C16] hover:bg-[#ECC86E] disabled:opacity-45 whitespace-nowrap cursor-pointer"
                  >
                    {lookingUp ? (
                      <RefreshCw className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <UserCheck className="h-4 w-4" aria-hidden="true" />
                    )}
                    <span>{lookingUp ? 'Recherche…' : 'Vérifier'}</span>
                  </button>
                </form>

                {recentClients.length > 0 && (
                  <div className="space-y-2 pt-1">
                    <p className="text-xs text-[#F4F1EA]/50">Clients récents :</p>
                    <div className="flex flex-wrap gap-2">
                      {recentClients.map((client) => (
                        <button
                          key={client.identifier}
                          type="button"
                          onClick={() => void runPlayerLookup(client.identifier)}
                          className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#151F33] px-2.5 text-xs text-[#F4F1EA]/85 hover:border-[#E2B857]/50 cursor-pointer"
                        >
                          <span className="font-medium truncate max-w-[140px]">{client.label}</span>
                          <span className="font-mono text-[11px] text-[#E2B857]">{client.sub}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {lookupError && (
                  <div role="alert" className="rounded-lg border border-rose-400/25 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
                    {lookupError}
                  </div>
                )}

                {lookupResult && (
                  <div
                    className={`rounded-xl border p-4 space-y-3 ${
                      lookupResult.player.isDepositEligible
                        ? 'border-emerald-400/30 bg-emerald-500/[0.06]'
                        : 'border-rose-400/30 bg-rose-500/[0.08]'
                    }`}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-display text-base font-bold text-[#F4F1EA]">
                            {lookupResult.player.displayName}
                          </span>
                          {lookupResult.player.playerId && (
                            <>
                              <span className="text-[#F4F1EA]/30" aria-hidden="true">·</span>
                              <span className="font-mono text-xs font-semibold text-[#E2B857]">
                                {lookupResult.player.playerId}
                              </span>
                            </>
                          )}
                        </div>
                        <p className="mt-1 text-xs text-[#F4F1EA]/60 font-mono">
                          {[lookupResult.player.emailMasked, lookupResult.player.phoneMasked]
                            .filter(Boolean)
                            .join(' · ') || 'Identifiant vérifié'}
                        </p>
                      </div>
                      <span
                        className={`inline-flex items-center gap-1.5 text-xs font-semibold whitespace-nowrap ${
                          lookupResult.player.isDepositEligible ? 'text-emerald-300' : 'text-rose-300'
                        }`}
                      >
                        <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                        <span>
                          {lookupResult.player.isDepositEligible ? 'Éligible au dépôt' : 'Non éligible'}
                        </span>
                      </span>
                    </div>

                    {!lookupResult.player.isDepositEligible && lookupResult.player.eligibilityReason && (
                      <p className="text-xs text-rose-200">{lookupResult.player.eligibilityReason}</p>
                    )}

                    {lookupResult.player.role === 'player' && (
                      <div className="space-y-2 border-t border-white/[0.08] pt-3">
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                          <div>
                            <span className="text-[#F4F1EA]/50">Solde actuel</span>
                            <p className="mt-0.5 font-mono text-sm font-bold text-[#F4F1EA]">
                              {lookupResult.player.balanceXof.toLocaleString('fr-FR')} XOF
                            </p>
                          </div>
                          <div>
                            <span className="text-[#F4F1EA]/50">Déposé aujourd’hui</span>
                            <p className="mt-0.5 font-mono text-sm font-semibold text-[#F4F1EA]/85">
                              {lookupResult.player.dailyDepositedXof.toLocaleString('fr-FR')} XOF
                            </p>
                          </div>
                          <div>
                            <span className="text-[#F4F1EA]/50">Reste plafond jour</span>
                            <p className="mt-0.5 font-mono text-sm font-bold text-[#E2B857]">
                              {lookupResult.player.dailyDepositLimitXof > 0
                                ? `${lookupResult.player.dailyDepositRemainingXof.toLocaleString('fr-FR')} XOF`
                                : 'Illimité'}
                            </p>
                          </div>
                        </div>
                        {lookupResult.player.dailyDepositLimitXof > 0 && (
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
                            <div
                              className="h-full rounded-full bg-[#E2B857] transition-all"
                              style={{
                                width: `${Math.min(
                                  100,
                                  Math.round(
                                    (lookupResult.player.dailyDepositedXof /
                                      lookupResult.player.dailyDepositLimitXof) *
                                      100
                                  )
                                )}%`,
                              }}
                            />
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </section>

              {/* Step 2: Deposit Form */}
              <form
                onSubmit={handleOpenDirectConfirm}
                className={`rounded-xl border border-white/[0.08] bg-[#0F1626] p-5 space-y-5 transition-opacity ${
                  lookupResult?.player.isDepositEligible ? 'opacity-100' : 'opacity-60'
                }`}
              >
                <h2 className="font-display text-base font-semibold text-[#F4F1EA]">
                  2. Montant & mode d’encaissement
                </h2>

                <div className="space-y-2.5">
                  <label htmlFor="direct-deposit-amount" className="block text-xs font-medium text-[#F4F1EA]/70">
                    Montant à créditer (XOF)
                  </label>
                  <input
                    id="direct-deposit-amount"
                    type="number"
                    inputMode="numeric"
                    min={minDirectDeposit}
                    max={maxDirectDeposit}
                    step={1}
                    disabled={!lookupResult?.player.isDepositEligible}
                    value={directAmount}
                    onChange={(e) => setDirectAmount(e.target.value.replace(/[^0-9]/g, ''))}
                    placeholder={`Entre ${minDirectDeposit.toLocaleString('fr-FR')} et ${maxDirectDeposit.toLocaleString('fr-FR')} XOF`}
                    className="h-12 w-full rounded-lg border border-white/[0.14] bg-[#080C16] px-4 font-mono text-lg font-bold text-[#E2B857] placeholder:font-sans placeholder:text-sm placeholder:font-normal placeholder:text-[#F4F1EA]/30 focus:border-[#E2B857]/60 focus:outline-none disabled:cursor-not-allowed"
                  />
                  <div className="flex flex-wrap gap-2">
                    {QUICK_AMOUNTS.map((amt) => (
                      <button
                        key={amt}
                        type="button"
                        disabled={!lookupResult?.player.isDepositEligible || amt > floatAvail || amt > remainingDirectDeposit}
                        onClick={() => setDirectAmount(String(amt))}
                        className={`min-h-[34px] rounded-lg border px-3 font-mono text-xs font-semibold transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${
                          parsedDirectAmount === amt
                            ? 'border-[#E2B857] bg-[#E2B857] text-[#080C16]'
                            : 'border-white/[0.1] bg-[#151F33] text-[#F4F1EA]/85 hover:border-[#E2B857]/50'
                        }`}
                      >
                        {amt.toLocaleString('fr-FR')}
                      </button>
                    ))}
                  </div>
                  {directAmountError && (
                    <p className="text-xs text-rose-300">{directAmountError}</p>
                  )}
                </div>

                <div className="space-y-2">
                  <span className="block text-xs font-medium text-[#F4F1EA]/70">Canal reçu du client</span>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {DIRECT_NETWORKS.map((net) => (
                      <button
                        key={net}
                        type="button"
                        disabled={!lookupResult?.player.isDepositEligible}
                        onClick={() => setDirectNetwork(net)}
                        className={`min-h-[38px] rounded-lg border px-3 text-xs font-semibold transition-colors cursor-pointer disabled:cursor-not-allowed ${
                          directNetwork === net
                            ? 'border-[#E2B857] bg-[#E2B857]/15 text-[#E2B857]'
                            : 'border-white/[0.1] bg-[#080C16] text-[#F4F1EA]/75 hover:border-white/[0.25]'
                        }`}
                      >
                        {net}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label htmlFor="direct-deposit-note" className="block text-xs font-medium text-[#F4F1EA]/70 mb-1.5">
                    Note interne / référence (optionnel)
                  </label>
                  <input
                    id="direct-deposit-note"
                    type="text"
                    maxLength={120}
                    disabled={!lookupResult?.player.isDepositEligible}
                    value={directNote}
                    onChange={(e) => setDirectNote(e.target.value)}
                    placeholder="Ex. Espèces reçues au guichet ou réf. SMS"
                    className="h-10 w-full rounded-lg border border-white/[0.12] bg-[#080C16] px-3 text-sm text-[#F4F1EA] placeholder:text-[#F4F1EA]/30 disabled:cursor-not-allowed"
                  />
                </div>

                {/* Live Financial Preview */}
                {parsedDirectAmount > 0 && lookupResult?.player.isDepositEligible && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 rounded-xl border border-white/[0.08] bg-[#080C16] p-4 text-xs">
                    <div>
                      <span className="text-[#F4F1EA]/50">Float après dépôt</span>
                      <p className={`mt-1 font-mono text-sm font-bold ${floatAfterDirect < 0 ? 'text-rose-400' : 'text-[#F4F1EA]'}`}>
                        {floatAfterDirect.toLocaleString('fr-FR')} XOF
                      </p>
                      <span className="text-[11px] text-[#F4F1EA]/40">
                        Avant : {floatAvail.toLocaleString('fr-FR')} XOF
                      </span>
                    </div>
                    <div>
                      <span className="text-[#F4F1EA]/50">Commission estimée ({commissionRatePercent}%)</span>
                      <p className="mt-1 font-mono text-sm font-bold text-emerald-400">
                        +{estimatedDirectCommission.toLocaleString('fr-FR')} XOF
                      </p>
                      <span className="text-[11px] text-[#F4F1EA]/40">Créditée sur vos commissions</span>
                    </div>
                    <div>
                      <span className="text-[#F4F1EA]/50">Nouveau solde joueur</span>
                      <p className="mt-1 font-mono text-sm font-bold text-[#E2B857]">
                        {(lookupResult.player.balanceXof + parsedDirectAmount).toLocaleString('fr-FR')} XOF
                      </p>
                      <span className="text-[11px] text-[#F4F1EA]/40">Avant bonus éventuel</span>
                    </div>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={!canOpenDirectConfirm}
                  className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-[#E2B857] px-6 text-sm font-bold text-[#080C16] hover:bg-[#ECC86E] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                  <span>Vérifier et confirmer le dépôt</span>
                </button>
              </form>
            </div>
          )}

          {section === 'desk' && (
            <div className="space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div>
                  <h1 className="font-display text-2xl font-bold text-[#F4F1EA]">Guichet & validation OTP</h1>
                  <p className="text-sm text-[#F4F1EA]/60">
                    Validez les dépôts reçus et confirmez les retraits cash avec le code OTP à 6 chiffres du joueur.
                  </p>
                </div>

                <div className="inline-flex items-center gap-1 rounded-lg border border-white/[0.08] bg-[#0F1626] p-1 self-start">
                  {(
                    [
                      ['pending', 'En attente'],
                      ['deposits', 'Dépôts'],
                      ['withdrawals', 'Retraits'],
                      ['all', 'Toutes'],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setDeskFilter(id)}
                      className={`min-h-[34px] rounded-md px-3 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                        deskFilter === id
                          ? 'bg-[#E2B857] text-[#080C16] font-bold'
                          : 'text-[#F4F1EA]/70 hover:text-[#F4F1EA]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {loading ? (
                <div className="space-y-2.5">
                  {[1, 2, 3].map((i) => (
                    <div key={i} className="h-[72px] rounded-xl border border-white/[0.06] bg-[#0F1626] animate-pulse" />
                  ))}
                </div>
              ) : filteredDeskTxs.length === 0 ? (
                <div className="rounded-xl border border-white/[0.08] bg-[#0F1626] p-8 text-center">
                  <p className="text-sm text-[#F4F1EA]/75">Aucune opération pour ce filtre.</p>
                </div>
              ) : (
                <div className="space-y-2.5">{filteredDeskTxs.map(renderOperationCard)}</div>
              )}
            </div>
          )}

          {section === 'history' && (
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <h1 className="font-display text-2xl font-bold text-[#F4F1EA]">Historique des opérations</h1>
                <div className="flex flex-col sm:flex-row gap-2 w-full sm:w-auto">
                  <div className="relative w-full sm:w-72">
                    <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[#F4F1EA]/40" />
                    <input
                      type="search"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Rechercher ID, joueur, réseau…"
                      className="h-10 w-full rounded-lg border border-white/[0.1] bg-[#0F1626] pl-9 pr-3 text-sm text-[#F4F1EA] placeholder:text-[#F4F1EA]/35"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={filteredHistoryTxs.length === 0}
                    onClick={handleExportHistoryCsv}
                    className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#0F1626] px-3.5 text-xs font-semibold text-[#F4F1EA]/85 hover:border-[#E2B857]/50 disabled:opacity-40 whitespace-nowrap cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5 text-[#E2B857]" aria-hidden="true" />
                    <span>Export CSV</span>
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto rounded-xl border border-white/[0.08] bg-[#0F1626]">
                <table className="w-full text-left border-collapse min-w-[720px]">
                  <thead>
                    <tr className="border-b border-white/[0.08] text-xs font-medium text-[#F4F1EA]/55">
                      <th className="py-3 px-4">Référence</th>
                      <th className="py-3 px-4">Opération</th>
                      <th className="py-3 px-4">Joueur</th>
                      <th className="py-3 px-4">Canal</th>
                      <th className="py-3 px-4">Statut</th>
                      <th className="py-3 px-4">Date</th>
                      <th className="py-3 px-4 text-right">Montant</th>
                      <th className="py-3 px-4 text-right">Reçu</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06] text-sm">
                    {filteredHistoryTxs.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="py-10 text-center text-[#F4F1EA]/55">
                          Aucune transaction trouvée.
                        </td>
                      </tr>
                    ) : (
                      filteredHistoryTxs.map((tx) => {
                        const statusInfo = STATUS_META[tx.status] || { label: tx.status, colorClass: 'text-[#F4F1EA]/60' };
                        const canReceipt =
                          tx.status === 'completed' &&
                          (tx.type === 'deposit_agent' || tx.type === 'withdraw_agent');
                        const isDirect = tx.txId.startsWith('AGD-');
                        return (
                          <tr key={tx.txId} className="hover:bg-white/[0.02]">
                            <td className="py-2.5 px-4 font-mono text-xs text-[#F4F1EA]/75">{tx.txId}</td>
                            <td className="py-2.5 px-4 text-[#F4F1EA]">
                              <span>{TX_TYPE_LABEL[tx.type] || tx.type}</span>
                              {isDirect && (
                                <span className="ml-1.5 text-[10px] font-semibold uppercase tracking-wide text-[#E2B857]">
                                  Direct
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 px-4 text-[#F4F1EA]/80">{tx.userLabel || '—'}</td>
                            <td className="py-2.5 px-4 text-xs text-[#F4F1EA]/60">{tx.network || '—'}</td>
                            <td className={`py-2.5 px-4 text-xs font-medium ${statusInfo.colorClass}`}>{statusInfo.label}</td>
                            <td className="py-2.5 px-4 font-mono text-xs text-[#F4F1EA]/55 tabular-nums">{formatDate(tx.createdAt)}</td>
                            <td className="py-2.5 px-4 text-right font-mono font-semibold tabular-nums text-[#E2B857]">
                              {tx.amountXof.toLocaleString('fr-FR')} XOF
                            </td>
                            <td className="py-2.5 px-4 text-right">
                              {canReceipt ? (
                                <button
                                  type="button"
                                  onClick={() => openReceiptFromTx(tx)}
                                  className="inline-flex min-h-[28px] items-center gap-1 rounded-md border border-white/[0.12] bg-[#151F33] px-2.5 text-xs text-[#E2B857] hover:border-[#E2B857]/50 cursor-pointer"
                                >
                                  <Receipt className="h-3 w-3" aria-hidden="true" />
                                  <span>Reçu</span>
                                </button>
                              ) : (
                                <span className="text-xs text-[#F4F1EA]/25">—</span>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {section === 'store' && (
            <div className="max-w-2xl space-y-6">
              <div>
                <h1 className="font-display text-2xl font-bold text-[#F4F1EA]">Point de vente</h1>
                <p className="mt-1 text-sm text-[#F4F1EA]/60">
                  Mettez à jour vos informations affichées aux joueurs qui souhaitent déposer ou retirer en cash.
                </p>
              </div>

              <form onSubmit={(e) => void handleSaveStore(e)} className="rounded-xl border border-white/[0.08] bg-[#0F1626] p-5 sm:p-6 space-y-4">
                <div>
                  <label htmlFor="agent-zone" className="block text-xs font-medium text-[#F4F1EA]/70 mb-1.5">
                    Zone d’intervention
                  </label>
                  <input
                    id="agent-zone"
                    type="text"
                    required
                    maxLength={80}
                    value={zone}
                    onChange={(e) => setZone(e.target.value)}
                    className="h-10 w-full rounded-lg border border-white/[0.12] bg-[#080C16] px-3 text-sm text-[#F4F1EA]"
                  />
                </div>

                <div>
                  <label htmlFor="agent-networks" className="block text-xs font-medium text-[#F4F1EA]/70 mb-1.5">
                    Réseaux acceptés
                  </label>
                  <input
                    id="agent-networks"
                    type="text"
                    required
                    maxLength={140}
                    value={networks}
                    onChange={(e) => setNetworks(e.target.value)}
                    className="h-10 w-full rounded-lg border border-white/[0.12] bg-[#080C16] px-3 text-sm text-[#F4F1EA]"
                  />
                </div>

                <div className="flex items-center justify-between gap-4 border-t border-white/[0.08] pt-4">
                  <div>
                    <p className="text-sm font-medium text-[#F4F1EA]">Disponibilité guichet</p>
                    <p className="text-xs text-[#F4F1EA]/55">
                      Désactivez temporairement pour masquer votre point de vente aux joueurs.
                    </p>
                  </div>
                  <button
                    type="button"
                    aria-pressed={isAvailable}
                    onClick={() => setIsAvailable((v) => !v)}
                    className={`min-h-[38px] rounded-lg px-4 text-xs font-bold transition-colors whitespace-nowrap cursor-pointer ${
                      isAvailable
                        ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/30'
                        : 'bg-[#151F33] text-[#F4F1EA]/65 border border-white/[0.12]'
                    }`}
                  >
                    {isAvailable ? 'Actif' : 'En pause'}
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 border-t border-white/[0.08] pt-4 text-xs">
                  <div>
                    <span className="text-[#F4F1EA]/50">Taux de commission</span>
                    <p className="mt-1 font-mono text-sm font-semibold text-[#F4F1EA]">
                      {Math.round(Number(profile.agentCommissionRate ?? 0.02) * 1000) / 10} % par opération
                    </p>
                  </div>
                  <div>
                    <span className="text-[#F4F1EA]/50">Identifiant Agent</span>
                    <div className="mt-1 flex items-center gap-2">
                      <code className="font-mono text-xs text-[#F4F1EA]/85 truncate">{profile.uid}</code>
                      <button
                        type="button"
                        onClick={() => void handleCopyUid()}
                        aria-label="Copier l’identifiant agent"
                        className="shrink-0 text-[#E2B857] hover:text-[#ECC86E] cursor-pointer"
                      >
                        {copiedUid ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                      </button>
                    </div>
                  </div>
                </div>

                <div className="pt-2">
                  <button
                    type="submit"
                    disabled={savingStore}
                    className="inline-flex min-h-[42px] items-center justify-center rounded-lg bg-[#E2B857] px-5 text-sm font-bold text-[#080C16] hover:bg-[#ECC86E] disabled:opacity-50 cursor-pointer"
                  >
                    {savingStore ? 'Enregistrement…' : 'Enregistrer'}
                  </button>
                </div>
              </form>

              <form
                onSubmit={(e) => void handleConvertCommission(e)}
                className="rounded-xl border border-white/[0.08] bg-[#0F1626] p-5 sm:p-6 space-y-4"
              >
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <h2 className="font-display text-lg font-semibold text-[#F4F1EA]">
                      Convertir mes commissions en float
                    </h2>
                    <p className="mt-0.5 text-xs text-[#F4F1EA]/55">
                      Disponible :{' '}
                      <strong className="font-mono text-emerald-400">
                        {Number(profile.agentCommissionBalanceXof || 0).toLocaleString('fr-FR')} XOF
                      </strong>{' '}
                      (minimum 500 XOF).
                    </p>
                  </div>
                  <ArrowRightLeft className="h-5 w-5 shrink-0 text-[#E2B857]" aria-hidden="true" />
                </div>
                <div className="flex flex-col sm:flex-row gap-2.5">
                  <input
                    type="number"
                    min={500}
                    max={Math.max(500, Math.floor(Number(profile.agentCommissionBalanceXof || 0)))}
                    placeholder="Tout convertir si vide"
                    value={convertAmount}
                    onChange={(e) => setConvertAmount(e.target.value)}
                    className="h-10 flex-1 rounded-lg border border-white/[0.12] bg-[#080C16] px-3 font-mono text-sm text-[#F4F1EA] placeholder:text-[#F4F1EA]/30"
                  />
                  <button
                    type="submit"
                    disabled={converting || Number(profile.agentCommissionBalanceXof || 0) < 500}
                    className="inline-flex min-h-[40px] items-center justify-center rounded-lg bg-[#E2B857] px-5 text-xs font-bold text-[#080C16] hover:bg-[#ECC86E] disabled:opacity-45 whitespace-nowrap cursor-pointer"
                  >
                    {converting ? 'Conversion…' : 'Convertir vers Float'}
                  </button>
                </div>
              </form>
            </div>
          )}
        </main>
      </div>

      {/* 2-Step Confirmation Modal for Direct Deposit */}
      {directConfirmOpen && lookupResult && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="Confirmation du dépôt direct"
          onClick={() => !directSubmitting && setDirectConfirmOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-[#E2B857]/30 bg-[#0F1626] p-6 space-y-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4 border-b border-white/[0.08] pb-4">
              <div>
                <p className="font-display text-lg font-bold text-[#F4F1EA]">Confirmer le dépôt direct</p>
                <p className="text-xs text-[#F4F1EA]/55">
                  Vérifiez bien le bénéficiaire et l’encaissement avant de valider.
                </p>
              </div>
              <button
                type="button"
                disabled={directSubmitting}
                aria-label="Fermer la confirmation"
                onClick={() => setDirectConfirmOpen(false)}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-[#F4F1EA]/60 hover:bg-white/[0.06] cursor-pointer disabled:opacity-40"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <dl className="space-y-2.5 text-sm">
              <div className="flex justify-between gap-3">
                <dt className="text-[#F4F1EA]/55">Joueur</dt>
                <dd className="text-right font-semibold text-[#F4F1EA]">
                  {lookupResult.player.displayName}
                  {lookupResult.player.playerId ? ` (${lookupResult.player.playerId})` : ''}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-[#F4F1EA]/55">Canal</dt>
                <dd className="text-[#F4F1EA]">{directNetwork}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-[#F4F1EA]/55">Float avant → après</dt>
                <dd className="font-mono text-xs text-[#F4F1EA]/85">
                  {floatAvail.toLocaleString('fr-FR')} → {floatAfterDirect.toLocaleString('fr-FR')} XOF
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-[#F4F1EA]/55">Commission estimée</dt>
                <dd className="font-mono text-xs font-semibold text-emerald-400">
                  +{estimatedDirectCommission.toLocaleString('fr-FR')} XOF
                </dd>
              </div>
              <div className="flex justify-between gap-3 border-t border-white/[0.08] pt-3">
                <dt className="font-semibold text-[#F4F1EA]">Montant crédité</dt>
                <dd className="font-mono text-xl font-bold tabular-nums text-[#E2B857]">
                  {parsedDirectAmount.toLocaleString('fr-FR')} XOF
                </dd>
              </div>
            </dl>

            <div className="rounded-lg border border-amber-400/25 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
              Cette opération débite immédiatement votre float et crédite le joueur de façon irréversible.
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={directSubmitting}
                onClick={() => setDirectConfirmOpen(false)}
                className="inline-flex min-h-[42px] items-center justify-center rounded-xl border border-white/[0.12] bg-[#080C16] px-4 text-xs font-semibold text-[#F4F1EA] hover:border-white/[0.25] disabled:opacity-45 cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="button"
                disabled={directSubmitting}
                onClick={() => void handleExecuteDirectDeposit()}
                className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-[#E2B857] px-4 text-xs font-bold text-[#080C16] hover:bg-[#ECC86E] disabled:opacity-50 cursor-pointer"
              >
                {directSubmitting ? (
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>{directSubmitting ? 'Validation…' : 'Confirmer définitivement'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Shareable / Printable Receipt Modal */}
      {receiptData && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="Reçu de transaction"
          onClick={() => setReceiptData(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-white/[0.12] bg-[#0F1626] p-6 space-y-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4 border-b border-white/[0.08] pb-4">
              <div>
                <p className="font-display text-lg font-bold text-[#E2B857]">BETCASHIN</p>
                <p className="text-xs text-[#F4F1EA]/55">Reçu officiel point de vente</p>
              </div>
              <button
                type="button"
                aria-label="Fermer le reçu"
                onClick={() => setReceiptData(null)}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-[#F4F1EA]/60 hover:bg-white/[0.06] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <dl className="space-y-2.5 text-sm">
              <div className="flex justify-between gap-3">
                <dt className="text-[#F4F1EA]/55">Référence</dt>
                <dd className="font-mono text-xs text-[#F4F1EA]">{receiptData.txId}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-[#F4F1EA]/55">Opération</dt>
                <dd className="text-[#F4F1EA]">{receiptData.operationLabel}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-[#F4F1EA]/55">Joueur</dt>
                <dd className="text-right text-[#F4F1EA]">
                  {receiptData.userLabel}
                  {receiptData.playerId ? ` (${receiptData.playerId})` : ''}
                </dd>
              </div>
              {receiptData.network && (
                <div className="flex justify-between gap-3">
                  <dt className="text-[#F4F1EA]/55">Canal</dt>
                  <dd className="text-[#F4F1EA]">{receiptData.network}</dd>
                </div>
              )}
              {receiptData.phone && (
                <div className="flex justify-between gap-3">
                  <dt className="text-[#F4F1EA]/55">Téléphone</dt>
                  <dd className="font-mono text-xs text-[#F4F1EA]">{receiptData.phone}</dd>
                </div>
              )}
              {typeof receiptData.bonusAwarded === 'number' && receiptData.bonusAwarded > 0 && (
                <div className="flex justify-between gap-3">
                  <dt className="text-[#F4F1EA]/55">Bonus parrainage joueur</dt>
                  <dd className="font-mono text-xs text-emerald-400">
                    +{receiptData.bonusAwarded.toLocaleString('fr-FR')} XOF
                  </dd>
                </div>
              )}
              {typeof receiptData.commissionXof === 'number' && receiptData.commissionXof > 0 && (
                <div className="flex justify-between gap-3">
                  <dt className="text-[#F4F1EA]/55">Votre commission</dt>
                  <dd className="font-mono text-xs text-emerald-400">
                    +{receiptData.commissionXof.toLocaleString('fr-FR')} XOF
                  </dd>
                </div>
              )}
              <div className="flex justify-between gap-3">
                <dt className="text-[#F4F1EA]/55">Agent</dt>
                <dd className="text-[#F4F1EA] text-right">{profile.displayName || 'Agent'} · {zone}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-[#F4F1EA]/55">Date</dt>
                <dd className="font-mono text-xs text-[#F4F1EA]/80">{receiptData.dateText}</dd>
              </div>
              <div className="flex justify-between gap-3 border-t border-white/[0.08] pt-3">
                <dt className="font-semibold text-[#F4F1EA]">Montant validé</dt>
                <dd className="font-mono text-lg font-bold tabular-nums text-[#E2B857]">
                  {receiptData.amountXof.toLocaleString('fr-FR')} XOF
                </dd>
              </div>
            </dl>

            <div className="grid grid-cols-3 gap-2 pt-1 print:hidden">
              <button
                type="button"
                onClick={() => void handleCopyReceipt(receiptData)}
                className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-white/[0.12] bg-[#080C16] px-2 text-xs font-medium text-[#F4F1EA] hover:border-[#E2B857]/50 cursor-pointer"
              >
                {copiedReceipt ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                <span>{copiedReceipt ? 'Copié' : 'Copier'}</span>
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-white/[0.12] bg-[#080C16] px-2 text-xs font-medium text-[#F4F1EA] hover:border-[#E2B857]/50 cursor-pointer"
              >
                <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Imprimer</span>
              </button>
              <a
                href={`https://wa.me/?text=${encodeURIComponent(formatReceiptText(receiptData))}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl bg-emerald-500/20 border border-emerald-400/30 px-2 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/30"
              >
                <Share2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>WhatsApp</span>
              </a>
            </div>
          </div>
        </div>
      )}
      <AccountSecurityModal
        isOpen={securityOpen}
        onClose={() => setSecurityOpen(false)}
        user={user}
        profile={profile}
        onRefreshProfile={async () => {
          await onRefreshProfile();
        }}
      />
    </div>
  );
};
