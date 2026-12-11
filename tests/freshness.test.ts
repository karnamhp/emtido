import { describe, expect, it } from 'vitest';
import { ciOfferTooSoon, ciVerifiedTooOld, freshnessLevel, isOfferExpired, isTopWinnerEligible } from '../src/lib/freshness';

const now = Date.parse('2026-12-11T12:00:00Z');

describe('client-runtime freshness', () => {
  it('amber after 21 days, stale (excluded from Top Winner) after 45', () => {
    expect(freshnessLevel('2026-11-20', now)).toBe('fresh'); // 21d
    expect(freshnessLevel('2026-11-19', now)).toBe('amber'); // 22d
    expect(freshnessLevel('2026-10-27', now)).toBe('amber'); // 45d
    expect(freshnessLevel('2026-10-26', now)).toBe('stale'); // 46d
    expect(isTopWinnerEligible('2026-10-26', now)).toBe(false);
  });

  it('offer expiry is Date.now() > Date.parse(offer_ends_at), honoring the offset', () => {
    expect(isOfferExpired('2026-12-11T06:59:59-05:00', now)).toBe(true); // 11:59:59Z
    expect(isOfferExpired('2026-12-11T07:00:00-05:00', now)).toBe(false); // equal → not expired
    expect(isOfferExpired(undefined, now)).toBe(false);
  });
});

describe('CI freshness gate', () => {
  it('fails offers ending within 3 days and data older than 30 days', () => {
    expect(ciOfferTooSoon('2026-12-14T12:00:00Z', now)).toBe(true);
    expect(ciOfferTooSoon('2026-12-14T12:00:01Z', now)).toBe(false);
    expect(ciVerifiedTooOld('2026-11-11', now)).toBe(false); // 30d
    expect(ciVerifiedTooOld('2026-11-10', now)).toBe(true); // 31d
  });
});
