import { describe, expect, it } from 'vitest';
import {
  computeTco,
  pickTopWinner,
  rankPlans,
  selectDevicePromo,
  solvePerks,
  splitCents,
  type TcoContext,
} from '../src/engines/wireless-tco';
import type { StreamingPerk, WirelessPlan } from '../src/schemas';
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

  it('values wanted included perks at retail', () => {
    const h = { ...ctx().household, wanted_services: ['example-stream'] };
    const r = computeTco(fixturePlan(), ctx({ household: h }));
    expect(r.perks.covered_service_ids).toEqual(['example-stream']);
    expect(r.total_perk_value).toBe(239.76);
    expect(r.total_net_of_perks).toBe(2459.68);
  });

  it('applies the autopay method chosen (credit = 0 on fixture)', () => {
    const credit = computeTco(fixturePlan(), ctx({ household: { ...ctx().household, autopay: 'credit' } }));
    const ach = computeTco(fixturePlan(), ctx());
    expect(credit.total_cash).toBeGreaterThan(ach.total_cash);
  });

  it('marks unsupported line counts ineligible', () => {
    const r = computeTco(fixturePlan(), ctx({ household: { ...ctx().household, lines: 6 } }));
    expect(r.eligible).toBe(false);
  });

  it('is deterministic', () => {
    expect(JSON.stringify(computeTco(fixturePlan(), ctx()))).toBe(JSON.stringify(computeTco(fixturePlan(), ctx())));
  });
});

describe('Free Phone Trap device math', () => {
  it('finances, credits, forfeits and pays off at the horizon', () => {
    const phone = fixturePhone();
    const byod = computeTco(fixturePlan(), ctx());
    const promo = computeTco(fixturePlan(), ctx({ phone }));
    const unlocked = computeTco(fixturePlan(), ctx({ phone: { ...phone, device_promos: [] } }));
    // 36-month credits; leaving at month 24 forfeits 12 months of credits (2222 cents × 12).
    expect(promo.device?.forfeited_credits).toBe(266.64);
    // Extra vs BYOD = sales tax on full retail (64.00) + remaining balance payoff (266.64).
    expect(Math.round((promo.total_cash - byod.total_cash) * 100) / 100).toBe(330.64);
    expect(Math.round((unlocked.total_cash - byod.total_cash) * 100) / 100).toBe(863.99);
    expect(promo.device?.unlock_after_days).toBe(1080);
    expect(promo.warnings).toContain('device_credits_forfeited_if_leaving_at_horizon');
  });

  it('ignores promos for ineligible plans or expired offers', () => {
    const phone = fixturePhone();
    expect(selectDevicePromo(phone, { ...fixturePlan(), id: 'other' }, BEFORE_OFFER_END)).toBeNull();
    expect(selectDevicePromo(phone, fixturePlan(), AFTER_OFFER_END)).toBeNull();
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

  it('scales per-line pick budgets with line count', () => {
    const perLine = [{ ...perks[0]!, picks_budget: 1, picks_budget_scope: 'per_line' } as WirelessPlan['perks'][number]];
    const s = solvePerks(perLine, 3, new Set(['a', 'b', 'c']), catalog);
    expect(s.picked_service_ids).toEqual(['b', 'c']); // budget 1×3 lines: b(2)+c(1)=18 beats b+a=17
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
