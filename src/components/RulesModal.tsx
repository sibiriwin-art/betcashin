import React from 'react';
import { X } from 'lucide-react';
import { FRUIT_IMAGES } from './FruitTrack';
import {
  GAME_MODES,
  SYMBOLS,
  TRACK_ORDER,
  type GameMode,
} from '../game/constants';
import type { PlatformLimits } from '../types/wallet';

interface RulesModalProps {
  isOpen: boolean;
  onClose: () => void;
  activeMode: GameMode;
  limits?: PlatformLimits;
}

export const RulesModal: React.FC<RulesModalProps> = ({ isOpen, onClose, activeMode, limits }) => {
  if (!isOpen) return null;

  const minBet = limits?.minBetXof ?? 10;
  const maxBet = limits?.maxBetXof ?? 100_000;

  const countSlots = (symbolId: number) =>
    TRACK_ORDER.filter((id) => id === symbolId).length;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="rules-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-white/10 bg-[#0F1626] p-6 text-left shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="rules-modal-title" className="font-display text-xl font-bold text-[#E2B857]">
              Règles du jeu
            </h2>
            <p className="mt-1 text-xs text-[#F4F1EA]/65">
              Mode actif : {GAME_MODES[activeMode].label}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer les règles"
            className="flex h-10 w-10 items-center justify-center rounded-xl text-[#F4F1EA]/70 hover:bg-white/10 hover:text-[#F4F1EA] cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <p className="mt-4 text-sm leading-relaxed text-[#F4F1EA]/85">
          Choisissez votre mode (<strong className="text-[#F4F1EA]">Jouer</strong> en XOF avec tirage sécurisé côté serveur, ou{' '}
          <strong className="text-[#F4F1EA]">Démo</strong> en crédits virtuels avec jackpot progressif). Misez entre{' '}
          <strong className="font-mono text-[#E2B857]">{minBet.toLocaleString('fr-FR')}</strong> et{' '}
          <strong className="font-mono text-[#E2B857]">{maxBet.toLocaleString('fr-FR')} XOF</strong> sur un ou plusieurs fruits puis lancez les 24 cases.
        </p>

        <div className="mt-4 overflow-hidden rounded-xl border border-white/10 bg-[#080C16]/70">
          <table className="w-full text-left text-xs sm:text-sm">
            <thead className="border-b border-white/10 text-[#F4F1EA]/60">
              <tr>
                <th className="px-3.5 py-2.5 font-medium">Symbole</th>
                <th className="px-3.5 py-2.5 font-medium text-right">Multiplicateur</th>
                <th className="px-3.5 py-2.5 font-medium text-right">Cases (sur 24)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5 font-mono tabular-nums">
              {SYMBOLS.map((sym) => (
                <tr key={sym.id}>
                  <td className="px-3.5 py-2 font-sans text-[#F4F1EA]">
                    <span className="inline-flex items-center gap-2">
                      <img
                        src={FRUIT_IMAGES[sym.id]}
                        alt={sym.label}
                        className="h-5 w-5 rounded object-cover"
                      />
                      <span>{sym.label}</span>
                    </span>
                  </td>
                  <td className="px-3.5 py-2 text-right text-[#E2B857]">×{sym.multiplier}</td>
                  <td className="px-3.5 py-2 text-right text-[#F4F1EA]/75">
                    {countSlots(sym.id)}
                  </td>
                </tr>
              ))}
              <tr>
                <td className="px-3.5 py-2 font-sans text-[#F4F1EA]/70">
                  <span className="mr-2 font-mono">×</span>Case vide
                </td>
                <td className="px-3.5 py-2 text-right text-[#F4F1EA]/50">×0</td>
                <td className="px-3.5 py-2 text-right text-[#F4F1EA]/50">
                  {countSlots(6)}
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="mt-5 w-full min-h-[44px] rounded-xl bg-[#E2B857] py-2.5 text-sm font-semibold text-[#080C16] hover:bg-[#ECC86E] cursor-pointer"
        >
          Retour au jeu
        </button>
      </div>
    </div>
  );
};
