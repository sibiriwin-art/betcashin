/** Pure fail-closed release gate, kept dependency-free for unit testing. */
export function isRealMoneyReleaseEnabled(env: { realMoneyEnabled?: string; approvalId?: string }): boolean {
  return env.realMoneyEnabled?.trim().toLowerCase() === 'true' &&
    (env.approvalId || '').trim().length >= 4;
}
