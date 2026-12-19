/**
 * Shareable URL state for every Auto X-Ray island on /us/auto/: a compact,
 * deterministic query-string serializer and a forgiving parser, so a link
 * reproduces the inputs with no backend and no cookies. Mirrors
 * src/state/household.ts conventions (short keys, defaults omitted, fixed key
 * order, field-by-field fallback).
 *
 * MUST NOT import affiliates/**.
 */
import { AutoXrayState } from '../schemas/auto';
import { US_STATE_CODES } from '../schemas/common';
import type { AcquisitionInput, OtdInput, VehicleTcoInput } from '../engines/auto-tco';
import type { StateAutoRuleRow } from '../schemas/auto';

export type { AutoXrayState };

/**
 * Starting values for a blank form. These are UI defaults, not data: no state
 * tax, doc fee or vehicle price lives here (null doc fee / title / local tax
 * mean "use the state's row"; vehicle_ids starts empty).
 */
export const DEFAULT_AUTO_STATE: AutoXrayState = Object.freeze({
  state: 'TX',
  vehicle_ids: [],
  annual_miles: 12_000,
  ownership_years: 5,
  home_charging_pct: 85,
  charger_install_cost_usd: 800,
  ev_tax_credit_usd: 0,
  financing_apr_pct: 7,
  down_payment_pct: 10,
  loan_term_months: 60,
  vehicle_price_usd: 0,
  destination_fee_usd: 0,
  trade_in_value_usd: 0,
  trade_in_payoff_usd: 0,
  manufacturer_rebate_usd: 0,
  rebate_reduces_taxable_base: false,
  dealer_doc_fee_usd: null,
  dealer_addons_usd: 0,
  title_reg_usd: null,
  local_tax_override_pct: null,
  horizon_months: 60,
  down_payment_usd: 0,
  opportunity_cost_apr_pct: 4.5,
  promo_apr_pct: 0,
  cash_rebate_if_skipping_promo_usd: 0,
  msrp_usd: 0,
  lease_term_months: 36,
  lease_money_factor: 0.0025,
  lease_residual_pct_of_msrp: 60,
  lease_annual_mileage_limit: 12_000,
  lease_acquisition_fee_usd: 0,
  lease_disposition_fee_usd: 0,
  lease_excess_mileage_fee_per_mile: 0.25,
  expected_resale_value_at_horizon_usd: 0,
}) as AutoXrayState;

// ---------------------------------------------------------------------------
// URL serialization
// ---------------------------------------------------------------------------

/** Vehicle slots v1..v4 carry vehicle_ids in order. */
export const VEHICLE_SLOT_KEYS = ['v1', 'v2', 'v3', 'v4'] as const;

/** Short query keys. Order here is the serialization order (deterministic URLs). */
const KEYS = {
  state: 'st',
  vehicle_ids: 'v',
  annual_miles: 'mi',
  ownership_years: 'yr',
  home_charging_pct: 'hc',
  charger_install_cost_usd: 'ci',
  ev_tax_credit_usd: 'ec',
  financing_apr_pct: 'apr',
  down_payment_pct: 'dpp',
  loan_term_months: 'lt',
  vehicle_price_usd: 'vp',
  destination_fee_usd: 'dst',
  trade_in_value_usd: 'ti',
  trade_in_payoff_usd: 'tp',
  manufacturer_rebate_usd: 'rb',
  rebate_reduces_taxable_base: 'rt',
  dealer_doc_fee_usd: 'df',
  dealer_addons_usd: 'ao',
  title_reg_usd: 'tr',
  local_tax_override_pct: 'lx',
  horizon_months: 'hz',
  down_payment_usd: 'dp',
  opportunity_cost_apr_pct: 'oc',
  promo_apr_pct: 'pa',
  cash_rebate_if_skipping_promo_usd: 'sr',
  msrp_usd: 'ms',
  lease_term_months: 'lm',
  lease_money_factor: 'mf',
  lease_residual_pct_of_msrp: 'rs',
  lease_annual_mileage_limit: 'ml',
  lease_acquisition_fee_usd: 'af',
  lease_disposition_fee_usd: 'xf',
  lease_excess_mileage_fee_per_mile: 'xm',
  expected_resale_value_at_horizon_usd: 'ev',
} as const satisfies Record<keyof AutoXrayState, string>;

/** Every query key this module reads or writes (vehicle_ids uses v1..v4, not "v"). */
export const AUTO_PARAM_KEYS: readonly string[] = [
  ...Object.values(KEYS).filter((k) => k !== KEYS.vehicle_ids),
  ...VEHICLE_SLOT_KEYS,
];

