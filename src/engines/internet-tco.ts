/**
 * Home internet true-cost engine for the US Home Internet 24-Month Cost X-Ray
 * vertical (/us/internet/).
 *
 *   computeInternetPlanTco  Month-by-month cost of one plan over 12, 24 or 36 months
 *   rankInternetPlans       Filter by speed and technology, cheapest total first
 *   earlyExitCostAtMonth    Pro-rated early termination fee after k months
 *
 * PURE and DETERMINISTIC: no I/O, no Date.now(), no randomness, no network, no
 * AI, no globals. The same inputs always produce identical outputs. Money
 * flows are integer cents and are converted to dollars only at the boundary.
 *
 * Every price, fee, discount and data cap arrives as a typed argument. Nothing
 * here hardcodes a provider's price.
 *
 * This module MUST NOT import anything from affiliates/** (enforced by ESLint
 * and tests/ranking-invariance.test.ts).
 */
import type { AutopayChoice } from '../schemas/household';
import type {
  InternetBundleCarrier,
  InternetHorizonMonths,
  InternetHouseholdState,
  InternetPlan,
  InternetTechnology,
} from '../schemas/internet';

export const INTERNET_ENGINE_VERSION = '0.1.0';

/** Engine input: the same shape as the shareable URL state. */
export type InternetTcoInput = InternetHouseholdState;

// ---------------------------------------------------------------------------
// Money helpers (integer cents)
// ---------------------------------------------------------------------------

/** Round half away from zero (Math.round rounds -0.5 toward +∞). */
const roundHalfAway = (x: number): number => (x < 0 ? -Math.round(-x) : Math.round(x));
const toCents = (usd: number): number => roundHalfAway(usd * 100);
const toUsd = (cents: number): number => cents / 100 + 0; // `+ 0` normalizes -0 to 0
const sum = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0);

function assertMoney(name: string, v: number): void {
  if (!Number.isFinite(v) || v < 0) throw new RangeError(`${name} must be a finite number >= 0 (got ${v})`);
}
function assertRange(name: string, v: number, min: number, max: number): void {
  if (!Number.isFinite(v) || v < min || v > max) throw new RangeError(`${name} must be between ${min} and ${max} (got ${v})`);
}
function assertInt(name: string, v: number, min: number, max: number): void {
  if (!Number.isInteger(v) || v < min || v > max) throw new RangeError(`${name} must be an integer between ${min} and ${max} (got ${v})`);
}

const HORIZONS: readonly InternetHorizonMonths[] = [12, 24, 36];
const AUTOPAY_CHOICES: readonly AutopayChoice[] = ['none', 'ach', 'debit', 'credit'];
const BUNDLE_CARRIERS: readonly InternetBundleCarrier[] = ['att', 'verizon', 'tmobile'];
const TECHNOLOGIES: readonly InternetTechnology[] = ['fiber', 'cable', 'fixed_wireless_5g', 'satellite'];

const AUTOPAY_FIELD = {
  ach: 'autopay_discount_ach_usd',
  debit: 'autopay_discount_debit_usd',
  credit: 'autopay_discount_credit_usd',
} as const satisfies Record<Exclude<AutopayChoice, 'none'>, keyof InternetPlan>;

/** Overage is billed in blocks of this many GB. */
export const OVERAGE_BLOCK_GB = 50;

// ---------------------------------------------------------------------------
// Result types
// ---------------------------------------------------------------------------

export interface InternetMonth {
  /** 1-based month of service. */
  month: number;
  /** True while the intro price applies. */
  is_intro: boolean;
  /** List service price this month (intro or standard), before discounts. */
  service_usd: number;
  /** AutoPay discount taken off service_usd (>= 0). */
  autopay_discount_usd: number;
  /** Wireless bundle discount taken off service_usd (>= 0). */
  bundle_discount_usd: number;
  equipment_rental_usd: number;
  /** Unlimited add-on or overage blocks, whichever is cheaper (0 when under the cap or uncapped). */
  data_cap_usd: number;
  /** est_monthly_fees_usd (recurring fees, and estimated taxes when not included). */
  fees_usd: number;
  /** Activation/install fee, required hardware and the household's own router (month 1 only). */
  one_time_usd: number;
  total_usd: number;
  cumulative_usd: number;
}

