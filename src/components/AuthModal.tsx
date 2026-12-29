import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  Gift,
  KeyRound,
  LogIn,
  ShieldCheck,
  Tag,
  UserPlus,
  X,
} from 'lucide-react';
import {
  captureReferralFromUrl,
  loginWithPlayerId,
  registerWithGeneratedId,
  requestIdPasswordReset,
  sendForgotPasswordEmail,
} from '../services/walletService';

interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  onGoogleSignIn: () => Promise<void>;
  onAuthSuccess: () => Promise<void>;
}

type AuthTab = 'login' | 'register';
type BonusChoice = 'welcome' | 'deposit_boost' | 'none';
type LegalView = 'terms' | 'privacy' | null;
type ForgotMode = 'id' | 'email';

const COUNTRIES: { code: string; label: string; defaultCurrency: string }[] = [
  { code: 'BF', label: 'Burkina Faso', defaultCurrency: 'XOF' },
  { code: 'CI', label: 'Côte d’Ivoire', defaultCurrency: 'XOF' },
  { code: 'SN', label: 'Sénégal', defaultCurrency: 'XOF' },
  { code: 'ML', label: 'Mali', defaultCurrency: 'XOF' },
  { code: 'TG', label: 'Togo', defaultCurrency: 'XOF' },
  { code: 'BJ', label: 'Bénin', defaultCurrency: 'XOF' },
  { code: 'NE', label: 'Niger', defaultCurrency: 'XOF' },
  { code: 'GW', label: 'Guinée-Bissau', defaultCurrency: 'XOF' },
  { code: 'CM', label: 'Cameroun', defaultCurrency: 'XAF' },
  { code: 'GA', label: 'Gabon', defaultCurrency: 'XAF' },
  { code: 'CG', label: 'Congo', defaultCurrency: 'XAF' },
  { code: 'CD', label: 'RD Congo', defaultCurrency: 'XOF' },
  { code: 'GN', label: 'Guinée', defaultCurrency: 'XOF' },
  { code: 'OTHER', label: 'Autre pays', defaultCurrency: 'XOF' },
];

const CURRENCIES: { code: string; label: string }[] = [
  { code: 'XOF', label: 'XOF — Franc CFA (UEMOA)' },
  { code: 'XAF', label: 'XAF — Franc CFA (CEMAC)' },
  { code: 'EUR', label: 'EUR — Euro' },
  { code: 'USD', label: 'USD — Dollar US' },
];

const BONUS_OPTIONS: { id: BonusChoice; title: string; subtitle: string }[] = [
  {
    id: 'welcome',
    title: 'Bonus bienvenue',
    subtitle: '+500 XOF offerts à la création (mode Jouer actif)',
  },
  {
    id: 'deposit_boost',
    title: 'Pack 1er dépôt',
    subtitle: 'Bonus bienvenue + priorité offres 1er dépôt',
  },
  {
    id: 'none',
    title: 'Refuser les bonus',
    subtitle: 'Compte standard sans bonus automatique',
  },
];

