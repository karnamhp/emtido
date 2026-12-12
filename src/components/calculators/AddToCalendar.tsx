import type { TcoResult } from '../../engines/wireless-tco';
import type { WirelessPlan } from '../../schemas/wireless-plan';
import { addMonthsUtc, generateIcs, type IcsEvent } from './ics';

/** Reminder events derived from a TCO result and a sign-up date. */
export function reminderEvents(plan: WirelessPlan, result: TcoResult, signupAt: number): IcsEvent[] {
  const events: IcsEvent[] = [];
  if (plan.intro_months !== undefined && result.promo_applied === 'intro') {
    events.push({
      uid: `intro-end-${plan.id}`,
      summary: `${plan.carrier_name} intro price ends`,
      description: `Intro pricing on ${plan.plan_name} ends. Re-check your bill and compare plans on Emtido.`,
      date: addMonthsUtc(signupAt, plan.intro_months),
      url: plan.source_url,
    });
  }
  if (result.device?.unlock_after_days != null) {
    events.push({
      uid: `unlock-${plan.id}-${result.device.phone_slug}`,
      summary: 'Phone may be eligible to unlock',
      description: 'Earliest unlock date under the carrier policy on file. Confirm with the carrier.',
      date: signupAt + result.device.unlock_after_days * 86_400_000,
    });
  }
  return events;
}

interface Props {
  plan: WirelessPlan;
  result: TcoResult;
}

export default function AddToCalendar({ plan, result }: Props) {
  const onClick = () => {
    const now = Date.now();
    const ics = generateIcs(reminderEvents(plan, result, now), now);
    const url = URL.createObjectURL(new Blob([ics], { type: 'text/calendar;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `emtido-${plan.id}-reminders.ics`;
    a.click();
    URL.revokeObjectURL(url);
  };
  const disabled = reminderEvents(plan, result, 0).length === 0;
  return (
    <button type="button" onClick={onClick} disabled={disabled} class="rounded border px-3 py-1.5 text-sm disabled:opacity-50">
      Add reminders (.ics)
    </button>
  );
}
