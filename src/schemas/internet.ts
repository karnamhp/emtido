/**
 * Schemas for the US Home Internet 24-Month Cost X-Ray vertical (/us/internet/).
 *
 * Data files (planned):
 *   data/us/internet-plans/{provider}/{plan}.json → InternetPlan (id = file name, provider = folder)
 *
 * Every object schema is .strict(): unknown keys (commission, affiliate or
 * otherwise) fail validation. Never loosen a schema to make data fit.
 *
 * Price conventions (the engine relies on these):
 *  - intro_monthly_usd and standard_monthly_usd are the advertised monthly
 *    service prices BEFORE AutoPay and bundle discounts, equipment, fees and
 *    taxes (the same convention as wireless plans).
 *  - The AutoPay and wireless bundle discounts are monthly dollar amounts that
 *    apply in every month, intro months included.
 *  - est_monthly_fees_usd is every recurring monthly charge not in the
 *    advertised price (broadband/network fees, plus estimated taxes when
 *    taxes_included is false). It is never discounted.
 *  - A data cap's paid options use 0 to mean "not offered": a plan whose
 *    unlimited data is free has data_cap_gb = null.
 */
import { z } from 'zod';
import { ExampleFlag, HttpsUrl, Money, Slug, VerifiedAt } from './common';
import { AutopayChoice } from './household';

// ---------------------------------------------------------------------------
// Enums
// ---------------------------------------------------------------------------

export const INTERNET_TECHNOLOGIES = ['fiber', 'cable', 'fixed_wireless_5g', 'satellite'] as const;
export const InternetTechnology = z.enum(INTERNET_TECHNOLOGIES);

/** Wireless carriers whose customers can get a home internet bundle discount. */
export const INTERNET_BUNDLE_CARRIERS = ['att', 'verizon', 'tmobile'] as const;
export const InternetBundleCarrier = z.enum(INTERNET_BUNDLE_CARRIERS);

/** Comparison horizon in months. The page headline uses 24. */
export const InternetHorizonMonths = z.union([z.literal(12), z.literal(24), z.literal(36)]);

/** Promo/lock/intro lengths: whole months, 1..120. */
const PromoMonths = z.number().int().min(1).max(120);

// ---------------------------------------------------------------------------
// Plans
// ---------------------------------------------------------------------------

