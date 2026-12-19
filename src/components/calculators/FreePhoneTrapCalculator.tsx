/**
 * Free Phone Trap: locked-in carrier promo vs. buying unlocked, across
 * leave-early (horizon) and full-term financing horizons.
 * MUST NOT import affiliates/** (delegates outbound links solely to OutboundCta).
 */
import { useState } from 'preact/hooks';
import { compareFreePhoneTrap } from '../../engines/wireless-tco';
import { trackEvent } from '../../lib/analytics';
import { carrierBrand } from '../../lib/carriers';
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
  const [sharedH, setSharedH] = useHousehold(initialHousehold);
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
  const setHorizon = (mo: number) => {
    if (isolated) patchLocal({ horizon_months: mo });
    else setSharedH({ horizon_months: mo });
  };

  const phone =
    phones.find((p) => p.slug === h.phone) ??
    (defaultPhoneSlug ? phones.find((p) => p.slug === defaultPhoneSlug) : undefined) ??
    phones[0] ??
    null;

  if (!phone) return <p class="text-sm text-[#4B6B65]">No phones in the dataset yet.</p>;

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
        <div class="flex flex-wrap items-center gap-2 rounded-2xl border border-[#C7E9D3] bg-[#E8F8EE]/80 px-3.5 py-2.5 text-xs text-[#0F3D3E]">
          <label class="inline-flex items-center gap-1 font-medium">
            Phone
            <select
              value={phone.slug}
              onChange={(e) => patchLocal({ phone: (e.currentTarget as HTMLSelectElement).value })}
              class="rounded-lg border border-[#C7E9D3] bg-white px-2 py-1 text-base sm:text-xs"
            >
              {phones.map((p) => (
                <option key={p.slug} value={p.slug}>
                  {p.maker_name} {p.model_name}
                </option>
              ))}
            </select>
          </label>
          <label class="inline-flex items-center gap-1 font-medium">
            Lines
            <select
              value={String(h.lines)}
              onChange={(e) => {
                const lines = Number((e.currentTarget as HTMLSelectElement).value);
                patchLocal({ lines, financed_phones_count: Math.min(h.financed_phones_count, lines) });
              }}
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
            Phones
            <select
              value={String(financedCount)}
              onChange={(e) => patchLocal({ financed_phones_count: Number((e.currentTarget as HTMLSelectElement).value) })}
              class="rounded-lg border border-[#C7E9D3] bg-white px-2 py-1 text-base sm:text-xs"
            >
              {Array.from({ length: Math.min(h.lines, 4) }, (_, idx) => idx + 1).map((n) => (
                <option key={n} value={String(n)}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <label class="inline-flex items-center gap-1 font-medium">
            State
            <select
              value={h.state}
              onChange={(e) => patchLocal({ state: (e.currentTarget as HTMLSelectElement).value as HouseholdInput['state'] })}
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
            Horizon
            <select
              value={String(h.horizon_months)}
              onChange={(e) => patchLocal({ horizon_months: Number((e.currentTarget as HTMLSelectElement).value) })}
              class="rounded-lg border border-[#C7E9D3] bg-white px-2 py-1 text-base sm:text-xs"
            >
              <option value="12">12 mo</option>
              <option value="24">24 mo</option>
              <option value="36">36 mo</option>
            </select>
          </label>
          <label class="inline-flex items-center gap-1 font-medium">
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
              class="w-20 rounded-lg border border-[#C7E9D3] bg-white px-2 py-1 text-base sm:text-xs"
            />
          </label>
          <a
            href={buildSyncedPathUrl('/us/wireless/free-phone-calculator/', h)}
            class="ml-auto font-bold text-[#0F3D3E] underline hover:text-[#E85D4A]"
          >
            Open full calculator →
          </a>
        </div>
      )}

      {/* Active audit summary header + Mint Interactive Exit Scrubber */}
      <div class="space-y-3 rounded-2xl border border-[#E5DFCF] bg-white px-4 py-3.5 text-xs text-[#4B6B65]">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            {caption && <div class="mb-0.5 text-sm font-bold text-[#0F3D3E]">{caption}</div>}
            <span>
              Auditing <strong class="text-[#0F3D3E]">{phone.maker_name} {phone.model_name}</strong> ({usd(phone.unlocked_msrp)} unlocked MSRP) ·{' '}
              <strong class="text-[#0F3D3E]">{financedCount}</strong> {financedCount === 1 ? 'phone' : 'phones'} across{' '}
              <strong class="text-[#0F3D3E]">{h.lines}</strong> {h.lines === 1 ? 'line' : 'lines'} · {h.state} ({row.sales_tax_pct.toFixed(2)}% sales tax on full MSRP) ·{' '}
              Old-phone resale credit: <strong class="text-[#0F3D3E]">{usd(h.old_phone_resale_value)}/phone</strong> ·{' '}
              {h.is_port_in ? 'Switching / Port-in' : 'Existing customer'}
            </span>
            {missing && (
              <span class="ml-2 font-semibold text-[#B45309]">No verified {h.state} tax data.</span>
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

        {/* Interactive Leave-Early Exit Scrubber (Month 6–36) */}
        <div class="flex flex-col gap-2 rounded-xl border border-[#C7E9D3] bg-[#E8F8EE]/80 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between">
          <label class="flex flex-1 flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-3">
            <span class="shrink-0 font-bold text-[#0F3D3E]">
              Exit horizon scrubber:{' '}
              <span class="rounded-full bg-[#0F3D3E] px-2.5 py-0.5 font-mono text-[#F9CC56]">
                Month {h.horizon_months}
              </span>
            </span>
            <input
              type="range"
              min={6}
              max={36}
              step={1}
              value={Math.min(36, Math.max(6, h.horizon_months))}
              onInput={(e) => setHorizon(Number((e.currentTarget as HTMLInputElement).value))}
              aria-label="Leave-early exit month slider"
              class="h-2 w-full cursor-pointer accent-[#0F3D3E] sm:max-w-xs"
            />
          </label>
          <div class="flex gap-1.5">
            {[12, 18, 24, 36].map((mo) => (
              <button
                key={mo}
                type="button"
                onClick={() => setHorizon(mo)}
                class={`rounded-full border px-2.5 py-1 text-[11px] font-bold transition-colors ${
                  h.horizon_months === mo
                    ? 'border-[#0F3D3E]/30 bg-[#F9CC56] text-[#0F3D3E]'
                    : 'border-[#C7E9D3] bg-white text-[#0F3D3E] hover:bg-[#FAF7EE]'
                }`}
              >
                {mo}m
              </button>
            ))}
          </div>
        </div>
      </div>

      {comparisons.length === 0 && (
        <p class="rounded-2xl border border-[#F59E0B]/40 bg-[#FEF3C7]/70 p-4 text-sm text-[#78350F]">
          No eligible carrier promos on file for {phone.model_name} matching your current filters ({h.lines} line(s),{' '}
          {h.is_port_in ? 'switching' : 'existing customer'}, {h.host_network_filter} network).
        </p>
      )}

      {comparisons.map((c) => {
        const plan = byId[c.locked_in_plan_id]!;
        const brand = carrierBrand(plan.carrier, plan.carrier_name);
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
        const unlockedWinsAtHorizon = diffBestUnlocked !== null && diffBestUnlocked >= 0;

        return (
          <section key={`${c.carrier}-${c.promo_id}`} class="rounded-[22px] border border-[#E5DFCF] bg-white p-4 sm:p-5">
            <div class="flex flex-wrap items-start justify-between gap-3 border-b border-dashed border-[#E5DFCF] pb-3.5">
              <div>
                <div class="flex items-center gap-2.5">
                  <span
                    style={{ backgroundColor: brand.bg, color: brand.text }}
                    class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[11px] font-extrabold shadow-xs"
                    aria-hidden="true"
                  >
                    {brand.badge}
                  </span>
                  <h3 class="font-display text-lg font-bold text-[#0F3D3E]">
                    {plan.carrier_name} {plan.plan_name}{' '}
                    <span class="font-sans text-xs font-normal text-[#4B6B65]">(cheapest eligible plan for this promo)</span>
                  </h3>
                </div>
                {promo && (() => {
                  const effectiveRetail = promo.retail_price ?? phone.unlocked_msrp;
                  const extraCredit = promo.total_credit - effectiveRetail;
                  return (
                    <div class="mt-2 flex flex-wrap gap-1.5 text-xs text-[#4B6B65]">
                      <span class="rounded-full bg-[#FAF7EE] px-2.5 py-0.5 font-semibold text-[#0F3D3E] ring-1 ring-[#E5DFCF]">
                        Up to {usd(promo.total_credit)} credit / phone ({promo.credit_months} mo{' '}
                        {promo.trade_in_delivery === 'instant' ? 'instant' : 'bill credits'})
                      </span>
                      {promo.retail_price !== undefined && promo.retail_price !== phone.unlocked_msrp && (
                        <span class="rounded-full bg-[#FEF3C7] px-2.5 py-0.5 font-semibold text-[#92400E]">
                          Carrier retail: {usd(promo.retail_price)} (vs. {usd(phone.unlocked_msrp)} unlocked)
                        </span>
                      )}
                      {extraCredit > 2 && (
                        <span class="rounded-full bg-[#D4F3DF] px-2.5 py-0.5 font-semibold text-[#0F3D3E]">
                          Includes {usd(extraCredit)} in extra bill credits above phone price
                        </span>
                      )}
                      {promo.requires_trade_in && (
                        <span class="rounded-full bg-[#FDE8E4] px-2.5 py-0.5 font-semibold text-[#B93827]">Trade-in required</span>
                      )}
                      {promo.requires_port_in && (
                        <span class="rounded-full bg-[#DBEAFE] px-2.5 py-0.5 font-semibold text-[#1E40AF]">Port-in required</span>
                      )}
                      {promo.pick_cost !== undefined && (
                        <span class="rounded-full bg-[#EDE9FE] px-2.5 py-0.5 font-semibold text-[#5B21B6]">
                          Costs {promo.pick_cost} T-Mix Pick{promo.pick_cost === 1 ? '' : 's'} / phone
                        </span>
                      )}
                    </div>
                  );
                })()}
                {c.promo_at_horizon.device?.promo_skipped_for_picks && (
                  <p class="mt-1.5 text-xs font-semibold text-[#0F6A73]">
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

            {/* Colorful Route A vs. Route B Split Cards (Mobile 1-col · iPad/Desktop 2-col) */}
            {c.best_unlocked_at_horizon && unlockedPlan && diffBestUnlocked !== null && (
              <div class="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
                {/* Route A: Unlocked + Best MVNO */}
                <div
                  class={`rounded-2xl border p-4 ${
                    unlockedWinsAtHorizon
                      ? 'border-[#86EFAC] bg-[#E8F8EE]'
                      : 'border-[#E5DFCF] bg-[#FAF7EE]'
                  }`}
                >
                  <div class="flex items-center justify-between gap-2">
                    <span class="text-[11px] font-bold uppercase tracking-wider text-[#0F3D3E]">
                      Route A · Buy Unlocked + Best Plan
                    </span>
                    {unlockedWinsAtHorizon && (
                      <span class="rounded-full bg-[#F9CC56] px-2.5 py-0.5 text-[11px] font-extrabold text-[#0F3D3E]">
                        ★ Saves {usd(diffBestUnlocked)}
                      </span>
                    )}
                  </div>
                  <div class="mt-1.5 text-sm font-bold text-[#0F3D3E]">
                    Unlocked {phone.model_name} + {unlockedPlan.carrier_name} {unlockedPlan.plan_name}
                  </div>
                  <div class="mt-2 flex items-baseline gap-2">
                    <span class="font-mono text-2xl font-extrabold text-[#0F3D3E]">
                      {usd(c.best_unlocked_at_horizon.total_net_of_perks)}
                    </span>
                    <span class="text-xs text-[#4B6B65]">
                      over {h.horizon_months} mo ({usd(c.best_unlocked_at_horizon.normalized_monthly_avg)}/mo avg)
                    </span>
                  </div>
                  <div class="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-[#4B6B65]">
                    <span>Upfront: <strong class="font-mono text-[#0F3D3E]">{usd(c.best_unlocked_at_horizon.upfront_cash_due)}</strong></span>
                    <span class="font-semibold text-[#15803D]">$0 lock-in · Unlocked Day 1</span>
                  </div>
                </div>

                {/* Route B: Carrier Deal */}
                <div
                  class={`rounded-2xl border p-4 ${
                    !unlockedWinsAtHorizon
                      ? 'border-[#86EFAC] bg-[#E8F8EE]'
                      : 'border-[#F7C5BA] bg-[#FFF5F2]'
                  }`}
                >
                  <div class="flex items-center justify-between gap-2">
                    <span class="text-[11px] font-bold uppercase tracking-wider text-[#0F3D3E]">
                      Route B · Carrier Promo ({h.horizon_months}-Mo Exit)
                    </span>
                    {!unlockedWinsAtHorizon ? (
                      <span class="rounded-full bg-[#F9CC56] px-2.5 py-0.5 text-[11px] font-extrabold text-[#0F3D3E]">
                        ★ Saves {usd(-diffBestUnlocked)}
                      </span>
                    ) : (
                      <span class="rounded-full bg-[#FDE8E4] px-2.5 py-0.5 text-[11px] font-bold text-[#B93827]">
                        +{usd(diffBestUnlocked)} more
                      </span>
                    )}
                  </div>
                  <div class="mt-1.5 text-sm font-bold text-[#0F3D3E]">
                    {plan.carrier_name} {plan.plan_name} + Carrier Credits
                  </div>
                  <div class="mt-2 flex items-baseline gap-2">
                    <span class="font-mono text-2xl font-extrabold text-[#0F3D3E]">
                      {usd(c.promo_at_horizon.total_net_of_perks)}
                    </span>
                    <span class="text-xs text-[#4B6B65]">
                      over {h.horizon_months} mo ({usd(c.promo_at_horizon.normalized_monthly_avg)}/mo avg)
                    </span>
                  </div>
                  <div class="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-[#4B6B65]">
                    <span>Upfront: <strong class="font-mono text-[#0F3D3E]">{usd(c.promo_at_horizon.upfront_cash_due)}</strong></span>
                    {buyout > 0 ? (
                      <span class="font-semibold text-[#B93827]">
                        Includes {usd(buyout)} early-exit buyout @ Mo {h.horizon_months}
                      </span>
                    ) : (
                      <span class="font-semibold text-[#15803D]">$0 buyout (paid off)</span>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Full Dual-Row / Side-by-Side Comparison Table */}
            <div class="mt-4 overflow-x-auto rounded-2xl border border-[#E5DFCF]">
              <table class="w-full min-w-[600px] border-collapse text-left text-xs sm:text-sm">
                <thead class="border-b border-[#E5DFCF] bg-[#FAF7EE] text-[11px] font-bold uppercase tracking-wider text-[#4B6B65]">
                  <tr>
                    <th class="px-3 py-2">Path</th>
                    <th class="px-3 py-2 text-right">Upfront / Mo 1</th>
                    <th class="px-3 py-2 text-right">Monthly Avg</th>
                    <th class="px-3 py-2 text-right">Total Net of Perks</th>
                    <th class="px-3 py-2 text-right">Notes</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-slate-100 bg-white">
                  <tr>
                    <td class="px-3 py-2.5 font-medium text-slate-900">
                      Carrier Promo — Leave at Month {h.horizon_months}
                    </td>
                    <td class="px-3 py-2.5 text-right font-mono">{usd(c.promo_at_horizon.upfront_cash_due)}</td>
                    <td class="px-3 py-2.5 text-right font-mono">{usd(c.promo_at_horizon.normalized_monthly_avg)}/mo</td>
                    <td class="px-3 py-2.5 text-right font-mono font-semibold">{usd(c.promo_at_horizon.total_net_of_perks)}</td>
                    <td class="px-3 py-2.5 text-right text-xs text-slate-600">
                      {buyout > 0 ? `Includes ${usd(buyout)} remaining balance buyout` : 'Paid off at horizon'}
                    </td>
                  </tr>

                  {c.promo_full_term && fullTermMonths !== null && (
                    <tr class="bg-slate-50/70">
                      <td class="px-3 py-2.5 font-medium text-slate-900">
                        Carrier Promo — Stay Full {fullTermMonths}-Month Term
                      </td>
                      <td class="px-3 py-2.5 text-right font-mono">{usd(c.promo_full_term.upfront_cash_due)}</td>
                      <td class="px-3 py-2.5 text-right font-mono">{usd(c.promo_full_term.normalized_monthly_avg)}/mo</td>
                      <td class="px-3 py-2.5 text-right font-mono font-semibold">{usd(c.promo_full_term.total_net_of_perks)}</td>
                      <td class="px-3 py-2.5 text-right text-xs text-slate-600">
                        $0 early-exit buyout (all {fullTermMonths} credits earned)
                      </td>
                    </tr>
                  )}

                  <tr>
                    <td class="px-3 py-2.5 text-slate-800">
                      Buy Unlocked + Same Plan ({plan.carrier_name} {plan.plan_name}, {h.horizon_months} mo)
                    </td>
                    <td class="px-3 py-2.5 text-right font-mono">
                      {usd(c.same_plan_unlocked_at_horizon.upfront_cash_due)}
                    </td>
                    <td class="px-3 py-2.5 text-right font-mono">
                      {usd(c.same_plan_unlocked_at_horizon.normalized_monthly_avg)}/mo
                    </td>
                    <td class="px-3 py-2.5 text-right font-mono">
                      {usd(c.same_plan_unlocked_at_horizon.total_net_of_perks)}
                    </td>
                    <td class="px-3 py-2.5 text-right text-xs text-slate-600">
                      {diffSamePlan >= 0
                        ? `Unlocked saves ${usd(diffSamePlan)}`
                        : `Carrier promo saves ${usd(-diffSamePlan)}`}
                    </td>
                  </tr>

                  {c.best_unlocked_at_horizon && unlockedPlan && (
                    <tr class="bg-emerald-50/40">
                      <td class="px-3 py-2.5 font-medium text-slate-900">
                        Buy Unlocked + Best Plan: {unlockedPlan.carrier_name} {unlockedPlan.plan_name} ({h.horizon_months} mo)
                      </td>
                      <td class="px-3 py-2.5 text-right font-mono">
                        {usd(c.best_unlocked_at_horizon.upfront_cash_due)}
                      </td>
                      <td class="px-3 py-2.5 text-right font-mono">
                        {usd(c.best_unlocked_at_horizon.normalized_monthly_avg)}/mo
                      </td>
                      <td class="px-3 py-2.5 text-right font-mono font-semibold text-emerald-900">
                        {usd(c.best_unlocked_at_horizon.total_net_of_perks)}
                      </td>
                      <td class="px-3 py-2.5 text-right text-xs font-medium">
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
                      <td class="px-3 py-2.5 font-medium text-slate-900">
                        Buy Unlocked + Best Plan: {unlockedFullTermPlan.carrier_name} {unlockedFullTermPlan.plan_name} ({fullTermMonths} mo)
                      </td>
                      <td class="px-3 py-2.5 text-right font-mono">
                        {usd(c.best_unlocked_full_term.upfront_cash_due)}
                      </td>
                      <td class="px-3 py-2.5 text-right font-mono">
                        {usd(c.best_unlocked_full_term.normalized_monthly_avg)}/mo
                      </td>
                      <td class="px-3 py-2.5 text-right font-mono font-semibold text-emerald-900">
                        {usd(c.best_unlocked_full_term.total_net_of_perks)}
                      </td>
                      <td class="px-3 py-2.5 text-right text-xs font-medium">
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
