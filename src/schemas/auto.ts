/**
 * Schemas for the US Auto Buying & 5-Year True Cost X-Ray vertical (/us/auto/).
 *
 * Data files:
 *   data/us/auto/state-auto-rules.json     → StateAutoRules
 *   data/us/auto/state-energy-rates.json   → StateEnergyRates
 *   data/us/auto/vehicles/{id}.json        → AutoVehicle (id = file name)
 *
 * Every object schema is .strict(): unknown keys (commission, affiliate or
 * otherwise) fail validation. Never loosen a schema to make data fit.
 */
import { z } from 'zod';
import { ExampleFlag, HttpsUrl, Money, Percent, Slug, UsStateCode, VerifiedAt } from './common';

// ---------------------------------------------------------------------------
// State auto rules (sales/use tax, trade-in credit, doc fees, EV fees)
// ---------------------------------------------------------------------------

/**
 * How a state treats a trade-in when computing vehicle sales tax.
 *  - full:   tax is charged on (price - trade-in value)
 *  - none:   tax is charged on the full price; the trade-in gives no tax credit
 *  - capped: the trade-in reduces the taxable base, up to trade_in_credit_cap_usd
 */
export const TradeInCreditRule = z.enum(['full', 'none', 'capped']);

/**
 * How lease tax is collected.
 *  - monthly_payment:       tax on each monthly payment (and on cash cap-cost reduction at signing)
 *  - upfront_total_payments: tax on the sum of all base payments, due at signing
 *  - upfront_full_price:    tax on the vehicle's full taxable price, due at signing (a later buyout is not taxed again)
 * Absent means monthly_payment.
 */
export const LeaseTaxMethod = z.enum(['monthly_payment', 'upfront_total_payments', 'upfront_full_price']);

export const StateAutoRuleRow = z
  .object({
    /** Statewide motor-vehicle sales/use (or privilege/excise) tax, % of the taxable base. */
    state_vehicle_tax_pct: Percent,
    /** Average local (county/city) vehicle tax add-on, %. Users can override with an exact local rate. */
    avg_local_vehicle_tax_pct: Percent,
    /** Maximum vehicle sales tax in dollars (e.g. a statewide cap), or null when uncapped. */
    vehicle_tax_cap_usd: Money.nullable(),
    trade_in_credit: TradeInCreditRule,
    /** Required (non-null) when trade_in_credit is "capped"; null otherwise. */
    trade_in_credit_cap_usd: Money.nullable(),
    /** Statutory dealer documentation fee cap, or null when the state sets none. */
    doc_fee_cap_usd: Money.nullable(),
    /** Typical dealer doc fee observed in the state (used as a default and to flag outliers). */
    typical_doc_fee_usd: Money,
    /** Typical first-year title + registration + plate cost for a new passenger vehicle. */
    typical_title_reg_usd: Money,
    /** Extra annual registration surcharge for battery-electric vehicles. */
    ev_annual_fee_usd: Money,
    /** Extra annual registration surcharge for plug-in hybrids. */
    phev_annual_fee_usd: Money,
    /** Extra annual registration surcharge for non-plug-in hybrids. */
    hybrid_annual_fee_usd: Money,
    lease_tax_method: LeaseTaxMethod.optional(),
    /** Optional plain-language state tax/fee caveat. */
    special_tax_note: z.string().min(1).optional(),
    /** Optional row-level citation when it differs from the file-level source. */
    source_url: HttpsUrl.optional(),
  })
  .strict()
  .superRefine((row, ctx) => {
    if (row.trade_in_credit === 'capped' && row.trade_in_credit_cap_usd === null) {
      ctx.addIssue({
        code: 'custom',
        path: ['trade_in_credit_cap_usd'],
        message: 'trade_in_credit_cap_usd is required when trade_in_credit is "capped"',
      });
    }
    if (row.trade_in_credit !== 'capped' && row.trade_in_credit_cap_usd !== null) {
      ctx.addIssue({
        code: 'custom',
        path: ['trade_in_credit_cap_usd'],
        message: 'trade_in_credit_cap_usd must be null unless trade_in_credit is "capped"',
      });
    }
    if (row.state_vehicle_tax_pct + row.avg_local_vehicle_tax_pct > 100) {
      ctx.addIssue({ code: 'custom', path: ['avg_local_vehicle_tax_pct'], message: 'state + local vehicle tax exceeds 100%' });
    }
  });

export const StateAutoRules = z
  .object({
    schema_version: z.literal(1),
    example: ExampleFlag,
    source_url: HttpsUrl,
    verified_at: VerifiedAt,
    states: z.partialRecord(UsStateCode, StateAutoRuleRow),
  })
  .strict();

// ---------------------------------------------------------------------------
// State energy rates
// ---------------------------------------------------------------------------

/** Fuel prices can carry 3 decimals ($3.459), so they are not Money. */
const PricePerUnit = z.number().positive().finite().max(1000);

