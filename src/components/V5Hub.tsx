import React, { useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Check,
  History,
  Medal,
  RefreshCw,
  Trophy,
  UserRound,
  X,
} from 'lucide-react';
import { SYMBOLS } from '../game/constants';
import { fetchGameRounds, updateOwnProfileDisplay } from '../services/walletService';
import type { GameRoundRecord, UserProfile } from '../types/wallet';

type Props = {
  open: boolean;
  onClose: () => void;
  user?: User | null;
  profile?: UserProfile | null;
  playerName: string;
  soundEnabled?: boolean;
  totalWagered: number;
  totalReturned: number;
  bestWin: number;
  history: string[];
  demoSpinsCount?: number;
  onReward: (amount: number) => void;
  onPlayerName: (name: string) => void;
  onSoundChange: (enabled: boolean) => void;
  onMachineChange: (machine: string) => void;
  onRefreshProfile?: () => Promise<void>;
};

const KEY = 'rondefruit-v5-hub-v1';

const machines = [
  { id: 'tropical', name: 'Tropical Gold', subtitle: 'Obsidienne et or chaleureux', fruits: ['/fruits/ananas.webp', '/fruits/pasteque.webp', '/fruits/citron.webp'] },
  { id: 'classic', name: 'Classic Fruits', subtitle: 'Ambiance traditionnelle', fruits: ['/fruits/fraise.webp', '/fruits/orange.webp', '/fruits/raisin.webp'] },
  { id: 'royal', name: 'Royal Gems', subtitle: 'Contraste profond prestige', fruits: ['/fruits/raisin.webp', '/fruits/ananas.webp', '/fruits/fraise.webp'] },
  { id: 'sunset', name: 'Sunset Party', subtitle: 'Reflets ambrés du soir', fruits: ['/fruits/orange.webp', '/fruits/pasteque.webp', '/fruits/citron.webp'] },
];

const missions = [
  { id: 'spin5', title: 'Premiers tours', desc: 'Jouer 5 parties en Démo', target: 5, reward: 50 },
  { id: 'wager500', title: 'Joueur actif', desc: 'Miser 500 crédits au total', target: 500, reward: 75 },
  { id: 'win100', title: 'Belle récolte', desc: 'Obtenir un gain de 100 crédits', target: 100, reward: 100 },
];

function readState() {
  try {
    return JSON.parse(localStorage.getItem(KEY) || '{}') as {
      machine?: string;
      name?: string;
      claimed?: string[];
      sound?: boolean;
      notifications?: boolean;
      tournament?: boolean;
    };
  } catch {
    return {};
  }
}

