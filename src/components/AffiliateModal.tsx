import React, { useCallback, useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  ArrowRightLeft,
  Check,
  Copy,
  Gift,
  LogIn,
  Share2,
  Users,
  X,
} from 'lucide-react';
import {
  AFFILIATE_MIN_QUALIFY_DEPOSIT_XOF,
  AFFILIATE_MIN_TRANSFER_XOF,
  AFFILIATE_REFEREE_BONUS_XOF,
  AFFILIATE_REFERRER_BONUS_XOF,
} from '../game/saspay';
import {
  applyReferralCode,
  getPendingReferralCode,
  listUserReferrals,
  transferAffiliateToMain,
} from '../services/walletService';
import type { PublicAffiliateRules, ReferralRecord, UserProfile } from '../types/wallet';

interface AffiliateModalProps {
  isOpen: boolean;
  onClose: () => void;
  user: User | null;
  profile: UserProfile | null;
  affiliateRules?: PublicAffiliateRules;
  onSignIn: () => Promise<void>;
  onRefreshProfile: () => Promise<void>;
}

export const AffiliateModal: React.FC<AffiliateModalProps> = ({
  isOpen,
  onClose,
  user,
  profile,
  affiliateRules,
  onSignIn,
  onRefreshProfile,
}) => {
  const referrerBonus = affiliateRules?.referrerBonusXof ?? AFFILIATE_REFERRER_BONUS_XOF;
  const refereeBonus = affiliateRules?.refereeBonusXof ?? AFFILIATE_REFEREE_BONUS_XOF;
  const commissionPct = affiliateRules?.depositCommissionPercent ?? 5;
  const minQualify = affiliateRules?.minQualifyDepositXof ?? AFFILIATE_MIN_QUALIFY_DEPOSIT_XOF;
  const minTransfer = affiliateRules?.minTransferXof ?? AFFILIATE_MIN_TRANSFER_XOF;

  const [referrals, setReferrals] = useState<ReferralRecord[]>([]);
  const [codeInput, setCodeInput] = useState<string>('');
  const [copied, setCopied] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  const referralUrl =
    typeof window !== 'undefined' && profile
      ? `${window.location.origin}/?ref=${profile.referralCode}`
      : '';

  const loadReferrals = useCallback(async () => {
    if (!user) return;
    try {
      const list = await listUserReferrals(user.uid);
      setReferrals(list);
    } catch {
      // Ignore load error gracefully
    }
  }, [user]);

  useEffect(() => {
    if (!isOpen) return;
    setFeedback(null);
    const pending = getPendingReferralCode();
    if (pending && !profile?.referredByUid) {
      setCodeInput((prev) => prev || pending);
    }
    void loadReferrals();
  }, [isOpen, loadReferrals, profile?.referredByUid]);

  if (!isOpen) return null;

  const handleCopy = async () => {
    if (!referralUrl) return;
    try {
      await navigator.clipboard.writeText(referralUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setFeedback({ kind: 'error', text: 'Copiez le lien manuellement.' });
    }
  };

  const whatsappShareUrl =
    referralUrl && profile
      ? `https://wa.me/?text=${encodeURIComponent(
          `Rejoins BETCASHIN et reçois ${refereeBonus} XOF bonus sur ton 1er dépôt ! Mon code : ${profile.referralCode} → ${referralUrl}`
        )}`
      : '#';

  const handleApplyCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !profile) return;
    setLoading(true);
    setFeedback(null);
    try {
      const ownerLabel = await applyReferralCode(user, profile, codeInput);
      await onRefreshProfile();
      setCodeInput('');
      setFeedback({
        kind: 'success',
        text: `Parrainage activé avec ${ownerLabel} ! Déposez au moins ${minQualify.toLocaleString('fr-FR')} XOF pour recevoir +${refereeBonus} XOF.`,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Impossible d’appliquer ce code.',
      });
    } finally {
      setLoading(false);
    }
  };

  const handleTransfer = async () => {
    if (!user || !profile) return;
    setLoading(true);
    setFeedback(null);
    try {
      await transferAffiliateToMain(user, profile, profile.affiliateBalanceXof);
      await onRefreshProfile();
      setFeedback({
        kind: 'success',
        text: `${profile.affiliateBalanceXof.toLocaleString('fr-FR')} XOF transférés vers votre solde de jeu.`,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Transfert impossible.',
      });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 p-0 sm:p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="affiliate-modal-title"
      onClick={onClose}
    >
      <div
        className="flex max-h-[92dvh] w-full sm:max-w-lg flex-col rounded-t-3xl sm:rounded-2xl border border-white/10 bg-[#0F1626] text-left shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 border-b border-white/10 px-5 py-4">
          <div>
            <h2 id="affiliate-modal-title" className="font-display text-xl font-bold text-[#E2B857]">
              Programme d’affiliation
            </h2>
            <p className="mt-0.5 text-xs text-[#F4F1EA]/65">
              +{referrerBonus.toLocaleString('fr-FR')} XOF / filleul qualifié · {commissionPct} % sur chaque dépôt
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="flex h-10 w-10 items-center justify-center rounded-xl text-[#F4F1EA]/70 hover:bg-white/10 hover:text-[#F4F1EA] cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {!user || !profile ? (
          <div className="p-6 text-center space-y-4">
            <Gift className="mx-auto h-10 w-10 text-[#E2B857]" aria-hidden="true" />
            <p className="text-sm text-[#F4F1EA]/85 leading-relaxed">
              Connectez-vous pour obtenir votre lien de parrainage unique, suivre vos filleuls et toucher <strong>{commissionPct} % de commission</strong> sur leurs dépôts.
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
          <div className="flex-1 overflow-y-auto p-5 space-y-4">
            {feedback && (
              <div
                role="status"
                className={`rounded-xl border p-3 text-xs sm:text-sm ${
                  feedback.kind === 'success'
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                    : 'border-rose-500/40 bg-rose-500/10 text-rose-200'
                }`}
              >
                {feedback.text}
              </div>
            )}

            {/* KPI row */}
            <div className="grid grid-cols-3 gap-2">
              <div className="rounded-xl border border-white/10 bg-[#080C16]/70 p-3">
                <span className="text-[11px] text-[#F4F1EA]/60">Filleuls</span>
                <p className="mt-1 font-mono text-lg font-bold text-[#F4F1EA] tabular-nums">
                  {referrals.length}
                </p>
              </div>
              <div className="rounded-xl border border-white/10 bg-[#080C16]/70 p-3">
                <span className="text-[11px] text-[#F4F1EA]/60">Qualifiés</span>
                <p className="mt-1 font-mono text-lg font-bold text-emerald-400 tabular-nums">
                  {profile.totalReferrals}
                </p>
              </div>
              <div className="rounded-xl border border-white/10 bg-[#080C16]/70 p-3">
                <span className="text-[11px] text-[#F4F1EA]/60">Gains dispo</span>
                <p className="mt-1 font-mono text-lg font-bold text-[#E2B857] tabular-nums">
                  {profile.affiliateBalanceXof.toLocaleString('fr-FR')}
                </p>
              </div>
            </div>

            {/* Transfer affiliate balance to main wallet */}
            {profile.affiliateBalanceXof > 0 && (
              <button
                type="button"
                disabled={loading || profile.affiliateBalanceXof < minTransfer}
                onClick={() => void handleTransfer()}
                className="w-full inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-2 text-xs sm:text-sm font-bold text-[#080C16] hover:bg-emerald-400 disabled:opacity-45 cursor-pointer"
              >
                <ArrowRightLeft className="h-4 w-4" aria-hidden="true" />
                <span>
                  Transférer {profile.affiliateBalanceXof.toLocaleString('fr-FR')} XOF vers mon solde jeu
                </span>
              </button>
            )}

            {/* Referral Link & Share */}
            <div className="rounded-xl border border-white/10 bg-[#080C16]/65 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[#F4F1EA]/70">Votre code unique</span>
                <strong className="font-mono text-sm font-bold tracking-wider text-[#E2B857]">
                  {profile.referralCode}
                </strong>
              </div>
              <input
                type="text"
                readOnly
                value={referralUrl}
                aria-label="Lien de parrainage"
                className="w-full min-h-[40px] rounded-lg border border-white/10 bg-[#0F1626] px-3 font-mono text-xs text-[#F4F1EA]/85"
              />
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopy()}
                  className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-[#E2B857]/50 bg-[#0F1626] px-3 text-xs font-semibold text-[#E2B857] hover:bg-[#151F33] cursor-pointer"
                >
                  {copied ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
                  <span>{copied ? 'Copié' : 'Copier le lien'}</span>
                </button>
                <a
                  href={whatsappShareUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-[#E2B857] px-3 text-xs font-bold text-[#080C16] hover:bg-[#ECC86E] cursor-pointer"
                >
                  <Share2 className="h-4 w-4" aria-hidden="true" />
                  <span>Partager WhatsApp</span>
                </a>
              </div>
            </div>

            {/* Bind a referral code if not already bound */}
            {!profile.referredByUid && (
              <form
                onSubmit={handleApplyCode}
                className="rounded-xl border border-white/10 bg-[#080C16]/65 p-4 space-y-2.5"
              >
                <label htmlFor="ref-code-input" className="block text-xs font-medium text-[#F4F1EA]/80">
                  Vous avez un code parrain ? (+{refereeBonus.toLocaleString('fr-FR')} XOF sur votre 1er dépôt ≥ {minQualify.toLocaleString('fr-FR')} XOF)
                </label>
                <div className="flex gap-2">
                  <input
                    id="ref-code-input"
                    type="text"
                    maxLength={12}
                    placeholder="EX. AB12CD34"
                    value={codeInput}
                    onChange={(e) => setCodeInput(e.target.value.toUpperCase())}
                    className="flex-1 min-h-[42px] rounded-xl border border-white/15 bg-[#0F1626] px-3 font-mono text-sm uppercase text-[#F4F1EA] focus:border-[#E2B857] focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={loading || codeInput.trim().length < 6}
                    className="min-h-[42px] rounded-xl bg-[#E2B857] px-4 text-xs font-bold text-[#080C16] hover:bg-[#ECC86E] disabled:opacity-45 cursor-pointer"
                  >
                    Valider
                  </button>
                </div>
              </form>
            )}

            {/* Referred players list */}
            <div>
              <h3 className="flex items-center gap-1.5 text-xs font-semibold text-[#F4F1EA]/70 mb-2">
                <Users className="h-3.5 w-3.5 text-[#E2B857]" aria-hidden="true" />
                <span>Vos filleuls ({referrals.length})</span>
              </h3>
              {referrals.length === 0 ? (
                <p className="rounded-xl border border-white/8 bg-[#080C16]/50 p-4 text-center text-xs text-[#F4F1EA]/50">
                  Partagez votre lien pour commencer à cumuler des commissions.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {referrals.map((r) => (
                    <div
                      key={r.referralId}
                      className="flex items-center justify-between gap-2 rounded-xl border border-white/8 bg-[#080C16]/65 px-3 py-2 text-xs"
                    >
                      <div>
                        <p className="font-semibold text-[#F4F1EA]">{r.referredLabel}</p>
                        <p className="text-[11px] text-[#F4F1EA]/55">
                          {r.qualified ? 'Qualifié (1er dépôt effectué)' : 'En attente de 1er dépôt'}
                        </p>
                      </div>
                      <span className="font-mono font-bold text-[#E2B857] tabular-nums">
                        +{(r.bonusPaidXof + r.commissionEarnedXof).toLocaleString('fr-FR')} XOF
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
