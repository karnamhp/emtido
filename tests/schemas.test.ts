import { describe, expect, it } from 'vitest';
import { HouseholdInput, Phone, StateWirelessTaxes, StreamingPerk, StudySnapshot, WirelessPlan } from '../src/schemas';
import { fixturePerk, fixturePhone, fixturePlan, fixtureTaxes, readJson } from './helpers';

describe('fixtures validate against .strict() schemas', () => {
  it('wireless plan', () => expect(WirelessPlan.safeParse(fixturePlan()).success).toBe(true));
  it('phone', () => expect(Phone.safeParse(fixturePhone()).success).toBe(true));
  it('streaming perk', () => expect(StreamingPerk.safeParse(fixturePerk()).success).toBe(true));
  it('state taxes (synthetic fixture + real 51-jurisdiction dataset)', () => {
    expect(StateWirelessTaxes.safeParse(fixtureTaxes()).success).toBe(true);
    const live = StateWirelessTaxes.parse(readJson('data/us/taxes/state-wireless-taxes.json'));
    expect(live.example).toBeUndefined();
    expect(Object.keys(live.states)).toHaveLength(51);
  });
  it('study snapshot', () =>
    expect(StudySnapshot.safeParse(readJson('data/us/snapshots/example-two-line-household.json')).success).toBe(true));
});

const issues = (r: { success: boolean; error?: { issues: { path: PropertyKey[]; message: string }[] } }) =>
  r.error?.issues.map((i) => `${i.path.join('.')}: ${i.message}`) ?? [];

describe('WirelessPlan rules', () => {
  it('rejects unknown keys (no commission fields can enter data/us)', () => {
    expect(WirelessPlan.safeParse({ ...fixturePlan(), commission_usd: 50 }).success).toBe(false);
    expect(WirelessPlan.safeParse({ ...fixturePlan(), affiliate_url: 'https://x.test' }).success).toBe(false);
  });

  it('requires source_url, fcc_label_url and verified_at', () => {
    for (const k of ['source_url', 'fcc_label_url', 'verified_at'] as const) {
      const p: Record<string, unknown> = { ...fixturePlan() };
      delete p[k];
      expect(WirelessPlan.safeParse(p).success, k).toBe(false);
    }
  });

  it('requires standard_monthly_rate_by_count whenever a promo exists', () => {
    const p: Record<string, unknown> = { ...fixturePlan() };
    delete p['standard_monthly_rate_by_count'];
    const r = WirelessPlan.safeParse(p);
    expect(r.success).toBe(false);
    expect(issues(r).join('\n')).toMatch(/standard_monthly_rate_by_count is required/);

    const onlyOffer: Record<string, unknown> = { ...p };
    delete onlyOffer['intro_months'];
    delete onlyOffer['intro_monthly_rate_by_count'];
    expect(WirelessPlan.safeParse(onlyOffer).success).toBe(false);

    const noPromo: Record<string, unknown> = { ...onlyOffer };
    delete noPromo['offer_ends_at'];
    expect(WirelessPlan.safeParse(noPromo).success).toBe(true);
  });

  it('requires an explicit timezone on offer_ends_at', () => {
    expect(WirelessPlan.safeParse({ ...fixturePlan(), offer_ends_at: '2027-06-30T23:59:59' }).success).toBe(false);
    expect(WirelessPlan.safeParse({ ...fixturePlan(), offer_ends_at: '2027-06-30' }).success).toBe(false);
    expect(WirelessPlan.safeParse({ ...fixturePlan(), offer_ends_at: '2027-06-30T23:59:59Z' }).success).toBe(true);
  });

  it('requires intro_months and intro_monthly_rate_by_count together', () => {
    const p: Record<string, unknown> = { ...fixturePlan() };
    delete p['intro_monthly_rate_by_count'];
    expect(WirelessPlan.safeParse(p).success).toBe(false);
  });

  it('requires a price for every supported line count', () => {
    expect(WirelessPlan.safeParse({ ...fixturePlan(), monthly_rate_by_count: { '1': 50 } }).success).toBe(false);
  });

  it('requires 3-way autopay discount', () => {
    expect(WirelessPlan.safeParse({ ...fixturePlan(), autopay_discount_per_line: { ach: 5, debit: 5 } }).success).toBe(false);
  });

  it('enforces pick_cost 1-4 and the 512-state solver bound', () => {
    const pick = (cost: number, n: number) => ({
      mode: 'pick_budget',
      picks_budget: 2,
      picks_budget_scope: 'household',
      perk_scope: 'household',
      options: Array.from({ length: n }, (_, i) => ({ service_id: `svc-${String.fromCharCode(97 + i)}`, pick_cost: cost })),
    });
    expect(WirelessPlan.safeParse({ ...fixturePlan(), perks: [pick(5, 1)] }).success).toBe(false);
    expect(WirelessPlan.safeParse({ ...fixturePlan(), perks: [pick(4, 9)] }).success).toBe(true);
    expect(WirelessPlan.safeParse({ ...fixturePlan(), perks: [pick(1, 10)] }).success).toBe(false);
  });

  it('forbids a non-zero carrier fee when fees_included', () => {
    expect(WirelessPlan.safeParse({ ...fixturePlan(), fees_included: true }).success).toBe(false);
  });

  it('accepts multi_network host_network and non-linear picks_budget_by_count', () => {
    const plan = {
      ...fixturePlan(),
      host_network: 'multi_network',
      perks: [
        {
          mode: 'pick_budget',
          picks_budget: 2,
          picks_budget_scope: 'per_line',
          picks_budget_by_count: { '1': 2, '2': 4, '3': 6, '4': 7 },
          perk_scope: 'household',
          options: [{ service_id: 'example-stream', pick_cost: 3 }],
        },
      ],
    };
    expect(WirelessPlan.safeParse(plan).success).toBe(true);
  });

  it('lets a first-term prepay price only some line counts, but requires renewals to cover every count', () => {
    const r = (counts: Record<string, number>, first_term_only: boolean, term_months = 12) => ({
      term_months,
      total_by_count: counts,
      first_term_only,
    });
    const all = { '1': 360, '2': 600, '3': 840, '4': 1080 };
    // Partial first-term offer (Mint single-line 12-month $180) with complete renewals: valid.
    expect(WirelessPlan.safeParse({ ...fixturePlan(), prepay_schedules: [r({ '1': 180 }, true), r(all, false)] }).success).toBe(true);
    // Renewals may split the line counts between them (single line 12-month, family 3-month).
    const split = [r({ '1': 360 }, false), r({ '1': 120, '2': 150, '3': 210, '4': 270 }, false, 3)];
    expect(WirelessPlan.safeParse({ ...fixturePlan(), prepay_schedules: split }).success).toBe(true);
    // A line count no renewal prices: rejected.
    const gap = [r({ '1': 180 }, true), r({ '1': 360, '2': 600, '3': 840 }, false)];
    expect(WirelessPlan.safeParse({ ...fixturePlan(), prepay_schedules: gap }).success).toBe(false);
    // First-term only, no renewals: valid (the engine falls back to monthly pricing).
    expect(WirelessPlan.safeParse({ ...fixturePlan(), prepay_schedules: [r({ '1': 45 }, true, 3)] }).success).toBe(true);
  });

  it('accepts an optional non-negative port_in_discount_per_line', () => {
    expect(WirelessPlan.safeParse({ ...fixturePlan(), port_in_discount_per_line: 15 }).success).toBe(true);
    expect(WirelessPlan.safeParse({ ...fixturePlan(), port_in_discount_per_line: -15 }).success).toBe(false);
  });
});

