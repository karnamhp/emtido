/**
 * Hydrated ranking table. SSR output is a complete, readable table as of
 * build time; the client re-ranks with Date.now() and shared household state.
 * MUST NOT import affiliates/** (delegates outbound links solely to OutboundCta).
 */
import { useState } from 'preact/hooks';
import { pickTopWinner, rankPlans, type MonthBreakdown } from '../engines/wireless-tco';
import { trackEvent } from '../lib/analytics';
import { carrierBrand } from '../lib/carriers';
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
  const baselineTotal =
    household.current_bill !== null
      ? Math.max(0, household.current_bill - household.current_device_installments) * household.horizon_months
      : null;
  const maxBarScale = Math.max(
    1,
    ...ranked.map((r) => Math.max(r.total_cash, r.total_net_of_perks)),
    baselineTotal ?? 0,
  );
  const baselineMarkerPct =
    baselineTotal !== null && baselineTotal > 0 ? Math.min(100, (baselineTotal / maxBarScale) * 100) : null;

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
        <div class="flex flex-wrap items-center gap-2 rounded-2xl border border-[#C7E9D3] bg-[#E8F8EE]/80 px-3.5 py-2.5 text-xs text-[#0F3D3E]">
          <label class="inline-flex items-center gap-1 font-medium">
            Lines
            <select
              value={String(household.lines)}
              onChange={(e) => patchLocal({ lines: Number((e.currentTarget as HTMLSelectElement).value) })}
              class="rounded-lg border border-[#C7E9D3] bg-white px-2 py-1 text-base sm:text-xs"
            >
              {[1, 2, 3, 4].map((n) => (
                <option key={n} value={String(n)}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <label class="inline-flex items-center gap-1 font-medium">
            State
            <select
              value={household.state}
              onChange={(e) =>
                patchLocal({ state: (e.currentTarget as HTMLSelectElement).value as HouseholdInput['state'] })
              }
              class="rounded-lg border border-[#C7E9D3] bg-white px-2 py-1 text-base sm:text-xs"
            >
              {US_STATE_CODES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
          <label class="inline-flex items-center gap-1 font-medium">
            AutoPay
            <select
              value={household.autopay}
              onChange={(e) =>
                patchLocal({ autopay: (e.currentTarget as HTMLSelectElement).value as HouseholdInput['autopay'] })
              }
              class="rounded-lg border border-[#C7E9D3] bg-white px-2 py-1 text-base sm:text-xs"
            >
              <option value="ach">ACH</option>
              <option value="debit">Debit</option>
              <option value="credit">Credit</option>
              <option value="none">None</option>
            </select>
          </label>
          <label class="inline-flex items-center gap-1 font-medium">
            Horizon
            <select
              value={String(household.horizon_months)}
              onChange={(e) => patchLocal({ horizon_months: Number((e.currentTarget as HTMLSelectElement).value) })}
              class="rounded-lg border border-[#C7E9D3] bg-white px-2 py-1 text-base sm:text-xs"
            >
              <option value="12">12 mo</option>
              <option value="24">24 mo</option>
              <option value="36">36 mo</option>
            </select>
          </label>
          <label class="inline-flex items-center gap-1 font-medium">
            Status
            <select
              value={household.is_port_in ? 'port' : 'existing'}
              onChange={(e) => patchLocal({ is_port_in: (e.currentTarget as HTMLSelectElement).value === 'port' })}
              class="rounded-lg border border-[#C7E9D3] bg-white px-2 py-1 text-base sm:text-xs"
            >
              <option value="port">Switching</option>
              <option value="existing">Existing</option>
            </select>
          </label>
          <label class="inline-flex items-center gap-1 font-medium">
            Taxes
            <select
              value={household.tax_mode}
              onChange={(e) =>
                patchLocal({ tax_mode: (e.currentTarget as HTMLSelectElement).value as HouseholdInput['tax_mode'] })
              }
              class="rounded-lg border border-[#C7E9D3] bg-white px-2 py-1 text-base sm:text-xs"
            >
              <option value="state_local">State &amp; Local</option>
              <option value="combined">Combined (+USF)</option>
            </select>
          </label>
          <a
            href={buildSyncedPathUrl('/us/wireless/', household)}
            class="ml-auto font-bold text-[#0F3D3E] underline hover:text-[#E85D4A]"
          >
            Open full calculator →
          </a>
        </div>
      )}

      {/* Summary & Cost X-Ray Legend Header */}
      <div class="space-y-2 rounded-2xl border border-[#E5DFCF] bg-white px-4 py-3 text-xs text-[#4B6B65]">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            {caption && <div class="mb-0.5 text-sm font-bold text-[#0F3D3E]">{caption}</div>}
            <span>
              Showing <strong class="text-[#0F3D3E]">{ranked.length}</strong> of {scopedPlans.length} plans · {household.lines}{' '}
              {household.lines === 1 ? 'line' : 'lines'} · {household.state} ({activeTaxPct.toFixed(2)}% {activeTaxLabel} tax est.) · {household.horizon_months} mo ·{' '}
              {household.is_port_in ? 'Switching' : 'Existing customer'} · computed {isoDate(now)}
            </span>
            {missing && (
              <span class="ml-2 font-semibold text-[#B45309]">
                Taxes not included: no verified {household.state} tax data.
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={copyMarkdown}
            class="min-h-[36px] shrink-0 rounded-full border border-[#0F3D3E]/25 bg-[#FAF7EE] px-3.5 py-1.5 text-xs font-semibold text-[#0F3D3E] transition-colors hover:bg-[#F9CC56]"
          >
            {copiedMd ? 'Copied Markdown!' : 'Copy Markdown breakdown'}
          </button>
        </div>

        {ranked.length > 0 && (
          <div class="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-dashed border-[#E5DFCF] pt-2 text-[11px] font-medium text-[#0F3D3E]">
            <span class="font-bold uppercase tracking-wider text-[#E85D4A]">Cost X-Ray:</span>
            <span class="inline-flex items-center gap-1.5">
              <span class="h-2.5 w-2.5 rounded-full bg-[#0F766E]"></span>Net Service
            </span>
            <span class="inline-flex items-center gap-1.5">
              <span class="h-2.5 w-2.5 rounded-full bg-[#F59E0B]"></span>Carrier &amp; Activation Fees
            </span>
            <span class="inline-flex items-center gap-1.5">
              <span class="h-2.5 w-2.5 rounded-full bg-[#E85D4A]"></span>Est. Taxes
            </span>
            {phone && (
              <span class="inline-flex items-center gap-1.5">
                <span class="h-2.5 w-2.5 rounded-full bg-[#7C3AED]"></span>Device Net
              </span>
            )}
            {baselineMarkerPct !== null && (
              <span class="inline-flex items-center gap-1.5 font-semibold text-[#15803D]">
                <span class="inline-block h-3 w-0 border-l-2 border-dashed border-[#15803D]"></span>
                Current service baseline ({usd(baselineTotal!)})
              </span>
            )}
          </div>
        )}
      </div>

      {ranked.length === 0 ? (
        <p class="rounded-2xl border border-[#F59E0B]/40 bg-[#FEF3C7]/70 p-4 text-sm text-[#78350F]">
          No eligible plans matched your current filters (lines, network, port-in status, or data/hotspot floors). Try loosening one filter above.
        </p>
      ) : (
        <>
          {winner === null && (
            <p class="rounded-2xl border border-[#F59E0B]/40 bg-[#FEF3C7]/70 px-3.5 py-2 text-xs text-[#78350F]">
              No Best Match badge shown: no eligible plan has data verified within 45 days.
            </p>
          )}

          {/* Single-DOM Responsive Ranking Container (Mobile Cards · iPad/Desktop Aligned Grid) */}
          <div class="overflow-hidden rounded-[22px] border border-[#E5DFCF] bg-white">
            {/* Desktop / iPad Column Header */}
            <div
              class={`hidden border-b border-[#E5DFCF] bg-[#FAF7EE] px-4 py-3 text-[11px] font-bold uppercase tracking-wider text-[#4B6B65] md:grid md:items-center md:gap-3 ${
                hasSavings
                  ? 'md:grid-cols-[2rem_minmax(0,1fr)_5.75rem_6.25rem_7rem_6.5rem_7.5rem]'
                  : 'md:grid-cols-[2rem_minmax(0,1fr)_6.25rem_6.75rem_7.5rem_8rem]'
              }`}
            >
              <div>#</div>
              <div>Plan, Network &amp; Cost X-Ray</div>
              <div class="text-right">Upfront / Mo 1</div>
              <div class="text-right">Monthly Avg</div>
              <div class="text-right">{household.horizon_months}-Mo Net</div>
              {hasSavings && <div class="text-right">vs. Current</div>}
              <div>Action</div>
            </div>

            <div class="divide-y divide-[#E5DFCF]">
              {ranked.map((r, i) => {
                const plan = byId[r.plan_id]!;
                const brand = carrierBrand(plan.carrier, plan.carrier_name);
                const isWinner = winner?.plan_id === r.plan_id;
                const isRunnerUp = !isWinner && i === 1 && winner !== null;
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

                // Proportional Cost X-Ray segments (scaled to maxBarScale)
                const netServiceVal = Math.max(0, svcTotal - apTotal - switchTotal + addonTotal);
                const feesVal = Math.max(0, feeTotal + actTotal);
                const taxVal = Math.max(0, taxTotal);
                const deviceVal = Math.max(0, devPayTotal - devCredTotal + devTaxTotal + devExitTotal);
                const pct = (v: number) => `${Math.max(0, Math.min(100, (v / maxBarScale) * 100)).toFixed(2)}%`;

                return (
                  <div
                    key={r.plan_id}
                    class={`transition-colors ${
                      isWinner ? 'bg-[#FFFDF4]' : 'hover:bg-[#FAF7EE]/60'
                    }`}
                    data-plan-id={r.plan_id}
                  >
                    {/* Flush Marigold Top Ribbon for #1 Best Match */}
                    {isWinner && (
                      <div class="flex items-center justify-between bg-[#F9CC56] px-4 py-1 text-[11px] font-extrabold uppercase tracking-wider text-[#0F3D3E]">
                        <span>★ Best Total-Cost Match</span>
                        <span class="hidden sm:inline">Lowest {household.horizon_months}-month net cost</span>
                      </div>
                    )}

                    <div
                      class={`flex flex-col gap-3 p-4 md:grid md:items-start md:gap-3 ${
                        hasSavings
                          ? 'md:grid-cols-[2rem_minmax(0,1fr)_5.75rem_6.25rem_7rem_6.5rem_7.5rem]'
                          : 'md:grid-cols-[2rem_minmax(0,1fr)_6.25rem_6.75rem_7.5rem_8rem]'
                      }`}
                    >
                      {/* Rank column on Desktop */}
                      <div class="hidden pt-1 text-sm font-bold text-[#4B6B65] md:block">{i + 1}</div>

                      {/* Plan Info + Carrier Icon + Badges + Cost X-Ray Bar */}
                      <div class="min-w-0">
                        <div class="flex items-center gap-2.5">
                          <span
                            style={{ backgroundColor: brand.bg, color: brand.text }}
                            class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[11px] font-extrabold tracking-tight shadow-xs"
                            aria-hidden="true"
                          >
                            {brand.badge}
                          </span>
                          <div class="flex min-w-0 flex-wrap items-center gap-1.5">
                            <span class="inline-flex h-5 w-5 items-center justify-center rounded-full bg-[#FAF7EE] text-[11px] font-bold text-[#4B6B65] ring-1 ring-[#E5DFCF] md:hidden">
                              {i + 1}
                            </span>
                            <span class="text-sm font-bold text-[#0F3D3E] sm:text-[15px]">
                              {plan.carrier_name} {plan.plan_name}
                            </span>
                            {isWinner && (
                              <span class="rounded-full bg-[#0F3D3E] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#F9CC56]">
                                Top Winner
                              </span>
                            )}
                            {isRunnerUp && (
                              <span class="rounded-full bg-[#D4F3DF] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#0F3D3E]">
                                Next Best
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Network, Priority, Hotspot & Tax/Fee Badges */}
                        <div class="mt-2 flex flex-wrap gap-1.5 text-[11px]">
                          <span class="rounded-full bg-[#FAF7EE] px-2 py-0.5 font-semibold text-[#0F3D3E] ring-1 ring-[#E5DFCF]">
                            {hostNetworkLabel(plan.host_network)}
                          </span>
                          <span class="rounded-full bg-[#FAF7EE] px-2 py-0.5 text-[#4B6B65] ring-1 ring-[#E5DFCF]">
                            {plan.priority_data_gb === 0
                              ? `Deprioritized (${formatAllowance(plan.high_speed_data_gb)} high-speed)`
                              : `${formatAllowance(plan.priority_data_gb)} priority`}
                          </span>
                          <span class="rounded-full bg-[#FAF7EE] px-2 py-0.5 text-[#4B6B65] ring-1 ring-[#E5DFCF]">
                            Hotspot: {formatAllowance(plan.hotspot_high_speed_gb)}
                            {plan.hotspot_throttled_kbps !== null && plan.hotspot_high_speed_gb !== 'unlimited'
                              ? ` (${plan.hotspot_throttled_kbps} kbps after)`
                              : ''}
                          </span>
                          <span
                            class={`rounded-full px-2 py-0.5 font-semibold ${
                              plan.taxes_included && plan.fees_included
                                ? 'bg-[#D4F3DF] text-[#0F3D3E]'
                                : 'bg-[#FEF3C7] text-[#92400E]'
                            }`}
                          >
                            {plan.taxes_included && plan.fees_included
                              ? 'Taxes & fees incl.'
                              : plan.taxes_included
                                ? '+ carrier fees'
                                : '+ taxes & fees'}
                          </span>
                        </div>

                        {/* Horizontal Cost X-Ray Stacked Bar */}
                        <div class="mt-2.5" aria-label={`Cost breakdown bar for ${plan.carrier_name} ${plan.plan_name}`}>
                          <div class="relative h-2.5 w-full overflow-hidden rounded-full bg-[#EFEAD8]">
                            <div class="flex h-full w-full">
                              {netServiceVal > 0 && (
                                <div
                                  style={{ width: pct(netServiceVal) }}
                                  class="h-full bg-[#0F766E]"
                                  title={`Net service: ${usd(netServiceVal)}`}
                                />
                              )}
                              {feesVal > 0 && (
                                <div
                                  style={{ width: pct(feesVal) }}
                                  class="h-full bg-[#F59E0B]"
                                  title={`Carrier & activation fees: ${usd(feesVal)}`}
                                />
                              )}
                              {taxVal > 0 && (
                                <div
                                  style={{ width: pct(taxVal) }}
                                  class="h-full bg-[#E85D4A]"
                                  title={`Est. taxes: ${usd(taxVal)}`}
                                />
                              )}
                              {deviceVal > 0 && (
                                <div
                                  style={{ width: pct(deviceVal) }}
                                  class="h-full bg-[#7C3AED]"
                                  title={`Device net: ${usd(deviceVal)}`}
                                />
                              )}
                            </div>
                            {baselineMarkerPct !== null && (
                              <div
                                style={{ left: `${baselineMarkerPct.toFixed(2)}%` }}
                                class="pointer-events-none absolute top-0 bottom-0 border-l-2 border-dashed border-[#15803D]"
                                title={`Current service baseline: ${usd(baselineTotal!)}`}
                              />
                            )}
                          </div>
                        </div>

                        {/* Runtime expiry, intro cliff & Picks notices */}
                        {isOfferExpired(plan.offer_ends_at, now) && (
                          <div class="mt-1.5 text-xs font-semibold text-[#B93827]">
                            Sign-up offer ended — standard pricing applied
                          </div>
                        )}
                        {r.warnings.includes('intro_price_ends_within_horizon') && plan.intro_months && (
                          <div class="mt-1.5 text-xs font-medium text-[#B45309]">
                            Intro price ends after {plan.intro_months} mo (standard rate modeled afterward)
                          </div>
                        )}
                        {r.device?.promo_skipped_for_picks && (
                          <div class="mt-1.5 text-xs font-medium text-[#0F6A73]">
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
                      </div>

                      {/* Responsive Metric Cells (3-up grid on Mobile, aligned right columns on iPad/Desktop) */}
                      <div class="grid grid-cols-3 gap-2 rounded-xl border border-[#E5DFCF] bg-[#FAF7EE] p-2.5 text-left md:contents">
                        <div class="md:text-right md:whitespace-nowrap">
                          <div class="text-[10px] font-bold uppercase tracking-wide text-[#4B6B65] md:hidden">
                            Upfront / Mo 1
                          </div>
                          <div class="font-mono text-sm font-semibold text-[#0F3D3E]">{usd(r.upfront_cash_due)}</div>
                          {hasPrepaySpike && (
                            <div class="text-[11px] font-medium text-[#B45309]">Upfront prepay</div>
                          )}
                        </div>

                        <div class="md:text-right md:whitespace-nowrap">
                          <div class="text-[10px] font-bold uppercase tracking-wide text-[#4B6B65] md:hidden">
                            Monthly Avg
                          </div>
                          <div class="font-mono text-base font-bold text-[#0F3D3E]">{usd(r.normalized_monthly_avg)}<span class="text-xs font-normal text-[#4B6B65]">/mo</span></div>
                          {r.months.at(-1) && (
                            <div class="text-[11px] text-[#4B6B65]">
                              Post-intro: {usd(r.months.at(-1)!.cash_total)}/mo
                            </div>
                          )}
                        </div>

                        <div class="md:text-right md:whitespace-nowrap">
                          <div class="text-[10px] font-bold uppercase tracking-wide text-[#4B6B65] md:hidden">
                            {household.horizon_months}-Mo Net
                          </div>
                          <div class="font-mono text-sm font-bold text-[#0F3D3E]">{usd(r.total_net_of_perks)}</div>
                          <div class="text-[11px] text-[#4B6B65]">Cash: {usd(r.total_cash)}</div>
                          {r.total_perk_value > 0 && (
                            <div class="text-[11px] font-semibold text-[#15803D]">−{usd(r.total_perk_value)} perks</div>
                          )}
                        </div>

                        {hasSavings && (
                          <div class="col-span-3 border-t border-dashed border-[#E5DFCF] pt-2 md:col-span-1 md:border-t-0 md:pt-0 md:text-right md:whitespace-nowrap">
                            {r.savings_vs_current_service === null ? (
                              <span class="text-[#4B6B65]/50">—</span>
                            ) : r.savings_vs_current_service >= 0 ? (
                              <div class="flex items-baseline justify-between md:block">
                                <div class="font-mono text-xs font-bold text-[#15803D] md:text-sm">
                                  Save {usd(r.savings_vs_current_service)}
                                </div>
                                <div class="text-[11px] font-medium text-[#15803D]">
                                  {usd(r.savings_vs_current_service / household.horizon_months)}/mo vs. current
                                </div>
                              </div>
                            ) : (
                              <div class="flex items-baseline justify-between md:block">
                                <div class="font-mono text-xs font-semibold text-[#B93827] md:text-sm">
                                  +{usd(-r.savings_vs_current_service)} more
                                </div>
                                <div class="text-[11px] text-[#B93827]">
                                  +{usd(-r.savings_vs_current_service / household.horizon_months)}/mo vs. current
                                </div>
                              </div>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Actions */}
                      <div class="flex flex-wrap items-center justify-between gap-2 md:flex-col md:items-start">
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
                          class="min-h-[34px] text-xs font-bold text-[#0F6A73] underline hover:text-[#E85D4A]"
                        >
                          {isOpen ? 'Hide math ▴' : 'Show math ▾'}
                        </button>
                      </div>
                    </div>

                    {isOpen && (
                      <div class="border-t border-dashed border-[#E5DFCF] bg-[#FAF7EE] px-4 py-4 text-xs text-[#183836]">
                        <p class="font-medium text-slate-900">
                          {deterministicPlanSummary(plan, r, household)}
                        </p>

                        <div class="mt-3 grid gap-4 md:grid-cols-2">
                          <dl class="grid grid-cols-2 gap-x-3 gap-y-1.5 rounded-xl border border-slate-200 bg-white p-3.5">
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

                            <dt class="border-t border-slate-200 pt-1.5 font-semibold text-slate-900">
                              Total cash out-of-pocket
                            </dt>
                            <dd class="border-t border-slate-200 pt-1.5 text-right font-mono font-semibold text-slate-900">
                              {usd(r.total_cash)}
                            </dd>

                            <dt class="text-slate-500">Less wanted household perks</dt>
                            <dd class="text-right font-mono text-emerald-700">
                              {r.total_perk_value > 0 ? `−${usd(r.total_perk_value)}` : usd(0)}
                            </dd>

                            <dt class="border-t border-slate-200 pt-1.5 font-semibold text-slate-900">
                              Total net of perks
                            </dt>
                            <dd class="border-t border-slate-200 pt-1.5 text-right font-mono font-semibold text-slate-900">
                              {usd(r.total_net_of_perks)}
                            </dd>
                          </dl>

                          <div class="flex flex-col justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3.5">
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
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
