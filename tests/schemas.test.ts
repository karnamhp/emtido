import { describe, expect, it } from 'vitest';
import { HouseholdInput, Phone, StateWirelessTaxes, StreamingPerk, StudySnapshot, WirelessPlan } from '../src/schemas';
import { fixturePerk, fixturePhone, fixturePlan, fixtureTaxes, readJson } from './helpers';

describe('fixtures validate against .strict() schemas', () => {
  it('wireless plan', () => expect(WirelessPlan.safeParse(fixturePlan()).success).toBe(true));
  it('phone', () => expect(Phone.safeParse(fixturePhone()).success).toBe(true));
  it('streaming perk', () => expect(StreamingPerk.safeParse(fixturePerk()).success).toBe(true));
  it('state taxes', () => expect(StateWirelessTaxes.safeParse(fixtureTaxes()).success).toBe(true));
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
});

describe('Phone rules', () => {
  it('rejects model years or numbers in the evergreen slug', () => {
    expect(Phone.safeParse({ ...fixturePhone(), slug: 'example-phone-17' }).success).toBe(false);
    expect(Phone.safeParse({ ...fixturePhone(), slug: 'example-phone-2026' }).success).toBe(false);
  });

  it('requires structured unlock_policy and trade_in_delivery', () => {
    const phone = fixturePhone();
    const promo = { ...phone.device_promos[0]! } as Record<string, unknown>;
    delete promo['unlock_policy'];
    expect(Phone.safeParse({ ...phone, device_promos: [promo] }).success).toBe(false);
    expect(
      Phone.safeParse({ ...phone, device_promos: [{ ...phone.device_promos[0]!, trade_in_delivery: 'later' }] }).success,
    ).toBe(false);
  });
});

describe('HouseholdInput', () => {
  it('rejects unknown keys', () => {
    expect(
      HouseholdInput.safeParse({ lines: 1, state: 'TX', autopay: 'ach', wanted_services: [], horizon_months: 24, phone: null, x: 1 })
        .success,
    ).toBe(false);
  });
});
