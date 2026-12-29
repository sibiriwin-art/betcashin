import dotenv from 'dotenv';
import { isRealMoneyReleaseEnabled } from './releaseGate';
export { isRealMoneyReleaseEnabled } from './releaseGate';

// Load .env before evaluating release flags (ES modules evaluate imports before server.ts body).
dotenv.config();

/**
 * Money-moving features are opt-in and fail closed. A missing or malformed flag
 * always leaves BETCASHIN in Demo mode. The approval reference is a second gate,
 * not a substitute for legal/provider approval or an independent security review.
 */
const rawApprovalId = (process.env.REAL_MONEY_APPROVAL_ID || '').trim();
export const HAS_REAL_MONEY_APPROVAL_ID = rawApprovalId.length >= 4;
export const REAL_MONEY_APPROVAL_LENGTH = rawApprovalId.length;

export const REAL_MONEY_ENABLED = isRealMoneyReleaseEnabled({
  realMoneyEnabled: process.env.REAL_MONEY_ENABLED,
  approvalId: rawApprovalId,
});

/**
 * Non-secret status summary for Admin compliance diagnostics (zero raw secrets).
 */
export function getReleaseGateSummary() {
  const rawRealMoneyEnv = (process.env.REAL_MONEY_ENABLED || '').trim().toLowerCase();
  const rawViteRealMoneyEnv = (process.env.VITE_REAL_MONEY_ENABLED || '').trim().toLowerCase();
  return {
    realMoneyEnvMode:
      rawRealMoneyEnv === 'true'
        ? ('enabled' as const)
        : rawRealMoneyEnv === 'false'
        ? ('disabled' as const)
        : ('default_disabled' as const),
    viteRealMoneyEnvMode:
      rawViteRealMoneyEnv === 'true'
        ? ('enabled' as const)
        : rawViteRealMoneyEnv === 'false'
        ? ('disabled' as const)
        : ('default_disabled' as const),
    approvalConfigured: HAS_REAL_MONEY_APPROVAL_ID,
    approvalLength: REAL_MONEY_APPROVAL_LENGTH,
    serverFlagEnabled: REAL_MONEY_ENABLED,
  };
}
