/**
 * Free Phone Trap: locked-in carrier promo vs. buying unlocked, across
 * leave-early (horizon) and full-term financing horizons.
 * MUST NOT import affiliates/** (delegates outbound links solely to OutboundCta).
 */
import { useState } from 'preact/hooks';
import { compareFreePhoneTrap } from '../../engines/wireless-tco';
import { trackEvent } from '../../lib/analytics';
import { isoDate, usd } from '../../lib/format';
import { formatFreePhoneMarkdownReceipt } from '../../lib/markdown-receipt';
import { taxRowFor } from '../../lib/taxes';
import { US_STATE_CODES } from '../../schemas/common';
import type { HouseholdInput } from '../../schemas/household';
import type { Phone } from '../../schemas/phone';
import type { StateWirelessTaxes } from '../../schemas/state-taxes';
import type { StreamingPerk } from '../../schemas/streaming-perk';
import type { WirelessPlan } from '../../schemas/wireless-plan';
import { buildShareUrl, buildSyncedPathUrl } from '../../state/household';
import FreshnessBadge from '../FreshnessBadge';
import OutboundCta from '../OutboundCta';
import { useClientNow, useHousehold } from '../hooks';
import AddToCalendar from './AddToCalendar';

interface Props {
  plans: WirelessPlan[];
  phones: Phone[];
  /** Optional default evergreen phone slug (used on Pages 4 & 5). */
  defaultPhoneSlug?: string | undefined;
  perkCatalog: Record<string, StreamingPerk>;
  taxStates: StateWirelessTaxes['states'];
  initialHousehold: HouseholdInput;
  ssrNow: number;
  caption?: string | undefined;
  /** When true, holds independent local scenario state + inline tweak bar (for multi-calculator Core Pages). */
  isolated?: boolean | undefined;
}

function formatUnlockPolicy(minDays: number, requiresPaidOff: boolean): string {
  if (requiresPaidOff && minDays === 0) return 'Requires full payoff (0-day wait after payoff)';
  if (requiresPaidOff) return `Requires full payoff + ${minDays} days active`;
  return `${minDays} days active`;
}