export const AuthModal: React.FC<AuthModalProps> = ({
  isOpen,
  onClose,
  onGoogleSignIn,
  onAuthSuccess,
}) => {
  const [tab, setTab] = useState<AuthTab>('login');
  const [playerId, setPlayerId] = useState('');
  const [password, setPassword] = useState('');
  const [country, setCountry] = useState('BF');
  const [currency, setCurrency] = useState('XOF');
  const [bonusChoice, setBonusChoice] = useState<BonusChoice>('welcome');
  const [promoCode, setPromoCode] = useState('');
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [legalView, setLegalView] = useState<LegalView>(null);
  const [forgotOpen, setForgotOpen] = useState(false);
  const [forgotMode, setForgotMode] = useState<ForgotMode>('id');
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotContact, setForgotContact] = useState('');
  const [forgotDoneMessage, setForgotDoneMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdCreds, setCreatedCreds] = useState<{
    playerId: string;
    password: string;
    country: string;
    currency: string;
    bonusChoice: BonusChoice;
  } | null>(null);
  const [copied, setCopied] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const ref = captureReferralFromUrl();
    if (ref) {
      setPromoCode((prev) => prev || ref);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const countryLabel = COUNTRIES.find((c) => c.code === country)?.label || country;
  const bonusLabel = BONUS_OPTIONS.find((b) => b.id === bonusChoice)?.title || 'Bonus bienvenue';

  const handleClose = () => {
    setError(null);
    setLegalView(null);
    setForgotOpen(false);
    setForgotDoneMessage(null);
    setCreatedCreds(null);
    setPassword('');
    onClose();
  };

  const handleForgotSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setForgotDoneMessage(null);
    setBusy(true);
    try {
      if (forgotMode === 'email') {
        await sendForgotPasswordEmail(forgotEmail);
        setForgotDoneMessage(
          'Si cette adresse correspond à un compte, un lien de réinitialisation vient d’être envoyé par email.'
        );
      } else {
        const res = await requestIdPasswordReset(playerId, forgotContact);
        setForgotDoneMessage(res.message);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Demande impossible pour le moment.');
    } finally {
      setBusy(false);
    }
  };

  const handleCountryChange = (nextCode: string) => {
    setCountry(nextCode);
    const meta = COUNTRIES.find((c) => c.code === nextCode);
    if (meta) {
      setCurrency(meta.defaultCurrency);
    }
  };

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await loginWithPlayerId(playerId, password);
      await onAuthSuccess();
      handleClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Connexion impossible.');
    } finally {
      setBusy(false);
    }
  };

  const handleOneClickRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!acceptedTerms) {
      setError('Veuillez accepter les Conditions générales et la Politique de confidentialité.');
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const res = await registerWithGeneratedId({
        country,
        currency,
        bonusChoice,
        promoCode,
        acceptedTerms,
      });
      setCreatedCreds({
        playerId: res.playerId,
        password: res.password,
        country: res.country,
        currency: res.currency,
        bonusChoice: res.bonusChoice,
      });
      await onAuthSuccess();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Inscription impossible.');
    } finally {
      setBusy(false);
    }
  };

  const handleGoogleClick = async () => {
    setError(null);
    setBusy(true);
    try {
      await onGoogleSignIn();
      handleClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Connexion Google annulée.');
    } finally {
      setBusy(false);
    }
  };

  const handleCopyCreds = async () => {
    if (!createdCreds) return;
    const text = `BETCASHIN\nID joueur : ${createdCreds.playerId}\nMot de passe : ${createdCreds.password}\nPays : ${COUNTRIES.find((c) => c.code === createdCreds.country)?.label || createdCreds.country}\nDevise : ${createdCreds.currency}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard optional
    }
  };

  const handleDownloadCreds = () => {
    if (!createdCreds) return;
    const content = [
      'BETCASHIN — ACCÈS JOUEUR',
      '================================',
      `ID joueur    : ${createdCreds.playerId}`,
      `Mot de passe : ${createdCreds.password}`,
      `Pays         : ${COUNTRIES.find((c) => c.code === createdCreds.country)?.label || createdCreds.country}`,
      `Devise       : ${createdCreds.currency}`,
      `Bonus        : ${BONUS_OPTIONS.find((b) => b.id === createdCreds.bonusChoice)?.title || createdCreds.bonusChoice}`,
      '',
      'Conservez ce fichier en lieu sûr.',
      'Ne partagez jamais votre mot de passe.',
    ].join('\n');
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ronde-des-fruits-id-${createdCreds.playerId}.txt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-black/75 p-0 sm:p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
      onClick={createdCreds ? undefined : handleClose}
    >
      <div
        className="w-full max-h-[92dvh] sm:max-w-md flex flex-col rounded-t-3xl sm:rounded-2xl border border-white/[0.1] bg-[#0F1626] text-left shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="shrink-0 flex items-start justify-between gap-4 border-b border-white/[0.08] px-5 py-4">
          <div className="min-w-0">
            <h2 id="auth-modal-title" className="font-display text-xl font-bold text-[#E2B857]">
              {legalView === 'terms'
                ? 'Conditions générales'
                : legalView === 'privacy'
                ? 'Politique de confidentialité'
                : forgotOpen
                ? 'Mot de passe oublié'
                : createdCreds
                ? 'Compte créé'
                : tab === 'register'
                ? 'Inscription en un clic'
                : 'Connexion joueur'}
            </h2>
            <p className="mt-0.5 text-xs text-[#F4F1EA]/60">
              {legalView
                ? 'Informations essentielles avant inscription'
                : forgotOpen
                ? 'Récupérez l’accès à votre compte en toute sécurité'
                : createdCreds
                ? 'Notez vos identifiants avant de fermer cette fenêtre.'
                : tab === 'register'
                ? 'Votre identifiant unique (1, 2, 3…) est généré automatiquement.'
                : 'Google ou accès rapide par ID & mot de passe'}
            </p>
          </div>
          <button
            type="button"
            onClick={
              legalView
                ? () => setLegalView(null)
                : forgotOpen
                ? () => {
                    setForgotOpen(false);
                    setError(null);
                    setForgotDoneMessage(null);
                  }
                : handleClose
            }
            aria-label={legalView || forgotOpen ? 'Retour' : 'Fermer la connexion'}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[#F4F1EA]/65 hover:bg-white/[0.08] hover:text-[#F4F1EA] cursor-pointer"
          >
            {legalView || forgotOpen ? <ArrowLeft className="h-4 w-4" /> : <X className="h-4 w-4" />}
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {forgotOpen ? (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-1 rounded-xl border border-white/[0.08] bg-[#080C16] p-1">
                <button
                  type="button"
                  onClick={() => {
                    setForgotMode('id');
                    setError(null);
                    setForgotDoneMessage(null);
                  }}
                  className={`min-h-[36px] rounded-lg text-xs font-semibold cursor-pointer ${
                    forgotMode === 'id' ? 'bg-[#E2B857] text-[#080C16] font-bold' : 'text-[#F4F1EA]/70 hover:text-[#F4F1EA]'
                  }`}
                >
                  Par ID joueur
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setForgotMode('email');
                    setError(null);
                    setForgotDoneMessage(null);
                  }}
                  className={`min-h-[36px] rounded-lg text-xs font-semibold cursor-pointer ${
                    forgotMode === 'email' ? 'bg-[#E2B857] text-[#080C16] font-bold' : 'text-[#F4F1EA]/70 hover:text-[#F4F1EA]'
                  }`}
                >
                  Par Email
                </button>
              </div>

              {error && (
                <div role="alert" className="rounded-xl border border-rose-400/25 bg-rose-500/10 p-3 text-xs text-rose-200 leading-relaxed">
                  {error}
                </div>
              )}

              {forgotDoneMessage ? (
                <div role="status" className="rounded-xl border border-emerald-400/25 bg-emerald-500/10 p-3.5 text-xs text-emerald-200 leading-relaxed space-y-3">
                  <p>{forgotDoneMessage}</p>
                  <button
                    type="button"
                    onClick={() => {
                      setForgotOpen(false);
                      setForgotDoneMessage(null);
                      setError(null);
                    }}
                    className="w-full min-h-[40px] rounded-xl bg-[#E2B857] text-xs font-bold text-[#080C16] cursor-pointer"
                  >
                    Retour à la connexion
                  </button>
                </div>
              ) : (
                <form onSubmit={(e) => void handleForgotSubmit(e)} className="space-y-3">
                  {forgotMode === 'id' ? (
                    <>
                      <p className="text-xs text-[#F4F1EA]/65 leading-relaxed">
                        Les comptes créés en 1 clic n’ont pas d’email public : indiquez votre ID joueur pour demander un nouveau mot de passe temporaire à l’administrateur.
                      </p>
                      <div>
                        <label htmlFor="forgot-id" className="block text-xs font-medium text-[#F4F1EA]/70 mb-1">
                          Identifiant joueur
                        </label>
                        <input
                          id="forgot-id"
                          type="text"
                          placeholder="Ex. 1, 2, 3…"
                          value={playerId}
                          onChange={(e) => setPlayerId(e.target.value)}
                          required
                          className="h-11 w-full rounded-xl border border-white/[0.12] bg-[#080C16] px-3.5 font-mono text-sm text-[#F4F1EA] placeholder:text-[#F4F1EA]/30 focus:border-[#E2B857] focus:outline-none"
                        />
                      </div>
                      <div>
                        <label htmlFor="forgot-contact" className="block text-xs font-medium text-[#F4F1EA]/70 mb-1">
                          Téléphone ou email de contact (optionnel)
                        </label>
                        <input
                          id="forgot-contact"
                          type="text"
                          maxLength={120}
                          placeholder="Pour vérification plus rapide"
                          value={forgotContact}
                          onChange={(e) => setForgotContact(e.target.value)}
                          className="h-11 w-full rounded-xl border border-white/[0.12] bg-[#080C16] px-3.5 text-sm text-[#F4F1EA] placeholder:text-[#F4F1EA]/30 focus:border-[#E2B857] focus:outline-none"
                        />
                      </div>
                    </>
                  ) : (
                    <>
                      <p className="text-xs text-[#F4F1EA]/65 leading-relaxed">
                        Saisissez l’adresse email de votre compte pour recevoir un lien sécurisé de réinitialisation.
                      </p>
                      <div>
                        <label htmlFor="forgot-email" className="block text-xs font-medium text-[#F4F1EA]/70 mb-1">
                          Adresse email
                        </label>
                        <input
                          id="forgot-email"
                          type="email"
                          autoComplete="email"
                          placeholder="ex. votre@email.com"
                          value={forgotEmail}
                          onChange={(e) => setForgotEmail(e.target.value)}
                          required
                          className="h-11 w-full rounded-xl border border-white/[0.12] bg-[#080C16] px-3.5 text-sm text-[#F4F1EA] placeholder:text-[#F4F1EA]/30 focus:border-[#E2B857] focus:outline-none"
                        />
                      </div>
                    </>
                  )}
                  <button
                    type="submit"
                    disabled={busy}
                    className="w-full min-h-[44px] rounded-xl bg-[#E2B857] text-xs sm:text-sm font-bold text-[#080C16] hover:bg-[#ECC86E] disabled:opacity-50 cursor-pointer"
                  >
                    {busy
                      ? 'Envoi…'
                      : forgotMode === 'email'
                      ? 'Envoyer le lien de réinitialisation'
                      : 'Demander une réinitialisation'}
                  </button>
                </form>
              )}
            </div>
          ) : legalView === 'terms' ? (
            <div className="space-y-3 text-xs leading-relaxed text-[#F4F1EA]/75">
              <p>
                L’accès au mode Jouer en argent réel est strictement réservé aux personnes majeures (18 ans et plus) résidant dans une juridiction où le jeu est autorisé.
              </p>
              <p>
                Chaque joueur ne peut détenir qu’un seul compte personnel. Les dépôts et retraits transitent par nos canaux agréés (SasPay Mobile Money et Agents vérifiés). Les comptes Administrateur et Agent n’ont pas accès au jeu.
              </p>
              <p>
                Les bonus promotionnels sont crédités selon les conditions en vigueur côté serveur. Les mises et tirages sont déterminés exclusivement côté serveur pour garantir l’équité.
              </p>
              <button
                type="button"
                onClick={() => setLegalView(null)}
                className="mt-2 w-full min-h-[42px] rounded-xl bg-[#E2B857] text-xs font-bold text-[#080C16] hover:bg-[#ECC86E] cursor-pointer"
              >
                Retour à l’inscription
              </button>
            </div>
          ) : legalView === 'privacy' ? (
            <div className="space-y-3 text-xs leading-relaxed text-[#F4F1EA]/75">
              <p>
                Nous collectons uniquement les données nécessaires à la gestion de votre compte joueur : identifiant, pays, devise, choix de bonus, code promo éventuel et historique des transactions.
              </p>
              <p>
                Les mots de passe ne sont jamais stockés en clair ni consultables par les équipes. Les codes OTP de retrait agent sont hachés en SHA-256.
              </p>
              <p>
                Vos données ne sont jamais revendues à des tiers et restent hébergées de manière sécurisée sur notre infrastructure cloud dédiée.
              </p>
              <button
                type="button"
                onClick={() => setLegalView(null)}
                className="mt-2 w-full min-h-[42px] rounded-xl bg-[#E2B857] text-xs font-bold text-[#080C16] hover:bg-[#ECC86E] cursor-pointer"
              >
                Retour à l’inscription
              </button>
            </div>
          ) : createdCreds ? (
            <div className="space-y-4">
              <div className="rounded-xl border border-emerald-400/25 bg-emerald-500/10 p-3.5 text-xs text-emerald-200 flex items-start gap-2.5">
                <ShieldCheck className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>
                  Votre compte est prêt et déjà connecté. Ce mot de passe est affiché une seule fois : enregistrez-le maintenant.
                </span>
              </div>

              <div className="rounded-xl border border-[#E2B857]/30 bg-[#080C16] p-4 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-xs text-[#F4F1EA]/55">ID joueur</span>
                  <span className="font-mono text-xl font-bold tracking-wider text-[#E2B857] select-all">
                    {createdCreds.playerId}
                  </span>
                </div>
                <div className="border-t border-white/[0.08] pt-3 flex items-center justify-between gap-3">
                  <span className="text-xs text-[#F4F1EA]/55">Mot de passe</span>
                  <span className="font-mono text-base font-bold text-[#F4F1EA] select-all">
                    {createdCreds.password}
                  </span>
                </div>
                <div className="border-t border-white/[0.08] pt-3 flex items-center justify-between gap-3 text-xs">
                  <span className="text-[#F4F1EA]/55">Pays · Devise</span>
                  <span className="font-medium text-[#F4F1EA]/85">
                    {COUNTRIES.find((c) => c.code === createdCreds.country)?.label || createdCreds.country} ·{' '}
                    <span className="font-mono text-[#E2B857]">{createdCreds.currency}</span>
                  </span>
                </div>
                <div className="border-t border-white/[0.08] pt-3 flex items-center justify-between gap-3 text-xs">
                  <span className="text-[#F4F1EA]/55">Bonus</span>
                  <span className="font-medium text-emerald-300">
                    {BONUS_OPTIONS.find((b) => b.id === createdCreds.bonusChoice)?.title || bonusLabel}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => void handleCopyCreds()}
                  className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl border border-white/[0.12] bg-[#151F33] px-3 text-xs font-semibold text-[#F4F1EA] hover:border-[#E2B857]/50 cursor-pointer"
                >
                  {copied ? <Check className="h-4 w-4 text-emerald-400" /> : <Copy className="h-4 w-4" />}
                  <span>{copied ? 'Copié' : 'Copier'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleDownloadCreds}
                  className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl border border-white/[0.12] bg-[#151F33] px-3 text-xs font-semibold text-[#F4F1EA] hover:border-[#E2B857]/50 cursor-pointer"
                >
                  <Download className="h-4 w-4" />
                  <span>Télécharger .txt</span>
                </button>
              </div>

              <button
                type="button"
                onClick={handleClose}
                className="w-full min-h-[46px] rounded-xl bg-[#E2B857] text-sm font-bold text-[#080C16] hover:bg-[#ECC86E] cursor-pointer"
              >
                J’ai enregistré mes accès ({countryLabel})
              </button>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-1 rounded-xl border border-white/[0.08] bg-[#080C16] p-1">
                <button
                  type="button"
                  onClick={() => {
                    setTab('login');
                    setError(null);
                  }}
                  className={`inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    tab === 'login' ? 'bg-[#E2B857] text-[#080C16] font-bold' : 'text-[#F4F1EA]/70 hover:text-[#F4F1EA]'
                  }`}
                >
                  <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Connexion ID</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTab('register');
                    setError(null);
                  }}
                  className={`inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    tab === 'register' ? 'bg-[#E2B857] text-[#080C16] font-bold' : 'text-[#F4F1EA]/70 hover:text-[#F4F1EA]'
                  }`}
                >
                  <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Inscription 1 clic</span>
                </button>
              </div>

              {error && (
                <div role="alert" className="rounded-xl border border-rose-400/25 bg-rose-500/10 p-3 text-xs text-rose-200 leading-relaxed">
                  {error}
                </div>
              )}

              {tab === 'login' ? (
                <form onSubmit={(e) => void handleLoginSubmit(e)} className="space-y-3">
                  <div>
                    <label htmlFor="auth-player-id" className="block text-xs font-medium text-[#F4F1EA]/70 mb-1">
                      Identifiant joueur
                    </label>
                    <input
                      id="auth-player-id"
                      type="text"
                      autoComplete="username"
                      placeholder="Ex. 1, 2, 3…"
                      value={playerId}
                      onChange={(e) => setPlayerId(e.target.value)}
                      required
                      className="h-11 w-full rounded-xl border border-white/[0.12] bg-[#080C16] px-3.5 font-mono text-sm tracking-wider text-[#F4F1EA] placeholder:text-[#F4F1EA]/30 focus:border-[#E2B857] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label htmlFor="auth-password" className="block text-xs font-medium text-[#F4F1EA]/70 mb-1">
                      Mot de passe
                    </label>
                    <div className="relative">
                      <input
                        id="auth-password"
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="current-password"
                        placeholder="Votre mot de passe"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        required
                        className="h-11 w-full rounded-xl border border-white/[0.12] bg-[#080C16] pl-3.5 pr-11 text-sm text-[#F4F1EA] placeholder:text-[#F4F1EA]/30 focus:border-[#E2B857] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        aria-label={showPassword ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
                        className="absolute right-2 top-1/2 -translate-y-1/2 flex h-8 w-8 items-center justify-center rounded-lg text-[#F4F1EA]/50 hover:text-[#F4F1EA] cursor-pointer"
                      >
                        {showPassword ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
                      </button>
                    </div>
                  </div>
                  <div className="flex items-center justify-end">
                    <button
                      type="button"
                      onClick={() => {
                        setForgotOpen(true);
                        setError(null);
                        setForgotDoneMessage(null);
                      }}
                      className="text-xs font-medium text-[#E2B857] hover:underline underline-offset-4 cursor-pointer"
                    >
                      Mot de passe oublié ?
                    </button>
                  </div>
                  <button
                    type="submit"
                    disabled={busy}
                    className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#E2B857] text-sm font-bold text-[#080C16] hover:bg-[#ECC86E] disabled:opacity-50 cursor-pointer"
                  >
                    <KeyRound className="h-4 w-4" aria-hidden="true" />
                    <span>{busy ? 'Connexion…' : 'Se connecter avec mon ID'}</span>
                  </button>
                </form>
              ) : (
                <form onSubmit={(e) => void handleOneClickRegister(e)} className="space-y-3.5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="reg-country" className="block text-xs font-medium text-[#F4F1EA]/70 mb-1">
                        Pays
                      </label>
                      <select
                        id="reg-country"
                        value={country}
                        onChange={(e) => handleCountryChange(e.target.value)}
                        className="h-11 w-full rounded-xl border border-white/[0.12] bg-[#080C16] px-3 text-sm text-[#F4F1EA] focus:border-[#E2B857] focus:outline-none"
                      >
                        {COUNTRIES.map((c) => (
                          <option key={c.code} value={c.code}>
                            {c.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label htmlFor="reg-currency" className="block text-xs font-medium text-[#F4F1EA]/70 mb-1">
                        Devise
                      </label>
                      <select
                        id="reg-currency"
                        value={currency}
                        onChange={(e) => setCurrency(e.target.value)}
                        className="h-11 w-full rounded-xl border border-white/[0.12] bg-[#080C16] px-3 text-sm text-[#F4F1EA] focus:border-[#E2B857] focus:outline-none"
                      >
                        {CURRENCIES.map((cur) => (
                          <option key={cur.code} value={cur.code}>
                            {cur.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {currency !== 'XOF' && (
                    <p className="text-[11px] text-[#E2B857]/85">
                      Note : les mises et le portefeuille interne fonctionnent en XOF.
                    </p>
                  )}

                  <fieldset className="space-y-2">
                    <legend className="flex items-center gap-1.5 text-xs font-medium text-[#F4F1EA]/70 mb-1">
                      <Gift className="h-3.5 w-3.5 text-[#E2B857]" aria-hidden="true" />
                      <span>Choisir un bonus</span>
                    </legend>
                    <div className="space-y-1.5">
                      {BONUS_OPTIONS.map((opt) => {
                        const selected = bonusChoice === opt.id;
                        return (
                          <label
                            key={opt.id}
                            className={`flex items-start gap-2.5 rounded-xl border px-3 py-2.5 cursor-pointer transition-colors ${
                              selected
                                ? 'border-[#E2B857]/70 bg-[#E2B857]/10'
                                : 'border-white/[0.08] bg-[#080C16] hover:border-white/[0.18]'
                            }`}
                          >
                            <input
                              type="radio"
                              name="bonus-choice"
                              value={opt.id}
                              checked={selected}
                              onChange={() => setBonusChoice(opt.id)}
                              className="mt-0.5 accent-[#E2B857]"
                            />
                            <span className="min-w-0">
                              <span className="block text-xs font-semibold text-[#F4F1EA]">
                                {opt.title}
                              </span>
                              <span className="block text-[11px] text-[#F4F1EA]/55">
                                {opt.subtitle}
                              </span>
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </fieldset>

                  <div>
                    <label htmlFor="reg-promo" className="flex items-center gap-1.5 text-xs font-medium text-[#F4F1EA]/70 mb-1">
                      <Tag className="h-3.5 w-3.5 text-[#E2B857]" aria-hidden="true" />
                      <span>Code promo (optionnel)</span>
                    </label>
                    <input
                      id="reg-promo"
                      type="text"
                      maxLength={20}
                      placeholder="Ex. PARRAIN123"
                      value={promoCode}
                      onChange={(e) => setPromoCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
                      className="h-11 w-full rounded-xl border border-white/[0.12] bg-[#080C16] px-3.5 font-mono text-sm uppercase tracking-wider text-[#F4F1EA] placeholder:text-[#F4F1EA]/30 placeholder:normal-case placeholder:tracking-normal focus:border-[#E2B857] focus:outline-none"
                    />
                  </div>

                  <label className="flex items-start gap-2.5 pt-0.5 text-xs text-[#F4F1EA]/70 leading-relaxed cursor-pointer">
                    <input
                      type="checkbox"
                      checked={acceptedTerms}
                      onChange={(e) => {
                        setAcceptedTerms(e.target.checked);
                        if (error) setError(null);
                      }}
                      className="mt-0.5 h-4 w-4 shrink-0 rounded accent-[#E2B857]"
                    />
                    <span>
                      J’accepte les{' '}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.preventDefault();
                          setLegalView('terms');
                        }}
                        className="font-semibold text-[#E2B857] underline underline-offset-2 hover:text-[#ECC86E] cursor-pointer"
                      >
                        Conditions générales
                      </button>{' '}
                      et la{' '}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.preventDefault();
                          setLegalView('privacy');
                        }}
                        className="font-semibold text-[#E2B857] underline underline-offset-2 hover:text-[#ECC86E] cursor-pointer"
                      >
                        Politique de confidentialité
                      </button>{' '}
                      (18 ans et plus).
                    </span>
                  </label>

                  <button
                    type="submit"
                    disabled={busy || !acceptedTerms}
                    className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#E2B857] text-sm font-bold text-[#080C16] hover:bg-[#ECC86E] disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
                  >
                    <UserPlus className="h-4 w-4" aria-hidden="true" />
                    <span>{busy ? 'Inscription…' : 'S’inscrire'}</span>
                  </button>
                </form>
              )}

              <div className="relative py-1">
                <div className="absolute inset-0 flex items-center">
                  <div className="w-full border-t border-white/[0.08]" />
                </div>
                <div className="relative flex justify-center">
                  <span className="bg-[#0F1626] px-3 text-[11px] text-[#F4F1EA]/45">ou</span>
                </div>
              </div>

              <button
                type="button"
                disabled={busy}
                onClick={() => void handleGoogleClick()}
                className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-white/[0.14] bg-[#080C16] px-4 text-xs sm:text-sm font-semibold text-[#F4F1EA] hover:border-[#E2B857]/50 disabled:opacity-50 cursor-pointer"
              >
                <LogIn className="h-4 w-4 text-[#E2B857]" aria-hidden="true" />
                <span>Continuer avec Google</span>
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
