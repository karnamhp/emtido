import { describe, expect, it } from 'vitest';
import {
  AUTO_ENGINE_VERSION,
  amortizationSchedule,
  breakevenMonth,
  compareAcquisitionPaths,
  compareVehiclesFiveYearTco,
  computeOutTheDoor,
  computeVehicleTco,
  equivalentLeaseAprPct,
  monthlyLoanPaymentUsd,
  splitCents,
  type AcquisitionInput,
  type OtdInput,
  type VehicleTcoInput,
} from '../src/engines/auto-tco';
import {
  AutoVehicle,
  AutoXrayState,
  StateAutoRuleRow,
  StateAutoRules,
  StateEnergyRates,
  type StateEnergyRateRow,
} from '../src/schemas/auto';
import {
  AUTO_PARAM_KEYS,
  DEFAULT_AUTO_STATE,
  buildAutoShareUrl,
  buildAutoSyncedPathUrl,
  parseAutoState,
  serializeAutoState,
  toAcquisitionInput,
  toOtdInput,
  toVehicleTcoInput,
} from '../src/state/auto';

// ---------------------------------------------------------------------------
// Synthetic fixtures (example: true). State figures follow the build spec for
// test purposes only; they are NOT verified law and never ship as data.
// ---------------------------------------------------------------------------

type Row = StateAutoRuleRow;
const row = (over: Partial<Row>): Row => ({
  state_vehicle_tax_pct: 0,
  avg_local_vehicle_tax_pct: 0,
  vehicle_tax_cap_usd: null,
  trade_in_credit: 'full',
  trade_in_credit_cap_usd: null,
  doc_fee_cap_usd: null,
  typical_doc_fee_usd: 0,
  typical_title_reg_usd: 0,
  ev_annual_fee_usd: 0,
  phev_annual_fee_usd: 0,
  hybrid_annual_fee_usd: 0,
  ...over,
});

const RULES = {
  CA: row({
    state_vehicle_tax_pct: 7.25, avg_local_vehicle_tax_pct: 1.5, trade_in_credit: 'none', doc_fee_cap_usd: 85,
    typical_doc_fee_usd: 85, typical_title_reg_usd: 450, ev_annual_fee_usd: 118, lease_tax_method: 'monthly_payment',
  }),
  TX: row({
    state_vehicle_tax_pct: 6.25, doc_fee_cap_usd: 225, typical_doc_fee_usd: 225, typical_title_reg_usd: 350,
    ev_annual_fee_usd: 200, lease_tax_method: 'upfront_full_price',
  }),
  SC: row({ state_vehicle_tax_pct: 5, vehicle_tax_cap_usd: 500, typical_doc_fee_usd: 500, typical_title_reg_usd: 100 }),
  OR: row({ state_vehicle_tax_pct: 0.5, doc_fee_cap_usd: 250, typical_doc_fee_usd: 250, typical_title_reg_usd: 400 }),
  FL: row({ state_vehicle_tax_pct: 6, avg_local_vehicle_tax_pct: 1, typical_doc_fee_usd: 999, typical_title_reg_usd: 400 }),
  MI: row({
    state_vehicle_tax_pct: 6, trade_in_credit: 'capped', trade_in_credit_cap_usd: 11_000, doc_fee_cap_usd: 280,
    typical_doc_fee_usd: 280, typical_title_reg_usd: 300,
  }),
} satisfies Record<string, Row>;

const RULES_FILE: StateAutoRules = {
  schema_version: 1,
  example: true,
  source_url: 'https://example.com/state-auto-rules',
  verified_at: '2026-12-01',
  states: RULES,
};

const ENERGY: Record<'CA' | 'TX', StateEnergyRateRow> = {
  CA: {
    gas_regular_usd_per_gallon: 5.2, gas_premium_usd_per_gallon: 5.6, diesel_usd_per_gallon: 6.1,
    home_electricity_cents_per_kwh: 32, public_dcfc_cents_per_kwh: 55,
  },
  TX: {
    gas_regular_usd_per_gallon: 2.8, gas_premium_usd_per_gallon: 3.4, diesel_usd_per_gallon: 3.3,
    home_electricity_cents_per_kwh: 15, public_dcfc_cents_per_kwh: 40,
  },
};

const ENERGY_FILE: StateEnergyRates = {
  schema_version: 1,
  example: true,
  source_url: 'https://example.com/state-energy-rates',
  verified_at: '2026-12-01',
  states: ENERGY,
};

const base = {
  example: true as const,
  make: 'Examplemotors',
  model_year: 2027,
  destination_fee_usd: 1100,
  source_url: 'https://example.com/vehicle',
  verified_at: '2026-12-01',
};

