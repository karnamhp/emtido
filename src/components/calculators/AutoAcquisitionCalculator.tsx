import { useEffect, useMemo, useState } from 'preact/hooks';
import {
  compareAcquisitionPaths,
  equivalentLeaseAprPct,
  type AcquisitionComparison,
  type AcquisitionPath,
} from '../../engines/auto-tco';
import {
  DEFAULT_AUTO_STATE,
  parseAutoState,
  serializeAutoState,
  toAcquisitionInput,
  type AutoXrayState,
} from '../../state/auto';
import type { AcquisitionHorizonMonths, StateAutoRuleRow } from '../../schemas/auto';
import { US_STATE_CODES, type UsStateCode } from '../../schemas/common';

export interface AutoAcquisitionCalculatorProps {
  stateRules: Readonly<Record<UsStateCode, StateAutoRuleRow>>;
  stateNames?: Readonly<Partial<Record<UsStateCode, string>>>;
  sourceUrl?: string;
  verifiedAt?: string;
  initialState?: Partial<AutoXrayState>;
  caption?: string;
}

const usd = (n: number) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(n);

const parseNonNeg = (raw: string): number => {
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : 0;
};

const HORIZONS: readonly AcquisitionHorizonMonths[] = [36, 48, 60, 72];

const PATH_META: Record<AcquisitionPath['id'], { title: string; subtitle: string; accent: string }> = {
  cash: {
    title: 'Pay Cash',
    subtitle: 'Full upfront, zero loan interest',
    accent: 'border-[#C7E9D3]',
  },
  finance_rebate: {
    title: 'Finance + Rebate',
    subtitle: 'Take cash rebate at standard APR',
    accent: 'border-[#F6DC8D]',
  },
  promo_apr: {
    title: 'Promo APR (No Rebate)',
    subtitle: 'Forfeit cash rebate for low/0% APR',
    accent: 'border-[#C7E9D3]',
  },
  lease: {
    title: 'Lease / Buyout',
    subtitle: 'Money-factor rent charge + mileage cap',
    accent: 'border-[#F4C2B8]',
  },
};

const DEFAULT_ACQ: Partial<AutoXrayState> = {
  vehicle_price_usd: 38_000,
  msrp_usd: 39_500,
  destination_fee_usd: 1_395,
  down_payment_usd: 4_000,
  horizon_months: 60,
  financing_apr_pct: 6.49,
  loan_term_months: 60,
  promo_apr_pct: 0,
  cash_rebate_if_skipping_promo_usd: 3_000,
  opportunity_cost_apr_pct: 4.5,
  lease_term_months: 36,
  lease_money_factor: 0.0025,
  lease_residual_pct_of_msrp: 58,
  lease_acquisition_fee_usd: 695,
  lease_disposition_fee_usd: 395,
  lease_annual_mileage_limit: 12_000,
  annual_miles: 12_000,
  lease_excess_mileage_fee_per_mile: 0.25,
  expected_resale_value_at_horizon_usd: 18_500,
};

