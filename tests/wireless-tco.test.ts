import { describe, expect, it } from 'vitest';
import {
  compareFreePhoneTrap,
  computeTco,
  pickTopWinner,
  rankPlans,
  selectDevicePromo,
  solvePerks,
  splitCents,
  type TcoContext,
} from '../src/engines/wireless-tco';
import type { Phone, StreamingPerk, WirelessPlan } from '../src/schemas';
import { DEFAULT_HOUSEHOLD } from '../src/state/household';
import { fixturePerk, fixturePhone, fixturePlan, fixtureTaxes, readJson, syntheticPlans } from './helpers';

const BEFORE_OFFER_END = Date.parse('2026-12-11T12:00:00Z');
const AFTER_OFFER_END = Date.parse('2027-07-01T12:00:00Z');

const ctx = (over: Partial<TcoContext> = {}): TcoContext => ({
  household: { ...DEFAULT_HOUSEHOLD, lines: 2, state: 'TX', autopay: 'ach', horizon_months: 24 },
  taxes: fixtureTaxes().states.TX!,
  perkCatalog: { 'example-stream': fixturePerk() },
  asOf: BEFORE_OFFER_END,
  phone: null,
  ...over,
});

describe('computeTco (hand-checked against fixture)', () => {
  // Months 1-12: 80 - 10 autopay + 7 fees = 77; tax 18% = 13.86; 911 = 1.00 → 91.86 (+70 activation in month 1).
  // Months 13-24: 110 - 10 + 7 = 107; tax = 19.26; 911 = 1.00 → 127.26.
  it('applies intro pricing, cliff, fees, taxes, autopay and activation', () => {
    const r = computeTco(fixturePlan(), ctx());
    expect(r.eligible).toBe(true);
    expect(r.months[0]!.cash_total).toBe(161.86);
    expect(r.upfront_cash_due).toBe(161.86);
    expect(r.months[1]!.cash_total).toBe(91.86);
    expect(r.months[12]!.cash_total).toBe(127.26);
    expect(r.total_cash).toBe(2699.44);
    expect(r.promo_applied).toBe('intro');
    expect(r.warnings).toContain('intro_price_ends_within_horizon');
  });

  it('matches the hash-locked example snapshot', () => {
    const snap = readJson<{ results: { total_cash: number }[] }>('data/us/snapshots/example-two-line-household.json');
    expect(computeTco(fixturePlan(), ctx()).total_cash).toBe(snap.results[0]!.total_cash);
  });

  it('uses standard pricing for every month once the offer has ended', () => {
    const r = computeTco(fixturePlan(), ctx({ asOf: AFTER_OFFER_END }));
    expect(r.promo_applied).toBe('expired');
    expect(r.total_cash).toBe(3124.24); // 24 × 127.26 + 70 activation
    expect(r.warnings).toContain('offer_expired_standard_rate_used');
  });

  it('values wanted included perks at retail and caps at user_perk_prices when lower', () => {
    const h = { ...ctx().household, wanted_services: ['example-stream'] };
    const r = computeTco(fixturePlan(), ctx({ household: h }));
    expect(r.perks.covered_service_ids).toEqual(['example-stream']);
    expect(r.total_perk_value).toBe(239.76);
    expect(r.total_net_of_perks).toBe(2459.68);

    const capped = computeTco(fixturePlan(), ctx({ household: { ...h, user_perk_prices: { 'example-stream': 5 } } }));
    expect(capped.total_perk_value).toBe(120); // $5/mo × 24 mo, not $9.99/mo
  });

  it('applies the autopay method chosen (credit = 0 on fixture) and respects per_account scope', () => {
    const credit = computeTco(fixturePlan(), ctx({ household: { ...ctx().household, autopay: 'credit' } }));
    const ach = computeTco(fixturePlan(), ctx());
    expect(credit.total_cash).toBeGreaterThan(ach.total_cash);

    // Cricket-style $5/account AutoPay on 4 lines ($105 -> $100/mo, NOT $85/mo).
    const perAcct: WirelessPlan = {
      ...fixturePlan(),
      taxes_included: true,
      fees_included: true,
      carrier_monthly_fee_per_line: 0,
      activation_fee_per_line: 0,
      monthly_rate_by_count: { '1': 40, '2': 70, '3': 95, '4': 105 },
      standard_monthly_rate_by_count: { '1': 40, '2': 70, '3': 95, '4': 105 },
      intro_monthly_rate_by_count: { '1': 40, '2': 70, '3': 95, '4': 105 },
      autopay_discount_per_line: { ach: 5, debit: 5, credit: 5 },
      autopay_discount_scope: 'per_account',
      perks: [],
    };
    const r4 = computeTco(perAcct, ctx({ household: { ...ctx().household, lines: 4, horizon_months: 12 } }));
    expect(r4.months[0]!.autopay_discount).toBe(5);
    expect(r4.months[0]!.cash_total).toBe(100);
    expect(r4.total_cash).toBe(1200);
  });

  it('marks unsupported line counts ineligible', () => {
    const r = computeTco(fixturePlan(), ctx({ household: { ...ctx().household, lines: 6 } }));
    expect(r.eligible).toBe(false);
  });

  it('filters by is_port_in, host_network (including multi_network), and data/hotspot floors', () => {
    const portInPlan: WirelessPlan = { ...fixturePlan(), requires_port_in: true };
    expect(computeTco(portInPlan, ctx({ household: { ...ctx().household, is_port_in: false } })).eligible).toBe(false);
    expect(computeTco(portInPlan, ctx({ household: { ...ctx().household, is_port_in: true } })).eligible).toBe(true);

    // fixturePlan runs on tmobile; multi_network matches any specific network filter
    expect(computeTco(fixturePlan(), ctx({ household: { ...ctx().household, host_network_filter: 'verizon' } })).eligible).toBe(false);
    const multiNet: WirelessPlan = { ...fixturePlan(), host_network: 'multi_network' };
    expect(computeTco(multiNet, ctx({ household: { ...ctx().household, host_network_filter: 'verizon' } })).eligible).toBe(true);

    // fixturePlan has hotspot_high_speed_gb: 15
    expect(computeTco(fixturePlan(), ctx({ household: { ...ctx().household, min_hotspot_gb: 20 } })).eligible).toBe(false);
    expect(computeTco(fixturePlan(), ctx({ household: { ...ctx().household, min_hotspot_gb: 15 } })).eligible).toBe(true);
    const cappedData: WirelessPlan = { ...fixturePlan(), high_speed_data_gb: 5 };
    expect(computeTco(cappedData, ctx({ household: { ...ctx().household, min_high_speed_gb: 10 } })).eligible).toBe(false);
  });

  it('subtracts current_device_installments from current_bill for service-only savings baseline', () => {
    const r = computeTco(
      fixturePlan(),
      ctx({ household: { ...ctx().household, current_bill: 180, current_device_installments: 30 } }),
    );
    // Service baseline = ($180 - $30) × 24 = $3,600.00; fixturePlan total_net = $2,699.44 → saves $900.56.
    expect(r.current_service_baseline_total).toBe(3600);
    expect(r.savings_vs_current_service).toBe(900.56);
  });

  it('prorates prepay schedules (Mint 3+12+12 over 24 mo) while keeping un-prorated Month-1 upfront cash due', () => {
    const mintLike: WirelessPlan = {
      ...fixturePlan(),
      id: 'mint-like',
      carrier: 'mintlike',
      taxes_included: true,
      fees_included: true,
      carrier_monthly_fee_per_line: 0,
      activation_fee_per_line: 0,
      autopay_discount_per_line: { ach: 0, debit: 0, credit: 0 },
      perks: [],
      prepay_schedules: [
        { term_months: 3, total_by_count: { '1': 45, '2': 90, '3': 135, '4': 180 }, first_term_only: true },
        { term_months: 12, total_by_count: { '1': 360, '2': 720, '3': 1080, '4': 1440 }, first_term_only: false },
      ],
    };
    // 1 line, 24 mo: Block 1 = 3 mo ($45), Block 2 = 12 mo ($360), Block 3 = 9/12 of $360 ($270) → $675 total; $45 due day 1.
    const active = computeTco(mintLike, ctx({ household: { ...ctx().household, lines: 1, horizon_months: 24 } }));
    expect(active.eligible).toBe(true);
    expect(active.total_cash).toBe(675);
    expect(active.upfront_cash_due).toBe(45);
    expect(active.warnings).toContain('prepay_final_term_prorated_to_horizon');

    // After offer_ends_at expires: skips first_term_only 3-mo intro → 12 + 12 = $720 total, $360 due day 1.
    const expired = computeTco(mintLike, ctx({ household: { ...ctx().household, lines: 1, horizon_months: 24 }, asOf: AFTER_OFFER_END }));
    expect(expired.promo_applied).toBe('expired');
    expect(expired.total_cash).toBe(720);
    expect(expired.upfront_cash_due).toBe(360);
    expect(expired.warnings).not.toContain('prepay_final_term_prorated_to_horizon');
  });

  it('picks the first prepay term with the lowest horizon total, not the shortest at the same monthly price', () => {
    const mintLike: WirelessPlan = {
      ...fixturePlan(),
      id: 'mint-like-first-terms',
      carrier: 'mintlike',
      taxes_included: true,
      fees_included: true,
      carrier_monthly_fee_per_line: 0,
      activation_fee_per_line: 0,
      autopay_discount_per_line: { ach: 0, debit: 0, credit: 0 },
      perks: [],
      prepay_schedules: [
        { term_months: 3, total_by_count: { '1': 45, '2': 90, '3': 135, '4': 180 }, first_term_only: true },
        { term_months: 6, total_by_count: { '1': 90 }, first_term_only: true },
        { term_months: 12, total_by_count: { '1': 180 }, first_term_only: true },
        { term_months: 12, total_by_count: { '1': 360 }, first_term_only: false },
        { term_months: 3, total_by_count: { '1': 120, '2': 150, '3': 210, '4': 270 }, first_term_only: false },
      ],
    };
    const h1 = { ...ctx().household, lines: 1, horizon_months: 24 };
    // 1 line: 3-mo $45 + 12 + 9/12 → $675; 6-mo $90 + 12 + 6/12 → $630; 12-mo $180 + 12 → $540 (lowest).
    const one = computeTco(mintLike, ctx({ household: h1 }));
    expect(one.total_cash).toBe(540);
    expect(one.upfront_cash_due).toBe(180);
    expect(one.promo_applied).toBe('intro');
    // 2 lines: only the 3-mo first term is priced; family renews in 3-month $150 blocks → $90 + 7 × $150.
    const two = computeTco(mintLike, ctx({ household: { ...h1, lines: 2 } }));
    expect(two.total_cash).toBe(1140);
    expect(two.upfront_cash_due).toBe(90);
    // Offer expired: no first-term offers; the cheaper 12-month renewal → $720.
    const expired = computeTco(mintLike, ctx({ household: h1, asOf: AFTER_OFFER_END }));
    expect(expired.total_cash).toBe(720);
    expect(expired.promo_applied).toBe('expired');
  });

  it('applies port_in_discount_per_line every month before tax, only when the household ports in', () => {
    const plan: WirelessPlan = { ...fixturePlan(), port_in_discount_per_line: 15 };
    const switching = computeTco(plan, ctx({ household: { ...ctx().household, is_port_in: true } }));
    const staying = computeTco(plan, ctx({ household: { ...ctx().household, is_port_in: false } }));
    expect(switching.months[0]!.switch_discount).toBe(30);
    expect(switching.months[23]!.switch_discount).toBe(30);
    expect(staying.months[0]!.switch_discount).toBe(0);
    // 2 lines × $15 × 24 months = $720, plus 18% tax on it = $849.60.
    expect(Math.round((staying.total_cash - switching.total_cash) * 100) / 100).toBe(849.6);
    // Plans without the field are unchanged.
    expect(computeTco(fixturePlan(), ctx()).months[0]!.switch_discount).toBe(0);
  });

  it('is deterministic', () => {
    expect(JSON.stringify(computeTco(fixturePlan(), ctx()))).toBe(JSON.stringify(computeTco(fixturePlan(), ctx())));
  });
});

