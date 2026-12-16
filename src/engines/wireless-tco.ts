/**
 * Wireless total-cost-of-ownership engine.
 *
 * PURE and DETERMINISTIC: no I/O, no Date.now(), no randomness, no globals.
 * The same inputs always produce byte-identical outputs. All money is
 * computed in integer cents and converted to dollars only at the boundary.
 *
 * This module MUST NOT import anything from affiliates/** (enforced by ESLint
 * and tests/ranking-invariance.test.ts). Rankings are a function of public
 * data and household inputs only.
 */
import type { HouseholdInput } from '../schemas/household';
import type { DevicePromo, Phone } from '../schemas/phone';
import type { StateWirelessTaxRow } from '../schemas/state-taxes';
import type { StreamingPerk } from '../schemas/streaming-perk';
import type { Perk, PrepaySchedule, WirelessPlan } from '../schemas/wireless-plan';
import { MAX_PERK_DECISIONS } from '../schemas/wireless-plan';
import { isOfferExpired, isTopWinnerEligible } from '../lib/freshness';
import { wirelessTaxPct } from '../lib/taxes';

export const ENGINE_VERSION = '0.5.0';

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export interface TcoContext {
  household: HouseholdInput;
  /** Tax row for household.state. */
  taxes: StateWirelessTaxRow;
  /** Streaming services by id (standalone prices used to value perks). */
  perkCatalog: Readonly<Record<string, StreamingPerk>>;
  /** Sign-up instant (epoch ms). Decides whether offers are still available. Callers pass it explicitly. */
  asOf: number;
  /** Phone the household is considering (Free Phone Trap), or null for BYOD. */
  phone: Phone | null;
}

export interface MonthBreakdown {
  month: number;
  service: number;
  autopay_discount: number;
  /** Per-line discount for switching carriers (plan.port_in_discount_per_line), when porting in. */
  switch_discount: number;
  carrier_fees: number;
  one_time_fees: number;
  taxes_and_911: number;
  addons: number;
  device_payment: number;
  device_credit: number;
  device_sales_tax: number;
  /** Remaining device balance paid off when leaving at the end of the horizon. */
  device_exit_payoff: number;
  cash_total: number;
}

export interface PerkSolution {
  /** Wanted services the household ends up covered for. */
  covered_service_ids: string[];
  /** Picks chosen, by service id. */
  picked_service_ids: string[];
  /** Paid add-ons chosen, by service id. */
  addon_service_ids: string[];
  /** Monthly retail value of covered wanted services (capped at user_perk_prices when provided). */
  monthly_value: number;
  /** Monthly cost of chosen paid add-ons. */
  monthly_addon_cost: number;
  /** Number of subsets evaluated (<= 512). */
  states_evaluated: number;
}

export type PromoApplied = 'none' | 'offer' | 'intro' | 'expired';

export interface DeviceOutcome {
  phone_slug: string;
  promo_id: string | null;
  /** Number of financed/purchased phones modeled (min(financed_phones_count, lines)). */
  financed_count: number;
  /** Remaining financed principal paid off if leaving at the horizon (already included in cash_total). */
  early_exit_buyout: number;
  /** Bill credits that would still be owed to you at the end of the horizon (info label ONLY; never double-counted). */
  forfeited_credits: number;
  /** Symmetric third-party resale credit applied (on unlocked or no-trade-in paths). */
  old_phone_resale_credit: number;
  /** Account Picks consumed by the device promo (0 when none or skipped). */
  picks_consumed: number;
  /** True when skipping a Pick-consuming phone promo yielded lower net TCO by keeping Picks for streaming. */
  promo_skipped_for_picks: boolean;
  /** Earliest day the phone can be unlocked, or null when buying unlocked. */
  unlock_after_days: number | null;
}

export interface TcoResult {
  plan_id: string;
  carrier: string;
  eligible: boolean;
  ineligible_reason: string | null;
  promo_applied: PromoApplied;
  months: MonthBreakdown[];
  total_cash: number;
  /** Actual un-prorated Month-1 / upfront cash due at checkout (includes full Block 1 prepay when applicable). */
  upfront_cash_due: number;
  /** Normalized monthly average of total_net_of_perks across the horizon. */
  normalized_monthly_avg: number;
  /** Service-only baseline total over horizon from (current_bill - current_device_installments), or null if unset. */
  current_service_baseline_total: number | null;
  /** Savings vs. current service-only baseline over the horizon (positive = saves money), or null if unset. */
  savings_vs_current_service: number | null;
  perks: PerkSolution;
  total_perk_value: number;
  /** total_cash minus the retail value of wanted perks received. Ranking key. */
  total_net_of_perks: number;
  device: DeviceOutcome | null;
  warnings: string[];
}