describe('Phone rules', () => {
  it('rejects model years or numbers in the evergreen slug', () => {
    expect(Phone.safeParse({ ...fixturePhone(), slug: 'example-phone-17' }).success).toBe(false);
    expect(Phone.safeParse({ ...fixturePhone(), slug: 'example-phone-2026' }).success).toBe(false);
  });

  it('requires structured unlock_policy and trade_in_delivery, and supports optional pick_cost', () => {
    const phone = fixturePhone();
    const promo = { ...phone.device_promos[0]! } as Record<string, unknown>;
    delete promo['unlock_policy'];
    expect(Phone.safeParse({ ...phone, device_promos: [promo] }).success).toBe(false);
    expect(
      Phone.safeParse({ ...phone, device_promos: [{ ...phone.device_promos[0]!, trade_in_delivery: 'later' }] }).success,
    ).toBe(false);
    expect(
      Phone.safeParse({ ...phone, device_promos: [{ ...phone.device_promos[0]!, pick_cost: 4 }] }).success,
    ).toBe(true);
  });
});

describe('HouseholdInput', () => {
  it('rejects unknown keys and applies defaults for legacy 6-key snapshots', () => {
    expect(
      HouseholdInput.safeParse({ lines: 1, state: 'TX', autopay: 'ach', wanted_services: [], horizon_months: 24, phone: null, x: 1 })
        .success,
    ).toBe(false);
    const parsed = HouseholdInput.parse({
      lines: 2,
      state: 'TX',
      autopay: 'ach',
      wanted_services: [],
      horizon_months: 24,
      phone: null,
    });
    expect(parsed.is_port_in).toBe(true);
    expect(parsed.current_bill).toBeNull();
    expect(parsed.current_device_installments).toBe(0);
    expect(parsed.host_network_filter).toBe('any');
    expect(parsed.financed_phones_count).toBe(1);
    expect(parsed.old_phone_resale_value).toBe(0);
  });
});
