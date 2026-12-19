/**
 * Shared household inputs; writes to the page store and mirrors state into the
 * URL without disturbing incoming utm_* attribution params before landing capture.
 * MUST NOT import affiliates/**.
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import { trackEvent } from '../../lib/analytics';
import { usd } from '../../lib/format';
import { US_STATE_CODES } from '../../schemas/common';
import type { HouseholdInput } from '../../schemas/household';
import type { Phone } from '../../schemas/phone';
import type { StreamingPerk } from '../../schemas/streaming-perk';
import {
  DEFAULT_HOUSEHOLD,
  HOUSEHOLD_PARAM_KEYS,
  buildShareUrl,
  buildSyncedPathUrl,
  serializeHousehold,
} from '../../state/household';
import { useHousehold } from '../hooks';

interface Props {
  initialHousehold: HouseholdInput;
  services: StreamingPerk[];
  phones: Phone[];
  mode?: 'wireless' | 'free-phone' | undefined;
}

const LINE_PRESETS = [1, 2, 3, 4] as const;
const HORIZON_PRESETS = [24, 36] as const;
const RESALE_PRESETS = [0, 200, 400, 600, 800] as const;
const HIGH_SPEED_PRESETS = [0, 10, 35, 50, 100] as const;
const HOTSPOT_PRESETS = [0, 5, 15, 30] as const;

export default function HouseholdForm({ initialHousehold, services, phones, mode = 'wireless' }: Props) {
  const [h, setStore] = useHousehold(initialHousehold);
  const [didHydrate, setDidHydrate] = useState(false);
  const [copied, setCopied] = useState(false);
  const calcTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const set = (patch: Partial<HouseholdInput>) => {
    setStore(patch);
    const next = { ...h, ...patch };
    if (calcTimer.current) clearTimeout(calcTimer.current);
    calcTimer.current = setTimeout(() => {
      trackEvent('calc_completed', {
        view: mode,
        lines: next.lines,
        horizon_months: next.horizon_months,
        has_current_bill: next.current_bill !== null,
        has_phone: next.phone !== null,
      });
    }, 800);
  };

  useEffect(() => {
    return () => {
      if (calcTimer.current) clearTimeout(calcTimer.current);
    };
  }, []);

  // Runs after useHousehold's hydration effect so incoming URL params are never overwritten.
  useEffect(() => {
    setDidHydrate(true);
  }, []);

  useEffect(() => {
    if (!didHydrate || typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    const next = new URL(window.location.href);
    for (const k of HOUSEHOLD_PARAM_KEYS) next.searchParams.delete(k);
    for (const [k, v] of serializeHousehold(h)) next.searchParams.set(k, v);
    if (next.toString() !== url.toString()) {
      window.history.replaceState(window.history.state, '', next);
    }
  }, [didHydrate, h]);

  const copyShareLink = async () => {
    await navigator.clipboard.writeText(buildShareUrl(window.location.href, h));
    trackEvent('share_link_copied', { view: mode });
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const resetAll = () => {
    set({
      ...DEFAULT_HOUSEHOLD,
      wanted_services: [],
      user_perk_prices: {},
    });
  };

  const parseMoneyInput = (raw: string): number | null => {
    const t = raw.trim();
    if (t === '') return null;
    const n = Number(t);
    return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null;
  };

  const setLines = (lines: number) => {
    const clampedFinanced = Math.min(h.financed_phones_count, lines);
    set({ lines, financed_phones_count: Math.max(1, clampedFinanced) });
  };

  const serviceBaseline =
    h.current_bill !== null ? Math.max(0, h.current_bill - h.current_device_installments) : null;

  const activePhoneSlug = mode === 'free-phone' ? (h.phone ?? phones[0]?.slug ?? '') : (h.phone ?? '');
  const showDeviceControls = mode === 'free-phone' || h.phone !== null;

  return (
    <form
      class="space-y-4 rounded-[22px] border border-[#E5DFCF] bg-white p-4 text-sm sm:p-5"
      onSubmit={(e) => e.preventDefault()}
    >
      {/* Row 1: Core household inputs */}
      <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <div class="flex flex-col gap-1">
          <span class="text-xs font-bold text-[#0F3D3E]">Lines</span>
          <div class="grid grid-cols-4 gap-1" role="group" aria-label="Number of lines">
            {LINE_PRESETS.map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => setLines(n)}
                class={`min-h-[40px] rounded-xl border px-2 py-1.5 text-center text-sm font-bold transition-colors sm:min-h-[36px] ${
                  h.lines === n
                    ? 'border-[#0F3D3E]/30 bg-[#F9CC56] text-[#0F3D3E] shadow-xs'
                    : 'border-[#E5DFCF] bg-[#FAF7EE] text-[#0F3D3E] hover:bg-[#E8F8EE]'
                }`}
              >
                {n}
              </button>
            ))}
          </div>
        </div>

        <label class="flex flex-col gap-1">
          <span class="text-xs font-bold text-[#0F3D3E]">State</span>
          <select
            value={h.state}
            onChange={(e) => set({ state: (e.currentTarget as HTMLSelectElement).value as HouseholdInput['state'] })}
            class="min-h-[40px] rounded-xl border border-[#E5DFCF] bg-[#FAF7EE] px-2.5 py-1.5 text-base font-medium text-[#0F3D3E] sm:min-h-[36px] sm:text-sm"
          >
            {US_STATE_CODES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>

        <label class="flex flex-col gap-1">
          <span class="text-xs font-bold text-[#0F3D3E]">AutoPay payment</span>
          <select
            value={h.autopay}
            onChange={(e) => set({ autopay: (e.currentTarget as HTMLSelectElement).value as HouseholdInput['autopay'] })}
            class="min-h-[40px] rounded-xl border border-[#E5DFCF] bg-[#FAF7EE] px-2.5 py-1.5 text-base font-medium text-[#0F3D3E] sm:min-h-[36px] sm:text-sm"
          >
            <option value="ach">Bank account (ACH)</option>
            <option value="debit">Debit card</option>
            <option value="credit">Credit card</option>
            <option value="none">No AutoPay</option>
          </select>
        </label>

        <div class="flex flex-col gap-1">
          <span class="text-xs font-bold text-[#0F3D3E]">Customer status</span>
          <div class="grid grid-cols-2 gap-1" role="group" aria-label="Switching or existing customer">
            <button
              type="button"
              onClick={() => set({ is_port_in: true })}
              class={`min-h-[40px] rounded-xl border px-2 py-1.5 text-xs font-bold transition-colors sm:min-h-[36px] ${
                h.is_port_in
                  ? 'border-[#0F3D3E]/30 bg-[#F9CC56] text-[#0F3D3E] shadow-xs'
                  : 'border-[#E5DFCF] bg-[#FAF7EE] text-[#0F3D3E] hover:bg-[#E8F8EE]'
              }`}
            >
              Switching
            </button>
            <button
              type="button"
              onClick={() => set({ is_port_in: false })}
              class={`min-h-[40px] rounded-xl border px-2 py-1.5 text-xs font-bold transition-colors sm:min-h-[36px] ${
                !h.is_port_in
                  ? 'border-[#0F3D3E]/30 bg-[#F9CC56] text-[#0F3D3E] shadow-xs'
                  : 'border-[#E5DFCF] bg-[#FAF7EE] text-[#0F3D3E] hover:bg-[#E8F8EE]'
              }`}
            >
              Existing
            </button>
          </div>
        </div>

        <div class="flex flex-col gap-1">
          <span class="text-xs font-bold text-[#0F3D3E]">Horizon (months)</span>
          <div class="flex gap-1">
            {HORIZON_PRESETS.map((mo) => (
              <button
                key={mo}
                type="button"
                onClick={() => set({ horizon_months: mo })}
                class={`min-h-[40px] flex-1 rounded-xl border px-2 py-1.5 text-xs font-bold transition-colors sm:min-h-[36px] ${
                  h.horizon_months === mo
                    ? 'border-[#0F3D3E]/30 bg-[#F9CC56] text-[#0F3D3E] shadow-xs'
                    : 'border-[#E5DFCF] bg-[#FAF7EE] text-[#0F3D3E] hover:bg-[#E8F8EE]'
                }`}
              >
                {mo}m
              </button>
            ))}
            <input
              type="number"
              min={1}
              max={60}
              aria-label="Custom months to compare"
              value={h.horizon_months}
              onInput={(e) => {
                const v = Number((e.currentTarget as HTMLInputElement).value);
                if (Number.isInteger(v) && v >= 1 && v <= 60) set({ horizon_months: v });
              }}
              class="min-h-[40px] w-16 rounded-xl border border-[#E5DFCF] bg-[#FAF7EE] px-2 py-1.5 text-base font-medium text-[#0F3D3E] sm:min-h-[36px] sm:text-xs"
            />
          </div>
        </div>
      </div>

      <div class="flex flex-wrap items-center justify-between gap-2 text-xs text-[#4B6B65]">
        <p>
          Models 1–4 lines on the same plan tier; for mixed-tier accounts, enter your current service-only bill below to compare honestly.
        </p>
        <div class="flex flex-wrap items-center gap-1.5" role="group" aria-label="Wireless tax benchmark">
          <span class="font-bold text-[#0F3D3E]">Tax estimate:</span>
          <button
            type="button"
            onClick={() => set({ tax_mode: 'state_local' })}
            class={`min-h-[34px] rounded-full border px-3 py-1 text-xs font-bold transition-colors ${
              h.tax_mode === 'state_local'
                ? 'border-[#0F3D3E]/30 bg-[#F9CC56] text-[#0F3D3E]'
                : 'border-[#E5DFCF] bg-[#FAF7EE] text-[#0F3D3E] hover:bg-[#E8F8EE]'
            }`}
          >
            State &amp; Local (Default)
          </button>
          <button
            type="button"
            onClick={() => set({ tax_mode: 'combined' })}
            class={`min-h-[34px] rounded-full border px-3 py-1 text-xs font-bold transition-colors ${
              h.tax_mode === 'combined'
                ? 'border-[#0F3D3E]/30 bg-[#F9CC56] text-[#0F3D3E]'
                : 'border-[#E5DFCF] bg-[#FAF7EE] text-[#0F3D3E] hover:bg-[#E8F8EE]'
            }`}
          >
            Combined (+14.39% Fed USF)
          </button>
        </div>
      </div>

      {/* Row 2: Existing Postpaid "Stay vs. Leave" Baseline */}
      <div class="rounded-2xl border border-[#C7E9D3] bg-[#E8F8EE]/70 p-3.5">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <span class="text-[11px] font-bold uppercase tracking-[0.1em] text-[#E85D4A]">
            Stay vs. Leave Baseline (Optional)
          </span>
          {serviceBaseline !== null && (
            <span class="rounded-full bg-[#0F3D3E] px-2.5 py-0.5 text-xs font-semibold text-[#F9CC56]">
              Current service-only baseline: {usd(serviceBaseline)}/mo ({usd(serviceBaseline * h.horizon_months)} / {h.horizon_months} mo)
            </span>
          )}
        </div>
        <div class="mt-2 grid gap-3 sm:grid-cols-2">
          <label class="flex flex-col gap-1">
            <span class="text-xs font-medium text-[#0F3D3E]">Current monthly wireless bill ($/mo total)</span>
            <input
              type="number"
              min={0}
              step="0.01"
              placeholder="e.g. 165"
              value={h.current_bill ?? ''}
              onInput={(e) => set({ current_bill: parseMoneyInput((e.currentTarget as HTMLInputElement).value) })}
              class="min-h-[40px] rounded-xl border border-[#C7E9D3] bg-white px-2.5 py-1.5 text-base text-[#0F3D3E] sm:min-h-[36px] sm:text-sm"
            />
          </label>
          <label class="flex flex-col gap-1">
            <span class="text-xs font-medium text-[#0F3D3E]">
              Device installments inside that bill ($/mo — subtracted so savings aren't inflated)
            </span>
            <input
              type="number"
              min={0}
              step="0.01"
              placeholder="0"
              value={h.current_device_installments === 0 ? '' : h.current_device_installments}
              onInput={(e) =>
                set({ current_device_installments: parseMoneyInput((e.currentTarget as HTMLInputElement).value) ?? 0 })
              }
              class="min-h-[40px] rounded-xl border border-[#C7E9D3] bg-white px-2.5 py-1.5 text-base text-[#0F3D3E] sm:min-h-[36px] sm:text-sm"
            />
          </label>
        </div>
      </div>

      {/* Row 3: Network & Data-Quality Floor */}
      <div class="grid gap-3 sm:grid-cols-3">
        <label class="flex flex-col gap-1">
          <span class="text-xs font-bold uppercase tracking-wide text-[#4B6B65]">Keep My Network</span>
          <select
            value={h.host_network_filter}
            onChange={(e) =>
              set({
                host_network_filter: (e.currentTarget as HTMLSelectElement)
                  .value as HouseholdInput['host_network_filter'],
              })
            }
            class="min-h-[40px] rounded-xl border border-[#DDD6C5] bg-[#FAF7EE] px-2.5 py-1.5 text-base font-medium text-[#0F3D3E] sm:min-h-[36px] sm:text-sm"
          >
            <option value="any">Any US network</option>
            <option value="verizon">Verizon towers (+ multi-network)</option>
            <option value="tmobile">T-Mobile towers (+ multi-network)</option>
            <option value="att">AT&amp;T towers (+ multi-network)</option>
          </select>
        </label>

        <label class="flex flex-col gap-1">
          <span class="text-xs font-bold uppercase tracking-wide text-[#4B6B65]">Min high-speed data / line</span>
          <select
            value={String(h.min_high_speed_gb)}
            onChange={(e) => set({ min_high_speed_gb: Number((e.currentTarget as HTMLSelectElement).value) })}
            class="min-h-[40px] rounded-xl border border-[#DDD6C5] bg-[#FAF7EE] px-2.5 py-1.5 text-base font-medium text-[#0F3D3E] sm:min-h-[36px] sm:text-sm"
          >
            {HIGH_SPEED_PRESETS.map((gb) => (
              <option key={gb} value={String(gb)}>
                {gb === 0 ? 'Any allowance' : `At least ${gb} GB`}
              </option>
            ))}
          </select>
        </label>

        <label class="flex flex-col gap-1">
          <span class="text-xs font-bold uppercase tracking-wide text-[#4B6B65]">Min high-speed hotspot / line</span>
          <select
            value={String(h.min_hotspot_gb)}
            onChange={(e) => set({ min_hotspot_gb: Number((e.currentTarget as HTMLSelectElement).value) })}
            class="min-h-[40px] rounded-xl border border-[#DDD6C5] bg-[#FAF7EE] px-2.5 py-1.5 text-base font-medium text-[#0F3D3E] sm:min-h-[36px] sm:text-sm"
          >
            {HOTSPOT_PRESETS.map((gb) => (
              <option key={gb} value={String(gb)}>
                {gb === 0 ? 'Any hotspot' : `At least ${gb} GB`}
              </option>
            ))}
          </select>
        </label>
      </div>

      {/* Row 4: Phone & Symmetric Old-Phone Resale */}
      <div class="rounded-2xl border border-[#E5DFCF] bg-[#FAF7EE]/70 p-3.5">
        <div class="grid gap-3 sm:grid-cols-3">
          <label class="flex flex-col gap-1 sm:col-span-2">
            <span class="text-xs font-bold uppercase tracking-wide text-[#4B6B65]">
              {mode === 'free-phone' ? 'Flagship phone to audit' : 'Phone (optional — includes device & promo math)'}
            </span>
            <select
              value={activePhoneSlug}
              onChange={(e) => set({ phone: (e.currentTarget as HTMLSelectElement).value || null })}
              class="min-h-[40px] rounded-xl border border-[#DDD6C5] bg-white px-2.5 py-1.5 text-base font-medium text-[#0F3D3E] sm:min-h-[36px] sm:text-sm"
            >
              {mode !== 'free-phone' && <option value="">Bring my own phone (BYOD)</option>}
              {phones.map((p) => (
                <option key={p.slug} value={p.slug}>
                  {p.maker_name} {p.model_name} ({usd(p.unlocked_msrp)} unlocked MSRP)
                </option>
              ))}
            </select>
          </label>

          {showDeviceControls && (
            <label class="flex flex-col gap-1">
              <span class="text-xs font-bold uppercase tracking-wide text-[#4B6B65]">Phones financed / bought</span>
              <select
                value={String(Math.min(h.financed_phones_count, h.lines))}
                onChange={(e) => set({ financed_phones_count: Number((e.currentTarget as HTMLSelectElement).value) })}
                class="min-h-[40px] rounded-xl border border-[#DDD6C5] bg-white px-2.5 py-1.5 text-base font-medium text-[#0F3D3E] sm:min-h-[36px] sm:text-sm"
              >
                {Array.from({ length: Math.min(h.lines, 4) }, (_, idx) => idx + 1).map((n) => (
                  <option key={n} value={String(n)}>
                    {n} {n === 1 ? 'phone' : 'phones'}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>

        {showDeviceControls && (
          <div class="mt-3 border-t border-[#E5DFCF] pt-3">
            <div class="flex flex-wrap items-end gap-3">
              <label class="flex flex-col gap-1">
                <span class="text-xs font-semibold text-[#0F3D3E]">
                  Old phone resale value ($/phone — credited on Unlocked path)
                </span>
                <input
                  type="number"
                  min={0}
                  step="1"
                  value={h.old_phone_resale_value}
                  onInput={(e) =>
                    set({ old_phone_resale_value: parseMoneyInput((e.currentTarget as HTMLInputElement).value) ?? 0 })
                  }
                  class="min-h-[40px] w-36 rounded-xl border border-[#DDD6C5] bg-white px-2.5 py-1.5 text-base font-medium text-[#0F3D3E] sm:min-h-[36px] sm:text-sm"
                />
              </label>
              <div class="flex flex-wrap gap-1.5" role="group" aria-label="Old phone resale presets">
                {RESALE_PRESETS.map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => set({ old_phone_resale_value: v })}
                    class={`min-h-[34px] rounded-full border px-3 py-1 text-xs font-bold transition-colors ${
                      h.old_phone_resale_value === v
                        ? 'border-[#0F3D3E] bg-[#F9CC56] text-[#0F3D3E]'
                        : 'border-[#DDD6C5] bg-white text-[#4B6B65] hover:border-[#0F3D3E] hover:text-[#0F3D3E]'
                    }`}
                  >
                    ${v}
                  </button>
                ))}
              </div>
            </div>
            <p class="mt-1.5 text-xs text-[#4B6B65]">
              Prevents valuing your trade-in at $0 on the Unlocked + MVNO path. Enter your phone's real Swappa or Apple/Samsung cash resale value when a carrier advertises an inflated bill-credit promo.
            </p>
          </div>
        )}
      </div>

      {/* Row 5: Bundled Streaming Perks */}
      <fieldset class="rounded-2xl border border-[#E5DFCF] bg-[#FAF7EE]/70 p-3.5">
        <legend class="px-1.5 text-xs font-bold uppercase tracking-wide text-[#0F3D3E]">
          Streaming services your household already pays for (modeled once per household)
        </legend>
        <div class="mt-1.5 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {services.map((s) => {
            const checked = h.wanted_services.includes(s.id);
            const customPrice = h.user_perk_prices[s.id];
            return (
              <div
                key={s.id}
                class={`flex flex-col gap-1 rounded-xl border p-2.5 transition-colors ${
                  checked ? 'border-[#0F3D3E] bg-[#E8F8EE]' : 'border-[#E5DFCF] bg-white'
                }`}
              >
                <label class="flex cursor-pointer items-start gap-2">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) => {
                      const on = (e.currentTarget as HTMLInputElement).checked;
                      const nextPrices = { ...h.user_perk_prices };
                      if (!on) delete nextPrices[s.id];
                      set({
                        wanted_services: on
                          ? [...h.wanted_services, s.id]
                          : h.wanted_services.filter((x) => x !== s.id),
                        user_perk_prices: nextPrices,
                      });
                    }}
                    class="mt-0.5 accent-[#0F3D3E]"
                  />
                  <span class="text-xs text-[#0F3D3E]">
                    <strong>{s.name}</strong> <span class="text-[#4B6B65]">({s.tier} · {usd(s.standalone_monthly_price)}/mo)</span>
                  </span>
                </label>
                {checked && (
                  <label class="ml-5 flex items-center gap-1.5 text-[11px] font-medium text-[#0F3D3E]">
                    You pay $/mo:
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      placeholder={String(s.standalone_monthly_price)}
                      value={customPrice ?? ''}
                      onInput={(e) => {
                        const parsed = parseMoneyInput((e.currentTarget as HTMLInputElement).value);
                        const nextPrices = { ...h.user_perk_prices };
                        if (parsed === null) delete nextPrices[s.id];
                        else nextPrices[s.id] = parsed;
                        set({ user_perk_prices: nextPrices });
                      }}
                      class="w-20 rounded-lg border border-[#C7E9D3] bg-white px-2 py-0.5 text-[11px] text-[#0F3D3E]"
                    />
                  </label>
                )}
              </div>
            );
          })}
        </div>
      </fieldset>

      {/* Row 6: Actions & Synced Cross-View Switcher */}
      <div class="flex flex-wrap items-center justify-between gap-3 border-t border-[#E5DFCF] pt-3.5">
        <div class="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={copyShareLink}
            class="min-h-[38px] rounded-full bg-[#0F3D3E] px-4 py-1.5 text-xs font-bold text-white shadow-xs transition-colors hover:bg-[#175556]"
          >
            {copied ? 'Copied shareable link!' : 'Copy shareable link'}
          </button>
          <button
            type="button"
            onClick={resetAll}
            class="min-h-[38px] rounded-full border border-[#DDD6C5] bg-white px-3.5 py-1.5 text-xs font-semibold text-[#4B6B65] transition-colors hover:border-[#0F3D3E] hover:text-[#0F3D3E]"
          >
            Reset
          </button>
        </div>

        <div class="flex flex-wrap items-center gap-2 text-xs text-[#4B6B65]">
          <span>Keep inputs &amp; switch view:</span>
          <a
            href={buildSyncedPathUrl('/us/wireless/', h)}
            class={`underline decoration-[#0F3D3E]/40 underline-offset-2 hover:text-[#0F3D3E] ${mode === 'wireless' ? 'font-bold text-[#0F3D3E]' : ''}`}
          >
            Wireless Plans
          </a>
          <span>·</span>
          <a
            href={buildSyncedPathUrl('/us/wireless/free-phone-calculator/', h)}
            class={`underline decoration-[#0F3D3E]/40 underline-offset-2 hover:text-[#0F3D3E] ${mode === 'free-phone' ? 'font-bold text-[#0F3D3E]' : ''}`}
          >
            Free Phone Trap
          </a>
          <span>·</span>
          <a href={buildSyncedPathUrl('/us/wireless/streaming-perks/', h)} class="underline decoration-[#0F3D3E]/40 underline-offset-2 hover:text-[#0F3D3E]">
            Streaming Perks
          </a>
        </div>
      </div>
    </form>
  );
}