export interface FreePhoneTrapComparison {
  carrier: string;
  promo_id: string;
  /** Cheapest plan in promo.eligible_plan_ids meeting household filters (eligible-tier lock-in). */
  locked_in_plan_id: string;
  /** Carrier promo TCO at the user's chosen horizon (e.g. Leave at Month 24, paying remaining balance). */
  promo_at_horizon: TcoResult;
  /** Carrier promo TCO over the full financing term (e.g. Stay Full 36-Month Term), null if horizon >= term. */
  promo_full_term: TcoResult | null;
  /** Best unlocked alternative across all eligible plans at the user's horizon. */
  best_unlocked_at_horizon: TcoResult | null;
  /** Best unlocked alternative across all eligible plans at the full financing term (when dual-row applies). */
  best_unlocked_full_term: TcoResult | null;
  /** Buying unlocked on the exact same carrier plan at the user's horizon. */
  same_plan_unlocked_at_horizon: TcoResult;
}

// ---------------------------------------------------------------------------
// Money helpers (integer cents)
// ---------------------------------------------------------------------------

const toCents = (usd: number): number => Math.round(usd * 100);
const toUsd = (cents: number): number => cents / 100;
/** Percentage of an amount in cents, rounded half away from zero. */
const pctOf = (cents: number, pct: number): number => Math.round((cents * pct) / 100);

/** Split `total` into `n` integer parts; remainder goes to the earliest parts. */
export function splitCents(total: number, n: number): number[] {
  const base = Math.trunc(total / n);
  const rem = total - base * n;
  return Array.from({ length: n }, (_, i) => base + (i < rem ? 1 : 0));
}

function rateFor(table: Record<string, number> | undefined, lines: number): number | null {
  const v = table?.[String(lines)];
  return v === undefined ? null : toCents(v);
}

function meetsGbFloor(allowance: number | 'unlimited', floor: number): boolean {
  return floor <= 0 || allowance === 'unlimited' || allowance >= floor;
}

function matchesHostNetwork(planNetwork: WirelessPlan['host_network'], filter: HouseholdInput['host_network_filter']): boolean {
  return filter === 'any' || planNetwork === filter || planNetwork === 'multi_network';
}

// ---------------------------------------------------------------------------
// Promo / service pricing & prepay horizon proration
// ---------------------------------------------------------------------------

export function planHasPromo(plan: WirelessPlan): boolean {
  return (
    plan.offer_ends_at !== undefined || plan.intro_months !== undefined || plan.intro_monthly_rate_by_count !== undefined
  );
}

/** Monthly service price (cents) for month `m` (1-based), plus which pricing applied. */
export function serviceRateCents(
  plan: WirelessPlan,
  lines: number,
  m: number,
  asOf: number,
): { cents: number | null; promo: PromoApplied } {
  if (!planHasPromo(plan)) return { cents: rateFor(plan.monthly_rate_by_count, lines), promo: 'none' };
  if (isOfferExpired(plan.offer_ends_at, asOf)) {
    return { cents: rateFor(plan.standard_monthly_rate_by_count, lines), promo: 'expired' };
  }
  if (plan.intro_months !== undefined) {
    return m <= plan.intro_months
      ? { cents: rateFor(plan.intro_monthly_rate_by_count, lines), promo: 'intro' }
      : { cents: rateFor(plan.standard_monthly_rate_by_count, lines), promo: 'intro' };
  }
  return { cents: rateFor(plan.monthly_rate_by_count, lines), promo: 'offer' };
}

interface PrepayPlanAllocation {
  monthlyCents: number[];
  /** Actual un-prorated checkout cost of Block 1 (cents). */
  block1UnproratedCents: number;
  /** Length of Block 1 in months (used to calculate upfront taxes/fees due at checkout). */
  block1Months: number;
  promo: PromoApplied;
  proratedFinalBlock: boolean;
}

function pickBestSchedule(schedules: readonly PrepaySchedule[], lines: number): { schedule: PrepaySchedule; totalCents: number } | null {
  let best: { schedule: PrepaySchedule; totalCents: number } | null = null;
  for (const s of schedules) {
    const total = rateFor(s.total_by_count, lines);
    if (total === null) continue;
    if (
      best === null ||
      total * best.schedule.term_months < best.totalCents * s.term_months ||
      (total * best.schedule.term_months === best.totalCents * s.term_months && s.term_months < best.schedule.term_months)
    ) {
      best = { schedule: s, totalCents: total };
    }
  }
  return best;
}

/**
 * Resolve multi-month/annual prepay renewal blocks (e.g. Mint 3+12+12 = 27 mo over
 * a 24-mo horizon). Final partial block is prorated for TCO while Block 1 keeps
 * its un-prorated checkout total for Month-1 / Upfront Cash Due.
 *
 * Block 1 is whichever first-term offer (or the best renewal term) gives the lowest
 * total over the horizon, so a longer discounted first term (Mint's 12-month $180)
 * beats a shorter one at the same monthly price (3-month $45). Ties go to the shorter
 * Block 1, then to the earlier schedule in the plan's list.
 */