export interface InternetTcoBreakdown {
  service_usd: number;
  autopay_discount_usd: number;
  bundle_discount_usd: number;
  equipment_rental_usd: number;
  byo_router_usd: number;
  data_cap_usd: number;
  fees_usd: number;
  activation_install_usd: number;
  hardware_purchase_usd: number;
  total_usd: number;
}

/**
 *  - rent:          the household rents the provider's gateway
 *  - byo:           the household uses its own router (provider allows it); no rental, one-time router cost
 *  - rent_required: the household wanted its own router, but the provider requires its rental
 *  - included:      the gateway costs nothing, so no rental and no router purchase is counted
 */
export type InternetEquipmentMode = 'rent' | 'byo' | 'rent_required' | 'included';

export interface InternetEquipment {
  mode: InternetEquipmentMode;
  /** Rental charged each month under this mode. */
  monthly_rental_usd: number;
  /** One-time router cost charged in month 1 under this mode (0 unless mode is "byo"). */
  byo_router_cost_usd: number;
  /**
   * Months of avoided rental needed to cover the household's router cost:
   * the first month m (0 = sign-up) where m × rental >= router cost. Reported
   * whatever the household chose; null when the provider forbids BYO or the
   * rental is 0.
   */
  byo_router_breakeven_month: number | null;
}

/**
 *  - not_capped:      unlimited data
 *  - under_cap:       usage fits under the cap
 *  - unlimited_addon: the unlimited add-on is cheaper (ties go here: it also covers heavier months)
 *  - overage:         paying overage blocks is cheaper
 *  - no_paid_option:  over the cap, but the plan lists neither an add-on nor an overage price
 */
export type InternetDataCapChoice = 'not_capped' | 'under_cap' | 'unlimited_addon' | 'overage' | 'no_paid_option';

export interface InternetDataCap {
  data_cap_gb: number | null;
  monthly_data_gb: number;
  over_cap_gb: number;
  /** ceil(over_cap_gb / 50). */
  overage_blocks: number;
  /** Null when the plan offers no add-on (or has no cap). */
  unlimited_addon_monthly_usd: number | null;
  /** Null when the plan lists no overage price (or has no cap). */
  overage_monthly_usd: number | null;
  choice: InternetDataCapChoice;
  monthly_cost_usd: number;
}

export type InternetTcoWarning =
  | 'byo_router_not_allowed'
  | 'byo_router_does_not_pay_off'
  | 'data_cap_exceeded'
  | 'data_cap_no_paid_option'
  | 'intro_outlasts_horizon'
  | 'price_lock_expires_in_horizon'
  | 'wireless_bundle_not_matched'
  | 'discount_exceeds_service_price'
  | 'contract_outlasts_horizon'
  | 'taxes_not_included';

