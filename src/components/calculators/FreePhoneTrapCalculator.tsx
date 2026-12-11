/** Free Phone Trap: same plan, "free" promo phone vs. buying unlocked, month by month. */
import { computeTco } from '../../engines/wireless-tco';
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
  const promoPlans = plans.filter((pl) => phone.device_promos.some((d) => d.eligible_plan_ids.includes(pl.id)));

  return (
    <div class="space-y-6" data-as-of={isoDate(now)}>
      {promoPlans.length === 0 && <p class="text-sm">No carrier promos on file for {phone.model_name}.</p>}
      {promoPlans.map((plan) => {
        const withPromo = computeTco(plan, { household: h, taxes: row, perkCatalog, asOf: now, phone });
        const unlocked = computeTco(plan, {
          household: h,
          taxes: row,
          perkCatalog,
          asOf: now,
          phone: { ...phone, device_promos: [] },
        });
        if (!withPromo.eligible || !unlocked.eligible) return null;
        const diff = withPromo.total_cash - unlocked.total_cash;
        return (
          <section key={plan.id} class="rounded border p-4">
            <h3 class="font-semibold">{plan.carrier_name} {plan.plan_name}</h3>
            <dl class="mt-2 grid grid-cols-2 gap-2 text-sm">
              <dt>"Free" phone promo, {h.horizon_months} mo</dt>
              <dd>{usd(withPromo.total_cash)}</dd>
              <dt>Buy unlocked, same plan</dt>
              <dd>{usd(unlocked.total_cash)}</dd>
              <dt>Difference</dt>
              <dd>{diff >= 0 ? `${usd(diff)} more with promo` : `${usd(-diff)} less with promo`}</dd>
              <dt>Credits lost if you leave at month {h.horizon_months}</dt>
              <dd>{usd(withPromo.device?.forfeited_credits ?? 0)}</dd>
              <dt>Earliest unlock</dt>
              <dd>{withPromo.device?.unlock_after_days != null ? `day ${withPromo.device.unlock_after_days}` : '—'}</dd>
            </dl>
            <div class="mt-3">
              <AddToCalendar plan={plan} result={withPromo} />
            </div>
          </section>
        );
      })}
    </div>
  );
}
