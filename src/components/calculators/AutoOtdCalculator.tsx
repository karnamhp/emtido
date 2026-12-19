import { useEffect, useId, useMemo, useState } from 'preact/hooks';
import { computeOutTheDoor, type OtdResult } from '../../engines/auto-tco';
import {
  DEFAULT_AUTO_STATE,
  buildAutoShareUrl,
  parseAutoState,
  serializeAutoState,
  toOtdInput,
  type AutoXrayState,
} from '../../state/auto';
import type { StateAutoRuleRow } from '../../schemas/auto';
import { US_STATE_CODES, type UsStateCode } from '../../schemas/common';

export interface AutoOtdCalculatorProps {
  stateRules: Readonly<Record<UsStateCode, StateAutoRuleRow>>;
  stateNames?: Readonly<Partial<Record<UsStateCode, string>>>;
  sourceUrl?: string;
  verifiedAt?: string;
  initialState?: Partial<AutoXrayState>;
  caption?: string;
}

const usd = (n: number) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(n);
const usdExact = (n: number) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);

const parseNonNeg = (raw: string): number => {
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : 0;
};
const parseOptionalNonNeg = (raw: string): number | null => {
  const t = raw.trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? n : null;
};

const DEFAULT_OTD: Partial<AutoXrayState> = {
  vehicle_price_usd: 38_000,
  destination_fee_usd: 1_395,
  trade_in_value_usd: 12_000,
  trade_in_payoff_usd: 0,
  manufacturer_rebate_usd: 1_500,
  dealer_addons_usd: 0,
  down_payment_usd: 3_000,
};