describe('Free Phone Trap device math (P1-05)', () => {
  it('finances, credits, forfeits (info-only) and pays off at the horizon without double-counting', () => {
    const phone = fixturePhone();
    const byod = computeTco(fixturePlan(), ctx());
    const promo = computeTco(fixturePlan(), ctx({ phone }));
    const unlocked = computeTco(fixturePlan(), ctx({ phone: { ...phone, device_promos: [] } }));
    // 36-month credits; leaving at month 24 forfeits 12 months of credits (2222 cents × 12).
    expect(promo.device?.forfeited_credits).toBe(266.64);
    expect(promo.device?.early_exit_buyout).toBe(266.64);
    // Extra vs BYOD = sales tax on full retail (64.00) + remaining balance payoff (266.64).
    expect(Math.round((promo.total_cash - byod.total_cash) * 100) / 100).toBe(330.64);
    expect(Math.round((unlocked.total_cash - byod.total_cash) * 100) / 100).toBe(863.99);
    expect(promo.device?.unlock_after_days).toBe(1080);
    expect(promo.warnings).toContain('device_credits_forfeited_if_leaving_at_horizon');
  });

  it('finances and taxes a promo retail_price above MSRP on the carrier path only', () => {
    const phone = fixturePhone();
    const pricier: Phone = { ...phone, device_promos: phone.device_promos.map((p) => ({ ...p, retail_price: 899.99 })) };
    const base = computeTco(fixturePlan(), ctx({ phone }));
    const withRetail = computeTco(fixturePlan(), ctx({ phone: pricier }));
    // $100 more financed (paid over 24 months plus the payoff at the horizon) + 8% sales tax on it = $108.
    expect(Math.round((withRetail.total_cash - base.total_cash) * 100) / 100).toBe(108);
    // Buying unlocked still uses unlocked_msrp.
    const unlocked = computeTco(fixturePlan(), ctx({ phone: { ...pricier, device_promos: [] } }));
    const unlockedBase = computeTco(fixturePlan(), ctx({ phone: { ...phone, device_promos: [] } }));
    expect(unlocked.total_cash).toBe(unlockedBase.total_cash);
  });

  it('deducts instant trade-in credit from financed principal for accurate early-exit buyout', () => {
    const base = fixturePhone();
    const instantPhone: Phone = {
      ...base,
      unlocked_msrp: 1000,
      device_promos: [
        {
          ...base.device_promos[0]!,
          requires_trade_in: true,
          trade_in_delivery: 'instant',
          total_credit: 400,
          down_payment: 0,
          financing_months: 36,
          credit_months: 1,
        },
      ],
    };
    const byod = computeTco(fixturePlan(), ctx());
    const promo = computeTco(fixturePlan(), ctx({ phone: instantPhone }));
    // Financed principal = $1000 - $400 = $600 (60,000¢) over 36 mo. splitCents puts 24¢ remainder
    // in months 1-24 (24 × $16.67 = $400.08 paid), leaving 12 × $16.66 = $199.92 buyout ($600.00 exact).
    // Sales tax on full $1000 MSRP (8% TX fixture) = $80. Total device cash = $600 + $80 = $680.
    expect(promo.device?.early_exit_buyout).toBe(199.92);
    expect(promo.device?.forfeited_credits).toBe(0);
    expect(Math.round((promo.total_cash - byod.total_cash) * 100) / 100).toBe(680);
  });

  it('applies symmetric old_phone_resale_value on unlocked path and scales multi-phone financing cleanly', () => {
    const base = fixturePhone();
    const tradeInPhone: Phone = {
      ...base,
      unlocked_msrp: 1000,
      device_promos: [{ ...base.device_promos[0]!, requires_trade_in: true, total_credit: 800 }],
    };
    const h = { ...ctx().household, lines: 4, financed_phones_count: 2, old_phone_resale_value: 400 };
    const byod = computeTco(fixturePlan(), ctx({ household: h }));
    const unlocked = computeTco(fixturePlan(), ctx({ household: h, phone: { ...tradeInPhone, device_promos: [] } }));
    const promo = computeTco(fixturePlan(), ctx({ household: h, phone: tradeInPhone }));
    // Unlocked 2 phones: 2 × ($1000 MSRP + $80 tax - $400 resale) = $1,360.
    expect(unlocked.device?.financed_count).toBe(2);
    expect(unlocked.device?.old_phone_resale_credit).toBe(800);
    expect(Math.round((unlocked.total_cash - byod.total_cash) * 100) / 100).toBe(1360);
    // Carrier trade-in surrenders old phones (0 resale credit), scales buyout by 2 phones.
    expect(promo.device?.financed_count).toBe(2);
    expect(promo.device?.old_phone_resale_credit).toBe(0);
  });

  it('jointly optimizes T-Mix Picks: skips a Pick-consuming phone promo when streaming Picks save more', () => {
    const netflix: StreamingPerk = { ...fixturePerk(), id: 'netflix', name: 'Netflix', standalone_monthly_price: 20 };
    const hbo: StreamingPerk = { ...fixturePerk(), id: 'hbo', name: 'HBO Max', standalone_monthly_price: 18 };
    const tmixPlan: WirelessPlan = {
      ...fixturePlan(),
      id: 'tmix-more',
      carrier: 'tmobile',
      perks: [
        {
          mode: 'pick_budget',
          picks_budget: 2,
          picks_budget_scope: 'per_line',
          perk_scope: 'household',
          options: [
            { service_id: 'netflix', pick_cost: 3 },
            { service_id: 'hbo', pick_cost: 1 },
          ],
        },
      ],
    };
    const basePhone = fixturePhone();
    // 2 lines → 4 Picks total. Streaming Netflix(3) + HBO(1) = $38/mo × 24 = $912 value.
    // Promo consumes all 4 Picks for only $500 in 36-mo credits (leaving at Mo 24 yields ~$333 credit) + requires trade-in!
    const pickPromoPhone: Phone = {
      ...basePhone,
      unlocked_msrp: 1000,
      device_promos: [
        {
          ...basePhone.device_promos[0]!,
          id: 'tmix-pick-phone',
          carrier: 'tmobile',
          eligible_plan_ids: ['tmix-more'],
          requires_trade_in: false,
          total_credit: 500,
          pick_cost: 4,
        },
      ],
    };
    const r = computeTco(
      tmixPlan,
      ctx({
        household: { ...ctx().household, lines: 2, horizon_months: 24, wanted_services: ['netflix', 'hbo'] },
        perkCatalog: { netflix, hbo },
        phone: pickPromoPhone,
      }),
    );
    expect(r.device?.promo_skipped_for_picks).toBe(true);
    expect(r.device?.promo_id).toBeNull();
    expect(r.device?.picks_consumed).toBe(0);
    expect(r.perks.picked_service_ids).toEqual(['hbo', 'netflix']);
    expect(r.warnings).toContain('device_promo_skipped_to_preserve_picks');
  });

  it('compareFreePhoneTrap enforces eligible-tier lock-in and returns dual 24-mo Leave vs. 36-mo Stay rows', () => {
    const cheapIneligible: WirelessPlan = {
      ...fixturePlan(),
      id: 'cheap-entry',
      carrier: 'examplemobile',
      monthly_rate_by_count: { '1': 25, '2': 50, '3': 75, '4': 100 },
      standard_monthly_rate_by_count: { '1': 25, '2': 50, '3': 75, '4': 100 },
      intro_monthly_rate_by_count: { '1': 25, '2': 50, '3': 75, '4': 100 },
    };
    const mvno: WirelessPlan = {
      ...fixturePlan(),
      id: 'cheap-mvno',
      carrier: 'mvnotel',
      taxes_included: true,
      fees_included: true,
      carrier_monthly_fee_per_line: 0,
      activation_fee_per_line: 0,
      monthly_rate_by_count: { '1': 25, '2': 50, '3': 75, '4': 100 },
      standard_monthly_rate_by_count: { '1': 25, '2': 50, '3': 75, '4': 100 },
      intro_monthly_rate_by_count: { '1': 25, '2': 50, '3': 75, '4': 100 },
    };
    const eligiblePlan = fixturePlan(); // id: 'example-unlimited', in fixturePhone().device_promos[0].eligible_plan_ids
    const comps = compareFreePhoneTrap([cheapIneligible, eligiblePlan, mvno], fixturePhone(), {
      household: { ...ctx().household, horizon_months: 24 },
      taxes: ctx().taxes,
      perkCatalog: ctx().perkCatalog,
      asOf: BEFORE_OFFER_END,
    });
    expect(comps).toHaveLength(1);
    const c = comps[0]!;
    // Must lock into 'example-unlimited', NOT 'cheap-entry'.
    expect(c.locked_in_plan_id).toBe('example-unlimited');
    expect(c.promo_at_horizon.months).toHaveLength(24);
    expect(c.promo_full_term).not.toBeNull();
    expect(c.promo_full_term!.months).toHaveLength(36);
    expect(c.promo_full_term!.device?.early_exit_buyout).toBe(0);
    expect(c.promo_full_term!.device?.forfeited_credits).toBe(0);
    expect(c.best_unlocked_at_horizon?.plan_id).toBe('cheap-mvno');
    expect(c.best_unlocked_full_term?.plan_id).toBe('cheap-mvno');
  });

  it('ignores promos for ineligible plans, expired offers, or port-in-only offers for existing customers', () => {
    const phone = fixturePhone();
    expect(selectDevicePromo(phone, { ...fixturePlan(), id: 'other' }, BEFORE_OFFER_END)).toBeNull();
    expect(selectDevicePromo(phone, fixturePlan(), AFTER_OFFER_END)).toBeNull();
    const portInPhone: Phone = {
      ...phone,
      device_promos: [{ ...phone.device_promos[0]!, requires_port_in: true }],
    };
    expect(selectDevicePromo(portInPhone, fixturePlan(), BEFORE_OFFER_END, { isPortIn: false })).toBeNull();
    expect(selectDevicePromo(portInPhone, fixturePlan(), BEFORE_OFFER_END, { isPortIn: true })).not.toBeNull();
  });

  it('splitCents distributes remainders deterministically', () => {
    expect(splitCents(79999, 36).reduce((a, b) => a + b, 0)).toBe(79999);
    expect(splitCents(10, 3)).toEqual([4, 3, 3]);
  });
});

