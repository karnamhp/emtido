/**
 * Freshness rules shared by client-runtime islands and the CI freshness check.
 * Pure functions: callers pass `now` (epoch ms). Islands pass Date.now() at
 * client runtime so a static build can never present an expired offer as live.
 */

const DAY_MS = 86_400_000;

/** Client badge: verified_at older than this shows an amber "re-verifying" badge. */
export const AMBER_AFTER_DAYS = 21;
/** Client ranking: verified_at older than this is excluded from Top Winner. */
export const EXCLUDE_FROM_TOP_WINNER_AFTER_DAYS = 45;
/** CI (check:freshness): fail when verified_at is older than this. */
export const CI_MAX_VERIFIED_AGE_DAYS = 30;
/** CI (check:freshness): fail when an offer ends within this many days (or already ended). */
export const CI_OFFER_LEAD_DAYS = 3;

export type FreshnessLevel = 'fresh' | 'amber' | 'stale';

/** verified_at is a YYYY-MM-DD date; interpreted as midnight UTC. */
export function verifiedAgeDays(verifiedAt: string, now: number): number {
  const t = Date.parse(`${verifiedAt}T00:00:00Z`);
  if (Number.isNaN(t)) throw new Error(`invalid verified_at: ${verifiedAt}`);
  return Math.floor((now - t) / DAY_MS);
}

export function freshnessLevel(verifiedAt: string, now: number): FreshnessLevel {
  const age = verifiedAgeDays(verifiedAt, now);
  if (age > EXCLUDE_FROM_TOP_WINNER_AFTER_DAYS) return 'stale';
  if (age > AMBER_AFTER_DAYS) return 'amber';
  return 'fresh';
}

/** True when the offer can no longer be signed up for: Date.now() > Date.parse(offer_ends_at). */
export function isOfferExpired(offerEndsAt: string | undefined, now: number): boolean {
  if (offerEndsAt === undefined) return false;
  const t = Date.parse(offerEndsAt);
  if (Number.isNaN(t)) throw new Error(`invalid offer_ends_at: ${offerEndsAt}`);
  return now > t;
}

export function isTopWinnerEligible(verifiedAt: string, now: number): boolean {
  return verifiedAgeDays(verifiedAt, now) <= EXCLUDE_FROM_TOP_WINNER_AFTER_DAYS;
}

/** CI rule: offer_ends_at <= today + CI_OFFER_LEAD_DAYS fails. */
export function ciOfferTooSoon(offerEndsAt: string | undefined, now: number): boolean {
  if (offerEndsAt === undefined) return false;
  return Date.parse(offerEndsAt) <= now + CI_OFFER_LEAD_DAYS * DAY_MS;
}

/** CI rule: verified_at older than CI_MAX_VERIFIED_AGE_DAYS fails. */
export function ciVerifiedTooOld(verifiedAt: string, now: number): boolean {
  return verifiedAgeDays(verifiedAt, now) > CI_MAX_VERIFIED_AGE_DAYS;
}