function layOutPrepayBlocks(
  plan: WirelessPlan,
  lines: number,
  horizon: number,
  asOf: number,
  firstBlock: { schedule: PrepaySchedule; totalCents: number },
  renewal: { schedule: PrepaySchedule; totalCents: number } | null,
): { monthlyCents: number[]; proratedFinalBlock: boolean } | null {
  const monthlyCents: number[] = [];
  let covered = 0;
  let proratedFinalBlock = false;
  let blockIdx = 0;

  while (covered < horizon) {
    const blk = blockIdx === 0 ? firstBlock : renewal;
    blockIdx++;
    if (blk === null) {
      // Fallback to standard monthly pricing if only a first-term prepay existed.
      for (let m = covered + 1; m <= horizon; m++) {
        const fallback = serviceRateCents(plan, lines, m, asOf);
        if (fallback.cents === null) return null;
        monthlyCents.push(fallback.cents);
      }
      break;
    }
    const remaining = horizon - covered;
    const term = blk.schedule.term_months;
    if (remaining >= term) {
      monthlyCents.push(...splitCents(blk.totalCents, term));
      covered += term;
    } else {
      const prorated = Math.round((blk.totalCents * remaining) / term);
      monthlyCents.push(...splitCents(prorated, remaining));
      proratedFinalBlock = true;
      covered += remaining;
    }
  }
  return { monthlyCents, proratedFinalBlock };
}

function buildPrepayAllocation(plan: WirelessPlan, lines: number, horizon: number, asOf: number): PrepayPlanAllocation | null {
  if (plan.prepay_schedules.length === 0) return null;
  const expired = isOfferExpired(plan.offer_ends_at, asOf);
  const renewal = pickBestSchedule(plan.prepay_schedules.filter((s) => !s.first_term_only), lines);

  const candidates: { block: { schedule: PrepaySchedule; totalCents: number }; isIntro: boolean }[] = [];
  if (!expired) {
    for (const s of plan.prepay_schedules) {
      if (!s.first_term_only) continue;
      const total = rateFor(s.total_by_count, lines);
      if (total !== null) candidates.push({ block: { schedule: s, totalCents: total }, isIntro: true });
    }
  }
  if (renewal !== null) candidates.push({ block: renewal, isIntro: false });

  let best: {
    candidate: (typeof candidates)[number];
    layout: { monthlyCents: number[]; proratedFinalBlock: boolean };
    total: number;
  } | null = null;
  for (const c of candidates) {
    const layout = layOutPrepayBlocks(plan, lines, horizon, asOf, c.block, renewal);
    if (layout === null) continue;
    const total = layout.monthlyCents.reduce((a, b) => a + b, 0);
    if (
      best === null ||
      total < best.total ||
      (total === best.total && c.block.schedule.term_months < best.candidate.block.schedule.term_months)
    ) {
      best = { candidate: c, layout, total };
    }
  }
  if (best === null) return null;

  const firstBlock = best.candidate.block;
  const useIntroFirst = best.candidate.isIntro;
  const { monthlyCents, proratedFinalBlock } = best.layout;

  let promo: PromoApplied = 'none';
  if (expired && plan.prepay_schedules.some((s) => s.first_term_only)) promo = 'expired';
  else if (useIntroFirst) promo = 'intro';
  else if (planHasPromo(plan)) promo = expired ? 'expired' : 'offer';

  return {
    monthlyCents,
    block1UnproratedCents: firstBlock.totalCents,
    block1Months: firstBlock.schedule.term_months,
    promo,
    proratedFinalBlock,
  };
}

// ---------------------------------------------------------------------------
// Exact perk / Picks solver (<= 2^9 = 512 states)
// ---------------------------------------------------------------------------

export function planTotalPickBudget(perks: readonly Perk[], lines: number): number {
  let total = 0;
  for (const perk of perks) {
    if (perk.mode !== 'pick_budget') continue;
    total += perk.picks_budget_by_count?.[String(lines)] ?? perk.picks_budget * (perk.picks_budget_scope === 'per_line' ? lines : 1);
  }
  return total;
}

interface Decision {
  kind: 'pick' | 'addon';
  service_id: string;
  /** Pick group index (pick decisions only). */
  group: number;
  pick_cost: number;
  /** Monthly cost in cents (add-on decisions only). */
  cost_cents: number;
}

export interface SolvePerksOptions {
  /** Optional per-service monthly price the household actually pays (caps valuation at min(user, retail)). */
  userPerkPrices?: Readonly<Record<string, number>>;
  /** Account Picks reserved by a device promotion (deducted from Pick budget before streaming allocation). */
  reservedPicks?: number;
}

