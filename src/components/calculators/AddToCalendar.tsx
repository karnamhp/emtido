import { useState } from 'preact/hooks';
import type { TcoResult } from '../../engines/wireless-tco';
import { trackEvent } from '../../lib/analytics';
import { isoDate } from '../../lib/format';
import type { HouseholdInput } from '../../schemas/household';
import type { DevicePromo } from '../../schemas/phone';
import type { WirelessPlan } from '../../schemas/wireless-plan';
import { buildIcsReminderUrl } from '../../state/household';
import { REMINDER_LEAD_DAYS, addMonthsUtc, generateIcs, subtractDaysUtc, type IcsEvent } from './ics';

export interface ReminderOptions {
  /** Device promo metadata when reminders should include bill-credit term end. */
  promo?: DevicePromo | null | undefined;
  /** Emtido receipt URL (with utm_source=ics&utm_medium=reminder) attached to calendar events. */
  reminderUrl?: string | undefined;
}

/**
 * Reminder events derived from a TCO result and a user start date.
 * Intro-price cliffs, first-term prepay renewals, and device bill-credit terms
 * are scheduled 30 days prior (`user_start_date + months − 30d`).
 */
export function reminderEvents(
  plan: WirelessPlan,
  result: TcoResult,
  signupAt: number,
  opts: ReminderOptions = {},
): IcsEvent[] {
  const events: IcsEvent[] = [];
  const linkUrl = opts.reminderUrl ?? plan.source_url;
  const linkNote = opts.reminderUrl ? ` Re-run your household math: ${opts.reminderUrl}` : '';

  if (plan.intro_months !== undefined && result.promo_applied === 'intro') {
    const cliffDate = addMonthsUtc(signupAt, plan.intro_months);
    events.push({
      uid: `intro-end-${plan.id}`,
      summary: `${plan.carrier_name} ${plan.plan_name} intro rate ends in ${REMINDER_LEAD_DAYS}d`,
      description: `Intro pricing on ${plan.carrier_name} ${plan.plan_name} ends on ${isoDate(cliffDate)}. Review your bill and compare plans before the rate increases.${linkNote}`,
      date: subtractDaysUtc(cliffDate, REMINDER_LEAD_DAYS, signupAt),
      url: linkUrl,
    });
  }

  const firstTermPrepay = plan.prepay_schedules.find((s) => s.first_term_only);
  if (firstTermPrepay) {
    const renewDate = addMonthsUtc(signupAt, firstTermPrepay.term_months);
    events.push({
      uid: `prepay-renew-${plan.id}-${firstTermPrepay.term_months}m`,
      summary: `${plan.carrier_name} ${plan.plan_name} ${firstTermPrepay.term_months}-mo prepay renews in ${REMINDER_LEAD_DAYS}d`,
      description: `Your initial ${firstTermPrepay.term_months}-month prepay term on ${plan.carrier_name} ${plan.plan_name} renews on ${isoDate(renewDate)}. Decide whether to renew or port out before auto-renewal.${linkNote}`,
      date: subtractDaysUtc(renewDate, REMINDER_LEAD_DAYS, signupAt),
      url: linkUrl,
    });
  }

  if (opts.promo && result.device?.promo_id === opts.promo.id && opts.promo.trade_in_delivery === 'monthly_credits') {
    const termEnd = addMonthsUtc(signupAt, opts.promo.credit_months);
    events.push({
      uid: `device-credits-end-${plan.id}-${result.device.phone_slug}-${opts.promo.id}`,
      summary: `${plan.carrier_name} ${opts.promo.credit_months}-mo device bill credits finish in ${REMINDER_LEAD_DAYS}d`,
      description: `Your ${opts.promo.credit_months}-month device bill-credit lock-in ends on ${isoDate(termEnd)}. Once paid off and unlocked, compare BYOD MVNO rates.${linkNote}`,
      date: subtractDaysUtc(termEnd, REMINDER_LEAD_DAYS, signupAt),
      url: linkUrl,
    });
  }

  if (result.device?.unlock_after_days != null && result.device.unlock_after_days > 0) {
    events.push({
      uid: `unlock-${plan.id}-${result.device.phone_slug}`,
      summary: `${plan.carrier_name} earliest phone unlock window opens`,
      description: `Day ${result.device.unlock_after_days} active-service threshold under the carrier unlock policy on file (payoff may also be required — confirm with ${plan.carrier_name}).${linkNote}`,
      date: signupAt + result.device.unlock_after_days * 86_400_000,
      url: linkUrl,
    });
  }

  return events;
}

interface Props {
  plan: WirelessPlan;
  result: TcoResult;
  household?: HouseholdInput | undefined;
  promo?: DevicePromo | null | undefined;
  compact?: boolean | undefined;
}

export default function AddToCalendar({ plan, result, household, promo, compact = false }: Props) {
  const [startDateStr, setStartDateStr] = useState(() => isoDate(Date.now()));
  const sampleEvents = reminderEvents(plan, result, Date.parse('2026-12-12T00:00:00Z'), { promo });
  const disabled = sampleEvents.length === 0;

  const onClick = () => {
    const now = Date.now();
    const parsedStart = Date.parse(`${startDateStr}T00:00:00Z`);
    const signupAt = Number.isFinite(parsedStart) ? parsedStart : now;
    const reminderUrl =
      typeof window !== 'undefined' && household ? buildIcsReminderUrl(window.location.href, household) : undefined;
    const events = reminderEvents(plan, result, signupAt, { promo, reminderUrl });
    if (events.length === 0) return;
    const ics = generateIcs(events, now);
    const url = URL.createObjectURL(new Blob([ics], { type: 'text/calendar;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `emtido-${plan.id}-reminders.ics`;
    a.click();
    URL.revokeObjectURL(url);
    trackEvent('ics_downloaded', { plan_id: plan.id, event_count: events.length });
  };

  if (disabled) {
    return compact ? null : (
      <span class="text-xs text-slate-500">No intro cliff or credit lock-in reminder needed for this plan.</span>
    );
  }

  return (
    <div class="inline-flex flex-wrap items-center gap-2">
      {!compact && (
        <label class="inline-flex items-center gap-1.5 text-xs text-slate-600">
          Start date
          <input
            type="date"
            value={startDateStr}
            onInput={(e) => setStartDateStr((e.currentTarget as HTMLInputElement).value)}
            class="rounded border border-slate-300 px-2 py-1 text-xs text-slate-900"
          />
        </label>
      )}
      <button
        type="button"
        onClick={onClick}
        class="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50"
        title="Downloads a local .ics file scheduled 30 days before your promo cliff or credit term ends. Nothing is sent to a server."
      >
        Download .ics reminder ({sampleEvents.length})
      </button>
    </div>
  );
}
