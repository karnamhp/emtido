import { z } from 'zod';
import { ExampleFlag, HttpsUrl, Money, OffsetDateTime, RateByCount, Slug, VerifiedAt } from './common';

export const MAX_PLANS = 24;
export const MAX_CARRIERS = 10;
/** pick options + paid add-ons per plan; 2^9 = 512 solver states. */
export const MAX_PERK_DECISIONS = 9;

export const HostNetwork = z.enum(['att', 'tmobile', 'verizon', 'multi_network']);

/** Unlimited or a numeric GB allowance (0 = none). */
const GbAllowance = z.union([z.number().nonnegative().finite(), z.literal('unlimited')]);

export const AutopayDiscountPerLine = z
  .object({
    ach: Money,
    debit: Money,
    credit: Money,
  })
  .strict();

export const PrepaySchedule = z
  .object({
    term_months: z.number().int().min(2).max(36),
    /** Total price for the whole term, keyed by line count. */
    total_by_count: RateByCount,
    /** True when the prepay price only applies to the first term. */
    first_term_only: z.boolean(),
  })
  .strict();

const PerkScope = z.enum(['household', 'per_line']);

export const IncludedPerk = z
  .object({
    mode: z.literal('included'),
    service_id: Slug,
    perk_scope: PerkScope,
    min_lines: z.number().int().min(1).max(12).optional(),
  })
  .strict();

export const PaidAddonPerk = z
  .object({
    mode: z.literal('paid_addon'),
    service_id: Slug,
    perk_scope: PerkScope,
    /** Add-on price per month (per line when perk_scope is per_line). */
    price_per_month: Money,
  })
  .strict();

export const PickBudgetPerk = z
  .object({
    mode: z.literal('pick_budget'),
    /** Picks granted per scope unit (fallback when picks_budget_by_count omits the line count). */
    picks_budget: z.number().int().min(1).max(12),
    picks_budget_scope: PerkScope,
    /** Optional exact account-level Pick budgets by line count (e.g. T-Mix non-linear 4-line budgets). */
    picks_budget_by_count: z
      .record(z.string().regex(/^(?:[1-9]|1[0-2])$/, 'line-count keys are "1".."12"'), z.number().int().min(0).max(24))
      .optional(),
    perk_scope: PerkScope,
    options: z
      .array(
        z
          .object({
            service_id: Slug,
            pick_cost: z.number().int().min(1).max(4),
          })
          .strict(),
      )
      .min(1),
  })
  .strict();

export const Perk = z.discriminatedUnion('mode', [IncludedPerk, PaidAddonPerk, PickBudgetPerk]);