export default function FreePhoneTrapCalculator({
  plans,
  phones,
  defaultPhoneSlug,
  perkCatalog,
  taxStates,
  initialHousehold,
  ssrNow,
  caption,
  isolated = false,
}: Props) {
  const now = useClientNow(ssrNow);
  const [sharedH] = useHousehold(initialHousehold);
  const [localH, setLocalH] = useState<HouseholdInput>({
    ...initialHousehold,
    phone: initialHousehold.phone ?? defaultPhoneSlug ?? phones[0]?.slug ?? null,
  });
  const [copiedMd, setCopiedMd] = useState(false);

  const h = isolated ? localH : sharedH;
  const patchLocal = (patch: Partial<HouseholdInput>) => {
    setLocalH((prev) => {
      const next = { ...prev, ...patch };
      trackEvent('calc_completed', {
        view: 'embedded_free_phone',
        lines: next.lines,
        horizon_months: next.horizon_months,
      });
      return next;
    });
  };

  const phone =
    phones.find((p) => p.slug === h.phone) ??
    (defaultPhoneSlug ? phones.find((p) => p.slug === defaultPhoneSlug) : undefined) ??
    phones[0] ??
    null;

  if (!phone) return <p class="text-sm text-slate-600">No phones in the dataset yet.</p>;

  const { row, missing } = taxRowFor(taxStates, h.state);
  const byId = Object.fromEntries(plans.map((p) => [p.id, p]));
  const comparisons = compareFreePhoneTrap(plans, phone, { household: h, taxes: row, perkCatalog, asOf: now });
  const financedCount = Math.min(h.financed_phones_count, h.lines);

  const copyMarkdown = async () => {
    const shareUrl = typeof window !== 'undefined' ? buildShareUrl(window.location.href, h) : undefined;
    const md = formatFreePhoneMarkdownReceipt({
      phone,
      comparisons,
      plansById: byId,
      household: h,
      asOf: now,
      ...(shareUrl ? { shareUrl } : {}),
    });
    await navigator.clipboard.writeText(md);
    trackEvent('markdown_copied', { view: 'free_phone', phone: phone.slug, isolated });
    setCopiedMd(true);
    setTimeout(() => setCopiedMd(false), 2000);
  };

  return (
    <div class="space-y-4" data-as-of={isoDate(now)}>
      {isolated && (
        <div class="flex flex-wrap items-center gap-2 rounded border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700">
          <label class="inline-flex items-center gap-1">
            Phone
            <select
              value={phone.slug}
              onChange={(e) => patchLocal({ phone: (e.currentTarget as HTMLSelectElement).value })}
              class="rounded border border-slate-300 bg-white px-1.5 py-1 text-xs"
            >
              {phones.map((p) => (
                <option key={p.slug} value={p.slug}>
                  {p.maker_name} {p.model_name}
                </option>
              ))}
            </select>
          </label>
          <label class="inline-flex items-center gap-1">
            Lines
            <select
              value={String(h.lines)}
              onChange={(e) => {
                const lines = Number((e.currentTarget as HTMLSelectElement).value);
                patchLocal({ lines, financed_phones_count: Math.min(h.financed_phones_count, lines) });
              }}
              class="rounded border border-slate-300 bg-white px-1.5 py-1 text-xs"
            >
              {[1, 2, 3, 4].map((n) => (
                <option key={n} value={String(n)}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <label class="inline-flex items-center gap-1">
            Phones
            <select
              value={String(financedCount)}
              onChange={(e) => patchLocal({ financed_phones_count: Number((e.currentTarget as HTMLSelectElement).value) })}
              class="rounded border border-slate-300 bg-white px-1.5 py-1 text-xs"
            >
              {Array.from({ length: Math.min(h.lines, 4) }, (_, idx) => idx + 1).map((n) => (
                <option key={n} value={String(n)}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <label class="inline-flex items-center gap-1">
            State
            <select
              value={h.state}
              onChange={(e) => patchLocal({ state: (e.currentTarget as HTMLSelectElement).value as HouseholdInput['state'] })}
              class="rounded border border-slate-300 bg-white px-1.5 py-1 text-xs"
            >
              {US_STATE_CODES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
          <label class="inline-flex items-center gap-1">
            Horizon
            <select
              value={String(h.horizon_months)}
              onChange={(e) => patchLocal({ horizon_months: Number((e.currentTarget as HTMLSelectElement).value) })}
              class="rounded border border-slate-300 bg-white px-1.5 py-1 text-xs"
            >
              <option value="24">24 mo</option>
              <option value="36">36 mo</option>
            </select>
          </label>
          <label class="inline-flex items-center gap-1">
            Resale $
            <input
              type="number"
              min={0}
              step="50"
              value={h.old_phone_resale_value}
              onInput={(e) => {
                const v = Number((e.currentTarget as HTMLInputElement).value);
                if (Number.isFinite(v) && v >= 0) patchLocal({ old_phone_resale_value: v });
              }}
              class="w-20 rounded border border-slate-300 bg-white px-1.5 py-1 text-xs"
            />
          </label>
          <a
            href={buildSyncedPathUrl('/us/wireless/free-phone-calculator/', h)}
            class="ml-auto font-medium text-slate-900 underline hover:text-slate-600"
          >
            Open full calculator →
          </a>
        </div>
      )}
      {/* Active audit summary header */}
      <div class="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs text-slate-700">
        <div>
          {caption && <div class="mb-0.5 font-semibold text-slate-900">{caption}</div>}
          <span>
            Auditing <strong>{phone.maker_name} {phone.model_name}</strong> ({usd(phone.unlocked_msrp)} unlocked MSRP) ·{' '}
            <strong>{financedCount}</strong> {financedCount === 1 ? 'phone' : 'phones'} across{' '}
            <strong>{h.lines}</strong> {h.lines === 1 ? 'line' : 'lines'} · {h.state} ({row.sales_tax_pct.toFixed(2)}% sales tax on full MSRP) ·{' '}
            Old-phone resale credit: <strong>{usd(h.old_phone_resale_value)}/phone</strong> ·{' '}
            {h.is_port_in ? 'Switching / Port-in' : 'Existing customer'}
          </span>
          {missing && (
            <span class="ml-2 font-medium text-amber-800">No verified {h.state} tax data.</span>
          )}
        </div>
        <button
          type="button"
          onClick={copyMarkdown}
          class="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-800 hover:bg-slate-100"
        >
          {copiedMd ? 'Copied Markdown!' : 'Copy Markdown breakdown'}
        </button>
      </div>

      {comparisons.length === 0 && (
        <p class="rounded border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          No eligible carrier promos on file for {phone.model_name} matching your current filters ({h.lines} line(s),{' '}
          {h.is_port_in ? 'switching' : 'existing customer'}, {h.host_network_filter} network).
        </p>
      )}

      {comparisons.map((c) => {
        const plan = byId[c.locked_in_plan_id]!;
        const promo = phone.device_promos.find((p) => p.id === c.promo_id) ?? null;
        const unlockedPlan = c.best_unlocked_at_horizon ? byId[c.best_unlocked_at_horizon.plan_id] : null;
        const unlockedFullTermPlan = c.best_unlocked_full_term ? byId[c.best_unlocked_full_term.plan_id] : null;

        const diffSamePlan =
          c.promo_at_horizon.total_net_of_perks - c.same_plan_unlocked_at_horizon.total_net_of_perks;
        const diffBestUnlocked = c.best_unlocked_at_horizon
          ? c.promo_at_horizon.total_net_of_perks - c.best_unlocked_at_horizon.total_net_of_perks
          : null;
        const fullTermMonths = c.promo_full_term?.months.length ?? null;
        const diffBestFullTerm =
          c.promo_full_term && c.best_unlocked_full_term
            ? c.promo_full_term.total_net_of_perks - c.best_unlocked_full_term.total_net_of_perks
            : null;

        const buyout = c.promo_at_horizon.device?.early_exit_buyout ?? 0;
        const forfeited = c.promo_at_horizon.device?.forfeited_credits ?? 0;

        return (
          <section key={`${c.carrier}-${c.promo_id}`} class="rounded-lg border border-slate-200 bg-white p-4 shadow-xs">
            <div class="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3">
              <div>
                <h3 class="text-base font-semibold text-slate-900">
                  {plan.carrier_name} {plan.plan_name}{' '}
                  <span class="text-xs font-normal text-slate-500">(cheapest eligible plan for this promo)</span>
                </h3>
                {promo && (() => {
                  const effectiveRetail = promo.retail_price ?? phone.unlocked_msrp;
                  const extraCredit = promo.total_credit - effectiveRetail;
                  return (
                    <div class="mt-1 flex flex-wrap gap-1.5 text-xs text-slate-600">
                      <span class="rounded bg-slate-100 px-2 py-0.5">
                        Up to {usd(promo.total_credit)} credit / phone ({promo.credit_months} mo{' '}
                        {promo.trade_in_delivery === 'instant' ? 'instant' : 'bill credits'})
                      </span>
                      {promo.retail_price !== undefined && promo.retail_price !== phone.unlocked_msrp && (
                        <span class="rounded bg-amber-50 px-2 py-0.5 text-amber-900">
                          Carrier retail: {usd(promo.retail_price)} (vs. {usd(phone.unlocked_msrp)} unlocked)
                        </span>
                      )}
                      {extraCredit > 2 && (
                        <span class="rounded bg-emerald-50 px-2 py-0.5 text-emerald-900">
                          Includes {usd(extraCredit)} in extra bill credits above phone price
                        </span>
                      )}
                      {promo.requires_trade_in && (
                        <span class="rounded bg-amber-50 px-2 py-0.5 text-amber-900">Trade-in required</span>
                      )}
                      {promo.requires_port_in && (
                        <span class="rounded bg-sky-50 px-2 py-0.5 text-sky-900">Port-in required</span>
                      )}
                      {promo.pick_cost !== undefined && (
                        <span class="rounded bg-indigo-50 px-2 py-0.5 text-indigo-900">
                          Costs {promo.pick_cost} T-Mix Pick{promo.pick_cost === 1 ? '' : 's'} / phone
                        </span>
                      )}
                    </div>
                  );
                })()}
                {c.promo_at_horizon.device?.promo_skipped_for_picks && (
                  <p class="mt-1.5 text-xs font-medium text-sky-800">
                    Exact Picks Solver Note: Keeping Picks for your household streaming beat taking this Pick-consuming device promo.
                  </p>
                )}
                <div class="mt-2">
                  <FreshnessBadge
                    verifiedAt={promo?.verified_at ?? phone.verified_at}
                    now={now}
                    example={phone.example}
                    sourceUrl={promo?.source_url ?? phone.source_url}
                  />
                </div>
              </div>

              <OutboundCta
                planId={plan.id}
                carrier={plan.carrier}
                carrierName={plan.carrier_name}
                sourceUrl={promo?.source_url ?? plan.source_url}
                example={plan.example}
              />
            </div>

            {/* Dual-row / Side-by-side comparison table */}
            <div class="mt-3 overflow-x-auto">
              <table class="w-full border-collapse text-left text-sm">
                <thead class="border-b border-slate-200 text-xs uppercase text-slate-500">
                  <tr>
                    <th class="py-2 pr-3">Path</th>
                    <th class="py-2 pr-3 text-right">Upfront / Mo 1</th>
                    <th class="py-2 pr-3 text-right">Monthly Avg</th>
                    <th class="py-2 pr-3 text-right">Total Net of Perks</th>
                    <th class="py-2 text-right">Notes</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-slate-100">
                  <tr>
                    <td class="py-2.5 pr-3 font-medium text-slate-900">
                      Carrier Promo — Leave at Month {h.horizon_months}
                    </td>
                    <td class="py-2.5 pr-3 text-right font-mono">{usd(c.promo_at_horizon.upfront_cash_due)}</td>
                    <td class="py-2.5 pr-3 text-right font-mono">{usd(c.promo_at_horizon.normalized_monthly_avg)}/mo</td>
                    <td class="py-2.5 pr-3 text-right font-mono font-semibold">{usd(c.promo_at_horizon.total_net_of_perks)}</td>
                    <td class="py-2.5 text-right text-xs text-slate-600">
                      {buyout > 0 ? `Includes ${usd(buyout)} remaining balance buyout` : 'Paid off at horizon'}
                    </td>
                  </tr>

                  {c.promo_full_term && fullTermMonths !== null && (
                    <tr class="bg-slate-50/70">
                      <td class="py-2.5 pr-3 font-medium text-slate-900">
                        Carrier Promo — Stay Full {fullTermMonths}-Month Term
                      </td>
                      <td class="py-2.5 pr-3 text-right font-mono">{usd(c.promo_full_term.upfront_cash_due)}</td>
                      <td class="py-2.5 pr-3 text-right font-mono">{usd(c.promo_full_term.normalized_monthly_avg)}/mo</td>
                      <td class="py-2.5 pr-3 text-right font-mono font-semibold">{usd(c.promo_full_term.total_net_of_perks)}</td>
                      <td class="py-2.5 text-right text-xs text-slate-600">
                        $0 early-exit buyout (all {fullTermMonths} credits earned)
                      </td>
                    </tr>
                  )}

                  <tr>
                    <td class="py-2.5 pr-3 text-slate-800">
                      Buy Unlocked + Same Plan ({plan.carrier_name} {plan.plan_name}, {h.horizon_months} mo)
                    </td>
                    <td class="py-2.5 pr-3 text-right font-mono">
                      {usd(c.same_plan_unlocked_at_horizon.upfront_cash_due)}
                    </td>
                    <td class="py-2.5 pr-3 text-right font-mono">
                      {usd(c.same_plan_unlocked_at_horizon.normalized_monthly_avg)}/mo
                    </td>
                    <td class="py-2.5 pr-3 text-right font-mono">
                      {usd(c.same_plan_unlocked_at_horizon.total_net_of_perks)}
                    </td>
                    <td class="py-2.5 text-right text-xs text-slate-600">
                      {diffSamePlan >= 0
                        ? `Unlocked saves ${usd(diffSamePlan)}`
                        : `Carrier promo saves ${usd(-diffSamePlan)}`}
                    </td>
                  </tr>

                  {c.best_unlocked_at_horizon && unlockedPlan && (
                    <tr class="bg-emerald-50/40">
                      <td class="py-2.5 pr-3 font-medium text-slate-900">
                        Buy Unlocked + Best Plan: {unlockedPlan.carrier_name} {unlockedPlan.plan_name} ({h.horizon_months} mo)
                      </td>
                      <td class="py-2.5 pr-3 text-right font-mono">
                        {usd(c.best_unlocked_at_horizon.upfront_cash_due)}
                      </td>
                      <td class="py-2.5 pr-3 text-right font-mono">
                        {usd(c.best_unlocked_at_horizon.normalized_monthly_avg)}/mo
                      </td>
                      <td class="py-2.5 pr-3 text-right font-mono font-semibold text-emerald-900">
                        {usd(c.best_unlocked_at_horizon.total_net_of_perks)}
                      </td>
                      <td class="py-2.5 text-right text-xs font-medium">
                        {diffBestUnlocked !== null &&
                          (diffBestUnlocked >= 0 ? (
                            <span class="text-emerald-700">Unlocked + MVNO saves {usd(diffBestUnlocked)}</span>
                          ) : (
                            <span class="text-slate-700">Carrier promo saves {usd(-diffBestUnlocked)}</span>
                          ))}
                      </td>
                    </tr>
                  )}

                  {c.best_unlocked_full_term && unlockedFullTermPlan && fullTermMonths !== null && (
                    <tr class="bg-emerald-50/40">
                      <td class="py-2.5 pr-3 font-medium text-slate-900">
                        Buy Unlocked + Best Plan: {unlockedFullTermPlan.carrier_name} {unlockedFullTermPlan.plan_name} ({fullTermMonths} mo)
                      </td>
                      <td class="py-2.5 pr-3 text-right font-mono">
                        {usd(c.best_unlocked_full_term.upfront_cash_due)}
                      </td>
                      <td class="py-2.5 pr-3 text-right font-mono">
                        {usd(c.best_unlocked_full_term.normalized_monthly_avg)}/mo
                      </td>
                      <td class="py-2.5 pr-3 text-right font-mono font-semibold text-emerald-900">
                        {usd(c.best_unlocked_full_term.total_net_of_perks)}
                      </td>
                      <td class="py-2.5 text-right text-xs font-medium">
                        {diffBestFullTerm !== null &&
                          (diffBestFullTerm >= 0 ? (
                            <span class="text-emerald-700">
                              Unlocked + MVNO saves {usd(diffBestFullTerm)} over {fullTermMonths} mo
                            </span>
                          ) : (
                            <span class="text-slate-700">
                              Staying full {fullTermMonths} mo saves {usd(-diffBestFullTerm)}
                            </span>
                          ))}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            {/* Early-exit info & unlock policy */}
            <div class="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3 text-xs text-slate-600">
              <div class="space-y-1">
                {forfeited > 0 && (
                  <div>
                    <strong>Unearned bill credits forfeited if leaving at Mo {h.horizon_months}:</strong>{' '}
                    <span class="font-mono text-amber-800">{usd(forfeited)}</span>{' '}
                    <em>(info label only — never double-counted in buyout math)</em>
                  </div>
                )}
                {promo && (
                  <div>
                    <strong>Carrier unlock policy:</strong>{' '}
                    {formatUnlockPolicy(promo.unlock_policy.min_days_active, promo.unlock_policy.requires_paid_off)}{' '}
                    ·{' '}
                    <a
                      href={promo.unlock_policy.source_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      class="underline hover:text-slate-900"
                    >
                      Verify unlock policy ↗
                    </a>
                  </div>
                )}
              </div>

              <AddToCalendar plan={plan} result={c.promo_at_horizon} household={h} promo={promo} />
            </div>
          </section>
        );
      })}
    </div>
  );
}
