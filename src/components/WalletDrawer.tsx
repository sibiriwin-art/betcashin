import React, { useCallback, useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  ExternalLink,
  History,
  KeyRound,
  LogIn,
  RefreshCw,
  Smartphone,
  Store,
  X,
  XCircle,
} from 'lucide-react';
import {
  MAX_DEPOSIT_XOF,
  MAX_WITHDRAW_XOF,
  MIN_DEPOSIT_XOF,
  MIN_WITHDRAW_XOF,
  SASPAY_NETWORKS,
} from '../game/saspay';
import {
  cancelOwnPendingDeposit,
  confirmSasPayOtp,
  createAgentCashInRequest,
  createAgentCashOutRequest,
  fetchSasPayConfig,
  listActiveAgents,
  listUserTransactions,
  requestSasPayCheckout,
  requestSasPayDeposit,
  requestSasPayWithdrawal,
  retrySasPayPayment,
  verifySasPayCheckoutStatus,
  verifySasPayPayment,
  verifySasPayPayout,
} from '../services/walletService';
import type {
  AgentListing,
  SasPayStatusInfo,
  UserProfile,
  WalletTransaction,
} from '../types/wallet';

interface WalletDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  user: User | null;
  profile: UserProfile | null;
  onSignIn: () => Promise<void>;
  onRefreshProfile: () => Promise<void>;
}

type WalletTab = 'deposit' | 'withdraw' | 'history';
type ChannelMode = 'saspay' | 'agent';

const QUICK_AMOUNTS = [500, 1000, 2500, 5000, 10000] as const;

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