export default function AutoAcquisitionCalculator({
  stateRules,
  stateNames,
  sourceUrl,
  verifiedAt,
  initialState,
  caption,
}: AutoAcquisitionCalculatorProps) {
  const baseDefaults = useMemo<AutoXrayState>(
    () => ({ ...DEFAULT_AUTO_STATE, ...DEFAULT_ACQ, ...initialState }),
    [initialState],
  );
  const [state, setState] = useState<AutoXrayState>(baseDefaults);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    setHydrated(true);
    if (typeof window !== 'undefined' && window.location.search) {
      setState(parseAutoState(window.location.search, baseDefaults));
    }
  }, [baseDefaults]);

  useEffect(() => {
    if (!hydrated || typeof window === 'undefined') return;
    const qs = serializeAutoState(state, baseDefaults).toString();
    const next = qs ? `${window.location.pathname}?${qs}` : window.location.pathname;
    if (next !== `${window.location.pathname}${window.location.search}`) {
      window.history.replaceState(null, '', next);
    }
  }, [state, hydrated, baseDefaults]);

  const rule = stateRules[state.state];
  const comp: AcquisitionComparison = useMemo(
    () => compareAcquisitionPaths(toAcquisitionInput(state, rule), rule),
    [state, rule],
  );

  const update = (patch: Partial<AutoXrayState>) => setState((prev) => ({ ...prev, ...patch }));
  const eqLeaseApr = equivalentLeaseAprPct(state.lease_money_factor);
  const leasePath = comp.paths.find((p) => p.id === 'lease');

  return (
    <section class="rounded-3xl border border-[#E5DFCF] bg-white p-5 shadow-xs sm:p-7">
      <div class="flex flex-wrap items-start justify-between gap-3 border-b border-[#EFECE2] pb-4">
        <div>
          <p class="text-[11px] font-bold uppercase tracking-[0.12em] text-[#E85D4A]">
            Cash · Finance + Rebate · Promo APR · Lease
          </p>
          <h2 class="font-display mt-0.5 text-2xl font-bold text-[#0F3D3E]">
            0% APR vs. Cash Rebate &amp; Lease vs. Buy X-Ray
          </h2>
        </div>
        <div class="flex flex-wrap items-center gap-1.5" role="group" aria-label="Comparison horizon">
          {HORIZONS.map((hz) => (
            <button
              key={hz}
              type="button"
              onClick={() => update({ horizon_months: hz })}
              class={`min-h-[38px] rounded-full border px-3.5 py-1.5 text-xs font-bold transition-colors ${
                state.horizon_months === hz
                  ? 'border-[#0F3D3E] bg-[#F9CC56] text-[#0F3D3E]'
                  : 'border-[#DDD6C5] bg-[#FAF7EE] text-[#4B6B65] hover:border-[#0F3D3E]'
              }`}
            >
              {hz} mo
            </button>
          ))}
        </div>
      </div>

      {/* Controls */}
      <div class="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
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
          <span class="text-xs font-bold uppercase tracking-wide text-[#4B6B65]">Negotiated Price ($)</span>
          <input
            type="number"
            min={0}
            step="250"
            value={state.vehicle_price_usd}
            onInput={(e) => update({ vehicle_price_usd: parseNonNeg((e.currentTarget as HTMLInputElement).value) })}
            class="min-h-[42px] rounded-xl border border-[#DDD6C5] bg-white px-3 py-2 font-mono text-base tabular-nums text-[#0F3D3E] sm:text-sm"
          />
        </label>

        <label class="flex flex-col gap-1">
          <span class="text-xs font-bold uppercase tracking-wide text-[#4B6B65]">Down Payment ($)</span>
          <input
            type="number"
            min={0}
            step="500"
            value={state.down_payment_usd}
            onInput={(e) => update({ down_payment_usd: parseNonNeg((e.currentTarget as HTMLInputElement).value) })}
            class="min-h-[42px] rounded-xl border border-[#DDD6C5] bg-white px-3 py-2 font-mono text-base tabular-nums text-[#0F3D3E] sm:text-sm"
          />
        </label>

        <label class="flex flex-col gap-1">
          <span class="text-xs font-bold uppercase tracking-wide text-[#4B6B65]">
            HYSA / Opportunity Rate: {state.opportunity_cost_apr_pct.toFixed(1)}%
          </span>
          <input
            type="range"
            min={0}
            max={10}
            step={0.25}
            value={state.opportunity_cost_apr_pct}
            onInput={(e) => update({ opportunity_cost_apr_pct: parseNonNeg((e.currentTarget as HTMLInputElement).value) })}
            class="mt-2 accent-[#0F3D3E]"
          />
        </label>

        <label class="flex flex-col gap-1">
          <span class="text-xs font-bold uppercase tracking-wide text-[#4B6B65]">Standard Loan APR (%)</span>
          <input
            type="number"
            min={0}
            max={30}
            step="0.1"
            value={state.financing_apr_pct}
            onInput={(e) => update({ financing_apr_pct: parseNonNeg((e.currentTarget as HTMLInputElement).value) })}
            class="min-h-[42px] rounded-xl border border-[#DDD6C5] bg-white px-3 py-2 font-mono text-base tabular-nums text-[#0F3D3E] sm:text-sm"
          />
        </label>

        <label class="flex flex-col gap-1">
          <span class="text-xs font-bold uppercase tracking-wide text-[#4B6B65]">Cash Rebate ($)</span>
          <input
            type="number"
            min={0}
            step="250"
            value={state.cash_rebate_if_skipping_promo_usd}
            onInput={(e) =>
              update({ cash_rebate_if_skipping_promo_usd: parseNonNeg((e.currentTarget as HTMLInputElement).value) })
            }
            class="min-h-[42px] rounded-xl border border-[#DDD6C5] bg-white px-3 py-2 font-mono text-base tabular-nums text-[#0F3D3E] sm:text-sm"
          />
        </label>

        <label class="flex flex-col gap-1">
          <span class="text-xs font-bold uppercase tracking-wide text-[#4B6B65]">Promo APR (%)</span>
          <input
            type="number"
            min={0}
            max={20}
            step="0.1"
            value={state.promo_apr_pct}
            onInput={(e) => update({ promo_apr_pct: parseNonNeg((e.currentTarget as HTMLInputElement).value) })}
            class="min-h-[42px] rounded-xl border border-[#DDD6C5] bg-white px-3 py-2 font-mono text-base tabular-nums text-[#0F3D3E] sm:text-sm"
          />
        </label>

        <label class="flex flex-col gap-1">
          <span class="text-xs font-bold uppercase tracking-wide text-[#4B6B65]">
            Expected Resale at {state.horizon_months} mo ($)
          </span>
          <input
            type="number"
            min={0}
            step="500"
            value={state.expected_resale_value_at_horizon_usd}
            onInput={(e) =>
              update({ expected_resale_value_at_horizon_usd: parseNonNeg((e.currentTarget as HTMLInputElement).value) })
            }
            class="min-h-[42px] rounded-xl border border-[#DDD6C5] bg-white px-3 py-2 font-mono text-base tabular-nums text-[#0F3D3E] sm:text-sm"
          />
        </label>
      </div>

      {/* Lease sub-bar */}
      <div class="mt-4 grid gap-3 rounded-2xl border border-[#E5DFCF] bg-[#FAF7EE] p-4 sm:grid-cols-2 lg:grid-cols-5">
        <label class="flex flex-col gap-1">
          <span class="text-[11px] font-bold uppercase tracking-wide text-[#4B6B65]">Lease Money Factor</span>
          <input
            type="number"
            min={0}
            max={0.01}
            step="0.0001"
            value={state.lease_money_factor}
            onInput={(e) => update({ lease_money_factor: parseNonNeg((e.currentTarget as HTMLInputElement).value) })}
            class="min-h-[40px] rounded-xl border border-[#DDD6C5] bg-white px-2.5 py-1.5 font-mono text-base tabular-nums text-[#0F3D3E] sm:text-sm"
          />
        </label>
        <label class="flex flex-col gap-1">
          <span class="text-[11px] font-bold uppercase tracking-wide text-[#4B6B65]">Residual (% MSRP)</span>
          <input
            type="number"
            min={20}
            max={90}
            step="1"
            value={state.lease_residual_pct_of_msrp}
            onInput={(e) =>
              update({ lease_residual_pct_of_msrp: parseNonNeg((e.currentTarget as HTMLInputElement).value) })
            }
            class="min-h-[40px] rounded-xl border border-[#DDD6C5] bg-white px-2.5 py-1.5 font-mono text-base tabular-nums text-[#0F3D3E] sm:text-sm"
          />
        </label>
        <label class="flex flex-col gap-1">
          <span class="text-[11px] font-bold uppercase tracking-wide text-[#4B6B65]">Lease Term (mo)</span>
          <input
            type="number"
            min={24}
            max={48}
            step="12"
            value={state.lease_term_months}
            onInput={(e) => update({ lease_term_months: Math.max(12, Math.round(parseNonNeg((e.currentTarget as HTMLInputElement).value))) })}
            class="min-h-[40px] rounded-xl border border-[#DDD6C5] bg-white px-2.5 py-1.5 font-mono text-base tabular-nums text-[#0F3D3E] sm:text-sm"
          />
        </label>
        <label class="flex flex-col gap-1">
          <span class="text-[11px] font-bold uppercase tracking-wide text-[#4B6B65]">Annual Miles Planned</span>
          <input
            type="number"
            min={0}
            max={50000}
            step="1000"
            value={state.annual_miles}
            onInput={(e) => update({ annual_miles: Math.round(parseNonNeg((e.currentTarget as HTMLInputElement).value)) })}
            class="min-h-[40px] rounded-xl border border-[#DDD6C5] bg-white px-2.5 py-1.5 font-mono text-base tabular-nums text-[#0F3D3E] sm:text-sm"
          />
        </label>
        <div class="flex flex-col justify-center rounded-xl border border-[#F4C2B8] bg-[#FFF1EE] px-3 py-2">
          <span class="text-[10px] font-bold uppercase tracking-wide text-[#C23E2D]">Equivalent Lease APR</span>
          <span class="font-mono text-xl font-bold tabular-nums text-[#0F3D3E]">{eqLeaseApr.toFixed(2)}%</span>
          <span class="text-[10px] text-[#4B6B65]">MF × 2,400</span>
        </div>
      </div>

      {/* Verdict banner: 0% APR vs Rebate */}
      <div class="mt-5 rounded-2xl border border-[#C7E9D3] bg-[#E8F8EE] px-4 py-3.5 text-sm text-[#0F3D3E]">
        <strong class="font-bold">0% / Promo APR vs. Cash Rebate Verdict: </strong>
        {comp.rebate_vs_promo_apr_winner === 'tie' ? (
          <span>Exact tie over {comp.horizon_months} months.</span>
        ) : comp.rebate_vs_promo_apr_winner === 'rebate' ? (
          <span>
            Take the <strong class="font-mono">{usd(state.cash_rebate_if_skipping_promo_usd)}</strong> cash rebate +{' '}
            {state.financing_apr_pct}% APR — saves{' '}
            <strong class="font-mono text-[#0F6A73]">{usd(Math.abs(comp.promo_apr_delta_usd))}</strong> net vs.{' '}
            {state.promo_apr_pct}% promo APR.
          </span>
        ) : (
          <span>
            Take the <strong>{state.promo_apr_pct}% promo APR</strong> — saves{' '}
            <strong class="font-mono text-[#0F6A73]">{usd(Math.abs(comp.promo_apr_delta_usd))}</strong> net vs. taking the{' '}
            {usd(state.cash_rebate_if_skipping_promo_usd)} rebate.
          </span>
        )}
      </div>

      {/* 4 Ranked Path Cards */}
      <div class="mt-5 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {comp.paths.map((path, idx) => {
          const isWinner = path.id === comp.winner_id;
          const meta = PATH_META[path.id];
          return (
            <div
              key={path.id}
              class={`flex flex-col overflow-hidden rounded-2xl border-2 bg-white transition-shadow ${
                isWinner ? 'border-[#F9CC56] shadow-md' : `${meta.accent} border`
              }`}
            >
              {isWinner ? (
                <div class="bg-[#F9CC56] px-4 py-1.5 text-[11px] font-bold uppercase tracking-wider text-[#0F3D3E]">
                  ★ Lowest True Net Cost
                </div>
              ) : (
                <div class="bg-[#FAF7EE] px-4 py-1.5 text-[11px] font-bold uppercase tracking-wider text-[#4B6B65]">
                  #{idx + 1} · +{usd(path.true_net_cost_usd - comp.paths[0]!.true_net_cost_usd)} vs. best
                </div>
              )}
              <div class="flex flex-1 flex-col p-4">
                <h3 class="font-display text-lg font-bold text-[#0F3D3E]">{meta.title}</h3>
                <p class="mt-0.5 text-xs text-[#4B6B65]">{meta.subtitle}</p>
                <div class="mt-3 font-mono text-2xl font-bold tabular-nums text-[#0F3D3E]">
                  {usd(path.true_net_cost_usd)}
                </div>
                <div class="text-[11px] text-[#4B6B65]">True net cost over {comp.horizon_months} mo</div>
                <dl class="mt-4 space-y-1.5 border-t border-dashed border-[#E5DFCF] pt-3 text-xs">
                  <div class="flex justify-between">
                    <dt class="text-[#4B6B65]">Monthly payment</dt>
                    <dd class="font-mono font-semibold tabular-nums text-[#0F3D3E]">
                      {path.monthly_payment_usd > 0 ? `${usd(path.monthly_payment_usd)}/mo` : '$0/mo'}
                    </dd>
                  </div>
                  <div class="flex justify-between">
                    <dt class="text-[#4B6B65]">Upfront cash</dt>
                    <dd class="font-mono tabular-nums text-[#0F3D3E]">{usd(path.upfront_cash_usd)}</dd>
                  </div>
                  <div class="flex justify-between">
                    <dt class="text-[#4B6B65]">Interest / rent</dt>
                    <dd class="font-mono tabular-nums text-[#0F3D3E]">{usd(path.interest_or_rent_charges_usd)}</dd>
                  </div>
                  <div class="flex justify-between">
                    <dt class="text-[#4B6B65]">Opportunity cost</dt>
                    <dd class="font-mono tabular-nums text-[#0F3D3E]">{usd(path.opportunity_cost_usd)}</dd>
                  </div>
                  <div class="flex justify-between">
                    <dt class="text-[#4B6B65]">Ending equity</dt>
                    <dd class="font-mono tabular-nums text-[#0F6A73]">-{usd(path.ending_value_usd)}</dd>
                  </div>
                </dl>
              </div>
            </div>
          );
        })}
      </div>

      {/* Lease X-Ray note */}
      {leasePath?.lease && (
        <div class="mt-4 rounded-2xl border border-[#F4C2B8] bg-[#FFF1EE] px-4 py-3 text-xs leading-relaxed text-[#0F3D3E]">
          <strong>Lease X-Ray ({state.state}):</strong> Tax method{' '}
          <code>{leasePath.lease.tax_method}</code> · Upfront tax{' '}
          <strong class="font-mono">{usd(leasePath.lease.upfront_tax_usd)}</strong> · Monthly tax{' '}
          <strong class="font-mono">{usd(leasePath.lease.monthly_tax_usd)}</strong>
          {leasePath.lease.excess_mileage_penalty_usd > 0 && (
            <>
              {' '}· Excess mileage penalty:{' '}
              <strong class="font-mono text-[#C23E2D]">
                {usd(leasePath.lease.excess_mileage_penalty_usd)} ({leasePath.lease.excess_miles.toLocaleString()} extra mi)
              </strong>
            </>
          )}
          {leasePath.lease.end_action === 'buyout' && ' · Includes lease-then-buyout at end of lease term.'}
        </div>
      )}

      <div class="mt-4 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#4B6B65]">
        <span>{caption ?? 'Symmetric opportunity cost applied to every dollar of cash out of pocket across all four paths.'}</span>
        <span>
          {sourceUrl && (
            <a href={sourceUrl} target="_blank" rel="noopener noreferrer" class="mr-3 font-semibold text-[#0F6A73] underline">
              State tax source ↗
            </a>
          )}
          {verifiedAt && <>Verified {verifiedAt}</>}
        </span>
      </div>
    </section>
  );
}