const GAS: AutoVehicle = {
  ...base, id: 'example-gas-sedan', model: 'Sedan', trim: 'LE', segment: 'midsize_car', powertrain: 'gas', fuel_type: 'regular',
  msrp_usd: 30_000, epa_combined_mpg: 32, epa_kwh_per_100mi: null, phev_electric_share_pct: null,
  annual_maintenance_repair_usd: [400, 600, 800, 1000, 1200],
  residual_value_pct_by_year: { '1': 80, '2': 70, '3': 60, '4': 52, '5': 45 },
  annual_insurance_baseline_usd: 1600,
};
const HYBRID: AutoVehicle = {
  ...base, id: 'example-hybrid-sedan', model: 'Sedan Hybrid', trim: 'XLE', segment: 'midsize_car', powertrain: 'hybrid',
  fuel_type: 'regular', msrp_usd: 32_000, epa_combined_mpg: 50, epa_kwh_per_100mi: null, phev_electric_share_pct: null,
  annual_maintenance_repair_usd: [350, 500, 700, 900, 1100],
  residual_value_pct_by_year: { '1': 82, '2': 72, '3': 63, '4': 55, '5': 48 },
  annual_insurance_baseline_usd: 1650,
};
const EV: AutoVehicle = {
  ...base, id: 'example-ev-sedan', model: 'Sedan EV', trim: 'Long Range', segment: 'midsize_car', powertrain: 'ev',
  fuel_type: 'electric', msrp_usd: 40_000, destination_fee_usd: 1200, epa_combined_mpg: null, epa_kwh_per_100mi: 28,
  phev_electric_share_pct: null, annual_maintenance_repair_usd: [250, 350, 450, 600, 700],
  residual_value_pct_by_year: { '1': 72, '2': 60, '3': 50, '4': 42, '5': 36 },
  annual_insurance_baseline_usd: 1900,
};
const PHEV: AutoVehicle = {
  ...base, id: 'example-phev-suv', model: 'SUV Plug-in', trim: 'SE', segment: 'compact_suv', powertrain: 'phev',
  fuel_type: 'regular', msrp_usd: 42_000, epa_combined_mpg: 38, epa_kwh_per_100mi: 36, phev_electric_share_pct: 50,
  annual_maintenance_repair_usd: [350, 450, 650, 850, 1000],
  residual_value_pct_by_year: { '1': 75, '2': 64, '3': 55, '4': 47, '5': 40 },
  annual_insurance_baseline_usd: 1800,
};

const issues = (r: { success: boolean; error?: { issues: { path: PropertyKey[]; message: string }[] } }) =>
  r.error?.issues.map((i) => `${i.path.join('.')}: ${i.message}`) ?? [];

// ---------------------------------------------------------------------------
// Schemas
// ---------------------------------------------------------------------------

