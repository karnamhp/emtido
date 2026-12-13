/**
 * Bill-audit fixture format (tests/fixtures/bill-audits/*.json).
 *
 * Each fixture is one anonymized (or invented) monthly wireless bill, transcribed as
 * amounts only. The harness in bill-audits.test.ts prices the same household with the
 * engine and checks every line item against the bill. Differences the engine can't
 * model yet are recorded in `known_gaps`, so any change to them is deliberate.
 */
import { z } from 'zod';
import { AutopayChoice } from '../src/schemas/household';
import { Slug, UsStateCode } from '../src/schemas/common';

/** Signed dollars with at most 2 decimals (discounts and credits are negative, as on a bill). */
const Usd = z
  .number()
  .finite()
  .refine((n) => Math.round(n * 100) === Math.round(n * 1e6) / 1e4, 'at most 2 decimals');

export const BILL_FIELDS = ['plan_charges', 'autopay_discount', 'switch_discount', 'carrier_fees', 'taxes_and_911'] as const;
export type BillField = (typeof BILL_FIELDS)[number] | 'total_due';

export const BillAuditFixture = z
  .object({
    /** Required by the public-repo privacy rule, for invented and anonymized-real bills alike. */
    synthetic: z.literal(true),
    /** invented = made up for the test; anonymized = amounts copied from a real bill, identifiers removed. */
    origin: z.enum(['invented', 'anonymized']),
    description: z.string().min(1),
    /** Plan id under data/us/wireless-plans, or example-unlimited for the synthetic fixture plan. */
    plan_id: Slug,
    /**
     * Fields to replace on the stored plan before pricing, for a bill on older pricing than the
     * stored plan (e.g. a legacy monthly rate). The merged plan must still pass WirelessPlan.
     */
    plan_overrides: z.record(z.string(), z.unknown()).optional(),
    lines: z.number().int().min(1).max(12),
    /** State only: never a city, ZIP or address. */
    state: UsStateCode,
    autopay: AutopayChoice,
    is_port_in: z.boolean(),
    /** Sign-up date (passed to the engine as asOf), so promo and intro months line up with the bill. */
    signed_up_on: z.iso.date(),
    /** Which bill since sign-up (1 = first). Prefer a full month after any first-bill proration. */
    bill_month: z.number().int().min(1).max(60),
    /** Amounts as printed on the bill, service only (no device installments or credits). */
    line_items: z
      .object({
        plan_charges: Usd,
        autopay_discount: Usd.refine((n) => n <= 0, 'discounts are negative'),
        switch_discount: Usd.refine((n) => n <= 0, 'discounts are negative').default(0),
        carrier_fees: Usd,
        /** Every government tax and surcharge on the bill, summed (federal USF, state, local, 911). */
        taxes_and_911: Usd,
      })
      .strict(),
    total_due: Usd,
    /** Allowed difference in dollars on taxes_and_911, where the bill's local rate differs from the state average. */
    taxes_tolerance: z.number().nonnegative().max(50).default(0.01),
    /** Fields where the engine is known to differ from the bill, with the engine's value pinned. */
    known_gaps: z
      .array(
        z
          .object({
            field: z.enum([...BILL_FIELDS, 'total_due']),
            engine: Usd,
            reason: z.string().min(1),
          })
          .strict(),
      )
      .default([]),
  })
  .strict();

export type BillAuditFixture = z.infer<typeof BillAuditFixture>;