describe('exact perk / Picks solver', () => {
  const svc = (id: string, price: number): StreamingPerk => ({ ...fixturePerk(), id, name: id, standalone_monthly_price: price });
  const catalog = { a: svc('a', 5), b: svc('b', 12), c: svc('c', 6) };
  const perks: WirelessPlan['perks'] = [
    {
      mode: 'pick_budget',
      picks_budget: 2,
      picks_budget_scope: 'household',
      perk_scope: 'household',
      options: [
        { service_id: 'a', pick_cost: 1 },
        { service_id: 'b', pick_cost: 2 },
        { service_id: 'c', pick_cost: 1 },
      ],
    },
    { mode: 'paid_addon', service_id: 'c', perk_scope: 'household', price_per_month: 2 },
  ];

  it('finds the optimum a greedy pick would miss', () => {
    const s = solvePerks(perks, 1, new Set(['a', 'b', 'c']), catalog);
    // Best: pick b (12, cost 2), add c via paid add-on (6 - 2). Greedy-by-count would pick a + c.
    expect(s.picked_service_ids).toEqual(['b']);
    expect(s.addon_service_ids).toEqual(['c']);
    expect(s.monthly_value).toBe(18);
    expect(s.monthly_addon_cost).toBe(2);
    expect(s.states_evaluated).toBe(16);
  });

  it('scales per-line pick budgets with line count and respects non-linear picks_budget_by_count', () => {
    const perLine = [{ ...perks[0]!, picks_budget: 1, picks_budget_scope: 'per_line' } as WirelessPlan['perks'][number]];
    const s = solvePerks(perLine, 3, new Set(['a', 'b', 'c']), catalog);
    expect(s.picked_service_ids).toEqual(['b', 'c']); // budget 1×3 lines: b(2)+c(1)=18 beats b+a=17

    const nonLinear = [
      { ...perks[0]!, picks_budget: 2, picks_budget_scope: 'per_line', picks_budget_by_count: { '4': 3 } } as WirelessPlan['perks'][number],
    ];
    const s4 = solvePerks(nonLinear, 4, new Set(['a', 'b', 'c']), catalog);
    expect(s4.picked_service_ids).toEqual(['b', 'c']); // 3 Picks (not 8) → b(2)+c(1)
  });

  it('values nothing the household does not want', () => {
    const s = solvePerks(perks, 1, new Set(), catalog);
    expect(s.monthly_value).toBe(0);
    expect(s.addon_service_ids).toEqual([]);
  });

  it('refuses more than 9 decisions (512 states)', () => {
    const many: WirelessPlan['perks'] = Array.from({ length: 10 }, (_, i) => ({
      mode: 'paid_addon' as const,
      service_id: `s${i}`,
      perk_scope: 'household' as const,
      price_per_month: 1,
    }));
    expect(() => solvePerks(many, 1, new Set(), {})).toThrow(/bound exceeded/);
  });
});