export interface InternetPlanTco {
  plan_id: string;
  provider: string;
  provider_name: string;
  plan_name: string;
  technology: InternetTechnology;
  download_mbps: number;
  upload_mbps: number;
  example: boolean;
  /** 1-based position after ranking (1 for a single computeInternetPlanTco call). */
  rank: number;
  horizon_months: InternetHorizonMonths;
  months: InternetMonth[];
  totals: InternetTcoBreakdown;
  /** Everything due with the first bill: one-time fees, required hardware, the household's router and month 1 service. */
  upfront_cash_due_usd: number;
  total_cost_usd: number;
  /** total_cost_usd / horizon_months. */
  true_monthly_avg_usd: number;
  /** true_monthly_avg_usd per 100 Mbps of advertised download speed. */
  cost_per_100_mbps_usd: number;
  /** Recurring monthly bill during the intro period, or null when there is none. */
  intro_monthly_bill_usd: number | null;
  /** Recurring monthly bill at the standard price (what the household pays once any promo ends). */
  standard_monthly_bill_usd: number;
  /** First month billed at the standard price when the bill rises inside the horizon; otherwise null. */
  cliff_month: number | null;
  /** How much the monthly bill rises at cliff_month (0 when there is no cliff in the horizon). */
  monthly_jump_usd: number;
  /** First month the price is no longer guaranteed, when that falls inside the horizon; otherwise null. */
  price_lock_expires_month: number | null;
  autopay_discount_monthly_usd: number;
  bundle_discount_applied: boolean;
  bundle_discount_monthly_usd: number;
  equipment: InternetEquipment;
  data_cap: InternetDataCap;
  /** Monthly data-cap cost (the cheaper of the add-on and overage), 0 when under the cap. */
  data_cap_cost_usd: number;
  contract_months: number;
  /** Pro-rated ETF when leaving after k months, index k − 1 for k = 1..horizon_months. */
  early_exit_cost_by_month_usd: number[];
  /** Cumulative cost through month k plus the pro-rated ETF, index k − 1 for k = 1..horizon_months. */
  leave_at_month_total_usd: number[];
  /** Pro-rated ETF owed if the household leaves at the end of the horizon (not included in total_cost_usd). */
  etf_if_leaving_at_horizon_usd: number;
  warnings: InternetTcoWarning[];
}

export type InternetExclusionReason = 'below_min_download' | 'technology_filtered';

export interface InternetExclusion {
  plan_id: string;
  reason: InternetExclusionReason;
}

