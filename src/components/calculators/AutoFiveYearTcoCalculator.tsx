import { useEffect, useMemo, useState } from 'preact/hooks';
import { compareVehiclesFiveYearTco, type VehicleTcoComparison } from '../../engines/auto-tco';
import {
  DEFAULT_AUTO_STATE,
  parseAutoState,
  serializeAutoState,
  toVehicleTcoInput,
  type AutoXrayState,
} from '../../state/auto';
import type { AutoVehicle, StateAutoRuleRow, StateEnergyRateRow } from '../../schemas/auto';
import { US_STATE_CODES, type UsStateCode } from '../../schemas/common';

export interface VehiclePreset {
  id: string;
  label: string;
  vehicleIds: readonly string[];
}

export const DEFAULT_AUTO_PRESETS: readonly VehiclePreset[] = [
  { id: 'compact-sedan', label: 'Sedans: Civic vs. Camry Hybrid vs. Model 3', vehicleIds: ['honda-civic-gas', 'toyota-camry-hybrid', 'tesla-model-3'] },
  { id: 'compact-suv', label: 'Compact SUVs: CR-V vs. RAV4 Hybrid vs. Model Y vs. IONIQ 5', vehicleIds: ['honda-cr-v-gas', 'toyota-rav4-hybrid', 'tesla-model-y', 'hyundai-ioniq-5'] },
  { id: 'family-suv', label: 'Family SUVs: Outback vs. CR-V Hybrid vs. EV9', vehicleIds: ['subaru-outback-gas', 'honda-cr-v-hybrid', 'kia-ev9'] },
  { id: 'pickup', label: 'Pickups: F-150 Gas vs. Lightning', vehicleIds: ['ford-f150-gas', 'ford-f150-lightning'] },
];

export interface AutoFiveYearTcoCalculatorProps {
  vehicles: readonly AutoVehicle[];
  stateRules: Readonly<Record<UsStateCode, StateAutoRuleRow>>;
  energyRates: Readonly<Record<UsStateCode, StateEnergyRateRow>>;
  stateNames?: Readonly<Partial<Record<UsStateCode, string>>>;
  sourceUrl?: string;
  verifiedAt?: string;
  initialState?: Partial<AutoXrayState>;
  caption?: string;
}

const usd = (n: number) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(n);

const POWERTRAIN_BADGE: Record<AutoVehicle['powertrain'], { label: string; cls: string }> = {
  ev: { label: 'EV', cls: 'bg-[#D4F3DF] text-[#0F3D3E]' },
  hybrid: { label: 'Hybrid', cls: 'bg-[#FEF3C7] text-[#78350F]' },
  phev: { label: 'PHEV', cls: 'bg-[#E0F2FE] text-[#0C4A6E]' },
  gas: { label: 'Gas', cls: 'bg-[#F3F0E6] text-[#4B6B65]' },
};