export function solvePerks(
  perks: readonly Perk[],
  lines: number,
  wanted: ReadonlySet<string>,
  catalog: Readonly<Record<string, StreamingPerk>>,
  opts: SolvePerksOptions = {},
): PerkSolution {
  const priceCents = (id: string): number => {
    const s = catalog[id];
    const retail = s ? toCents(s.standalone_monthly_price) : 0;
    const userPrice = opts.userPerkPrices?.[id];
    return userPrice === undefined ? retail : Math.min(retail, toCents(userPrice));
  };

  const included = new Set<string>();
  const decisions: Decision[] = [];
  const budgets: number[] = [];
  let remainingReserved = Math.max(0, opts.reservedPicks ?? 0);

  for (const perk of perks) {
    if (perk.mode === 'included') {
      if (perk.min_lines === undefined || lines >= perk.min_lines) included.add(perk.service_id);
    } else if (perk.mode === 'paid_addon') {
      const per = toCents(perk.price_per_month);
      decisions.push({
        kind: 'addon',
        service_id: perk.service_id,
        group: -1,
        pick_cost: 0,
        cost_cents: perk.perk_scope === 'per_line' ? per * lines : per,
      });
    } else {
      const group = budgets.length;
      const rawBudget =
        perk.picks_budget_by_count?.[String(lines)] ?? perk.picks_budget * (perk.picks_budget_scope === 'per_line' ? lines : 1);
      const consumed = Math.min(rawBudget, remainingReserved);
      remainingReserved -= consumed;
      budgets.push(rawBudget - consumed);
      for (const opt of perk.options) {
        decisions.push({ kind: 'pick', service_id: opt.service_id, group, pick_cost: opt.pick_cost, cost_cents: 0 });
      }
    }
  }

  if (decisions.length > MAX_PERK_DECISIONS) {
    throw new Error(`perk solver bound exceeded: ${decisions.length} decisions > ${MAX_PERK_DECISIONS}`);
  }

  const valueOf = (covered: ReadonlySet<string>): number => {
    let v = 0;
    for (const id of covered) if (wanted.has(id)) v += priceCents(id);
    return v;
  };

  let best = { mask: 0, net: -Infinity, cost: 0, value: 0 };
  const total = 1 << decisions.length;
  for (let mask = 0; mask < total; mask++) {
    const spent = budgets.map(() => 0);
    let cost = 0;
    const covered = new Set(included);
    let feasible = true;
    for (let i = 0; i < decisions.length; i++) {
      if (!(mask & (1 << i))) continue;
      const d = decisions[i]!;
      if (d.kind === 'pick') {
        spent[d.group]! += d.pick_cost;
        if (spent[d.group]! > budgets[d.group]!) {
          feasible = false;
          break;
        }
      } else {
        cost += d.cost_cents;
      }
      covered.add(d.service_id);
    }
    if (!feasible) continue;
    const value = valueOf(covered);
    const net = value - cost;
    // Tie-breaks (deterministic): higher net, then lower add-on cost, then lower mask.
    if (net > best.net || (net === best.net && cost < best.cost)) best = { mask, net, cost, value };
  }

  const picked: string[] = [];
  const addons: string[] = [];
  const covered = new Set(included);
  decisions.forEach((d, i) => {
    if (!(best.mask & (1 << i))) return;
    (d.kind === 'pick' ? picked : addons).push(d.service_id);
    covered.add(d.service_id);
  });

  return {
    covered_service_ids: [...covered].filter((id) => wanted.has(id)).sort(),
    picked_service_ids: picked.sort(),
    addon_service_ids: addons.sort(),
    monthly_value: toUsd(best.value),
    monthly_addon_cost: toUsd(best.cost),
    states_evaluated: total,
  };
}

// ---------------------------------------------------------------------------
// Device (Free Phone Trap)
// ---------------------------------------------------------------------------

export interface SelectDevicePromoOptions {
  isPortIn?: boolean;
  availablePicks?: number;
  financedCount?: number;
}

/** Deterministically choose the applicable device promo for a plan: largest credit, then id. */
export function selectDevicePromo(
  phone: Phone,
  plan: WirelessPlan,
  asOf: number,
  opts: SelectDevicePromoOptions = {},
): DevicePromo | null {
  const isPortIn = opts.isPortIn ?? true;
  const count = Math.max(1, opts.financedCount ?? 1);
  const eligible = phone.device_promos
    .filter((p) => {
      if (p.carrier !== plan.carrier) return false;
      if (!p.eligible_plan_ids.includes(plan.id)) return false;
      if (isOfferExpired(p.offer_ends_at, asOf)) return false;
      if (!isPortIn && p.requires_port_in) return false;
      if (p.pick_cost !== undefined && opts.availablePicks !== undefined && p.pick_cost * count > opts.availablePicks) {
        return false;
      }
      return true;
    })
    .sort((a, b) => b.total_credit - a.total_credit || a.id.localeCompare(b.id));
  return eligible[0] ?? null;
}