export const WirelessPlan = z
  .object({
    schema_version: z.literal(1),
    example: ExampleFlag,
    id: Slug,
    carrier: Slug,
    carrier_name: z.string().min(1),
    plan_name: z.string().min(1),
    plan_type: z.enum(['postpaid', 'prepaid']),
    host_network: HostNetwork,

    source_url: HttpsUrl,
    fcc_label_url: HttpsUrl,
    verified_at: VerifiedAt,

    lines: z.object({ min: z.number().int().min(1), max: z.number().int().max(12) }).strict(),
    requires_port_in: z.boolean(),

    /** Advertised monthly price available to new customers now (total by line count). */
    monthly_rate_by_count: RateByCount,
    /** Price after any promo/intro period ends. Required whenever a promo exists. */
    standard_monthly_rate_by_count: RateByCount.optional(),
    /** When the advertised offer stops being available to sign up for. */
    offer_ends_at: OffsetDateTime.optional(),
    /** Length of introductory pricing after sign-up (independent of offer_ends_at). */
    intro_months: z.number().int().min(1).max(60).optional(),
    intro_monthly_rate_by_count: RateByCount.optional(),

    taxes_included: z.boolean(),
    fees_included: z.boolean(),
    carrier_monthly_fee_per_line: Money,
    activation_fee_per_line: Money,
    autopay_discount_per_line: AutopayDiscountPerLine,
    /** Whether autopay_discount_per_line applies per line (Big 3) or once per account (Cricket, Metro). */
    autopay_discount_scope: z.enum(['per_line', 'per_account']).default('per_line'),
    /**
     * Monthly discount per line for households that switch carriers (port in a number), for as
     * long as the line stays active (e.g. Verizon's $15/mo Switch discount). Omitted when none.
     */
    port_in_discount_per_line: Money.optional(),
    prepay_schedules: z.array(PrepaySchedule),

    high_speed_data_gb: GbAllowance,
    priority_data_gb: GbAllowance,
    hotspot_high_speed_gb: GbAllowance,
    /** Hotspot speed after high-speed allowance; null when hotspot stops entirely. */
    hotspot_throttled_kbps: z.number().int().nonnegative().nullable(),

    perks: z.array(Perk),
  })
  .strict()
  .superRefine((p, ctx) => {
    const hasPromo =
      p.offer_ends_at !== undefined || p.intro_months !== undefined || p.intro_monthly_rate_by_count !== undefined;
    if (hasPromo && p.standard_monthly_rate_by_count === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['standard_monthly_rate_by_count'],
        message: 'standard_monthly_rate_by_count is required whenever a plan promo exists',
      });
    }
    if ((p.intro_months === undefined) !== (p.intro_monthly_rate_by_count === undefined)) {
      ctx.addIssue({
        code: 'custom',
        path: ['intro_months'],
        message: 'intro_months and intro_monthly_rate_by_count must be provided together',
      });
    }
    if (p.lines.min > p.lines.max) {
      ctx.addIssue({ code: 'custom', path: ['lines'], message: 'lines.min must be <= lines.max' });
    }
    const rateTables = {
      monthly_rate_by_count: p.monthly_rate_by_count,
      standard_monthly_rate_by_count: p.standard_monthly_rate_by_count,
      intro_monthly_rate_by_count: p.intro_monthly_rate_by_count,
    };
    for (const [key, table] of Object.entries(rateTables)) {
      if (!table) continue;
      for (let n = p.lines.min; n <= p.lines.max; n++) {
        if (table[String(n)] === undefined) {
          ctx.addIssue({ code: 'custom', path: [key, String(n)], message: `missing price for ${n} line(s)` });
        }
      }
    }
    // A first-term (new-customer) schedule may price only some line counts, e.g. Mint's
    // single-line 12-month $180 offer. Renewal schedules, taken together, must price every
    // line count, so the engine always has a renewal price after the first term.
    const renewals = p.prepay_schedules.filter((s) => !s.first_term_only);
    if (renewals.length > 0) {
      for (let n = p.lines.min; n <= p.lines.max; n++) {
        if (!renewals.some((s) => s.total_by_count[String(n)] !== undefined)) {
          ctx.addIssue({
            code: 'custom',
            path: ['prepay_schedules'],
            message: `no renewal prepay price for ${n} line(s)`,
          });
        }
      }
    }
    if (p.fees_included && p.carrier_monthly_fee_per_line !== 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['carrier_monthly_fee_per_line'],
        message: 'must be 0 when fees_included is true',
      });
    }
    const decisions = p.perks.reduce(
      (n, perk) => n + (perk.mode === 'pick_budget' ? perk.options.length : perk.mode === 'paid_addon' ? 1 : 0),
      0,
    );
    if (decisions > MAX_PERK_DECISIONS) {
      ctx.addIssue({
        code: 'custom',
        path: ['perks'],
        message: `at most ${MAX_PERK_DECISIONS} pick options + paid add-ons (512-state solver bound)`,
      });
    }
  });

export type WirelessPlan = z.infer<typeof WirelessPlan>;
export type Perk = z.infer<typeof Perk>;
export type PrepaySchedule = z.infer<typeof PrepaySchedule>;
export type AutopayMethod = keyof z.infer<typeof AutopayDiscountPerLine>;