export const InternetPlan = z
  .object({
    schema_version: z.literal(1),
    example: ExampleFlag,
    /** Plan id = file name. */
    id: Slug,
    /** Provider slug = folder name. */
    provider: Slug,
    provider_name: z.string().min(1),
    plan_name: z.string().min(1),
    technology: InternetTechnology,
    /** Advertised typical download speed (Mbps), as on the FCC broadband label. */
    download_mbps: z.number().positive(),
    upload_mbps: z.number().positive(),

    // --- Price ---
    /** Monthly price after any intro period (before discounts, equipment, fees and taxes). */
    standard_monthly_usd: Money,
    /** Monthly price during the intro period. Set together with intro_months, or both null. */
    intro_monthly_usd: Money.nullable(),
    /** Number of months (from sign-up) billed at intro_monthly_usd. */
    intro_months: PromoMonths.nullable(),
    /**
     * Months (from sign-up) during which the provider guarantees the price will
     * not rise. Informational: the engine never invents a price increase after
     * the lock ends; it flags the month so the UI can say so.
     */
    price_lock_months: PromoMonths.nullable(),

    // --- Discounts ---
    /** Monthly AutoPay discount by payment method (0 where that method earns none). */
    autopay_discount_ach_usd: Money,
    autopay_discount_debit_usd: Money,
    autopay_discount_credit_usd: Money,
    /** Monthly discount for customers of wireless_bundle_carrier. 0 when there is no bundle. */
    wireless_bundle_discount_usd: Money,
    /** Required (non-null) when wireless_bundle_discount_usd > 0; null otherwise. */
    wireless_bundle_carrier: InternetBundleCarrier.nullable(),
    /** When false, wireless_bundle_discount_usd does not stack during intro_months (e.g. AT&T Fiber). Defaults to true. */
    bundle_stacks_with_intro: z.boolean().optional(),

    // --- Equipment ---
    /** Monthly modem/gateway rental. 0 when equipment is included at no charge. */
    gateway_rental_monthly_usd: Money,
    /** True when the provider lets a customer use their own router/modem instead of renting. */
    can_byo_router: z.boolean(),

    // --- Data ---
    /** Monthly data cap in GB, or null for unlimited data. */
    data_cap_gb: z.number().positive().nullable(),
    /** Monthly price of an unlimited-data add-on (0 = not offered). Must be 0 when data_cap_gb is null. */
    unlimited_data_addon_usd: Money,
    /** Overage charge per 50 GB block over the cap (0 = no overage charge offered). Must be 0 when data_cap_gb is null. */
    overage_fee_per_50gb_usd: Money,

    // --- One-time and contract ---
    /** One-time activation and/or installation fee. */
    activation_install_fee_usd: Money,
    /** Required equipment bought up front (e.g. a satellite dish kit). */
    hardware_purchase_usd: Money,
    /** Term commitment in months. 0 = no contract. */
    contract_months: z.number().int().min(0).max(60),
    /** Full early termination fee, charged when leaving in month 0. Must be 0 when contract_months is 0. */
    early_termination_fee_usd: Money,

    // --- Taxes and fees ---
    /** True when the advertised price already includes taxes. */
    taxes_included: z.boolean(),
    /** Estimated recurring monthly fees (and taxes when not included) on top of the advertised price. */
    est_monthly_fees_usd: Money,

    // --- Provenance ---
    source_url: HttpsUrl,
    /** The FCC broadband facts label, or null if gated behind an address lookup. */
    fcc_label_url: HttpsUrl.nullable(),
    verified_at: VerifiedAt,
    notes: z.string().optional(),
  })
  .strict()
  .superRefine((p, ctx) => {
    const issue = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message });

    if ((p.intro_monthly_usd === null) !== (p.intro_months === null)) {
      issue('intro_months', 'intro_monthly_usd and intro_months must both be set or both be null');
    }
    if (p.intro_monthly_usd !== null && p.intro_monthly_usd > p.standard_monthly_usd) {
      issue('intro_monthly_usd', 'intro_monthly_usd must not exceed standard_monthly_usd');
    }

    for (const key of ['autopay_discount_ach_usd', 'autopay_discount_debit_usd', 'autopay_discount_credit_usd'] as const) {
      if (p[key] > p.standard_monthly_usd) issue(key, `${key} must not exceed standard_monthly_usd`);
    }

    if (p.wireless_bundle_discount_usd > 0 && p.wireless_bundle_carrier === null) {
      issue('wireless_bundle_carrier', 'wireless_bundle_carrier is required when wireless_bundle_discount_usd > 0');
    }
    if (p.wireless_bundle_discount_usd === 0 && p.wireless_bundle_carrier !== null) {
      issue('wireless_bundle_carrier', 'wireless_bundle_carrier must be null when wireless_bundle_discount_usd is 0');
    }

    if (p.data_cap_gb === null) {
      if (p.unlimited_data_addon_usd !== 0) issue('unlimited_data_addon_usd', 'must be 0 when data_cap_gb is null (data is already unlimited)');
      if (p.overage_fee_per_50gb_usd !== 0) issue('overage_fee_per_50gb_usd', 'must be 0 when data_cap_gb is null (data is already unlimited)');
    }

    if (p.contract_months === 0 && p.early_termination_fee_usd !== 0) {
      issue('early_termination_fee_usd', 'early_termination_fee_usd must be 0 when contract_months is 0');
    }
  });

// ---------------------------------------------------------------------------
// Shareable URL state for the Internet X-Ray (see src/state/internet.ts)
// ---------------------------------------------------------------------------

export const InternetHouseholdState = z
  .object({
    horizon_months: InternetHorizonMonths,
    /** Reuses the household AutoPay choice so ?ap= means the same thing on every page. */
    autopay: AutopayChoice,
    /** The household's wireless carrier, or null for none / another carrier. Unlocks matching bundle discounts. */
    current_wireless_carrier: InternetBundleCarrier.nullable(),
    /** True when the household will use its own router (where the provider allows it). */
    byo_router: z.boolean(),
    /** One-time cost of the household's own router, counted only when byo_router applies. */
    byo_router_cost_usd: Money,
    /** Typical monthly data use in GB (compared against data caps). */
    monthly_data_gb: z.number().min(0).max(100_000),
    /** Hide plans slower than this download speed (Mbps). 0 = no minimum. */
    min_download_mbps: z.number().min(0).max(100_000),
    /** Technologies to include. Empty = all technologies. */
    technology_filter: z
      .array(InternetTechnology)
      .max(INTERNET_TECHNOLOGIES.length)
      .refine((xs) => new Set(xs).size === xs.length, 'technology_filter must not repeat a technology'),
  })
  .strict();

export type InternetTechnology = z.infer<typeof InternetTechnology>;
export type InternetBundleCarrier = z.infer<typeof InternetBundleCarrier>;
export type InternetHorizonMonths = z.infer<typeof InternetHorizonMonths>;
export type InternetPlan = z.infer<typeof InternetPlan>;
export type InternetHouseholdState = z.infer<typeof InternetHouseholdState>;
