import { z } from 'zod';
import { EvergreenSlug, ExampleFlag, HttpsUrl, Money, OffsetDateTime, Slug, VerifiedAt } from './common';

export const UnlockPolicy = z
  .object({
    min_days_active: z.number().int().nonnegative(),
    requires_paid_off: z.boolean(),
    source_url: HttpsUrl,
    verified_at: VerifiedAt,
  })
  .strict();

export const DevicePromo = z
  .object({
    id: Slug,
    carrier: Slug,
    /** Plan ids (data/us/wireless-plans/{carrier}/{plan}.json) the promo requires. */
    eligible_plan_ids: z.array(Slug).min(1),
    requires_new_line: z.boolean(),
    requires_port_in: z.boolean(),
    requires_trade_in: z.boolean(),
    /** instant = lump-sum credit at purchase; monthly_credits = bill credits spread over credit_months. */
    trade_in_delivery: z.enum(['instant', 'monthly_credits']),
    total_credit: Money,
    credit_months: z.number().int().min(1).max(48),
    financing_months: z.number().int().min(1).max(48),
    down_payment: Money,
    /**
     * The carrier's full retail price for the phone when it differs from the unlocked MSRP
     * (e.g. AT&T sells Pixel 11 at $939.99 against Google's $899). The promo path finances and
     * taxes this price; the buy-unlocked path always uses unlocked_msrp. Omitted when equal.
     */
    retail_price: Money.optional(),
    /** Picks consumed per financed phone when this promo uses a plan's Pick budget (e.g. T-Mix). */
    pick_cost: z.number().int().min(1).max(12).optional(),
    offer_ends_at: OffsetDateTime.optional(),
    unlock_policy: UnlockPolicy,
    source_url: HttpsUrl,
    verified_at: VerifiedAt,
  })
  .strict()
  .refine((d) => d.trade_in_delivery === 'instant' || d.credit_months <= d.financing_months, {
    path: ['credit_months'],
    message: 'monthly bill credits cannot outlast the financing term',
  });

export const Phone = z
  .object({
    schema_version: z.literal(1),
    example: ExampleFlag,
    /** Evergreen URL slug: never includes model years or numbers. */
    slug: EvergreenSlug,
    maker: Slug,
    maker_name: z.string().min(1),
    /** Display name, may include generation numbers; never used in URLs. */
    model_name: z.string().min(1),
    unlocked_msrp: Money,
    source_url: HttpsUrl,
    verified_at: VerifiedAt,
    device_promos: z.array(DevicePromo),
  })
  .strict();

export type Phone = z.infer<typeof Phone>;
export type DevicePromo = z.infer<typeof DevicePromo>;
export type UnlockPolicy = z.infer<typeof UnlockPolicy>;
