import { z } from 'zod';

/** Lowercase kebab-case slug. Used for ids, carrier folders, service ids. */
export const Slug = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'must be lowercase kebab-case');

/**
 * Evergreen slug: used in public URLs. Never contains digits, so phone model
 * years/numbers ("2026", "17") can never be hardcoded into a URL.
 */
export const EvergreenSlug = z
  .string()
  .regex(/^[a-z]+(?:-[a-z]+)*$/, 'evergreen slugs are lowercase letters and hyphens only (no years or model numbers)');

/** USD amount, non-negative, at most 2 decimal places. */
export const Money = z
  .number()
  .nonnegative()
  .finite()
  .refine((n) => Math.abs(Math.round(n * 100) - n * 100) < 1e-6, 'at most 2 decimal places');

export const Percent = z.number().min(0).max(100);

export const HttpsUrl = z.url({ protocol: /^https$/ });

/** Calendar date the figure was last checked against its source (YYYY-MM-DD, UTC). */
export const VerifiedAt = z.iso.date();

/**
 * Instant with an explicit timezone (Z or ±HH:MM). Local, offset-less
 * timestamps are rejected so "offer ends" is never ambiguous.
 */
export const OffsetDateTime = z.iso.datetime({ offset: true, local: false });

/**
 * Prices keyed by number of lines ("1".."12"). Values are the TOTAL monthly
 * price for that many lines, before autopay discounts, fees and taxes.
 */
export const RateByCount = z
  .record(z.string().regex(/^(?:[1-9]|1[0-2])$/, 'line-count keys are "1".."12"'), Money)
  .refine((r) => Object.keys(r).length > 0, 'at least one line count is required');

/** US state / DC two-letter codes. */
export const US_STATE_CODES = [
  'AL', 'AK', 'AZ', 'AR', 'CA', 'CO', 'CT', 'DE', 'DC', 'FL', 'GA', 'HI', 'ID', 'IL', 'IN', 'IA', 'KS',
  'KY', 'LA', 'ME', 'MD', 'MA', 'MI', 'MN', 'MS', 'MO', 'MT', 'NE', 'NV', 'NH', 'NJ', 'NM', 'NY', 'NC',
  'ND', 'OH', 'OK', 'OR', 'PA', 'RI', 'SC', 'SD', 'TN', 'TX', 'UT', 'VT', 'VA', 'WA', 'WV', 'WI', 'WY',
] as const;
export const UsStateCode = z.enum(US_STATE_CODES);
export type UsStateCode = z.infer<typeof UsStateCode>;

/**
 * Marks a record as a synthetic example fixture. Example records are never
 * shown as real offers, never eligible for Top Winner, and skipped by
 * check:freshness.
 */
export const ExampleFlag = z.literal(true).optional();