export default function AutoFiveYearTcoCalculator({
  vehicles,
  stateRules,
  energyRates,
  stateNames,
  sourceUrl,
  verifiedAt,
  initialState,
  caption,
}: AutoFiveYearTcoCalculatorProps) {
  const byId = useMemo(() => new Map(vehicles.map((v) => [v.id, v])), [vehicles]);
  const fallbackIds = useMemo(
    () => DEFAULT_AUTO_PRESETS[0]!.vehicleIds.filter((id) => byId.has(id)),
    [byId],
  );

  const baseDefaults = useMemo<AutoXrayState>(
    () => ({
      ...DEFAULT_AUTO_STATE,
      ...initialState,
      vehicle_ids:
        initialState?.vehicle_ids && initialState.vehicle_ids.length >= 2
          ? initialState.vehicle_ids.filter((id) => byId.has(id))
          : fallbackIds,
    }),
    [initialState, byId, fallbackIds],
  );

  const [state, setState] = useState<AutoXrayState>(baseDefaults);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    setHydrated(true);
    if (typeof window !== 'undefined' && window.location.search) {
      const parsed = parseAutoState(window.location.search, baseDefaults);
      const validIds = parsed.vehicle_ids.filter((id) => byId.has(id));
      setState({ ...parsed, vehicle_ids: validIds.length >= 2 ? validIds : fallbackIds });
    }
  }, [baseDefaults, byId, fallbackIds]);

  useEffect(() => {
    if (!hydrated || typeof window === 'undefined') return;
    const qs = serializeAutoState(state, baseDefaults).toString();
    const next = qs ? `${window.location.pathname}?${qs}` : window.location.pathname;
    if (next !== `${window.location.pathname}${window.location.search}`) {
      window.history.replaceState(null, '', next);
    }
  }, [state, hydrated, baseDefaults]);

  const selectedVehicles = useMemo(
    () => state.vehicle_ids.map((id) => byId.get(id)).filter((v): v is AutoVehicle => v !== undefined).slice(0, 4),
    [state.vehicle_ids, byId],
  );

  const rule = stateRules[state.state];
  const energy = energyRates[state.state];
  const comp: VehicleTcoComparison | null = useMemo(() => {
    if (selectedVehicles.length < 2) return null;
    return compareVehiclesFiveYearTco(selectedVehicles, toVehicleTcoInput(state), rule, energy);
  }, [selectedVehicles, state, rule, energy]);

  const update = (patch: Partial<AutoXrayState>) => setState((prev) => ({ ...prev, ...patch }));
  const toggleVehicle = (id: string) => {
    setState((prev) => {
      if (prev.vehicle_ids.includes(id)) {
        if (prev.vehicle_ids.length <= 2) return prev;
        return { ...prev, vehicle_ids: prev.vehicle_ids.filter((x) => x !== id) };
      }
      if (prev.vehicle_ids.length >= 4) return prev;
      return { ...prev, vehicle_ids: [...prev.vehicle_ids, id] };
    });
  };

  const maxTco = comp ? Math.max(1, ...comp.results.map((r) => r.true_net_tco_usd)) : 1;

  return (
    <section class="rounded-3xl border border-[#E5DFCF] bg-white p-5 shadow-xs sm:p-7">
      <div class="border-b border-[#EFECE2] pb-4">
        <p class="text-[11px] font-bold uppercase tracking-[0.12em] text-[#E85D4A]">
          EV vs. Hybrid vs. Gas · 5-Year True Cost X-Ray
        </p>
        <h2 class="font-display mt-0.5 text-2xl font-bold text-[#0F3D3E]">
          Which Powertrain Actually Costs Less in Your State?
        </h2>
        <div class="mt-3 flex flex-wrap gap-2">
          {DEFAULT_AUTO_PRESETS.map((preset) => {
            const active =
              preset.vehicleIds.length === state.vehicle_ids.length &&
              preset.vehicleIds.every((id) => state.vehicle_ids.includes(id));
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => update({ vehicle_ids: preset.vehicleIds.filter((id) => byId.has(id)) })}
                class={`min-h-[36px] rounded-full border px-3.5 py-1 text-xs font-bold transition-colors ${
                  active
                    ? 'border-[#0F3D3E] bg-[#F9CC56] text-[#0F3D3E]'
                    : 'border-[#DDD6C5] bg-[#FAF7EE] text-[#4B6B65] hover:border-[#0F3D3E] hover:text-[#0F3D3E]'
                }`}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Controls */}
      <div class="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <label class="flex flex-col gap-1">
          <span class="text-xs font-bold uppercase tracking-wide text-[#4B6B65]">State</span>
          <select
            value={state.state}
            onChange={(e) => update({ state: (e.currentTarget as HTMLSelectElement).value as UsStateCode })}
            class="min-h-[42px] rounded-xl border border-[#DDD6C5] bg-[#FAF7EE] px-3 py-2 text-base font-medium text-[#0F3D3E] sm:text-sm"
          >
            {US_STATE_CODES.map((code) => (
              <option key={code} value={code}>
                {stateNames?.[code] ? `${stateNames[code]} (${code})` : code}
              </option>
            ))}
          </select>
        </label>

        <label class="flex flex-col gap-1">
          <span class="text-xs font-bold uppercase tracking-wide text-[#4B6B65]">
            Annual Miles: {state.annual_miles.toLocaleString()}
          </span>
          <input
            type="range"
            min={5000}
            max={25000}
            step={1000}
            value={state.annual_miles}
            onInput={(e) => update({ annual_miles: Number((e.currentTarget as HTMLInputElement).value) })}
            class="mt-2 accent-[#0F3D3E]"
          />
        </label>

        <label class="flex flex-col gap-1">
          <span class="text-xs font-bold uppercase tracking-wide text-[#4B6B65]">
            Home Charging (EV): {state.home_charging_pct}% home / {100 - state.home_charging_pct}% DCFC
          </span>
          <input
            type="range"
            min={0}
            max={100}
            step={5}
            value={state.home_charging_pct}
            onInput={(e) => update({ home_charging_pct: Number((e.currentTarget as HTMLInputElement).value) })}
            class="mt-2 accent-[#0F3D3E]"
          />
        </label>

        <div class="flex flex-col gap-1">
          <span class="text-xs font-bold uppercase tracking-wide text-[#4B6B65]">Ownership Horizon</span>
          <div class="flex gap-1.5">
            {[1, 2, 3, 4, 5].map((yr) => (
              <button
                key={yr}
                type="button"
                onClick={() => update({ ownership_years: yr })}
                class={`min-h-[40px] flex-1 rounded-xl border text-xs font-bold ${
                  state.ownership_years === yr
                    ? 'border-[#0F3D3E] bg-[#0F3D3E] text-white'
                    : 'border-[#DDD6C5] bg-[#FAF7EE] text-[#4B6B65]'
                }`}
              >
                {yr}Y
              </button>
            ))}
          </div>
        </div>

        <label class="flex flex-col gap-1">
          <span class="text-xs font-bold uppercase tracking-wide text-[#4B6B65]">L2 Home Charger Install ($)</span>
          <input
            type="number"
            min={0}
            step="100"
            value={state.charger_install_cost_usd}
            onInput={(e) => update({ charger_install_cost_usd: Math.max(0, Number((e.currentTarget as HTMLInputElement).value) || 0) })}
            class="min-h-[42px] rounded-xl border border-[#DDD6C5] bg-white px-3 py-2 font-mono text-base tabular-nums text-[#0F3D3E] sm:text-sm"
          />
        </label>

        <label class="flex flex-col gap-1">
          <span class="text-xs font-bold uppercase tracking-wide text-[#4B6B65]">EV Tax Credit ($ · default $0)</span>
          <input
            type="number"
            min={0}
            step="500"
            value={state.ev_tax_credit_usd}
            onInput={(e) => update({ ev_tax_credit_usd: Math.max(0, Number((e.currentTarget as HTMLInputElement).value) || 0) })}
            class="min-h-[42px] rounded-xl border border-[#DDD6C5] bg-white px-3 py-2 font-mono text-base tabular-nums text-[#0F3D3E] sm:text-sm"
          />
        </label>
      </div>

      {/* State energy summary strip */}
      <div class="mt-4 flex flex-wrap gap-2 text-xs">
        <span class="rounded-full bg-[#FAF7EE] px-3 py-1 font-medium text-[#0F3D3E] ring-1 ring-[#E5DFCF]">
          {state.state} Regular Gas: <strong class="font-mono">${energy.gas_regular_usd_per_gallon.toFixed(2)}/gal</strong>
        </span>
        <span class="rounded-full bg-[#FAF7EE] px-3 py-1 font-medium text-[#0F3D3E] ring-1 ring-[#E5DFCF]">
          Home Electricity: <strong class="font-mono">{energy.home_electricity_cents_per_kwh.toFixed(1)}¢/kWh</strong>
        </span>
        <span class="rounded-full bg-[#FAF7EE] px-3 py-1 font-medium text-[#0F3D3E] ring-1 ring-[#E5DFCF]">
          Public DCFC est.: <strong class="font-mono">{energy.public_dcfc_cents_per_kwh.toFixed(0)}¢/kWh</strong>
        </span>
        <span
          class={`rounded-full px-3 py-1 font-semibold ${
            rule.ev_annual_fee_usd > 0 ? 'bg-[#FFF1EE] text-[#9B2C2C] ring-1 ring-[#F4C2B8]' : 'bg-[#E8F8EE] text-[#0F3D3E]'
          }`}
        >
          {state.state} EV Fee: <strong class="font-mono">${rule.ev_annual_fee_usd}/yr</strong>
          {rule.hybrid_annual_fee_usd > 0 && <> · Hybrid: ${rule.hybrid_annual_fee_usd}/yr</>}
        </span>
      </div>

      {/* Vehicle custom picker */}
      <details class="mt-4 rounded-2xl border border-[#E5DFCF] bg-[#FAF7EE] px-4 py-2.5 text-xs">
        <summary class="cursor-pointer font-bold text-[#0F3D3E]">
          Customize vehicles ({selectedVehicles.length}/4 selected)
        </summary>
        <div class="mt-3 flex flex-wrap gap-2 pb-1">
          {vehicles.map((v) => {
            const on = state.vehicle_ids.includes(v.id);
            return (
              <button
                key={v.id}
                type="button"
                onClick={() => toggleVehicle(v.id)}
                class={`min-h-[34px] rounded-full border px-3 py-1 text-xs font-semibold ${
                  on
                    ? 'border-[#0F3D3E] bg-[#0F3D3E] text-white'
                    : 'border-[#DDD6C5] bg-white text-[#4B6B65] hover:border-[#0F3D3E]'
                }`}
              >
                {on ? '✓ ' : '+ '}
                {v.make} {v.model} ({v.powertrain.toUpperCase()})
              </button>
            );
          })}
        </div>
      </details>

      {/* Ranked Vehicle Cards */}
      {comp && (
        <div class="mt-5 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {comp.results.map((res, idx) => {
            const v = byId.get(res.vehicle_id);
            if (!v) return null;
            const isWinner = res.vehicle_id === comp.cheapest_id;
            const pt = POWERTRAIN_BADGE[v.powertrain];
            const barWidth = (x: number) => `${Math.max(0, (x / maxTco) * 100).toFixed(2)}%`;
            return (
              <div
                key={res.vehicle_id}
                class={`flex flex-col overflow-hidden rounded-2xl border-2 bg-white ${
                  isWinner ? 'border-[#F9CC56] shadow-md' : 'border border-[#E5DFCF]'
                }`}
              >
                {isWinner ? (
                  <div class="bg-[#F9CC56] px-4 py-1.5 text-[11px] font-bold uppercase tracking-wider text-[#0F3D3E]">
                    ★ Lowest {comp.ownership_years}-Yr True Cost
                  </div>
                ) : (
                  <div class="bg-[#FAF7EE] px-4 py-1.5 text-[11px] font-bold uppercase tracking-wider text-[#4B6B65]">
                    #{idx + 1} · +{usd(res.true_net_tco_usd - comp.results[0]!.true_net_tco_usd)}
                  </div>
                )}
                <div class="flex flex-1 flex-col p-4">
                  <div class="flex items-start justify-between gap-2">
                    <div>
                      <div class="text-[11px] font-semibold uppercase tracking-wide text-[#4B6B65]">{v.make}</div>
                      <h3 class="font-display text-lg font-bold leading-snug text-[#0F3D3E]">{v.model}</h3>
                      <div class="text-[11px] text-[#4B6B65]">{v.model_year} · {v.trim}</div>
                    </div>
                    <span class={`shrink-0 rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase ${pt.cls}`}>
                      {pt.label}
                    </span>
                  </div>

                  {v.id === 'ford-f150-lightning' && (
                    <div class="mt-2 rounded-lg bg-[#FFF1EE] px-2.5 py-1 text-[10px] font-medium text-[#9B2C2C]">
                      2026 final model year (discontinued Dec 2025); uses 2025 EPA proxy.
                    </div>
                  )}

                  <div class="mt-3 font-mono text-2xl font-bold tabular-nums text-[#0F3D3E]">
                    {usd(res.true_net_tco_usd)}
                  </div>
                  <div class="text-[11px] text-[#4B6B65]">
                    <span class="font-mono">{usd(res.monthly_equivalent_usd)}/mo</span>
                    {res.cost_per_mile_usd !== null && <> · ${res.cost_per_mile_usd.toFixed(2)}/mi</>}
                  </div>

                  {res.breakeven_month_vs_cheapest_gas !== null && (
                    <div class="mt-2 inline-flex w-fit rounded-full bg-[#E8F8EE] px-2.5 py-0.5 text-[10px] font-bold text-[#0F6A73]">
                      Breaks even vs. gas: Month {res.breakeven_month_vs_cheapest_gas}
                    </div>
                  )}

                  {/* Cost X-Ray Bar */}
                  <div class="mt-3 flex h-3 w-full overflow-hidden rounded-full bg-[#EFECE2]" aria-hidden="true">
                    <div class="bg-[#0F3D3E]" style={{ width: barWidth(res.totals.depreciation_usd) }} />
                    <div class="bg-[#236961]" style={{ width: barWidth(res.totals.energy_usd) }} />
                    <div class="bg-[#F9CC56]" style={{ width: barWidth(res.totals.insurance_usd) }} />
                    <div class="bg-[#E85D4A]" style={{ width: barWidth(res.totals.maintenance_repair_usd + res.totals.registration_surcharge_usd) }} />
                  </div>

                  <dl class="mt-3 space-y-1 border-t border-dashed border-[#E5DFCF] pt-3 text-xs">
                    <div class="flex justify-between">
                      <dt class="text-[#4B6B65]">Depreciation</dt>
                      <dd class="font-mono tabular-nums text-[#0F3D3E]">{usd(res.totals.depreciation_usd)}</dd>
                    </div>
                    <div class="flex justify-between">
                      <dt class="text-[#4B6B65]">Taxes &amp; fees</dt>
                      <dd class="font-mono tabular-nums text-[#0F3D3E]">{usd(res.totals.taxes_and_fees_usd)}</dd>
                    </div>
                    <div class="flex justify-between">
                      <dt class="text-[#4B6B65]">Fuel / Energy</dt>
                      <dd class="font-mono tabular-nums text-[#0F3D3E]">{usd(res.totals.energy_usd)}</dd>
                    </div>
                    <div class="flex justify-between">
                      <dt class="text-[#4B6B65]">Insurance</dt>
                      <dd class="font-mono tabular-nums text-[#0F3D3E]">{usd(res.totals.insurance_usd)}</dd>
                    </div>
                    <div class="flex justify-between">
                      <dt class="text-[#4B6B65]">Maint. &amp; tires</dt>
                      <dd class="font-mono tabular-nums text-[#0F3D3E]">{usd(res.totals.maintenance_repair_usd)}</dd>
                    </div>
                    <div class="flex justify-between">
                      <dt class="text-[#4B6B65]">State EV/Hyb fee</dt>
                      <dd class="font-mono tabular-nums text-[#0F3D3E]">{usd(res.totals.registration_surcharge_usd)}</dd>
                    </div>
                    <div class="flex justify-between">
                      <dt class="text-[#4B6B65]">Loan interest</dt>
                      <dd class="font-mono tabular-nums text-[#0F3D3E]">{usd(res.totals.financing_interest_usd)}</dd>
                    </div>
                    {res.totals.home_charger_usd > 0 && (
                      <div class="flex justify-between">
                        <dt class="text-[#4B6B65]">L2 Charger</dt>
                        <dd class="font-mono tabular-nums text-[#0F3D3E]">{usd(res.totals.home_charger_usd)}</dd>
                      </div>
                    )}
                    {res.totals.tax_credit_usd !== 0 && (
                      <div class="flex justify-between text-[#0F6A73]">
                        <dt>Tax credit</dt>
                        <dd class="font-mono tabular-nums">-{usd(Math.abs(res.totals.tax_credit_usd))}</dd>
                      </div>
                    )}
                  </dl>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <div class="mt-4 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#4B6B65]">
        <span>
          {caption ??
            'Includes 10% Level 2 home-charging loss, state EV/hybrid registration surcharges, and zero assumed federal EV tax credit unless entered above.'}
        </span>
        <span>
          {sourceUrl && (
            <a href={sourceUrl} target="_blank" rel="noopener noreferrer" class="mr-3 font-semibold text-[#0F6A73] underline">
              Sources ↗
            </a>
          )}
          {verifiedAt && <>Verified {verifiedAt}</>}
        </span>
      </div>
    </section>
  );
}