type NumKey = {
  [K in keyof AutoXrayState]: AutoXrayState[K] extends number ? K : never;
}[keyof AutoXrayState];
type NullableNumKey = {
  [K in keyof AutoXrayState]: AutoXrayState[K] extends number | null ? (null extends AutoXrayState[K] ? K : never) : never;
}[keyof AutoXrayState];

const NUM_FIELDS = [
  'annual_miles',
  'ownership_years',
  'home_charging_pct',
  'charger_install_cost_usd',
  'ev_tax_credit_usd',
  'financing_apr_pct',
  'down_payment_pct',
  'loan_term_months',
  'vehicle_price_usd',
  'destination_fee_usd',
  'trade_in_value_usd',
  'trade_in_payoff_usd',
  'manufacturer_rebate_usd',
  'dealer_addons_usd',
  'horizon_months',
  'down_payment_usd',
  'opportunity_cost_apr_pct',
  'promo_apr_pct',
  'cash_rebate_if_skipping_promo_usd',
  'msrp_usd',
  'lease_term_months',
  'lease_money_factor',
  'lease_residual_pct_of_msrp',
  'lease_annual_mileage_limit',
  'lease_acquisition_fee_usd',
  'lease_disposition_fee_usd',
  'lease_excess_mileage_fee_per_mile',
  'expected_resale_value_at_horizon_usd',
] as const satisfies readonly NumKey[];

const NULLABLE_NUM_FIELDS = ['dealer_doc_fee_usd', 'title_reg_usd', 'local_tax_override_pct'] as const satisfies readonly NullableNumKey[];

/** Plain decimal, up to 6 integer digits and 6 decimals (money factors need 5+). No exponents, signs or spaces. */
const DECIMAL = /^\d{1,6}(?:\.\d{1,6})?$/;
const num = (v: string | null): number | null => (v !== null && DECIMAL.test(v) ? Number(v) : null);

/** Serialize only values that differ from defaults, in a fixed key order. */
export function serializeAutoState(s: AutoXrayState, defaults: AutoXrayState = DEFAULT_AUTO_STATE): URLSearchParams {
  const p = new URLSearchParams();
  for (const key of Object.keys(KEYS) as (keyof AutoXrayState)[]) {
    if (key === 'vehicle_ids') {
      if (s.vehicle_ids.join(',') !== defaults.vehicle_ids.join(',')) {
        s.vehicle_ids.slice(0, VEHICLE_SLOT_KEYS.length).forEach((id, i) => p.set(VEHICLE_SLOT_KEYS[i]!, id));
      }
      continue;
    }
    const value = s[key];
    if (value === defaults[key]) continue;
    if (value === null) p.set(KEYS[key], '');
    else if (typeof value === 'boolean') p.set(KEYS[key], value ? '1' : '0');
    else p.set(KEYS[key], String(value));
  }
  return p;
}

/**
 * Parse Auto X-Ray inputs from a query string. Invalid or unknown values fall
 * back to defaults field by field; the result always satisfies AutoXrayState.
 */
export function parseAutoState(search: string | URLSearchParams, defaults: AutoXrayState = DEFAULT_AUTO_STATE): AutoXrayState {
  const p = typeof search === 'string' ? new URLSearchParams(search) : search;
  const draft: Record<keyof AutoXrayState, unknown> = { ...defaults, vehicle_ids: [...defaults.vehicle_ids] };

  const st = p.get(KEYS.state)?.toUpperCase();
  if (st && (US_STATE_CODES as readonly string[]).includes(st)) draft.state = st;

  const slots = VEHICLE_SLOT_KEYS.map((k) => p.get(k)).filter((v): v is string => v !== null && v !== '');
  if (VEHICLE_SLOT_KEYS.some((k) => p.has(k))) draft.vehicle_ids = [...new Set(slots)];

  for (const key of NUM_FIELDS) {
    const v = num(p.get(KEYS[key]));
    if (v !== null) draft[key] = v;
  }
  for (const key of NULLABLE_NUM_FIELDS) {
    const raw = p.get(KEYS[key]);
    if (raw === null) continue;
    if (raw === '') draft[key] = null;
    else {
      const v = num(raw);
      if (v !== null) draft[key] = v;
    }
  }
  const rt = p.get(KEYS.rebate_reduces_taxable_base);
  if (rt === '1' || rt === 'true') draft.rebate_reduces_taxable_base = true;
  else if (rt === '0' || rt === 'false') draft.rebate_reduces_taxable_base = false;

  // Field-by-field fallback so one bad value never discards the rest.
  const result: Record<string, unknown> = {};
  for (const key of Object.keys(KEYS) as (keyof AutoXrayState)[]) {
    result[key] = AutoXrayState.shape[key].safeParse(draft[key]).success ? draft[key] : defaults[key];
  }
  return AutoXrayState.parse(result);
}

