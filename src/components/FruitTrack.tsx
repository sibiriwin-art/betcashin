import React from 'react';
import { Award, RotateCw, XCircle } from 'lucide-react';
import { TRACK_SLOTS } from '../game/constants';

export const FRUIT_IMAGES = [
  '/fruits/fraise.webp',
  '/fruits/citron.webp',
  '/fruits/orange.webp',
  '/fruits/pasteque.webp',
  '/fruits/raisin.webp',
  '/fruits/ananas.webp',
] as const;

interface FruitTrackProps {
  activePos: number;
  isSpinning: boolean;
  isLastStep: boolean;
  winSlot: number | null;
  balance: number;
  currencyLabel: string;
  bets: readonly number[];
  history: readonly string[];
  message: string;
  lastOutcome: 'idle' | 'win' | 'loss';
  lastWin: number;
}

export const FruitTrack: React.FC<FruitTrackProps> = ({
  activePos,
  isSpinning,
  isLastStep,
  winSlot,
  balance,
  currencyLabel,
  bets,
  history,
  message,
  lastOutcome,
  lastWin,
}) => {
  const [failedImages, setFailedImages] = React.useState<Record<number, boolean>>({});

  return (
    <div className="flex w-full items-center justify-center">
      <div
        className="fruit-track-frame fruit-track-themed relative grid grid-cols-7 grid-rows-7 gap-[1.35cqw] rounded-[24px] border bg-[#0F1626] p-[1.9cqw]"
        role="region"
        aria-label="Piste lumineuse à 24 cases"
      >
        {TRACK_SLOTS.map((slot) => {
          const dist = (activePos - slot.index + 24) % 24;
          const isOn = slot.index === activePos;
          const isTrail1 = isSpinning && !isLastStep && dist === 1;
          const isTrail2 = isSpinning && !isLastStep && dist === 2;
          const isWinner = winSlot === slot.index;
          const hasBet = slot.symbolId < 6 && bets[slot.symbolId] > 0;

          let tileClasses =
            'bg-[#131C2F] text-[#F4F1EA]/70 border border-white/[0.06]';

          if (isOn) {
            tileClasses =
              'bg-[#E2B857] text-[#080C16] scale-[1.06] z-10 shadow-[0_0_24px_rgba(226,184,87,0.62)] border border-[#FFF2C6]';
          } else if (isTrail1) {
            tileClasses =
              'bg-[#E2B857]/42 text-[#F4F1EA] scale-[1.02] border border-[#E2B857]/70';
          } else if (isTrail2) {
            tileClasses =
              'bg-[#1E2B45] text-[#F4F1EA] border border-[#E2B857]/28';
          } else if (hasBet) {
            tileClasses =
              'bg-[#18243E] text-[#F4F1EA] border border-[#E2B857]/70 shadow-[inset_0_1px_0_rgba(226,184,87,0.2)]';
          }

          return (
            <div
              key={slot.index}
              style={{
                gridRow: slot.gridRow,
                gridColumn: slot.gridCol,
              }}
              aria-label={`${slot.label}${slot.multiplier ? ` ×${slot.multiplier}` : ''}${isOn ? ', case active' : ''}`}
              className={`relative grid place-items-center rounded-[2.2cqw] font-bold select-none transition-[transform,opacity,background-color] duration-150 ${tileClasses} ${
                isWinner ? 'animate-win-tile ring-2 ring-[#FFF2C6]' : ''
              }`}
            >
              {slot.symbolId === 6 ? (
                <span className={`font-mono text-[4.6cqw] ${isOn ? 'text-[#080C16]' : 'text-[#F4F1EA]/30'}`} aria-hidden="true">
                  ×
                </span>
              ) : failedImages[slot.symbolId] ? (
                <span className="text-[4.6cqw] leading-none" aria-hidden="true">
                  {slot.display}
                </span>
              ) : (
                <img
                  src={FRUIT_IMAGES[slot.symbolId]}
                  alt={slot.label}
                  referrerPolicy="no-referrer"
                  loading="eager"
                  draggable={false}
                  onError={() =>
                    setFailedImages((prev) => ({ ...prev, [slot.symbolId]: true }))
                  }
                  className="h-[80%] w-[80%] rounded-[1.2cqw] object-cover drop-shadow-[0_2px_6px_rgba(0,0,0,0.5)]"
                />
              )}
              {hasBet && !isOn && (
                <span
                  aria-hidden="true"
                  className="absolute bottom-[0.8cqw] right-[0.8cqw] h-[1.4cqw] w-[1.4cqw] min-h-[5px] min-w-[5px] rounded-full bg-[#E2B857] shadow-[0_0_6px_rgba(226,184,87,0.8)]"
                />
              )}
            </div>
          );
        })}

        <div
          style={{ gridArea: '2 / 2 / 7 / 7' }}
          aria-live="polite"
          className="fruit-dial-recessed flex flex-col items-center justify-between overflow-hidden rounded-[16px] border border-white/[0.08] px-[3.2cqw] py-[3.4cqw] text-center"
        >
          <div className="flex flex-col items-center">
            <span className="text-[clamp(10px,2.7cqw,12px)] font-medium tracking-wide text-[#F4F1EA]/55">
              Solde disponible
            </span>
            <strong className="mt-[0.8cqw] font-display text-[clamp(22px,8.2cqw,44px)] font-bold leading-none text-[#E2B857] tabular-nums">
              {balance.toLocaleString('fr-FR')}{' '}
              <span className="text-[0.44em] font-sans font-semibold text-[#F4F1EA]/70">{currencyLabel}</span>
            </strong>
          </div>

          <div className="flex min-h-[10cqw] items-center justify-center px-[1cqw]">
            {isSpinning ? (
              <p className="inline-flex items-center gap-1.5 text-[clamp(11px,3.4cqw,15px)] font-medium text-[#E2B857]">
                <RotateCw className="h-[3.5cqw] w-[3.5cqw] min-h-[12px] min-w-[12px] shrink-0 animate-spin" aria-hidden="true" />
                <span className="truncate max-w-[20ch]">{message}</span>
              </p>
            ) : lastOutcome === 'win' && lastWin > 0 ? (
              <p className="inline-flex items-center gap-1.5 text-[clamp(12px,3.8cqw,17px)] font-semibold text-emerald-400">
                <Award className="h-[4cqw] w-[4cqw] min-h-[14px] min-w-[14px] shrink-0" aria-hidden="true" />
                <span>{message}</span>
              </p>
            ) : lastOutcome === 'loss' ? (
              <p className="inline-flex items-center gap-1.5 text-[clamp(11px,3.4cqw,15px)] font-medium text-rose-300">
                <XCircle className="h-[3.5cqw] w-[3.5cqw] min-h-[12px] min-w-[12px] shrink-0" aria-hidden="true" />
                <span>{message}</span>
              </p>
            ) : (
              <p className="text-[clamp(11px,3.2cqw,14px)] text-[#F4F1EA]/75 leading-snug max-w-[22ch]">
                {message}
              </p>
            )}
          </div>

          <div className="w-full border-t border-white/[0.08] pt-[2cqw] flex items-center justify-center gap-[2cqw] overflow-hidden">
            {history.length > 0 ? (
              history.slice(0, 7).map((item, index) => (
                <span
                  key={`${item}-${index}`}
                  className={`text-[clamp(12px,4cqw,19px)] leading-none transition-opacity ${
                    index === 0 ? 'opacity-100 scale-110' : 'opacity-40'
                  }`}
                >
                  {item}
                </span>
              ))
            ) : (
              <span className="text-[clamp(10px,2.7cqw,12px)] text-[#F4F1EA]/40">
                Derniers tirages
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