export const StateEnergyRateRow = z
  .object({
    gas_regular_usd_per_gallon: PricePerUnit,
    gas_premium_usd_per_gallon: PricePerUnit,
    diesel_usd_per_gallon: PricePerUnit.nullable().optional(),
    /** Average residential electricity price, cents per kWh. */
    home_electricity_cents_per_kwh: PricePerUnit,
    /** Typical public DC fast-charging price, cents per kWh. */
    public_dcfc_cents_per_kwh: PricePerUnit,
  })
  .strict();

export const StateEnergyRates = z
  .object({
    schema_version: z.literal(1),
    example: ExampleFlag,
    source_url: HttpsUrl,
    gas_source_url: HttpsUrl.optional(),
    verified_at: VerifiedAt,
    states: z.partialRecord(UsStateCode, StateEnergyRateRow),
  })
  .strict();

// ---------------------------------------------------------------------------
// Vehicles
// ---------------------------------------------------------------------------

export const AutoSegment = z.enum([
  'compact_car',
  'midsize_car',
  'full_size_car',
  'compact_suv',
  'midsize_suv',
  'full_size_suv',
  'minivan',
  'pickup',
  'sports_car',
]);

/** gas = internal combustion only; hybrid = non-plug-in hybrid; phev = plug-in hybrid; ev = battery-electric. */
export const AutoPowertrain = z.enum(['gas', 'hybrid', 'phev', 'ev']);

export const AutoFuelType = z.enum(['regular', 'premium', 'diesel', 'electric']);

export const RESIDUAL_YEAR_KEYS = ['1', '2', '3', '4', '5'] as const;
export const ResidualYearKey = z.enum(RESIDUAL_YEAR_KEYS);

/** Vehicle slug: allows permanent model numbers (model-3, rav4, f150, ev9) while rejecting 4-digit model years. */
export const VehicleSlug = Slug.refine(
  (s) => !/(?:^|-)(?:19|20|21)\d{2}(?:-|$)/.test(s),
  'vehicle ids must not contain 4-digit model years (keep URLs evergreen)',
);

export const AutoVehicle = z
  .object({
    schema_version: z.literal(1).optional(),
    /** Stable slug = file name (allows model numbers like model-3/f150; rejects 4-digit model years). */
    id: VehicleSlug,
    example: ExampleFlag,
    make: z.string().min(1).max(60),
    model: z.string().min(1).max(80),
    trim: z.string().min(1).max(80),
    /** Model year is data, never part of the id or a URL. */
    model_year: z.number().int().min(2000).max(2100),
    segment: AutoSegment,
    powertrain: AutoPowertrain,
    fuel_type: AutoFuelType,
    msrp_usd: Money,
    destination_fee_usd: Money,
    /** EPA combined MPG (gas-mode MPG for plug-in hybrids). Null for EVs. */
    epa_combined_mpg: z.number().positive().finite().max(200).nullable(),
    /** EPA combined consumption in kWh per 100 miles (electric mode for PHEVs). Null for gas and hybrids. */
    epa_kwh_per_100mi: z.number().positive().finite().max(100).nullable(),
    /** PHEVs only: share of miles expected on electricity (EPA utility-factor style). Null otherwise. */
    phev_electric_share_pct: Percent.nullable(),
    /** Optional battery pack capacity in kWh (EVs/PHEVs). */
    battery_kwh: z.number().positive().finite().max(300).nullable().optional(),
    /** Expected maintenance + repair cost for ownership years 1..5. */
    annual_maintenance_repair_usd: z.array(Money).length(5),
    /** Expected market value at the end of years 1..5, as % of MSRP. Must not increase year over year. */
    residual_value_pct_by_year: z.record(ResidualYearKey, Percent),
    /** Baseline annual full-coverage insurance premium (users can override). */
    annual_insurance_baseline_usd: Money,
    source_url: HttpsUrl,
    epa_source_url: HttpsUrl.optional(),
    verified_at: VerifiedAt,
  })
  .strict()
  .superRefine((v, ctx) => {
    const issue = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message });
    const mpgOk = v.epa_combined_mpg !== null && v.epa_combined_mpg > 0;
    const kwhOk = v.epa_kwh_per_100mi !== null && v.epa_kwh_per_100mi > 0;

    switch (v.powertrain) {
      case 'ev':
        if (!kwhOk) issue('epa_kwh_per_100mi', 'EVs require epa_kwh_per_100mi > 0');
        if (v.epa_combined_mpg !== null) issue('epa_combined_mpg', 'EVs must have epa_combined_mpg = null');
        if (v.fuel_type !== 'electric') issue('fuel_type', 'EVs must have fuel_type "electric"');
        break;
      case 'phev':
        if (!mpgOk) issue('epa_combined_mpg', 'PHEVs require epa_combined_mpg > 0 (gas mode)');
        if (!kwhOk) issue('epa_kwh_per_100mi', 'PHEVs require epa_kwh_per_100mi > 0 (electric mode)');
        if (v.fuel_type === 'electric') issue('fuel_type', 'PHEVs must name the gasoline grade they burn, not "electric"');
        break;
      case 'gas':
      case 'hybrid':
        if (!mpgOk) issue('epa_combined_mpg', 'gas and hybrid vehicles require epa_combined_mpg > 0');
        if (v.epa_kwh_per_100mi !== null) issue('epa_kwh_per_100mi', 'gas and hybrid vehicles must have epa_kwh_per_100mi = null');
        if (v.fuel_type === 'electric') issue('fuel_type', 'gas and hybrid vehicles cannot have fuel_type "electric"');
        break;
    }

    if (v.powertrain === 'phev' && v.phev_electric_share_pct === null) {
      issue('phev_electric_share_pct', 'PHEVs require phev_electric_share_pct');
    }
    if (v.powertrain !== 'phev' && v.phev_electric_share_pct !== null) {
      issue('phev_electric_share_pct', 'phev_electric_share_pct must be null unless powertrain is "phev"');
    }

    let prev = Number.POSITIVE_INFINITY;
    for (const k of RESIDUAL_YEAR_KEYS) {
      const pct = v.residual_value_pct_by_year[k];
      if (pct > prev) {
        issue('residual_value_pct_by_year', `residual value must not increase year over year (year ${k} > year ${Number(k) - 1})`);
        break;
      }
      prev = pct;
    }
  });