export interface InternetRanking {
  engine_version: string;
  horizon_months: InternetHorizonMonths;
  /** Lowest total_cost_usd first; ties by upfront cash, then provider, then plan id. */
  results: InternetPlanTco[];
  excluded: InternetExclusion[];
  cheapest_id: string | null;
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

function validateInput(input: InternetTcoInput): void {
  if (!HORIZONS.includes(input.horizon_months)) throw new RangeError(`horizon_months must be 12, 24 or 36 (got ${input.horizon_months})`);
  if (!AUTOPAY_CHOICES.includes(input.autopay)) throw new RangeError(`autopay must be none, ach, debit or credit (got ${input.autopay})`);
  if (input.current_wireless_carrier !== null && !BUNDLE_CARRIERS.includes(input.current_wireless_carrier)) {
    throw new RangeError(`current_wireless_carrier must be att, verizon, tmobile or null (got ${input.current_wireless_carrier})`);
  }
  assertMoney('byo_router_cost_usd', input.byo_router_cost_usd);
  assertRange('monthly_data_gb', input.monthly_data_gb, 0, 100_000);
  assertRange('min_download_mbps', input.min_download_mbps, 0, 100_000);
  for (const t of input.technology_filter) {
    if (!TECHNOLOGIES.includes(t)) throw new RangeError(`unknown technology in technology_filter: ${t}`);
  }
}

const PLAN_MONEY_FIELDS = [
  'standard_monthly_usd',
  'autopay_discount_ach_usd',
  'autopay_discount_debit_usd',
  'autopay_discount_credit_usd',
  'wireless_bundle_discount_usd',
  'gateway_rental_monthly_usd',
  'unlimited_data_addon_usd',
  'overage_fee_per_50gb_usd',
  'activation_install_fee_usd',
  'hardware_purchase_usd',
  'early_termination_fee_usd',
  'est_monthly_fees_usd',
] as const satisfies readonly (keyof InternetPlan)[];

function validatePlan(plan: InternetPlan): void {
  for (const key of PLAN_MONEY_FIELDS) assertMoney(`${plan.id}.${key}`, plan[key]);
  if ((plan.intro_monthly_usd === null) !== (plan.intro_months === null)) {
    throw new RangeError(`${plan.id}: intro_monthly_usd and intro_months must both be set or both be null`);
  }
  if (plan.intro_monthly_usd !== null) assertMoney(`${plan.id}.intro_monthly_usd`, plan.intro_monthly_usd);
  if (plan.intro_months !== null) assertInt(`${plan.id}.intro_months`, plan.intro_months, 1, 120);
  if (plan.price_lock_months !== null) assertInt(`${plan.id}.price_lock_months`, plan.price_lock_months, 1, 120);
  assertInt(`${plan.id}.contract_months`, plan.contract_months, 0, 60);
  if (!(plan.download_mbps > 0) || !Number.isFinite(plan.download_mbps)) {
    throw new RangeError(`${plan.id}.download_mbps must be a finite number > 0 (got ${plan.download_mbps})`);
  }
  if (plan.data_cap_gb !== null && (!(plan.data_cap_gb > 0) || !Number.isFinite(plan.data_cap_gb))) {
    throw new RangeError(`${plan.id}.data_cap_gb must be a finite number > 0 or null (got ${plan.data_cap_gb})`);
  }
}

// ---------------------------------------------------------------------------
// Building blocks
// ---------------------------------------------------------------------------

function etfCents(contractMonths: number, etfFullCents: number, monthsCompleted: number): number {
  if (contractMonths === 0 || monthsCompleted >= contractMonths) return 0;
  return roundHalfAway((etfFullCents * (contractMonths - monthsCompleted)) / contractMonths);
}

/**
 * Pro-rated early termination fee (dollars) when leaving after `monthsCompleted`
 * full months of service: ETF × (contract_months − k) / contract_months, rounded
 * to the cent. 0 with no contract or once the contract is served.
 */
export function earlyExitCostAtMonth(
  plan: Pick<InternetPlan, 'contract_months' | 'early_termination_fee_usd'>,
  monthsCompleted: number,
): number {
  assertInt('contract_months', plan.contract_months, 0, 60);
  assertMoney('early_termination_fee_usd', plan.early_termination_fee_usd);
  assertInt('monthsCompleted', monthsCompleted, 0, 1200);
  return toUsd(etfCents(plan.contract_months, toCents(plan.early_termination_fee_usd), monthsCompleted));
}

/** First month m (0 = sign-up) at which m months of rental cover the router cost; null when rental is 0. */
function breakevenMonthCents(routerCents: number, rentalCents: number): number | null {
  if (rentalCents <= 0) return null;
  return Math.ceil(routerCents / rentalCents);
}

/** Over-cap blocks with float noise removed (650.1 − 600.1 is exactly one block). */
function overageBlocks(overGb: number): number {
  return Math.ceil(Math.round((overGb / OVERAGE_BLOCK_GB) * 1e6) / 1e6);
}

interface DataCapCents {
  details: Omit<InternetDataCap, 'monthly_cost_usd'>;
  monthly: number;
}

function dataCapCents(plan: InternetPlan, monthlyGb: number): DataCapCents {
  const cap = plan.data_cap_gb;
  if (cap === null) {
    return {
      details: {
        data_cap_gb: null,
        monthly_data_gb: monthlyGb,
        over_cap_gb: 0,
        overage_blocks: 0,
        unlimited_addon_monthly_usd: null,
        overage_monthly_usd: null,
        choice: 'not_capped',
      },
      monthly: 0,
    };
  }
  const overGb = Math.max(0, monthlyGb - cap);
  const blocks = overGb > 0 ? overageBlocks(overGb) : 0;
  const addon = toCents(plan.unlimited_data_addon_usd);
  const overagePerBlock = toCents(plan.overage_fee_per_50gb_usd);
  const addonOffered = addon > 0;
  const overageOffered = overagePerBlock > 0;
  const overage = blocks * overagePerBlock;

  let choice: InternetDataCapChoice;
  let monthly: number;
  if (overGb === 0) {
    choice = 'under_cap';
    monthly = 0;
  } else if (addonOffered && (!overageOffered || addon <= overage)) {
    choice = 'unlimited_addon';
    monthly = addon;
  } else if (overageOffered) {
    choice = 'overage';
    monthly = overage;
  } else {
    choice = 'no_paid_option';
    monthly = 0;
  }
  return {
    details: {
      data_cap_gb: cap,
      monthly_data_gb: monthlyGb,
      over_cap_gb: Math.round(overGb * 1e6) / 1e6,
      overage_blocks: blocks,
      unlimited_addon_monthly_usd: addonOffered ? toUsd(addon) : null,
      overage_monthly_usd: overageOffered ? toUsd(overage) : null,
      choice,
    },
    monthly,
  };
}

interface EquipmentCents {
  mode: InternetEquipmentMode;
  rental: number;
  router: number;
  breakeven: number | null;
}

function equipmentCents(plan: InternetPlan, input: InternetTcoInput): EquipmentCents {
  const rentalCents = toCents(plan.gateway_rental_monthly_usd);
  const routerCents = toCents(input.byo_router_cost_usd);
  const breakeven = plan.can_byo_router ? breakevenMonthCents(routerCents, rentalCents) : null;
  if (rentalCents === 0) return { mode: 'included', rental: 0, router: 0, breakeven };
  if (!input.byo_router) return { mode: 'rent', rental: rentalCents, router: 0, breakeven };
  if (!plan.can_byo_router) return { mode: 'rent_required', rental: rentalCents, router: 0, breakeven };
  return { mode: 'byo', rental: 0, router: routerCents, breakeven };
}

// ---------------------------------------------------------------------------
// Plan TCO
// ---------------------------------------------------------------------------

interface ComputedPlan {
  result: InternetPlanTco;
  totalCents: number;
  upfrontCents: number;
}

function computeInternal(plan: InternetPlan, input: InternetTcoInput): ComputedPlan {
  validatePlan(plan);
  const horizon = input.horizon_months;
  const warnings: InternetTcoWarning[] = [];

  const standardCents = toCents(plan.standard_monthly_usd);
  const introCents = plan.intro_monthly_usd === null ? null : toCents(plan.intro_monthly_usd);
  const introMonths = introCents === null ? 0 : (plan.intro_months ?? 0);

  const autopayCents = input.autopay === 'none' ? 0 : toCents(plan[AUTOPAY_FIELD[input.autopay]]);
  const bundleApplies = plan.wireless_bundle_carrier !== null && input.current_wireless_carrier === plan.wireless_bundle_carrier;
  const bundleCents = bundleApplies ? toCents(plan.wireless_bundle_discount_usd) : 0;
  if (plan.wireless_bundle_carrier !== null && !bundleApplies) warnings.push('wireless_bundle_not_matched');

  const equipment = equipmentCents(plan, input);
  if (input.byo_router && equipment.mode === 'rent_required') warnings.push('byo_router_not_allowed');
  if (equipment.mode === 'byo' && (equipment.breakeven === null || equipment.breakeven > horizon)) {
    warnings.push('byo_router_does_not_pay_off');
  }

  const dataCap = dataCapCents(plan, input.monthly_data_gb);
  if (dataCap.details.choice === 'unlimited_addon' || dataCap.details.choice === 'overage') warnings.push('data_cap_exceeded');
  if (dataCap.details.choice === 'no_paid_option') warnings.push('data_cap_no_paid_option');

  const feesCents = toCents(plan.est_monthly_fees_usd);
  const activationCents = toCents(plan.activation_install_fee_usd);
  const hardwareCents = toCents(plan.hardware_purchase_usd);
  const etfFull = toCents(plan.early_termination_fee_usd);

  let discountCapped = false;
  /** Recurring bill (no one-time charges) for a given list service price. */
  const bundleStacksWithIntro = plan.bundle_stacks_with_intro ?? true;
  const recurring = (service: number, isIntroPeriod: boolean) => {
    const autopay = Math.min(autopayCents, service);
    const activeBundle = isIntroPeriod && !bundleStacksWithIntro ? 0 : bundleCents;
    const bundle = Math.min(activeBundle, service - autopay);
    if (autopay < autopayCents || bundle < activeBundle) discountCapped = true;
    return { autopay, bundle, total: service - autopay - bundle + equipment.rental + dataCap.monthly + feesCents };
  };

  const months: InternetMonth[] = [];
  const monthTotals: number[] = [];
  const parts = { service: 0, autopay: 0, bundle: 0, rental: 0, data: 0, fees: 0 };
  let cumulative = 0;
  for (let m = 1; m <= horizon; m++) {
    const isIntro = introCents !== null && m <= introMonths;
    const service = isIntro ? introCents : standardCents;
    const r = recurring(service, isIntro);
    const oneTime = m === 1 ? activationCents + hardwareCents + equipment.router : 0;
    const total = r.total + oneTime;
    cumulative += total;
    parts.service += service;
    parts.autopay += r.autopay;
    parts.bundle += r.bundle;
    parts.rental += equipment.rental;
    parts.data += dataCap.monthly;
    parts.fees += feesCents;
    monthTotals.push(total);
    months.push({
      month: m,
      is_intro: isIntro,
      service_usd: toUsd(service),
      autopay_discount_usd: toUsd(r.autopay),
      bundle_discount_usd: toUsd(r.bundle),
      equipment_rental_usd: toUsd(equipment.rental),
      data_cap_usd: toUsd(dataCap.monthly),
      fees_usd: toUsd(feesCents),
      one_time_usd: toUsd(oneTime),
      total_usd: toUsd(total),
      cumulative_usd: toUsd(cumulative),
    });
  }
  const totalCents = cumulative;
  const upfrontCents = monthTotals[0] ?? 0;

  // Promo cliff: the first standard-price month, when it falls inside the horizon and the bill rises.
  const standardBill = recurring(standardCents, false);
  const introBill = introCents === null ? null : recurring(introCents, true);
  let cliffMonth: number | null = null;
  let jumpCents = 0;
  if (introBill !== null) {
    if (introMonths >= horizon) warnings.push('intro_outlasts_horizon');
    else if (standardBill.total > introBill.total) {
      cliffMonth = introMonths + 1;
      jumpCents = standardBill.total - introBill.total;
    }
  }
  if (discountCapped) warnings.push('discount_exceeds_service_price');

  const lock = plan.price_lock_months;
  const priceLockExpiresMonth = lock !== null && lock < horizon ? lock + 1 : null;
  if (priceLockExpiresMonth !== null) warnings.push('price_lock_expires_in_horizon');

  if (plan.contract_months > horizon) warnings.push('contract_outlasts_horizon');
  if (!plan.taxes_included) warnings.push('taxes_not_included');

  const exitCents = Array.from({ length: horizon }, (_, i) => etfCents(plan.contract_months, etfFull, i + 1));
  let running = 0;
  const leaveCents = monthTotals.map((t, i) => {
    running += t;
    return running + (exitCents[i] ?? 0);
  });

  const avgCents = roundHalfAway(totalCents / horizon);
  const per100Cents = roundHalfAway((avgCents * 100) / plan.download_mbps);

  const totals: InternetTcoBreakdown = {
    service_usd: toUsd(parts.service),
    autopay_discount_usd: toUsd(parts.autopay),
    bundle_discount_usd: toUsd(parts.bundle),
    equipment_rental_usd: toUsd(parts.rental),
    byo_router_usd: toUsd(equipment.router),
    data_cap_usd: toUsd(parts.data),
    fees_usd: toUsd(parts.fees),
    activation_install_usd: toUsd(activationCents),
    hardware_purchase_usd: toUsd(hardwareCents),
    total_usd: toUsd(totalCents),
  };
  // Invariant: the breakdown reconciles to the month-by-month walk.
  const reconciled =
    parts.service - parts.autopay - parts.bundle + parts.rental + equipment.router + parts.data + parts.fees + activationCents + hardwareCents;
  if (reconciled !== totalCents) throw new Error(`internal: breakdown ${reconciled} != total ${totalCents}`);

  return {
    totalCents,
    upfrontCents,
    result: {
      plan_id: plan.id,
      provider: plan.provider,
      provider_name: plan.provider_name,
      plan_name: plan.plan_name,
      technology: plan.technology,
      download_mbps: plan.download_mbps,
      upload_mbps: plan.upload_mbps,
      example: plan.example === true,
      rank: 1,
      horizon_months: horizon,
      months,
      totals,
      upfront_cash_due_usd: toUsd(upfrontCents),
      total_cost_usd: toUsd(totalCents),
      true_monthly_avg_usd: toUsd(avgCents),
      cost_per_100_mbps_usd: toUsd(per100Cents),
      intro_monthly_bill_usd: introBill === null ? null : toUsd(introBill.total),
      standard_monthly_bill_usd: toUsd(standardBill.total),
      cliff_month: cliffMonth,
      monthly_jump_usd: toUsd(jumpCents),
      price_lock_expires_month: priceLockExpiresMonth,
      autopay_discount_monthly_usd: toUsd(autopayCents),
      bundle_discount_applied: bundleApplies,
      bundle_discount_monthly_usd: toUsd(bundleCents),
      equipment: {
        mode: equipment.mode,
        monthly_rental_usd: toUsd(equipment.rental),
        byo_router_cost_usd: toUsd(equipment.router),
        byo_router_breakeven_month: equipment.breakeven,
      },
      data_cap: { ...dataCap.details, monthly_cost_usd: toUsd(dataCap.monthly) },
      data_cap_cost_usd: toUsd(dataCap.monthly),
      contract_months: plan.contract_months,
      early_exit_cost_by_month_usd: exitCents.map(toUsd),
      leave_at_month_total_usd: leaveCents.map(toUsd),
      etf_if_leaving_at_horizon_usd: toUsd(exitCents[horizon - 1] ?? 0),
      warnings,
    },
  };
}

/**
 * Month-by-month cost of one home internet plan over horizon_months:
 * intro price then the standard-price cliff, AutoPay by payment method, the
 * wireless bundle discount (only for a matching carrier), gateway rental or
 * the household's own router, the cheaper of an unlimited add-on or overage
 * blocks when usage exceeds a cap, recurring fees, and one-time charges in
 * month 1.
 */
export function computeInternetPlanTco(plan: InternetPlan, input: InternetTcoInput): InternetPlanTco {
  validateInput(input);
  return computeInternal(plan, input).result;
}

/**
 * Filter plans by min_download_mbps and technology_filter (empty = all), then
 * rank by total cost over the horizon. Input order never matters.
 */
export function rankInternetPlans(plans: readonly InternetPlan[], input: InternetTcoInput): InternetRanking {
  validateInput(input);
  if (new Set(plans.map((p) => p.id)).size !== plans.length) throw new RangeError('plan ids must be unique');

  const excluded: InternetExclusion[] = [];
  const kept: InternetPlan[] = [];
  for (const plan of plans) {
    if (input.technology_filter.length > 0 && !input.technology_filter.includes(plan.technology)) {
      excluded.push({ plan_id: plan.id, reason: 'technology_filtered' });
    } else if (plan.download_mbps < input.min_download_mbps) {
      excluded.push({ plan_id: plan.id, reason: 'below_min_download' });
    } else kept.push(plan);
  }
  excluded.sort((a, b) => (a.plan_id < b.plan_id ? -1 : a.plan_id > b.plan_id ? 1 : 0));

  const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
  const ranked = kept
    .map((p) => computeInternal(p, input))
    .sort(
      (a, b) =>
        a.totalCents - b.totalCents ||
        a.upfrontCents - b.upfrontCents ||
        cmp(a.result.provider, b.result.provider) ||
        cmp(a.result.plan_id, b.result.plan_id),
    );
  const results = ranked.map((c, idx): InternetPlanTco => ({ ...c.result, rank: idx + 1 }));

  return {
    engine_version: INTERNET_ENGINE_VERSION,
    horizon_months: input.horizon_months,
    results,
    excluded,
    cheapest_id: results[0]?.plan_id ?? null,
  };
}

/** Sum of a list of dollar amounts, exact to the cent (for UI totals and tests). */
export function sumUsd(xs: readonly number[]): number {
  return toUsd(sum(xs.map(toCents)));
}