describe('auto schemas (.strict() + superRefine)', () => {
  it('accepts the synthetic fixtures', () => {
    expect(StateAutoRules.safeParse(RULES_FILE).success).toBe(true);
    expect(StateEnergyRates.safeParse(ENERGY_FILE).success).toBe(true);
    for (const v of [GAS, HYBRID, EV, PHEV]) expect(issues(AutoVehicle.safeParse(v)), v.id).toEqual([]);
  });

  it('rejects unknown keys everywhere (no commission fields can enter data/us/auto)', () => {
    expect(AutoVehicle.safeParse({ ...GAS, commission_usd: 300 }).success).toBe(false);
    expect(StateAutoRuleRow.safeParse({ ...RULES.TX, affiliate_url: 'https://x.test' }).success).toBe(false);
    expect(StateAutoRules.safeParse({ ...RULES_FILE, sponsor: 'x' }).success).toBe(false);
    expect(StateEnergyRates.safeParse({ ...ENERGY_FILE, states: { TX: { ...ENERGY.TX, kickback: 1 } } }).success).toBe(false);
    expect(StateAutoRules.safeParse({ ...RULES_FILE, states: { ZZ: RULES.TX } }).success).toBe(false);
  });

  it('rejects invalid EV / gas / hybrid / PHEV energy combinations', () => {
    expect(issues(AutoVehicle.safeParse({ ...EV, epa_combined_mpg: 120 }))).toContain('epa_combined_mpg: EVs must have epa_combined_mpg = null');
    expect(AutoVehicle.safeParse({ ...EV, epa_kwh_per_100mi: null }).success).toBe(false);
    expect(AutoVehicle.safeParse({ ...EV, fuel_type: 'regular' }).success).toBe(false);
    expect(AutoVehicle.safeParse({ ...GAS, epa_kwh_per_100mi: 30 }).success).toBe(false);
    expect(AutoVehicle.safeParse({ ...GAS, fuel_type: 'electric' }).success).toBe(false);
    expect(AutoVehicle.safeParse({ ...HYBRID, epa_combined_mpg: null }).success).toBe(false);
    expect(AutoVehicle.safeParse({ ...PHEV, phev_electric_share_pct: null }).success).toBe(false);
    expect(AutoVehicle.safeParse({ ...GAS, phev_electric_share_pct: 40 }).success).toBe(false);
  });

  it('enforces 5 maintenance years and a complete, non-increasing residual curve', () => {
    expect(AutoVehicle.safeParse({ ...GAS, annual_maintenance_repair_usd: [400, 600, 800, 1000] }).success).toBe(false);
    const bump = AutoVehicle.safeParse({ ...GAS, residual_value_pct_by_year: { '1': 80, '2': 70, '3': 72, '4': 52, '5': 45 } });
    expect(issues(bump).join()).toMatch(/must not increase/);
    const missing: Record<string, number> = { '1': 80, '2': 70, '3': 60, '4': 52 };
    expect(AutoVehicle.safeParse({ ...GAS, residual_value_pct_by_year: missing }).success).toBe(false);
  });

  it('keeps vehicle ids evergreen and requires a cap only for capped trade-in states', () => {
    expect(AutoVehicle.safeParse({ ...GAS, id: 'sedan-2027' }).success).toBe(false);
    expect(StateAutoRuleRow.safeParse({ ...RULES.MI, trade_in_credit_cap_usd: null }).success).toBe(false);
    expect(StateAutoRuleRow.safeParse({ ...RULES.TX, trade_in_credit_cap_usd: 5000 }).success).toBe(false);
    expect(StateEnergyRates.shape.states.safeParse({ TX: { ...ENERGY.TX, gas_regular_usd_per_gallon: 3.459 } }).success).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// X-Ray 1: out-the-door
// ---------------------------------------------------------------------------

const otd = (over: Partial<OtdInput> & Pick<OtdInput, 'state'>): OtdInput => ({
  vehicle_price_usd: 35_000,
  destination_fee_usd: 1200,
  dealer_doc_fee_usd: 0,
  title_reg_usd: 0,
  ...over,
});

describe('computeOutTheDoor', () => {
  it('CA: no trade-in credit, so the trade-in costs 8.75% of its value in tax', () => {
    // taxable 35,000 + 1,200 + 85 = 36,285 × 8.75% = 3,174.94; a full-credit state would tax 26,285 → 2,299.94.
    const r = computeOutTheDoor(otd({ state: 'CA', dealer_doc_fee_usd: 85, title_reg_usd: 450, trade_in_value_usd: 10_000 }), RULES.CA);
    expect(r.effective_tax_pct).toBe(8.75);
    expect(r.taxable_base_usd).toBe(36_285);
    expect(r.sales_tax_usd).toBe(3174.94);
    expect(r.trade_in_tax_savings_usd).toBe(0);
    expect(r.trade_in_tax_penalty_vs_full_usd).toBe(875);
    expect(r.otd_total_usd).toBe(39_909.94);
    expect(r.net_amount_to_finance_or_pay_usd).toBe(29_909.94);
    expect(r.warnings).toContain('trade_in_no_tax_credit');
  });

  it('CA: flags the exact dollars above the $85 doc fee cap', () => {
    const r = computeOutTheDoor(otd({ state: 'CA', dealer_doc_fee_usd: 150 }), RULES.CA);
    expect(r.doc_fee_over_cap_usd).toBe(65);
    expect(r.doc_fee_over_typical_usd).toBe(65);
    expect(r.warnings).toContain('doc_fee_exceeds_state_cap');
  });

  it('TX: 6.25% with full trade-in credit, negative-equity-free payoff and down payment', () => {
    const r = computeOutTheDoor(
      otd({ state: 'TX', dealer_doc_fee_usd: 225, title_reg_usd: 350, trade_in_value_usd: 10_000, trade_in_payoff_usd: 4000, down_payment_usd: 2000 }),
      RULES.TX,
    );
    expect(r.taxable_base_usd).toBe(26_425);
    expect(r.sales_tax_usd).toBe(1651.56);
    expect(r.trade_in_tax_savings_usd).toBe(625);
    expect(r.trade_in_tax_penalty_vs_full_usd).toBe(0);
    expect(r.otd_total_usd).toBe(38_426.56);
    expect(r.trade_in_equity_usd).toBe(6000);
    expect(r.net_amount_to_finance_or_pay_usd).toBe(30_426.56);
    expect(r.doc_fee_over_cap_usd).toBe(0);
  });

  it('TX: doc fee over the $225 cap, rebate taxability and negative equity', () => {
    const over = computeOutTheDoor(otd({ state: 'TX', dealer_doc_fee_usd: 299 }), RULES.TX);
    expect(over.doc_fee_over_cap_usd).toBe(74);
    const taxed = computeOutTheDoor(otd({ state: 'TX', manufacturer_rebate_usd: 2000 }), RULES.TX);
    const untaxed = computeOutTheDoor(otd({ state: 'TX', manufacturer_rebate_usd: 2000, rebate_reduces_taxable_base: true }), RULES.TX);
    expect(taxed.warnings).toContain('rebate_does_not_reduce_tax');
    expect(taxed.sales_tax_usd - untaxed.sales_tax_usd).toBeCloseTo(125, 2);
    const upside = computeOutTheDoor(otd({ state: 'TX', trade_in_value_usd: 5000, trade_in_payoff_usd: 8000 }), RULES.TX);
    expect(upside.trade_in_equity_usd).toBe(-3000);
    expect(upside.warnings).toContain('negative_trade_in_equity');
    expect(upside.net_amount_to_finance_or_pay_usd).toBe(upside.otd_total_usd + 3000);
  });

  it('SC: the $500 vehicle tax cap applies, so a trade-in saves no tax', () => {
    const r = computeOutTheDoor(otd({ state: 'SC', vehicle_price_usd: 40_000, destination_fee_usd: 1000, dealer_doc_fee_usd: 500, trade_in_value_usd: 10_000 }), RULES.SC);
    expect(r.sales_tax_uncapped_usd).toBe(1575);
    expect(r.sales_tax_usd).toBe(500);
    expect(r.vehicle_tax_cap_applied).toBe(true);
    expect(r.trade_in_tax_savings_usd).toBe(0);
    expect(r.warnings).toEqual(expect.arrayContaining(['vehicle_tax_cap_applied', 'doc_fee_uncapped_state']));
  });

  it('OR: no sales tax, only the 0.5% privilege tax', () => {
    const r = computeOutTheDoor(otd({ state: 'OR', vehicle_price_usd: 40_000, destination_fee_usd: 1000, dealer_doc_fee_usd: 250, title_reg_usd: 400 }), RULES.OR);
    expect(r.sales_tax_usd).toBe(206.25);
    expect(r.otd_total_usd).toBe(41_856.25);
    expect(r.warnings).toEqual([]);
  });

  it('FL: uncapped doc fee warning and taxable dealer add-ons', () => {
    const r = computeOutTheDoor(
      otd({ state: 'FL', vehicle_price_usd: 30_000, destination_fee_usd: 1100, dealer_doc_fee_usd: 999, dealer_addons_usd: 1495, title_reg_usd: 400 }),
      RULES.FL,
    );
    expect(r.taxable_base_usd).toBe(33_594);
    expect(r.sales_tax_usd).toBe(2351.58);
    expect(r.dealer_fees_usd).toBe(2494);
    expect(r.doc_fee_over_cap_usd).toBe(0);
    expect(r.warnings).toEqual(expect.arrayContaining(['doc_fee_uncapped_state', 'dealer_addons_included']));
  });

  it('MI: trade-in credit capped at $11,000', () => {
    const r = computeOutTheDoor(otd({ state: 'MI', vehicle_price_usd: 45_000, destination_fee_usd: 1300, dealer_doc_fee_usd: 280, trade_in_value_usd: 15_000 }), RULES.MI);
    expect(r.trade_in_tax_deduction_usd).toBe(11_000);
    expect(r.sales_tax_usd).toBe(2134.8);
    expect(r.trade_in_tax_savings_usd).toBe(660);
    expect(r.trade_in_tax_penalty_vs_full_usd).toBe(240);
    expect(r.warnings).toContain('trade_in_credit_capped');
  });

  it('uses an exact local rate when given and rejects negative inputs', () => {
    expect(computeOutTheDoor(otd({ state: 'CA', local_tax_override_pct: 2 }), RULES.CA).effective_tax_pct).toBe(9.25);
    expect(() => computeOutTheDoor(otd({ state: 'TX', vehicle_price_usd: -1 }), RULES.TX)).toThrow(RangeError);
  });
});

// ---------------------------------------------------------------------------
// X-Ray 2: cash vs finance vs promo APR vs lease
// ---------------------------------------------------------------------------

const acq = (over: Partial<AcquisitionInput> = {}): AcquisitionInput => ({
  otd_inputs: otd({ state: 'TX', vehicle_price_usd: 40_000, destination_fee_usd: 0 }),
  horizon_months: 60,
  down_payment_usd: 0,
  opportunity_cost_apr_pct: 0,
  standard_loan_apr_pct: 6,
  loan_term_months: 60,
  promo_apr_pct: 0,
  cash_rebate_if_skipping_promo_usd: 0,
  msrp_usd: 40_000,
  lease_term_months: 36,
  lease_money_factor: 0.0025,
  lease_residual_pct_of_msrp: 60,
  lease_acquisition_fee_usd: 0,
  lease_disposition_fee_usd: 395,
  lease_annual_mileage_limit: 12_000,
  planned_annual_miles: 15_000,
  lease_excess_mileage_fee_per_mile: 0.25,
  expected_resale_value_at_horizon_usd: 18_000,
  ...over,
});
const path = (r: ReturnType<typeof compareAcquisitionPaths>, id: string) => r.paths.find((p) => p.id === id)!;

describe('loan math', () => {
  it('matches the standard amortization formula and clears the balance', () => {
    const i = 6 / 1200;
    const expected = Math.round(((42_500 * i) / (1 - (1 + i) ** -60)) * 100) / 100;
    expect(monthlyLoanPaymentUsd(42_500, 6, 60)).toBe(expected);
    expect(monthlyLoanPaymentUsd(42_500, 0, 60)).toBe(708.33);
    const sched = amortizationSchedule(42_500, 6, 60);
    expect(sched).toHaveLength(60);
    expect(sched.at(-1)!.balance_after_usd).toBe(0);
    expect(sched.reduce((a, r) => a + r.principal_usd, 0)).toBeCloseTo(42_500, 6);
    expect(splitCents(1000, 3)).toEqual([334, 333, 333]);
  });
});

describe('compareAcquisitionPaths: 0% APR vs cash rebate', () => {
  it('0% APR wins against a small rebate; the rebate wins when it is large', () => {
    const small = compareAcquisitionPaths(acq({ cash_rebate_if_skipping_promo_usd: 4000 }), RULES.TX);
    expect(small.rebate_vs_promo_apr_winner).toBe('promo_apr');
    expect(small.promo_apr_delta_usd).toBeGreaterThan(0);
    const big = compareAcquisitionPaths(acq({ cash_rebate_if_skipping_promo_usd: 8000 }), RULES.TX);
    expect(big.rebate_vs_promo_apr_winner).toBe('rebate');
    expect(big.promo_apr_delta_usd).toBeLessThan(0);
  });

  it('finds the exact break-even rebate (to the cent)', () => {
    const r = compareAcquisitionPaths(acq({ cash_rebate_if_skipping_promo_usd: 4000 }), RULES.TX);
    const be = r.rebate_breakeven_usd!;
    // Hand estimate (no opportunity cost): 42,500 × (1 − 1 / (60 × 6%-payment factor)) ≈ 5,861.
    expect(be).toBeGreaterThan(5800);
    expect(be).toBeLessThan(5920);
    const at = compareAcquisitionPaths(acq({ cash_rebate_if_skipping_promo_usd: be }), RULES.TX);
    const below = compareAcquisitionPaths(acq({ cash_rebate_if_skipping_promo_usd: Math.round((be - 0.01) * 100) / 100 }), RULES.TX);
    expect(at.promo_apr_delta_usd).toBeLessThanOrEqual(0);
    expect(below.promo_apr_delta_usd).toBeGreaterThan(0);
    expect(below.rebate_vs_promo_apr_winner).toBe('promo_apr');
  });

  it('0% promo out-of-pocket equals the OTD exactly; the promo path forfeits the rebate', () => {
    const r = compareAcquisitionPaths(acq({ cash_rebate_if_skipping_promo_usd: 3000 }), RULES.TX);
    expect(r.otd_with_promo.otd_total_usd).toBe(42_500); // 40,000 + 6.25% (rebate does not reduce TX tax here)
    expect(path(r, 'promo_apr').monthly_payment_usd).toBe(708.33);
    expect(path(r, 'promo_apr').out_of_pocket_total_usd).toBe(42_500);
    expect(path(r, 'promo_apr').interest_or_rent_charges_usd).toBe(0);
    expect(path(r, 'cash').upfront_cash_usd).toBe(39_500);
    expect(path(r, 'cash').true_net_cost_usd).toBe(39_500 - 18_000);
  });
});

describe('compareAcquisitionPaths: symmetric opportunity cost', () => {
  it('cash and 0% financing cost the same with no opportunity cost, and 0% wins once cash can earn interest', () => {
    const flat = compareAcquisitionPaths(acq(), RULES.TX);
    expect(path(flat, 'cash').true_net_cost_usd).toBe(path(flat, 'promo_apr').true_net_cost_usd);
    const earning = compareAcquisitionPaths(acq({ opportunity_cost_apr_pct: 4.5 }), RULES.TX);
    expect(path(earning, 'cash').out_of_pocket_total_usd).toBe(path(earning, 'promo_apr').out_of_pocket_total_usd);
    expect(path(earning, 'promo_apr').true_net_cost_usd).toBeLessThan(path(earning, 'cash').true_net_cost_usd);
    // Cash tied up for 60 months at 4.5% compounded monthly.
    expect(path(earning, 'cash').opportunity_cost_usd).toBeCloseTo(42_500 * ((1 + 4.5 / 1200) ** 60 - 1), 2);
  });

  it('ranks all four paths by true net cost with a winner and savings vs worst', () => {
    const r = compareAcquisitionPaths(acq({ opportunity_cost_apr_pct: 4.5, cash_rebate_if_skipping_promo_usd: 2000 }), RULES.TX);
    expect(r.paths.map((p) => p.id).sort()).toEqual(['cash', 'finance_rebate', 'lease', 'promo_apr']);
    const costs = r.paths.map((p) => p.true_net_cost_usd);
    expect(costs).toEqual([...costs].sort((a, b) => a - b));
    expect(r.winner_id).toBe(r.paths[0]!.id);
    expect(r.savings_vs_worst_usd).toBeCloseTo(costs.at(-1)! - costs[0]!, 2);
  });
});

describe('compareAcquisitionPaths: lease', () => {
  const caLease = (over: Partial<AcquisitionInput> = {}) =>
    acq({ otd_inputs: otd({ state: 'CA', vehicle_price_usd: 40_000, destination_fee_usd: 0, dealer_doc_fee_usd: 85, title_reg_usd: 450 }), ...over });

  it('converts the money factor to an APR (0.0025 × 2400 = 6%)', () => {
    expect(equivalentLeaseAprPct(0.0025)).toBe(6);
    expect(compareAcquisitionPaths(caLease({ horizon_months: 36 }), RULES.CA).equivalent_lease_apr_pct).toBe(6);
  });

  it('hand-checks a 36-month CA lease returned at the end, with excess mileage', () => {
    // dep (40,000 − 24,000) / 36 = 444.44; rent 64,000 × 0.0025 = 160.00; tax 8.75% of 604.44 = 52.89.
    const l = path(compareAcquisitionPaths(caLease({ horizon_months: 36 }), RULES.CA), 'lease');
    expect(l.lease!.depreciation_fee_usd).toBe(444.44);
    expect(l.lease!.rent_charge_usd).toBe(160);
    expect(l.lease!.monthly_payment_with_tax_usd).toBe(657.33);
    expect(l.lease!.excess_miles).toBe(9000);
    expect(l.lease!.excess_mileage_penalty_usd).toBe(2250);
    expect(l.lease!.end_action).toBe('return');
    // 85 + 450 + 36 × 657.33 + 2,250 + 395 disposition
    expect(l.out_of_pocket_total_usd).toBe(26_843.88);
    expect(l.true_net_cost_usd).toBe(26_843.88);
  });

  it('models lease-then-buyout when the horizon is longer than the lease', () => {
    const l = path(compareAcquisitionPaths(caLease({ horizon_months: 48 }), RULES.CA), 'lease');
    expect(l.lease!.end_action).toBe('buyout');
    expect(l.lease!.buyout_price_usd).toBe(26_100); // 24,000 residual + 8.75% tax
    expect(l.lease!.disposition_fee_usd).toBe(0);
    expect(l.lease!.excess_mileage_penalty_usd).toBe(0);
    expect(l.ending_value_usd).toBe(18_000);
    expect(l.payoff_at_horizon_usd).toBeGreaterThan(0);
  });

  it('collects TX lease tax up front on the full price and owes remaining payments on early termination', () => {
    const tx = path(compareAcquisitionPaths(acq({ horizon_months: 36 }), RULES.TX), 'lease');
    expect(tx.lease!.tax_method).toBe('upfront_full_price');
    expect(tx.lease!.upfront_tax_usd).toBe(2500);
    expect(tx.lease!.monthly_tax_usd).toBe(0);
    const early = compareAcquisitionPaths(caLease({ horizon_months: 36, lease_term_months: 48 }), RULES.CA);
    const e = path(early, 'lease');
    expect(e.lease!.end_action).toBe('early_termination');
    expect(e.lease!.remaining_obligation_usd).toBeCloseTo(12 * e.monthly_payment_usd, 2);
    expect(early.warnings).toContain('lease_term_exceeds_horizon');
  });
});

// ---------------------------------------------------------------------------
// X-Ray 3: EV vs hybrid vs gas
// ---------------------------------------------------------------------------

const tco = (state: 'CA' | 'TX', over: Partial<VehicleTcoInput> = {}): VehicleTcoInput => ({
  state,
  financing_apr_pct: 0,
  down_payment_pct: 0,
  loan_term_months: 60,
  ...over,
});

describe('compareVehiclesFiveYearTco', () => {
  it('hand-checks a TX gas sedan at 0% APR', () => {
    // OTD tax 6.25% × 31,325 = 1,957.81; depreciation 31,100 − 13,500 = 17,600; fuel 375 gal × $2.80 = 1,050/yr.
    const r = computeVehicleTco(GAS, tco('TX'), RULES.TX, ENERGY.TX);
    expect(r.totals.taxes_and_fees_usd).toBe(2532.81);
    expect(r.totals.depreciation_usd).toBe(17_600);
    expect(r.annual_energy_usd).toBe(1050);
    expect(r.true_net_tco_usd).toBe(37_382.81);
    expect(r.cost_per_mile_usd).toBe(0.623);
    expect(r.monthly_equivalent_usd).toBe(623.05);
    expect(r.years.at(-1)!.cumulative_usd).toBe(r.true_net_tco_usd);
    expect(r.cumulative_cost_by_month_usd.at(-1)).toBe(r.true_net_tco_usd);
  });

  it('hand-checks a TX EV: home/DCFC blend with 10% L2 loss and the $200/yr ($1,000) EV fee', () => {
    // 3,360 kWh: home 2,856 / 0.9 × 15¢ = 476.00; DCFC 504 × 40¢ = 201.60.
    const r = computeVehicleTco(EV, tco('TX'), RULES.TX, ENERGY.TX);
    expect(r.annual_energy_usd).toBe(677.6);
    expect(r.totals.registration_surcharge_usd).toBe(1000);
    expect(r.totals.home_charger_usd).toBe(800);
    expect(r.totals.tax_credit_usd).toBe(0);
    expect(r.true_net_tco_usd).toBe(47_002.06);
    expect(r.warnings).toContain('ev_tax_credit_not_assumed');
  });

  it('TX (cheap gas): the EV never breaks even against gas; CA (expensive gas) with a discount and credit it does', () => {
    const tx = compareVehiclesFiveYearTco([GAS, HYBRID, EV], tco('TX'), RULES.TX, ENERGY.TX);
    expect(tx.cheapest_gas_id).toBe('example-gas-sedan');
    expect(tx.results.find((r) => r.vehicle_id === 'example-ev-sedan')!.breakeven_month_vs_cheapest_gas).toBeNull();
    expect(tx.results.find((r) => r.vehicle_id === 'example-gas-sedan')!.breakeven_month_vs_cheapest_gas).toBeNull();
    const caGas = computeVehicleTco(GAS, tco('CA'), RULES.CA, ENERGY.CA);
    const caEv = computeVehicleTco(EV, tco('CA'), RULES.CA, ENERGY.CA);
    expect(caGas.annual_energy_usd).toBe(1950);
    expect(caEv.annual_energy_usd).toBe(1292.67);
    expect(caEv.totals.registration_surcharge_usd).toBe(590);
  });

  it('ranks by true net TCO and reports the exact break-even month', () => {
    const input = tco('CA', { annual_miles: 20_000, overrides: { 'example-ev-sedan': { discount_usd: 6000 } } });
    const r = compareVehiclesFiveYearTco([EV, GAS, HYBRID, PHEV], input, RULES.CA, ENERGY.CA);
    expect(r.engine_version).toBe(AUTO_ENGINE_VERSION);
    expect(r.results.map((x) => x.rank)).toEqual([1, 2, 3, 4]);
    const totals = r.results.map((x) => x.true_net_tco_usd);
    expect(totals).toEqual([...totals].sort((a, b) => a - b));
    const ev = r.results.find((x) => x.vehicle_id === 'example-ev-sedan')!;
    const gas = r.results.find((x) => x.vehicle_id === 'example-gas-sedan')!;
    const m = ev.breakeven_month_vs_cheapest_gas!;
    expect(m).toBe(EXPECTED_CA_BREAKEVEN_MONTH);
    expect(gas.true_net_tco_usd).toBe(49_113.69);
    expect(ev.true_net_tco_usd).toBe(48_434.64);
    expect(ev.cumulative_cost_by_month_usd[m]!).toBeLessThanOrEqual(gas.cumulative_cost_by_month_usd[m]!);
    expect(ev.cumulative_cost_by_month_usd[m - 1]!).toBeGreaterThan(gas.cumulative_cost_by_month_usd[m - 1]!);
  });

  it('sums financing interest from the amortization schedule and blends PHEV energy', () => {
    const r = computeVehicleTco(GAS, tco('TX', { financing_apr_pct: 7, down_payment_pct: 10 }), RULES.TX, ENERGY.TX);
    const sched = amortizationSchedule(r.amount_financed_usd, 7, 60);
    expect(r.totals.financing_interest_usd).toBeCloseTo(sched.reduce((a, x) => a + x.interest_usd, 0), 2);
    expect(r.amount_financed_usd).toBeCloseTo(r.otd.otd_total_usd * 0.9, 2);
    // PHEV in TX, 50% electric: 6,000 mi × 0.36 kWh blend + 6,000 mi / 38 mpg × $2.80.
    const p = computeVehicleTco(PHEV, tco('TX'), RULES.TX, ENERGY.TX);
    const kwh = 6000 * 0.36;
    const expected = (kwh * 0.85 / 0.9) * 0.15 + kwh * 0.15 * 0.4 + (6000 / 38) * 2.8;
    expect(p.annual_energy_usd).toBeCloseTo(expected, 2);
  });

  it('requires 2 to 4 distinct vehicles', () => {
    expect(() => compareVehiclesFiveYearTco([GAS], tco('TX'), RULES.TX, ENERGY.TX)).toThrow(RangeError);
    expect(() => compareVehiclesFiveYearTco([GAS, GAS], tco('TX'), RULES.TX, ENERGY.TX)).toThrow(RangeError);
    expect(breakevenMonth([5, 4, 3], [4, 4, 4])).toBe(1);
    expect(breakevenMonth([1, 2, 5], [2, 3, 4])).toBeNull();
  });
});

// Recomputed independently (separate Python re-implementation of the month curve) for the
// CA, 20,000 mi/yr, EV $6,000 off scenario above: the EV drops below gas for good in month 51.
const EXPECTED_CA_BREAKEVEN_MONTH = 51;

// ---------------------------------------------------------------------------
// URL state
// ---------------------------------------------------------------------------

describe('auto URL state', () => {
  it('round-trips, omits defaults and uses the short keys', () => {
    const s: AutoXrayState = {
      ...DEFAULT_AUTO_STATE,
      state: 'CA',
      annual_miles: 15_000,
      ownership_years: 3,
      home_charging_pct: 70,
      financing_apr_pct: 6.49,
      vehicle_price_usd: 38_500.5,
      trade_in_value_usd: 9000,
      dealer_doc_fee_usd: 85,
      vehicle_ids: ['example-ev-sedan', 'example-gas-sedan', 'example-hybrid-sedan'],
    };
    const qs = serializeAutoState(s).toString();
    expect(qs).toBe(
      'st=CA&v1=example-ev-sedan&v2=example-gas-sedan&v3=example-hybrid-sedan&mi=15000&yr=3&hc=70&apr=6.49&vp=38500.5&ti=9000&df=85',
    );
    expect(parseAutoState(qs)).toEqual(s);
    expect(serializeAutoState(DEFAULT_AUTO_STATE).toString()).toBe('');
  });

  it('round-trips nulls, booleans, money factors and every field', () => {
    const s: AutoXrayState = {
      ...DEFAULT_AUTO_STATE,
      dealer_doc_fee_usd: 0,
      local_tax_override_pct: 1.25,
      rebate_reduces_taxable_base: true,
      lease_money_factor: 0.00185,
      horizon_months: 72,
      promo_apr_pct: 1.9,
      cash_rebate_if_skipping_promo_usd: 4000,
    };
    expect(parseAutoState(serializeAutoState(s))).toEqual(s);
    const back = parseAutoState(serializeAutoState({ ...s, local_tax_override_pct: null }, { ...s }));
    expect(back.local_tax_override_pct).toBeNull();
    expect(AUTO_PARAM_KEYS).toEqual(expect.arrayContaining(['st', 'mi', 'yr', 'hc', 'apr', 'vp', 'ti', 'df', 'v1', 'v2', 'v3']));
  });

  it('falls back per field on invalid input and dedupes vehicle slots', () => {
    const s = parseAutoState('st=ZZ&mi=-5&yr=9&hc=150&apr=abc&hz=50&mf=1e-3&v1=bad%20slug&vp=1200&df=&rt=maybe');
    expect(s).toEqual({ ...DEFAULT_AUTO_STATE, vehicle_price_usd: 1200, vehicle_ids: DEFAULT_AUTO_STATE.vehicle_ids });
    expect(parseAutoState('v1=example-ev-sedan&v2=example-ev-sedan&v3=example-gas-sedan').vehicle_ids).toEqual([
      'example-ev-sedan',
      'example-gas-sedan',
    ]);
  });

  it('builds share and synced URLs and maps state onto engine inputs', () => {
    const s = { ...DEFAULT_AUTO_STATE, state: 'FL' as const, vehicle_price_usd: 30_000 };
    expect(buildAutoShareUrl('https://emtido.com/us/auto/otd/?utm_source=x&foo=1', s)).toBe(
      'https://emtido.com/us/auto/otd/?st=FL&vp=30000&utm_source=share&utm_medium=receipt',
    );
    expect(buildAutoSyncedPathUrl('/us/auto/tco/', DEFAULT_AUTO_STATE)).toBe('/us/auto/tco/');
    const o = toOtdInput(s, RULES.FL);
    expect(o.dealer_doc_fee_usd).toBe(999); // null → state typical
    expect(computeOutTheDoor(o, RULES.FL).warnings).toContain('doc_fee_uncapped_state');
    expect(toAcquisitionInput(s, RULES.FL).planned_annual_miles).toBe(12_000);
    expect(toVehicleTcoInput(s)).not.toHaveProperty('dealer_doc_fee_usd');
  });
});
