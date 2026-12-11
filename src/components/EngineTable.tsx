/**
 * Hydrated ranking table. SSR output is a complete, readable table as of
 * build time; the client re-ranks with Date.now() and shared household state.
 */
import { pickTopWinner, rankPlans } from '../engines/wireless-tco';
import { isOfferExpired } from '../lib/freshness';
import { isoDate, usd } from '../lib/format';
import { taxRowFor } from '../lib/taxes';
import type { HouseholdInput } from '../schemas/household';
import type { Phone } from '../schemas/phone';
import type { StateWirelessTaxes } from '../schemas/state-taxes';
import type { StreamingPerk } from '../schemas/streaming-perk';
import type { WirelessPlan } from '../schemas/wireless-plan';
import FreshnessBadge from './FreshnessBadge';
import OutboundCta from './OutboundCta';
import { useClientNow, useHousehold } from './hooks';

interface Props {
  plans: WirelessPlan[];
  perkCatalog: Record<string, StreamingPerk>;
  taxStates: StateWirelessTaxes['states'];
  phones: Phone[];
  initialHousehold: HouseholdInput;
  ssrNow: number;
}

export default function EngineTable({ plans, perkCatalog, taxStates, phones, initialHousehold, ssrNow }: Props) {
  const now = useClientNow(ssrNow);
  const [household] = useHousehold(initialHousehold);
  const { row, missing } = taxRowFor(taxStates, household.state);
  const phone = phones.find((p) => p.slug === household.phone) ?? null;
  const ranked = rankPlans(plans, { household, taxes: row, perkCatalog, asOf: now, phone });
  const byId = Object.fromEntries(plans.map((p) => [p.id, p]));
  const winner = pickTopWinner(ranked, byId, now);

  return (
    <div class="overflow-x-auto" data-engine-table data-as-of={isoDate(now)}>
      <p class="mb-2 text-sm text-slate-600">
        {household.lines} line(s) · {household.state} · {household.horizon_months} months · computed {isoDate(now)}
        {missing && <span class="ml-2 text-amber-800">Taxes not included: no verified {household.state} tax data.</span>}
      </p>
      {winner === null && (
        <p class="mb-2 text-sm text-slate-600">No Top Winner: no eligible plan has data verified within 45 days.</p>
      )}
      <table class="w-full border-collapse text-sm">
        <thead>
          <tr class="border-b text-left">
            <th class="py-2 pr-3">#</th>
            <th class="py-2 pr-3">Plan</th>
            <th class="py-2 pr-3">Total cash</th>
            <th class="py-2 pr-3">Net of perks</th>
            <th class="py-2 pr-3">Data</th>
            <th class="py-2 pr-3"></th>
          </tr>
        </thead>
        <tbody>
          {ranked.map((r, i) => {
            const plan = byId[r.plan_id]!;
            return (
              <tr key={r.plan_id} class="border-b align-top" data-plan-id={r.plan_id}>
                <td class="py-2 pr-3">{i + 1}</td>
                <td class="py-2 pr-3">
                  <div class="font-medium">
                    {plan.carrier_name} {plan.plan_name}
                    {winner?.plan_id === r.plan_id && (
                      <span class="ml-2 rounded bg-emerald-600 px-1.5 py-0.5 text-xs text-white">Top Winner</span>
                    )}
                  </div>
                  {isOfferExpired(plan.offer_ends_at, now) && (
                    <div class="text-xs text-red-700">Offer ended: standard price used</div>
                  )}
                  {r.warnings.includes('intro_price_ends_within_horizon') && (
                    <div class="text-xs text-amber-800">Intro price ends after {plan.intro_months} months</div>
                  )}
                </td>
                <td class="py-2 pr-3">{usd(r.total_cash)}</td>
                <td class="py-2 pr-3">{usd(r.total_net_of_perks)}</td>
                <td class="py-2 pr-3">
                  <FreshnessBadge verifiedAt={plan.verified_at} now={now} example={plan.example} />
                </td>
                <td class="py-2 pr-3">
                  <OutboundCta
                    planId={plan.id}
                    carrier={plan.carrier}
                    carrierName={plan.carrier_name}
                    sourceUrl={plan.source_url}
                    example={plan.example}
                  />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
