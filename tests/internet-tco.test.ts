import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  INTERNET_ENGINE_VERSION,
  computeInternetPlanTco,
  earlyExitCostAtMonth,
  rankInternetPlans,
  sumUsd,
  type InternetTcoInput,
} from '../src/engines/internet-tco';
import { InternetHouseholdState, InternetPlan } from '../src/schemas/internet';
import {
  DEFAULT_INTERNET_STATE,
  INTERNET_PARAM_KEYS,
  buildInternetShareUrl,
  buildInternetSyncedPathUrl,
  parseInternetState,
  serializeInternetState,
} from '../src/state/internet';

// ---------------------------------------------------------------------------
// Synthetic fixtures (example: true). Every figure is a round illustrative
// number for test purposes only; none is a verified provider price and none
// ships as data.
// ---------------------------------------------------------------------------

const plan = (over: Partial<InternetPlan>): InternetPlan => ({
  schema_version: 1,
  example: true,
  id: 'example-fiber-500',
  provider: 'example-fiber',
  provider_name: 'Example Fiber',
  plan_name: 'Fiber 500',
  technology: 'fiber',
  download_mbps: 500,
  upload_mbps: 500,
  standard_monthly_usd: 70,
  intro_monthly_usd: null,
  intro_months: null,
  price_lock_months: null,
  autopay_discount_ach_usd: 0,
  autopay_discount_debit_usd: 0,
  autopay_discount_credit_usd: 0,
  wireless_bundle_discount_usd: 0,
  wireless_bundle_carrier: null,
  gateway_rental_monthly_usd: 0,
  can_byo_router: true,
  data_cap_gb: null,
  unlimited_data_addon_usd: 0,
  overage_fee_per_50gb_usd: 0,
  activation_install_fee_usd: 0,
  hardware_purchase_usd: 0,
  contract_months: 0,
  early_termination_fee_usd: 0,
  taxes_included: true,
  est_monthly_fees_usd: 0,
  source_url: 'https://example.com/internet/plan',
  fcc_label_url: 'https://example.com/internet/broadband-label',
  verified_at: '2026-12-01',
  ...over,
});

const input = (over: Partial<InternetTcoInput> = {}): InternetTcoInput => ({
  horizon_months: 24,
  autopay: 'none',
  current_wireless_carrier: null,
  byo_router: false,
  byo_router_cost_usd: 150,
  monthly_data_gb: 0,
  min_download_mbps: 0,
  technology_filter: [],
  ...over,
});

/** Cable plan with a 12-month intro price and a standard-price cliff. */
const CABLE_PROMO = plan({
  id: 'example-cable-300',
  provider: 'example-cable',
  provider_name: 'Example Cable',
  plan_name: 'Cable 300',
  technology: 'cable',
  download_mbps: 300,
  upload_mbps: 20,
  standard_monthly_usd: 85,
  intro_monthly_usd: 50,
  intro_months: 12,
});

/** Starlink-style satellite plan: kit bought up front, no rental, taxes extra. */
const SATELLITE = plan({
  id: 'example-satellite-residential',
  provider: 'example-satellite',
  provider_name: 'Example Satellite',
  plan_name: 'Residential',
  technology: 'satellite',
  download_mbps: 150,
  upload_mbps: 15,
  standard_monthly_usd: 120,
  hardware_purchase_usd: 349,
  can_byo_router: false,
  taxes_included: false,
});

/** Cable plan with a data cap, an unlimited add-on and overage blocks. */
const CAPPED = plan({
  id: 'example-cable-capped',
  provider: 'example-cable',
  technology: 'cable',
  download_mbps: 400,
  upload_mbps: 20,
  standard_monthly_usd: 70,
  data_cap_gb: 1000,
  unlimited_data_addon_usd: 30,
  overage_fee_per_50gb_usd: 10,
});

// ---------------------------------------------------------------------------
// Schemas
// ---------------------------------------------------------------------------

