import { describe, expect, it } from 'vitest';
import { compareFreePhoneTrap, rankPlans } from '../src/engines/wireless-tco';
import {
  deterministicPlanSummary,
  formatFreePhoneMarkdownReceipt,
  formatPlansMarkdownReceipt,
} from '../src/lib/markdown-receipt';
import { DEFAULT_HOUSEHOLD } from '../src/state/household';
import { fixturePhone, fixturePlan, fixtureTaxes } from './helpers';

describe('Markdown receipts & deterministic plan summaries', () => {
  const asOf = Date.parse('2026-12-12T12:00:00Z');
  const taxes = fixtureTaxes().states['TX']!;

  it('formats a plans Markdown receipt with current service-only savings baseline', () => {
    const base = fixturePlan();
    const mvno = {
      ...base,
      id: 'mvno-flat',
      carrier: 'mvno',
      carrier_name: 'MVNO Co',
      plan_name: 'Flat Unlimited',
      host_network: 'verizon' as const,
      taxes_included: true,
      fees_included: true,
      carrier_monthly_fee_per_line: 0,
      monthly_rate_by_count: { '1': 30, '2': 60, '3': 90, '4': 120 },
      standard_monthly_rate_by_count: { '1': 30, '2': 60, '3': 90, '4': 120 },
      intro_monthly_rate_by_count: { '1': 30, '2': 60, '3': 90, '4': 120 },
    };
    const postpaid = {
      ...base,
      id: 'big-postpaid',
      carrier: 'big',
      carrier_name: 'Big Carrier',
      plan_name: 'Premium',
      host_network: 'verizon' as const,
      monthly_rate_by_count: { '1': 85, '2': 150, '3': 195, '4': 220 },
      standard_monthly_rate_by_count: { '1': 85, '2': 150, '3': 195, '4': 220 },
      intro_monthly_rate_by_count: { '1': 85, '2': 150, '3': 195, '4': 220 },
    };
    const household = {
      ...DEFAULT_HOUSEHOLD,
      lines: 2,
      horizon_months: 24,
      current_bill: 190,
      current_device_installments: 40,
    };
    const ranked = rankPlans([postpaid, mvno], { household, taxes, perkCatalog: {}, asOf, phone: null });
    const plansById = { [mvno.id]: mvno, [postpaid.id]: postpaid };

    const md = formatPlansMarkdownReceipt({
      ranked,
      plansById,
      household,
      asOf,
      shareUrl: 'https://emtido.com/us/wireless/?cb=190&cdi=40&utm_source=share&utm_medium=receipt',
    });

    expect(md).toContain('### US Wireless 24-Month Total Cost Breakdown');
    expect(md).toContain('$150.00/mo service-only');
    expect(md).toContain('| 1 | MVNO Co Flat Unlimited (Verizon) |');
    expect(md).toContain('Savings vs. Current');
    expect(md).toContain('utm_source=share&utm_medium=receipt');

    const summary = deterministicPlanSummary(mvno, ranked[0]!, household);
    expect(summary).toContain('MVNO Co Flat Unlimited (Verizon network)');
    expect(summary).toContain('Saves');
  });

  it('formats a Free Phone Trap Markdown receipt with dual-row Leave vs Stay columns', () => {
    const base = fixturePlan();
    const postpaid = {
      ...base,
      id: 'big-tier',
      carrier: 'big',
      carrier_name: 'Big Carrier',
      plan_name: 'Top Tier',
      monthly_rate_by_count: { '1': 80, '2': 140, '3': 180, '4': 200 },
      standard_monthly_rate_by_count: { '1': 80, '2': 140, '3': 180, '4': 200 },
      intro_monthly_rate_by_count: { '1': 80, '2': 140, '3': 180, '4': 200 },
    };
    const mvno = {
      ...base,
      id: 'mvno-lite',
      carrier: 'mvno',
      carrier_name: 'MVNO Co',
      plan_name: 'Lite',
      taxes_included: true,
      fees_included: true,
      carrier_monthly_fee_per_line: 0,
      monthly_rate_by_count: { '1': 25, '2': 50, '3': 75, '4': 100 },
      standard_monthly_rate_by_count: { '1': 25, '2': 50, '3': 75, '4': 100 },
      intro_monthly_rate_by_count: { '1': 25, '2': 50, '3': 75, '4': 100 },
    };
    const basePhone = fixturePhone();
    const promo = {
      ...basePhone.device_promos[0]!,
      id: 'free-flagship',
      carrier: 'big',
      eligible_plan_ids: ['big-tier'],
      total_credit: 800,
      credit_months: 36,
      financing_months: 36,
      offer_ends_at: '2027-01-31T23:59:59-05:00',
    };
    const phone = { ...basePhone, unlocked_msrp: 1000, device_promos: [promo] };
    const household = {
      ...DEFAULT_HOUSEHOLD,
      lines: 1,
      horizon_months: 24,
      phone: phone.slug,
      old_phone_resale_value: 350,
    };
    const comparisons = compareFreePhoneTrap([postpaid, mvno], phone, {
      household,
      taxes,
      perkCatalog: {},
      asOf,
    });
    const md = formatFreePhoneMarkdownReceipt({
      phone,
      comparisons,
      plansById: { [postpaid.id]: postpaid, [mvno.id]: mvno },
      household,
      asOf,
    });

    expect(md).toContain('### "Free Phone Trap" Audit:');
    expect(md).toContain('$350.00/phone');
    expect(md).toContain('Carrier Leave @ Mo 24');
    expect(md).toContain('Stay Full Term');
    expect(md).toContain('(36 mo)');
    expect(md).toContain('never double-counted');
  });
});
