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
import type { Perk, WirelessPlan } from '../schemas/wireless-plan';
import { MAX_PERK_DECISIONS } from '../schemas/wireless-plan';
import { isOfferExpired, isTopWinnerEligible } from '../lib/freshness';

export const ENGINE_VERSION = '0.1.0';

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
  /** Monthly retail value of covered wanted services. */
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
  /** Bill credits that would still be owed to you at the end of the horizon (lost if you leave). */
  forfeited_credits: number;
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
  perks: PerkSolution;
  total_perk_value: number;
  /** total_cash minus the retail value of wanted perks received. Ranking key. */
  total_net_of_perks: number;
  device: DeviceOutcome | null;
  warnings: string[];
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

// ---------------------------------------------------------------------------
// Promo / service pricing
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

// ---------------------------------------------------------------------------
// Exact perk / Picks solver (<= 2^9 = 512 states)
// ---------------------------------------------------------------------------

interface Decision {
  kind: 'pick' | 'addon';
  service_id: string;
  /** Pick group index (pick decisions only). */
  group: number;
  pick_cost: number;
  /** Monthly cost in cents (add-on decisions only). */
  cost_cents: number;
}

export function solvePerks(
  perks: readonly Perk[],
  lines: number,
  wanted: ReadonlySet<string>,
  catalog: Readonly<Record<string, StreamingPerk>>,
): PerkSolution {
  const priceCents = (id: string): number => {
    const s = catalog[id];
    return s ? toCents(s.standalone_monthly_price) : 0;
  };

  const included = new Set<string>();
  const decisions: Decision[] = [];
  const budgets: number[] = [];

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
      budgets.push(perk.picks_budget * (perk.picks_budget_scope === 'per_line' ? lines : 1));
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

/** Deterministically choose the applicable device promo for a plan: largest credit, then id. */
export function selectDevicePromo(phone: Phone, plan: WirelessPlan, asOf: number): DevicePromo | null {
  const eligible = phone.device_promos
    .filter(
      (p) =>
        p.carrier === plan.carrier &&
        p.eligible_plan_ids.includes(plan.id) &&
        !isOfferExpired(p.offer_ends_at, asOf),
    )
    .sort((a, b) => b.total_credit - a.total_credit || a.id.localeCompare(b.id));
  return eligible[0] ?? null;
}

interface DeviceSchedule {
  payment: number[];
  credit: number[];
  salesTax: number;
  exitPayoff: number;
  outcome: DeviceOutcome;
}

function deviceSchedule(phone: Phone, promo: DevicePromo | null, horizon: number, salesTaxPct: number): DeviceSchedule {
  const msrp = toCents(phone.unlocked_msrp);
  const payment = new Array<number>(horizon).fill(0);
  const credit = new Array<number>(horizon).fill(0);
  // Sales tax is charged on the full retail price, regardless of promo credits.
  const salesTax = pctOf(msrp, salesTaxPct);

  if (promo === null) {
    payment[0] = msrp;
    return {
      payment,
      credit,
      salesTax,
      exitPayoff: 0,
      outcome: { phone_slug: phone.slug, promo_id: null, forfeited_credits: 0, unlock_after_days: null },
    };
  }

  const down = toCents(promo.down_payment);
  const installments = splitCents(msrp - down, promo.financing_months);
  payment[0] = down;
  installments.forEach((amt, i) => {
    if (i < horizon) payment[i] = (payment[i] ?? 0) + amt;
  });
  const exitPayoff = installments.slice(horizon).reduce((a, b) => a + b, 0);

  const totalCredit = toCents(promo.total_credit);
  let forfeited = 0;
  if (promo.trade_in_delivery === 'instant') {
    credit[0] = totalCredit;
  } else {
    splitCents(totalCredit, promo.credit_months).forEach((amt, i) => {
      if (i < horizon) credit[i] = amt;
      else forfeited += amt;
    });
  }

  const paidOffDay = promo.financing_months * 30;
  const unlockDays = promo.unlock_policy.requires_paid_off
    ? Math.max(promo.unlock_policy.min_days_active, paidOffDay)
    : promo.unlock_policy.min_days_active;

  return {
    payment,
    credit,
    salesTax,
    exitPayoff,
    outcome: { phone_slug: phone.slug, promo_id: promo.id, forfeited_credits: toUsd(forfeited), unlock_after_days: unlockDays },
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

export function computeTco(plan: WirelessPlan, ctx: TcoContext): TcoResult {
  const { household: h, taxes, asOf } = ctx;
  const lines = h.lines;
  if (lines < plan.lines.min || lines > plan.lines.max) {
    return ineligible(plan, `plan supports ${plan.lines.min}-${plan.lines.max} lines`);
  }

  const perks = solvePerks(plan.perks, lines, new Set(h.wanted_services), ctx.perkCatalog);
  const addonCents = toCents(perks.monthly_addon_cost);
  const autopayCents = h.autopay === 'none' ? 0 : toCents(plan.autopay_discount_per_line[h.autopay]) * lines;
  const feeCents = plan.fees_included ? 0 : toCents(plan.carrier_monthly_fee_per_line) * lines;
  const activationCents = toCents(plan.activation_fee_per_line) * lines;
  const flat911Cents = toCents(taxes.state_flat_911_fee_per_line) * lines;

  const promo = ctx.phone ? selectDevicePromo(ctx.phone, plan, asOf) : null;
  const device = ctx.phone ? deviceSchedule(ctx.phone, promo, h.horizon_months, taxes.sales_tax_pct) : null;

  const warnings: string[] = [];
  let promoApplied: PromoApplied = 'none';
  const months: MonthBreakdown[] = [];
  let totalCash = 0;

  for (let m = 1; m <= h.horizon_months; m++) {
    const rate = serviceRateCents(plan, lines, m, asOf);
    if (rate.cents === null) return ineligible(plan, `no price for ${lines} line(s)`);
    promoApplied = rate.promo;

    const service = rate.cents;
    const autopay = Math.min(autopayCents, service);
    const oneTime = m === 1 ? activationCents : 0;
    const taxable = service - autopay + feeCents + addonCents;
    const taxesAnd911 = plan.taxes_included ? 0 : pctOf(taxable, taxes.combined_fed_state_local_pct) + flat911Cents;

    const devicePayment = device?.payment[m - 1] ?? 0;
    const deviceCredit = device?.credit[m - 1] ?? 0;
    const deviceSalesTax = m === 1 ? (device?.salesTax ?? 0) : 0;
    const exitPayoff = m === h.horizon_months ? (device?.exitPayoff ?? 0) : 0;

    const cash =
      service - autopay + feeCents + oneTime + taxesAnd911 + addonCents + devicePayment - deviceCredit + deviceSalesTax + exitPayoff;
    totalCash += cash;

    months.push({
      month: m,
      service: toUsd(service),
      autopay_discount: toUsd(autopay),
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

  if (promoApplied === 'expired') warnings.push('offer_expired_standard_rate_used');
  if (plan.intro_months !== undefined && h.horizon_months > plan.intro_months && promoApplied === 'intro') {
    warnings.push('intro_price_ends_within_horizon');
  }
  if (device && device.outcome.forfeited_credits > 0) warnings.push('device_credits_forfeited_if_leaving_at_horizon');
  if (device && device.exitPayoff > 0) warnings.push('device_balance_due_if_leaving_at_horizon');

  const perkValueCents = toCents(perks.monthly_value) * h.horizon_months;
  return {
    plan_id: plan.id,
    carrier: plan.carrier,
    eligible: true,
    ineligible_reason: null,
    promo_applied: promoApplied,
    months,
    total_cash: toUsd(totalCash),
    perks,
    total_perk_value: toUsd(perkValueCents),
    total_net_of_perks: toUsd(totalCash - perkValueCents),
    device: device?.outcome ?? null,
    warnings,
  };
}

// ---------------------------------------------------------------------------
// Ranking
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