interface DeviceSchedule {
  payment: number[];
  credit: number[];
  salesTax: number;
  exitPayoff: number;
  netDeviceCash: number;
  outcome: DeviceOutcome;
}

function deviceSchedule(
  phone: Phone,
  promo: DevicePromo | null,
  horizon: number,
  salesTaxPct: number,
  financedCount: number,
  oldPhoneResalePerUnit: number,
  promoSkippedForPicks = false,
): DeviceSchedule {
  const count = Math.max(1, financedCount);
  // The carrier path finances (and taxes) the carrier's retail price; buying unlocked uses MSRP.
  const msrp = toCents(promo?.retail_price ?? phone.unlocked_msrp) * count;
  const payment = new Array<number>(horizon).fill(0);
  const credit = new Array<number>(horizon).fill(0);
  // Sales tax is charged on the full retail price on BOTH paths, regardless of promo credits.
  const salesTax = pctOf(msrp, salesTaxPct);
  const resaleCredit = promo === null || !promo.requires_trade_in ? toCents(oldPhoneResalePerUnit) * count : 0;

  if (promo === null) {
    payment[0] = msrp;
    credit[0] = resaleCredit;
    const netDeviceCash = msrp - resaleCredit + salesTax;
    return {
      payment,
      credit,
      salesTax,
      exitPayoff: 0,
      netDeviceCash,
      outcome: {
        phone_slug: phone.slug,
        promo_id: null,
        financed_count: count,
        early_exit_buyout: 0,
        forfeited_credits: 0,
        old_phone_resale_credit: toUsd(resaleCredit),
        picks_consumed: 0,
        promo_skipped_for_picks: promoSkippedForPicks,
        unlock_after_days: null,
      },
    };
  }

  const down = toCents(promo.down_payment) * count;
  const totalCredit = toCents(promo.total_credit) * count;
  let forfeited = 0;
  let principal: number;

  if (promo.trade_in_delivery === 'instant') {
    // Instant trade-in credit reduces financed principal directly so early-exit buyout is
    // strictly (msrp - down - instant_trade_in) * (1 - k / term).
    const afterDown = Math.max(0, msrp - down);
    principal = Math.max(0, afterDown - totalCredit);
    const excessCredit = Math.max(0, totalCredit - afterDown);
    credit[0] = excessCredit + resaleCredit;
  } else {
    principal = Math.max(0, msrp - down);
    splitCents(totalCredit, promo.credit_months).forEach((amt, i) => {
      if (i < horizon) credit[i] = amt;
      else forfeited += amt;
    });
    if (resaleCredit > 0) credit[0] = (credit[0] ?? 0) + resaleCredit;
  }

  const installments = splitCents(principal, promo.financing_months);
  payment[0] = down;
  installments.forEach((amt, i) => {
    if (i < horizon) payment[i] = (payment[i] ?? 0) + amt;
  });
  const exitPayoff = installments.slice(horizon).reduce((a, b) => a + b, 0);

  const paidOffDay = promo.financing_months * 30;
  const unlockDays = promo.unlock_policy.requires_paid_off
    ? Math.max(promo.unlock_policy.min_days_active, paidOffDay)
    : promo.unlock_policy.min_days_active;

  const netDeviceCash =
    payment.reduce((a, b) => a + b, 0) - credit.reduce((a, b) => a + b, 0) + salesTax + exitPayoff;

  return {
    payment,
    credit,
    salesTax,
    exitPayoff,
    netDeviceCash,
    outcome: {
      phone_slug: phone.slug,
      promo_id: promo.id,
      financed_count: count,
      early_exit_buyout: toUsd(exitPayoff),
      forfeited_credits: toUsd(forfeited),
      old_phone_resale_credit: toUsd(resaleCredit),
      picks_consumed: (promo.pick_cost ?? 0) * count,
      promo_skipped_for_picks: false,
      unlock_after_days: unlockDays,
    },
  };
}

// ---------------------------------------------------------------------------
// TCO
// ---------------------------------------------------------------------------

function ineligible(plan: WirelessPlan, reason: string): TcoResult {
  return {
    plan_id: plan.id,
    carrier: plan.carrier,
    eligible: false,
    ineligible_reason: reason,
    promo_applied: 'none',
    months: [],
    total_cash: 0,
    upfront_cash_due: 0,
    normalized_monthly_avg: 0,
    current_service_baseline_total: null,
    savings_vs_current_service: null,
    perks: {
      covered_service_ids: [],
      picked_service_ids: [],
      addon_service_ids: [],
      monthly_value: 0,
      monthly_addon_cost: 0,
      states_evaluated: 0,
    },
    total_perk_value: 0,
    total_net_of_perks: 0,
    device: null,
    warnings: [],
  };
}

