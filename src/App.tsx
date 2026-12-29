import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  Gift,
  HelpCircle,
  KeyRound,
  LogIn,
  LogOut,
  Minus,
  Play,
  RotateCcw,
  Volume1,
  Volume2,
  VolumeX,
  Wallet,
  Zap,
} from 'lucide-react';
import { AccountSecurityModal } from './components/AccountSecurityModal';
import { AdminPortal } from './components/AdminPortal';
import { AffiliateModal } from './components/AffiliateModal';
import { AgentPortal } from './components/AgentPortal';
import { AuthModal } from './components/AuthModal';
import { FRUIT_IMAGES, FruitTrack } from './components/FruitTrack';
import { JackpotPanel } from './components/JackpotPanel';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PWAInstallButton } from './components/PWAInstallButton';
import { RulesModal } from './components/RulesModal';
import { TokenRain } from './components/TokenRain';
import { WalletDrawer } from './components/WalletDrawer';
import { V5Hub } from './components/V5Hub';
import { playMelody, playTone, startBackgroundMusic, stopBackgroundMusic } from './game/audio';
import {
  BET_UNITS,
  drawTargetSlot,
  GAME_MODES,
  INITIAL_BALANCE,
  SYMBOLS,
  TRACK_ORDER,
  TRACK_SLOTS,
  type BetUnit,
  type GameMode,
  type SoundLevel,
} from './game/constants';
import { useAdaptiveLayout } from './hooks/useAdaptiveLayout';
import { auth, googleProvider, testFirestoreConnection } from './lib/firebase';
import {
  captureReferralFromUrl,
  ensureUserProfile,
  fetchActiveAnnouncements,
  fetchSasPayConfig,
  getAuthHeaders,
} from './services/walletService';
import type { AnnouncementItem, SasPayStatusInfo, UserProfile } from './types/wallet';
import { REAL_MONEY_ENABLED } from './config/featureFlags';

const STORAGE_KEY_V2 = 'ronde-des-fruits-state-v2';
const JACKPOT_STORAGE_KEY = 'rondefruit-demo-jackpot-v1';
const JACKPOT_SEED = 1000;
const DAILY_BONUS_KEY = 'rondefruit-demo-daily-bonus-v1';
const localDayKey = () => { const d = new Date(); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; };

interface ModeSession {
  balance: number;
  history: string[];
  totalWagered: number;
  totalReturned: number;
  bestWin: number;
}

interface PersistedStateV2 {
  activeMode: GameMode;
  sessions: Record<GameMode, ModeSession>;
  soundLevel: SoundLevel;
  fastMode: boolean;
  unit: BetUnit;
}

function defaultModeSession(): ModeSession {
  return {
    balance: INITIAL_BALANCE,
    history: [],
    totalWagered: 0,
    totalReturned: 0,
    bestWin: 0,
  };
}

function loadPersistedState(): PersistedStateV2 {
  const fallback: PersistedStateV2 = {
    activeMode: 'gratuit',
    sessions: {
      jouer: defaultModeSession(),
      gratuit: defaultModeSession(),
    },
    soundLevel: 2,
    fastMode: false,
    unit: 10,
  };

  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY_V2);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PersistedStateV2>;
      if (parsed && typeof parsed === 'object') {
        return {
          activeMode: REAL_MONEY_ENABLED && parsed.activeMode === 'jouer' ? 'jouer' : 'gratuit',
          sessions: {
            jouer: {
              ...defaultModeSession(),
              ...(parsed.sessions?.jouer ?? {}),
            },
            gratuit: {
              ...defaultModeSession(),
              ...(parsed.sessions?.gratuit ?? {}),
            },
          },
          soundLevel:
            parsed.soundLevel === 0 || parsed.soundLevel === 1 || parsed.soundLevel === 2
              ? parsed.soundLevel
              : 2,
          fastMode: typeof parsed.fastMode === 'boolean' ? parsed.fastMode : false,
          unit: parsed.unit === 50 || parsed.unit === 100 ? parsed.unit : 10,
        };
      }
    }
  } catch {
    // Ignore storage read errors
  }
  return fallback;
}

