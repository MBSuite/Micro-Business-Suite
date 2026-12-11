/* eslint-disable @typescript-eslint/no-explicit-any, react-hooks/set-state-in-effect */

export type TaxRoundingMode = 'half-up';

export interface TaxCurrencyProfile {
  code: string;
  minorUnitDigits: number;
  symbol?: string;
}

export interface WithholdingRule {
  serviceType: string;
  ratePercent: number;
}

export interface WithholdingProfile {
  enabled: boolean;
  thresholdAmount: number | null;
  thresholdExemptIfContinuous: boolean;
  rules: WithholdingRule[];
  defaultRatePercent: number | null;
  formByPayeeType: { juristic?: string; natural?: string };
}

export interface OverseasReverseChargeProfile {
  enabled: boolean;
  domesticCountryCode: string;
  formCode: string | null;
  ratePercent: number | null;
  serviceCategories: string[];
}

export interface TaxProfile {
  countryCode: string;
  profileId: string;
  version: number;
  effectiveFrom: string | null;
  currency: TaxCurrencyProfile;
  rounding: {
    mode: TaxRoundingMode;
    decimalPlaces: number;
    toleranceMinorUnits: number;
  };
  vat: {
    taxName: string;
    /** VAT rate in percent points, e.g. 7 means 7% */
    ratePercent: number;
    pricingModes: Array<'exclusive' | 'inclusive'>;
    /** Inclusive VAT extraction formula: gross * rate / (100 + rate) */
    inclusiveFormula: 'gross * rate / (100 + rate)';
    filingForms: string[];
  };
  withholding: WithholdingProfile | null;
  overseasReverseCharge: OverseasReverseChargeProfile | null;
  taxIdLabel: string;
  invoiceLabel: string;
}

export interface CompanyTaxSettingsInput {
  tax_country_code?: string | null;
  vat_rate?: number | string | null;
  withholding_tax_rate?: number | string | null;
  is_vat_registered?: boolean | null;
  currency?: string | null;
}

export interface ResolvedTaxProfile extends TaxProfile {
  isTaxRegistered: boolean;
  source: 'company-settings' | 'country-default';
}

export const TH_TAX_PROFILE: TaxProfile = {
  countryCode: 'TH',
  profileId: 'TH',
  version: 1,
  effectiveFrom: null,
  currency: { code: 'THB', minorUnitDigits: 2, symbol: '฿' },
  rounding: { mode: 'half-up', decimalPlaces: 2, toleranceMinorUnits: 1 },
  vat: {
    taxName: 'VAT',
    ratePercent: 7,
    pricingModes: ['exclusive', 'inclusive'],
    inclusiveFormula: 'gross * rate / (100 + rate)',
    filingForms: ['PP30', 'PP36'],
  },
  withholding: {
    enabled: true,
    thresholdAmount: 1000,
    thresholdExemptIfContinuous: true,
    rules: [
      { serviceType: 'Rent', ratePercent: 5 },
      { serviceType: 'Service/Professional', ratePercent: 3 },
      { serviceType: 'Advertisement', ratePercent: 2 },
      { serviceType: 'Transport', ratePercent: 1 },
    ],
    defaultRatePercent: 3,
    formByPayeeType: { juristic: 'ภ.ง.ด. 53', natural: 'ภ.ง.ด. 3' },
  },
  overseasReverseCharge: {
    enabled: true,
    domesticCountryCode: 'TH',
    formCode: 'ภ.พ. 36',
    ratePercent: 7,
    serviceCategories: ['Service', 'Software', 'ค่าบริการ', 'ค่า License/Software', 'Service/Professional'],
  },
  taxIdLabel: 'เลขประจำตัวผู้เสียภาษี',
  invoiceLabel: 'ใบกำกับภาษี',
};

const PROFILES: Record<string, TaxProfile> = {
  TH: TH_TAX_PROFILE,
};

function toFiniteNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

function clampDecimalPlaces(value: number): number {
  if (!Number.isInteger(value) || value < 0 || value > 10) return 2;
  return value;
}

/**
 * Resolve a TaxProfile from company settings.
 * - missing/null/empty country code -> TH
 * - unknown country code -> throws (never silently fallback to TH)
 * - company vat_rate overrides profile vat rate when present
 * - is_vat_registered=false => isTaxRegistered false (VAT amounts become 0 via helpers)
 */
export function resolveTaxProfile(
  settings?: CompanyTaxSettingsInput | null,
  _documentDate?: string,
): ResolvedTaxProfile {
  const rawCountry = settings?.tax_country_code;
  const countryCode = typeof rawCountry === 'string' && rawCountry.trim() !== ''
    ? rawCountry.trim().toUpperCase()
    : 'TH';

  const base = PROFILES[countryCode];
  if (!base) {
    throw new Error(`Unsupported tax profile country code: ${countryCode}`);
  }

  const vatRateOverride = toFiniteNumber(settings?.vat_rate);
  const withholdingRateOverride = toFiniteNumber(settings?.withholding_tax_rate);
  const currencyCode = typeof settings?.currency === 'string' && settings.currency.trim() !== ''
    ? settings.currency.trim().toUpperCase()
    : base.currency.code;

  const isTaxRegistered = settings?.is_vat_registered !== false;

  return {
    ...base,
    currency: {
      ...base.currency,
      code: currencyCode,
    },
    vat: {
      ...base.vat,
      ratePercent: vatRateOverride ?? base.vat.ratePercent,
    },
    withholding: base.withholding
      ? {
          ...base.withholding,
          defaultRatePercent: withholdingRateOverride ?? base.withholding.defaultRatePercent,
        }
      : base.withholding,
    isTaxRegistered,
    source: settings ? 'company-settings' : 'country-default',
  };
}