export default function AutoOtdCalculator({
  stateRules,
  stateNames,
  sourceUrl,
  verifiedAt,
  initialState,
  caption,
}: AutoOtdCalculatorProps) {
  const idPrefix = useId();
  const baseDefaults = useMemo<AutoXrayState>(
    () => ({ ...DEFAULT_AUTO_STATE, ...DEFAULT_OTD, ...initialState }),
    [initialState],
  );
  const [state, setState] = useState<AutoXrayState>(baseDefaults);
  const [hydrated, setHydrated] = useState(false);
  const [copied, setCopied] = useState(false);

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
  const result: OtdResult = useMemo(() => computeOutTheDoor(toOtdInput(state, rule), rule), [state, rule]);

  const update = (patch: Partial<AutoXrayState>) => setState((prev) => ({ ...prev, ...patch }));

  const copyShare = async () => {
    if (typeof window === 'undefined') return;
    const href = buildAutoShareUrl(window.location.href, state);
    try {
      await navigator.clipboard.writeText(href);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  const baseSum = Math.max(
    1,
    state.vehicle_price_usd +
      state.destination_fee_usd +
      result.dealer_fees_usd +
      result.sales_tax_usd +
      result.title_reg_usd,
  );
  const segPct = (val: number) => `${Math.max(0, (val / baseSum) * 100).toFixed(2)}%`;

  const rowSourceUrl = rule.source_url ?? sourceUrl;
  const stateLabel = stateNames?.[state.state] ? `${stateNames[state.state]} (${state.state})` : state.state;

  return (
    <section class="rounded-3xl border border-[#E5DFCF] bg-white p-5 shadow-xs sm:p-7">
      <div class="flex flex-wrap items-start justify-between gap-3 border-b border-[#EFECE2] pb-4">
        <div>
          <p class="text-[11px] font-bold uppercase tracking-[0.12em] text-[#E85D4A]">
            Out-the-Door &amp; Dealer Fee X-Ray
          </p>
          <h2 class="font-display mt-0.5 text-2xl font-bold text-[#0F3D3E]">
            What You Actually Pay at the Closing Table
          </h2>
        </div>
        <div class="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={copyShare}
            class="min-h-[40px] rounded-full bg-[#0F3D3E] px-4 py-2 text-xs font-bold text-white transition-colors hover:bg-[#175556]"
          >
            {copied ? 'Link copied!' : 'Copy shareable link'}
          </button>
          <button
            type="button"
            onClick={() => setState(baseDefaults)}
            class="min-h-[40px] rounded-full border border-[#DDD6C5] bg-[#FAF7EE] px-4 py-2 text-xs font-semibold text-[#4B6B65] hover:border-[#0F3D3E] hover:text-[#0F3D3E]"
          >
            Reset
          </button>
        </div>
      </div>

      {/* Inputs */}
      <div class="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <label class="flex flex-col gap-1">
          <span class="text-xs font-bold uppercase tracking-wide text-[#4B6B65]">Registration State</span>
          <select
            id={`${idPrefix}-state`}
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
          <span class="text-xs font-bold uppercase tracking-wide text-[#4B6B65]">Vehicle Selling Price ($)</span>
          <input
            type="number"
            min={0}
            step="100"
            value={state.vehicle_price_usd}
            onInput={(e) => update({ vehicle_price_usd: parseNonNeg((e.currentTarget as HTMLInputElement).value) })}
            class="min-h-[42px] rounded-xl border border-[#DDD6C5] bg-white px-3 py-2 text-base font-mono tabular-nums text-[#0F3D3E] sm:text-sm"
          />
        </label>

        <label class="flex flex-col gap-1">
          <span class="text-xs font-bold uppercase tracking-wide text-[#4B6B65]">Destination Fee ($)</span>
          <input
            type="number"
            min={0}
            step="50"
            value={state.destination_fee_usd}
            onInput={(e) => update({ destination_fee_usd: parseNonNeg((e.currentTarget as HTMLInputElement).value) })}
            class="min-h-[42px] rounded-xl border border-[#DDD6C5] bg-white px-3 py-2 text-base font-mono tabular-nums text-[#0F3D3E] sm:text-sm"
          />
        </label>

        <label class="flex flex-col gap-1">
          <span class="text-xs font-bold uppercase tracking-wide text-[#4B6B65]">Dealer Add-Ons ($)</span>
          <input
            type="number"
            min={0}
            step="50"
            value={state.dealer_addons_usd}
            onInput={(e) => update({ dealer_addons_usd: parseNonNeg((e.currentTarget as HTMLInputElement).value) })}
            class="min-h-[42px] rounded-xl border border-[#DDD6C5] bg-white px-3 py-2 text-base font-mono tabular-nums text-[#0F3D3E] sm:text-sm"
          />
        </label>

        <label class="flex flex-col gap-1">
          <span class="text-xs font-bold uppercase tracking-wide text-[#4B6B65]">Trade-In Value ($)</span>
          <input
            type="number"
            min={0}
            step="500"
            value={state.trade_in_value_usd}
            onInput={(e) => update({ trade_in_value_usd: parseNonNeg((e.currentTarget as HTMLInputElement).value) })}
            class="min-h-[42px] rounded-xl border border-[#DDD6C5] bg-white px-3 py-2 text-base font-mono tabular-nums text-[#0F3D3E] sm:text-sm"
          />
        </label>

        <label class="flex flex-col gap-1">
          <span class="text-xs font-bold uppercase tracking-wide text-[#4B6B65]">Trade-In Loan Payoff ($)</span>
          <input
            type="number"
            min={0}
            step="500"
            value={state.trade_in_payoff_usd}
            onInput={(e) => update({ trade_in_payoff_usd: parseNonNeg((e.currentTarget as HTMLInputElement).value) })}
            class="min-h-[42px] rounded-xl border border-[#DDD6C5] bg-white px-3 py-2 text-base font-mono tabular-nums text-[#0F3D3E] sm:text-sm"
          />
        </label>

        <label class="flex flex-col gap-1">
          <span class="text-xs font-bold uppercase tracking-wide text-[#4B6B65]">
            Dealer Doc Fee ($){' '}
            {state.dealer_doc_fee_usd !== null && (
              <button
                type="button"
                onClick={() => update({ dealer_doc_fee_usd: null })}
                class="ml-1 font-normal normal-case text-[#0F6A73] underline"
              >
                use state typical
              </button>
            )}
          </span>
          <input
            type="number"
            min={0}
            step="5"
            placeholder={String(rule.typical_doc_fee_usd)}
            value={state.dealer_doc_fee_usd ?? ''}
            onInput={(e) => update({ dealer_doc_fee_usd: parseOptionalNonNeg((e.currentTarget as HTMLInputElement).value) })}
            class="min-h-[42px] rounded-xl border border-[#DDD6C5] bg-white px-3 py-2 text-base font-mono tabular-nums text-[#0F3D3E] sm:text-sm"
          />
        </label>

        <label class="flex flex-col gap-1">
          <span class="text-xs font-bold uppercase tracking-wide text-[#4B6B65]">Title &amp; Registration ($)</span>
          <input
            type="number"
            min={0}
            step="10"
            placeholder={String(rule.typical_title_reg_usd)}
            value={state.title_reg_usd ?? ''}
            onInput={(e) => update({ title_reg_usd: parseOptionalNonNeg((e.currentTarget as HTMLInputElement).value) })}
            class="min-h-[42px] rounded-xl border border-[#DDD6C5] bg-white px-3 py-2 text-base font-mono tabular-nums text-[#0F3D3E] sm:text-sm"
          />
        </label>

        <label class="flex flex-col gap-1">
          <span class="text-xs font-bold uppercase tracking-wide text-[#4B6B65]">Manufacturer Rebate ($)</span>
          <input
            type="number"
            min={0}
            step="250"
            value={state.manufacturer_rebate_usd}
            onInput={(e) => update({ manufacturer_rebate_usd: parseNonNeg((e.currentTarget as HTMLInputElement).value) })}
            class="min-h-[42px] rounded-xl border border-[#DDD6C5] bg-white px-3 py-2 text-base font-mono tabular-nums text-[#0F3D3E] sm:text-sm"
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
            class="min-h-[42px] rounded-xl border border-[#DDD6C5] bg-white px-3 py-2 text-base font-mono tabular-nums text-[#0F3D3E] sm:text-sm"
          />
        </label>

        <label class="flex flex-col gap-1">
          <span class="text-xs font-bold uppercase tracking-wide text-[#4B6B65]">Local Tax Override (%)</span>
          <input
            type="number"
            min={0}
            max={15}
            step="0.05"
            placeholder={`${rule.avg_local_vehicle_tax_pct} avg`}
            value={state.local_tax_override_pct ?? ''}
            onInput={(e) =>
              update({ local_tax_override_pct: parseOptionalNonNeg((e.currentTarget as HTMLInputElement).value) })
            }
            class="min-h-[42px] rounded-xl border border-[#DDD6C5] bg-white px-3 py-2 text-base font-mono tabular-nums text-[#0F3D3E] sm:text-sm"
          />
        </label>

        <label class="flex min-h-[42px] cursor-pointer items-center gap-2.5 self-end rounded-xl border border-[#DDD6C5] bg-[#FAF7EE] px-3 py-2">
          <input
            type="checkbox"
            checked={state.rebate_reduces_taxable_base}
            onChange={(e) => update({ rebate_reduces_taxable_base: (e.currentTarget as HTMLInputElement).checked })}
            class="h-4 w-4 accent-[#0F3D3E]"
          />
          <span class="text-xs font-semibold text-[#0F3D3E]">Rebate reduces taxable base</span>
        </label>
      </div>

      {/* Headline KPI cards */}
      <div class="mt-6 grid gap-4 md:grid-cols-3">
        <div class="rounded-2xl border-2 border-[#0F3D3E] bg-[#0F3D3E] p-5 text-white">
          <div class="text-[11px] font-bold uppercase tracking-[0.12em] text-[#F9CC56]">Out-the-Door Total</div>
          <div class="mt-1 font-mono text-3xl font-bold tabular-nums">{usd(result.otd_total_usd)}</div>
          <div class="mt-2 text-xs text-[#C7E9D3]">
            Net to finance / pay after trade-in, rebate &amp; down:{' '}
            <strong class="font-mono text-white">{usd(result.net_amount_to_finance_or_pay_usd)}</strong>
          </div>
        </div>

        <div
          class={`rounded-2xl border p-5 ${
            result.trade_in_tax_penalty_vs_full_usd > 0
              ? 'border-[#F4C2B8] bg-[#FFF1EE]'
              : 'border-[#C7E9D3] bg-[#E8F8EE]'
          }`}
        >
          <div
            class={`text-[11px] font-bold uppercase tracking-[0.12em] ${
              result.trade_in_tax_penalty_vs_full_usd > 0 ? 'text-[#C23E2D]' : 'text-[#0F6A73]'
            }`}
          >
            Trade-In Tax Rule ({state.state}: {result.trade_in_credit_rule.toUpperCase()})
          </div>
          <div class="mt-1 font-mono text-2xl font-bold tabular-nums text-[#0F3D3E]">
            {result.trade_in_tax_savings_usd > 0
              ? `Saves ${usd(result.trade_in_tax_savings_usd)}`
              : 'Saves $0 in tax'}
          </div>
          <div class="mt-1.5 text-xs text-[#4B6B65]">
            {result.trade_in_tax_penalty_vs_full_usd > 0 ? (
              <>
                Extra tax vs. a full-credit state:{' '}
                <strong class="font-mono text-[#C23E2D]">{usd(result.trade_in_tax_penalty_vs_full_usd)}</strong>
              </>
            ) : (
              <>
                Taxable base reduced by <strong class="font-mono text-[#0F3D3E]">{usd(result.trade_in_tax_deduction_usd)}</strong>
              </>
            )}
          </div>
        </div>

        <div
          class={`rounded-2xl border p-5 ${
            result.doc_fee_over_cap_usd > 0 || result.doc_fee_over_typical_usd > 100
              ? 'border-[#F4C2B8] bg-[#FFF1EE]'
              : 'border-[#F6DC8D] bg-[#FEF9E7]'
          }`}
        >
          <div class="text-[11px] font-bold uppercase tracking-[0.12em] text-[#78350F]">Dealer Doc-Fee Auditor</div>
          <div class="mt-1 font-mono text-2xl font-bold tabular-nums text-[#0F3D3E]">{usd(result.doc_fee_usd)}</div>
          <div class="mt-1.5 text-xs text-[#4B6B65]">
            {result.doc_fee_cap_usd !== null ? (
              result.doc_fee_over_cap_usd > 0 ? (
                <span class="font-semibold text-[#C23E2D]">
                  Over {state.state} statutory cap ({usd(result.doc_fee_cap_usd)}) by {usd(result.doc_fee_over_cap_usd)}!
                </span>
              ) : (
                <span>Within {state.state} statutory cap of {usd(result.doc_fee_cap_usd)}</span>
              )
            ) : (
              <span>
                Uncapped in {state.state} (typical dealer fee: <strong class="font-mono text-[#0F3D3E]">{usd(rule.typical_doc_fee_usd)}</strong>)
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Cost X-Ray stacked bar */}
      <div class="mt-5 rounded-2xl border border-[#E5DFCF] bg-[#FAF7EE] p-4">
        <div class="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span class="font-bold uppercase tracking-wide text-[#0F3D3E]">OTD Cost X-Ray</span>
          <span class="font-mono tabular-nums text-[#4B6B65]">
            Effective vehicle tax rate: <strong class="text-[#0F3D3E]">{result.effective_tax_pct.toFixed(2)}%</strong>
          </span>
        </div>
        <div class="flex h-4 w-full overflow-hidden rounded-full bg-[#EFECE2]" aria-hidden="true">
          <div class="bg-[#0F3D3E]" style={{ width: segPct(state.vehicle_price_usd + state.destination_fee_usd) }} />
          <div class="bg-[#F9CC56]" style={{ width: segPct(result.dealer_fees_usd) }} />
          <div class="bg-[#E85D4A]" style={{ width: segPct(result.sales_tax_usd) }} />
          <div class="bg-[#38A169]" style={{ width: segPct(result.title_reg_usd) }} />
        </div>
        <div class="mt-3 grid gap-2 text-xs sm:grid-cols-2 lg:grid-cols-4">
          <div class="flex items-center justify-between rounded-lg bg-white px-3 py-2 ring-1 ring-[#E5DFCF]">
            <span class="flex items-center gap-1.5 text-[#4B6B65]">
              <span class="h-2.5 w-2.5 rounded-full bg-[#0F3D3E]" /> Price + Dest.
            </span>
            <strong class="font-mono tabular-nums text-[#0F3D3E]">
              {usdExact(state.vehicle_price_usd + state.destination_fee_usd)}
            </strong>
          </div>
          <div class="flex items-center justify-between rounded-lg bg-white px-3 py-2 ring-1 ring-[#E5DFCF]">
            <span class="flex items-center gap-1.5 text-[#4B6B65]">
              <span class="h-2.5 w-2.5 rounded-full bg-[#F9CC56]" /> Doc + Add-ons
            </span>
            <strong class="font-mono tabular-nums text-[#0F3D3E]">{usdExact(result.dealer_fees_usd)}</strong>
          </div>
          <div class="flex items-center justify-between rounded-lg bg-white px-3 py-2 ring-1 ring-[#E5DFCF]">
            <span class="flex items-center gap-1.5 text-[#4B6B65]">
              <span class="h-2.5 w-2.5 rounded-full bg-[#E85D4A]" /> Auto Sales Tax
            </span>
            <strong class="font-mono tabular-nums text-[#0F3D3E]">{usdExact(result.sales_tax_usd)}</strong>
          </div>
          <div class="flex items-center justify-between rounded-lg bg-white px-3 py-2 ring-1 ring-[#E5DFCF]">
            <span class="flex items-center gap-1.5 text-[#4B6B65]">
              <span class="h-2.5 w-2.5 rounded-full bg-[#38A169]" /> Title &amp; Reg.
            </span>
            <strong class="font-mono tabular-nums text-[#0F3D3E]">{usdExact(result.title_reg_usd)}</strong>
          </div>
        </div>
      </div>

      {/* State note & source */}
      {rule.special_tax_note && (
        <div class="mt-4 rounded-2xl border border-[#C7E9D3] bg-[#E8F8EE]/80 px-4 py-3 text-xs leading-relaxed text-[#0F3D3E]">
          <strong>{stateLabel} rule note:</strong> {rule.special_tax_note}
        </div>
      )}

      {result.warnings.includes('negative_trade_in_equity') && (
        <div class="mt-3 rounded-2xl border border-[#F4C2B8] bg-[#FFF1EE] px-4 py-3 text-xs font-medium text-[#9B2C2C]">
          Negative trade-in equity ({usd(result.trade_in_equity_usd)}): your loan payoff exceeds your trade-in value,
          rolling that balance into the new purchase.
        </div>
      )}

      <div class="mt-4 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#4B6B65]">
        <span>{caption ?? `Taxable base: ${usdExact(result.taxable_base_usd)} · Title/reg excludes value-based ad valorem taxes.`}</span>
        <span class="flex flex-wrap gap-3">
          {rowSourceUrl && (
            <a href={rowSourceUrl} target="_blank" rel="noopener noreferrer" class="font-semibold text-[#0F6A73] underline">
              {state.state} official source ↗
            </a>
          )}
          {verifiedAt && <span>Verified {verifiedAt}</span>}
        </span>
      </div>
    </section>
  );
}