describe('InternetPlan schema', () => {
  it('accepts every fixture and rejects unknown keys (.strict)', () => {
    for (const p of [plan({}), CABLE_PROMO, SATELLITE, CAPPED]) expect(InternetPlan.safeParse(p).success).toBe(true);
    expect(InternetPlan.safeParse({ ...plan({}), affiliate_commission_usd: 5 }).success).toBe(false);
  });

  it('enforces intro, bundle, data-cap and contract consistency', () => {
    expect(InternetPlan.safeParse(plan({ intro_monthly_usd: 40 })).success).toBe(false);
    expect(InternetPlan.safeParse(plan({ intro_monthly_usd: 90, intro_months: 12 })).success).toBe(false);
    expect(InternetPlan.safeParse(plan({ wireless_bundle_discount_usd: 20 })).success).toBe(false);
    expect(InternetPlan.safeParse(plan({ wireless_bundle_carrier: 'verizon' })).success).toBe(false);
    expect(InternetPlan.safeParse(plan({ unlimited_data_addon_usd: 30 })).success).toBe(false);
    expect(InternetPlan.safeParse(plan({ early_termination_fee_usd: 200 })).success).toBe(false);
    expect(InternetPlan.safeParse(plan({ autopay_discount_ach_usd: 80 })).success).toBe(false);
    expect(InternetPlan.safeParse(plan({ fcc_label_url: 'http://example.com/label' })).success).toBe(false);
    expect(InternetPlan.safeParse(plan({ standard_monthly_usd: 70.005 })).success).toBe(false);
  });

  it('InternetHouseholdState is strict and bounded', () => {
    expect(InternetHouseholdState.safeParse(DEFAULT_INTERNET_STATE).success).toBe(true);
    expect(InternetHouseholdState.safeParse({ ...DEFAULT_INTERNET_STATE, horizon_months: 18 }).success).toBe(false);
    expect(InternetHouseholdState.safeParse({ ...DEFAULT_INTERNET_STATE, technology_filter: ['fiber', 'fiber'] }).success).toBe(false);
    expect(InternetHouseholdState.safeParse({ ...DEFAULT_INTERNET_STATE, extra: 1 }).success).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Promo cliff and price lock
// ---------------------------------------------------------------------------

describe('promo cliff', () => {
  it('bills the intro price for intro_months, then flags the cliff and the jump', () => {
    const r = computeInternetPlanTco(CABLE_PROMO, input());
    expect(r.months[11]!.total_usd).toBe(50);
    expect(r.months[11]!.is_intro).toBe(true);
    expect(r.months[12]!.total_usd).toBe(85);
    expect(r.months[12]!.is_intro).toBe(false);
    expect(r.cliff_month).toBe(13);
    expect(r.monthly_jump_usd).toBe(35);
    expect(r.total_cost_usd).toBe(1620); // 12 × 50 + 12 × 85
    expect(r.true_monthly_avg_usd).toBe(67.5);
    expect(r.cost_per_100_mbps_usd).toBe(22.5); // 67.50 per 300 Mbps
    expect(r.intro_monthly_bill_usd).toBe(50);
    expect(r.standard_monthly_bill_usd).toBe(85);
  });

  it('has no cliff inside the horizon when the intro outlasts it', () => {
    const r = computeInternetPlanTco(CABLE_PROMO, input({ horizon_months: 12 }));
    expect(r.cliff_month).toBeNull();
    expect(r.monthly_jump_usd).toBe(0);
    expect(r.total_cost_usd).toBe(600);
    expect(r.warnings).toContain('intro_outlasts_horizon');
    expect(r.standard_monthly_bill_usd).toBe(85);
  });

  it('keeps the price lock separate from the cliff and never invents an increase', () => {
    const locked = computeInternetPlanTco({ ...CABLE_PROMO, price_lock_months: 12 }, input());
    expect(locked.price_lock_expires_month).toBe(13);
    expect(locked.warnings).toContain('price_lock_expires_in_horizon');
    expect(locked.total_cost_usd).toBe(1620);

    const flat = computeInternetPlanTco(plan({ price_lock_months: 12 }), input());
    expect(flat.cliff_month).toBeNull();
    expect(flat.price_lock_expires_month).toBe(13);
    expect(flat.months[23]!.service_usd).toBe(70);

    const longLock = computeInternetPlanTco({ ...CABLE_PROMO, price_lock_months: 36 }, input());
    expect(longLock.price_lock_expires_month).toBeNull();
    expect(longLock.cliff_month).toBe(13);
  });
});

// ---------------------------------------------------------------------------
// AutoPay and the wireless bundle
// ---------------------------------------------------------------------------

describe('AutoPay', () => {
  const ap = plan({ standard_monthly_usd: 60, autopay_discount_ach_usd: 10, autopay_discount_debit_usd: 5, autopay_discount_credit_usd: 0 });

  it('matches the discount strictly to the payment method', () => {
    const totals = (['none', 'ach', 'debit', 'credit'] as const).map(
      (autopay) => computeInternetPlanTco(ap, input({ horizon_months: 12, autopay })).total_cost_usd,
    );
    expect(totals).toEqual([720, 600, 660, 720]);
    expect(computeInternetPlanTco(ap, input({ autopay: 'debit' })).autopay_discount_monthly_usd).toBe(5);
    expect(computeInternetPlanTco(ap, input({ autopay: 'credit' })).autopay_discount_monthly_usd).toBe(0);
  });

  it('applies during the intro period and caps a discount at the service price', () => {
    const p = plan({ standard_monthly_usd: 20, intro_monthly_usd: 5, intro_months: 3, autopay_discount_ach_usd: 8 });
    const r = computeInternetPlanTco(p, input({ horizon_months: 12, autopay: 'ach' }));
    expect(r.months[0]!.autopay_discount_usd).toBe(5);
    expect(r.months[0]!.total_usd).toBe(0);
    expect(r.months[3]!.total_usd).toBe(12);
    expect(r.warnings).toContain('discount_exceeds_service_price');
  });
});

describe('wireless bundle', () => {
  const bundled = plan({ standard_monthly_usd: 80, wireless_bundle_discount_usd: 20, wireless_bundle_carrier: 'verizon', autopay_discount_ach_usd: 10 });

  it('applies only when the household carrier matches', () => {
    const match = computeInternetPlanTco(bundled, input({ current_wireless_carrier: 'verizon' }));
    expect(match.bundle_discount_applied).toBe(true);
    expect(match.months[0]!.total_usd).toBe(60);
    expect(match.warnings).not.toContain('wireless_bundle_not_matched');

    const mismatch = computeInternetPlanTco(bundled, input({ current_wireless_carrier: 'att' }));
    expect(mismatch.bundle_discount_applied).toBe(false);
    expect(mismatch.months[0]!.total_usd).toBe(80);
    expect(mismatch.warnings).toContain('wireless_bundle_not_matched');

    expect(computeInternetPlanTco(bundled, input()).bundle_discount_applied).toBe(false);
  });

  it('stacks with AutoPay', () => {
    const r = computeInternetPlanTco(bundled, input({ horizon_months: 12, autopay: 'ach', current_wireless_carrier: 'verizon' }));
    expect(r.months[0]!.total_usd).toBe(50);
    expect(r.totals.bundle_discount_usd).toBe(240);
    expect(r.totals.autopay_discount_usd).toBe(120);
  });
});

// ---------------------------------------------------------------------------
// Equipment: rent vs bring your own router
// ---------------------------------------------------------------------------

describe('equipment', () => {
  const rental = plan({ standard_monthly_usd: 60, gateway_rental_monthly_usd: 15 });

  it('BYO drops the rental, charges the router once and reports the break-even month', () => {
    const rent = computeInternetPlanTco(rental, input());
    const byo = computeInternetPlanTco(rental, input({ byo_router: true }));
    expect(rent.equipment.mode).toBe('rent');
    expect(rent.total_cost_usd).toBe(1800); // 24 × (60 + 15)
    expect(byo.equipment.mode).toBe('byo');
    expect(byo.total_cost_usd).toBe(1590); // 24 × 60 + 150
    expect(byo.upfront_cash_due_usd).toBe(210);
    expect(byo.equipment.byo_router_breakeven_month).toBe(10); // ceil(150 / 15)
    expect(rent.equipment.byo_router_breakeven_month).toBe(10);
    expect(byo.warnings).not.toContain('byo_router_does_not_pay_off');
  });

  it('forces the rental when the provider does not allow BYO', () => {
    const r = computeInternetPlanTco({ ...rental, can_byo_router: false }, input({ byo_router: true }));
    expect(r.equipment.mode).toBe('rent_required');
    expect(r.total_cost_usd).toBe(1800);
    expect(r.equipment.byo_router_cost_usd).toBe(0);
    expect(r.equipment.byo_router_breakeven_month).toBeNull();
    expect(r.warnings).toContain('byo_router_not_allowed');
  });

  it('flags a router that does not pay for itself, and charges nothing when the gateway is free', () => {
    const r = computeInternetPlanTco(rental, input({ byo_router: true, byo_router_cost_usd: 400 }));
    expect(r.equipment.byo_router_breakeven_month).toBe(27);
    expect(r.warnings).toContain('byo_router_does_not_pay_off');

    const free = computeInternetPlanTco(plan({}), input({ byo_router: true }));
    expect(free.equipment.mode).toBe('included');
    expect(free.totals.byo_router_usd).toBe(0);
    expect(free.equipment.byo_router_breakeven_month).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Data caps
// ---------------------------------------------------------------------------

describe('data cap', () => {
  const at = (gb: number, p: InternetPlan = CAPPED) => computeInternetPlanTco(p, input({ horizon_months: 12, monthly_data_gb: gb }));

  it('picks overage when it is cheaper than the unlimited add-on', () => {
    const r = at(1080); // 80 GB over → 2 blocks → $20 < $30
    expect(r.data_cap.choice).toBe('overage');
    expect(r.data_cap.overage_blocks).toBe(2);
    expect(r.data_cap_cost_usd).toBe(20);
    expect(r.total_cost_usd).toBe(1080); // 12 × (70 + 20)
    expect(r.warnings).toContain('data_cap_exceeded');
  });

  it('picks the unlimited add-on when it is cheaper (and on a tie)', () => {
    const heavy = at(1300); // 6 blocks → $60 > $30
    expect(heavy.data_cap.choice).toBe('unlimited_addon');
    expect(heavy.data_cap_cost_usd).toBe(30);
    expect(heavy.data_cap.overage_monthly_usd).toBe(60);
    expect(at(1150).data_cap.choice).toBe('unlimited_addon'); // 3 blocks = $30 = add-on
  });

  it('costs nothing under the cap or on an unlimited plan', () => {
    expect(at(900).data_cap.choice).toBe('under_cap');
    expect(at(900).data_cap_cost_usd).toBe(0);
    expect(at(5000, plan({})).data_cap.choice).toBe('not_capped');
  });

  it('treats a 0 price as not offered', () => {
    const overageOnly = at(1300, { ...CAPPED, unlimited_data_addon_usd: 0 });
    expect(overageOnly.data_cap.choice).toBe('overage');
    expect(overageOnly.data_cap_cost_usd).toBe(60);
    expect(overageOnly.data_cap.unlimited_addon_monthly_usd).toBeNull();

    const none = at(1300, { ...CAPPED, unlimited_data_addon_usd: 0, overage_fee_per_50gb_usd: 0 });
    expect(none.data_cap.choice).toBe('no_paid_option');
    expect(none.warnings).toContain('data_cap_no_paid_option');
  });

  it('counts whole 50 GB blocks without float noise', () => {
    expect(at(650.1, { ...CAPPED, data_cap_gb: 600.1 }).data_cap.overage_blocks).toBe(1);
    expect(at(1050.5).data_cap.overage_blocks).toBe(2);
  });
});

// ---------------------------------------------------------------------------
// Upfront cash, satellite hardware, fees and taxes
// ---------------------------------------------------------------------------

describe('upfront cash and one-time charges', () => {
  it('Starlink-style plan: hardware bought up front lands in month 1', () => {
    const r = computeInternetPlanTco(SATELLITE, input());
    expect(r.upfront_cash_due_usd).toBe(469); // 349 kit + 120 first month
    expect(r.months[1]!.total_usd).toBe(120);
    expect(r.total_cost_usd).toBe(3229); // 349 + 24 × 120
    expect(r.totals.hardware_purchase_usd).toBe(349);
    expect(r.warnings).toContain('taxes_not_included');
    expect(r.cost_per_100_mbps_usd).toBe(89.69); // 134.54 avg per 150 Mbps
  });

  it('month 1 = activation + hardware + first bill + own router', () => {
    const p = plan({
      standard_monthly_usd: 70,
      intro_monthly_usd: 40,
      intro_months: 6,
      activation_install_fee_usd: 99,
      gateway_rental_monthly_usd: 10,
      est_monthly_fees_usd: 5,
    });
    const r = computeInternetPlanTco(p, input({ byo_router: true }));
    expect(r.upfront_cash_due_usd).toBe(294); // 99 + 40 + 5 + 150
    expect(r.months[0]!.one_time_usd).toBe(249);
    expect(r.months[6]!.total_usd).toBe(75); // standard 70 + fees 5, no rental
    expect(r.totals.fees_usd).toBe(120);
  });
});

// ---------------------------------------------------------------------------
// Early termination
// ---------------------------------------------------------------------------

describe('early termination fee', () => {
  const contract = plan({ standard_monthly_usd: 60, contract_months: 24, early_termination_fee_usd: 240 });

  it('pro-rates linearly over the months left on the contract', () => {
    expect(earlyExitCostAtMonth(contract, 0)).toBe(240);
    expect(earlyExitCostAtMonth(contract, 6)).toBe(180);
    expect(earlyExitCostAtMonth(contract, 23)).toBe(10);
    expect(earlyExitCostAtMonth(contract, 24)).toBe(0);
    expect(earlyExitCostAtMonth(contract, 30)).toBe(0);
    expect(earlyExitCostAtMonth({ contract_months: 24, early_termination_fee_usd: 200 }, 5)).toBe(158.33);
    expect(earlyExitCostAtMonth(plan({}), 3)).toBe(0);
  });

  it('reports the buyout cost of leaving at each month', () => {
    const r = computeInternetPlanTco(contract, input());
    expect(r.early_exit_cost_by_month_usd[5]).toBe(180);
    expect(r.leave_at_month_total_usd[5]).toBe(540); // 6 × 60 + 180
    expect(r.etf_if_leaving_at_horizon_usd).toBe(0);
    expect(r.total_cost_usd).toBe(1440);

    const long = computeInternetPlanTco({ ...contract, contract_months: 36, early_termination_fee_usd: 360 }, input());
    expect(long.etf_if_leaving_at_horizon_usd).toBe(120); // 360 × 12 / 36
    expect(long.warnings).toContain('contract_outlasts_horizon');
    expect(long.total_cost_usd).toBe(1440); // the ETF is reported, not added
  });
});

// ---------------------------------------------------------------------------
// Ranking and filtering
// ---------------------------------------------------------------------------

describe('rankInternetPlans', () => {
  const FIBER = plan({ id: 'example-fiber-500', standard_monthly_usd: 65 });
  const FIBER_TWIN = plan({ id: 'example-fiber-twin', provider: 'example-aaa-fiber', standard_monthly_usd: 65 });
  const FWA = plan({
    id: 'example-fwa-home',
    provider: 'example-wireless',
    technology: 'fixed_wireless_5g',
    download_mbps: 250,
    upload_mbps: 30,
    standard_monthly_usd: 60,
  });
  const ALL = [CABLE_PROMO, SATELLITE, FIBER, FWA, FIBER_TWIN];

  it('filters by minimum download and technology, then sorts cheapest first', () => {
    const r = rankInternetPlans(ALL, input({ min_download_mbps: 200 }));
    expect(r.results.map((x) => x.plan_id)).toEqual(['example-fwa-home', 'example-fiber-twin', 'example-fiber-500', 'example-cable-300']);
    expect(r.excluded).toEqual([{ plan_id: 'example-satellite-residential', reason: 'below_min_download' }]);
    expect(r.results.map((x) => x.rank)).toEqual([1, 2, 3, 4]);
    expect(r.cheapest_id).toBe('example-fwa-home');
    expect(r.engine_version).toBe(INTERNET_ENGINE_VERSION);

    const fiberOnly = rankInternetPlans(ALL, input({ technology_filter: ['fiber'] }));
    expect(fiberOnly.results.map((x) => x.technology)).toEqual(['fiber', 'fiber']);
    expect(fiberOnly.excluded).toHaveLength(3);
  });

  it('breaks total-cost ties by provider then id, and ignores input order', () => {
    const forward = rankInternetPlans(ALL, input());
    const reversed = rankInternetPlans([...ALL].reverse(), input());
    expect(reversed).toEqual(forward);
    const twins = forward.results.filter((x) => x.total_cost_usd === 1560).map((x) => x.plan_id);
    expect(twins).toEqual(['example-fiber-twin', 'example-fiber-500']);
  });

  it('returns an empty ranking when nothing passes the filters and rejects duplicate ids', () => {
    expect(rankInternetPlans(ALL, input({ min_download_mbps: 5000 })).cheapest_id).toBeNull();
    expect(() => rankInternetPlans([FIBER, FIBER], input())).toThrow(RangeError);
  });
});

// ---------------------------------------------------------------------------
// Invariants and purity
// ---------------------------------------------------------------------------

describe('invariants', () => {
  const busy = plan({
    standard_monthly_usd: 89.99,
    intro_monthly_usd: 49.99,
    intro_months: 12,
    autopay_discount_ach_usd: 5,
    wireless_bundle_discount_usd: 15,
    wireless_bundle_carrier: 'tmobile',
    gateway_rental_monthly_usd: 14.5,
    data_cap_gb: 1200,
    unlimited_data_addon_usd: 30,
    overage_fee_per_50gb_usd: 10,
    activation_install_fee_usd: 49.99,
    est_monthly_fees_usd: 3.33,
    contract_months: 12,
    early_termination_fee_usd: 120,
  });
  const inp = input({ horizon_months: 36, autopay: 'ach', current_wireless_carrier: 'tmobile', monthly_data_gb: 1270 });

  it('months reconcile to the total, cumulatively and by component', () => {
    const r = computeInternetPlanTco(busy, inp);
    expect(r.months).toHaveLength(36);
    expect(sumUsd(r.months.map((m) => m.total_usd))).toBe(r.total_cost_usd);
    expect(r.months[35]!.cumulative_usd).toBe(r.total_cost_usd);
    const t = r.totals;
    expect(
      sumUsd([
        t.service_usd,
        -t.autopay_discount_usd,
        -t.bundle_discount_usd,
        t.equipment_rental_usd,
        t.byo_router_usd,
        t.data_cap_usd,
        t.fees_usd,
        t.activation_install_usd,
        t.hardware_purchase_usd,
      ]),
    ).toBe(r.total_cost_usd);
  });

  it('is deterministic and validates input', () => {
    expect(computeInternetPlanTco(busy, inp)).toEqual(computeInternetPlanTco(busy, inp));
    expect(() => computeInternetPlanTco(busy, input({ horizon_months: 18 as unknown as 24 }))).toThrow(RangeError);
    expect(() => computeInternetPlanTco(busy, input({ byo_router_cost_usd: -1 }))).toThrow(RangeError);
  });

  it('engine source has no affiliates import, clock or randomness', () => {
    const src = readFileSync(new URL('../src/engines/internet-tco.ts', import.meta.url), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '');
    expect(src).not.toMatch(/from\s+['"][^'"]*affiliates/);
    expect(src).not.toMatch(/Date\.now|new Date\(|Math\.random/);
  });
});

// ---------------------------------------------------------------------------
// URL state
// ---------------------------------------------------------------------------

describe('URL state', () => {
  const custom: InternetHouseholdState = {
    horizon_months: 36,
    autopay: 'debit',
    current_wireless_carrier: 'verizon',
    byo_router: true,
    byo_router_cost_usd: 199.99,
    monthly_data_gb: 1250,
    min_download_mbps: 300,
    technology_filter: ['satellite', 'fiber'],
  };

  it('uses the eight short keys and omits defaults', () => {
    expect([...INTERNET_PARAM_KEYS]).toEqual(['hz', 'ap', 'wc', 'byo', 'rc', 'gb', 'mb', 'tech']);
    expect(serializeInternetState(DEFAULT_INTERNET_STATE).toString()).toBe('');
    expect(serializeInternetState(custom).toString()).toBe('hz=36&ap=debit&wc=verizon&byo=1&rc=199.99&gb=1250&mb=300&tech=fiber%2Csatellite');
  });

  it('round-trips every field (technologies in canonical order)', () => {
    const back = parseInternetState(serializeInternetState(custom).toString());
    expect(back).toEqual({ ...custom, technology_filter: ['fiber', 'satellite'] });
    expect(parseInternetState(serializeInternetState(back))).toEqual(back);
    expect(parseInternetState('')).toEqual(DEFAULT_INTERNET_STATE);
  });

  it('falls back field by field on bad values', () => {
    const s = parseInternetState('hz=18&ap=paypal&wc=sprint&byo=maybe&rc=-5&gb=1e3&mb=300&tech=fiber,dsl');
    expect(s).toEqual({ ...DEFAULT_INTERNET_STATE, min_download_mbps: 300 });
    expect(parseInternetState('wc=none').current_wireless_carrier).toBeNull();
    expect(parseInternetState('ap=CREDIT&wc=ATT&tech=CABLE').autopay).toBe('credit');
  });

  it('share link keeps only state plus utm_source=share&utm_medium=receipt', () => {
    const url = buildInternetShareUrl('https://emtido.com/us/internet/?gclid=x&utm_source=ad&hz=12', custom);
    const u = new URL(url);
    expect(u.pathname).toBe('/us/internet/');
    expect(u.searchParams.get('gclid')).toBeNull();
    expect(u.searchParams.get('utm_source')).toBe('share');
    expect(u.searchParams.get('utm_medium')).toBe('receipt');
    expect(parseInternetState(u.searchParams)).toEqual(parseInternetState(serializeInternetState(custom)));
    expect(buildInternetSyncedPathUrl('/us/internet/', DEFAULT_INTERNET_STATE)).toBe('/us/internet/');
    expect(buildInternetSyncedPathUrl('/us/internet/', { ...DEFAULT_INTERNET_STATE, horizon_months: 12 })).toBe('/us/internet/?hz=12');
  });
});
