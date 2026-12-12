/**
 * Hydrated island for a single promo-sensitive figure. SSR renders the figure
 * as of build time (labelled), then the client recomputes with Date.now() and
 * either the shared household state or an isolated scenario preset.
 * Prose must never hardcode these numbers.
 */
import { computeTco, type TcoResult } from '../engines/wireless-tco';
import { isOfferExpired } from '../lib/freshness';
import { isoDate, usd } from '../lib/format';
import { taxRowFor } from '../lib/taxes';
import type { HouseholdInput } from '../schemas/household';
import type { Phone } from '../schemas/phone';
import type { StateWirelessTaxes } from '../schemas/state-taxes';
import type { StreamingPerk } from '../schemas/streaming-perk';
import type { WirelessPlan } from '../schemas/wireless-plan';
import FreshnessBadge from './FreshnessBadge';
import { useClientNow, useHousehold } from './hooks';

export type FigureKind = 'month1_cash' | 'upfront_cash_due' | 'total_cash' | 'total_net_of_perks' | 'monthly_after_intro';

interface Props {
  plan: WirelessPlan;
  figure: FigureKind;
  perkCatalog: Record<string, StreamingPerk>;
  taxStates: StateWirelessTaxes['states'];
  phones: Phone[];
  initialHousehold: HouseholdInput;
  ssrNow: number;
  /** When true, always computes against initialHousehold instead of the shared page store. */
  isolated?: boolean | undefined;
  /** Hide the freshness pill for compact inline prose (date still in title & data-as-of). */
  inline?: boolean | undefined;
}

function pick(result: TcoResult, figure: FigureKind): number | null {
  if (!result.eligible) return null;
  switch (figure) {
    case 'month1_cash':
      return result.months[0]?.cash_total ?? null;
    case 'upfront_cash_due':
      return result.upfront_cash_due;
    case 'total_cash':
      return result.total_cash;
    case 'total_net_of_perks':
      return result.total_net_of_perks;
    case 'monthly_after_intro':
      return result.months.at(-1)?.cash_total ?? null;
  }
}

export default function LiveFigure({
  plan,
  figure,
  perkCatalog,
  taxStates,
  phones,
  initialHousehold,
  ssrNow,
  isolated = false,
  inline = false,
}: Props) {
  const now = useClientNow(ssrNow);
  const [sharedHousehold] = useHousehold(initialHousehold);
  const household = isolated ? initialHousehold : sharedHousehold;
  const { row, missing } = taxRowFor(taxStates, household.state);
  const phone = phones.find((p) => p.slug === household.phone) ?? null;
  const result = computeTco(plan, { household, taxes: row, perkCatalog, asOf: now, phone });
  const value = pick(result, figure);
  const expired = isOfferExpired(plan.offer_ends_at, now);

  return (
    <span
      class="inline-flex flex-wrap items-baseline gap-1"
      data-live-figure={figure}
      data-plan-id={plan.id}
      data-as-of={isoDate(now)}
      title={`${plan.carrier_name} ${plan.plan_name} · ${household.lines}L · ${household.state} · ${household.horizon_months}mo · verified ${plan.verified_at}`}
    >
      <strong class="font-semibold text-slate-900">{value === null ? '—' : usd(value)}</strong>
      {expired && <span class="text-xs text-red-700">(offer ended; standard price)</span>}
      {missing && <span class="text-xs text-amber-800">(excl. taxes)</span>}
      {!inline && <FreshnessBadge verifiedAt={plan.verified_at} now={now} example={plan.example} />}
    </span>
  );
}
