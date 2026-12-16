/**
 * Pure, deterministic Markdown receipt & plain-English summary formatters.
 * Designed for 1-click pasting into community replies (r/NoContract,
 * r/personalfinance, r/Frugal) with zero marketing fluff or affiliate URLs.
 * MUST NOT import affiliates/**.
 */
import type { FreePhoneTrapComparison, TcoResult } from '../engines/wireless-tco';
import type { HouseholdInput } from '../schemas/household';
import type { Phone } from '../schemas/phone';
import type { WirelessPlan } from '../schemas/wireless-plan';
import { isoDate, usd } from './format';
import { taxModeShortLabel } from './taxes';

const AUTOPAY_LABELS: Record<HouseholdInput['autopay'], string> = {
  none: 'No AutoPay',
  ach: 'ACH / Bank AutoPay',
  debit: 'Debit AutoPay',
  credit: 'Credit Card AutoPay',
};

const NETWORK_LABELS: Record<WirelessPlan['host_network'], string> = {
  att: 'AT&T',
  tmobile: 'T-Mobile',
  verizon: 'Verizon',
  multi_network: 'Multi-network',
};

export function hostNetworkLabel(net: WirelessPlan['host_network']): string {
  return NETWORK_LABELS[net];
}

export function formatAllowance(gb: number | 'unlimited'): string {
  return gb === 'unlimited' ? 'Unlimited' : `${gb} GB`;
}

/**
 * Deterministic 1-sentence summary for a single plan result (replaces AI verdicts).
 */
export function deterministicPlanSummary(plan: WirelessPlan, result: TcoResult, household: HouseholdInput): string {
  const lineWord = household.lines === 1 ? '1 line' : `${household.lines} lines`;
  const parts: string[] = [
    `${plan.carrier_name} ${plan.plan_name} (${NETWORK_LABELS[plan.host_network]} network) for ${lineWord} in ${household.state} over ${household.horizon_months} mo: ${usd(result.normalized_monthly_avg)}/mo avg net of perks (${usd(result.total_net_of_perks)} total, ${usd(result.upfront_cash_due)} upfront/Mo 1).`,
  ];
  if (result.total_perk_value > 0) {
    parts.push(`Includes ${usd(result.total_perk_value)} in household streaming value.`);
  }
  if (result.savings_vs_current_service !== null) {
    const monthlyDelta = result.savings_vs_current_service / household.horizon_months;
    if (result.savings_vs_current_service > 0) {
      parts.push(
        `Saves ${usd(result.savings_vs_current_service)} (${usd(monthlyDelta)}/mo) vs. your current service-only bill.`,
      );
    } else if (result.savings_vs_current_service < 0) {
      parts.push(
        `Costs ${usd(-result.savings_vs_current_service)} (${usd(-monthlyDelta)}/mo) more than your current service-only bill.`,
      );
    } else {
      parts.push('Matches your current service-only bill.');
    }
  }
  return parts.join(' ');
}

function householdHeaderLines(h: HouseholdInput, asOf: number): string[] {
  const lineWord = h.lines === 1 ? '1 line' : `${h.lines} lines`;
  const status = h.is_port_in ? 'Switching / Porting in' : 'Existing customer';
  const net = h.host_network_filter === 'any' ? 'Any network' : `${h.host_network_filter.toUpperCase()} network`;
  const lines = [
    `**Assumptions (as of ${isoDate(asOf)}):** ${lineWord} · ${h.state} · ${h.horizon_months} months · ${AUTOPAY_LABELS[h.autopay]} · ${status} · ${net} · Taxes: ${taxModeShortLabel(h.tax_mode)}`,
  ];
  if (h.current_bill !== null) {
    const svc = Math.max(0, h.current_bill - h.current_device_installments);
    lines.push(
      `**Current baseline:** ${usd(h.current_bill)}/mo total − ${usd(h.current_device_installments)}/mo device loans = **${usd(svc)}/mo service-only** (${usd(svc * h.horizon_months)} over ${h.horizon_months} mo)`,
    );
  }
  if (h.min_high_speed_gb > 0 || h.min_hotspot_gb > 0) {
    lines.push(
      `**Data floors:** ≥ ${h.min_high_speed_gb} GB high-speed/line · ≥ ${h.min_hotspot_gb} GB hotspot/line`,
    );
  }
  if (h.wanted_services.length > 0) {
    lines.push(`**Household streaming already paid for:** ${h.wanted_services.join(', ')}`);
  }
  return lines;
}

/**
 * Copy-pasteable Markdown breakdown for the ranked Wireless Plans table.
 */
