export interface FruitSymbol {
  id: number;
  emoji: string;
  multiplier: number;
  label: string;
  accentColor: string;
}

export type GameMode = 'jouer' | 'gratuit';

export const GAME_MODES: Record<
  GameMode,
  { id: GameMode; label: string; shortLabel: string; rtp: number }
> = {
  jouer: {
    id: 'jouer',
    label: 'Jouer',
    shortLabel: 'Jouer',
    rtp: 0.7,
  },
  gratuit: {
    id: 'gratuit',
    label: 'Démo',
    shortLabel: 'Démo',
    rtp: 0.95,
  },
};

export const SYMBOLS: readonly FruitSymbol[] = [
  { id: 0, emoji: '🍓', multiplier: 2, label: 'Fraise', accentColor: '#F43F5E' },
  { id: 1, emoji: '🍋', multiplier: 5, label: 'Citron', accentColor: '#FACC15' },
  { id: 2, emoji: '🍊', multiplier: 10, label: 'Orange', accentColor: '#FB923C' },
  { id: 3, emoji: '🍉', multiplier: 15, label: 'Pastèque', accentColor: '#10B981' },
  { id: 4, emoji: '🍇', multiplier: 20, label: 'Raisin', accentColor: '#A855F7' },
  { id: 5, emoji: '🍍', multiplier: 40, label: 'Ananas', accentColor: '#EAB308' },
] as const;

// 24-slot clockwise perimeter track (6 = miss '✖')
export const TRACK_ORDER: readonly number[] = [
  0, 1, 6, 0, 2, 3,
  0, 1, 6, 0, 4, 2,
  0, 1, 6, 0, 3, 5,
  0, 1, 6, 0, 2, 4,
] as const;

export interface TrackSlot {
  index: number;
  symbolId: number;
  display: string;
  label: string;
  multiplier: number | null;
  gridRow: number;
  gridCol: number;
}

export const TRACK_SLOTS: readonly TrackSlot[] = TRACK_ORDER.map((symbolId, index) => {
  const gridRow =
    index < 6 ? 1 : index < 12 ? index - 5 : index < 18 ? 7 : 25 - index;
  const gridCol =
    index < 6 ? index + 1 : index < 12 ? 7 : index < 18 ? 19 - index : 1;

  if (symbolId === 6) {
    return {
      index,
      symbolId,
      display: '✖',
      label: 'Case vide',
      multiplier: null,
      gridRow,
      gridCol,
    };
  }

  const sym = SYMBOLS[symbolId];
  return {
    index,
    symbolId,
    display: sym.emoji,
    label: sym.label,
    multiplier: sym.multiplier,
    gridRow,
    gridCol,
  };
});

export const INITIAL_BALANCE = 500;
export const BET_UNITS = [10, 50, 100] as const;
export type BetUnit = (typeof BET_UNITS)[number];
export type SoundLevel = 0 | 1 | 2;

export function getSymbolProbability(multiplier: number, rtp: number): number {
  return rtp / multiplier;
}

export function getMissProbability(rtp: number): number {
  const winProbSum = SYMBOLS.reduce((sum, sym) => sum + rtp / sym.multiplier, 0);
  return Math.max(0, 1 - winProbSum);
}

export function drawTargetSlot(rtp: number): number {
  let r = Math.random();
  let s = 0;
  while (s < 6 && (r -= rtp / SYMBOLS[s].multiplier) >= 0) {
    s++;
  }
  const matchingIndices = TRACK_ORDER
    .map((val, idx) => (val === s ? idx : -1))
    .filter((idx) => idx >= 0);

  return matchingIndices[Math.floor(Math.random() * matchingIndices.length)];
}