function evaluateTcoWithPromo(
  plan: WirelessPlan,
  ctx: TcoContext,
  promo: DevicePromo | null,
  promoSkippedForPicks: boolean,
): TcoResult {
  const { household: h, taxes, asOf } = ctx;
  const lines = h.lines;
  const financedCount = Math.min(h.financed_phones_count, lines);
  const reservedPicks = promo?.pick_cost !== undefined ? promo.pick_cost * financedCount : 0;

  const perks = solvePerks(plan.perks, lines, new Set(h.wanted_services), ctx.perkCatalog, {
    userPerkPrices: h.user_perk_prices,
    reservedPicks,
  });
  const addonCents = toCents(perks.monthly_addon_cost);
  const autopayMultiplier = plan.autopay_discount_scope === 'per_account' ? 1 : lines;
  const autopayCents =
    h.autopay === 'none' ? 0 : toCents(plan.autopay_discount_per_line[h.autopay]) * autopayMultiplier;
  const switchCents = h.is_port_in ? toCents(plan.port_in_discount_per_line ?? 0) * lines : 0;
  const feeCents = plan.fees_included ? 0 : toCents(plan.carrier_monthly_fee_per_line) * lines;
  const activationCents = toCents(plan.activation_fee_per_line) * lines;
  const flat911Cents = toCents(taxes.state_flat_911_fee_per_line) * lines;
  const taxPct = wirelessTaxPct(taxes, h.tax_mode);

  const device = ctx.phone
    ? deviceSchedule(
        ctx.phone,
        promo,
        h.horizon_months,
        taxes.sales_tax_pct,
        financedCount,
        h.old_phone_resale_value,
        promoSkippedForPicks,
      )
    : null;

  const prepay = buildPrepayAllocation(plan, lines, h.horizon_months, asOf);
  const warnings: string[] = [];
  let promoApplied: PromoApplied = prepay ? prepay.promo : 'none';
  const months: MonthBreakdown[] = [];
  let totalCash = 0;

  for (let m = 1; m <= h.horizon_months; m++) {
    let service: number;
    if (prepay) {
      service = prepay.monthlyCents[m - 1]!;
    } else {
      const rate = serviceRateCents(plan, lines, m, asOf);
      if (rate.cents === null) return ineligible(plan, `no price for ${lines} line(s)`);
      promoApplied = rate.promo;
      service = rate.cents;
    }

    const autopay = Math.min(autopayCents, service);
    const switchDiscount = Math.min(switchCents, service - autopay);
    const oneTime = m === 1 ? activationCents : 0;
    const taxable = service - autopay - switchDiscount + feeCents + addonCents;
    const taxesAnd911 = plan.taxes_included ? 0 : pctOf(taxable, taxPct) + flat911Cents;

    const devicePayment = device?.payment[m - 1] ?? 0;
    const deviceCredit = device?.credit[m - 1] ?? 0;
    const deviceSalesTax = m === 1 ? (device?.salesTax ?? 0) : 0;
    const exitPayoff = m === h.horizon_months ? (device?.exitPayoff ?? 0) : 0;

    const cash =
      service - autopay - switchDiscount + feeCents + oneTime + taxesAnd911 + addonCents + devicePayment - deviceCredit + deviceSalesTax + exitPayoff;
    totalCash += cash;

    months.push({
      month: m,
      service: toUsd(service),
      autopay_discount: toUsd(autopay),
      switch_discount: toUsd(switchDiscount),
      carrier_fees: toUsd(feeCents),
      one_time_fees: toUsd(oneTime),
      taxes_and_911: toUsd(taxesAnd911),
      addons: toUsd(addonCents),
      device_payment: toUsd(devicePayment),
      device_credit: toUsd(deviceCredit),
      device_sales_tax: toUsd(deviceSalesTax),
      device_exit_payoff: toUsd(exitPayoff),
      cash_total: toUsd(cash),
    });
  }

  let upfrontCashDueCents: number;
  if (prepay) {
    const bLen = prepay.block1Months;
    const bAutopay = Math.min(autopayCents * bLen, prepay.block1UnproratedCents);
    const bSwitch = Math.min(switchCents * bLen, prepay.block1UnproratedCents - bAutopay);
    const bFees = feeCents * bLen;
    const bAddons = addonCents * bLen;
    const bTaxable = prepay.block1UnproratedCents - bAutopay - bSwitch + bFees + bAddons;
    const bTaxes = plan.taxes_included ? 0 : pctOf(bTaxable, taxPct) + flat911Cents * bLen;
    const m1DeviceNet = (device?.payment[0] ?? 0) - (device?.credit[0] ?? 0) + (device?.salesTax ?? 0);
    upfrontCashDueCents = prepay.block1UnproratedCents - bAutopay - bSwitch + bFees + activationCents + bTaxes + bAddons + m1DeviceNet;
  } else {
    upfrontCashDueCents = months[0] ? toCents(months[0].cash_total) : 0;
  }

  if (promoApplied === 'expired') warnings.push('offer_expired_standard_rate_used');
  if (plan.intro_months !== undefined && h.horizon_months > plan.intro_months && promoApplied === 'intro') {
    warnings.push('intro_price_ends_within_horizon');
  }
  if (prepay?.proratedFinalBlock) warnings.push('prepay_final_term_prorated_to_horizon');
  if (device && device.outcome.forfeited_credits > 0) warnings.push('device_credits_forfeited_if_leaving_at_horizon');
  if (device && device.exitPayoff > 0) warnings.push('device_balance_due_if_leaving_at_horizon');
  if (promoSkippedForPicks) warnings.push('device_promo_skipped_to_preserve_picks');

  const perkValueCents = toCents(perks.monthly_value) * h.horizon_months;
  const totalNetCents = totalCash - perkValueCents;
  const normalizedMonthlyAvg = toUsd(Math.round(totalNetCents / h.horizon_months));

  let currentServiceBaselineTotal: number | null = null;
  let savingsVsCurrentService: number | null = null;
  if (h.current_bill !== null) {
    const currentServiceMonthlyCents = Math.max(0, toCents(h.current_bill) - toCents(h.current_device_installments));
    const baselineTotalCents = currentServiceMonthlyCents * h.horizon_months;
    const serviceOnlyNetCents = totalNetCents - (device?.netDeviceCash ?? 0);
    currentServiceBaselineTotal = toUsd(baselineTotalCents);
    savingsVsCurrentService = toUsd(baselineTotalCents - serviceOnlyNetCents);
  }

  return {
    plan_id: plan.id,
    carrier: plan.carrier,
    eligible: true,
    ineligible_reason: null,
    promo_applied: promoApplied,
    months,
    total_cash: toUsd(totalCash),
    upfront_cash_due: toUsd(upfrontCashDueCents),
    normalized_monthly_avg: normalizedMonthlyAvg,
    current_service_baseline_total: currentServiceBaselineTotal,
    savings_vs_current_service: savingsVsCurrentService,
    perks,
    total_perk_value: toUsd(perkValueCents),
    total_net_of_perks: toUsd(totalNetCents),
    device: device?.outcome ?? null,
    warnings,
  };
}

