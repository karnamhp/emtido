/**
 * Hydrated island for a single promo-sensitive figure. SSR renders the figure
 * as of build time (labelled), then the client recomputes with Date.now() and
 * the shared household state. Prose must never hardcode these numbers.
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

export default function LiveFigure({ plan, figure, perkCatalog, taxStates, phones, initialHousehold, ssrNow }: Props) {
  const now = useClientNow(ssrNow);
  const [household] = useHousehold(initialHousehold);
  const { row, missing } = taxRowFor(taxStates, household.state);
  const phone = phones.find((p) => p.slug === household.phone) ?? null;
  const result = computeTco(plan, { household, taxes: row, perkCatalog, asOf: now, phone });
  const value = pick(result, figure);
  const expired = isOfferExpired(plan.offer_ends_at, now);

  return (
    <span class="inline-flex items-baseline gap-1.5" data-live-figure={figure} data-as-of={isoDate(now)}>
      <strong>{value === null ? '—' : usd(value)}</strong>
      {expired && <span class="text-xs text-red-700">offer ended; standard price shown</span>}
      {missing && <span class="text-xs text-amber-800">excl. taxes (no {household.state} data)</span>}
      <FreshnessBadge verifiedAt={plan.verified_at} now={now} example={plan.example} />
    </span>
  );
}