// ---------------------------------------------------------------------------
// Shareable URL state for every Auto X-Ray island (see src/state/auto.ts)
// ---------------------------------------------------------------------------

export const AcquisitionHorizonMonths = z.union([z.literal(36), z.literal(48), z.literal(60), z.literal(72)]);
const AprPct = z.number().min(0).max(40).finite();
const LoanTermMonths = z.number().int().min(1).max(96);

export const AutoXrayState = z
  .object({
    state: UsStateCode,
    // --- 5-year TCO ---
    vehicle_ids: z.array(VehicleSlug).max(4),
    annual_miles: z.number().int().min(0).max(100_000),
    ownership_years: z.number().int().min(1).max(5),
    home_charging_pct: Percent,
    charger_install_cost_usd: Money,
    ev_tax_credit_usd: Money,
    financing_apr_pct: AprPct,
    down_payment_pct: Percent,
    loan_term_months: LoanTermMonths,
    // --- Out-the-door ---
    vehicle_price_usd: Money,
    destination_fee_usd: Money,
    trade_in_value_usd: Money,
    trade_in_payoff_usd: Money,
    manufacturer_rebate_usd: Money,
    rebate_reduces_taxable_base: z.boolean(),
    /** Null = use the state's typical doc fee. */
    dealer_doc_fee_usd: Money.nullable(),
    dealer_addons_usd: Money,
    /** Null = use the state's typical title + registration. */
    title_reg_usd: Money.nullable(),
    /** Null = use the state's average local rate. */
    local_tax_override_pct: Percent.nullable(),
    // --- Cash vs finance vs promo APR vs lease ---
    horizon_months: AcquisitionHorizonMonths,
    down_payment_usd: Money,
    opportunity_cost_apr_pct: AprPct,
    promo_apr_pct: AprPct,
    cash_rebate_if_skipping_promo_usd: Money,
    msrp_usd: Money,
    lease_term_months: LoanTermMonths,
    lease_money_factor: z.number().min(0).max(0.01).finite(),
    lease_residual_pct_of_msrp: Percent,
    lease_annual_mileage_limit: z.number().int().min(0).max(100_000),
    lease_acquisition_fee_usd: Money,
    lease_disposition_fee_usd: Money,
    lease_excess_mileage_fee_per_mile: Money,
    expected_resale_value_at_horizon_usd: Money,
  })
  .strict();

export type TradeInCreditRule = z.infer<typeof TradeInCreditRule>;
export type LeaseTaxMethod = z.infer<typeof LeaseTaxMethod>;
export type StateAutoRuleRow = z.infer<typeof StateAutoRuleRow>;
export type StateAutoRules = z.infer<typeof StateAutoRules>;
export type StateEnergyRateRow = z.infer<typeof StateEnergyRateRow>;
export type StateEnergyRates = z.infer<typeof StateEnergyRates>;
export type AutoSegment = z.infer<typeof AutoSegment>;
export type AutoPowertrain = z.infer<typeof AutoPowertrain>;
export type AutoFuelType = z.infer<typeof AutoFuelType>;
export type ResidualYearKey = z.infer<typeof ResidualYearKey>;
export type AutoVehicle = z.infer<typeof AutoVehicle>;
export type AcquisitionHorizonMonths = z.infer<typeof AcquisitionHorizonMonths>;
export type AutoXrayState = z.infer<typeof AutoXrayState>;