export function computeTco(plan: WirelessPlan, ctx: TcoContext): TcoResult {
  const { household: h, asOf } = ctx;
  const lines = h.lines;
  if (lines < plan.lines.min || lines > plan.lines.max) {
    return ineligible(plan, `plan supports ${plan.lines.min}-${plan.lines.max} lines`);
  }
  if (!h.is_port_in && plan.requires_port_in) {
    return ineligible(plan, 'requires port-in / switching');
  }
  if (!matchesHostNetwork(plan.host_network, h.host_network_filter)) {
    return ineligible(plan, `runs on ${plan.host_network}, outside ${h.host_network_filter} filter`);
  }
  if (!meetsGbFloor(plan.high_speed_data_gb, h.min_high_speed_gb)) {
    return ineligible(plan, `high-speed data below ${h.min_high_speed_gb} GB floor`);
  }
  if (!meetsGbFloor(plan.hotspot_high_speed_gb, h.min_hotspot_gb)) {
    return ineligible(plan, `hotspot data below ${h.min_hotspot_gb} GB floor`);
  }

  const financedCount = Math.min(h.financed_phones_count, lines);
  const availablePicks = planTotalPickBudget(plan.perks, lines);
  const promo = ctx.phone
    ? selectDevicePromo(ctx.phone, plan, asOf, {
        isPortIn: h.is_port_in,
        availablePicks,
        financedCount,
      })
    : null;

  const withPromo = evaluateTcoWithPromo(plan, ctx, promo, false);

  // Joint Picks-vs-device-promo optimization: when a carrier device promo consumes Picks,
  // also evaluate skipping the device promo (buying unlocked + keeping all Picks for streaming).
  if (ctx.phone && promo !== null && promo.pick_cost !== undefined && promo.pick_cost > 0 && withPromo.eligible) {
    const skipPromo = evaluateTcoWithPromo(plan, ctx, null, true);
    if (
      skipPromo.eligible &&
      (skipPromo.total_net_of_perks < withPromo.total_net_of_perks ||
        (skipPromo.total_net_of_perks === withPromo.total_net_of_perks && skipPromo.total_cash < withPromo.total_cash))
    ) {
      return skipPromo;
    }
  }

  return withPromo;
}

// ---------------------------------------------------------------------------
// Ranking & Free Phone Trap Comparison
// ---------------------------------------------------------------------------

/**
 * Rank plans by total_net_of_perks (asc), then total_cash, then carrier, then
 * plan id. Input order never affects output order. Ineligible plans are dropped.
 */