export function V5Hub(p: Props) {
  const [tab, setTab] = useState<'machines' | 'rounds' | 'missions' | 'classement' | 'tournois' | 'profil'>('machines');
  const [machine, setMachine] = useState(readState().machine || 'tropical');
  const [name, setName] = useState(readState().name || p.playerName || 'Joueur');
  const [claimed, setClaimed] = useState<string[]>(readState().claimed || []);
  const [sound, setSound] = useState(readState().sound ?? true);
  const [notifications, setNotifications] = useState(readState().notifications ?? true);
  const [tournament, setTournament] = useState(readState().tournament ?? false);
  const [saved, setSaved] = useState(false);

  const [rounds, setRounds] = useState<GameRoundRecord[]>([]);
  const [roundsLoading, setRoundsLoading] = useState(false);
  const [roundsError, setRoundsError] = useState<string | null>(null);

  const [tournamentStartSpins, setTournamentStartSpins] = useState<number>(() => {
    try { return Number(localStorage.getItem('rondefruit-v5-challenge-start')) || 0; }
    catch { return 0; }
  });
  const [savingProfile, setSavingProfile] = useState(false);

  const plays = p.demoSpinsCount ?? p.history.length;
  const challengeProgress = tournament ? Math.min(10, Math.max(0, plays - tournamentStartSpins)) : 0;
  const progress = (id: string) =>
    id === 'spin5' ? Math.min(5, plays) : id === 'wager500' ? Math.min(500, p.totalWagered) : Math.min(100, p.bestWin);
  const rank = useMemo(
    () => (p.totalWagered >= 5000 ? 'Légende' : p.totalWagered >= 1500 ? 'Expert' : p.totalWagered >= 500 ? 'Confirmé' : 'Débutant'),
    [p.totalWagered]
  );

  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify({ machine, name, claimed, sound, notifications, tournament }));
    } catch {
      // Storage optional
    }
  }, [machine, name, claimed, sound, notifications, tournament]);

  useEffect(() => {
    if (p.open && typeof p.soundEnabled === 'boolean') {
      setSound(p.soundEnabled);
    }
  }, [p.open, p.soundEnabled]);

  useEffect(() => {
    if (p.open && p.profile?.displayName) {
      setName(p.profile.displayName);
    }
  }, [p.open, p.profile?.displayName]);

  const loadRounds = async () => {
    if (!p.user) return;
    setRoundsLoading(true);
    setRoundsError(null);
    try {
      const list = await fetchGameRounds(p.user);
      setRounds(list);
    } catch (err) {
      setRoundsError(err instanceof Error ? err.message : 'Chargement impossible.');
    } finally {
      setRoundsLoading(false);
    }
  };

  useEffect(() => {
    if (p.open && tab === 'rounds' && p.user) {
      void loadRounds();
    }
  }, [p.open, tab, p.user]);

  if (!p.open) return null;

  const tabs: [typeof tab, string][] = [
    ['machines', 'Thèmes'],
    ['rounds', 'Parties réelles'],
    ['missions', 'Missions'],
    ['classement', 'Classement'],
    ['tournois', 'Défi'],
    ['profil', 'Profil'],
  ];

  const close = () => {
    if (name.trim()) p.onPlayerName(name.trim().slice(0, 24));
    p.onClose();
  };

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/75 p-2 sm:p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Centre joueur BETCASHIN"
      onClick={close}
    >
      <div
        className="max-h-[92dvh] w-full max-w-4xl overflow-hidden rounded-2xl border border-white/[0.1] bg-[#0F1626] text-[#F4F1EA] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/[0.08] bg-[#0B1120] px-5 py-4">
          <div>
            <p className="text-xs font-medium text-[#E2B857]">BETCASHIN</p>
            <h2 className="mt-0.5 font-display text-xl sm:text-2xl font-bold text-[#F4F1EA]">
              Centre du joueur
            </h2>
          </div>
          <button
            type="button"
            onClick={close}
            aria-label="Fermer"
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/[0.1] bg-[#0F1626] text-[#F4F1EA]/75 hover:text-[#F4F1EA] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="flex gap-1 overflow-x-auto border-b border-white/[0.08] bg-[#080C16]/60 px-3 py-2">
          {tabs.map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`shrink-0 min-h-[36px] rounded-lg px-3.5 text-xs font-semibold transition-colors cursor-pointer ${
                tab === id
                  ? 'bg-[#E2B857] text-[#080C16] font-bold'
                  : 'text-[#F4F1EA]/70 hover:bg-white/[0.05] hover:text-[#F4F1EA]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="max-h-[68dvh] overflow-y-auto p-4 sm:p-6">
          {tab === 'machines' && (
            <div className="space-y-4">
              <p className="text-sm text-[#F4F1EA]/65">
                Personnalisez l’ambiance visuelle de la roue. Le moteur de tirage reste identique et vérifié côté serveur.
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                {machines.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      setMachine(m.id);
                      p.onMachineChange(m.id);
                    }}
                    className={`rounded-xl border p-4 text-left transition-colors cursor-pointer ${
                      machine === m.id
                        ? 'border-[#E2B857] bg-[#151F33]'
                        : 'border-white/[0.08] bg-[#080C16]/70 hover:border-white/[0.2]'
                    }`}
                  >
                    <div className="mb-3 flex items-center justify-center gap-3 rounded-lg border border-white/[0.06] bg-[#080C16] py-4">
                      {m.fruits.map((src) => (
                        <img key={src} src={src} alt="" className="h-11 w-11 object-contain" />
                      ))}
                    </div>
                    <div className="flex items-center justify-between">
                      <strong className="text-sm font-semibold text-[#F4F1EA]">{m.name}</strong>
                      {machine === m.id && <Check className="h-4 w-4 text-[#E2B857]" aria-hidden="true" />}
                    </div>
                    <p className="mt-0.5 text-xs text-[#F4F1EA]/55">{m.subtitle}</p>
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <label className="flex items-center justify-between rounded-xl border border-white/[0.08] bg-[#080C16]/70 px-4 py-3 text-xs text-[#F4F1EA]/85 cursor-pointer">
                  <span>Musique et effets sonores</span>
                  <input
                    type="checkbox"
                    checked={sound}
                    onChange={(e) => {
                      setSound(e.target.checked);
                      p.onSoundChange(e.target.checked);
                    }}
                    className="accent-[#E2B857]"
                  />
                </label>
                <label className="flex items-center justify-between rounded-xl border border-white/[0.08] bg-[#080C16]/70 px-4 py-3 text-xs text-[#F4F1EA]/85 cursor-pointer">
                  <span>Préférence notifications</span>
                  <input
                    type="checkbox"
                    checked={notifications}
                    onChange={(e) => setNotifications(e.target.checked)}
                    className="accent-[#E2B857]"
                  />
                </label>
              </div>
            </div>
          )}

          {tab === 'rounds' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h3 className="font-display text-lg font-semibold text-[#F4F1EA]">Historique des parties réelles</h3>
                  <p className="text-xs text-[#F4F1EA]/55">
                    Les 50 derniers lancers enregistrés de manière sécurisée côté serveur.
                  </p>
                </div>
                {p.user && (
                  <button
                    type="button"
                    disabled={roundsLoading}
                    onClick={() => void loadRounds()}
                    className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#080C16] px-3 text-xs font-medium text-[#F4F1EA]/85 hover:border-[#E2B857]/50 disabled:opacity-50 cursor-pointer"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${roundsLoading ? 'animate-spin' : ''}`} aria-hidden="true" />
                    <span>Actualiser</span>
                  </button>
                )}
              </div>

              {!p.user ? (
                <div className="rounded-xl border border-white/[0.08] bg-[#080C16]/70 p-8 text-center text-sm text-[#F4F1EA]/65">
                  <History className="mx-auto mb-2 h-8 w-8 text-[#E2B857]/70" aria-hidden="true" />
                  Connectez-vous pour consulter l’historique complet de vos parties réelles.
                </div>
              ) : roundsError ? (
                <div className="rounded-xl border border-rose-400/25 bg-rose-500/10 p-4 text-xs text-rose-200">
                  {roundsError}
                </div>
              ) : roundsLoading ? (
                <div className="space-y-2">
                  {[1, 2, 3].map((i) => (
                    <div key={i} className="h-12 rounded-xl border border-white/[0.06] bg-[#080C16]/70 animate-pulse" />
                  ))}
                </div>
              ) : rounds.length === 0 ? (
                <div className="rounded-xl border border-white/[0.08] bg-[#080C16]/70 p-8 text-center text-sm text-[#F4F1EA]/60">
                  Aucune partie en argent réel enregistrée pour le moment.
                </div>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-white/[0.08] bg-[#080C16]/70">
                  <table className="w-full text-left border-collapse min-w-[540px]">
                    <thead>
                      <tr className="border-b border-white/[0.08] text-xs font-medium text-[#F4F1EA]/55">
                        <th className="py-2.5 px-3.5">Date</th>
                        <th className="py-2.5 px-3.5">Résultat</th>
                        <th className="py-2.5 px-3.5 text-right">Mise</th>
                        <th className="py-2.5 px-3.5 text-right">Gain</th>
                        <th className="py-2.5 px-3.5 text-right">Solde après</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.06] text-xs font-mono tabular-nums">
                      {rounds.map((r) => {
                        const symLabel =
                          r.symbolId === 6
                            ? 'Perdu'
                            : SYMBOLS[r.symbolId]?.label || `Fruit #${r.symbolId}`;
                        const dt = r.createdAt
                          ? new Date(r.createdAt).toLocaleString('fr-FR', {
                              day: '2-digit',
                              month: 'short',
                              hour: '2-digit',
                              minute: '2-digit',
                            })
                          : '—';
                        return (
                          <tr key={r.roundId} className="hover:bg-white/[0.02]">
                            <td className="py-2.5 px-3.5 text-[#F4F1EA]/65">{dt}</td>
                            <td className="py-2.5 px-3.5 font-sans text-[#F4F1EA]">
                              {symLabel}
                              {r.multiplier > 0 && (
                                <span className="ml-1.5 font-mono text-[11px] text-[#E2B857]">
                                  ×{r.multiplier}
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 px-3.5 text-right text-[#F4F1EA]/75">
                              {r.totalBetXof.toLocaleString('fr-FR')}
                            </td>
                            <td
                              className={`py-2.5 px-3.5 text-right font-semibold ${
                                r.gainXof > 0 ? 'text-emerald-400' : 'text-[#F4F1EA]/45'
                              }`}
                            >
                              {r.gainXof > 0 ? `+${r.gainXof.toLocaleString('fr-FR')}` : '0'}
                            </td>
                            <td className="py-2.5 px-3.5 text-right text-[#E2B857]">
                              {r.balanceAfterXof.toLocaleString('fr-FR')} XOF
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {tab === 'missions' && (
            <div className="space-y-3">
              {missions.map((m) => {
                const value = progress(m.id);
                const done = value >= m.target;
                const got = claimed.includes(m.id);
                return (
                  <div key={m.id} className="rounded-xl border border-white/[0.08] bg-[#080C16]/70 p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <strong className="text-sm text-[#F4F1EA]">{m.title}</strong>
                        <p className="mt-0.5 text-xs text-[#F4F1EA]/55">{m.desc}</p>
                      </div>
                      <span className="font-mono text-xs font-semibold text-[#E2B857]">
                        +{m.reward} crédits
                      </span>
                    </div>
                    <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-white/[0.08]">
                      <div
                        className="h-full rounded-full bg-[#E2B857] transition-all"
                        style={{ width: `${Math.min(100, (value / m.target) * 100)}%` }}
                      />
                    </div>
                    <div className="mt-2.5 flex items-center justify-between text-xs text-[#F4F1EA]/55 font-mono tabular-nums">
                      <span>
                        {value.toLocaleString('fr-FR')} / {m.target}
                      </span>
                      {got ? (
                        <span className="font-sans text-emerald-400">Récompense reçue</span>
                      ) : (
                        <button
                          type="button"
                          disabled={!done}
                          onClick={() => {
                            setClaimed((s) => [...s, m.id]);
                            p.onReward(m.reward);
                          }}
                          className="font-sans rounded-lg bg-[#E2B857] px-3 py-1.5 text-xs font-bold text-[#080C16] hover:bg-[#ECC86E] disabled:opacity-35 cursor-pointer"
                        >
                          Réclamer
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {tab === 'classement' && (
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-sm text-[#F4F1EA]/70">
                <Trophy className="h-4 w-4 text-[#E2B857]" aria-hidden="true" />
                <span>Progression locale Démo</span>
              </div>
              <div className="rounded-xl border border-[#E2B857]/30 bg-[#080C16]/80 p-4 flex items-center gap-3">
                <Medal className="h-6 w-6 text-[#E2B857]" aria-hidden="true" />
                <div>
                  <strong className="text-sm text-[#F4F1EA]">{name || 'Joueur'}</strong>
                  <p className="text-xs text-[#F4F1EA]/55">Rang : {rank}</p>
                </div>
                <strong className="ml-auto font-mono text-lg tabular-nums text-[#E2B857]">
                  {p.totalWagered.toLocaleString('fr-FR')} pts
                </strong>
              </div>
              <p className="text-xs text-[#F4F1EA]/45">
                Les classements compétitifs inter-joueurs ne sont pas simulés côté navigateur.
              </p>
            </div>
          )}

          {tab === 'tournois' && (
            <div className="rounded-xl border border-white/[0.08] bg-[#080C16]/75 p-5 space-y-4">
              <div className="flex items-center gap-2 text-[#E2B857]">
                <Trophy className="h-5 w-5" aria-hidden="true" />
                <strong className="font-display text-lg text-[#F4F1EA]">Défi Démo personnel</strong>
              </div>
              <p className="text-sm text-[#F4F1EA]/65">
                Relevez un défi personnel gratuit sur cet appareil : enchaînez 10 parties en mode Démo.
              </p>
              {tournament && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs font-mono tabular-nums text-[#F4F1EA]/75">
                    <span>Progression</span>
                    <span className="text-[#E2B857] font-bold">{challengeProgress} / 10</span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-white/[0.08]">
                    <div
                      className="h-full rounded-full bg-[#E2B857] transition-all"
                      style={{ width: `${(challengeProgress / 10) * 100}%` }}
                    />
                  </div>
                  {challengeProgress >= 10 && !claimed.includes('challenge10') && (
                    <button
                      type="button"
                      onClick={() => {
                        setClaimed((s) => [...s, 'challenge10']);
                        p.onReward(150);
                      }}
                      className="min-h-[38px] rounded-xl bg-emerald-500 px-4 text-xs font-bold text-[#080C16] hover:bg-emerald-400 cursor-pointer"
                    >
                      Réclamer +150 crédits Démo
                    </button>
                  )}
                </div>
              )}
              <button
                type="button"
                onClick={() => {
                  if (!tournament) {
                    setTournamentStartSpins(plays);
                    try { localStorage.setItem('rondefruit-v5-challenge-start', String(plays)); } catch { /* optional */ }
                    setTournament(true);
                  } else {
                    setTournament(false);
                  }
                }}
                className="min-h-[40px] rounded-xl bg-[#E2B857] px-4 text-xs font-bold text-[#080C16] hover:bg-[#ECC86E] cursor-pointer"
              >
                {tournament ? 'Quitter le défi' : 'Rejoindre le défi'}
              </button>
              <p className="text-xs text-[#F4F1EA]/50">
                {tournament
                  ? challengeProgress >= 10
                    ? 'Défi terminé ! Aucun enjeu financier.'
                    : 'Défi actif sur cet appareil · aucun enjeu financier.'
                  : 'Aucun enjeu financier.'}
              </p>
            </div>
          )}

          {tab === 'profil' && (
            <div className="space-y-4">
              <div className="flex items-center gap-3 rounded-xl border border-white/[0.08] bg-[#080C16]/75 p-4">
                <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#151F33] text-[#E2B857]">
                  <UserRound className="h-5 w-5" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <strong className="block truncate text-sm text-[#F4F1EA]">
                    {p.profile?.displayName || name || 'Joueur'}
                  </strong>
                  <p className="text-xs text-[#F4F1EA]/55 font-mono">
                    {p.profile?.playerId
                      ? `ID : ${p.profile.playerId}`
                      : p.profile?.email || 'Mode local Démo'}
                  </p>
                </div>
              </div>
              <label className="block text-xs font-medium text-[#F4F1EA]/70">
                {p.profile ? 'Nom affiché (synchronisé sur votre compte)' : 'Pseudo local Démo'}
                <input
                  value={name}
                  maxLength={40}
                  onChange={(e) => setName(e.target.value)}
                  className="mt-1.5 h-11 w-full rounded-xl border border-white/[0.12] bg-[#080C16] px-3.5 text-sm text-[#F4F1EA] focus:border-[#E2B857] focus:outline-none"
                />
              </label>
              {p.profile && (
                <div>
                  <p className="mb-2 text-xs font-medium text-[#F4F1EA]/60">Compte argent réel (XOF)</p>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    {[
                      ['Solde XOF', p.profile.balanceXof],
                      ['Déposé', p.profile.totalDepositedXof],
                      ['Retiré', p.profile.totalWithdrawnXof],
                      ['Gagné', p.profile.totalWonXof],
                    ].map(([k, v]) => (
                      <div key={String(k)} className="rounded-xl border border-[#E2B857]/20 bg-[#080C16]/80 p-3">
                        <p className="text-[11px] text-[#F4F1EA]/55">{k}</p>
                        <strong className="mt-1 block font-mono text-base tabular-nums text-[#E2B857]">
                          {Number(v).toLocaleString('fr-FR')}
                        </strong>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              <div>
                <p className="mb-2 text-xs font-medium text-[#F4F1EA]/60">Session Démo</p>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {[
                    ['Parties Démo', plays],
                    ['Misé Démo', p.totalWagered],
                    ['Rendu Démo', p.totalReturned],
                    ['Record Démo', p.bestWin],
                  ].map(([k, v]) => (
                    <div key={String(k)} className="rounded-xl border border-white/[0.08] bg-[#080C16]/70 p-3">
                      <p className="text-[11px] text-[#F4F1EA]/50">{k}</p>
                      <strong className="mt-1 block font-mono text-base tabular-nums text-[#F4F1EA]">
                        {Number(v).toLocaleString('fr-FR')}
                      </strong>
                    </div>
                  ))}
                </div>
              </div>
              <button
                type="button"
                disabled={savingProfile}
                onClick={async () => {
                  const clean = name.trim().slice(0, 40) || 'Joueur';
                  p.onPlayerName(clean);
                  if (p.user && p.profile) {
                    setSavingProfile(true);
                    try {
                      await updateOwnProfileDisplay(p.user.uid, clean);
                      if (p.onRefreshProfile) await p.onRefreshProfile();
                    } catch {
                      // Local name already saved
                    } finally {
                      setSavingProfile(false);
                    }
                  }
                  setSaved(true);
                  window.setTimeout(() => setSaved(false), 1800);
                }}
                className="min-h-[40px] rounded-xl bg-[#E2B857] px-4 text-xs font-bold text-[#080C16] hover:bg-[#ECC86E] disabled:opacity-50 cursor-pointer"
              >
                {savingProfile ? 'Enregistrement…' : saved ? 'Profil enregistré' : 'Enregistrer le profil'}
              </button>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-white/[0.08] bg-[#0B1120] px-5 py-3 text-[11px] text-[#F4F1EA]/50">
          <span>Palette obsidienne / or · BETCASHIN</span>
          <button
            type="button"
            onClick={close}
            className="min-h-[34px] rounded-lg border border-white/[0.12] bg-[#0F1626] px-3.5 text-xs font-semibold text-[#F4F1EA] hover:border-[#E2B857]/50 cursor-pointer"
          >
            Fermer
          </button>
        </div>
      </div>
    </div>
  );
}