/**
 * "Copy link" URL: page path + Auto X-Ray state + ONLY
 * utm_source=share&utm_medium=receipt. Any other incoming params are dropped.
 */
export function buildAutoShareUrl(pageHref: string, s: AutoXrayState): string {
  const url = new URL(pageHref);
  const out = new URL(url.origin + url.pathname);
  for (const [k, v] of serializeAutoState(s)) out.searchParams.set(k, v);
  out.searchParams.set('utm_source', 'share');
  out.searchParams.set('utm_medium', 'receipt');
  return out.toString();
}

/** Internal cross-calculator navigation URL preserving Auto X-Ray state only (zero utm_* parameters). */
export function buildAutoSyncedPathUrl(pathname: string, s: AutoXrayState): string {
  const qs = serializeAutoState(s).toString();
  return qs ? `${pathname}?${qs}` : pathname;
}

// ---------------------------------------------------------------------------
// State → engine inputs (the state row fills the "use state typical" nulls)
// ---------------------------------------------------------------------------

export function toOtdInput(s: AutoXrayState, rule: StateAutoRuleRow): OtdInput {
  return {
    vehicle_price_usd: s.vehicle_price_usd,
    destination_fee_usd: s.destination_fee_usd,
    trade_in_value_usd: s.trade_in_value_usd,
    trade_in_payoff_usd: s.trade_in_payoff_usd,
    manufacturer_rebate_usd: s.manufacturer_rebate_usd,
    rebate_reduces_taxable_base: s.rebate_reduces_taxable_base,
    dealer_doc_fee_usd: s.dealer_doc_fee_usd ?? rule.typical_doc_fee_usd,
    dealer_addons_usd: s.dealer_addons_usd,
    title_reg_usd: s.title_reg_usd ?? rule.typical_title_reg_usd,
    state: s.state,
    local_tax_override_pct: s.local_tax_override_pct,
    down_payment_usd: s.down_payment_usd,
  };
}

export function toAcquisitionInput(s: AutoXrayState, rule: StateAutoRuleRow): AcquisitionInput {
  return {
    otd_inputs: toOtdInput(s, rule),
    horizon_months: s.horizon_months,
    down_payment_usd: s.down_payment_usd,
    opportunity_cost_apr_pct: s.opportunity_cost_apr_pct,
    standard_loan_apr_pct: s.financing_apr_pct,
    loan_term_months: s.loan_term_months,
    promo_apr_pct: s.promo_apr_pct,
    cash_rebate_if_skipping_promo_usd: s.cash_rebate_if_skipping_promo_usd,
    msrp_usd: s.msrp_usd,
    lease_term_months: s.lease_term_months,
    lease_money_factor: s.lease_money_factor,
    lease_residual_pct_of_msrp: s.lease_residual_pct_of_msrp,
    lease_acquisition_fee_usd: s.lease_acquisition_fee_usd,
    lease_disposition_fee_usd: s.lease_disposition_fee_usd,
    lease_annual_mileage_limit: s.lease_annual_mileage_limit,
    planned_annual_miles: s.annual_miles,
    lease_excess_mileage_fee_per_mile: s.lease_excess_mileage_fee_per_mile,
    expected_resale_value_at_horizon_usd: s.expected_resale_value_at_horizon_usd,
  };
}

export function toVehicleTcoInput(s: AutoXrayState): VehicleTcoInput {
  const input: VehicleTcoInput = {
    state: s.state,
    annual_miles: s.annual_miles,
    ownership_years: s.ownership_years,
    home_charging_pct: s.home_charging_pct,
    charger_install_cost_usd: s.charger_install_cost_usd,
    ev_tax_credit_usd: s.ev_tax_credit_usd,
    financing_apr_pct: s.financing_apr_pct,
    down_payment_pct: s.down_payment_pct,
    loan_term_months: s.loan_term_months,
    local_tax_override_pct: s.local_tax_override_pct,
  };
  if (s.dealer_doc_fee_usd !== null) input.dealer_doc_fee_usd = s.dealer_doc_fee_usd;
  if (s.title_reg_usd !== null) input.title_reg_usd = s.title_reg_usd;
  return input;
}