export const WalletDrawer: React.FC<WalletDrawerProps> = ({
  isOpen,
  onClose,
  user,
  profile,
  onSignIn,
  onRefreshProfile,
}) => {
  const [tab, setTab] = useState<WalletTab>('deposit');
  const [channel, setChannel] = useState<ChannelMode>('saspay');
  const [networkCode, setNetworkCode] = useState<string>('orange_bf');
  const [amount, setAmount] = useState<string>('1000');
  const [phone, setPhone] = useState<string>('');
  const [otp, setOtp] = useState<string>('');
  const [selectedAgentUid, setSelectedAgentUid] = useState<string>('');
  const [agents, setAgents] = useState<AgentListing[]>([]);
  const [transactions, setTransactions] = useState<WalletTransaction[]>([]);
  const [saspayInfo, setSaspayInfo] = useState<SasPayStatusInfo | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [verifyingRef, setVerifyingRef] = useState<string | null>(null);
  const [postPushOtp, setPostPushOtp] = useState<string>('');
  const [feedback, setFeedback] = useState<{
    kind: 'success' | 'error';
    text: string;
    otpCode?: string;
    checkoutUrl?: string;
    pendingRef?: string;
    pendingKind?: 'payment' | 'checkout' | 'payout';
  } | null>(null);

  const selectedNetwork =
    SASPAY_NETWORKS.find((n) => n.code === networkCode) || SASPAY_NETWORKS[0];

  const loadData = useCallback(async () => {
    try {
      const cfg = await fetchSasPayConfig();
      setSaspayInfo(cfg);
    } catch {
      // Ignore config read error
    }
    if (!user) return;
    try {
      const [agentList, txList] = await Promise.all([
        listActiveAgents(),
        listUserTransactions(user.uid),
      ]);
      setAgents(agentList);
      if (agentList.length > 0) {
        setSelectedAgentUid((prev) => prev || agentList[0].agentUid);
      }
      setTransactions(txList);
    } catch {
      // Handled gracefully
    }
  }, [user]);

  useEffect(() => {
    if (!isOpen) return;
    setFeedback(null);
    setPhone((prev) => prev || profile?.phone || '');
    void loadData();
  }, [isOpen, loadData, profile?.phone]);

  if (!isOpen) return null;

  const minDep = saspayInfo?.limits?.minDepositXof ?? MIN_DEPOSIT_XOF;
  const maxDep = saspayInfo?.limits?.maxDepositXof ?? MAX_DEPOSIT_XOF;
  const minWdr = saspayInfo?.limits?.minWithdrawXof ?? MIN_WITHDRAW_XOF;
  const maxWdr = saspayInfo?.limits?.maxWithdrawXof ?? MAX_WITHDRAW_XOF;

  const parsedAmount = Math.floor(Number(amount));

  const handleDeposit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !profile) return;
    setFeedback(null);
    if (!Number.isFinite(parsedAmount) || parsedAmount < minDep || parsedAmount > maxDep) {
      setFeedback({
        kind: 'error',
        text: `Montant requis entre ${minDep.toLocaleString('fr-FR')} et ${maxDep.toLocaleString('fr-FR')} XOF.`,
      });
      return;
    }

    setLoading(true);
    try {
      if (channel === 'saspay') {
        const res = await requestSasPayDeposit(user, profile, {
          amount: parsedAmount,
          country: selectedNetwork.country,
          network: selectedNetwork.code,
          phone: phone.trim() || `${selectedNetwork.dialCode}70000000`,
          otp: otp.trim(),
        });
        await onRefreshProfile();
        await loadData();
        setOtp('');
        setFeedback({
          kind: 'success',
          text:
            res.bonusAwarded > 0
              ? `Dépôt validé (+${parsedAmount.toLocaleString('fr-FR')} XOF) + bonus filleul (+${res.bonusAwarded} XOF). Réf : ${res.providerRef}`
              : res.status === 'completed'
              ? `Dépôt confirmé : +${parsedAmount.toLocaleString('fr-FR')} XOF. Réf : ${res.providerRef}`
              : res.checkoutUrl
              ? `Dépôt initié. Ouvrez la page SasPay pour finaliser le paiement. Réf : ${res.providerRef}`
              : `Dépôt en attente de confirmation Mobile Money. Réf : ${res.providerRef}`,
          checkoutUrl: res.checkoutUrl || undefined,
          pendingRef: res.status === 'pending' && res.providerRef ? res.providerRef : undefined,
          pendingKind: res.status === 'pending' ? 'payment' : undefined,
        });
      } else {
        if (!selectedAgentUid) {
          throw new Error('Aucun agent disponible actuellement. Utilisez SasPay.');
        }
        const txId = await createAgentCashInRequest(
          user,
          profile,
          selectedAgentUid,
          parsedAmount,
          phone.trim()
        );
        await loadData();
        setFeedback({
          kind: 'success',
          text: `Demande envoyée à l’agent (${parsedAmount.toLocaleString('fr-FR')} XOF). Réf : ${txId}`,
        });
      }
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Erreur lors du dépôt.',
      });
    } finally {
      setLoading(false);
    }
  };

  const handleCheckout = async () => {
    if (!user || !profile) return;
    setFeedback(null);
    if (!Number.isFinite(parsedAmount) || parsedAmount < minDep || parsedAmount > maxDep) {
      setFeedback({
        kind: 'error',
        text: `Montant requis entre ${minDep.toLocaleString('fr-FR')} et ${maxDep.toLocaleString('fr-FR')} XOF pour SasPay Checkout.`,
      });
      return;
    }
    setLoading(true);
    try {
      const res = await requestSasPayCheckout(user, profile, parsedAmount);
      if (res.checkoutUrl) {
        setFeedback({
          kind: 'success',
          text: res.providerRef
            ? `Lien de paiement SasPay prêt. Réf : ${res.providerRef}`
            : 'Lien de paiement SasPay prêt.',
          checkoutUrl: res.checkoutUrl,
          pendingRef: res.providerRef || undefined,
          pendingKind: res.providerRef ? 'checkout' : undefined,
        });
      } else {
        setFeedback({
          kind: 'success',
          text: res.message || 'Mode Sandbox : configurez SASPAY_API_KEY pour obtenir une URL de paiement réelle.',
        });
      }
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Erreur Checkout SasPay.',
      });
    } finally {
      setLoading(false);
    }
  };

  const handleWithdraw = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !profile) return;
    setFeedback(null);
    if (!Number.isFinite(parsedAmount) || parsedAmount < minWdr || parsedAmount > maxWdr) {
      setFeedback({
        kind: 'error',
        text: `Retrait entre ${minWdr.toLocaleString('fr-FR')} et ${maxWdr.toLocaleString('fr-FR')} XOF.`,
      });
      return;
    }
    if (parsedAmount > profile.balanceXof) {
      setFeedback({ kind: 'error', text: 'Solde insuffisant.' });
      return;
    }

    setLoading(true);
    try {
      if (channel === 'saspay') {
        const res = await requestSasPayWithdrawal(user, profile, {
          amount: parsedAmount,
          country: selectedNetwork.country,
          network: selectedNetwork.code,
          phone: phone.trim() || `${selectedNetwork.dialCode}70000000`,
        });
        await onRefreshProfile();
        await loadData();
        setFeedback({
          kind: 'success',
          text:
            res.status === 'completed'
              ? `Retrait envoyé : ${parsedAmount.toLocaleString('fr-FR')} XOF. Réf : ${res.providerRef}`
              : `Retrait en cours de traitement SasPay. Réf : ${res.providerRef}`,
          pendingRef: res.status === 'pending' && res.providerRef ? res.providerRef : undefined,
          pendingKind: res.status === 'pending' ? 'payout' : undefined,
        });
      } else {
        if (!selectedAgentUid) {
          throw new Error('Aucun agent disponible actuellement. Utilisez SasPay.');
        }
        const res = await createAgentCashOutRequest(
          user,
          profile,
          selectedAgentUid,
          parsedAmount,
          phone.trim()
        );
        await onRefreshProfile();
        await loadData();
        setFeedback({
          kind: 'success',
          text: 'Présentez ce code OTP unique à votre agent pour retirer votre cash :',
          otpCode: res.otpCode,
        });
      }
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Erreur lors du retrait.',
      });
    } finally {
      setLoading(false);
    }
  };

  const handleVerifySasPay = async (
    ref: string,
    kind: 'payment' | 'checkout' | 'payout'
  ) => {
    if (!user || !ref) return;
    setVerifyingRef(ref);
    try {
      const res =
        kind === 'checkout'
          ? await verifySasPayCheckoutStatus(user, ref)
          : kind === 'payout'
          ? await verifySasPayPayout(user, ref)
          : await verifySasPayPayment(user, ref);
      await onRefreshProfile();
      await loadData();
      if (res.status === 'completed') {
        const bonus = 'bonusAwarded' in res && typeof res.bonusAwarded === 'number' ? res.bonusAwarded : 0;
        setFeedback({
          kind: 'success',
          text:
            bonus > 0
              ? `Paiement confirmé (+ bonus filleul ${bonus} XOF). Réf : ${ref}`
              : `Opération confirmée par SasPay. Réf : ${ref}`,
        });
      } else if (res.status === 'failed' || res.status === 'cancelled') {
        setFeedback({
          kind: 'error',
          text: `Opération ${res.status === 'cancelled' ? 'annulée' : 'échouée'} selon SasPay. Réf : ${ref}`,
        });
      } else {
        setFeedback({
          kind: 'success',
          text: `Toujours en attente auprès de l’opérateur. Réessayez dans quelques secondes. Réf : ${ref}`,
          pendingRef: ref,
          pendingKind: kind,
        });
      }
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Vérification SasPay impossible.',
      });
    } finally {
      setVerifyingRef(null);
    }
  };

  const handleConfirmPostPushOtp = async (paymentId: string) => {
    if (!user || !paymentId || !postPushOtp.trim()) return;
    setVerifyingRef(paymentId);
    try {
      const res = await confirmSasPayOtp(user, paymentId, postPushOtp);
      setPostPushOtp('');
      await onRefreshProfile();
      await loadData();
      setFeedback({
        kind: res.status === 'failed' || res.status === 'cancelled' ? 'error' : 'success',
        text:
          res.status === 'completed'
            ? `OTP accepté — dépôt confirmé. Réf : ${paymentId}`
            : res.status === 'failed' || res.status === 'cancelled'
            ? `OTP refusé ou transaction annulée. Réf : ${paymentId}`
            : `OTP transmis à SasPay. Vérifiez le statut dans un instant. Réf : ${paymentId}`,
        pendingRef: res.status === 'pending' ? paymentId : undefined,
        pendingKind: res.status === 'pending' ? 'payment' : undefined,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Confirmation OTP impossible.',
      });
    } finally {
      setVerifyingRef(null);
    }
  };

  const handleRetrySasPay = async (paymentId: string) => {
    if (!user || !paymentId) return;
    setVerifyingRef(paymentId);
    try {
      const res = await retrySasPayPayment(user, paymentId);
      await loadData();
      setFeedback({
        kind: 'success',
        text: res.checkoutUrl
          ? `Paiement relancé. Ouvrez le lien SasPay pour finaliser. Réf : ${paymentId}`
          : `Paiement relancé auprès de SasPay. Réf : ${paymentId}`,
        checkoutUrl: res.checkoutUrl || undefined,
        pendingRef: res.status === 'pending' ? paymentId : undefined,
        pendingKind: res.status === 'pending' ? 'payment' : undefined,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Relance SasPay impossible.',
      });
    } finally {
      setVerifyingRef(null);
    }
  };

  const handleCancelPending = async (refOrTxId: string) => {
    if (!user || !refOrTxId) return;
    setVerifyingRef(refOrTxId);
    try {
      await cancelOwnPendingDeposit(user, refOrTxId);
      await loadData();
      setFeedback({
        kind: 'success',
        text: `Demande en attente annulée. Réf : ${refOrTxId}`,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Annulation impossible.',
      });
    } finally {
      setVerifyingRef(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 p-0 sm:p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="wallet-modal-title"
      onClick={onClose}
    >
      <div
        className="flex max-h-[92dvh] w-full sm:max-w-lg flex-col rounded-t-3xl sm:rounded-2xl border border-white/10 bg-[#0F1626] text-left shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-white/10 px-5 py-4">
          <div>
            <h2 id="wallet-modal-title" className="font-display text-xl font-bold text-[#E2B857]">
              Portefeuille XOF
            </h2>
            {profile ? (
              <p className="mt-0.5 text-xs text-[#F4F1EA]/70 font-mono tabular-nums">
                Solde : {profile.balanceXof.toLocaleString('fr-FR')} XOF
                {profile.playerId && (
                  <>
                    <span className="mx-1.5" aria-hidden="true">·</span>
                    <span className="text-[#E2B857]">{profile.playerId}</span>
                  </>
                )}
                {saspayInfo && (
                  <>
                    <span className="mx-1.5" aria-hidden="true">·</span>
                    <span>SasPay {saspayInfo.configured ? saspayInfo.mode : 'sandbox'}</span>
                  </>
                )}
              </p>
            ) : (
              <p className="mt-0.5 text-xs text-[#F4F1EA]/65">
                Dépôts et retraits via SasPay ou Agent
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer le portefeuille"
            className="flex h-10 w-10 items-center justify-center rounded-xl text-[#F4F1EA]/70 hover:bg-white/10 hover:text-[#F4F1EA] cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Auth Gate */}
        {!user || !profile ? (
          <div className="p-6 text-center space-y-4">
            <Smartphone className="mx-auto h-10 w-10 text-[#E2B857]" aria-hidden="true" />
            <p className="text-sm text-[#F4F1EA]/85 leading-relaxed">
              Connectez-vous pour effectuer des dépôts et retraits via <strong>SasPay Mobile Money</strong> (Orange Money, Moov, Wave, MTN) ou auprès d’un agent agréé.
            </p>
            <button
              type="button"
              onClick={() => void onSignIn()}
              className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-[#E2B857] px-5 py-2.5 text-sm font-bold text-[#080C16] hover:bg-[#ECC86E] cursor-pointer"
            >
              <LogIn className="h-4 w-4" aria-hidden="true" />
              <span>Se connecter / S’inscrire</span>
            </button>
          </div>
        ) : (
          <>
            {/* Navigation Tabs */}
            <div className="grid grid-cols-3 gap-1 border-b border-white/10 bg-[#080C16]/50 p-2">
              {([
                { id: 'deposit', label: 'Dépôt', Icon: ArrowDownLeft },
                { id: 'withdraw', label: 'Retrait', Icon: ArrowUpRight },
                { id: 'history', label: 'Historique', Icon: History },
              ] as const).map(({ id, label, Icon }) => {
                const active = tab === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => {
                      setTab(id);
                      setFeedback(null);
                    }}
                    className={`inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl px-2 py-2 text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#E2B857] text-[#080C16]'
                        : 'text-[#F4F1EA]/75 hover:text-[#F4F1EA]'
                    }`}
                  >
                    <Icon className="h-4 w-4" aria-hidden="true" />
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {feedback && (
                <div
                  role="status"
                  className={`rounded-xl border p-3.5 text-xs sm:text-sm leading-relaxed ${
                    feedback.kind === 'success'
                      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                      : 'border-rose-500/40 bg-rose-500/10 text-rose-200'
                  }`}
                >
                  <p>{feedback.text}</p>
                  {feedback.otpCode && (
                    <div className="mt-2.5 flex items-center justify-center gap-2 rounded-lg bg-[#080C16] py-2.5 px-3 font-mono text-2xl font-bold tracking-[0.3em] text-[#E2B857]">
                      <KeyRound className="h-5 w-5" aria-hidden="true" />
                      <span>{feedback.otpCode}</span>
                    </div>
                  )}
                  {feedback.checkoutUrl && /^https:\/\//i.test(feedback.checkoutUrl) && (
                    <a
                      href={feedback.checkoutUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-2.5 inline-flex items-center gap-1.5 font-semibold text-[#E2B857] underline underline-offset-4"
                    >
                      <span>Ouvrir la page SasPay</span>
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                  )}
                  {feedback.pendingRef && feedback.pendingKind && (
                    <div className="mt-3 space-y-2.5 border-t border-white/10 pt-3">
                      <p className="text-[11px] text-[#F4F1EA]/70 leading-relaxed">
                        {feedback.pendingKind === 'checkout'
                          ? 'Après validation sur la page SasPay, revenez ici et cliquez sur Vérifier pour créditer votre solde immédiatement.'
                          : feedback.pendingKind === 'payout'
                          ? 'Votre retrait est en cours de traitement. Vous pouvez vérifier son avancement à tout moment.'
                          : 'Validez la demande sur votre téléphone puis cliquez sur Vérifier. Si vous avez reçu un code OTP par SMS, saisissez-le ci-dessous.'}
                      </p>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={verifyingRef === feedback.pendingRef}
                          onClick={() =>
                            void handleVerifySasPay(feedback.pendingRef!, feedback.pendingKind!)
                          }
                          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[#E2B857]/60 bg-[#080C16] px-3.5 py-1.5 text-xs font-semibold text-[#E2B857] hover:bg-[#151F33] disabled:opacity-50 cursor-pointer"
                        >
                          <RefreshCw
                            className={`h-3.5 w-3.5 ${verifyingRef === feedback.pendingRef ? 'animate-spin' : ''}`}
                            aria-hidden="true"
                          />
                          <span>
                            {verifyingRef === feedback.pendingRef
                              ? 'Vérification…'
                              : 'Vérifier le statut'}
                          </span>
                        </button>
                        {feedback.pendingKind === 'payment' && (
                          <button
                            type="button"
                            disabled={verifyingRef === feedback.pendingRef}
                            onClick={() => void handleRetrySasPay(feedback.pendingRef!)}
                            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-white/15 bg-[#080C16] px-3 py-1.5 text-xs font-semibold text-[#F4F1EA]/85 hover:border-[#E2B857]/50 disabled:opacity-50 cursor-pointer"
                          >
                            <span>Relancer</span>
                          </button>
                        )}
                        {(feedback.pendingKind === 'payment' || feedback.pendingKind === 'checkout') && (
                          <button
                            type="button"
                            disabled={verifyingRef === feedback.pendingRef}
                            onClick={() => void handleCancelPending(feedback.pendingRef!)}
                            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-rose-400/35 bg-rose-500/10 px-3 py-1.5 text-xs font-semibold text-rose-200 hover:bg-rose-500/20 disabled:opacity-50 cursor-pointer"
                          >
                            <span>Annuler</span>
                          </button>
                        )}
                      </div>
                      {feedback.pendingKind === 'payment' && (
                        <div className="flex gap-1.5">
                          <input
                            type="text"
                            maxLength={12}
                            placeholder="OTP reçu (si demandé)"
                            value={postPushOtp}
                            onChange={(e) => setPostPushOtp(e.target.value)}
                            className="flex-1 min-h-[36px] rounded-lg border border-white/15 bg-[#080C16] px-2.5 font-mono text-xs text-[#F4F1EA] focus:border-[#E2B857] focus:outline-none"
                          />
                          <button
                            type="button"
                            disabled={!postPushOtp.trim() || verifyingRef === feedback.pendingRef}
                            onClick={() => void handleConfirmPostPushOtp(feedback.pendingRef!)}
                            className="min-h-[36px] rounded-lg bg-[#E2B857] px-3 text-xs font-bold text-[#080C16] hover:bg-[#ECC86E] disabled:opacity-45 cursor-pointer"
                          >
                            Valider OTP
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {(tab === 'deposit' || tab === 'withdraw') && saspayInfo?.limits && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-[#080C16]/55 px-3.5 py-2 text-[11px] font-mono text-[#F4F1EA]/60 tabular-nums">
                  <span>
                    {tab === 'deposit'
                      ? `Plafond jour : ${
                          saspayInfo.limits.dailyDepositLimitXof > 0
                            ? `${saspayInfo.limits.dailyDepositLimitXof.toLocaleString('fr-FR')} XOF`
                            : 'Illimité'
                        }`
                      : `Plafond jour : ${
                          saspayInfo.limits.dailyWithdrawLimitXof > 0
                            ? `${saspayInfo.limits.dailyWithdrawLimitXof.toLocaleString('fr-FR')} XOF`
                            : 'Illimité'
                        }`}
                  </span>
                  <span>
                    {tab === 'deposit'
                      ? `${saspayInfo.limits.minDepositXof.toLocaleString('fr-FR')} – ${saspayInfo.limits.maxDepositXof.toLocaleString('fr-FR')} XOF`
                      : `${saspayInfo.limits.minWithdrawXof.toLocaleString('fr-FR')} – ${saspayInfo.limits.maxWithdrawXof.toLocaleString('fr-FR')} XOF`}
                  </span>
                </div>
              )}

              {(tab === 'deposit' || tab === 'withdraw') && (
                <form
                  onSubmit={tab === 'deposit' ? handleDeposit : handleWithdraw}
                  className="space-y-4"
                >
                  {/* Channel selector */}
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setChannel('saspay')}
                      className={`flex min-h-[44px] items-center justify-center gap-2 rounded-xl border px-3 text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
                        channel === 'saspay'
                          ? 'border-[#E2B857] bg-[#E2B857]/15 text-[#E2B857]'
                          : 'border-white/10 bg-[#080C16]/60 text-[#F4F1EA]/75'
                      }`}
                    >
                      <Smartphone className="h-4 w-4" aria-hidden="true" />
                      <span>SasPay Mobile</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setChannel('agent')}
                      className={`flex min-h-[44px] items-center justify-center gap-2 rounded-xl border px-3 text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
                        channel === 'agent'
                          ? 'border-[#E2B857] bg-[#E2B857]/15 text-[#E2B857]'
                          : 'border-white/10 bg-[#080C16]/60 text-[#F4F1EA]/75'
                      }`}
                    >
                      <Store className="h-4 w-4" aria-hidden="true" />
                      <span>Agent Cash</span>
                    </button>
                  </div>

                  {/* Amount input + quick chips */}
                  <div>
                    <label
                      htmlFor="wallet-amount"
                      className="block text-xs font-medium text-[#F4F1EA]/75 mb-1.5"
                    >
                      Montant (XOF)
                    </label>
                    <input
                      id="wallet-amount"
                      type="number"
                      min={tab === 'deposit' ? minDep : minWdr}
                      max={tab === 'deposit' ? maxDep : maxWdr}
                      step={100}
                      value={amount}
                      onChange={(e) => setAmount(e.target.value)}
                      required
                      className="w-full min-h-[46px] rounded-xl border border-white/15 bg-[#080C16] px-3.5 font-mono text-base font-bold text-[#F4F1EA] focus:border-[#E2B857] focus:outline-none tabular-nums"
                    />
                    <div className="mt-2 grid grid-cols-5 gap-1.5">
                      {QUICK_AMOUNTS.map((val) => (
                        <button
                          key={val}
                          type="button"
                          onClick={() => setAmount(String(val))}
                          className="min-h-[34px] rounded-lg border border-white/10 bg-[#080C16]/70 font-mono text-[11px] font-semibold text-[#F4F1EA]/85 hover:border-[#E2B857]/60 cursor-pointer"
                        >
                          {val >= 1000 ? `${val / 1000}k` : val}
                        </button>
                      ))}
                    </div>
                  </div>

                  {channel === 'saspay' ? (
                    <>
                      <div>
                        <label
                          htmlFor="saspay-network"
                          className="block text-xs font-medium text-[#F4F1EA]/75 mb-1.5"
                        >
                          Opérateur Mobile Money
                        </label>
                        <select
                          id="saspay-network"
                          value={networkCode}
                          onChange={(e) => setNetworkCode(e.target.value)}
                          className="w-full min-h-[46px] rounded-xl border border-white/15 bg-[#080C16] px-3 text-sm text-[#F4F1EA] focus:border-[#E2B857] focus:outline-none"
                        >
                          {SASPAY_NETWORKS.map((net) => (
                            <option key={net.code} value={net.code}>
                              {net.label} — {net.countryLabel} ({net.dialCode})
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label
                          htmlFor="saspay-phone"
                          className="block text-xs font-medium text-[#F4F1EA]/75 mb-1.5"
                        >
                          Numéro {selectedNetwork.label}
                        </label>
                        <input
                          id="saspay-phone"
                          type="tel"
                          placeholder={`${selectedNetwork.dialCode}70000000`}
                          value={phone}
                          onChange={(e) => setPhone(e.target.value)}
                          required
                          className="w-full min-h-[46px] rounded-xl border border-white/15 bg-[#080C16] px-3.5 font-mono text-sm text-[#F4F1EA] focus:border-[#E2B857] focus:outline-none"
                        />
                      </div>

                      {tab === 'deposit' && selectedNetwork.requiresOtp && (
                        <div>
                          <label
                            htmlFor="saspay-otp"
                            className="block text-xs font-medium text-[#F4F1EA]/75 mb-1.5"
                          >
                            Code OTP pré-paiement Orange Money (optionnel en sandbox)
                          </label>
                          <input
                            id="saspay-otp"
                            type="text"
                            maxLength={12}
                            placeholder="Ex. 123456"
                            value={otp}
                            onChange={(e) => setOtp(e.target.value)}
                            className="w-full min-h-[44px] rounded-xl border border-white/15 bg-[#080C16] px-3.5 font-mono text-sm text-[#F4F1EA] focus:border-[#E2B857] focus:outline-none"
                          />
                        </div>
                      )}
                    </>
                  ) : (
                    <>
                      <div>
                        <label
                          htmlFor="agent-select"
                          className="block text-xs font-medium text-[#F4F1EA]/75 mb-1.5"
                        >
                          Agent agréé
                        </label>
                        {agents.length === 0 ? (
                          <p className="rounded-xl border border-white/10 bg-[#080C16]/60 p-3 text-xs text-[#F4F1EA]/70">
                            Aucun agent actif enregistré pour le moment. L’administrateur peut promouvoir un compte depuis l’espace Admin.
                          </p>
                        ) : (
                          <select
                            id="agent-select"
                            value={selectedAgentUid}
                            onChange={(e) => setSelectedAgentUid(e.target.value)}
                            className="w-full min-h-[46px] rounded-xl border border-white/15 bg-[#080C16] px-3 text-sm text-[#F4F1EA] focus:border-[#E2B857] focus:outline-none"
                          >
                            {agents.map((ag) => (
                              <option key={ag.agentUid} value={ag.agentUid}>
                                {ag.displayName} — {ag.zone} ({ag.networks})
                              </option>
                            ))}
                          </select>
                        )}
                      </div>

                      <div>
                        <label
                          htmlFor="agent-phone"
                          className="block text-xs font-medium text-[#F4F1EA]/75 mb-1.5"
                        >
                          Votre téléphone de contact
                        </label>
                        <input
                          id="agent-phone"
                          type="tel"
                          placeholder="+22670000000"
                          value={phone}
                          onChange={(e) => setPhone(e.target.value)}
                          required
                          className="w-full min-h-[46px] rounded-xl border border-white/15 bg-[#080C16] px-3.5 font-mono text-sm text-[#F4F1EA] focus:border-[#E2B857] focus:outline-none"
                        />
                      </div>
                    </>
                  )}

                  <div className="flex flex-col gap-2 pt-1">
                    <button
                      type="submit"
                      disabled={loading || (channel === 'agent' && agents.length === 0)}
                      className="w-full min-h-[48px] rounded-xl bg-[#E2B857] px-5 py-2.5 text-sm font-bold text-[#080C16] hover:bg-[#ECC86E] disabled:opacity-45 cursor-pointer"
                    >
                      {loading
                        ? 'Traitement…'
                        : tab === 'deposit'
                        ? channel === 'saspay'
                          ? `Déposer ${Number.isFinite(parsedAmount) ? parsedAmount.toLocaleString('fr-FR') : 0} XOF`
                          : 'Envoyer la demande à l’agent'
                        : channel === 'saspay'
                        ? `Retirer ${Number.isFinite(parsedAmount) ? parsedAmount.toLocaleString('fr-FR') : 0} XOF`
                        : 'Générer mon code OTP de retrait'}
                    </button>

                    {tab === 'deposit' && channel === 'saspay' && (
                      <button
                        type="button"
                        disabled={loading}
                        onClick={() => void handleCheckout()}
                        className="w-full min-h-[42px] rounded-xl border border-white/15 bg-[#080C16]/60 px-4 py-2 text-xs font-semibold text-[#F4F1EA]/85 hover:border-[#E2B857]/60 disabled:opacity-45 cursor-pointer"
                      >
                        Payer via page hébergée SasPay Checkout
                      </button>
                    )}
                  </div>
                </form>
              )}

              {tab === 'history' && (
                <div className="space-y-2">
                  {transactions.length === 0 ? (
                    <p className="py-8 text-center text-sm text-[#F4F1EA]/55">
                      Aucune transaction enregistrée.
                    </p>
                  ) : (
                    transactions.map((tx) => {
                      const isCredit =
                        tx.type === 'deposit_saspay' ||
                        tx.type === 'deposit_agent' ||
                        tx.type === 'affiliate_bonus' ||
                        tx.type === 'affiliate_commission' ||
                        tx.type === 'affiliate_transfer' ||
                        tx.type === 'welcome_bonus' ||
                        tx.type === 'agent_commission' ||
                        tx.type === 'agent_float_topup';

                      const StatusIcon =
                        tx.status === 'completed'
                          ? CheckCircle2
                          : tx.status === 'failed' || tx.status === 'cancelled'
                          ? XCircle
                          : Clock;

                      const statusText =
                        tx.status === 'completed'
                          ? 'Validé'
                          : tx.status === 'awaiting_otp'
                          ? `OTP : ${tx.otpCode}`
                          : tx.status === 'pending' && tx.requiresAdminApproval
                          ? 'Validation Admin'
                          : tx.status === 'pending'
                          ? 'En attente'
                          : tx.status === 'cancelled'
                          ? 'Annulé'
                          : 'Échoué';

                      return (
                        <div
                          key={tx.txId}
                          className="flex items-center justify-between gap-3 rounded-xl border border-white/8 bg-[#080C16]/65 px-3.5 py-2.5"
                        >
                          <div className="min-w-0">
                            <p className="text-xs sm:text-sm font-semibold text-[#F4F1EA] truncate">
                              {TX_LABELS[tx.type] || tx.type}
                            </p>
                            <p className="mt-0.5 flex items-center gap-1.5 text-[11px] text-[#F4F1EA]/60">
                              <StatusIcon
                                className={`h-3.5 w-3.5 shrink-0 ${
                                  tx.status === 'completed'
                                    ? 'text-emerald-400'
                                    : tx.status === 'failed' || tx.status === 'cancelled'
                                    ? 'text-rose-400'
                                    : 'text-amber-400'
                                }`}
                                aria-hidden="true"
                              />
                              <span className="truncate">{statusText}</span>
                              {tx.sandbox && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>Sandbox</span>
                                </>
                              )}
                            </p>
                          </div>
                          <div className="flex flex-col items-end gap-1 shrink-0">
                            <span
                              className={`font-mono text-xs sm:text-sm font-bold whitespace-nowrap tabular-nums ${
                                isCredit ? 'text-emerald-400' : 'text-rose-300'
                              }`}
                            >
                              {isCredit ? '+' : '-'}
                              {tx.amountXof.toLocaleString('fr-FR')} XOF
                            </span>
                            {tx.status === 'pending' && (
                              <div className="flex items-center gap-1">
                                {tx.provider === 'saspay' && tx.providerRef && (
                                  <button
                                    type="button"
                                    disabled={verifyingRef === tx.providerRef}
                                    onClick={() =>
                                      void handleVerifySasPay(
                                        tx.providerRef,
                                        tx.network === 'checkout'
                                          ? 'checkout'
                                          : tx.type === 'withdraw_saspay'
                                          ? 'payout'
                                          : 'payment'
                                      )
                                    }
                                    className="inline-flex items-center gap-1 rounded-md border border-[#E2B857]/50 bg-[#0F1626] px-2 py-0.5 text-[10px] font-semibold text-[#E2B857] hover:bg-[#151F33] disabled:opacity-50 cursor-pointer"
                                  >
                                    <RefreshCw
                                      className={`h-2.5 w-2.5 ${verifyingRef === tx.providerRef ? 'animate-spin' : ''}`}
                                      aria-hidden="true"
                                    />
                                    <span>{verifyingRef === tx.providerRef ? '…' : 'Vérifier'}</span>
                                  </button>
                                )}
                                {(tx.type === 'deposit_saspay' || tx.type === 'deposit_agent') && (
                                  <button
                                    type="button"
                                    disabled={verifyingRef === (tx.providerRef || tx.txId)}
                                    onClick={() => void handleCancelPending(tx.txId)}
                                    className="inline-flex items-center rounded-md border border-rose-400/35 bg-rose-500/10 px-2 py-0.5 text-[10px] font-semibold text-rose-200 hover:bg-rose-500/20 disabled:opacity-50 cursor-pointer"
                                  >
                                    Annuler
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
};