export default function App() {
  const initial = useMemo(() => loadPersistedState(), []);

  const [activeMode, setActiveMode] = useState<GameMode>(initial.activeMode);
  const [sessions, setSessions] = useState<Record<GameMode, ModeSession>>(initial.sessions);
  const [bets, setBets] = useState<number[]>([0, 0, 0, 0, 0, 0]);
  const [prevBets, setPrevBets] = useState<number[]>([]);
  const [activePos, setActivePos] = useState<number>(0);
  const [isSpinning, setIsSpinning] = useState<boolean>(false);
  const [isLastStep, setIsLastStep] = useState<boolean>(false);
  const [winSlot, setWinSlot] = useState<number | null>(null);
  const [burstKey, setBurstKey] = useState<number>(0);
  const [unit, setUnit] = useState<BetUnit>(initial.unit);
  const [soundLevel, setSoundLevel] = useState<SoundLevel>(initial.soundLevel);
  const [fastMode, setFastMode] = useState<boolean>(initial.fastMode);
  const [message, setMessage] = useState<string>(
    `Misez ${initial.unit} crédits sur un fruit.`
  );
  const [lastOutcome, setLastOutcome] = useState<'idle' | 'win' | 'loss'>('idle');
  const [lastWin, setLastWin] = useState<number>(0);
  const [rulesOpen, setRulesOpen] = useState<boolean>(false);
  const [walletOpen, setWalletOpen] = useState<boolean>(false);
  const [affiliateOpen, setAffiliateOpen] = useState<boolean>(false);
  const [v5HubOpen, setV5HubOpen] = useState<boolean>(false);
  const [authModalOpen, setAuthModalOpen] = useState<boolean>(false);
  const [securityOpen, setSecurityOpen] = useState<boolean>(false);
  const [v5Machine, setV5Machine] = useState<string>(() => { try { return JSON.parse(window.localStorage.getItem('rondefruit-v5-hub-v1') || '{}').machine || 'tropical'; } catch { return 'tropical'; } });
  const [demoPlayerName, setDemoPlayerName] = useState<string>(() => { try { return window.localStorage.getItem('rondefruit-v5-player-name') || 'Joueur'; } catch { return 'Joueur'; } });
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [profileLoading, setProfileLoading] = useState<boolean>(false);
  const [authBusy, setAuthBusy] = useState<boolean>(false);
  const [jackpotPool, setJackpotPool] = useState<number>(() => {
    try { return Math.max(JACKPOT_SEED, Number(window.localStorage.getItem(JACKPOT_STORAGE_KEY)) || JACKPOT_SEED); }
    catch { return JACKPOT_SEED; }
  });
  const [jackpotWins, setJackpotWins] = useState<number>(0);
  const [lastJackpotWin, setLastJackpotWin] = useState<number>(0);
  const [dailyBonusClaimed, setDailyBonusClaimed] = useState<boolean>(() => {
    try { return window.localStorage.getItem(DAILY_BONUS_KEY) === localDayKey(); }
    catch { return false; }
  });
  const [demoSpinsCount, setDemoSpinsCount] = useState<number>(() => {
    try { return Math.max(0, Number(window.localStorage.getItem('rondefruit-demo-spins-v1')) || 0); }
    catch { return 0; }
  });

  const [saspayConfig, setSaspayConfig] = useState<SasPayStatusInfo | null>(null);
  const [announcements, setAnnouncements] = useState<AnnouncementItem[]>([]);
  const [dismissedAnnIds, setDismissedAnnIds] = useState<string[]>([]);
  const liveRealMoneyEnabled = Boolean(
    REAL_MONEY_ENABLED && (saspayConfig?.realMoneyEnabled ?? true)
  );
  const isAdmin = Boolean(
    authUser &&
      ((authUser.email === 'utofkaya@gmail.com' && authUser.emailVerified) ||
        profile?.role === 'admin')
  );
  const isAgentRole = Boolean(authUser && profile?.role === 'agent' && !isAdmin);
  const useCloudWallet = Boolean(liveRealMoneyEnabled && authUser && profile && activeMode === 'jouer');

  const currentSession = sessions[activeMode];
  const { history, totalWagered, totalReturned, bestWin } = currentSession;
  const totalBet = bets.reduce((sum, val) => sum + val, 0);
  const balance = useCloudWallet
    ? Math.max(0, (profile?.balanceXof ?? 0) - totalBet)
    : currentSession.balance;

  const mainRef = useRef<HTMLElement | null>(null);
  const spinTimeoutRef = useRef<number | null>(null);
  const melodyTimeoutsRef = useRef<number[]>([]);
  const fastModeRef = useRef<boolean>(fastMode);
  const soundLevelRef = useRef<SoundLevel>(soundLevel);
  const profileInFlightRef = useRef<{ uid: string; promise: Promise<UserProfile | null> } | null>(null);

  const { isSideBySide, density } = useAdaptiveLayout(mainRef, totalWagered > 0);

  useEffect(() => {
    fastModeRef.current = fastMode;
  }, [fastMode]);

  useEffect(() => {
    soundLevelRef.current = soundLevel;
  }, [soundLevel]);

  const refreshProfile = useCallback(async (userOverride?: User | null): Promise<UserProfile | null> => {
    const target = userOverride ?? auth.currentUser;
    if (!target) {
      setProfile(null);
      profileInFlightRef.current = null;
      return null;
    }
    if (profileInFlightRef.current?.uid === target.uid) {
      return profileInFlightRef.current.promise;
    }
    setProfileLoading(true);
    const promise = ensureUserProfile(target)
      .then((loaded) => {
        if (auth.currentUser?.uid === target.uid) {
          setProfile(loaded);
        }
        return loaded;
      })
      .catch((err) => {
        console.error('Failed to load profile:', err);
        if (auth.currentUser?.uid === target.uid) {
          setMessage('Profil indisponible momentanément. Réessayez.');
        }
        return null;
      })
      .finally(() => {
        if (auth.currentUser?.uid === target.uid) {
          setProfileLoading(false);
        }
        if (profileInFlightRef.current?.uid === target.uid) {
          profileInFlightRef.current = null;
        }
      });
    profileInFlightRef.current = { uid: target.uid, promise };
    return promise;
  }, []);

  const handleAgentRefreshProfile = useCallback(
    () => refreshProfile(authUser),
    [refreshProfile, authUser]
  );

  const refreshPlatformConfig = useCallback(async () => {
    try {
      const [cfg, anns] = await Promise.all([
        fetchSasPayConfig(),
        fetchActiveAnnouncements('players'),
      ]);
      setSaspayConfig(cfg);
      setAnnouncements(anns);
    } catch {
      // Keep previous config gracefully
    }
  }, []);

  useEffect(() => {
    void testFirestoreConnection();
    captureReferralFromUrl();
    void refreshPlatformConfig();
    const onFocus = () => void refreshPlatformConfig();
    window.addEventListener('focus', onFocus);
    const unsub = onAuthStateChanged(auth, (u) => {
      setAuthUser(u);
      if (u) {
        void refreshProfile(u);
      } else {
        setProfile(null);
        setProfileLoading(false);
      }
    });
    return () => {
      window.removeEventListener('focus', onFocus);
      unsub();
    };
  }, [refreshProfile, refreshPlatformConfig]);

  useEffect(() => {
    if (!liveRealMoneyEnabled && activeMode === 'jouer' && !isSpinning) {
      setBets([0, 0, 0, 0, 0, 0]);
      setActiveMode('gratuit');
      setMessage('Mode argent réel temporairement suspendu — bascule en Démo.');
    }
  }, [liveRealMoneyEnabled, activeMode, isSpinning]);

  const handleSignIn = useCallback(async () => {
    setAuthBusy(true);
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      const loaded = await refreshProfile(cred.user);
      setMessage(loaded ? 'Compte connecté.' : 'Connexion active, profil en attente.');
    } catch (err) {
      console.error('Sign in failed:', err);
      setMessage('Connexion annulée.');
    } finally {
      setAuthBusy(false);
    }
  }, [refreshProfile]);

  const handleSignOut = useCallback(async () => {
    if (isSpinning) return;
    try {
      await signOut(auth);
      setProfile(null);
      setBets([0, 0, 0, 0, 0, 0]);
      setWalletOpen(false);
      setAffiliateOpen(false);
      setV5HubOpen(false);
      setRulesOpen(false);
      setMessage('Déconnecté.');
    } catch (err) {
      console.error('Sign out failed:', err);
    }
  }, [isSpinning]);

  useEffect(() => {
    if (isSpinning) return;
    const totalPending = bets.reduce((acc, v) => acc + v, 0);
    const localJouerBalance =
      activeMode === 'jouer' && !useCloudWallet
        ? sessions.jouer.balance + totalPending
        : sessions.jouer.balance;
    const localDemoBalance =
      activeMode === 'gratuit'
        ? sessions.gratuit.balance + totalPending
        : sessions.gratuit.balance;
    const payload: PersistedStateV2 = {
      activeMode,
      sessions: {
        jouer: {
          ...sessions.jouer,
          balance: localJouerBalance,
        },
        gratuit: {
          ...sessions.gratuit,
          balance: localDemoBalance,
        },
      },
      soundLevel,
      fastMode,
      unit,
    };
    try {
      window.localStorage.setItem(STORAGE_KEY_V2, JSON.stringify(payload));
    } catch {
      // Ignore storage quota errors
    }
  }, [activeMode, sessions, bets, soundLevel, fastMode, unit, isSpinning, useCloudWallet]);

  const clearTimers = useCallback(() => {
    if (spinTimeoutRef.current !== null) {
      window.clearTimeout(spinTimeoutRef.current);
      spinTimeoutRef.current = null;
    }
    melodyTimeoutsRef.current.forEach((id) => window.clearTimeout(id));
    melodyTimeoutsRef.current = [];
  }, []);

  useEffect(() => {
    return () => clearTimers();
  }, [clearTimers]);

  const updateCurrentSession = useCallback(
    (mode: GameMode, updater: (prev: ModeSession) => ModeSession) => {
      setSessions((prev) => ({
        ...prev,
        [mode]: updater(prev[mode]),
      }));
    },
    []
  );

  const prevTotal = prevBets.reduce((sum, val) => sum + val, 0);
  const needsRestart = !useCloudWallet && totalBet === 0 && balance < 10;
  const needsDeposit = useCloudWallet && totalBet === 0 && balance < 10;

  const handleSwitchMode = (nextMode: GameMode) => {
    if (isSpinning || nextMode === activeMode) return;
    if (nextMode === 'jouer' && !liveRealMoneyEnabled) {
      setMessage('Mode argent réel temporairement désactivé par l’administration.');
      return;
    }
    if (!useCloudWallet && totalBet > 0) {
      updateCurrentSession(activeMode, (prev) => ({
        ...prev,
        balance: prev.balance + totalBet,
      }));
    }
    setBets([0, 0, 0, 0, 0, 0]);
    setPrevBets([]);
    setWinSlot(null);
    setLastOutcome('idle');
    setLastWin(0);
    setActiveMode(nextMode);
    setMessage(`${GAME_MODES[nextMode].shortLabel} · Misez ${unit} ${nextMode === 'gratuit' ? 'crédits' : 'XOF'}.`);
    playTone(nextMode === 'gratuit' ? 660 : 520, soundLevel, 0.08);
  };

  const handleSelectUnit = (nextUnit: BetUnit) => {
    if (isSpinning) return;
    setUnit(nextUnit);
    if (totalBet === 0 && lastOutcome === 'idle') {
      setMessage(`Misez ${nextUnit} ${currencyLabel} sur un fruit.`);
    }
  };

  const handleAddBet = (symbolIdx: number) => {
    if (isSpinning || balance < unit) return;
    if (!useCloudWallet) {
      updateCurrentSession(activeMode, (prev) => ({
        ...prev,
        balance: prev.balance - unit,
      }));
    }
    setBets((prev) => prev.map((v, i) => (i === symbolIdx ? v + unit : v)));
    setLastOutcome('idle');
    setMessage('Prêt à lancer.');
    playTone(440 + symbolIdx * 110, soundLevel, 0.12);
  };

  const handleRemoveBet = (symbolIdx: number, e: React.MouseEvent) => {
    e.stopPropagation();
    if (isSpinning || bets[symbolIdx] <= 0) return;
    const refund = Math.min(unit, bets[symbolIdx]);
    if (!useCloudWallet) {
      updateCurrentSession(activeMode, (prev) => ({
        ...prev,
        balance: prev.balance + refund,
      }));
    }
    setBets((prev) => prev.map((v, i) => (i === symbolIdx ? v - refund : v)));
    playTone(360 + symbolIdx * 80, soundLevel, 0.08);
  };

  const handleBetAll = () => {
    if (isSpinning || balance < unit * 6) return;
    if (!useCloudWallet) {
      updateCurrentSession(activeMode, (prev) => ({
        ...prev,
        balance: prev.balance - unit * 6,
      }));
    }
    setBets((prev) => prev.map((v) => v + unit));
    setLastOutcome('idle');
    setMessage('Tous les fruits misés.');
    playTone(880, soundLevel, 0.15);
  };

  const handleDoubleBets = () => {
    if (isSpinning || totalBet === 0 || balance < totalBet) return;
    if (!useCloudWallet) {
      updateCurrentSession(activeMode, (prev) => ({
        ...prev,
        balance: prev.balance - totalBet,
      }));
    }
    setBets((prev) => prev.map((v) => v * 2));
    setMessage('Mises doublées.');
    playTone(990, soundLevel, 0.15);
  };

  const handleClearBets = () => {
    if (isSpinning || totalBet === 0) return;
    if (!useCloudWallet) {
      updateCurrentSession(activeMode, (prev) => ({
        ...prev,
        balance: prev.balance + totalBet,
      }));
    }
    setBets([0, 0, 0, 0, 0, 0]);
    setLastOutcome('idle');
    setMessage(`Misez ${unit} ${currencyLabel} sur un fruit.`);
  };

  const handleRepeatBet = () => {
    if (isSpinning || prevTotal === 0 || totalBet > 0 || prevTotal > balance) return;
    if (!useCloudWallet) {
      updateCurrentSession(activeMode, (prev) => ({
        ...prev,
        balance: prev.balance - prevTotal,
      }));
    }
    setBets([...prevBets]);
    setLastOutcome('idle');
    setMessage('Même mise replacée.');
    playTone(660, soundLevel, 0.1);
  };

  const handleResetSession = () => {
    if (isSpinning) return;
    clearTimers();
    updateCurrentSession(activeMode, () => defaultModeSession());
    setBets([0, 0, 0, 0, 0, 0]);
    setPrevBets([]);
    setWinSlot(null);
    setLastOutcome('idle');
    setLastWin(0);
    setMessage('Nouvelle partie · 500 crédits virtuels.');
  };

  const handleCycleSound = () => {
    const next = ((soundLevel + 2) % 3) as SoundLevel;
    setSoundLevel(next);
    if (next > 0) {
      playTone(660, next, 0.08);
      startBackgroundMusic(next);
    } else {
      stopBackgroundMusic();
    }
  };

  const handleLaunch = async () => {
    if (isSpinning) return;
    if (needsDeposit) {
      setWalletOpen(true);
      return;
    }
    if (needsRestart) {
      handleResetSession();
      return;
    }
    if (totalBet === 0) return;

    clearTimers();
    setWinSlot(null);
    setIsSpinning(true);
    setIsLastStep(false);
    setLastOutcome('idle');
    setLastWin(0);
    setMessage('La lumière tourne…');
    playTone(520, soundLevel, 0.05);

    const spinMode = activeMode;
    const modeRtp = GAME_MODES[spinMode].rtp;
    const snapshotBets = [...bets];
    const snapshotTotal = totalBet;
    const cloudSyncUser = useCloudWallet && authUser ? authUser : null;

    let fin: number;
    let serverBalanceXof: number | null = null;
    let serverGain: number | null = null;
    let settledOnServer = false;

    if (cloudSyncUser) {
      try {
        const headers = await getAuthHeaders(cloudSyncUser);
        const resp = await fetch('/api/game/spin', {
          method: 'POST',
          headers,
          body: JSON.stringify({ mode: spinMode, bets: snapshotBets }),
        });
        const data = (await resp.json().catch(() => ({}))) as {
          error?: string;
          targetSlot?: number;
          gain?: number;
          balanceXof?: number;
          settledOnServer?: boolean;
        };
        if (!resp.ok) {
          setIsSpinning(false);
          setMessage(data.error || 'Lancer refusé par le serveur.');
          return;
        }
        fin =
          typeof data.targetSlot === 'number' && data.targetSlot >= 0 && data.targetSlot < 24
            ? data.targetSlot
            : drawTargetSlot(modeRtp);
        if (data.settledOnServer) {
          settledOnServer = true;
          serverBalanceXof = typeof data.balanceXof === 'number' ? data.balanceXof : null;
          serverGain = typeof data.gain === 'number' ? data.gain : null;
        }
      } catch {
        setIsSpinning(false);
        setMessage('Connexion serveur requise pour miser en mode Jouer.');
        return;
      }
    } else {
      try {
        const resp = await fetch('/api/game/spin', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mode: spinMode }),
        });
        if (resp.ok) {
          const data = (await resp.json()) as { targetSlot?: number };
          fin =
            typeof data.targetSlot === 'number' && data.targetSlot >= 0 && data.targetSlot < 24
              ? data.targetSlot
              : drawTargetSlot(modeRtp);
        } else {
          fin = drawTargetSlot(modeRtp);
        }
      } catch {
        fin = drawTargetSlot(modeRtp);
      }
    }

    let currentPos = activePos;
    let remaining = 48 + ((fin - currentPos + 24) % 24);
    const totalSteps = remaining;

    const step = () => {
      currentPos = (currentPos + 1) % 24;
      remaining -= 1;
      setActivePos(currentPos);
      setIsLastStep(remaining <= 1);
      playTone(1200, soundLevelRef.current, 0.035);

      const done = totalSteps - (remaining + 1);
      if (remaining > 0) {
        const baseDelay =
          remaining < 16
            ? 45 + (16 - remaining) ** 2 * 1.7
            : done < 8
            ? 150 - done * 13
            : 45;
        const speedFactor = fastModeRef.current ? 2.5 : 1;
        spinTimeoutRef.current = window.setTimeout(step, baseDelay / speedFactor);
        return;
      }

      const symId = TRACK_ORDER[currentPos];
      let gain =
        serverGain !== null
          ? serverGain
          : symId < 6
          ? snapshotBets[symId] * SYMBOLS[symId].multiplier
          : 0;

      // Demo-only progressive jackpot: 2% of demo stakes feed the pool.
      // An ananas result with an active ananas stake awards the virtual pool.
      if (spinMode === 'gratuit') {
        setDemoSpinsCount((count) => {
          const next = count + 1;
          try { window.localStorage.setItem('rondefruit-demo-spins-v1', String(next)); } catch { /* storage optional */ }
          return next;
        });
        const contribution = Math.floor(snapshotTotal * 0.02);
        const wonJackpot = symId === 5 && snapshotBets[5] > 0;
        if (wonJackpot) {
          const award = jackpotPool;
          gain += award;
          setLastJackpotWin(award);
          setJackpotWins((count) => count + 1);
          setJackpotPool(JACKPOT_SEED);
          try { window.localStorage.setItem(JACKPOT_STORAGE_KEY, String(JACKPOT_SEED)); } catch { /* storage optional */ }
        } else {
          setLastJackpotWin(0);
          setJackpotPool((pool) => {
            const next = pool + contribution;
            try { window.localStorage.setItem(JACKPOT_STORAGE_KEY, String(next)); } catch { /* storage optional */ }
            return next;
          });
        }
      } else {
        setLastJackpotWin(0);
      }

      updateCurrentSession(spinMode, (prev) => ({
        balance: cloudSyncUser ? prev.balance : prev.balance + gain,
        totalWagered: prev.totalWagered + snapshotTotal,
        totalReturned: prev.totalReturned + gain,
        history: [TRACK_SLOTS[currentPos].display, ...prev.history].slice(0, 8),
        bestWin: Math.max(prev.bestWin, gain),
      }));

      if (settledOnServer && serverBalanceXof !== null) {
        setProfile((prev) =>
          prev
            ? {
                ...prev,
                balanceXof: serverBalanceXof,
                totalWageredXof: prev.totalWageredXof + snapshotTotal,
                totalWonXof: prev.totalWonXof + gain,
              }
            : prev
        );
      }

      setPrevBets(snapshotBets);
      setBets([0, 0, 0, 0, 0, 0]);
      setIsSpinning(false);
      setIsLastStep(false);

      if (gain > 0) {
        setWinSlot(currentPos);
        setBurstKey((prev) => prev + 1);
        setLastOutcome('win');
        setLastWin(gain);
        setMessage(`Gagné : +${gain.toLocaleString('fr-FR')} ${spinMode === 'gratuit' ? 'crédits' : 'XOF'}`);
        const notes =
          SYMBOLS[symId].multiplier >= 15
            ? [523, 659, 784, 1047, 784, 1047, 1319]
            : [523, 659, 784, 1047];
        melodyTimeoutsRef.current = playMelody(notes, 110, soundLevelRef.current);
      } else {
        setLastOutcome('loss');
        setLastWin(0);
        setMessage('Perdu');
        melodyTimeoutsRef.current = playMelody([330, 247, 165], 160, soundLevelRef.current);
      }
    };

    spinTimeoutRef.current = window.setTimeout(step, 45);
  };

  const claimV5Reward = (amount: number) => {
    setSessions((prev) => ({ ...prev, gratuit: { ...prev.gratuit, balance: prev.gratuit.balance + amount } }));
    setMessage(`Mission accomplie : +${amount} crédits Démo !`);
  };

  const saveDemoPlayerName = (value: string) => {
    setDemoPlayerName(value || 'Joueur');
    try { window.localStorage.setItem('rondefruit-v5-player-name', value || 'Joueur'); } catch { /* storage optional */ }
  };

  const claimDailyBonus = () => {
    if (dailyBonusClaimed) return;
    setSessions((prev) => ({ ...prev, gratuit: { ...prev.gratuit, balance: prev.gratuit.balance + 100 } }));
    setDailyBonusClaimed(true);
    try { window.localStorage.setItem(DAILY_BONUS_KEY, localDayKey()); } catch { /* storage optional */ }
  };

  const currencyLabel = activeMode === 'gratuit' ? 'crédits' : 'XOF';
  const soundShortLabel = ['Coupé', 'Doux', 'Fort'][soundLevel];
  const SoundIcon = soundLevel === 0 ? VolumeX : soundLevel === 1 ? Volume1 : Volume2;

  // Dedicated Admin & Agent workspaces — ZERO game access for these roles
  if (authUser && profileLoading && !profile) {
    return (
      <div className="min-h-dvh w-full bg-[#080C16] text-[#F4F1EA] flex flex-col items-center justify-center gap-3 p-6">
        <p className="font-display text-2xl font-bold text-[#E2B857]">BETCASHIN</p>
        <p className="text-sm text-[#F4F1EA]/60">Chargement de votre espace…</p>
      </div>
    );
  }

  if (authUser && isAdmin && profile) {
    return (
      <>
        <AdminPortal user={authUser} profile={profile} onSignOut={handleSignOut} />
        <OfflineIndicator />
      </>
    );
  }

  if (authUser && isAgentRole && profile) {
    return (
      <>
        <AgentPortal
          user={authUser}
          profile={profile}
          onRefreshProfile={handleAgentRefreshProfile}
          onSignOut={handleSignOut}
        />
        <OfflineIndicator />
      </>
    );
  }

  return (
    <div className={`relative h-dvh w-full flex flex-col bg-[#080C16] text-[#F4F1EA] overflow-x-hidden overflow-y-auto machine-${v5Machine}`}>
      {/* Subtle architectural ambient glow */}
      <div
        aria-hidden="true"
        className="theme-ambient-glow pointer-events-none fixed inset-0 z-0"
      />

      <TokenRain burstKey={burstKey} />

      {/* Clean 3-Zone Top Bar */}
      <header className="shrink-0 z-30 border-b border-white/[0.08] bg-[#080C16]/90 backdrop-blur-md pt-safe">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 sm:gap-8 px-4 sm:px-6 lg:px-8">
          <a
            href="#jeu"
            className="font-display text-base sm:text-xl font-bold tracking-tight text-[#E2B857] whitespace-nowrap shrink-0"
          >
            BETCASHIN
          </a>

          <nav aria-label="Navigation principale" className="flex items-center gap-1 sm:gap-6 text-xs sm:text-sm font-medium text-[#F4F1EA]/75">
            <button
              type="button"
              onClick={() => setV5HubOpen(true)}
              className="inline-flex min-h-[36px] items-center gap-1.5 px-1.5 hover:text-[#F4F1EA] hover:underline underline-offset-8 decoration-[#E2B857]/60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>Centre</span>
            </button>
            <button
              type="button"
              onClick={() => setWalletOpen(true)}
              disabled={!liveRealMoneyEnabled}
              className="inline-flex min-h-[36px] items-center gap-1.5 px-1.5 hover:text-[#E2B857] hover:underline underline-offset-8 decoration-[#E2B857]/60 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-45"
            >
              <Wallet className="h-3.5 w-3.5 sm:hidden text-[#E2B857]" aria-hidden="true" />
              <span className="hidden sm:inline">Portefeuille</span>
            </button>
            <button
              type="button"
              onClick={() => setAffiliateOpen(true)}
              disabled={!liveRealMoneyEnabled}
              className="inline-flex min-h-[36px] items-center gap-1.5 px-1.5 hover:text-[#E2B857] hover:underline underline-offset-8 decoration-[#E2B857]/60 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-45"
            >
              <Gift className="h-3.5 w-3.5 sm:hidden text-[#E2B857]" aria-hidden="true" />
              <span className="hidden sm:inline">Affiliation</span>
            </button>
            <button
              type="button"
              onClick={() => setRulesOpen(true)}
              className="inline-flex min-h-[36px] items-center gap-1.5 px-1.5 hover:text-[#F4F1EA] hover:underline underline-offset-8 decoration-[#E2B857]/60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <HelpCircle className="h-3.5 w-3.5 sm:hidden text-[#E2B857]" aria-hidden="true" />
              <span className="hidden sm:inline">Règles</span>
            </button>
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            {authUser ? (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setSecurityOpen(true)}
                  aria-label="Sécurité du compte et mot de passe"
                  title="Sécurité & mot de passe"
                  className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg border border-white/[0.12] bg-[#0F1626] px-2 text-xs font-medium text-[#E2B857] hover:border-[#E2B857]/50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => void handleSignOut()}
                  aria-label="Se déconnecter"
                  title={profile?.displayName || authUser.email || 'Déconnexion'}
                  className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#0F1626] px-3 text-xs font-medium text-[#F4F1EA]/85 hover:border-[#E2B857]/50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <LogOut className="h-3.5 w-3.5 text-[#E2B857]" aria-hidden="true" />
                  <span className="hidden sm:inline">Quitter</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={authBusy}
                onClick={() => setAuthModalOpen(true)}
                className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg bg-[#E2B857] px-3.5 text-xs font-bold text-[#080C16] hover:bg-[#ECC86E] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Connexion</span>
              </button>
            )}
            <PWAInstallButton />
          </div>
        </div>
      </header>

      {!liveRealMoneyEnabled && (
        <div role="status" className="relative z-20 border-b border-emerald-400/20 bg-emerald-500/10 px-3 py-2 text-center text-xs font-semibold text-emerald-200">
          Mode Démo actif · crédits virtuels uniquement · argent réel temporairement suspendu.
        </div>
      )}

      {authUser && profile?.mustChangePassword && (
        <div role="alert" className="relative z-20 border-b border-amber-400/30 bg-amber-500/15 px-4 py-2 text-xs text-amber-100">
          <div className="mx-auto flex max-w-6xl items-center justify-between gap-3">
            <span>Mot de passe temporaire actif : changez-le pour sécuriser votre compte.</span>
            <button
              type="button"
              onClick={() => setSecurityOpen(true)}
              className="shrink-0 font-bold text-[#E2B857] underline underline-offset-4 cursor-pointer"
            >
              Modifier maintenant
            </button>
          </div>
        </div>
      )}

      {liveRealMoneyEnabled && (() => {
        const activeBanner = announcements.find((a) => !dismissedAnnIds.includes(a.announcementId));
        if (!activeBanner) return null;
        const toneClass =
          activeBanner.level === 'warning'
            ? 'border-amber-400/25 bg-amber-500/10 text-amber-100'
            : activeBanner.level === 'promo'
            ? 'border-[#E2B857]/25 bg-[#E2B857]/10 text-[#F4F1EA]'
            : 'border-white/[0.08] bg-[#0B1120]/90 text-[#F4F1EA]/85';
        return (
          <div className={`relative z-20 border-b px-4 py-1.5 text-xs ${toneClass}`}>
            <div className="mx-auto flex max-w-6xl items-center justify-between gap-3">
              <p className="truncate">
                <strong className="font-semibold text-[#E2B857]">{activeBanner.title}</strong>
                <span className="mx-2 opacity-40" aria-hidden="true">·</span>
                <span>{activeBanner.message}</span>
              </p>
              <button
                type="button"
                aria-label="Masquer l’annonce"
                onClick={() => setDismissedAnnIds((prev) => [...prev, activeBanner.announcementId])}
                className="shrink-0 text-current/60 hover:text-current cursor-pointer"
              >
                ×
              </button>
            </div>
          </div>
        );
      })()}

      {/* Main Reorganized Adaptive Workspace */}
      <main
        ref={mainRef}
        id="jeu"
        className="relative z-10 flex-1 min-h-0 flex items-center justify-center px-3 sm:px-6 lg:px-8 py-1.5 sm:py-3 pb-safe"
      >
        <div
          className={`mx-auto w-full max-w-6xl grid items-center ${
            isSideBySide
              ? 'grid-cols-12 gap-5 lg:gap-10'
              : density === 'compact'
              ? 'grid-cols-1 gap-1.5'
              : 'grid-cols-1 gap-2.5 sm:gap-4'
          }`}
        >
          {/* Zone 1: Enlarged Luminous Wheel with Integrated Readout & History */}
          <section
            aria-label="Plateau de jeu"
            className={`${isSideBySide ? 'col-span-6' : ''} flex items-center justify-center`}
          >
            <div className="flex w-full flex-col items-center gap-2 sm:gap-3">
            <FruitTrack
              activePos={activePos}
              isSpinning={isSpinning}
              isLastStep={isLastStep}
              winSlot={winSlot}
              balance={balance}
              currencyLabel={currencyLabel}
              bets={bets}
              history={history}
              message={message}
              lastOutcome={lastOutcome}
              lastWin={lastWin}
            />
            {activeMode === 'gratuit' && <JackpotPanel pool={jackpotPool} wins={jackpotWins} contribution={Math.floor(totalBet * 0.02)} lastWin={lastJackpotWin} dailyBonusClaimed={dailyBonusClaimed} onClaimDailyBonus={claimDailyBonus} />}
            </div>
          </section>

          {/* Zone 2 & 3: Mode Switcher + Betting Table + Action Console */}
          <section
            aria-label="Tableau des mises et commandes"
            className={`${isSideBySide ? 'col-span-6' : ''} flex flex-col ${
              density === 'compact' ? 'gap-1.5' : density === 'normal' ? 'gap-2' : 'gap-3'
            }`}
          >
            {/* Mode Switcher: Jouer vs Démo */}
            <div
              role="group"
              aria-label="Mode de jeu"
              className="grid grid-cols-2 gap-1 rounded-xl border border-white/10 bg-[#0F1626] p-1"
            >
              {(['jouer', 'gratuit'] as const).map((modeKey) => {
                const mode = GAME_MODES[modeKey];
                const isSelected = activeMode === modeKey;
                return (
                  <button
                    key={modeKey}
                    type="button"
                    disabled={isSpinning || (modeKey === 'jouer' && !liveRealMoneyEnabled)}
                    aria-pressed={isSelected}
                    title={modeKey === 'jouer' && !liveRealMoneyEnabled ? 'Temporairement suspendu par l’administration' : undefined}
                    onClick={() => handleSwitchMode(modeKey)}
                    className={`${
                      density === 'compact'
                        ? 'min-h-[32px]'
                        : density === 'normal'
                        ? 'min-h-[36px]'
                        : 'min-h-[40px]'
                    } rounded-lg px-2 py-1 text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap truncate cursor-pointer disabled:opacity-45 ${
                      isSelected
                        ? modeKey === 'gratuit'
                          ? 'bg-emerald-500 text-[#080C16]'
                          : 'bg-[#E2B857] text-[#080C16]'
                        : 'text-[#F4F1EA]/75 hover:text-[#F4F1EA]'
                    }`}
                  >
                    {modeKey === 'jouer' && !liveRealMoneyEnabled ? 'Argent réel · pause' : mode.label}
                  </button>
                );
              })}
            </div>

            {/* Band 1: Stake Readout + Chip Value Selector + Audio/Speed Controls */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-baseline gap-1.5 whitespace-nowrap">
                <span className="text-xs sm:text-sm text-[#F4F1EA]/65">Mise :</span>
                <strong className="font-mono text-sm sm:text-base font-bold text-[#E2B857] tabular-nums">
                  {totalBet.toLocaleString('fr-FR')} {currencyLabel}
                </strong>
              </div>

              <div className="flex items-center gap-1.5">
                <div
                  className="inline-flex items-center gap-0.5 rounded-xl border border-white/10 bg-[#0F1626] p-0.5"
                  role="group"
                  aria-label="Unité de mise"
                >
                  {BET_UNITS.map((val) => {
                    const active = unit === val;
                    return (
                      <button
                        key={val}
                        type="button"
                        disabled={isSpinning}
                        aria-pressed={active}
                        onClick={() => handleSelectUnit(val)}
                        className={`min-h-[32px] sm:min-h-[34px] rounded-lg px-1.5 sm:px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 ${
                          active
                            ? 'bg-[#E2B857] text-[#080C16]'
                            : 'text-[#F4F1EA]/80 hover:text-[#F4F1EA]'
                        }`}
                      >
                        {val}
                      </button>
                    );
                  })}
                </div>

                <button
                  type="button"
                  onClick={handleCycleSound}
                  aria-label={`Volume : ${soundShortLabel}`}
                  title={`Volume : ${soundShortLabel}`}
                  className="inline-flex min-h-[34px] sm:min-h-[36px] items-center gap-1 rounded-xl border border-white/10 bg-[#0F1626] px-2.5 py-1 text-xs font-medium text-[#F4F1EA]/90 transition-colors hover:border-[#E2B857]/50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <SoundIcon className="h-3.5 w-3.5 text-[#E2B857]" aria-hidden="true" />
                  <span className="hidden sm:inline">{soundShortLabel}</span>
                </button>

                <button
                  type="button"
                  aria-pressed={fastMode}
                  onClick={() => setFastMode((prev) => !prev)}
                  title="Tour rapide"
                  className={`inline-flex min-h-[34px] sm:min-h-[36px] items-center gap-1 rounded-xl border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    fastMode
                      ? 'border-[#E2B857] bg-[#E2B857] text-[#080C16]'
                      : 'border-white/10 bg-[#0F1626] text-[#F4F1EA]/90 hover:border-[#E2B857]/50'
                  }`}
                >
                  <Zap className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="hidden sm:inline">Rapide</span>
                </button>
              </div>
            </div>

            {/* Band 2: 3x2 Fruit Betting Grid */}
            <div
              className={`grid grid-cols-3 ${
                density === 'compact' ? 'gap-1.5' : 'gap-2 sm:gap-2.5'
              }`}
            >
              {SYMBOLS.map((sym, idx) => {
                const currentStake = bets[idx];
                const canAdd = !isSpinning && balance >= unit;
                const hasStake = currentStake > 0;

                return (
                  <div
                    key={sym.id}
                    className={`relative flex flex-col rounded-xl border transition-colors ${
                      hasStake
                        ? 'border-[#E2B857] bg-[#151F33]'
                        : 'border-white/[0.08] bg-[#0F1626] hover:border-white/25'
                    }`}
                  >
                    <button
                      type="button"
                      disabled={!canAdd}
                      onClick={() => handleAddBet(idx)}
                      aria-label={`Miser ${unit} ${currencyLabel} sur ${sym.label}, multiplicateur ×${sym.multiplier}, mise actuelle ${currentStake} ${currencyLabel}`}
                      className={`flex w-full ${
                        density === 'compact'
                          ? 'min-h-[48px] p-1.5'
                          : density === 'normal'
                          ? 'min-h-[62px] p-2'
                          : 'min-h-[78px] p-2.5'
                      } flex-col justify-between text-left transition-transform duration-100 active:scale-[0.98] disabled:opacity-45 cursor-pointer`}
                    >
                      <div className="flex w-full items-center justify-between gap-1">
                        <img
                          src={FRUIT_IMAGES[sym.id]}
                          alt={sym.label}
                          referrerPolicy="no-referrer"
                          draggable={false}
                          className={`${
                            density === 'compact'
                              ? 'h-6 w-6'
                              : density === 'normal'
                              ? 'h-8 w-8'
                              : 'h-10 w-10'
                          } rounded-lg object-cover`}
                        />
                        <span className="font-mono text-[11px] sm:text-xs font-bold text-[#E2B857] tabular-nums">
                          ×{sym.multiplier}
                        </span>
                      </div>

                      <div
                        className={`${
                          density === 'compact' ? 'mt-0.5' : 'mt-1.5'
                        } flex w-full items-baseline justify-between gap-1`}
                      >
                        <span className="text-[10px] sm:text-xs font-medium text-[#F4F1EA]/75 truncate">
                          {sym.label}
                        </span>
                        <span
                          className={`font-mono text-[11px] sm:text-xs font-bold tabular-nums ${
                            hasStake ? 'text-[#E2B857]' : 'text-[#F4F1EA]/40'
                          }`}
                        >
                          {currentStake} <span className="text-[9px] font-normal">{currencyLabel}</span>
                        </span>
                      </div>
                    </button>

                    {hasStake && !isSpinning && (
                      <button
                        type="button"
                        onClick={(e) => handleRemoveBet(idx, e)}
                        aria-label={`Retirer ${Math.min(unit, currentStake)} de ${sym.label}`}
                        className="absolute -top-1.5 -right-1.5 flex h-6 w-6 items-center justify-center rounded-full border border-white/15 bg-[#080C16] text-[#F4F1EA] shadow-md hover:border-[#E2B857] hover:text-[#E2B857] cursor-pointer"
                      >
                        <Minus className="h-3 w-3" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Band 3: Unified 4-Action Utility Bar + Full-Width Primary CTA */}
            <div className={`flex flex-col ${density === 'compact' ? 'gap-1.5' : 'gap-2'}`}>
              <div
                className={`grid grid-cols-4 ${
                  density === 'compact' ? 'gap-1.5' : 'gap-2'
                }`}
              >
                <button
                  type="button"
                  disabled={isSpinning || balance < unit * 6}
                  onClick={handleBetAll}
                  title="Miser sur tous les fruits"
                  className={`${
                    density === 'compact'
                      ? 'min-h-[34px]'
                      : density === 'normal'
                      ? 'min-h-[38px]'
                      : 'min-h-[42px]'
                  } rounded-xl border border-white/10 bg-[#0F1626] px-1.5 py-1 text-[11px] sm:text-xs font-medium text-[#F4F1EA] transition-colors hover:border-[#E2B857]/60 disabled:opacity-40 whitespace-nowrap truncate cursor-pointer`}
                >
                  Tous
                </button>
                <button
                  type="button"
                  disabled={isSpinning || totalBet === 0 || balance < totalBet}
                  onClick={handleDoubleBets}
                  className={`${
                    density === 'compact'
                      ? 'min-h-[34px]'
                      : density === 'normal'
                      ? 'min-h-[38px]'
                      : 'min-h-[42px]'
                  } rounded-xl border border-white/10 bg-[#0F1626] px-1.5 py-1 text-[11px] sm:text-xs font-medium text-[#F4F1EA] transition-colors hover:border-[#E2B857]/60 disabled:opacity-40 whitespace-nowrap cursor-pointer`}
                >
                  Doubler
                </button>
                <button
                  type="button"
                  disabled={isSpinning || prevTotal === 0 || totalBet > 0 || prevTotal > balance}
                  onClick={handleRepeatBet}
                  title="Remettre la même mise"
                  className={`${
                    density === 'compact'
                      ? 'min-h-[34px]'
                      : density === 'normal'
                      ? 'min-h-[38px]'
                      : 'min-h-[42px]'
                  } rounded-xl border border-white/10 bg-[#0F1626] px-1.5 py-1 text-[11px] sm:text-xs font-medium text-[#E2B857] transition-colors hover:border-[#E2B857]/60 disabled:opacity-40 whitespace-nowrap cursor-pointer`}
                >
                  Répéter
                </button>
                <button
                  type="button"
                  disabled={isSpinning || totalBet === 0}
                  onClick={handleClearBets}
                  className={`${
                    density === 'compact'
                      ? 'min-h-[34px]'
                      : density === 'normal'
                      ? 'min-h-[38px]'
                      : 'min-h-[42px]'
                  } rounded-xl border border-white/10 bg-[#0F1626] px-1.5 py-1 text-[11px] sm:text-xs font-medium text-[#F4F1EA]/85 transition-colors hover:border-rose-400/50 disabled:opacity-40 whitespace-nowrap cursor-pointer`}
                >
                  Effacer
                </button>
              </div>

              <button
                type="button"
                disabled={isSpinning || (totalBet === 0 && balance >= 10)}
                onClick={() => void handleLaunch()}
                className={`w-full inline-flex ${
                  density === 'compact'
                    ? 'min-h-[40px]'
                    : density === 'normal'
                    ? 'min-h-[46px]'
                    : 'min-h-[52px]'
                } items-center justify-center gap-2 rounded-xl bg-[#E2B857] px-5 py-2 text-sm sm:text-base font-bold text-[#080C16] shadow-lg shadow-black/30 transition-transform duration-150 hover:bg-[#ECC86E] active:scale-[0.98] disabled:opacity-40 whitespace-nowrap cursor-pointer`}
              >
                {needsDeposit ? (
                  <>
                    <Wallet className="h-4 w-4 sm:h-5 sm:w-5" aria-hidden="true" />
                    <span>Déposer (SasPay / Agent)</span>
                  </>
                ) : needsRestart ? (
                  <>
                    <RotateCcw className="h-4 w-4 sm:h-5 sm:w-5" aria-hidden="true" />
                    <span>Recommencer (500 crédits)</span>
                  </>
                ) : (
                  <>
                    <Play className="h-4 w-4 sm:h-5 sm:w-5 fill-current" aria-hidden="true" />
                    <span>
                      {isSpinning
                        ? 'Rotation en cours…'
                        : totalBet > 0
                        ? `Lancer · ${totalBet.toLocaleString('fr-FR')} ${currencyLabel}`
                        : 'Lancer'}
                    </span>
                  </>
                )}
              </button>
            </div>

            {/* Band 4: Compact Session Telemetry */}
            {totalWagered > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 border-t border-white/8 pt-1.5 text-[11px] sm:text-xs text-[#F4F1EA]/65 font-mono tabular-nums">
                <div className="flex flex-wrap items-center gap-x-2">
                  <span>Misé : {totalWagered} {currencyLabel}</span>
                  <span aria-hidden="true">·</span>
                  <span>Rendu : {totalReturned} {currencyLabel}</span>
                  <span aria-hidden="true">·</span>
                  <span>Record : {bestWin} {currencyLabel}</span>
                </div>
                {!useCloudWallet && (
                  <button
                    type="button"
                    disabled={isSpinning}
                    onClick={handleResetSession}
                    className="font-sans text-[11px] sm:text-xs font-medium text-[#F4F1EA]/55 underline decoration-white/25 underline-offset-4 hover:text-[#F4F1EA] disabled:opacity-40 cursor-pointer"
                  >
                    Réinitialiser
                  </button>
                )}
              </div>
            )}
          </section>
        </div>
      </main>

      <V5Hub
        open={v5HubOpen}
        onClose={() => setV5HubOpen(false)}
        user={authUser}
        profile={profile}
        playerName={demoPlayerName}
        soundEnabled={soundLevel > 0}
        totalWagered={sessions.gratuit.totalWagered}
        totalReturned={sessions.gratuit.totalReturned}
        bestWin={sessions.gratuit.bestWin}
        history={sessions.gratuit.history}
        demoSpinsCount={demoSpinsCount}
        onReward={claimV5Reward}
        onPlayerName={saveDemoPlayerName}
        onSoundChange={(enabled) => setSoundLevel(enabled ? 2 : 0)}
        onMachineChange={setV5Machine}
        onRefreshProfile={async () => {
          await refreshProfile();
        }}
      />
      <AuthModal
        isOpen={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        onGoogleSignIn={handleSignIn}
        onAuthSuccess={async () => {
          await refreshProfile();
        }}
      />
      <RulesModal
        isOpen={rulesOpen}
        onClose={() => setRulesOpen(false)}
        activeMode={activeMode}
        limits={saspayConfig?.limits}
      />
      <WalletDrawer
        isOpen={walletOpen}
        onClose={() => {
          setWalletOpen(false);
          void refreshPlatformConfig();
        }}
        user={authUser}
        profile={profile}
        onSignIn={async () => setAuthModalOpen(true)}
        onRefreshProfile={async () => {
          await refreshProfile();
        }}
      />
      <AffiliateModal
        isOpen={affiliateOpen}
        onClose={() => setAffiliateOpen(false)}
        user={authUser}
        profile={profile}
        affiliateRules={saspayConfig?.affiliate}
        onSignIn={async () => setAuthModalOpen(true)}
        onRefreshProfile={async () => {
          await refreshProfile();
        }}
      />
      <AccountSecurityModal
        isOpen={securityOpen}
        onClose={() => setSecurityOpen(false)}
        user={authUser}
        profile={profile}
        onRefreshProfile={async () => {
          await refreshProfile();
        }}
      />
      <OfflineIndicator />
    </div>
  );
}
