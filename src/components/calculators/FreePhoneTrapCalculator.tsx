/** Free Phone Trap: locked-in carrier promo vs. buying unlocked, across leave-early and full-term horizons. */
import { compareFreePhoneTrap } from '../../engines/wireless-tco';
import { isoDate, usd } from '../../lib/format';
import { taxRowFor } from '../../lib/taxes';
import type { HouseholdInput } from '../../schemas/household';
import type { Phone } from '../../schemas/phone';
import type { StateWirelessTaxes } from '../../schemas/state-taxes';
import type { StreamingPerk } from '../../schemas/streaming-perk';
import type { WirelessPlan } from '../../schemas/wireless-plan';
import { useClientNow, useHousehold } from '../hooks';
import AddToCalendar from './AddToCalendar';

interface Props {
  plans: WirelessPlan[];
  phones: Phone[];
  perkCatalog: Record<string, StreamingPerk>;
  taxStates: StateWirelessTaxes['states'];
  initialHousehold: HouseholdInput;
  ssrNow: number;
}

export default function FreePhoneTrapCalculator({ plans, phones, perkCatalog, taxStates, initialHousehold, ssrNow }: Props) {
  const now = useClientNow(ssrNow);
  const [h] = useHousehold(initialHousehold);
  const phone = phones.find((p) => p.slug === h.phone) ?? phones[0] ?? null;
  if (!phone) return <p class="text-sm">No phones in the dataset yet.</p>;
  const { row } = taxRowFor(taxStates, h.state);
  const byId = Object.fromEntries(plans.map((p) => [p.id, p]));
  const comparisons = compareFreePhoneTrap(plans, phone, { household: h, taxes: row, perkCatalog, asOf: now });

  return (
    <div class="space-y-6" data-as-of={isoDate(now)}>
      {comparisons.length === 0 && <p class="text-sm">No eligible carrier promos on file for {phone.model_name}.</p>}
      {comparisons.map((c) => {
        const plan = byId[c.locked_in_plan_id]!;
        const unlockedPlan = c.best_unlocked_at_horizon ? byId[c.best_unlocked_at_horizon.plan_id] : null;
        const diffSamePlan = c.promo_at_horizon.total_net_of_perks - c.same_plan_unlocked_at_horizon.total_net_of_perks;
        const fullTermMonths = c.promo_full_term?.months.length ?? null;
        return (
          <section key={`${c.carrier}-${c.promo_id}`} class="rounded border p-4">
            <h3 class="font-semibold">
              {plan.carrier_name} {plan.plan_name} <span class="text-xs font-normal text-slate-500">(cheapest promo-eligible tier)</span>
            </h3>
            <dl class="mt-2 grid grid-cols-2 gap-2 text-sm">
              <dt>Leave at Month {h.horizon_months} (incl. remaining balance buyout)</dt>
              <dd>{usd(c.promo_at_horizon.total_net_of_perks)}</dd>
              {c.promo_full_term && fullTermMonths !== null && (
                <>
                  <dt>Stay Full {fullTermMonths}-Month Term</dt>
                  <dd>{usd(c.promo_full_term.total_net_of_perks)}</dd>
                </>
              )}
              <dt>Buy unlocked, same plan ({h.horizon_months} mo)</dt>
              <dd>{usd(c.same_plan_unlocked_at_horizon.total_net_of_perks)}</dd>
              {c.best_unlocked_at_horizon && unlockedPlan && (
                <>
                  <dt>Best unlocked + {unlockedPlan.carrier_name} {unlockedPlan.plan_name} ({h.horizon_months} mo)</dt>
                  <dd>{usd(c.best_unlocked_at_horizon.total_net_of_perks)}</dd>
                </>
              )}
              <dt>Difference vs. unlocked on same plan</dt>
              <dd>{diffSamePlan >= 0 ? `${usd(diffSamePlan)} more with promo` : `${usd(-diffSamePlan)} less with promo`}</dd>
              <dt>Remaining device balance due at Month {h.horizon_months}</dt>
              <dd>{usd(c.promo_at_horizon.device?.early_exit_buyout ?? 0)}</dd>
              <dt>Unearned credits forfeited at Month {h.horizon_months} (info only)</dt>
              <dd>{usd(c.promo_at_horizon.device?.forfeited_credits ?? 0)}</dd>
              <dt>Earliest unlock</dt>
              <dd>{c.promo_at_horizon.device?.unlock_after_days != null ? `day ${c.promo_at_horizon.device.unlock_after_days}` : '—'}</dd>
            </dl>
            <div class="mt-3">
              <AddToCalendar plan={plan} result={c.promo_at_horizon} />
            </div>
          </section>
        );
      })}
    </div>
  );
}
