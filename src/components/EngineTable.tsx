/**
 * Hydrated ranking table. SSR output is a complete, readable table as of
 * build time; the client re-ranks with Date.now() and shared household state.
 * MUST NOT import affiliates/** (delegates outbound links solely to OutboundCta).
 */
import { useState } from 'preact/hooks';
import { pickTopWinner, rankPlans, type MonthBreakdown } from '../engines/wireless-tco';
import { trackEvent } from '../lib/analytics';
import { isoDate, usd } from '../lib/format';
import { isOfferExpired } from '../lib/freshness';
import {
  deterministicPlanSummary,
  formatAllowance,
  formatPlansMarkdownReceipt,
  hostNetworkLabel,
} from '../lib/markdown-receipt';
import { taxModeShortLabel, taxRowFor, wirelessTaxPct } from '../lib/taxes';
import { US_STATE_CODES } from '../schemas/common';
import type { HouseholdInput } from '../schemas/household';
import type { Phone } from '../schemas/phone';
import type { StateWirelessTaxes } from '../schemas/state-taxes';
import type { StreamingPerk } from '../schemas/streaming-perk';
import type { WirelessPlan } from '../schemas/wireless-plan';
import { buildShareUrl, buildSyncedPathUrl } from '../state/household';
import AddToCalendar from './calculators/AddToCalendar';
import FreshnessBadge from './FreshnessBadge';
import OutboundCta from './OutboundCta';
import { useClientNow, useHousehold } from './hooks';

interface Props {
  plans: WirelessPlan[];
  /** Optional subset of plan IDs to show (used by Core Comparison Pages). */
  planIds?: readonly string[] | undefined;
  perkCatalog: Record<string, StreamingPerk>;
  taxStates: StateWirelessTaxes['states'];
  phones: Phone[];
  initialHousehold: HouseholdInput;
  ssrNow: number;
  caption?: string | undefined;
  /** When true, holds independent local scenario state + inline tweak bar (for multi-table Core Pages). */
  isolated?: boolean | undefined;
}

function sumField(months: readonly MonthBreakdown[], key: keyof Omit<MonthBreakdown, 'month'>): number {
  let cents = 0;
  for (const m of months) cents += Math.round(m[key] * 100);
  return cents / 100;
}

