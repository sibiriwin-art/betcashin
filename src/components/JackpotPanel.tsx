import { Gift, Trophy } from 'lucide-react';

interface JackpotPanelProps {
  pool: number;
  wins: number;
  contribution: number;
  lastWin: number;
  dailyBonusClaimed: boolean;
  onClaimDailyBonus: () => void;
}

const formatCredits = (value: number) => `${Math.max(0, Math.floor(value)).toLocaleString('fr-FR')} cr.`;

/** Demo-only progressive jackpot. Never connects to cash wallets or payment APIs. */
export function JackpotPanel({
  pool,
  wins,
  contribution,
  lastWin,
  dailyBonusClaimed,
  onClaimDailyBonus,
}: JackpotPanelProps) {
  return (
    <section
      aria-label="Jackpot de démonstration"
      className="relative w-full overflow-hidden rounded-2xl border border-white/[0.08] bg-[#0F1626] p-3.5 sm:p-4"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-[#E2B857]/45 to-transparent"
      />
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[#E2B857]/80">
            Cagnotte démo
          </p>
          <h2 className="mt-0.5 font-display text-base font-bold leading-tight text-[#F4F1EA]">
            Jackpot progressif
          </h2>
          <p className="mt-1 text-xs text-[#F4F1EA]/55 tabular-nums">
            Ananas ×40 · +{formatCredits(contribution)} par tour
          </p>
        </div>
        <p className="font-mono text-lg sm:text-xl font-bold tabular-nums tracking-tight text-[#E2B857] shrink-0 pt-1">
          {formatCredits(pool)}
        </p>
      </div>

      <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.08] pt-3">
        <div className="flex items-center gap-2.5 text-xs text-[#F4F1EA]/60 tabular-nums">
          <span>{wins} gain{wins > 1 ? 's' : ''}</span>
          {lastWin > 0 && (
            <>
              <span aria-hidden="true" className="text-[#F4F1EA]/25">·</span>
              <span className="inline-flex items-center gap-1 font-medium text-emerald-400">
                <Trophy className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                +{formatCredits(lastWin)}
              </span>
            </>
          )}
        </div>

        <button
          type="button"
          disabled={dailyBonusClaimed}
          onClick={onClaimDailyBonus}
          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[#E2B857]/35 bg-[#151F33] px-3 text-xs font-semibold text-[#E2B857] transition-colors hover:border-[#E2B857]/70 hover:bg-[#1B2740] disabled:cursor-not-allowed disabled:border-white/[0.08] disabled:text-[#F4F1EA]/40 disabled:opacity-75 whitespace-nowrap cursor-pointer"
        >
          <Gift className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{dailyBonusClaimed ? 'Bonus récupéré' : 'Bonus quotidien (+100)'}</span>
        </button>
      </div>
    </section>
  );
}
