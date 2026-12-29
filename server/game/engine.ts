import crypto from 'node:crypto';

export const SYMBOL_MULTIPLIERS = [2, 5, 10, 15, 20, 40] as const;
export const TRACK_ORDER = [
  0, 1, 6, 0, 2, 3,
  0, 1, 6, 0, 4, 2,
  0, 1, 6, 0, 3, 5,
  0, 1, 6, 0, 2, 4,
] as const;

/** Draws a server-authoritative slot using a cryptographic random source. */
export function drawSecureTargetSlot(rtp: number): number {
  const randInt = crypto.randomInt(0, 1_000_000_000);
  let r = randInt / 1_000_000_000;
  let symbol = 0;
  while (symbol < SYMBOL_MULTIPLIERS.length && (r -= rtp / SYMBOL_MULTIPLIERS[symbol]) >= 0) {
    symbol++;
  }
  const matching = TRACK_ORDER
    .map((value, index) => (value === symbol ? index : -1))
    .filter((index) => index >= 0);
  return matching[crypto.randomInt(0, matching.length)];
}