export default function EngineTable({
  plans,
  planIds,
  perkCatalog,
  taxStates,
  phones,
  initialHousehold,
  ssrNow,
  caption,
  isolated = false,
}: Props) {
  const now = useClientNow(ssrNow);
  const [sharedHousehold] = useHousehold(initialHousehold);
  const [localHousehold, setLocalHousehold] = useState<HouseholdInput>(initialHousehold);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [copiedMd, setCopiedMd] = useState(false);

  const household = isolated ? localHousehold : sharedHousehold;
  const patchLocal = (patch: Partial<HouseholdInput>) => {
    setLocalHousehold((prev) => {
      const next = { ...prev, ...patch };
      trackEvent('calc_completed', {
        view: 'embedded_plans',
        lines: next.lines,
        horizon_months: next.horizon_months,
      });
      return next;
    });
  };

  const scopedPlans = planIds ? plans.filter((p) => planIds.includes(p.id)) : plans;
  const { row, missing } = taxRowFor(taxStates, household.state);
  const activeTaxPct = wirelessTaxPct(row, household.tax_mode);
  const activeTaxLabel = taxModeShortLabel(household.tax_mode);
  const phone = phones.find((p) => p.slug === household.phone) ?? null;
  const ranked = rankPlans(scopedPlans, { household, taxes: row, perkCatalog, asOf: now, phone });
  const byId = Object.fromEntries(scopedPlans.map((p) => [p.id, p]));
  const winner = pickTopWinner(ranked, byId, now);
  const hasSavings = household.current_bill !== null;

  const toggleRow = (id: string) => setExpanded((prev) => ({ ...prev, [id]: !prev[id] }));

  const copyMarkdown = async () => {
    const shareUrl = typeof window !== 'undefined' ? buildShareUrl(window.location.href, household) : undefined;
    const md = formatPlansMarkdownReceipt({
      ranked,
      plansById: byId,
      household,
      asOf: now,
      ...(shareUrl ? { shareUrl } : {}),
    });
    await navigator.clipboard.writeText(md);
    trackEvent('markdown_copied', { view: 'plans', isolated });
    setCopiedMd(true);
    setTimeout(() => setCopiedMd(false), 2000);
  };

  return (
    <div class="space-y-3" data-engine-table data-as-of={isoDate(now)}>
      {isolated && (
        <div class="flex flex-wrap items-center gap-2 rounded border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700">
          <label class="inline-flex items-center gap-1">
            Lines
            <select
              value={String(household.lines)}
              onChange={(e) => patchLocal({ lines: Number((e.currentTarget as HTMLSelectElement).value) })}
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
            State
            <select
              value={household.state}
              onChange={(e) =>
                patchLocal({ state: (e.currentTarget as HTMLSelectElement).value as HouseholdInput['state'] })
              }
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
            AutoPay
            <select
              value={household.autopay}
              onChange={(e) =>
                patchLocal({ autopay: (e.currentTarget as HTMLSelectElement).value as HouseholdInput['autopay'] })
              }
              class="rounded border border-slate-300 bg-white px-1.5 py-1 text-xs"
            >
              <option value="ach">ACH</option>
              <option value="debit">Debit</option>
              <option value="credit">Credit</option>
              <option value="none">None</option>
            </select>
          </label>
          <label class="inline-flex items-center gap-1">
            Horizon
            <select
              value={String(household.horizon_months)}
              onChange={(e) => patchLocal({ horizon_months: Number((e.currentTarget as HTMLSelectElement).value) })}
              class="rounded border border-slate-300 bg-white px-1.5 py-1 text-xs"
            >
              <option value="12">12 mo</option>
              <option value="24">24 mo</option>
              <option value="36">36 mo</option>
            </select>
          </label>
          <label class="inline-flex items-center gap-1">
            Status
            <select
              value={household.is_port_in ? 'port' : 'existing'}
              onChange={(e) => patchLocal({ is_port_in: (e.currentTarget as HTMLSelectElement).value === 'port' })}
              class="rounded border border-slate-300 bg-white px-1.5 py-1 text-xs"
            >
              <option value="port">Switching</option>
              <option value="existing">Existing</option>
            </select>
          </label>
          <label class="inline-flex items-center gap-1">
            Taxes
            <select
              value={household.tax_mode}
              onChange={(e) =>
                patchLocal({ tax_mode: (e.currentTarget as HTMLSelectElement).value as HouseholdInput['tax_mode'] })
              }
              class="rounded border border-slate-300 bg-white px-1.5 py-1 text-xs"
            >
              <option value="state_local">State &amp; Local</option>
              <option value="combined">Combined (+USF)</option>
            </select>
          </label>
          <a
            href={buildSyncedPathUrl('/us/wireless/', household)}
            class="ml-auto font-medium text-slate-900 underline hover:text-slate-600"
          >
            Open full calculator →
          </a>
        </div>
      )}
      <div class="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
        <div>
          {caption && <div class="mb-0.5 font-semibold text-slate-900">{caption}</div>}
          <span>
            Showing <strong>{ranked.length}</strong> of {scopedPlans.length} plans · {household.lines}{' '}
            {household.lines === 1 ? 'line' : 'lines'} · {household.state} ({activeTaxPct.toFixed(2)}% {activeTaxLabel} tax est.) · {household.horizon_months} mo ·{' '}
            {household.is_port_in ? 'Switching' : 'Existing customer'} · computed {isoDate(now)}
          </span>
          {missing && (
            <span class="ml-2 font-medium text-amber-800">
              Taxes not included: no verified {household.state} tax data.
            </span>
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

      {ranked.length === 0 ? (
        <p class="rounded border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          No eligible plans matched your current filters (lines, network, port-in status, or data/hotspot floors). Try loosening one filter above.
        </p>
      ) : (
        <>
          {winner === null && (
            <p class="rounded border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
              No Top Winner badge shown: no eligible plan has data verified within 45 days.
            </p>
          )}
          <div class="overflow-x-auto rounded-lg border border-slate-200">
            <table class="w-full border-collapse text-left text-sm">
              <thead class="bg-slate-50 text-xs uppercase tracking-wide text-slate-600">
                <tr class="border-b border-slate-200">
                  <th class="px-3 py-2.5">#</th>
                  <th class="px-3 py-2.5">Plan, Network &amp; Data</th>
                  <th class="px-3 py-2.5 text-right">Upfront / Mo 1</th>
                  <th class="px-3 py-2.5 text-right">Monthly Avg</th>
                  <th class="px-3 py-2.5 text-right">{household.horizon_months}-Mo Net (Cash)</th>
                  {hasSavings && <th class="px-3 py-2.5 text-right">vs. Current</th>}
                  <th class="px-3 py-2.5">Action</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-slate-200 bg-white">
                {ranked.map((r, i) => {
                  const plan = byId[r.plan_id]!;
                  const isOpen = Boolean(expanded[r.plan_id]);
                  const hasPrepaySpike = r.upfront_cash_due > r.normalized_monthly_avg * 1.5;
                  const activePromo =
                    phone && r.device?.promo_id
                      ? (phone.device_promos.find((p) => p.id === r.device?.promo_id) ?? null)
                      : null;

                  const svcTotal = sumField(r.months, 'service');
                  const apTotal = sumField(r.months, 'autopay_discount');
                  const switchTotal = sumField(r.months, 'switch_discount');
                  const feeTotal = sumField(r.months, 'carrier_fees');
                  const actTotal = sumField(r.months, 'one_time_fees');
                  const taxTotal = sumField(r.months, 'taxes_and_911');
                  const addonTotal = sumField(r.months, 'addons');
                  const devPayTotal = sumField(r.months, 'device_payment');
                  const devCredTotal = sumField(r.months, 'device_credit');
                  const devTaxTotal = sumField(r.months, 'device_sales_tax');
                  const devExitTotal = sumField(r.months, 'device_exit_payoff');

                  return (
                    <>
                      <tr key={r.plan_id} class="align-top hover:bg-slate-50/50" data-plan-id={r.plan_id}>
                        <td class="px-3 py-3 font-medium text-slate-500">{i + 1}</td>
                        <td class="px-3 py-3">
                          <div class="flex flex-wrap items-center gap-1.5">
                            <span class="font-semibold text-slate-900">
                              {plan.carrier_name} {plan.plan_name}
                            </span>
                            {winner?.plan_id === r.plan_id && (
                              <span class="rounded bg-emerald-600 px-1.5 py-0.5 text-[11px] font-medium text-white">
                                Top Winner
                              </span>
                            )}
                          </div>

                          {/* Network, Priority, Hotspot & Tax/Fee Badges */}
                          <div class="mt-1.5 flex flex-wrap gap-1 text-[11px]">
                            <span class="rounded bg-slate-100 px-1.5 py-0.5 text-slate-700">
                              {hostNetworkLabel(plan.host_network)}
                            </span>
                            <span class="rounded bg-slate-100 px-1.5 py-0.5 text-slate-700">
                              {plan.priority_data_gb === 0
                                ? `Deprioritized (${formatAllowance(plan.high_speed_data_gb)} high-speed)`
                                : `${formatAllowance(plan.priority_data_gb)} priority`}
                            </span>
                            <span class="rounded bg-slate-100 px-1.5 py-0.5 text-slate-700">
                              Hotspot: {formatAllowance(plan.hotspot_high_speed_gb)}
                              {plan.hotspot_throttled_kbps !== null && plan.hotspot_high_speed_gb !== 'unlimited'
                                ? ` (${plan.hotspot_throttled_kbps} kbps after)`
                                : ''}
                            </span>
                            <span
                              class={`rounded px-1.5 py-0.5 ${
                                plan.taxes_included && plan.fees_included
                                  ? 'bg-emerald-50 text-emerald-800'
                                  : 'bg-amber-50 text-amber-900'
                              }`}
                            >
                              {plan.taxes_included && plan.fees_included
                                ? 'Taxes & fees incl.'
                                : plan.taxes_included
                                  ? '+ carrier fees'
                                  : '+ taxes & fees'}
                            </span>
                          </div>

                          {/* Runtime expiry, intro cliff & Picks notices */}
                          {isOfferExpired(plan.offer_ends_at, now) && (
                            <div class="mt-1 text-xs font-medium text-red-700">
                              Sign-up offer ended — standard pricing applied
                            </div>
                          )}
                          {r.warnings.includes('intro_price_ends_within_horizon') && plan.intro_months && (
                            <div class="mt-1 text-xs text-amber-800">
                              Intro price ends after {plan.intro_months} mo (standard rate modeled afterward)
                            </div>
                          )}
                          {r.device?.promo_skipped_for_picks && (
                            <div class="mt-1 text-xs text-sky-800">
                              Tip: Skipping the Pick-consuming phone promo saved more by keeping Picks for streaming
                            </div>
                          )}

                          <div class="mt-1.5">
                            <FreshnessBadge
                              verifiedAt={plan.verified_at}
                              now={now}
                              example={plan.example}
                              sourceUrl={plan.source_url}
                            />
                          </div>
                        </td>

                        <td class="px-3 py-3 text-right whitespace-nowrap">
                          <div class="font-medium text-slate-900">{usd(r.upfront_cash_due)}</div>
                          {hasPrepaySpike && (
                            <div class="text-[11px] text-amber-800">Includes upfront prepay</div>
                          )}
                        </td>

                        <td class="px-3 py-3 text-right whitespace-nowrap">
                          <div class="font-semibold text-slate-900">{usd(r.normalized_monthly_avg)}/mo</div>
                          {r.months.at(-1) && (
                            <div class="text-[11px] text-slate-500">
                              Post-intro: {usd(r.months.at(-1)!.cash_total)}/mo
                            </div>
                          )}
                        </td>

                        <td class="px-3 py-3 text-right whitespace-nowrap">
                          <div class="font-semibold text-slate-900">{usd(r.total_net_of_perks)}</div>
                          <div class="text-[11px] text-slate-500">Cash: {usd(r.total_cash)}</div>
                          {r.total_perk_value > 0 && (
                            <div class="text-[11px] text-emerald-700">−{usd(r.total_perk_value)} perks</div>
                          )}
                        </td>

                        {hasSavings && (
                          <td class="px-3 py-3 text-right whitespace-nowrap">
                            {r.savings_vs_current_service === null ? (
                              <span class="text-slate-400">—</span>
                            ) : r.savings_vs_current_service >= 0 ? (
                              <div>
                                <div class="font-semibold text-emerald-700">
                                  Save {usd(r.savings_vs_current_service)}
                                </div>
                                <div class="text-[11px] text-emerald-700">
                                  {usd(r.savings_vs_current_service / household.horizon_months)}/mo
                                </div>
                              </div>
                            ) : (
                              <div>
                                <div class="font-medium text-rose-700">
                                  +{usd(-r.savings_vs_current_service)}
                                </div>
                                <div class="text-[11px] text-rose-700">
                                  +{usd(-r.savings_vs_current_service / household.horizon_months)}/mo
                                </div>
                              </div>
                            )}
                          </td>
                        )}

                        <td class="px-3 py-3">
                          <div class="flex flex-col items-start gap-2">
                            <OutboundCta
                              planId={plan.id}
                              carrier={plan.carrier}
                              carrierName={plan.carrier_name}
                              sourceUrl={plan.source_url}
                              example={plan.example}
                            />
                            <button
                              type="button"
                              onClick={() => toggleRow(r.plan_id)}
                              aria-expanded={isOpen}
                              class="text-xs font-medium text-slate-700 underline hover:text-slate-950"
                            >
                              {isOpen ? 'Hide math ▴' : 'Show math ▾'}
                            </button>
                          </div>
                        </td>
                      </tr>

                      {isOpen && (
                        <tr key={`${r.plan_id}-details`} class="bg-slate-50/80">
                          <td colSpan={hasSavings ? 7 : 6} class="px-4 py-3 text-xs text-slate-700">
                            <p class="font-medium text-slate-900">
                              {deterministicPlanSummary(plan, r, household)}
                            </p>

                            <div class="mt-3 grid gap-4 md:grid-cols-2">
                              <dl class="grid grid-cols-2 gap-x-3 gap-y-1 rounded border border-slate-200 bg-white p-3">
                                <dt class="text-slate-500">Base service ({household.horizon_months} mo)</dt>
                                <dd class="text-right font-mono">{usd(svcTotal)}</dd>

                                <dt class="text-slate-500">
                                  AutoPay discount ({plan.autopay_discount_scope === 'per_account' ? 'per account' : 'per line'})
                                </dt>
                                <dd class="text-right font-mono text-emerald-700">
                                  {apTotal > 0 ? `−${usd(apTotal)}` : usd(0)}
                                </dd>

                                {switchTotal > 0 && (
                                  <>
                                    <dt class="text-slate-500">Switching discount (per line)</dt>
                                    <dd class="text-right font-mono text-emerald-700">−{usd(switchTotal)}</dd>
                                  </>
                                )}

                                <dt class="text-slate-500">Carrier recurring fees</dt>
                                <dd class="text-right font-mono">{usd(feeTotal)}</dd>

                                <dt class="text-slate-500">One-time / activation fees</dt>
                                <dd class="text-right font-mono">{usd(actTotal)}</dd>

                                <dt class="text-slate-500">
                                  Est. wireless taxes ({household.state} {activeTaxPct.toFixed(2)}% {activeTaxLabel})
                                </dt>
                                <dd class="text-right font-mono">{usd(taxTotal)}</dd>

                                {addonTotal > 0 && (
                                  <>
                                    <dt class="text-slate-500">Paid streaming add-ons</dt>
                                    <dd class="text-right font-mono">{usd(addonTotal)}</dd>
                                  </>
                                )}

                                {r.device && (
                                  <>
                                    <dt class="text-slate-500">
                                      Device payments ({r.device.financed_count} phone{r.device.financed_count === 1 ? '' : 's'})
                                    </dt>
                                    <dd class="text-right font-mono">{usd(devPayTotal)}</dd>

                                    <dt class="text-slate-500">Device promo / resale credits</dt>
                                    <dd class="text-right font-mono text-emerald-700">
                                      {devCredTotal > 0 ? `−${usd(devCredTotal)}` : usd(0)}
                                    </dd>

                                    <dt class="text-slate-500">
                                      Upfront MSRP sales tax ({household.state} {row.sales_tax_pct.toFixed(2)}%)
                                    </dt>
                                    <dd class="text-right font-mono">{usd(devTaxTotal)}</dd>

                                    {devExitTotal > 0 && (
                                      <>
                                        <dt class="text-slate-500">Early-exit device buyout @ Mo {household.horizon_months}</dt>
                                        <dd class="text-right font-mono text-amber-800">{usd(devExitTotal)}</dd>
                                      </>
                                    )}
                                  </>
                                )}

                                <dt class="border-t border-slate-200 pt-1 font-semibold text-slate-900">
                                  Total cash out-of-pocket
                                </dt>
                                <dd class="border-t border-slate-200 pt-1 text-right font-mono font-semibold text-slate-900">
                                  {usd(r.total_cash)}
                                </dd>

                                <dt class="text-slate-500">Less wanted household perks</dt>
                                <dd class="text-right font-mono text-emerald-700">
                                  {r.total_perk_value > 0 ? `−${usd(r.total_perk_value)}` : usd(0)}
                                </dd>

                                <dt class="border-t border-slate-200 pt-1 font-semibold text-slate-900">
                                  Total net of perks
                                </dt>
                                <dd class="border-t border-slate-200 pt-1 text-right font-mono font-semibold text-slate-900">
                                  {usd(r.total_net_of_perks)}
                                </dd>
                              </dl>

                              <div class="flex flex-col justify-between gap-3 rounded border border-slate-200 bg-white p-3">
                                <div class="space-y-1.5">
                                  <div>
                                    <span class="font-semibold text-slate-900">Month-1 / Upfront Cash Due: </span>
                                    <span class="font-mono">{usd(r.upfront_cash_due)}</span>
                                    {r.months[0] && (
                                      <span class="text-slate-500">
                                        {' '}
                                        (Month 1 prorated: {usd(r.months[0].cash_total)})
                                      </span>
                                    )}
                                  </div>
                                  <div>
                                    <span class="font-semibold text-slate-900">Streaming perks covered: </span>
                                    {r.perks.covered_service_ids.length > 0
                                      ? r.perks.covered_service_ids
                                          .map((id) => perkCatalog[id]?.name ?? id)
                                          .join(', ')
                                      : 'None of your selected services'}
                                    {r.perks.states_evaluated > 1 && (
                                      <span class="text-slate-500">
                                        {' '}
                                        (exact solver evaluated {r.perks.states_evaluated} combinations)
                                      </span>
                                    )}
                                  </div>
                                  {r.device && r.device.forfeited_credits > 0 && (
                                    <div class="text-amber-800">
                                      <strong>Unearned bill credits forfeited at Mo {household.horizon_months}:</strong>{' '}
                                      {usd(r.device.forfeited_credits)} <em>(info only — not double-counted in total)</em>
                                    </div>
                                  )}
                                  <div class="flex flex-wrap gap-3 pt-1">
                                    <a
                                      href={plan.source_url}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      class="underline hover:text-slate-950"
                                    >
                                      Carrier plan page ↗
                                    </a>
                                    <a
                                      href={plan.fcc_label_url}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      class="underline hover:text-slate-950"
                                    >
                                      FCC Broadband Label ↗
                                    </a>
                                    <a href="/methodology/" class="underline hover:text-slate-950">
                                      Full formula
                                    </a>
                                  </div>
                                </div>

                                <div class="border-t border-slate-100 pt-2">
                                  <AddToCalendar
                                    plan={plan}
                                    result={r}
                                    household={household}
                                    promo={activePromo}
                                  />
                                </div>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