describe('ranking', () => {
  it('orders by net cost with deterministic tie-breaks, independent of input order', () => {
    const plans = syntheticPlans();
    const a = rankPlans(plans, ctx()).map((r) => r.plan_id);
    const b = rankPlans([...plans].reverse(), ctx()).map((r) => r.plan_id);
    expect(a).toEqual(b);
    expect(a.indexOf('alpha-plan')).toBeLessThan(a.indexOf('charlie-plan'));
  });

  it('Top Winner excludes examples and data verified > 45 days ago', () => {
    const plans = syntheticPlans().map((p) => {
      const { example: _drop, ...rest } = p;
      return rest as WirelessPlan;
    });
    const ranked = rankPlans(plans, ctx());
    const byId = Object.fromEntries(plans.map((p) => [p.id, p]));
    const now = Date.parse('2026-12-20T00:00:00Z');
    expect(pickTopWinner(ranked, byId, now)?.plan_id).toBe(ranked[0]!.plan_id);
    const stale = { ...byId, [ranked[0]!.plan_id]: { ...byId[ranked[0]!.plan_id]!, verified_at: '2026-10-01' } };
    expect(pickTopWinner(ranked, stale, now)?.plan_id).toBe(ranked[1]!.plan_id);
    expect(pickTopWinner(rankPlans(syntheticPlans(), ctx()), Object.fromEntries(syntheticPlans().map((p) => [p.id, p])), now)).toBeNull();
  });
});

describe('tax_mode (State & Local default vs. Combined incl. Fed USF)', () => {
  it('applies state_local_pct by default and combined_fed_state_local_pct when tax_mode is combined', () => {
    const plan = fixturePlan();
    const realLikeTx = {
      state_local_pct: 17.49,
      combined_fed_state_local_pct: 31.88,
      state_flat_911_fee_per_line: 0,
      sales_tax_pct: 8.2,
    };
    const baseCtx = ctx({ taxes: realLikeTx, household: { ...DEFAULT_HOUSEHOLD, lines: 2, state: 'TX', horizon_months: 1, autopay: 'ach' } });
    const sl = computeTco(plan, baseCtx);
    const comb = computeTco(plan, { ...baseCtx, household: { ...baseCtx.household, tax_mode: 'combined' } });
    // Month 1 taxable = 80 - 10 + 7 = $77.00
    expect(sl.months[0]?.taxes_and_911).toBe(13.47); // 17.49% of $77.00
    expect(comb.months[0]?.taxes_and_911).toBe(24.55); // 31.88% of $77.00
    expect(comb.total_cash).toBeGreaterThan(sl.total_cash);
  });
});