function decimalFactor(decimalPlaces: number): number {
  return Math.pow(10, clampDecimalPlaces(decimalPlaces));
}

/**
 * Round a tax amount according to profile rounding.
 * TH uses half-up to 2 decimal places and must match roundThaiTaxAmount exactly.
 */
export function roundTaxAmount(
  amount: number,
  profile: Pick<TaxProfile, 'rounding'> = TH_TAX_PROFILE,
): number {
  const places = clampDecimalPlaces(profile.rounding.decimalPlaces);
  const factor = decimalFactor(places);
  const n = Number(amount);
  if (!Number.isFinite(n)) return 0;
  if (profile.rounding.mode !== 'half-up') {
    // Only half-up is supported for now; TH is half-up.
    // Keep behavior explicit rather than silently guessing.
    throw new Error(`Unsupported rounding mode: ${profile.rounding.mode}`);
  }
  return Number((Math.round((n + Number.EPSILON) * factor) / factor).toFixed(places));
}

/** Backward-compatible wrapper. Must remain identical to legacy behavior. */
export function roundThaiTaxAmount(amount: number) {
  return roundTaxAmount(amount, TH_TAX_PROFILE);
}

/**
 * Calculate VAT for an exclusive-priced amount (VAT added on top of net).
 * TH: net 1000, rate 7% -> 70.00
 */
export function calculateVatExclusive(
  netAmount: number,
  profile: ResolvedTaxProfile = resolveTaxProfile(),
): number {
  if (!profile.isTaxRegistered) return roundTaxAmount(0, profile);
  const net = Number(netAmount);
  if (!Number.isFinite(net)) return 0;
  const rate = Number(profile.vat.ratePercent);
  return roundTaxAmount(net * (rate / 100), profile);
}

/**
 * Extract VAT from a gross (VAT-inclusive) amount.
 * TH: gross 107, rate 7% -> { netAmount: 100, vatAmount: 7 }
 * Formula: vat = gross * rate / (100 + rate)
 */
export function extractVatInclusive(
  grossAmount: number,
  profile: Pick<TaxProfile, 'rounding' | 'vat'> & { isTaxRegistered?: boolean } = TH_TAX_PROFILE,
): { netAmount: number; vatAmount: number } {
  const gross = Number(grossAmount);
  if (!Number.isFinite(gross)) {
    return { netAmount: 0, vatAmount: 0 };
  }
  if (profile.isTaxRegistered === false) {
    return { netAmount: roundTaxAmount(gross, profile), vatAmount: 0 };
  }
  const rate = Number(profile.vat.ratePercent);
  if (!Number.isFinite(rate) || rate <= -100) {
    return { netAmount: roundTaxAmount(gross, profile), vatAmount: 0 };
  }
  const vatAmount = roundTaxAmount((gross * rate) / (100 + rate), profile);
  const netAmount = roundTaxAmount(gross - vatAmount, profile);
  return { netAmount, vatAmount };
}

/**
 * Validate a declared VAT amount against the expected VAT for a net amount.
 * Uses profile tolerance (TH: 1 minor unit = 0.01).
 */
export function validateVatAmount(
  netAmount: number,
  declaredVat: number,
  profile: ResolvedTaxProfile = resolveTaxProfile(),
): { expectedVat: number; isValid: boolean; diff: number } {
  const expectedVat = calculateVatExclusive(netAmount, profile);
  const actual = roundTaxAmount(Number(declaredVat), profile);
  const rawDiff = Math.abs(expectedVat - actual);
  const tolerance = profile.rounding.toleranceMinorUnits / decimalFactor(profile.rounding.decimalPlaces);
  return {
    expectedVat,
    isValid: rawDiff <= tolerance,
    diff: roundTaxAmount(rawDiff, profile),
  };
}

/**
 * Calculate withholding tax amount from a net amount using profile rate.
 * Rate comes from profile.withholding.defaultRatePercent (percent points).
 * Rounded to profile minor units (TH: satang, half-up). Returns 0 when rate is 0/null/disabled.
 */
export function calculateWithholdingAmount(
  netAmount: number,
  profile: ResolvedTaxProfile = resolveTaxProfile(),
): number {
  const net = Number(netAmount);
  if (!Number.isFinite(net)) return 0;
  const withholding = profile.withholding;
  if (!withholding || withholding.enabled === false) return 0;
  const rate = toFiniteNumber(withholding.defaultRatePercent);
  if (rate === null || rate === 0) return 0;
  return roundTaxAmount(net * (rate / 100), profile);
}
