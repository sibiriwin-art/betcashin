import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Activity,
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  Database,
  Download,
  FileText,
  KeyRound,
  LayoutDashboard,
  ListOrdered,
  LogOut,
  Megaphone,
  Menu,
  Plus,
  RefreshCw,
  Search,
  Server,
  Settings,
  Shield,
  SlidersHorizontal,
  Store,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  adminAdjustUserBalance,
  adminApprovePayout,
  adminCancelTransaction,
  adminDemoteAgent,
  adminPromoteToAgent,
  adminResetUserPassword,
  adminTopUpAgentFloat,
  adminUpdateAgent,
  bootstrapAdminDatabase,
  isSyntheticEmailAddress,
  deleteAdminAnnouncement,
  fetchAdminAnnouncements,
  fetchAdminAuditLogs,
  fetchAdminOverview,
  fetchAdminSettings,
  fetchAdminSystemHealth,
  fetchRecentWebhooks,
  fetchSasPayDiagnostics,
  runAdminSystemWriteTest,
  saveAdminAnnouncement,
  updateAdminSettings,
  verifySasPayPayment,
  verifySasPayPayout,
} from '../services/walletService';
import { AccountSecurityModal } from './AccountSecurityModal';
import type {
  AdminOverviewResponse,
  AnnouncementItem,
  AuditLogItem,
  DatabaseBootstrapResult,
  PlatformSettings,
  SasPayDiagnostics,
  SerializedAgentListing,
  SerializedTransaction,
  SerializedUserProfile,
  SystemHealthResponse,
  TransactionStatus,
  UserProfile,
  WebhookLogItem,
} from '../types/wallet';

interface AdminPortalProps {
  user: User;
  profile: UserProfile;
  onSignOut: () => Promise<void>;
}

type AdminSection =
  | 'overview'
  | 'users'
  | 'agents'
  | 'transactions'
  | 'saspay'
  | 'audit'
  | 'settings'
  | 'system';

const SECTION_LABELS: Record<AdminSection, string> = {
  overview: 'Pilotage',
  users: 'Utilisateurs',
  agents: 'Agents & Float',
  transactions: 'Transactions',
  saspay: 'SasPay & Webhooks',
  audit: 'Journal d’audit',
  settings: 'Paramètres',
  system: 'Système & Règles',
};

const TX_LABELS: Record<string, string> = {
  deposit_saspay: 'Dépôt SasPay',
  withdraw_saspay: 'Retrait SasPay',
  deposit_agent: 'Dépôt Agent',
  withdraw_agent: 'Retrait Agent',
  affiliate_bonus: 'Bonus parrainage',
  affiliate_commission: 'Commission affiliation',
  affiliate_transfer: 'Transfert affiliation',
  welcome_bonus: 'Bonus bienvenue',
  agent_commission: 'Commission agent',
  agent_float_topup: 'Recharge float',
};

const STATUS_META: Record<TransactionStatus, { label: string; colorClass: string }> = {
  pending: { label: 'En attente', colorClass: 'text-amber-400' },
  awaiting_otp: { label: 'OTP requis', colorClass: 'text-amber-400' },
  completed: { label: 'Validée', colorClass: 'text-emerald-400' },
  failed: { label: 'Échouée', colorClass: 'text-rose-400' },
  cancelled: { label: 'Annulée', colorClass: 'text-[#F4F1EA]/50' },
};

const ROLE_LABEL: Record<string, string> = {
  player: 'Joueur',
  agent: 'Agent',
  admin: 'Administrateur',
};

function formatIsoDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('fr-FR', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function csvSafeCell(value: unknown): string {
  const raw = String(value ?? '');
  // Neutralize spreadsheet formula injection (=, +, -, @, tab, CR)
  const neutralized = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

function exportCsvFile(filename: string, headers: string[], rows: unknown[][]): void {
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

export const AdminPortal: React.FC<AdminPortalProps> = ({ user, profile, onSignOut }) => {
  const [section, setSection] = useState<AdminSection>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [overview, setOverview] = useState<AdminOverviewResponse | null>(null);
  const [webhooks, setWebhooks] = useState<WebhookLogItem[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);
  const [settingsDraft, setSettingsDraft] = useState<PlatformSettings | null>(null);
  const [savingSettings, setSavingSettings] = useState(false);
  const [diagnostics, setDiagnostics] = useState<SasPayDiagnostics | null>(null);
  const [loading, setLoading] = useState(true);
  const [diagLoading, setDiagLoading] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [copiedIp, setCopiedIp] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  // Filters
  const [userSearch, setUserSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<'all' | 'player' | 'agent' | 'admin'>('all');
  const [txSearch, setTxSearch] = useState('');
  const [txStatusFilter, setTxStatusFilter] = useState<'all' | 'pending' | 'completed' | 'failed' | 'cancelled'>('all');

  // Modals / Drawers for actions
  const [promoteTarget, setPromoteTarget] = useState<SerializedUserProfile | null>(null);
  const [promoteZone, setPromoteZone] = useState('Ouagadougou Centre');
  const [promoteNetworks, setPromoteNetworks] = useState('Orange Money, Moov, Wave');
  const [promoteFloat, setPromoteFloat] = useState('50000');

  const [adjustTarget, setAdjustTarget] = useState<SerializedUserProfile | null>(null);
  const [adjustDelta, setAdjustDelta] = useState('');
  const [adjustReason, setAdjustReason] = useState('');

  const [securityOpen, setSecurityOpen] = useState(false);
  const [resetTarget, setResetTarget] = useState<SerializedUserProfile | null>(null);
  const [resetResult, setResetResult] = useState<{
    mode: 'email' | 'temp_password';
    message: string;
    tempPassword?: string;
    playerId?: string;
    email?: string;
  } | null>(null);
  const [copiedTempPw, setCopiedTempPw] = useState(false);

  const [editAgentTarget, setEditAgentTarget] = useState<{ user: SerializedUserProfile; listing?: SerializedAgentListing } | null>(null);
  const [editZone, setEditZone] = useState('');
  const [editNetworks, setEditNetworks] = useState('');
  const [editCommPct, setEditCommPct] = useState('2');
  const [editActive, setEditActive] = useState(true);

  const [verifyKind, setVerifyKind] = useState<'payment' | 'payout'>('payment');
  const [verifyRef, setVerifyRef] = useState('');
  const [systemHealth, setSystemHealth] = useState<SystemHealthResponse | null>(null);
  const [healthLoading, setHealthLoading] = useState(false);
  const [writeTestBusy, setWriteTestBusy] = useState(false);
  const [bootstrapBusy, setBootstrapBusy] = useState(false);
  const [bootstrapResult, setBootstrapResult] = useState<DatabaseBootstrapResult | null>(null);

  // Announcements state
  const [announcementsList, setAnnouncementsList] = useState<AnnouncementItem[]>([]);
  const [annTitle, setAnnTitle] = useState('');
  const [annMessage, setAnnMessage] = useState('');
  const [annLevel, setAnnLevel] = useState<'info' | 'promo' | 'warning'>('info');
  const [annAudience, setAnnAudience] = useState<'all' | 'players' | 'agents'>('players');
  const [annActive, setAnnActive] = useState(true);
  const [annBusy, setAnnBusy] = useState(false);
  const [pendingDeleteAnnId, setPendingDeleteAnnId] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [ov, wh, logs, st, sh, anns] = await Promise.all([
        fetchAdminOverview(user),
        fetchRecentWebhooks(user).catch(() => []),
        fetchAdminAuditLogs(user).catch(() => []),
        fetchAdminSettings(user).catch(() => null),
        fetchAdminSystemHealth(user).catch(() => null),
        fetchAdminAnnouncements(user).catch(() => []),
      ]);
      setOverview(ov);
      setWebhooks(wh);
      setAuditLogs(logs);
      setAnnouncementsList(anns);
      if (st) {
        setSettingsDraft(st);
      } else if (ov.settings) {
        setSettingsDraft(ov.settings);
      }
      if (sh) {
        setSystemHealth(sh);
      }
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Chargement impossible.',
      });
    } finally {
      setLoading(false);
    }
  }, [user]);

  const refreshSystemHealth = useCallback(async () => {
    setHealthLoading(true);
    setFeedback(null);
    try {
      const sh = await fetchAdminSystemHealth(user);
      setSystemHealth(sh);
      setFeedback({ kind: 'success', text: 'Diagnostic infrastructure mis à jour.' });
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Diagnostic impossible.',
      });
    } finally {
      setHealthLoading(false);
    }
  }, [user]);

  const handleWriteTest = async () => {
    setWriteTestBusy(true);
    setFeedback(null);
    try {
      const res = await runAdminSystemWriteTest(user);
      const sh = await fetchAdminSystemHealth(user).catch(() => null);
      if (sh) setSystemHealth(sh);
      setFeedback({
        kind: 'success',
        text: `Test lecture/écriture Firestore réussi (${res.latencyMs} ms).`,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Test d’écriture Firestore échoué.',
      });
    } finally {
      setWriteTestBusy(false);
    }
  };

  const handleBootstrapDb = async () => {
    setBootstrapBusy(true);
    setFeedback(null);
    try {
      const res = await bootstrapAdminDatabase(user);
      setBootstrapResult(res);
      const [sh, anns] = await Promise.all([
        fetchAdminSystemHealth(user).catch(() => null),
        fetchAdminAnnouncements(user).catch(() => null),
      ]);
      if (sh) setSystemHealth(sh);
      if (anns) setAnnouncementsList(anns);
      setFeedback({
        kind: 'success',
        text: `Bases initialisées (schéma v${res.schemaVersion}) · ${res.createdDocs.length} élément(s) créé(s), ${res.existingDocs.length} déjà présent(s).`,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Initialisation des bases impossible.',
      });
    } finally {
      setBootstrapBusy(false);
    }
  };

  const handleCreateAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = annTitle.trim();
    const message = annMessage.trim();
    if (!title || !message) return;
    setAnnBusy(true);
    setFeedback(null);
    try {
      await saveAdminAnnouncement(user, {
        title,
        message,
        level: annLevel,
        audience: annAudience,
        active: annActive,
      });
      setAnnTitle('');
      setAnnMessage('');
      const refreshed = await fetchAdminAnnouncements(user);
      setAnnouncementsList(refreshed);
      setFeedback({ kind: 'success', text: 'Annonce publiée avec succès.' });
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Publication impossible.',
      });
    } finally {
      setAnnBusy(false);
    }
  };

  const handleToggleAnnouncement = async (item: AnnouncementItem) => {
    setBusyKey(`ann-toggle-${item.announcementId}`);
    setFeedback(null);
    try {
      await saveAdminAnnouncement(user, {
        announcementId: item.announcementId,
        title: item.title,
        message: item.message,
        level: item.level,
        audience: item.audience,
        active: !item.active,
      });
      const refreshed = await fetchAdminAnnouncements(user);
      setAnnouncementsList(refreshed);
      setFeedback({
        kind: 'success',
        text: !item.active ? 'Annonce activée.' : 'Annonce masquée.',
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Mise à jour impossible.',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeleteAnnouncement = async (announcementId: string) => {
    setBusyKey(`ann-del-${announcementId}`);
    setFeedback(null);
    try {
      await deleteAdminAnnouncement(user, announcementId);
      setAnnouncementsList((prev) => prev.filter((a) => a.announcementId !== announcementId));
      setPendingDeleteAnnId(null);
      setFeedback({ kind: 'success', text: 'Annonce supprimée.' });
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Suppression impossible.',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleExportComplianceReport = () => {
    if (!systemHealth) return;
    const blob = new Blob([JSON.stringify(systemHealth, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ronde-des-fruits-conformite-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const runDiagnostics = async () => {
    setDiagLoading(true);
    setFeedback(null);
    try {
      const diag = await fetchSasPayDiagnostics(user);
      setDiagnostics(diag);
      setFeedback({
        kind: diag.ratesOk ? 'success' : 'error',
        text: diag.ratesOk
          ? 'Connexion SasPay vérifiée avec succès.'
          : diag.ratesError || 'Clé API SasPay refusée.',
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Diagnostic SasPay impossible.',
      });
    } finally {
      setDiagLoading(false);
    }
  };

  const handleCopyIp = async (ip: string) => {
    try {
      await navigator.clipboard.writeText(ip);
      setCopiedIp(true);
      window.setTimeout(() => setCopiedIp(false), 1800);
    } catch {
      // Clipboard optional
    }
  };

  const handleManualVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    const id = verifyRef.trim();
    if (!id) return;
    setBusyKey('verify-ref');
    setFeedback(null);
    try {
      const res =
        verifyKind === 'payment'
          ? await verifySasPayPayment(user, id)
          : await verifySasPayPayout(user, id);
      setFeedback({
        kind: 'success',
        text: `Statut ${verifyKind === 'payment' ? 'paiement' : 'retrait'} ${id} : ${res.status}.`,
      });
      await loadAll();
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Vérification impossible.',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handlePromoteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!promoteTarget) return;
    const floatVal = Math.floor(Number(promoteFloat));
    if (!Number.isFinite(floatVal) || floatVal < 0) {
      setFeedback({ kind: 'error', text: 'Float initial invalide.' });
      return;
    }
    setBusyKey(`promote-${promoteTarget.uid}`);
    try {
      await adminPromoteToAgent(
        user,
        promoteTarget as unknown as UserProfile,
        promoteZone.trim(),
        promoteNetworks.trim(),
        floatVal
      );
      setFeedback({
        kind: 'success',
        text: `${promoteTarget.displayName || 'Utilisateur'} promu en agent.`,
      });
      setPromoteTarget(null);
      await loadAll();
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof Error ? err.message : 'Promotion impossible.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleAdjustSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjustTarget) return;
    const delta = Math.floor(Number(adjustDelta));
    if (!Number.isFinite(delta) || delta === 0) {
      setFeedback({ kind: 'error', text: 'Saisissez un montant entier non nul (ex: 5000 ou -2000).' });
      return;
    }
    setBusyKey(`adjust-${adjustTarget.uid}`);
    try {
      const next = await adminAdjustUserBalance(user, adjustTarget.uid, delta, adjustReason.trim());
      setFeedback({
        kind: 'success',
        text: `Solde mis à jour pour ${adjustTarget.displayName} : ${next.toLocaleString('fr-FR')} XOF.`,
      });
      setAdjustTarget(null);
      setAdjustDelta('');
      setAdjustReason('');
      await loadAll();
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof Error ? err.message : 'Ajustement impossible.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleTopUp = async (agentUid: string, displayName: string, amountXof: number) => {
    setBusyKey(`topup-${agentUid}`);
    try {
      await adminTopUpAgentFloat(user, agentUid, amountXof);
      setFeedback({
        kind: 'success',
        text: `Float rechargé de +${amountXof.toLocaleString('fr-FR')} XOF pour ${displayName}.`,
      });
      await loadAll();
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof Error ? err.message : 'Recharge impossible.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleUpdateAgentSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editAgentTarget) return;
    setBusyKey(`edit-agent-${editAgentTarget.user.uid}`);
    try {
      await adminUpdateAgent(user, {
        targetUid: editAgentTarget.user.uid,
        zone: editZone.trim(),
        networks: editNetworks.trim(),
        active: editActive,
        commissionPercent: Number(editCommPct),
      });
      setFeedback({ kind: 'success', text: `Agent ${editAgentTarget.user.displayName} mis à jour.` });
      setEditAgentTarget(null);
      await loadAll();
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof Error ? err.message : 'Mise à jour impossible.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleDemote = async (agentUid: string, displayName: string) => {
    setBusyKey(`demote-${agentUid}`);
    try {
      await adminDemoteAgent(user, agentUid);
      setFeedback({ kind: 'success', text: `${displayName} a été rétrogradé en joueur.` });
      await loadAll();
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof Error ? err.message : 'Rétrogradation impossible.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleCancelTx = async (tx: SerializedTransaction) => {
    setBusyKey(`cancel-${tx.txId}`);
    try {
      await adminCancelTransaction(user, tx.txId, 'Annulé depuis la console admin');
      setFeedback({ kind: 'success', text: `Transaction ${tx.txId} annulée.` });
      await loadAll();
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof Error ? err.message : 'Annulation impossible.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleApproveHeldPayout = async (tx: SerializedTransaction) => {
    setBusyKey(`approve-${tx.txId}`);
    setFeedback(null);
    try {
      const res = await adminApprovePayout(user, tx.txId);
      setFeedback({
        kind: 'success',
        text: `Retrait ${tx.txId} approuvé (statut : ${res.status}, réf : ${res.providerRef}).`,
      });
      await loadAll();
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof Error ? err.message : 'Approbation impossible.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settingsDraft) return;
    setSavingSettings(true);
    setFeedback(null);
    try {
      const saved = await updateAdminSettings(user, settingsDraft);
      setSettingsDraft(saved);
      setFeedback({ kind: 'success', text: 'Paramètres enregistrés et appliqués en direct.' });
      await loadAll();
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof Error ? err.message : 'Enregistrement impossible.' });
    } finally {
      setSavingSettings(false);
    }
  };

  const users = useMemo(() => overview?.users || [], [overview]);
  const agentsMap = useMemo(() => {
    const map = new Map<string, SerializedAgentListing>();
    (overview?.agents || []).forEach((a) => map.set(a.agentUid, a));
    return map;
  }, [overview]);
  const agentUsers = useMemo(() => users.filter((u) => u.role === 'agent'), [users]);
  const transactions = useMemo(() => overview?.transactions || [], [overview]);

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    return users.filter((u) => {
      if (roleFilter !== 'all' && u.role !== roleFilter) return false;
      if (!q) return true;
      return (
        (u.playerId || '').toLowerCase().includes(q) ||
        (u.displayName || '').toLowerCase().includes(q) ||
        (u.email || '').toLowerCase().includes(q) ||
        (u.recoveryEmail || '').toLowerCase().includes(q) ||
        (u.uid || '').toLowerCase().includes(q)
      );
    });
  }, [users, userSearch, roleFilter]);

  const filteredTxs = useMemo(() => {
    const q = txSearch.trim().toLowerCase();
    return transactions.filter((t) => {
      if (txStatusFilter === 'pending') {
        if (t.status !== 'pending' && t.status !== 'awaiting_otp') return false;
      } else if (txStatusFilter !== 'all' && t.status !== txStatusFilter) {
        return false;
      }
      if (!q) return true;
      return (
        t.txId.toLowerCase().includes(q) ||
        (t.providerRef || '').toLowerCase().includes(q) ||
        (t.userLabel || '').toLowerCase().includes(q) ||
        (TX_LABELS[t.type] || t.type).toLowerCase().includes(q)
      );
    });
  }, [transactions, txSearch, txStatusFilter]);

  const stats = overview?.stats;

  // Derived 14-day flow chart data & channel breakdown for Recharts
  const dailyChartData = useMemo(() => {
    const days: { dateKey: string; label: string; depots: number; retraits: number }[] = [];
    const byKey = new Map<string, { depots: number; retraits: number }>();
    for (let i = 13; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const key = d.toISOString().slice(0, 10);
      const label = d.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' });
      byKey.set(key, { depots: 0, retraits: 0 });
      days.push({ dateKey: key, label, depots: 0, retraits: 0 });
    }
    for (const tx of transactions) {
      if (tx.status !== 'completed' || !tx.createdAt) continue;
      const key = tx.createdAt.slice(0, 10);
      const bucket = byKey.get(key);
      if (!bucket) continue;
      if (tx.type === 'deposit_saspay' || tx.type === 'deposit_agent') {
        bucket.depots += Number(tx.amountXof || 0);
      } else if (tx.type === 'withdraw_saspay' || tx.type === 'withdraw_agent') {
        bucket.retraits += Number(tx.amountXof || 0);
      }
    }
    return days.map((d) => ({
      label: d.label,
      depots: byKey.get(d.dateKey)?.depots || 0,
      retraits: byKey.get(d.dateKey)?.retraits || 0,
    }));
  }, [transactions]);

  const channelChartData = useMemo(() => {
    let saspay = 0;
    let agent = 0;
    let system = 0;
    for (const tx of transactions) {
      if (tx.status !== 'completed') continue;
      if (tx.provider === 'saspay') saspay += Number(tx.amountXof || 0);
      else if (tx.provider === 'agent') agent += Number(tx.amountXof || 0);
      else system += Number(tx.amountXof || 0);
    }
    return [
      { canal: 'SasPay', volume: saspay },
      { canal: 'Agents', volume: agent },
      { canal: 'Système', volume: system },
    ];
  }, [transactions]);

  const netMarginXof = (stats?.totalDepositedXof ?? 0) - (stats?.totalWithdrawnXof ?? 0);

  const handleExportUsersCsv = () => {
    exportCsvFile(
      'utilisateurs-ronde-des-fruits.csv',
      [
        'ID Joueur',
        'UID',
        'Nom',
        'Email',
        'Email secours',
        'Pays',
        'Devise',
        'Rôle',
        'Solde XOF',
        'Dépôts XOF',
        'Retraits XOF',
        'Inscrit le',
        'Dernier changement MDP',
        'Demande réinit. MDP',
      ],
      filteredUsers.map((u) => [
        u.playerId || '',
        u.uid,
        u.displayName || '',
        u.email || '',
        u.recoveryEmail || '',
        u.country || '',
        u.currency || 'XOF',
        u.role,
        u.balanceXof ?? 0,
        u.totalDepositedXof ?? 0,
        u.totalWithdrawnXof ?? 0,
        u.createdAt ? formatIsoDate(u.createdAt) : '',
        typeof u.lastPasswordChangeAt === 'string' ? formatIsoDate(u.lastPasswordChangeAt) : '',
        u.passwordResetRequested ? 'Oui' : 'Non',
      ])
    );
  };

  const handleExportAgentsCsv = () => {
    exportCsvFile(
      'agents-ronde-des-fruits.csv',
      ['UID', 'Nom', 'Zone', 'Réseaux', 'Actif', 'Commission %', 'Float XOF', 'Commissions cumulées XOF'],
      agentUsers.map((ag) => {
        const listing = agentsMap.get(ag.uid);
        return [
          ag.uid,
          ag.displayName || '',
          listing?.zone || '',
          listing?.networks || '',
          listing?.active ? 'Oui' : 'Non',
          listing?.commissionPercent ?? Math.round((ag.agentCommissionRate ?? 0.02) * 100),
          ag.agentFloatXof ?? 0,
          ag.agentCommissionBalanceXof ?? 0,
        ];
      })
    );
  };

  const handleExportTransactionsCsv = () => {
    exportCsvFile(
      'transactions-ronde-des-fruits.csv',
      ['Réf Tx', 'Réf Fournisseur', 'Type', 'Canal', 'Réseau', 'Compte', 'Montant XOF', 'Frais XOF', 'Statut', 'Date'],
      filteredTxs.map((t) => [
        t.txId,
        t.providerRef || '',
        t.type,
        t.provider,
        t.network || '',
        t.userLabel || '',
        t.amountXof,
        t.feeXof ?? 0,
        t.status,
        t.createdAt || '',
      ])
    );
  };

  const navItems: { id: AdminSection; label: string; icon: React.ComponentType<{ className?: string }>; count?: number }[] = [
    { id: 'overview', label: 'Pilotage', icon: LayoutDashboard },
    { id: 'users', label: 'Utilisateurs', icon: Users, count: stats?.totalUsers },
    { id: 'agents', label: 'Agents & Float', icon: Store, count: stats?.totalAgents },
    { id: 'transactions', label: 'Transactions', icon: ListOrdered, count: stats?.pendingTransactions },
    { id: 'saspay', label: 'SasPay & Webhooks', icon: CreditCard },
    { id: 'audit', label: 'Journal d’audit', icon: FileText, count: auditLogs.length },
    { id: 'settings', label: 'Paramètres', icon: Settings },
    { id: 'system', label: 'Système & Règles', icon: Shield },
  ];

  return (
    <div className="min-h-dvh w-full bg-[#080C16] text-[#F4F1EA] flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex w-64 shrink-0 flex-col border-r border-white/[0.08] bg-[#0B1120]">
        <div className="flex h-16 items-center px-6 border-b border-white/[0.08]">
          <span className="font-display text-lg font-bold tracking-tight text-[#E2B857] whitespace-nowrap">
            BETCASHIN
          </span>
        </div>

        <nav aria-label="Navigation administration" className="flex-1 p-4 space-y-1">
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
                  <span
                    className={`font-mono text-xs tabular-nums ${
                      item.id === 'transactions' ? 'text-amber-400' : 'text-[#F4F1EA]/40'
                    }`}
                  >
                    {item.count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="border-t border-white/[0.08] p-4 space-y-3">
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-[#F4F1EA]">{profile.displayName || 'Admin'}</p>
            <p className="truncate text-xs text-[#F4F1EA]/50">{profile.email}</p>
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
                className="flex h-9 w-9 items-center justify-center rounded-lg text-[#F4F1EA]/70 hover:bg-white/[0.06]"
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
                  </button>
                );
              })}
            </nav>
            <div className="border-t border-white/[0.08] p-4">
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
              className="lg:hidden flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-white/[0.1] bg-[#0F1626] text-[#F4F1EA]/85"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="flex items-center gap-2 text-sm truncate">
              <span className="text-[#F4F1EA]/50 hidden sm:inline">Administration</span>
              <span className="text-[#F4F1EA]/25 hidden sm:inline">/</span>
              <span className="font-semibold text-[#F4F1EA] truncate">{SECTION_LABELS[section]}</span>
            </div>
          </div>

          <button
            type="button"
            disabled={loading}
            onClick={() => void loadAll()}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#0F1626] px-3 text-xs font-medium text-[#F4F1EA]/85 hover:border-[#E2B857]/50 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>Actualiser</span>
          </button>
        </header>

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
                aria-label="Fermer"
                onClick={() => setFeedback(null)}
                className="text-current/70 hover:text-current cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          )}

          {/* OVERVIEW */}
          {section === 'overview' && (
            <div className="space-y-6">
              <div>
                <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#F4F1EA]">
                  Console d’administration
                </h1>
                <p className="mt-1 text-sm text-[#F4F1EA]/60">
                  Supervision globale des joueurs, agents, liquidités et flux SasPay. Les jeux sont désactivés sur ce compte.
                </p>
              </div>

              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
                <div className="rounded-xl border border-white/[0.08] bg-[#0F1626] p-4">
                  <p className="text-xs text-[#F4F1EA]/55">Soldes joueurs</p>
                  <p className="mt-2 font-mono text-xl font-bold tabular-nums text-[#E2B857]">
                    {(stats?.totalPlayerBalancesXof ?? 0).toLocaleString('fr-FR')}
                    <span className="ml-1 text-xs font-sans font-medium text-[#F4F1EA]/55">XOF</span>
                  </p>
                </div>
                <div className="rounded-xl border border-white/[0.08] bg-[#0F1626] p-4">
                  <p className="text-xs text-[#F4F1EA]/55">Float total agents</p>
                  <p className="mt-2 font-mono text-xl font-bold tabular-nums text-[#F4F1EA]">
                    {(stats?.totalAgentFloatXof ?? 0).toLocaleString('fr-FR')}
                    <span className="ml-1 text-xs font-sans font-medium text-[#F4F1EA]/55">XOF</span>
                  </p>
                </div>
                <div className="rounded-xl border border-white/[0.08] bg-[#0F1626] p-4">
                  <p className="text-xs text-[#F4F1EA]/55">Dépôts cumulés</p>
                  <p className="mt-2 font-mono text-xl font-bold tabular-nums text-emerald-400">
                    {(stats?.totalDepositedXof ?? 0).toLocaleString('fr-FR')}
                    <span className="ml-1 text-xs font-sans font-medium text-[#F4F1EA]/55">XOF</span>
                  </p>
                </div>
                <div className="rounded-xl border border-white/[0.08] bg-[#0F1626] p-4">
                  <p className="text-xs text-[#F4F1EA]/55">Retraits cumulés</p>
                  <p className="mt-2 font-mono text-xl font-bold tabular-nums text-rose-300">
                    {(stats?.totalWithdrawnXof ?? 0).toLocaleString('fr-FR')}
                    <span className="ml-1 text-xs font-sans font-medium text-[#F4F1EA]/55">XOF</span>
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-x-6 gap-y-2 border-y border-white/[0.08] py-3.5 text-sm text-[#F4F1EA]/70 tabular-nums">
                <span><strong className="font-mono text-[#F4F1EA]">{stats?.totalPlayers ?? 0}</strong> joueurs</span>
                <span><strong className="font-mono text-[#F4F1EA]">{stats?.activeAgents ?? 0}/{stats?.totalAgents ?? 0}</strong> agents actifs</span>
                <span><strong className="font-mono text-amber-400">{stats?.pendingTransactions ?? 0}</strong> en attente</span>
                <span><strong className="font-mono text-[#F4F1EA]">{(stats?.totalAffiliateBalanceXof ?? 0).toLocaleString('fr-FR')} XOF</strong> affiliation</span>
                <span><strong className={`font-mono ${netMarginXof >= 0 ? 'text-emerald-400' : 'text-rose-300'}`}>{netMarginXof >= 0 ? '+' : ''}{netMarginXof.toLocaleString('fr-FR')} XOF</strong> marge nette</span>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                <section className="lg:col-span-2 rounded-xl border border-white/[0.08] bg-[#0F1626] p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="font-display text-base font-semibold text-[#F4F1EA]">
                      Dépôts vs Retraits (14 jours)
                    </h2>
                    <span className="font-mono text-[11px] text-[#F4F1EA]/45">XOF validés</span>
                  </div>
                  <div className="h-56 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={dailyChartData} margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
                        <CartesianGrid stroke="rgba(255,255,255,0.06)" vertical={false} />
                        <XAxis dataKey="label" tick={{ fill: 'rgba(244,241,234,0.45)', fontSize: 11 }} axisLine={false} tickLine={false} />
                        <YAxis tick={{ fill: 'rgba(244,241,234,0.45)', fontSize: 11 }} axisLine={false} tickLine={false} width={52} />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: '#080C16',
                            border: '1px solid rgba(255,255,255,0.12)',
                            borderRadius: 10,
                            fontSize: 12,
                            color: '#F4F1EA',
                          }}
                        />
                        <Area type="monotone" dataKey="depots" name="Dépôts" stroke="#34d399" fill="rgba(52,211,153,0.16)" strokeWidth={2} />
                        <Area type="monotone" dataKey="retraits" name="Retraits" stroke="#E2B857" fill="rgba(226,184,87,0.14)" strokeWidth={2} />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                </section>

                <section className="rounded-xl border border-white/[0.08] bg-[#0F1626] p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="font-display text-base font-semibold text-[#F4F1EA]">
                      Répartition par canal
                    </h2>
                    <span className="font-mono text-[11px] text-[#F4F1EA]/45">Volume</span>
                  </div>
                  <div className="h-56 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={channelChartData} margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
                        <CartesianGrid stroke="rgba(255,255,255,0.06)" vertical={false} />
                        <XAxis dataKey="canal" tick={{ fill: 'rgba(244,241,234,0.55)', fontSize: 11 }} axisLine={false} tickLine={false} />
                        <YAxis tick={{ fill: 'rgba(244,241,234,0.45)', fontSize: 11 }} axisLine={false} tickLine={false} width={52} />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: '#080C16',
                            border: '1px solid rgba(255,255,255,0.12)',
                            borderRadius: 10,
                            fontSize: 12,
                            color: '#F4F1EA',
                          }}
                        />
                        <Bar dataKey="volume" name="Volume XOF" fill="#E2B857" radius={[6, 6, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </section>
              </div>

              <section className="space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-lg font-semibold text-[#F4F1EA]">Dernières opérations</h2>
                  <button
                    type="button"
                    onClick={() => setSection('transactions')}
                    className="text-xs font-medium text-[#E2B857] hover:underline cursor-pointer"
                  >
                    Voir tout le journal
                  </button>
                </div>
                <div className="overflow-x-auto rounded-xl border border-white/[0.08] bg-[#0F1626]">
                  <table className="w-full text-left border-collapse min-w-[680px]">
                    <thead>
                      <tr className="border-b border-white/[0.08] text-xs font-medium text-[#F4F1EA]/55">
                        <th className="py-3 px-4">Référence</th>
                        <th className="py-3 px-4">Type</th>
                        <th className="py-3 px-4">Compte</th>
                        <th className="py-3 px-4">Statut</th>
                        <th className="py-3 px-4">Date</th>
                        <th className="py-3 px-4 text-right">Montant</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.06] text-sm">
                      {transactions.slice(0, 8).length === 0 ? (
                        <tr>
                          <td colSpan={6} className="py-8 text-center text-[#F4F1EA]/55">
                            Aucune transaction enregistrée.
                          </td>
                        </tr>
                      ) : (
                        transactions.slice(0, 8).map((tx) => {
                          const s = STATUS_META[tx.status] || { label: tx.status, colorClass: 'text-[#F4F1EA]/60' };
                          return (
                            <tr key={tx.txId} className="hover:bg-white/[0.02]">
                              <td className="py-2.5 px-4 font-mono text-xs text-[#F4F1EA]/75">{tx.txId}</td>
                              <td className="py-2.5 px-4">{TX_LABELS[tx.type] || tx.type}</td>
                              <td className="py-2.5 px-4 text-[#F4F1EA]/80">{tx.userLabel || '—'}</td>
                              <td className={`py-2.5 px-4 text-xs font-medium ${s.colorClass}`}>{s.label}</td>
                              <td className="py-2.5 px-4 font-mono text-xs text-[#F4F1EA]/55 tabular-nums">{formatIsoDate(tx.createdAt)}</td>
                              <td className="py-2.5 px-4 text-right font-mono font-semibold tabular-nums text-[#E2B857]">
                                {tx.amountXof.toLocaleString('fr-FR')} XOF
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>
          )}

          {/* USERS */}
          {section === 'users' && (
            <div className="space-y-4">
              <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
                <h1 className="font-display text-2xl font-bold text-[#F4F1EA]">Utilisateurs & Soldes</h1>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[#F4F1EA]/40" />
                    <input
                      type="search"
                      value={userSearch}
                      onChange={(e) => setUserSearch(e.target.value)}
                      placeholder="Nom, email, UID…"
                      className="h-9 w-56 rounded-lg border border-white/[0.1] bg-[#0F1626] pl-9 pr-3 text-xs text-[#F4F1EA] placeholder:text-[#F4F1EA]/35"
                    />
                  </div>
                  <div className="inline-flex items-center gap-1 rounded-lg border border-white/[0.08] bg-[#0F1626] p-1">
                    {(['all', 'player', 'agent', 'admin'] as const).map((r) => (
                      <button
                        key={r}
                        type="button"
                        onClick={() => setRoleFilter(r)}
                        className={`min-h-[28px] rounded-md px-2.5 text-xs font-medium cursor-pointer ${
                          roleFilter === r ? 'bg-[#E2B857] text-[#080C16] font-bold' : 'text-[#F4F1EA]/70 hover:text-[#F4F1EA]'
                        }`}
                      >
                        {r === 'all' ? 'Tous' : ROLE_LABEL[r]}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={handleExportUsersCsv}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#0F1626] px-3 text-xs font-medium text-[#E2B857] hover:border-[#E2B857]/50 cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>CSV</span>
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto rounded-xl border border-white/[0.08] bg-[#0F1626]">
                <table className="w-full text-left border-collapse min-w-[900px]">
                  <thead>
                    <tr className="border-b border-white/[0.08] text-xs font-medium text-[#F4F1EA]/55">
                      <th className="py-3 px-4">ID</th>
                      <th className="py-3 px-4">Compte</th>
                      <th className="py-3 px-4">Pays</th>
                      <th className="py-3 px-4">Rôle</th>
                      <th className="py-3 px-4 text-right">Solde XOF</th>
                      <th className="py-3 px-4">Inscrit le</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06] text-sm">
                    {filteredUsers.map((u) => (
                      <tr key={u.uid} className="hover:bg-white/[0.02]">
                        <td className="py-2.5 px-4 font-mono text-sm font-bold text-[#E2B857] whitespace-nowrap">
                          {u.playerId || '—'}
                        </td>
                        <td className="py-2.5 px-4">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="font-medium text-[#F4F1EA]">{u.displayName || 'Sans nom'}</p>
                            {u.passwordResetRequested && (
                              <span className="text-[11px] font-semibold text-amber-300">
                                · Demande MDP
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-[#F4F1EA]/50">
                            {u.email}
                            {u.recoveryEmail ? ` · secours : ${u.recoveryEmail}` : ''}
                          </p>
                        </td>
                        <td className="py-2.5 px-4 text-xs font-mono text-[#F4F1EA]/65 whitespace-nowrap">
                          {u.country || '—'} · {u.currency || 'XOF'}
                        </td>
                        <td className="py-2.5 px-4 text-xs text-[#F4F1EA]/80">
                          {ROLE_LABEL[u.role] || u.role}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#E2B857]">
                          {Number(u.balanceXof || 0).toLocaleString('fr-FR')}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-xs text-[#F4F1EA]/55 whitespace-nowrap tabular-nums">
                          {formatIsoDate(u.createdAt)}
                        </td>
                        <td className="py-2.5 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            {u.role !== 'admin' && (
                              <button
                                type="button"
                                onClick={() => {
                                  setResetTarget(u);
                                  setResetResult(null);
                                  setCopiedTempPw(false);
                                }}
                                className="inline-flex min-h-[30px] items-center gap-1 rounded-md border border-white/[0.12] bg-[#151F33] px-2.5 text-xs font-medium text-[#E2B857] hover:border-[#E2B857]/50 cursor-pointer"
                              >
                                <KeyRound className="h-3 w-3" aria-hidden="true" />
                                <span>MDP</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setAdjustTarget(u);
                                setAdjustDelta('');
                                setAdjustReason('');
                              }}
                              className="inline-flex min-h-[30px] items-center rounded-md border border-white/[0.12] bg-[#151F33] px-2.5 text-xs font-medium text-[#F4F1EA]/85 hover:border-[#E2B857]/50 cursor-pointer"
                            >
                              Solde
                            </button>
                            {u.role === 'player' && (
                              <button
                                type="button"
                                onClick={() => setPromoteTarget(u)}
                                className="inline-flex min-h-[30px] items-center rounded-md bg-[#E2B857] px-2.5 text-xs font-bold text-[#080C16] hover:bg-[#ECC86E] cursor-pointer"
                              >
                                Agent
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                    {filteredUsers.length === 0 && (
                      <tr>
                        <td colSpan={7} className="py-8 text-center text-[#F4F1EA]/55">
                          Aucun utilisateur ne correspond.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* AGENTS */}
          {section === 'agents' && (
            <div className="space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div>
                  <h1 className="font-display text-2xl font-bold text-[#F4F1EA]">Agents & Float</h1>
                  <p className="text-sm text-[#F4F1EA]/60">
                    Rechargez la liquidité (float), ajustez les commissions et gérez la disponibilité des points de vente.
                  </p>
                </div>
                {agentUsers.length > 0 && (
                  <button
                    type="button"
                    onClick={handleExportAgentsCsv}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#0F1626] px-3 text-xs font-medium text-[#E2B857] hover:border-[#E2B857]/50 self-start cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Export CSV</span>
                  </button>
                )}
              </div>

              {agentUsers.length === 0 ? (
                <div className="rounded-xl border border-white/[0.08] bg-[#0F1626] p-8 text-center space-y-2">
                  <p className="text-sm text-[#F4F1EA]/80">Aucun agent actif pour le moment.</p>
                  <button
                    type="button"
                    onClick={() => setSection('users')}
                    className="inline-flex min-h-[36px] items-center rounded-lg bg-[#E2B857] px-4 text-xs font-bold text-[#080C16] cursor-pointer"
                  >
                    Promouvoir un utilisateur en agent
                  </button>
                </div>
              ) : (
                <div className="space-y-3">
                  {agentUsers.map((ag) => {
                    const listing = agentsMap.get(ag.uid);
                    const isBusy = busyKey?.endsWith(ag.uid);
                    return (
                      <div
                        key={ag.uid}
                        className="flex flex-col gap-4 rounded-xl border border-white/[0.08] bg-[#0F1626] p-5 md:flex-row md:items-center md:justify-between"
                      >
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-x-2 text-sm">
                            <strong className="font-semibold text-[#F4F1EA]">{ag.displayName || ag.email}</strong>
                            <span className="text-[#F4F1EA]/25">·</span>
                            <span className={listing?.active ? 'text-xs font-medium text-emerald-400' : 'text-xs font-medium text-[#F4F1EA]/50'}>
                              {listing?.active ? 'Actif' : 'En pause'}
                            </span>
                            <span className="text-[#F4F1EA]/25">·</span>
                            <span className="text-xs text-[#F4F1EA]/65">
                              {listing?.zone || 'Zone non définie'}
                            </span>
                          </div>
                          <p className="text-xs text-[#F4F1EA]/50">
                            {listing?.networks || 'Mobile Money'} · Commission {listing?.commissionPercent ?? Math.round((ag.agentCommissionRate ?? 0.02) * 100)}%
                          </p>
                          <p className="font-mono text-xs tabular-nums text-[#F4F1EA]/70">
                            Float : <strong className="text-[#E2B857]">{Number(ag.agentFloatXof || 0).toLocaleString('fr-FR')} XOF</strong>
                            <span className="mx-2 text-[#F4F1EA]/25">·</span>
                            Commissions : {Number(ag.agentCommissionBalanceXof || 0).toLocaleString('fr-FR')} XOF
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleTopUp(ag.uid, ag.displayName || 'Agent', 25000)}
                            className="inline-flex min-h-[36px] items-center rounded-lg bg-[#E2B857] px-3 text-xs font-bold text-[#080C16] hover:bg-[#ECC86E] disabled:opacity-50 whitespace-nowrap cursor-pointer"
                          >
                            +25 000 XOF
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleTopUp(ag.uid, ag.displayName || 'Agent', 100000)}
                            className="inline-flex min-h-[36px] items-center rounded-lg border border-white/[0.12] bg-[#151F33] px-3 text-xs font-medium text-[#E2B857] hover:border-[#E2B857]/50 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                          >
                            +100 000 XOF
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditAgentTarget({ user: ag, listing });
                              setEditZone(listing?.zone || 'Ouagadougou Centre');
                              setEditNetworks(listing?.networks || 'Orange Money, Moov, Wave');
                              setEditCommPct(String(listing?.commissionPercent ?? 2));
                              setEditActive(listing?.active ?? true);
                            }}
                            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#151F33] px-3 text-xs font-medium text-[#F4F1EA]/85 hover:border-[#E2B857]/50 whitespace-nowrap cursor-pointer"
                          >
                            <SlidersHorizontal className="h-3.5 w-3.5" />
                            <span>Modifier</span>
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleDemote(ag.uid, ag.displayName || 'Agent')}
                            className="inline-flex min-h-[36px] items-center rounded-lg border border-white/[0.12] bg-[#080C16] px-3 text-xs font-medium text-rose-300 hover:border-rose-400/50 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                          >
                            Rétrograder
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* TRANSACTIONS */}
          {section === 'transactions' && (
            <div className="space-y-4">
              <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
                <h1 className="font-display text-2xl font-bold text-[#F4F1EA]">Transactions globales</h1>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[#F4F1EA]/40" />
                    <input
                      type="search"
                      value={txSearch}
                      onChange={(e) => setTxSearch(e.target.value)}
                      placeholder="Référence, joueur, SasPay…"
                      className="h-9 w-56 rounded-lg border border-white/[0.1] bg-[#0F1626] pl-9 pr-3 text-xs text-[#F4F1EA] placeholder:text-[#F4F1EA]/35"
                    />
                  </div>
                  <div className="inline-flex items-center gap-1 rounded-lg border border-white/[0.08] bg-[#0F1626] p-1">
                    {(
                      [
                        ['all', 'Toutes'],
                        ['pending', 'En attente'],
                        ['completed', 'Validées'],
                        ['failed', 'Échouées'],
                        ['cancelled', 'Annulées'],
                      ] as const
                    ).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setTxStatusFilter(id)}
                        className={`min-h-[28px] rounded-md px-2.5 text-xs font-medium cursor-pointer ${
                          txStatusFilter === id ? 'bg-[#E2B857] text-[#080C16] font-bold' : 'text-[#F4F1EA]/70 hover:text-[#F4F1EA]'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={handleExportTransactionsCsv}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#0F1626] px-3 text-xs font-medium text-[#E2B857] hover:border-[#E2B857]/50 cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>CSV</span>
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto rounded-xl border border-white/[0.08] bg-[#0F1626]">
                <table className="w-full text-left border-collapse min-w-[820px]">
                  <thead>
                    <tr className="border-b border-white/[0.08] text-xs font-medium text-[#F4F1EA]/55">
                      <th className="py-3 px-4">Référence</th>
                      <th className="py-3 px-4">Type / Canal</th>
                      <th className="py-3 px-4">Compte</th>
                      <th className="py-3 px-4">Statut</th>
                      <th className="py-3 px-4">Date</th>
                      <th className="py-3 px-4 text-right">Montant</th>
                      <th className="py-3 px-4 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06] text-sm">
                    {filteredTxs.map((tx) => {
                      const s = STATUS_META[tx.status] || { label: tx.status, colorClass: 'text-[#F4F1EA]/60' };
                      const canApproveHeld =
                        tx.type === 'withdraw_saspay' &&
                        tx.status === 'pending' &&
                        Boolean(tx.requiresAdminApproval);
                      const canCancel =
                        (tx.type === 'deposit_agent' ||
                          tx.type === 'withdraw_agent' ||
                          canApproveHeld) &&
                        (tx.status === 'pending' || tx.status === 'awaiting_otp');
                      return (
                        <tr key={tx.txId} className="hover:bg-white/[0.02]">
                          <td className="py-2.5 px-4 font-mono text-xs">
                            <p className="text-[#F4F1EA]/85">{tx.txId}</p>
                            {tx.providerRef && tx.providerRef !== tx.txId && (
                              <p className="text-[#F4F1EA]/40 truncate max-w-[180px]">{tx.providerRef}</p>
                            )}
                          </td>
                          <td className="py-2.5 px-4">
                            <p className="text-[#F4F1EA]">{TX_LABELS[tx.type] || tx.type}</p>
                            <p className="text-xs text-[#F4F1EA]/45">
                              {tx.provider}
                              {tx.network ? ` · ${tx.network}` : ''}
                              {canApproveHeld ? ' · Validation requise' : ''}
                            </p>
                          </td>
                          <td className="py-2.5 px-4 text-[#F4F1EA]/80">{tx.userLabel || '—'}</td>
                          <td className={`py-2.5 px-4 text-xs font-medium ${s.colorClass}`}>{s.label}</td>
                          <td className="py-2.5 px-4 font-mono text-xs text-[#F4F1EA]/55 tabular-nums">{formatIsoDate(tx.createdAt)}</td>
                          <td className="py-2.5 px-4 text-right font-mono font-semibold tabular-nums text-[#E2B857]">
                            {tx.amountXof.toLocaleString('fr-FR')} XOF
                          </td>
                          <td className="py-2.5 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              {canApproveHeld && (
                                <button
                                  type="button"
                                  disabled={busyKey === `approve-${tx.txId}`}
                                  onClick={() => void handleApproveHeldPayout(tx)}
                                  className="inline-flex min-h-[28px] items-center gap-1 rounded-md bg-[#E2B857] px-2.5 text-xs font-bold text-[#080C16] hover:bg-[#ECC86E] disabled:opacity-50 cursor-pointer"
                                >
                                  <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                                  <span>Approuver</span>
                                </button>
                              )}
                              {canCancel ? (
                                <button
                                  type="button"
                                  disabled={busyKey === `cancel-${tx.txId}`}
                                  onClick={() => void handleCancelTx(tx)}
                                  className="inline-flex min-h-[28px] items-center rounded-md border border-white/[0.12] px-2.5 text-xs text-rose-300 hover:border-rose-400/50 cursor-pointer"
                                >
                                  {canApproveHeld ? 'Refuser' : 'Annuler'}
                                </button>
                              ) : (
                                !canApproveHeld && <span className="text-xs text-[#F4F1EA]/25">—</span>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                    {filteredTxs.length === 0 && (
                      <tr>
                        <td colSpan={7} className="py-8 text-center text-[#F4F1EA]/55">
                          Aucune transaction trouvée.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* SASPAY & WEBHOOKS */}
          {section === 'saspay' && (
            <div className="space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div>
                  <h1 className="font-display text-2xl font-bold text-[#F4F1EA]">SasPay & Webhooks</h1>
                  <p className="text-sm text-[#F4F1EA]/60">
                    Diagnostic de la clé API, IP sortante à whitelister pour les retraits, vérification manuelle et événements webhooks signés.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={diagLoading}
                  onClick={() => void runDiagnostics()}
                  className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-[#E2B857] px-4 text-xs font-bold text-[#080C16] hover:bg-[#ECC86E] disabled:opacity-50 whitespace-nowrap self-start cursor-pointer"
                >
                  <Activity className="h-4 w-4" aria-hidden="true" />
                  <span>{diagLoading ? 'Test en cours…' : 'Tester SasPay'}</span>
                </button>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <section className="rounded-xl border border-white/[0.08] bg-[#0F1626] p-5 space-y-3">
                  <h2 className="font-display text-base font-semibold text-[#F4F1EA]">État de la connexion</h2>
                  {!diagnostics ? (
                    <p className="text-sm text-[#F4F1EA]/55">
                      Cliquez sur <strong>Tester SasPay</strong> pour vérifier la clé API, l’URL active et récupérer l’IP sortante du serveur.
                    </p>
                  ) : (
                    <dl className="divide-y divide-white/[0.06] text-xs font-mono">
                      <div className="flex justify-between gap-4 py-2">
                        <dt className="text-[#F4F1EA]/55 font-sans">Clé API</dt>
                        <dd className={diagnostics.ratesOk ? 'text-emerald-400' : 'text-amber-400'}>
                          {diagnostics.configured ? `${diagnostics.keyFormat} (${diagnostics.keyLength ?? 0} car.) · ${diagnostics.mode}` : 'Absente'}
                        </dd>
                      </div>
                      <div className="flex justify-between gap-4 py-2">
                        <dt className="text-[#F4F1EA]/55 font-sans">Secret webhook</dt>
                        <dd className={diagnostics.webhookConfigured ? 'text-emerald-400' : 'text-rose-400'}>
                          {diagnostics.webhookConfigured ? 'Configuré' : 'Absent'}
                        </dd>
                      </div>
                      <div className="flex justify-between gap-4 py-2">
                        <dt className="text-[#F4F1EA]/55 font-sans">API /countries/</dt>
                        <dd className={diagnostics.countriesOk ? 'text-emerald-400' : 'text-rose-400'}>
                          {diagnostics.countriesOk ? 'OK' : 'Échec'}
                        </dd>
                      </div>
                      <div className="flex justify-between gap-4 py-2">
                        <dt className="text-[#F4F1EA]/55 font-sans">API /pricing/my-rates/</dt>
                        <dd className={`text-right ${diagnostics.ratesOk ? 'text-emerald-400' : 'text-rose-400'}`}>
                          {diagnostics.ratesOk ? 'OK' : diagnostics.ratesError || 'Échec'}
                        </dd>
                      </div>
                      <div className="flex justify-between gap-4 py-2">
                        <dt className="text-[#F4F1EA]/55 font-sans">URL active</dt>
                        <dd className="text-[#F4F1EA]/85 truncate">{diagnostics.baseUrl}</dd>
                      </div>
                      <div className="flex items-center justify-between gap-4 py-2">
                        <dt className="text-[#F4F1EA]/55 font-sans">IP sortante (whitelist)</dt>
                        <dd className="flex items-center gap-2 text-[#E2B857]">
                          <span className="select-all">{diagnostics.outboundIp || 'Indisponible'}</span>
                          {diagnostics.outboundIp && (
                            <button
                              type="button"
                              aria-label="Copier l’IP sortante"
                              onClick={() => void handleCopyIp(diagnostics.outboundIp!)}
                              className="cursor-pointer"
                            >
                              {copiedIp ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                            </button>
                          )}
                        </dd>
                      </div>
                    </dl>
                  )}
                </section>

                <section className="rounded-xl border border-white/[0.08] bg-[#0F1626] p-5 space-y-4">
                  <h2 className="font-display text-base font-semibold text-[#F4F1EA]">Vérifier une référence</h2>
                  <form onSubmit={(e) => void handleManualVerify(e)} className="space-y-3">
                    <div className="inline-flex items-center gap-1 rounded-lg border border-white/[0.08] bg-[#080C16] p-1">
                      <button
                        type="button"
                        onClick={() => setVerifyKind('payment')}
                        className={`min-h-[30px] rounded-md px-3 text-xs font-medium cursor-pointer ${
                          verifyKind === 'payment' ? 'bg-[#E2B857] text-[#080C16] font-bold' : 'text-[#F4F1EA]/70'
                        }`}
                      >
                        Paiement
                      </button>
                      <button
                        type="button"
                        onClick={() => setVerifyKind('payout')}
                        className={`min-h-[30px] rounded-md px-3 text-xs font-medium cursor-pointer ${
                          verifyKind === 'payout' ? 'bg-[#E2B857] text-[#080C16] font-bold' : 'text-[#F4F1EA]/70'
                        }`}
                      >
                        Retrait
                      </button>
                    </div>
                    <input
                      type="text"
                      value={verifyRef}
                      onChange={(e) => setVerifyRef(e.target.value)}
                      placeholder="UUID paiement ou retrait SasPay…"
                      className="h-10 w-full rounded-lg border border-white/[0.12] bg-[#080C16] px-3 font-mono text-xs text-[#F4F1EA] placeholder:text-[#F4F1EA]/30"
                    />
                    <button
                      type="submit"
                      disabled={busyKey === 'verify-ref' || !verifyRef.trim()}
                      className="inline-flex min-h-[38px] items-center rounded-lg border border-[#E2B857]/50 bg-[#151F33] px-4 text-xs font-semibold text-[#E2B857] hover:bg-[#1B2844] disabled:opacity-45 cursor-pointer"
                    >
                      {busyKey === 'verify-ref' ? 'Vérification…' : 'Vérifier le statut'}
                    </button>
                  </form>
                </section>
              </div>

              <section className="space-y-3">
                <h2 className="font-display text-lg font-semibold text-[#F4F1EA]">
                  Webhooks vérifiés ({webhooks.length})
                </h2>
                <div className="overflow-x-auto rounded-xl border border-white/[0.08] bg-[#0F1626]">
                  <table className="w-full text-left border-collapse min-w-[560px]">
                    <thead>
                      <tr className="border-b border-white/[0.08] text-xs font-medium text-[#F4F1EA]/55">
                        <th className="py-3 px-4">Événement</th>
                        <th className="py-3 px-4">Référence</th>
                        <th className="py-3 px-4">Statut</th>
                        <th className="py-3 px-4 text-right">Reçu le</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.06] text-xs font-mono">
                      {webhooks.length === 0 ? (
                        <tr>
                          <td colSpan={4} className="py-8 text-center font-sans text-sm text-[#F4F1EA]/50">
                            Aucun webhook reçu pour cette session serveur.
                          </td>
                        </tr>
                      ) : (
                        webhooks.map((w) => (
                          <tr key={w.id}>
                            <td className="py-2.5 px-4 text-[#E2B857]">{w.event}</td>
                            <td className="py-2.5 px-4 text-[#F4F1EA]/75">{w.reference || '—'}</td>
                            <td className="py-2.5 px-4 text-[#F4F1EA]/85">{w.status}</td>
                            <td className="py-2.5 px-4 text-right text-[#F4F1EA]/55 tabular-nums">{formatIsoDate(w.receivedAt)}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>
          )}

          {/* AUDIT LOG */}
          {section === 'audit' && (
            <div className="space-y-4">
              <div>
                <h1 className="font-display text-2xl font-bold text-[#F4F1EA]">Journal d’audit</h1>
                <p className="text-sm text-[#F4F1EA]/60">
                  Trace immuable des actions sensibles (ajustements, promotions, annulations, paramètres, retraits mis en attente).
                </p>
              </div>
              <div className="overflow-x-auto rounded-xl border border-white/[0.08] bg-[#0F1626]">
                <table className="w-full text-left border-collapse min-w-[720px]">
                  <thead>
                    <tr className="border-b border-white/[0.08] text-xs font-medium text-[#F4F1EA]/55">
                      <th className="py-3 px-4">Date</th>
                      <th className="py-3 px-4">Acteur</th>
                      <th className="py-3 px-4">Action</th>
                      <th className="py-3 px-4">Cible</th>
                      <th className="py-3 px-4">Détails</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06] text-xs">
                    {auditLogs.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-10 text-center text-sm text-[#F4F1EA]/50">
                          Aucune entrée d’audit enregistrée pour le moment.
                        </td>
                      </tr>
                    ) : (
                      auditLogs.map((log) => (
                        <tr key={log.logId} className="hover:bg-white/[0.02]">
                          <td className="py-2.5 px-4 font-mono text-[#F4F1EA]/55 whitespace-nowrap">{formatIsoDate(log.createdAt)}</td>
                          <td className="py-2.5 px-4 text-[#F4F1EA]/85">{log.actorEmail || log.actorUid}</td>
                          <td className="py-2.5 px-4 font-mono text-[#E2B857]">{log.action}</td>
                          <td className="py-2.5 px-4 font-mono text-[#F4F1EA]/60">{log.targetId || '—'}</td>
                          <td className="py-2.5 px-4 text-[#F4F1EA]/80">{log.details}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* HOT-RELOADABLE SETTINGS */}
          {section === 'settings' && (
            <div className="max-w-3xl space-y-6">
              <div>
                <h1 className="font-display text-2xl font-bold text-[#F4F1EA]">Paramètres à chaud</h1>
                <p className="text-sm text-[#F4F1EA]/60">
                  Modifiez les limites, commissions et le mode argent réel sans redéployer l’application.
                </p>
              </div>
              {!settingsDraft ? (
                <div className="rounded-xl border border-white/[0.08] bg-[#0F1626] p-8 text-center text-sm text-[#F4F1EA]/55">
                  Chargement des paramètres…
                </div>
              ) : (
                <form onSubmit={(e) => void handleSaveSettings(e)} className="rounded-xl border border-white/[0.08] bg-[#0F1626] p-5 sm:p-6 space-y-5">
                  <div className="flex items-center justify-between gap-4 border-b border-white/[0.08] pb-4">
                    <div>
                      <p className="text-sm font-semibold text-[#F4F1EA]">Arrêt d’urgence argent réel</p>
                      <p className="text-xs text-[#F4F1EA]/55">
                        Désactive instantanément les dépôts, retraits et mises en XOF côté serveur.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setSettingsDraft((s) => (s ? { ...s, realMoneyEnabled: !s.realMoneyEnabled } : s))
                      }
                      className={`min-h-[38px] rounded-lg px-4 text-xs font-bold whitespace-nowrap cursor-pointer ${
                        settingsDraft.realMoneyEnabled
                          ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/30'
                          : 'bg-rose-500/20 text-rose-300 border border-rose-400/30'
                      }`}
                    >
                      {settingsDraft.realMoneyEnabled ? 'Argent réel ACTIF' : 'Argent réel COUPÉ'}
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
                    <div>
                      <label className="block text-[#F4F1EA]/65 mb-1">Dépôt min (XOF)</label>
                      <input
                        type="number"
                        value={settingsDraft.minDepositXof}
                        onChange={(e) => setSettingsDraft({ ...settingsDraft, minDepositXof: Number(e.target.value) })}
                        className="h-10 w-full rounded-lg border border-white/[0.12] bg-[#080C16] px-3 font-mono text-sm text-[#F4F1EA]"
                      />
                    </div>
                    <div>
                      <label className="block text-[#F4F1EA]/65 mb-1">Dépôt max (XOF)</label>
                      <input
                        type="number"
                        value={settingsDraft.maxDepositXof}
                        onChange={(e) => setSettingsDraft({ ...settingsDraft, maxDepositXof: Number(e.target.value) })}
                        className="h-10 w-full rounded-lg border border-white/[0.12] bg-[#080C16] px-3 font-mono text-sm text-[#F4F1EA]"
                      />
                    </div>
                    <div>
                      <label className="block text-[#F4F1EA]/65 mb-1">Plafond dépôt / jour (0 = illimité)</label>
                      <input
                        type="number"
                        min={0}
                        value={settingsDraft.dailyDepositLimitXof}
                        onChange={(e) => setSettingsDraft({ ...settingsDraft, dailyDepositLimitXof: Math.max(0, Number(e.target.value)) })}
                        className="h-10 w-full rounded-lg border border-white/[0.12] bg-[#080C16] px-3 font-mono text-sm text-[#F4F1EA]"
                      />
                    </div>
                    <div>
                      <label className="block text-[#F4F1EA]/65 mb-1">Retrait min (XOF)</label>
                      <input
                        type="number"
                        value={settingsDraft.minWithdrawXof}
                        onChange={(e) => setSettingsDraft({ ...settingsDraft, minWithdrawXof: Number(e.target.value) })}
                        className="h-10 w-full rounded-lg border border-white/[0.12] bg-[#080C16] px-3 font-mono text-sm text-[#F4F1EA]"
                      />
                    </div>
                    <div>
                      <label className="block text-[#F4F1EA]/65 mb-1">Retrait max (XOF)</label>
                      <input
                        type="number"
                        value={settingsDraft.maxWithdrawXof}
                        onChange={(e) => setSettingsDraft({ ...settingsDraft, maxWithdrawXof: Number(e.target.value) })}
                        className="h-10 w-full rounded-lg border border-white/[0.12] bg-[#080C16] px-3 font-mono text-sm text-[#F4F1EA]"
                      />
                    </div>
                    <div>
                      <label className="block text-[#F4F1EA]/65 mb-1">Plafond retrait / jour (0 = illimité)</label>
                      <input
                        type="number"
                        min={0}
                        value={settingsDraft.dailyWithdrawLimitXof}
                        onChange={(e) => setSettingsDraft({ ...settingsDraft, dailyWithdrawLimitXof: Math.max(0, Number(e.target.value)) })}
                        className="h-10 w-full rounded-lg border border-white/[0.12] bg-[#080C16] px-3 font-mono text-sm text-[#F4F1EA]"
                      />
                    </div>
                    <div>
                      <label className="block text-[#F4F1EA]/65 mb-1">Seuil validation manuelle (0 = off)</label>
                      <input
                        type="number"
                        min={0}
                        value={settingsDraft.manualApprovalThresholdXof}
                        onChange={(e) => setSettingsDraft({ ...settingsDraft, manualApprovalThresholdXof: Math.max(0, Number(e.target.value)) })}
                        className="h-10 w-full rounded-lg border border-white/[0.12] bg-[#080C16] px-3 font-mono text-sm text-[#F4F1EA]"
                      />
                    </div>
                    <div>
                      <label className="block text-[#F4F1EA]/65 mb-1">Mise min (XOF)</label>
                      <input
                        type="number"
                        value={settingsDraft.minBetXof}
                        onChange={(e) => setSettingsDraft({ ...settingsDraft, minBetXof: Number(e.target.value) })}
                        className="h-10 w-full rounded-lg border border-white/[0.12] bg-[#080C16] px-3 font-mono text-sm text-[#F4F1EA]"
                      />
                    </div>
                    <div>
                      <label className="block text-[#F4F1EA]/65 mb-1">Mise max (XOF)</label>
                      <input
                        type="number"
                        value={settingsDraft.maxBetXof}
                        onChange={(e) => setSettingsDraft({ ...settingsDraft, maxBetXof: Number(e.target.value) })}
                        className="h-10 w-full rounded-lg border border-white/[0.12] bg-[#080C16] px-3 font-mono text-sm text-[#F4F1EA]"
                      />
                    </div>
                    <div>
                      <label className="block text-[#F4F1EA]/65 mb-1">Commission agent (%)</label>
                      <input
                        type="number"
                        step="0.5"
                        value={settingsDraft.agentCommissionPercent}
                        onChange={(e) => setSettingsDraft({ ...settingsDraft, agentCommissionPercent: Number(e.target.value) })}
                        className="h-10 w-full rounded-lg border border-white/[0.12] bg-[#080C16] px-3 font-mono text-sm text-[#F4F1EA]"
                      />
                    </div>
                    <div>
                      <label className="block text-[#F4F1EA]/65 mb-1">Bonus parrain (XOF)</label>
                      <input
                        type="number"
                        value={settingsDraft.referralSponsorBonusXof}
                        onChange={(e) => setSettingsDraft({ ...settingsDraft, referralSponsorBonusXof: Number(e.target.value) })}
                        className="h-10 w-full rounded-lg border border-white/[0.12] bg-[#080C16] px-3 font-mono text-sm text-[#F4F1EA]"
                      />
                    </div>
                    <div>
                      <label className="block text-[#F4F1EA]/65 mb-1">Commission affiliation (%)</label>
                      <input
                        type="number"
                        step="0.5"
                        value={settingsDraft.referralDepositCommissionPercent}
                        onChange={(e) => setSettingsDraft({ ...settingsDraft, referralDepositCommissionPercent: Number(e.target.value) })}
                        className="h-10 w-full rounded-lg border border-white/[0.12] bg-[#080C16] px-3 font-mono text-sm text-[#F4F1EA]"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.08] pt-4">
                    <span className="text-[11px] text-[#F4F1EA]/45">
                      {settingsDraft.updatedAt
                        ? `Dernière modification : ${formatIsoDate(settingsDraft.updatedAt)}`
                        : 'Valeurs par défaut actives'}
                    </span>
                    <button
                      type="submit"
                      disabled={savingSettings}
                      className="inline-flex min-h-[40px] items-center rounded-lg bg-[#E2B857] px-5 text-xs font-bold text-[#080C16] hover:bg-[#ECC86E] disabled:opacity-50 cursor-pointer"
                    >
                      {savingSettings ? 'Application…' : 'Enregistrer les paramètres'}
                    </button>
                  </div>
                </form>
              )}

              {/* Announcements & Banners CRUD */}
              <section className="rounded-xl border border-white/[0.08] bg-[#0F1626] p-5 sm:p-6 space-y-5">
                <div className="flex items-start justify-between gap-3 border-b border-white/[0.08] pb-4">
                  <div className="flex items-start gap-3">
                    <Megaphone className="h-5 w-5 text-[#E2B857] shrink-0 mt-0.5" aria-hidden="true" />
                    <div>
                      <h2 className="font-display text-lg font-bold text-[#F4F1EA]">
                        Annonces &amp; bannières
                      </h2>
                      <p className="text-xs text-[#F4F1EA]/60">
                        Diffusez un message en direct aux joueurs, aux agents ou à toute la plateforme.
                      </p>
                    </div>
                  </div>
                  <span className="font-mono text-xs text-[#F4F1EA]/50 tabular-nums whitespace-nowrap">
                    {announcementsList.filter((a) => a.active).length} active{announcementsList.filter((a) => a.active).length > 1 ? 's' : ''}
                  </span>
                </div>

                <form onSubmit={(e) => void handleCreateAnnouncement(e)} className="grid grid-cols-1 sm:grid-cols-12 gap-3 text-xs">
                  <div className="sm:col-span-5">
                    <label className="block text-[#F4F1EA]/65 mb-1">Titre</label>
                    <input
                      type="text"
                      required
                      maxLength={80}
                      placeholder="Ex. Bonus du week-end"
                      value={annTitle}
                      onChange={(e) => setAnnTitle(e.target.value)}
                      className="h-10 w-full rounded-lg border border-white/[0.12] bg-[#080C16] px-3 text-sm text-[#F4F1EA] placeholder:text-[#F4F1EA]/35"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-[#F4F1EA]/65 mb-1">Audience</label>
                    <select
                      value={annAudience}
                      onChange={(e) => setAnnAudience(e.target.value as 'all' | 'players' | 'agents')}
                      className="h-10 w-full rounded-lg border border-white/[0.12] bg-[#080C16] px-3 text-sm text-[#F4F1EA]"
                    >
                      <option value="players">Joueurs</option>
                      <option value="agents">Agents</option>
                      <option value="all">Tous</option>
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[#F4F1EA]/65 mb-1">Niveau</label>
                    <select
                      value={annLevel}
                      onChange={(e) => setAnnLevel(e.target.value as 'info' | 'promo' | 'warning')}
                      className="h-10 w-full rounded-lg border border-white/[0.12] bg-[#080C16] px-3 text-sm text-[#F4F1EA]"
                    >
                      <option value="info">Info</option>
                      <option value="promo">Promo</option>
                      <option value="warning">Alerte</option>
                    </select>
                  </div>
                  <div className="sm:col-span-2 flex items-end">
                    <button
                      type="button"
                      onClick={() => setAnnActive((v) => !v)}
                      className={`h-10 w-full rounded-lg border text-xs font-semibold cursor-pointer ${
                        annActive
                          ? 'border-emerald-400/30 bg-emerald-500/15 text-emerald-300'
                          : 'border-white/[0.12] bg-[#080C16] text-[#F4F1EA]/60'
                      }`}
                    >
                      {annActive ? 'Visible' : 'Masquée'}
                    </button>
                  </div>
                  <div className="sm:col-span-9">
                    <label className="block text-[#F4F1EA]/65 mb-1">Message</label>
                    <input
                      type="text"
                      required
                      maxLength={240}
                      placeholder="Texte affiché en bandeau dans l’application…"
                      value={annMessage}
                      onChange={(e) => setAnnMessage(e.target.value)}
                      className="h-10 w-full rounded-lg border border-white/[0.12] bg-[#080C16] px-3 text-sm text-[#F4F1EA] placeholder:text-[#F4F1EA]/35"
                    />
                  </div>
                  <div className="sm:col-span-3 flex items-end">
                    <button
                      type="submit"
                      disabled={annBusy || !annTitle.trim() || !annMessage.trim()}
                      className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-lg bg-[#E2B857] px-4 text-xs font-bold text-[#080C16] hover:bg-[#ECC86E] disabled:opacity-45 whitespace-nowrap cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{annBusy ? 'Publication…' : 'Publier'}</span>
                    </button>
                  </div>
                </form>

                {announcementsList.length === 0 ? (
                  <p className="text-xs text-[#F4F1EA]/45 border-t border-white/[0.08] pt-4">
                    Aucune annonce enregistrée. Créez une bannière ou initialisez les bases depuis Système &amp; Règles.
                  </p>
                ) : (
                  <div className="divide-y divide-white/[0.08] border-t border-white/[0.08]">
                    {announcementsList.map((ann) => {
                      const audienceText =
                        ann.audience === 'all' ? 'Tous' : ann.audience === 'agents' ? 'Agents' : 'Joueurs';
                      const levelColor =
                        ann.level === 'warning'
                          ? 'text-amber-400'
                          : ann.level === 'promo'
                          ? 'text-[#E2B857]'
                          : 'text-sky-300';
                      const isToggling = busyKey === `ann-toggle-${ann.announcementId}`;
                      const isDeleting = busyKey === `ann-del-${ann.announcementId}`;
                      const confirmDelete = pendingDeleteAnnId === ann.announcementId;
                      return (
                        <div
                          key={ann.announcementId}
                          className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 py-3.5"
                        >
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
                              <strong className="font-semibold text-[#F4F1EA]">{ann.title}</strong>
                              <span className="text-[#F4F1EA]/25" aria-hidden="true">·</span>
                              <span className={`text-xs font-medium ${levelColor}`}>{ann.level}</span>
                              <span className="text-[#F4F1EA]/25" aria-hidden="true">·</span>
                              <span className="text-xs text-[#F4F1EA]/55">{audienceText}</span>
                              <span className="text-[#F4F1EA]/25" aria-hidden="true">·</span>
                              <span className={`text-xs font-semibold ${ann.active ? 'text-emerald-400' : 'text-[#F4F1EA]/40'}`}>
                                {ann.active ? 'Active' : 'Masquée'}
                              </span>
                            </div>
                            <p className="text-xs text-[#F4F1EA]/65 break-words">{ann.message}</p>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              disabled={isToggling}
                              onClick={() => void handleToggleAnnouncement(ann)}
                              className="min-h-[34px] rounded-lg border border-white/[0.12] bg-[#080C16] px-3 text-xs font-medium text-[#F4F1EA]/80 hover:border-[#E2B857]/50 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                            >
                              {ann.active ? 'Masquer' : 'Activer'}
                            </button>
                            {confirmDelete ? (
                              <>
                                <button
                                  type="button"
                                  disabled={isDeleting}
                                  onClick={() => void handleDeleteAnnouncement(ann.announcementId)}
                                  className="min-h-[34px] rounded-lg border border-rose-400/40 bg-rose-500/20 px-3 text-xs font-semibold text-rose-200 hover:bg-rose-500/30 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                                >
                                  {isDeleting ? '…' : 'Confirmer'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setPendingDeleteAnnId(null)}
                                  className="min-h-[34px] rounded-lg px-2 text-xs text-[#F4F1EA]/55 hover:text-[#F4F1EA] cursor-pointer"
                                >
                                  Non
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                aria-label={`Supprimer ${ann.title}`}
                                onClick={() => setPendingDeleteAnnId(ann.announcementId)}
                                className="inline-flex h-[34px] w-[34px] items-center justify-center rounded-lg border border-white/[0.1] bg-[#080C16] text-[#F4F1EA]/55 hover:border-rose-400/40 hover:text-rose-300 cursor-pointer"
                              >
                                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            </div>
          )}

          {/* SYSTEM & COMPLIANCE */}
          {section === 'system' && (
            <div className="max-w-5xl space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div>
                  <h1 className="font-display text-2xl font-bold text-[#F4F1EA]">
                    Système, Infrastructure & Conformité
                  </h1>
                  <p className="text-sm text-[#F4F1EA]/60">
                    État en direct de Firebase, SasPay et des verrous de mise en ligne (aucun secret brut exposé).
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={healthLoading}
                    onClick={() => void refreshSystemHealth()}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#0F1626] px-3.5 text-xs font-semibold text-[#F4F1EA] hover:border-[#E2B857]/60 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${healthLoading ? 'animate-spin' : ''}`} aria-hidden="true" />
                    <span>Diagnostic</span>
                  </button>
                  <button
                    type="button"
                    disabled={bootstrapBusy}
                    onClick={() => void handleBootstrapDb()}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-emerald-400/40 bg-[#0F1626] px-3.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/10 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                  >
                    <Database className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{bootstrapBusy ? 'Initialisation…' : 'Initialiser les bases'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={writeTestBusy}
                    onClick={() => void handleWriteTest()}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[#E2B857]/50 bg-[#0F1626] px-3.5 text-xs font-semibold text-[#E2B857] hover:bg-[#151F33] disabled:opacity-50 whitespace-nowrap cursor-pointer"
                  >
                    <Server className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{writeTestBusy ? 'Test…' : 'Tester écriture'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={!systemHealth}
                    onClick={handleExportComplianceReport}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[#E2B857] px-3.5 text-xs font-bold text-[#080C16] hover:bg-[#ECC86E] disabled:opacity-45 whitespace-nowrap cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Rapport JSON</span>
                  </button>
                </div>
              </div>

              {/* Infrastructure Status Grid */}
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                <div className="rounded-xl border border-white/[0.08] bg-[#0F1626] p-5 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-2 text-xs font-semibold text-[#F4F1EA]/70">
                      <Database className="h-4 w-4 text-[#E2B857]" aria-hidden="true" />
                      Firestore Admin
                    </span>
                    <span className={`text-xs font-bold ${systemHealth?.firebase.firestoreOk ? 'text-emerald-400' : 'text-amber-400'}`}>
                      {systemHealth ? (systemHealth.firebase.firestoreOk ? 'En ligne' : 'Erreur') : '—'}
                    </span>
                  </div>
                  <p className="font-mono text-xs text-[#F4F1EA] truncate" title={systemHealth?.firebase.projectId}>
                    Projet : {systemHealth?.firebase.projectId || '…'}
                  </p>
                  <p className="font-mono text-[11px] text-[#F4F1EA]/60 break-all">
                    Base : {systemHealth?.firebase.databaseId || '…'}
                  </p>
                  <p className="font-mono text-[11px] text-[#F4F1EA]/55 tabular-nums">
                    Latence : {systemHealth ? `${systemHealth.firebase.firestoreLatencyMs} ms` : '—'}
                    {systemHealth?.firebase.lastWriteTestAt && ` · Écriture OK`}
                  </p>
                  {systemHealth?.firebase.firestoreError && (
                    <p className="text-[11px] text-rose-300">{systemHealth.firebase.firestoreError}</p>
                  )}
                </div>

                <div className="rounded-xl border border-white/[0.08] bg-[#0F1626] p-5 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-2 text-xs font-semibold text-[#F4F1EA]/70">
                      <Shield className="h-4 w-4 text-[#E2B857]" aria-hidden="true" />
                      Firebase Auth & Accès
                    </span>
                    <span className={`text-xs font-bold ${systemHealth?.firebase.authOk ? 'text-emerald-400' : 'text-amber-400'}`}>
                      {systemHealth ? (systemHealth.firebase.authOk ? 'En ligne' : 'Erreur') : '—'}
                    </span>
                  </div>
                  <p className="text-xs text-[#F4F1EA]">
                    Mode :{' '}
                    <span className="font-mono text-[#E2B857]">
                      {systemHealth?.firebase.credentialsSource === 'service_account_json'
                        ? 'JSON intégré'
                        : systemHealth?.firebase.credentialsSource === 'service_account_file'
                        ? 'Fichier SA'
                        : 'ADC / Workload'}
                    </span>
                  </p>
                  <p className="text-[11px] text-[#F4F1EA]/60">
                    Variable GOOGLE_APPLICATION_CREDENTIALS :{' '}
                    {systemHealth?.firebase.credentialsConfigured ? 'Configurée' : 'Non définie (ADC)'}
                    {systemHealth?.firebase.credentialsParseStatus === 'invalid_json' && (
                      <span className="ml-1 text-amber-400">· JSON invalide</span>
                    )}
                    {systemHealth?.firebase.credentialsParseStatus === 'wrong_project' && (
                      <span className="ml-1 text-amber-400">· Clé d’un autre projet ignorée</span>
                    )}
                    {systemHealth?.firebase.credentialsParseStatus === 'missing_file' && (
                      <span className="ml-1 text-amber-400">· Fichier introuvable</span>
                    )}
                  </p>
                  {systemHealth?.firebase.envProjectIdMismatch && (
                    <p className="text-[11px] text-amber-400">
                      FIREBASE_PROJECT_ID ignoré — verrouillé sur {systemHealth.firebase.projectId}
                    </p>
                  )}
                  {systemHealth?.firebase.serviceAccountProjectId &&
                    systemHealth.firebase.serviceAccountProjectId !== systemHealth.firebase.projectId && (
                      <p className="text-[11px] text-amber-400">
                        Projet SA ({systemHealth.firebase.serviceAccountProjectId}) différent de {systemHealth.firebase.projectId}
                      </p>
                    )}
                  <p className="font-mono text-[11px] text-[#F4F1EA]/55 tabular-nums">
                    Latence Auth : {systemHealth ? `${systemHealth.firebase.authLatencyMs} ms` : '—'}
                  </p>
                  {systemHealth?.firebase.authError && (
                    <p className="text-[11px] text-rose-300">{systemHealth.firebase.authError}</p>
                  )}
                </div>

                <div className="rounded-xl border border-white/[0.08] bg-[#0F1626] p-5 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-2 text-xs font-semibold text-[#F4F1EA]/70">
                      <Server className="h-4 w-4 text-[#E2B857]" aria-hidden="true" />
                      Runtime & SasPay
                    </span>
                    <span className={`text-xs font-bold ${systemHealth?.saspay.configured ? 'text-emerald-400' : 'text-amber-400'}`}>
                      {systemHealth?.saspay.mode || 'sandbox'}
                    </span>
                  </div>
                  <p className="font-mono text-[11px] text-[#F4F1EA]/75 truncate" title={systemHealth?.saspay.baseUrl}>
                    {systemHealth?.saspay.baseUrl || 'https://api.saspay.me/api/v1'}
                  </p>
                  <p className="text-[11px] text-[#F4F1EA]/60">
                    Clé API : {systemHealth?.saspay.configured ? 'Configurée' : 'Absente'} · Webhook :{' '}
                    {systemHealth?.saspay.webhookConfigured ? 'Configuré' : 'Absent'}
                  </p>
                  <p className="font-mono text-[11px] text-[#F4F1EA]/55 tabular-nums">
                    {systemHealth
                      ? `${systemHealth.runtime.nodeEnv} · Uptime ${Math.floor(systemHealth.runtime.uptimeSeconds / 60)} min · ${systemHealth.runtime.memoryRssMb} Mo`
                      : '—'}
                  </p>
                </div>
              </div>

              {/* Release Gate & Compliance Matrix */}
              <div className="rounded-xl border border-white/[0.08] bg-[#0F1626] overflow-hidden">
                <div className="flex items-center justify-between border-b border-white/[0.08] px-5 py-3.5">
                  <h2 className="text-sm font-semibold text-[#F4F1EA]">
                    Matrice des verrous Argent Réel & Conformité
                  </h2>
                  <button
                    type="button"
                    onClick={() => setSection('settings')}
                    className="text-xs font-semibold text-[#E2B857] hover:underline cursor-pointer"
                  >
                    Modifier les paramètres
                  </button>
                </div>
                <div className="divide-y divide-white/[0.08]">
                  {[
                    {
                      label: 'Variable serveur REAL_MONEY_ENABLED',
                      ok: Boolean(systemHealth?.releaseGate.serverFlagEnabled ?? overview?.realMoneyEnabled),
                      value: systemHealth
                        ? systemHealth.releaseGate.realMoneyEnvMode === 'enabled'
                          ? 'true (demande explicite)'
                          : systemHealth.releaseGate.realMoneyEnvMode === 'disabled'
                          ? 'false (verrouillé)'
                          : 'absent (verrouillé)'
                        : '—',
                    },
                    {
                      label: 'Variable client VITE_REAL_MONEY_ENABLED',
                      ok: systemHealth ? systemHealth.releaseGate.viteRealMoneyEnvMode === 'enabled' : false,
                      value: systemHealth
                        ? systemHealth.releaseGate.viteRealMoneyEnvMode === 'enabled'
                          ? 'true (affichage autorisé)'
                          : systemHealth.releaseGate.viteRealMoneyEnvMode === 'disabled'
                          ? 'false (verrouillé)'
                          : 'absent (verrouillé)'
                        : '—',
                    },
                    {
                      label: 'Référence d’approbation (REAL_MONEY_APPROVAL_ID)',
                      ok: Boolean(systemHealth?.releaseGate.approvalConfigured ?? overview?.approvalConfigured),
                      value: systemHealth?.releaseGate.approvalConfigured
                        ? `Configurée (${systemHealth.releaseGate.approvalLength} car.)`
                        : 'Non renseignée',
                    },
                    {
                      label: 'Interrupteur Admin (platformSettings/global)',
                      ok: Boolean(systemHealth?.releaseGate.adminToggleEnabled ?? overview?.settings?.realMoneyEnabled),
                      value: (systemHealth?.releaseGate.adminToggleEnabled ?? overview?.settings?.realMoneyEnabled)
                        ? 'Activé'
                        : 'En pause (urgence)',
                    },
                    {
                      label: 'Statut effectif argent réel',
                      ok: Boolean(systemHealth?.releaseGate.effectiveRealMoneyEnabled ?? overview?.realMoneyEnabled),
                      value: (systemHealth?.releaseGate.effectiveRealMoneyEnabled ?? overview?.realMoneyEnabled)
                        ? 'Opérationnel'
                        : 'Suspendu (mode Démo)',
                    },
                    {
                      label: 'Accès au jeu pour Admin et Agent',
                      ok: true,
                      value: 'Bloqué (interface et API 403)',
                    },
                    {
                      label: 'Sécurité OTP agent & Webhooks SasPay',
                      ok: Boolean(systemHealth?.saspay.webhookConfigured),
                      value: 'OTP SHA-256 (5 essais) · HMAC corps brut (300 s)',
                    },
                  ].map((row) => (
                    <div
                      key={row.label}
                      className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 px-5 py-3.5 text-sm"
                    >
                      <span className="text-[#F4F1EA]/70">{row.label}</span>
                      <span className={`inline-flex items-center gap-1.5 font-medium ${row.ok ? 'text-emerald-400' : 'text-amber-400'}`}>
                        {row.ok ? (
                          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                        ) : (
                          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                        )}
                        <span className="font-mono text-xs">{row.value}</span>
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Full 13-Collection Database Inventory */}
              {systemHealth && (
                <section className="rounded-xl border border-white/[0.08] bg-[#0F1626] overflow-hidden">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] px-5 py-3.5">
                    <div>
                      <h2 className="text-sm font-semibold text-[#F4F1EA]">
                        Inventaire des bases Firestore (13 collections)
                      </h2>
                      <p className="text-[11px] text-[#F4F1EA]/50">
                        Schéma {bootstrapResult ? `v${bootstrapResult.schemaVersion} · vérifié le ${formatIsoDate(bootstrapResult.initializedAt)}` : 'v5.1.0'} · index composites dans firestore.indexes.json
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSection('settings')}
                      className="text-xs font-semibold text-[#E2B857] hover:underline cursor-pointer"
                    >
                      Gérer les annonces
                    </button>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-white/[0.08] text-[11px] uppercase tracking-wider text-[#F4F1EA]/45">
                          <th className="px-5 py-2.5 font-medium">Collection</th>
                          <th className="px-4 py-2.5 font-medium">Rôle</th>
                          <th className="px-4 py-2.5 font-medium">Accès</th>
                          <th className="px-4 py-2.5 font-medium text-right">Documents</th>
                          <th className="px-5 py-2.5 font-medium text-right">État</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.06]">
                        {(bootstrapResult?.collections || [
                          { name: 'admins', label: 'Administrateurs autorisés', access: 'Admin / serveur', count: systemHealth.firebase.counts.admins ?? 0 },
                          { name: 'users', label: 'Profils & portefeuilles', access: 'Privé / serveur', count: systemHealth.firebase.counts.users },
                          { name: 'playerIds', label: 'Index identifiants séquentiels (1, 2, 3…)', access: 'Serveur uniquement', count: systemHealth.firebase.counts.playerIds ?? 0 },
                          { name: 'agents', label: 'Points de vente agents', access: 'Public / serveur', count: systemHealth.firebase.counts.agents },
                          { name: 'transactions', label: 'Grand livre financier', access: 'Privé / serveur', count: systemHealth.firebase.counts.transactions },
                          { name: 'transactionSecrets', label: 'Codes OTP hachés SHA-256', access: 'Serveur uniquement', count: systemHealth.firebase.counts.transactionSecrets ?? 0 },
                          { name: 'referrals', label: 'Suivi parrainage & filleuls', access: 'Parrain / serveur', count: systemHealth.firebase.counts.referrals ?? 0 },
                          { name: 'referralCodes', label: 'Codes parrainage uniques', access: 'Serveur uniquement', count: systemHealth.firebase.counts.referralCodes ?? 0 },
                          { name: 'gameRounds', label: 'Historique parties réelles', access: 'Joueur / serveur', count: systemHealth.firebase.counts.gameRounds },
                          { name: 'auditLogs', label: 'Journal d’audit sensible', access: 'Admin uniquement', count: systemHealth.firebase.counts.auditLogs },
                          { name: 'webhookEvents', label: 'Événements SasPay vérifiés', access: 'Admin uniquement', count: systemHealth.firebase.counts.webhookEvents },
                          { name: 'platformSettings', label: 'Paramètres globaux & schéma', access: 'Admin / serveur', count: systemHealth.firebase.counts.platformSettings ?? 0 },
                          { name: 'announcements', label: 'Annonces & bannières', access: 'Lecture publique / admin', count: systemHealth.firebase.counts.announcements ?? 0 },
                        ]).map((col) => (
                          <tr key={col.name} className="hover:bg-white/[0.02]">
                            <td className="px-5 py-2.5 font-mono text-[#E2B857] whitespace-nowrap">{col.name}</td>
                            <td className="px-4 py-2.5 text-[#F4F1EA]/80">{col.label}</td>
                            <td className="px-4 py-2.5 text-[#F4F1EA]/55 whitespace-nowrap">{col.access}</td>
                            <td className="px-4 py-2.5 text-right font-mono font-semibold text-[#F4F1EA] tabular-nums">
                              {Number(col.count ?? 0).toLocaleString('fr-FR')}
                            </td>
                            <td className="px-5 py-2.5 text-right whitespace-nowrap">
                              <span className={col.count > 0 ? 'text-emerald-400 font-medium' : 'text-[#F4F1EA]/45'}>
                                {col.count > 0 ? 'Initialisée' : 'Prête'}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}

              {/* Active Business Rules (dynamic) */}
              <div className="divide-y divide-white/[0.08] rounded-xl border border-white/[0.08] bg-[#0F1626]">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 px-5 py-3.5 text-sm">
                  <span className="text-[#F4F1EA]/65">Taux de retour (RTP)</span>
                  <span className="font-mono text-xs text-[#F4F1EA]">95 % Démo · 70 % Jouer</span>
                </div>
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 px-5 py-3.5 text-sm">
                  <span className="text-[#F4F1EA]/65">Limites de mise actives</span>
                  <span className="font-mono text-xs text-[#F4F1EA]">
                    {(systemHealth?.settings.minBetXof ?? overview?.settings?.minBetXof ?? 10).toLocaleString('fr-FR')} –{' '}
                    {(systemHealth?.settings.maxBetXof ?? overview?.settings?.maxBetXof ?? 100000).toLocaleString('fr-FR')} XOF
                  </span>
                </div>
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 px-5 py-3.5 text-sm">
                  <span className="text-[#F4F1EA]/65">Plafonds quotidiens (dépôt / retrait)</span>
                  <span className="font-mono text-xs text-[#F4F1EA]">
                    {(() => {
                      const depCap = systemHealth?.settings.dailyDepositLimitXof ?? overview?.settings?.dailyDepositLimitXof ?? 0;
                      const wdrCap = systemHealth?.settings.dailyWithdrawLimitXof ?? overview?.settings?.dailyWithdrawLimitXof ?? 0;
                      return `${depCap > 0 ? `${depCap.toLocaleString('fr-FR')} XOF` : 'Illimité'} / ${wdrCap > 0 ? `${wdrCap.toLocaleString('fr-FR')} XOF` : 'Illimité'}`;
                    })()}
                  </span>
                </div>
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 px-5 py-3.5 text-sm">
                  <span className="text-[#F4F1EA]/65">Seuil d’approbation manuelle des retraits</span>
                  <span className="font-mono text-xs text-[#E2B857]">
                    {(() => {
                      const thr = systemHealth?.settings.manualApprovalThresholdXof ?? overview?.settings?.manualApprovalThresholdXof ?? 100000;
                      return thr > 0 ? `${thr.toLocaleString('fr-FR')} XOF` : 'Désactivé';
                    })()}
                  </span>
                </div>
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 px-5 py-3.5 text-sm">
                  <span className="text-[#F4F1EA]/65">Programme d’affiliation en vigueur</span>
                  <span className="font-mono text-xs text-[#F4F1EA]">
                    +{(systemHealth?.settings.referralSponsorBonusXof ?? overview?.settings?.referralSponsorBonusXof ?? 300).toLocaleString('fr-FR')} parrain · +
                    {(systemHealth?.settings.referralFriendBonusXof ?? overview?.settings?.referralFriendBonusXof ?? 200).toLocaleString('fr-FR')} filleul ·{' '}
                    {systemHealth?.settings.referralDepositCommissionPercent ?? overview?.settings?.referralDepositCommissionPercent ?? 5} % dépôts
                  </span>
                </div>
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 px-5 py-3.5 text-sm">
                  <span className="text-[#F4F1EA]/65">Commission agent par défaut</span>
                  <span className="font-mono text-xs text-[#F4F1EA]">
                    {systemHealth?.settings.agentCommissionPercent ?? overview?.settings?.agentCommissionPercent ?? 2} %
                  </span>
                </div>
              </div>
            </div>
          )}
        </main>
      </div>

      {/* Modal: Promote to Agent */}
      {promoteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4" onClick={() => setPromoteTarget(null)}>
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => void handlePromoteSubmit(e)}
            className="w-full max-w-md rounded-2xl border border-white/[0.12] bg-[#0F1626] p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-[#F4F1EA]">Promouvoir en agent</h2>
              <button type="button" onClick={() => setPromoteTarget(null)} className="text-[#F4F1EA]/55 hover:text-[#F4F1EA] cursor-pointer">
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs text-[#F4F1EA]/60">{promoteTarget.displayName} · {promoteTarget.email}</p>
            <div>
              <label className="block text-xs text-[#F4F1EA]/70 mb-1">Zone</label>
              <input value={promoteZone} onChange={(e) => setPromoteZone(e.target.value)} required className="h-10 w-full rounded-lg border border-white/[0.12] bg-[#080C16] px-3 text-sm text-[#F4F1EA]" />
            </div>
            <div>
              <label className="block text-xs text-[#F4F1EA]/70 mb-1">Réseaux acceptés</label>
              <input value={promoteNetworks} onChange={(e) => setPromoteNetworks(e.target.value)} required className="h-10 w-full rounded-lg border border-white/[0.12] bg-[#080C16] px-3 text-sm text-[#F4F1EA]" />
            </div>
            <div>
              <label className="block text-xs text-[#F4F1EA]/70 mb-1">Float initial (XOF)</label>
              <input type="number" min={0} value={promoteFloat} onChange={(e) => setPromoteFloat(e.target.value)} required className="h-10 w-full rounded-lg border border-white/[0.12] bg-[#080C16] px-3 font-mono text-sm text-[#F4F1EA]" />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setPromoteTarget(null)} className="min-h-[38px] rounded-lg border border-white/[0.12] px-4 text-xs text-[#F4F1EA]/80 cursor-pointer">
                Annuler
              </button>
              <button type="submit" disabled={Boolean(busyKey)} className="min-h-[38px] rounded-lg bg-[#E2B857] px-4 text-xs font-bold text-[#080C16] cursor-pointer">
                Confirmer
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Adjust User Balance */}
      {adjustTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4" onClick={() => setAdjustTarget(null)}>
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => void handleAdjustSubmit(e)}
            className="w-full max-w-md rounded-2xl border border-white/[0.12] bg-[#0F1626] p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-[#F4F1EA]">Ajuster le solde</h2>
              <button type="button" onClick={() => setAdjustTarget(null)} className="text-[#F4F1EA]/55 hover:text-[#F4F1EA] cursor-pointer">
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs text-[#F4F1EA]/65">
              {adjustTarget.displayName} · Solde actuel :{' '}
              <strong className="font-mono text-[#E2B857]">{Number(adjustTarget.balanceXof || 0).toLocaleString('fr-FR')} XOF</strong>
            </p>
            <div>
              <label className="block text-xs text-[#F4F1EA]/70 mb-1">Montant (+ crédit / - débit en XOF)</label>
              <input
                type="number"
                required
                placeholder="ex: 5000 ou -2000"
                value={adjustDelta}
                onChange={(e) => setAdjustDelta(e.target.value)}
                className="h-10 w-full rounded-lg border border-white/[0.12] bg-[#080C16] px-3 font-mono text-sm text-[#F4F1EA]"
              />
            </div>
            <div>
              <label className="block text-xs text-[#F4F1EA]/70 mb-1">Motif obligatoire (journalisé)</label>
              <input
                type="text"
                required
                minLength={4}
                maxLength={140}
                placeholder="Correction manuelle, geste commercial…"
                value={adjustReason}
                onChange={(e) => setAdjustReason(e.target.value)}
                className="h-10 w-full rounded-lg border border-white/[0.12] bg-[#080C16] px-3 text-sm text-[#F4F1EA]"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setAdjustTarget(null)} className="min-h-[38px] rounded-lg border border-white/[0.12] px-4 text-xs text-[#F4F1EA]/80 cursor-pointer">
                Annuler
              </button>
              <button type="submit" disabled={Boolean(busyKey)} className="min-h-[38px] rounded-lg bg-[#E2B857] px-4 text-xs font-bold text-[#080C16] cursor-pointer">
                Appliquer
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Edit Agent */}
      {editAgentTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4" onClick={() => setEditAgentTarget(null)}>
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => void handleUpdateAgentSubmit(e)}
            className="w-full max-w-md rounded-2xl border border-white/[0.12] bg-[#0F1626] p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-[#F4F1EA]">Modifier l’agent</h2>
              <button type="button" onClick={() => setEditAgentTarget(null)} className="text-[#F4F1EA]/55 hover:text-[#F4F1EA] cursor-pointer">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div>
              <label className="block text-xs text-[#F4F1EA]/70 mb-1">Zone</label>
              <input value={editZone} onChange={(e) => setEditZone(e.target.value)} required className="h-10 w-full rounded-lg border border-white/[0.12] bg-[#080C16] px-3 text-sm text-[#F4F1EA]" />
            </div>
            <div>
              <label className="block text-xs text-[#F4F1EA]/70 mb-1">Réseaux acceptés</label>
              <input value={editNetworks} onChange={(e) => setEditNetworks(e.target.value)} required className="h-10 w-full rounded-lg border border-white/[0.12] bg-[#080C16] px-3 text-sm text-[#F4F1EA]" />
            </div>
            <div>
              <label className="block text-xs text-[#F4F1EA]/70 mb-1">Commission (%)</label>
              <input type="number" step="0.5" min={0} max={15} value={editCommPct} onChange={(e) => setEditCommPct(e.target.value)} required className="h-10 w-full rounded-lg border border-white/[0.12] bg-[#080C16] px-3 font-mono text-sm text-[#F4F1EA]" />
            </div>
            <div className="flex items-center justify-between pt-1">
              <span className="text-sm text-[#F4F1EA]/80">Statut guichet</span>
              <button
                type="button"
                onClick={() => setEditActive((v) => !v)}
                className={`min-h-[34px] rounded-lg px-3.5 text-xs font-bold cursor-pointer ${
                  editActive ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/30' : 'bg-[#151F33] text-[#F4F1EA]/65 border border-white/[0.12]'
                }`}
              >
                {editActive ? 'Actif' : 'En pause'}
              </button>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setEditAgentTarget(null)} className="min-h-[38px] rounded-lg border border-white/[0.12] px-4 text-xs text-[#F4F1EA]/80 cursor-pointer">
                Annuler
              </button>
              <button type="submit" disabled={Boolean(busyKey)} className="min-h-[38px] rounded-lg bg-[#E2B857] px-4 text-xs font-bold text-[#080C16] cursor-pointer">
                Enregistrer
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Admin Reset User Password */}
      {resetTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          onClick={() => {
            setResetTarget(null);
            setResetResult(null);
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl border border-white/[0.12] bg-[#0F1626] p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-[#F4F1EA]">Réinitialiser le mot de passe</h2>
              <button
                type="button"
                onClick={() => {
                  setResetTarget(null);
                  setResetResult(null);
                }}
                className="text-[#F4F1EA]/55 hover:text-[#F4F1EA] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs text-[#F4F1EA]/65">
              {resetTarget.playerId ? (
                <>
                  ID <strong className="font-mono text-[#E2B857]">{resetTarget.playerId}</strong> ·{' '}
                </>
              ) : null}
              {resetTarget.displayName} · {resetTarget.email}
            </p>

            {resetResult ? (
              <div className="space-y-3">
                <div className="rounded-xl border border-emerald-400/25 bg-emerald-500/10 p-3.5 text-xs text-emerald-200 leading-relaxed">
                  {resetResult.message}
                </div>
                {resetResult.tempPassword && (
                  <>
                    <div className="rounded-xl border border-[#E2B857]/30 bg-[#080C16] p-4 space-y-2.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-[#F4F1EA]/55">ID joueur</span>
                        <span className="font-mono font-bold text-[#E2B857] select-all">
                          {resetResult.playerId || '—'}
                        </span>
                      </div>
                      <div className="border-t border-white/[0.08] pt-2.5 flex items-center justify-between text-xs">
                        <span className="text-[#F4F1EA]/55">Nouveau MDP temporaire</span>
                        <span className="font-mono text-sm font-bold text-[#F4F1EA] select-all">
                          {resetResult.tempPassword}
                        </span>
                      </div>
                    </div>
                    <p className="text-[11px] text-[#F4F1EA]/50">
                      Ce mot de passe n’est jamais stocké en clair. Remettez-le au joueur : il lui sera demandé de le changer à sa prochaine connexion.
                    </p>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(
                              `ID joueur : ${resetResult.playerId || resetResult.email}\nMot de passe temporaire : ${resetResult.tempPassword}`
                            );
                            setCopiedTempPw(true);
                            window.setTimeout(() => setCopiedTempPw(false), 2000);
                          } catch {
                            // optional
                          }
                        }}
                        className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#151F33] text-xs font-semibold text-[#F4F1EA] cursor-pointer"
                      >
                        {copiedTempPw ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                        <span>{copiedTempPw ? 'Copié' : 'Copier'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const content = `BETCASHIN — RÉINITIALISATION\nID joueur : ${resetResult.playerId || '—'}\nEmail : ${resetResult.email || '—'}\nMot de passe temporaire : ${resetResult.tempPassword}\nÀ modifier dès la prochaine connexion.`;
                          const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
                          const url = URL.createObjectURL(blob);
                          const a = document.createElement('a');
                          a.href = url;
                          a.download = `reset-id-${resetResult.playerId || 'compte'}.txt`;
                          document.body.appendChild(a);
                          a.click();
                          a.remove();
                          URL.revokeObjectURL(url);
                        }}
                        className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#151F33] text-xs font-semibold text-[#F4F1EA] cursor-pointer"
                      >
                        <Download className="h-3.5 w-3.5" />
                        <span>.txt</span>
                      </button>
                    </div>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setResetTarget(null);
                    setResetResult(null);
                  }}
                  className="w-full min-h-[40px] rounded-lg bg-[#E2B857] text-xs font-bold text-[#080C16] cursor-pointer"
                >
                  Fermer
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-xs text-[#F4F1EA]/70 leading-relaxed">
                  {isSyntheticEmailAddress(resetTarget.email)
                    ? 'Ce compte utilise un ID joueur. Un nouveau mot de passe temporaire de 12 caractères sera généré et toutes les anciennes sessions seront révoquées.'
                    : 'Envoyez un lien officiel Firebase à l’adresse email du joueur (aucun mot de passe ne transite par le serveur), ou générez un mot de passe temporaire.'}
                </p>
                <div className="flex flex-wrap justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setResetTarget(null)}
                    className="min-h-[38px] rounded-lg border border-white/[0.12] px-4 text-xs text-[#F4F1EA]/80 cursor-pointer"
                  >
                    Annuler
                  </button>
                  {!isSyntheticEmailAddress(resetTarget.email) && (
                    <button
                      type="button"
                      disabled={Boolean(busyKey)}
                      onClick={async () => {
                        setBusyKey(`reset-${resetTarget.uid}`);
                        try {
                          const res = await adminResetUserPassword(user, resetTarget.uid, 'email');
                          setResetResult(res);
                          void loadAll();
                        } catch (err) {
                          setFeedback({
                            kind: 'error',
                            text: err instanceof Error ? err.message : 'Envoi impossible.',
                          });
                          setResetTarget(null);
                        } finally {
                          setBusyKey(null);
                        }
                      }}
                      className="min-h-[38px] rounded-lg bg-[#E2B857] px-4 text-xs font-bold text-[#080C16] disabled:opacity-50 cursor-pointer"
                    >
                      Envoyer lien email
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={Boolean(busyKey)}
                    onClick={async () => {
                      setBusyKey(`reset-${resetTarget.uid}`);
                      try {
                        const res = await adminResetUserPassword(user, resetTarget.uid, 'temp_password');
                        setResetResult(res);
                        void loadAll();
                      } catch (err) {
                        setFeedback({
                          kind: 'error',
                          text: err instanceof Error ? err.message : 'Réinitialisation impossible.',
                        });
                        setResetTarget(null);
                      } finally {
                        setBusyKey(null);
                      }
                    }}
                    className={`min-h-[38px] rounded-lg px-4 text-xs font-bold disabled:opacity-50 cursor-pointer ${
                      isSyntheticEmailAddress(resetTarget.email)
                        ? 'bg-[#E2B857] text-[#080C16]'
                        : 'border border-white/[0.14] bg-[#151F33] text-[#F4F1EA]'
                    }`}
                  >
                    Générer MDP temporaire
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      <AccountSecurityModal
        isOpen={securityOpen}
        onClose={() => setSecurityOpen(false)}
        user={user}
        profile={profile}
        onRefreshProfile={async () => {
          await loadAll();
        }}
      />
    </div>
  );
};
