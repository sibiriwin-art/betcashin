export interface SasPayNetwork {
  code: string;
  label: string;
  country: string;
  countryLabel: string;
  dialCode: string;
  requiresOtp?: boolean;
}

export const SASPAY_NETWORKS: readonly SasPayNetwork[] = [
  { code: 'orange_bf', label: 'Orange Money', country: 'BF', countryLabel: 'Burkina Faso', dialCode: '+226', requiresOtp: true },
  { code: 'moov_bf', label: 'Moov Money', country: 'BF', countryLabel: 'Burkina Faso', dialCode: '+226' },
  { code: 'orange_ci', label: 'Orange Money', country: 'CI', countryLabel: "Côte d'Ivoire", dialCode: '+225' },
  { code: 'mtn_ci', label: 'MTN MoMo', country: 'CI', countryLabel: "Côte d'Ivoire", dialCode: '+225' },
  { code: 'moov_ci', label: 'Moov Money', country: 'CI', countryLabel: "Côte d'Ivoire", dialCode: '+225' },
  { code: 'wave_ci', label: 'Wave', country: 'CI', countryLabel: "Côte d'Ivoire", dialCode: '+225' },
  { code: 'orange_sn', label: 'Orange Money', country: 'SN', countryLabel: 'Sénégal', dialCode: '+221' },
  { code: 'wave_sn', label: 'Wave', country: 'SN', countryLabel: 'Sénégal', dialCode: '+221' },
  { code: 'mtn_bj', label: 'MTN MoMo', country: 'BJ', countryLabel: 'Bénin', dialCode: '+229' },
  { code: 'moov_bj', label: 'Moov Money', country: 'BJ', countryLabel: 'Bénin', dialCode: '+229' },
  { code: 'moov_tg', label: 'Moov Flooz', country: 'TG', countryLabel: 'Togo', dialCode: '+228' },
  { code: 'mixx_tg', label: 'Mixx by Yas', country: 'TG', countryLabel: 'Togo', dialCode: '+228' },
  { code: 'orange_ml', label: 'Orange Money', country: 'ML', countryLabel: 'Mali', dialCode: '+223' },
  { code: 'moov_ml', label: 'Moov Money', country: 'ML', countryLabel: 'Mali', dialCode: '+223' },
] as const;

export const MIN_DEPOSIT_XOF = 500;
export const MAX_DEPOSIT_XOF = 1_000_000;
export const MIN_WITHDRAW_XOF = 1_000;
export const MAX_WITHDRAW_XOF = 500_000;

// Affiliate reward rules (qualified first deposit bonus + ongoing commission)
export const AFFILIATE_MIN_QUALIFY_DEPOSIT_XOF = 1_000;
export const AFFILIATE_REFERRER_BONUS_XOF = 300;
export const AFFILIATE_REFEREE_BONUS_XOF = 200;
export const AFFILIATE_DEPOSIT_COMMISSION_RATE = 0.05; // 5% on each deposit by referred player
export const AFFILIATE_MIN_TRANSFER_XOF = 500;
