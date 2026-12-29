import type { RequestHandler } from 'express';
import { REAL_MONEY_ENABLED } from '../config/featureFlags';

const FINANCIAL_PATHS = [
  '/api/payments/',
  '/api/wallet/agent/',
  '/api/agent/',
  '/api/admin/agents/',
] as const;

/** Blocks every money-moving POST/PUT/PATCH/DELETE while the release gate is closed. */
export const financialFeatureGate: RequestHandler = (req, res, next) => {
  const protectedPath =
    FINANCIAL_PATHS.some((prefix) => req.path.startsWith(prefix)) ||
    req.path === '/api/wallet/affiliate/transfer' ||
    req.path === '/api/wallet/referral/apply' ||
    req.path === '/api/webhooks/saspay';

  if (protectedPath && req.method !== 'GET' && !REAL_MONEY_ENABLED) {
    res.status(423).json({
      error:
        'Fonction financière verrouillée : activation après validation réglementaire, sécurité et prestataire.',
    });
    return;
  }
  next();
};