export function rankPlans(plans: readonly WirelessPlan[], ctx: TcoContext): TcoResult[] {
  return plans
    .map((p) => computeTco(p, ctx))
    .filter((r) => r.eligible)
    .sort(
      (a, b) =>
        a.total_net_of_perks - b.total_net_of_perks ||
        a.total_cash - b.total_cash ||
        a.carrier.localeCompare(b.carrier) ||
        a.plan_id.localeCompare(b.plan_id),
    );
}

/**
 * Free Phone Trap comparison (P1-05):
 * For each carrier with an active promo on `phone`, prices the carrier path strictly
 * on the cheapest plan in `promo.eligible_plan_ids` meeting the household's filters
 * (eligible-tier lock-in), and shows BOTH the chosen horizon (e.g. Leave at Month 24)
 * and the full financing term (e.g. Stay Full 36-Month Term) whenever horizon < term.
 */
export function compareFreePhoneTrap(
  plans: readonly WirelessPlan[],
  phone: Phone,
  ctx: Omit<TcoContext, 'phone'>,
): FreePhoneTrapComparison[] {
  const unlockedPhone: Phone = { ...phone, device_promos: [] };
  const unlockedAtHorizon = rankPlans(plans, { ...ctx, phone: unlockedPhone });
  const bestUnlockedAtHorizon = unlockedAtHorizon[0] ?? null;

  const activePromos = phone.device_promos.filter(
    (p) => !isOfferExpired(p.offer_ends_at, ctx.asOf) && (ctx.household.is_port_in || !p.requires_port_in),
  );
  const byCarrier = new Map<string, DevicePromo[]>();
  for (const p of activePromos) {
    const arr = byCarrier.get(p.carrier) ?? [];
    arr.push(p);
    byCarrier.set(p.carrier, arr);
  }

  const comparisons: FreePhoneTrapComparison[] = [];
  for (const [carrier, carrierPromos] of [...byCarrier.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    // Evaluate each (promo, eligible_plan) pair and pick the lowest net TCO at the household's horizon.
    let bestChoice: { promo: DevicePromo; plan: WirelessPlan; atHorizon: TcoResult } | null = null;
    for (const promo of carrierPromos) {
      const promoOnlyPhone: Phone = { ...phone, device_promos: [promo] };
      for (const plan of plans) {
        if (plan.carrier !== carrier || !promo.eligible_plan_ids.includes(plan.id)) continue;
        const r = computeTco(plan, { ...ctx, phone: promoOnlyPhone });
        if (!r.eligible) continue;
        if (
          bestChoice === null ||
          r.total_net_of_perks < bestChoice.atHorizon.total_net_of_perks ||
          (r.total_net_of_perks === bestChoice.atHorizon.total_net_of_perks &&
            r.total_cash < bestChoice.atHorizon.total_cash) ||
          (r.total_net_of_perks === bestChoice.atHorizon.total_net_of_perks &&
            r.total_cash === bestChoice.atHorizon.total_cash &&
            plan.id.localeCompare(bestChoice.plan.id) < 0)
        ) {
          bestChoice = { promo, plan, atHorizon: r };
        }
      }
    }
    if (!bestChoice) continue;

    const { promo, plan, atHorizon } = bestChoice;
    const samePlanUnlocked = computeTco(plan, { ...ctx, phone: unlockedPhone });

    let promoFullTerm: TcoResult | null = null;
    let bestUnlockedFullTerm: TcoResult | null = null;
    if (ctx.household.horizon_months < promo.financing_months) {
      const fullTermCtx: Omit<TcoContext, 'phone'> = {
        ...ctx,
        household: { ...ctx.household, horizon_months: promo.financing_months },
      };
      promoFullTerm = computeTco(plan, { ...fullTermCtx, phone: { ...phone, device_promos: [promo] } });
      bestUnlockedFullTerm = rankPlans(plans, { ...fullTermCtx, phone: unlockedPhone })[0] ?? null;
    }

    comparisons.push({
      carrier,
      promo_id: promo.id,
      locked_in_plan_id: plan.id,
      promo_at_horizon: atHorizon,
      promo_full_term: promoFullTerm,
      best_unlocked_at_horizon: bestUnlockedAtHorizon,
      best_unlocked_full_term: bestUnlockedFullTerm,
      same_plan_unlocked_at_horizon: samePlanUnlocked,
    });
  }

  return comparisons;
}

/**
 * Top Winner: best-ranked plan whose data is verified within 45 days and that
 * is not a synthetic example. Evaluated at client runtime with Date.now().
 */
export function pickTopWinner(
  ranked: readonly TcoResult[],
  plansById: Readonly<Record<string, WirelessPlan>>,
  now: number,
  opts: { allowExamples?: boolean } = {},
): TcoResult | null {
  for (const r of ranked) {
    const plan = plansById[r.plan_id];
    if (!plan) continue;
    if (plan.example && !opts.allowExamples) continue;
    if (!isTopWinnerEligible(plan.verified_at, now)) continue;
    return r;
  }
  return null;
}