export function formatPlansMarkdownReceipt(opts: {
  ranked: readonly TcoResult[];
  plansById: Readonly<Record<string, WirelessPlan>>;
  household: HouseholdInput;
  asOf: number;
  maxRows?: number;
  shareUrl?: string;
}): string {
  const { ranked, plansById, household, asOf, maxRows = 8, shareUrl } = opts;
  const rows = ranked.slice(0, maxRows);
  const hasSavings = household.current_bill !== null;
  const out: string[] = [
    `### US Wireless ${household.horizon_months}-Month Total Cost Breakdown`,
    '',
    ...householdHeaderLines(household, asOf),
    '',
  ];

  if (rows.length === 0) {
    out.push('_No eligible plans matched these filters._');
    return out.join('\n');
  }

  const header = hasSavings
    ? '| # | Plan (Network) | Upfront / Mo 1 | Monthly Avg | Total Net of Perks | Savings vs. Current |'
    : '| # | Plan (Network) | Upfront / Mo 1 | Monthly Avg | Total Cash | Total Net of Perks |';
  const sep = '|---:|---|---:|---:|---:|---:|';
  out.push(header, sep);

  rows.forEach((r, idx) => {
    const plan = plansById[r.plan_id];
    const name = plan ? `${plan.carrier_name} ${plan.plan_name} (${NETWORK_LABELS[plan.host_network]})` : r.plan_id;
    if (hasSavings) {
      const sav =
        r.savings_vs_current_service === null
          ? '—'
          : r.savings_vs_current_service >= 0
            ? `+${usd(r.savings_vs_current_service)}`
            : `-${usd(-r.savings_vs_current_service)}`;
      out.push(
        `| ${idx + 1} | ${name} | ${usd(r.upfront_cash_due)} | ${usd(r.normalized_monthly_avg)}/mo | ${usd(r.total_net_of_perks)} | ${sav} |`,
      );
    } else {
      out.push(
        `| ${idx + 1} | ${name} | ${usd(r.upfront_cash_due)} | ${usd(r.normalized_monthly_avg)}/mo | ${usd(r.total_cash)} | ${usd(r.total_net_of_perks)} |`,
      );
    }
  });

  const top = rows[0]!;
  const topPlan = plansById[top.plan_id];
  if (topPlan) {
    out.push('', `**Lowest net total:** ${deterministicPlanSummary(topPlan, top, household)}`);
  }
  out.push(
    '',
    '_Models uniform plan tier across lines; taxes/fees applied per plan rules. Estimates only — verify on carrier site._',
  );
  if (shareUrl) {
    out.push(`_Receipt link: ${shareUrl}_`);
  }
  return out.join('\n');
}

/**
 * Copy-pasteable Markdown breakdown for the Free Phone Trap comparison.
 */
export function formatFreePhoneMarkdownReceipt(opts: {
  phone: Phone;
  comparisons: readonly FreePhoneTrapComparison[];
  plansById: Readonly<Record<string, WirelessPlan>>;
  household: HouseholdInput;
  asOf: number;
  shareUrl?: string;
}): string {
  const { phone, comparisons, plansById, household, asOf, shareUrl } = opts;
  const financed = Math.min(household.financed_phones_count, household.lines);
  const out: string[] = [
    `### "Free Phone Trap" Audit: ${phone.maker_name} ${phone.model_name} (${usd(phone.unlocked_msrp)} unlocked MSRP)`,
    '',
    ...householdHeaderLines(household, asOf),
    `**Phones modeled:** ${financed} · **Symmetric old-phone resale credit (unlocked path):** ${usd(household.old_phone_resale_value)}/phone`,
    '',
  ];

  if (comparisons.length === 0) {
    out.push(`_No eligible carrier promos on file for ${phone.model_name} under these filters._`);
    return out.join('\n');
  }

  out.push(
    '| Carrier Promo (Cheapest Eligible Tier) | Carrier Leave @ Mo ' +
      `${household.horizon_months}` +
      ' | Stay Full Term | Unlocked + Same Plan | Unlocked + Best Plan | Exit Buyout |',
    '|---|---:|---:|---:|---:|---:|',
  );

  for (const c of comparisons) {
    const locked = plansById[c.locked_in_plan_id];
    const lockedLabel = locked ? `${locked.carrier_name} ${locked.plan_name}` : c.locked_in_plan_id;
    const fullTerm =
      c.promo_full_term !== null
        ? `${usd(c.promo_full_term.total_net_of_perks)} (${c.promo_full_term.months.length} mo)`
        : '—';
    const bestUnl = c.best_unlocked_at_horizon
      ? (() => {
          const bp = plansById[c.best_unlocked_at_horizon.plan_id];
          const bn = bp ? `${bp.carrier_name} ${bp.plan_name}` : c.best_unlocked_at_horizon.plan_id;
          return `${usd(c.best_unlocked_at_horizon.total_net_of_perks)} (${bn})`;
        })()
      : '—';
    const buyout = usd(c.promo_at_horizon.device?.early_exit_buyout ?? 0);
    out.push(
      `| ${lockedLabel} | ${usd(c.promo_at_horizon.total_net_of_perks)} | ${fullTerm} | ${usd(c.same_plan_unlocked_at_horizon.total_net_of_perks)} | ${bestUnl} | ${buyout} |`,
    );
  }

  out.push(
    '',
    '_Upfront MSRP sales tax applied on both paths. Early-exit buyout includes remaining principal only (forfeited monthly credits are never double-counted)._',
  );
  if (shareUrl) {
    out.push(`_Receipt link: ${shareUrl}_`);
  }
  return out.join('\n');
}
