import React, { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  KeyRound,
  Mail,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  changeOwnPassword,
  isSyntheticEmailAddress,
  saveOwnRecoveryEmail,
  sendForgotPasswordEmail,
} from '../services/walletService';
import type { UserProfile } from '../types/wallet';

interface AccountSecurityModalProps {
  isOpen: boolean;
  onClose: () => void;
  user: User | null;
  profile: UserProfile | null;
  onRefreshProfile: () => Promise<void>;
}

function getPasswordStrength(pw: string): { score: number; label: string; colorClass: string } {
  if (!pw) return { score: 0, label: '', colorClass: 'bg-white/10' };
  let score = 0;
  if (pw.length >= 8) score += 1;
  if (pw.length >= 12) score += 1;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) score += 1;
  if (/\d/.test(pw)) score += 1;
  if (/[^a-zA-Z0-9]/.test(pw)) score += 1;
  if (score <= 2) return { score: 1, label: 'Faible', colorClass: 'bg-rose-400' };
  if (score <= 3) return { score: 2, label: 'Moyen', colorClass: 'bg-amber-400' };
  return { score: 3, label: 'Fort', colorClass: 'bg-emerald-400' };
}

export const AccountSecurityModal: React.FC<AccountSecurityModalProps> = ({
  isOpen,
  onClose,
  user,
  profile,
  onRefreshProfile,
}) => {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [recoveryEmail, setRecoveryEmail] = useState('');
  const [busy, setBusy] = useState<'password' | 'recovery' | 'googleReset' | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [copiedId, setCopiedId] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setFeedback(null);
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setRecoveryEmail(profile?.recoveryEmail || '');
  }, [isOpen, profile?.recoveryEmail]);

  if (!isOpen || !user || !profile) return null;

  const isSynthetic = isSyntheticEmailAddress(user.email);
  const hasPasswordProvider = user.providerData.some((p) => p.providerId === 'password');
  const strength = getPasswordStrength(newPassword);

  const handleClose = () => {
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setFeedback(null);
    onClose();
  };

  const handleCopyAccess = async () => {
    const label = [
      'BETCASHIN — Fiche de compte',
      `ID joueur : ${profile.playerId || '—'}`,
      `Compte : ${isSynthetic ? 'Connexion par ID' : profile.email}`,
      `Pays : ${profile.country || '—'}`,
      `Devise : ${profile.currency || 'XOF'}`,
    ].join('\n');
    try {
      await navigator.clipboard.writeText(label);
      setCopiedId(true);
      window.setTimeout(() => setCopiedId(false), 2000);
    } catch {
      // Clipboard optional
    }
  };

  const handleDownloadCard = () => {
    const content = [
      'BETCASHIN — FICHE D’ACCÈS JOUEUR',
      '=======================================',
      `ID joueur      : ${profile.playerId || '—'}`,
      `Type de compte : ${isSynthetic ? 'ID & mot de passe' : profile.email}`,
      `Pays           : ${profile.country || '—'}`,
      `Devise         : ${profile.currency || 'XOF'}`,
      `Email secours  : ${profile.recoveryEmail || 'Non défini'}`,
      '',
      'Sécurité : par protection, votre mot de passe n’est jamais stocké en clair.',
      'Conservez-le dans un gestionnaire de mots de passe ou en lieu sûr.',
    ].join('\n');
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ronde-des-fruits-fiche-${profile.playerId || 'compte'}.txt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    if (newPassword.length < 8) {
      setFeedback({ kind: 'error', text: 'Le nouveau mot de passe doit contenir au moins 8 caractères.' });
      return;
    }
    if (newPassword !== confirmPassword) {
      setFeedback({ kind: 'error', text: 'Les deux nouveaux mots de passe ne correspondent pas.' });
      return;
    }
    setBusy('password');
    try {
      await changeOwnPassword(user, currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      await onRefreshProfile();
      setFeedback({
        kind: 'success',
        text: 'Mot de passe modifié avec succès. Conservez-le en lieu sûr.',
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Modification impossible.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleSendResetForRealEmail = async () => {
    if (!user.email || isSynthetic) return;
    setFeedback(null);
    setBusy('googleReset');
    try {
      await sendForgotPasswordEmail(user.email);
      setFeedback({
        kind: 'success',
        text: `Un lien pour définir ou réinitialiser votre mot de passe a été envoyé à ${user.email}.`,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Envoi impossible.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleSaveRecoveryEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setBusy('recovery');
    try {
      await saveOwnRecoveryEmail(user, recoveryEmail);
      await onRefreshProfile();
      setFeedback({
        kind: 'success',
        text: recoveryEmail.trim()
          ? 'Email de secours enregistré.'
          : 'Email de secours retiré.',
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Enregistrement impossible.',
      });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[75] flex items-end sm:items-center justify-center bg-black/75 p-0 sm:p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="security-modal-title"
      onClick={handleClose}
    >
      <div
        className="w-full max-h-[92dvh] sm:max-w-md flex flex-col rounded-t-3xl sm:rounded-2xl border border-white/[0.1] bg-[#0F1626] text-left shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="shrink-0 flex items-start justify-between gap-4 border-b border-white/[0.08] px-5 py-4">
          <div>
            <h2 id="security-modal-title" className="font-display text-xl font-bold text-[#E2B857]">
              Sécurité du compte
            </h2>
            <p className="mt-0.5 text-xs text-[#F4F1EA]/60">
              Identifiant, mot de passe et email de secours
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Fermer la sécurité du compte"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[#F4F1EA]/65 hover:bg-white/[0.08] hover:text-[#F4F1EA] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {profile.mustChangePassword && (
            <div role="alert" className="rounded-xl border border-amber-400/30 bg-amber-500/10 p-3 text-xs text-amber-100 leading-relaxed">
              Un mot de passe temporaire a été appliqué par l’administrateur. Pour protéger votre compte, modifiez-le maintenant.
            </div>
          )}

          {feedback && (
            <div
              role="status"
              className={`rounded-xl border p-3 text-xs leading-relaxed ${
                feedback.kind === 'success'
                  ? 'border-emerald-400/25 bg-emerald-500/10 text-emerald-200'
                  : 'border-rose-400/25 bg-rose-500/10 text-rose-200'
              }`}
            >
              {feedback.text}
            </div>
          )}

          {/* Account access summary card */}
          <section className="rounded-xl border border-white/[0.08] bg-[#080C16] p-4 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs text-[#F4F1EA]/55">ID joueur</span>
              <span className="font-mono text-lg font-bold tracking-wider text-[#E2B857] select-all">
                {profile.playerId || '—'}
              </span>
            </div>
            <div className="border-t border-white/[0.06] pt-2.5 flex items-center justify-between gap-3 text-xs">
              <span className="text-[#F4F1EA]/55">Compte</span>
              <span className="truncate font-medium text-[#F4F1EA]/85">
                {isSynthetic ? 'Connexion par ID & mot de passe' : profile.email}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                onClick={() => void handleCopyAccess()}
                className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#151F33] px-3 text-xs font-medium text-[#F4F1EA] hover:border-[#E2B857]/50 cursor-pointer"
              >
                {copiedId ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                <span>{copiedId ? 'Copié' : 'Copier fiche'}</span>
              </button>
              <button
                type="button"
                onClick={handleDownloadCard}
                className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#151F33] px-3 text-xs font-medium text-[#F4F1EA] hover:border-[#E2B857]/50 cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Fiche .txt</span>
              </button>
            </div>
            <p className="text-[11px] text-[#F4F1EA]/45 flex items-start gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5 shrink-0 mt-0.5 text-emerald-400/80" aria-hidden="true" />
              <span>Par sécurité, votre mot de passe n’est jamais stocké en clair dans la base de données.</span>
            </p>
          </section>

          {/* Change password section */}
          <section className="space-y-3">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-[#F4F1EA]">
              <KeyRound className="h-4 w-4 text-[#E2B857]" aria-hidden="true" />
              <span>Modifier le mot de passe</span>
            </h3>

            {hasPasswordProvider ? (
              <form onSubmit={(e) => void handleChangePassword(e)} className="space-y-3">
                <div>
                  <label htmlFor="sec-current-pw" className="block text-xs text-[#F4F1EA]/65 mb-1">
                    Mot de passe actuel
                  </label>
                  <div className="relative">
                    <input
                      id="sec-current-pw"
                      type={showCurrent ? 'text' : 'password'}
                      autoComplete="current-password"
                      value={currentPassword}
                      onChange={(e) => setCurrentPassword(e.target.value)}
                      required
                      className="h-10 w-full rounded-xl border border-white/[0.12] bg-[#080C16] pl-3 pr-10 text-sm text-[#F4F1EA] focus:border-[#E2B857] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowCurrent((v) => !v)}
                      aria-label={showCurrent ? 'Masquer' : 'Afficher'}
                      className="absolute right-2 top-1/2 -translate-y-1/2 flex h-7 w-7 items-center justify-center rounded-lg text-[#F4F1EA]/50 hover:text-[#F4F1EA] cursor-pointer"
                    >
                      {showCurrent ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label htmlFor="sec-new-pw" className="block text-xs text-[#F4F1EA]/65 mb-1">
                    Nouveau mot de passe (8 caractères min.)
                  </label>
                  <div className="relative">
                    <input
                      id="sec-new-pw"
                      type={showNew ? 'text' : 'password'}
                      autoComplete="new-password"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      required
                      minLength={8}
                      className="h-10 w-full rounded-xl border border-white/[0.12] bg-[#080C16] pl-3 pr-10 text-sm text-[#F4F1EA] focus:border-[#E2B857] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowNew((v) => !v)}
                      aria-label={showNew ? 'Masquer' : 'Afficher'}
                      className="absolute right-2 top-1/2 -translate-y-1/2 flex h-7 w-7 items-center justify-center rounded-lg text-[#F4F1EA]/50 hover:text-[#F4F1EA] cursor-pointer"
                    >
                      {showNew ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                  {newPassword && (
                    <div className="mt-1.5 flex items-center gap-2">
                      <div className="flex-1 grid grid-cols-3 gap-1 h-1">
                        {[1, 2, 3].map((step) => (
                          <span
                            key={step}
                            className={`rounded-full ${strength.score >= step ? strength.colorClass : 'bg-white/10'}`}
                          />
                        ))}
                      </div>
                      <span className="text-[11px] font-medium text-[#F4F1EA]/65">{strength.label}</span>
                    </div>
                  )}
                </div>

                <div>
                  <label htmlFor="sec-confirm-pw" className="block text-xs text-[#F4F1EA]/65 mb-1">
                    Confirmer le nouveau mot de passe
                  </label>
                  <input
                    id="sec-confirm-pw"
                    type={showNew ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    required
                    minLength={8}
                    className="h-10 w-full rounded-xl border border-white/[0.12] bg-[#080C16] px-3 text-sm text-[#F4F1EA] focus:border-[#E2B857] focus:outline-none"
                  />
                </div>

                <button
                  type="submit"
                  disabled={busy !== null}
                  className="w-full min-h-[42px] rounded-xl bg-[#E2B857] text-xs font-bold text-[#080C16] hover:bg-[#ECC86E] disabled:opacity-50 cursor-pointer"
                >
                  {busy === 'password' ? 'Mise à jour…' : 'Enregistrer le nouveau mot de passe'}
                </button>
              </form>
            ) : (
              <div className="rounded-xl border border-white/[0.08] bg-[#080C16] p-3.5 space-y-2.5 text-xs text-[#F4F1EA]/70">
                <p>
                  Vous êtes connecté via <strong>Google</strong>. Vous pouvez également recevoir un lien sur{' '}
                  <strong className="text-[#F4F1EA]">{user.email}</strong> pour définir un mot de passe.
                </p>
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => void handleSendResetForRealEmail()}
                  className="min-h-[36px] rounded-lg border border-[#E2B857]/45 bg-[#151F33] px-3 text-xs font-semibold text-[#E2B857] hover:bg-[#E2B857]/10 disabled:opacity-50 cursor-pointer"
                >
                  {busy === 'googleReset' ? 'Envoi…' : 'Envoyer un lien par email'}
                </button>
              </div>
            )}
          </section>

          {/* Optional Recovery Email section */}
          <section className="border-t border-white/[0.08] pt-4 space-y-2.5">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-[#F4F1EA]">
              <Mail className="h-4 w-4 text-[#E2B857]" aria-hidden="true" />
              <span>Email de secours (optionnel)</span>
            </h3>
            <p className="text-[11px] text-[#F4F1EA]/55 leading-relaxed">
              Permet à l’administrateur de vérifier votre identité plus rapidement si vous perdez votre mot de passe.
            </p>
            <form onSubmit={(e) => void handleSaveRecoveryEmail(e)} className="flex gap-2">
              <input
                type="email"
                placeholder="ex. votre@email.com"
                value={recoveryEmail}
                onChange={(e) => setRecoveryEmail(e.target.value)}
                className="flex-1 min-w-0 h-10 rounded-xl border border-white/[0.12] bg-[#080C16] px-3 text-xs text-[#F4F1EA] placeholder:text-[#F4F1EA]/30 focus:border-[#E2B857] focus:outline-none"
              />
              <button
                type="submit"
                disabled={busy !== null}
                className="shrink-0 h-10 rounded-xl border border-white/[0.14] bg-[#151F33] px-3.5 text-xs font-semibold text-[#F4F1EA] hover:border-[#E2B857]/50 disabled:opacity-50 cursor-pointer"
              >
                {busy === 'recovery' ? '…' : 'Sauver'}
              </button>
            </form>
          </section>
        </div>
      </div>
    </div>
  );
};
