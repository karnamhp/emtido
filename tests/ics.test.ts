import { describe, expect, it } from 'vitest';
import { reminderEvents } from '../src/components/calculators/AddToCalendar';
import { REMINDER_LEAD_DAYS, addMonthsUtc, escapeText, foldLine, generateIcs, subtractDaysUtc } from '../src/components/calculators/ics';
import { computeTco } from '../src/engines/wireless-tco';
import { DEFAULT_HOUSEHOLD } from '../src/state/household';
import { fixturePhone, fixturePlan, fixtureTaxes } from './helpers';

describe('.ics generator', () => {
  const stamp = Date.parse('2026-12-11T12:00:00Z');

  it('produces deterministic RFC 5545 output with CRLF', () => {
    const ics = generateIcs(
      [{ uid: 'intro-end-x', summary: 'Intro ends; check, bill', description: 'line1\nline2', date: Date.parse('2027-12-11T00:00:00Z') }],
      stamp,
    );
    expect(ics).toContain('BEGIN:VCALENDAR\r\n');
    expect(ics).toContain('DTSTART;VALUE=DATE:20271211\r\n');
    expect(ics).toContain('DTEND;VALUE=DATE:20271212\r\n');
    expect(ics).toContain('DTSTAMP:20261211T120000Z\r\n');
    expect(ics).toContain('SUMMARY:Intro ends\\; check\\, bill\r\n');
    expect(ics).toContain('DESCRIPTION:line1\\nline2\r\n');
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
  });

  it('escapes and folds', () => {
    expect(escapeText('a\\b')).toBe('a\\\\b');
    const folded = foldLine('X'.repeat(160));
    expect(folded.split('\r\n ').map((l) => l.length)).toEqual([75, 74, 11]);
  });

  it('adds calendar months with month-end clamping and subtracts lead days cleanly', () => {
    expect(new Date(addMonthsUtc(Date.parse('2027-01-31T00:00:00Z'), 1)).toISOString().slice(0, 10)).toBe('2027-02-28');
    const target = Date.parse('2027-06-15T00:00:00Z');
    expect(new Date(subtractDaysUtc(target, REMINDER_LEAD_DAYS)).toISOString().slice(0, 10)).toBe('2027-05-16');
    // Clamps to floor when lead time would precede signup
    const floor = Date.parse('2027-06-01T00:00:00Z');
    expect(subtractDaysUtc(target, 30, floor)).toBe(floor);
  });

  it('schedules intro cliff, prepay renewal, device credit term (-30d), and unlock reminders with ics URL', () => {
    const signupAt = Date.parse('2026-12-12T00:00:00Z');
    const basePlan = fixturePlan();
    const plan = {
      ...basePlan,
      id: 'promo-plan',
      intro_months: 6,
      intro_monthly_rate_by_count: { '1': 30, '2': 50, '3': 70, '4': 90 },
      standard_monthly_rate_by_count: { '1': 50, '2': 90, '3': 120, '4': 150 },
      prepay_schedules: [
        { term_months: 3, total_by_count: { '1': 45, '2': 90, '3': 135, '4': 180 }, first_term_only: true },
      ],
    };
    const basePhone = fixturePhone();
    const promo = {
      ...basePhone.device_promos[0]!,
      id: 'big-promo',
      carrier: plan.carrier,
      eligible_plan_ids: [plan.id],
      credit_months: 36,
      financing_months: 36,
      trade_in_delivery: 'monthly_credits' as const,
      offer_ends_at: '2027-01-31T23:59:59-05:00',
      unlock_policy: {
        min_days_active: 60,
        requires_paid_off: true,
        source_url: 'https://carrier.example/unlock',
        verified_at: '2026-12-12',
      },
    };
    const phone = { ...basePhone, device_promos: [promo] };
    const result = computeTco(plan, {
      household: { ...DEFAULT_HOUSEHOLD, phone: phone.slug, horizon_months: 24 },
      taxes: fixtureTaxes().states['TX']!,
      perkCatalog: {},
      asOf: signupAt,
      phone,
    });

    const reminderUrl = 'https://emtido.com/us/wireless/?l=2&utm_source=ics&utm_medium=reminder';
    const events = reminderEvents(plan, result, signupAt, { promo, reminderUrl });
    const byUid = Object.fromEntries(events.map((e) => [e.uid, e]));

    // Intro ends 2027-06-12 -> 30d earlier = 2027-05-13
    expect(new Date(byUid['intro-end-promo-plan']!.date).toISOString().slice(0, 10)).toBe('2027-05-13');
    // 3-mo prepay renews 2027-03-12 -> 30d earlier = 2027-02-10
    expect(new Date(byUid['prepay-renew-promo-plan-3m']!.date).toISOString().slice(0, 10)).toBe('2027-02-10');
    // 36-mo device credits end 2029-12-12 -> 30d earlier = 2029-11-12
    expect(new Date(byUid[`device-credits-end-promo-plan-${phone.slug}-big-promo`]!.date).toISOString().slice(0, 10)).toBe('2029-11-12');
    // Unlock window with requires_paid_off=true over 36 mo = signup + max(60, 36*30)d = 2029-11-26
    expect(new Date(byUid[`unlock-promo-plan-${phone.slug}`]!.date).toISOString().slice(0, 10)).toBe('2029-11-26');
    // Every event carries the utm_source=ics&utm_medium=reminder receipt URL
    for (const ev of events) {
      expect(ev.url).toBe(reminderUrl);
      expect(ev.description).toContain(reminderUrl);
    }
  });
});
