/**
 * Interactive 50-State + DC Wireless Tax & Device Sales Tax Explorer.
 * Reads 100% dynamically from data/us/taxes/state-wireless-taxes.json — zero
 * hardcoded tax rates or percentages. MUST NOT import affiliates/**.
 */
import { useMemo, useState } from 'preact/hooks';
import { usd } from '../../lib/format';
import { wirelessTaxPct } from '../../lib/taxes';
import type { UsStateCode } from '../../schemas/common';
import type { TaxMode } from '../../schemas/household';
import type { StateWirelessTaxes } from '../../schemas/state-taxes';
import FreshnessBadge from '../FreshnessBadge';
import { useClientNow } from '../hooks';

export type UsRegion = 'Northeast' | 'Midwest' | 'South' | 'West';

const STATE_META: Record<UsStateCode, { name: string; region: UsRegion }> = {
  AL: { name: 'Alabama', region: 'South' },
  AK: { name: 'Alaska', region: 'West' },
  AZ: { name: 'Arizona', region: 'West' },
  AR: { name: 'Arkansas', region: 'South' },
  CA: { name: 'California', region: 'West' },
  CO: { name: 'Colorado', region: 'West' },
  CT: { name: 'Connecticut', region: 'Northeast' },
  DE: { name: 'Delaware', region: 'South' },
  DC: { name: 'District of Columbia', region: 'South' },
  FL: { name: 'Florida', region: 'South' },
  GA: { name: 'Georgia', region: 'South' },
  HI: { name: 'Hawaii', region: 'West' },
  ID: { name: 'Idaho', region: 'West' },
  IL: { name: 'Illinois', region: 'Midwest' },
  IN: { name: 'Indiana', region: 'Midwest' },
  IA: { name: 'Iowa', region: 'Midwest' },
  KS: { name: 'Kansas', region: 'Midwest' },
  KY: { name: 'Kentucky', region: 'South' },
  LA: { name: 'Louisiana', region: 'South' },
  ME: { name: 'Maine', region: 'Northeast' },
  MD: { name: 'Maryland', region: 'South' },
  MA: { name: 'Massachusetts', region: 'Northeast' },
  MI: { name: 'Michigan', region: 'Midwest' },
  MN: { name: 'Minnesota', region: 'Midwest' },
  MS: { name: 'Mississippi', region: 'South' },
  MO: { name: 'Missouri', region: 'Midwest' },
  MT: { name: 'Montana', region: 'West' },
  NE: { name: 'Nebraska', region: 'Midwest' },
  NV: { name: 'Nevada', region: 'West' },
  NH: { name: 'New Hampshire', region: 'Northeast' },
  NJ: { name: 'New Jersey', region: 'Northeast' },
  NM: { name: 'New Mexico', region: 'West' },
  NY: { name: 'New York', region: 'Northeast' },
  NC: { name: 'North Carolina', region: 'South' },
  ND: { name: 'North Dakota', region: 'Midwest' },
  OH: { name: 'Ohio', region: 'Midwest' },
  OK: { name: 'Oklahoma', region: 'South' },
  OR: { name: 'Oregon', region: 'West' },
  PA: { name: 'Pennsylvania', region: 'Northeast' },
  RI: { name: 'Rhode Island', region: 'Northeast' },
  SC: { name: 'South Carolina', region: 'South' },
  SD: { name: 'South Dakota', region: 'Midwest' },
  TN: { name: 'Tennessee', region: 'South' },
  TX: { name: 'Texas', region: 'South' },
  UT: { name: 'Utah', region: 'West' },
  VT: { name: 'Vermont', region: 'Northeast' },
  VA: { name: 'Virginia', region: 'South' },
  WA: { name: 'Washington', region: 'West' },
  WV: { name: 'West Virginia', region: 'South' },
  WI: { name: 'Wisconsin', region: 'Midwest' },
  WY: { name: 'Wyoming', region: 'West' },
};

export interface StateTaxDisplayRow {
  code: UsStateCode;
  name: string;
  region: UsRegion;
  stateLocalWirelessPct: number;
  combinedWirelessPct: number;
  activeWirelessPct: number;
  flat911PerLine: number;
  salesTaxPct: number;
  monthlyTaxUsd: number;
  twoYearTaxUsd: number;
  phoneSalesTaxUsd: number;
}

/** Pure row builder (unit-tested in Vitest). Uses integer cents to match engine rounding. */
export function computeStateTaxRows(
  taxStates: StateWirelessTaxes['states'],
  lines: number,
  monthlyBaseUsd: number,
  phoneMsrpUsd: number,
  taxMode: TaxMode = 'state_local',
): StateTaxDisplayRow[] {
  const baseCents = Math.round(monthlyBaseUsd * 100);
  const msrpCents = Math.round(phoneMsrpUsd * 100);
  const rows: StateTaxDisplayRow[] = [];

  for (const [code, data] of Object.entries(taxStates)) {
    if (!data) continue;
    const meta = STATE_META[code as UsStateCode];
    if (!meta) continue;
    const stateLocalPct = wirelessTaxPct(data, 'state_local');
    const activePct = wirelessTaxPct(data, taxMode);
    const pctTaxCents = Math.round((baseCents * activePct) / 100);
    const flatCents = Math.round(data.state_flat_911_fee_per_line * 100) * lines;
    const monthlyCents = pctTaxCents + flatCents;
    const phoneTaxCents = Math.round((msrpCents * data.sales_tax_pct) / 100);

    rows.push({
      code: code as UsStateCode,
      name: meta.name,
      region: meta.region,
      stateLocalWirelessPct: stateLocalPct,
      combinedWirelessPct: data.combined_fed_state_local_pct,
      activeWirelessPct: activePct,
      flat911PerLine: data.state_flat_911_fee_per_line,
      salesTaxPct: data.sales_tax_pct,
      monthlyTaxUsd: monthlyCents / 100,
      twoYearTaxUsd: (monthlyCents * 24) / 100,
      phoneSalesTaxUsd: phoneTaxCents / 100,
    });
  }
  return rows;
}

type SortKey = 'wireless_desc' | 'wireless_asc' | 'sales_desc' | 'name_asc';

interface Props {
  taxStates: StateWirelessTaxes['states'];
  sourceUrl: string;
  verifiedAt: string;
  ssrNow: number;
  defaultLines?: number | undefined;
  defaultMonthlyBase?: number | undefined;
  defaultPhoneMsrp?: number | undefined;
  caption?: string | undefined;
}

const REGIONS: readonly ('All' | UsRegion)[] = ['All', 'Northeast', 'Midwest', 'South', 'West'];

export default function StateTaxHubTable({
  taxStates,
  sourceUrl,
  verifiedAt,
  ssrNow,
  defaultLines = 2,
  defaultMonthlyBase = 100,
  defaultPhoneMsrp = 1000,
  caption,
}: Props) {
  const now = useClientNow(ssrNow);
  const [lines, setLines] = useState(defaultLines);
  const [monthlyBase, setMonthlyBase] = useState(defaultMonthlyBase);
  const [phoneMsrp, setPhoneMsrp] = useState(defaultPhoneMsrp);
  const [taxMode, setTaxMode] = useState<TaxMode>('state_local');
  const [region, setRegion] = useState<'All' | UsRegion>('All');
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState<SortKey>('wireless_desc');

  const allRows = useMemo(
    () => computeStateTaxRows(taxStates, lines, monthlyBase, phoneMsrp, taxMode),
    [taxStates, lines, monthlyBase, phoneMsrp, taxMode],
  );

  const summary = useMemo(() => {
    if (allRows.length === 0) return null;
    const byRate = [...allRows].sort((a, b) => b.activeWirelessPct - a.activeWirelessPct);
    const highest = byRate[0]!;
    const lowest = byRate.at(-1)!;
    const spread24Mo = highest.twoYearTaxUsd - lowest.twoYearTaxUsd;
    return { highest, lowest, spread24Mo };
  }, [allRows]);

  const visibleRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = allRows.filter((r) => {
      if (region !== 'All' && r.region !== region) return false;
      if (q && !r.name.toLowerCase().includes(q) && !r.code.toLowerCase().includes(q)) return false;
      return true;
    });
    return filtered.sort((a, b) => {
      switch (sortBy) {
        case 'wireless_desc':
          return b.activeWirelessPct - a.activeWirelessPct || a.name.localeCompare(b.name);
        case 'wireless_asc':
          return a.activeWirelessPct - b.activeWirelessPct || a.name.localeCompare(b.name);
        case 'sales_desc':
          return b.salesTaxPct - a.salesTaxPct || a.name.localeCompare(b.name);
        case 'name_asc':
          return a.name.localeCompare(b.name);
      }
    });
  }, [allRows, region, search, sortBy]);

  const activeModeLabel = taxMode === 'combined' ? 'Combined incl. Fed USF' : 'State & Local';

  return (
    <div class="space-y-4" data-state-tax-hub>
      {/* Dynamic spread summary cards */}
      {summary && (
        <div class="grid gap-3 sm:grid-cols-3">
          <div class="rounded-2xl border border-[#F7C5BA] bg-[#FFF5F2] p-4">
            <div class="text-[11px] font-bold uppercase tracking-wider text-[#B93827]">Highest wireless tax ({activeModeLabel})</div>
            <div class="mt-1 font-display text-xl font-bold text-[#0F3D3E]">
              {summary.highest.name} ({summary.highest.activeWirelessPct.toFixed(2)}%)
            </div>
            <div class="mt-0.5 text-xs text-[#4B6B65]">{usd(summary.highest.twoYearTaxUsd)} over 24 mo on {usd(monthlyBase)}/mo</div>
          </div>
          <div class="rounded-2xl border border-[#B7E4C7] bg-[#E8F8EE] p-4">
            <div class="text-[11px] font-bold uppercase tracking-wider text-[#15803D]">Lowest wireless tax ({activeModeLabel})</div>
            <div class="mt-1 font-display text-xl font-bold text-[#0F3D3E]">
              {summary.lowest.name} ({summary.lowest.activeWirelessPct.toFixed(2)}%)
            </div>
            <div class="mt-0.5 text-xs text-[#4B6B65]">{usd(summary.lowest.twoYearTaxUsd)} over 24 mo on {usd(monthlyBase)}/mo</div>
          </div>
          <div class="rounded-2xl border border-[#F5D276] bg-[#FFFBEB] p-4">
            <div class="text-[11px] font-bold uppercase tracking-wider text-[#92400E]">24-month interstate tax gap</div>
            <div class="mt-1 font-display text-xl font-bold text-[#0F3D3E]">{usd(summary.spread24Mo)}</div>
            <div class="mt-0.5 text-xs text-[#4B6B65]">Same plan &amp; base — purely state tax difference</div>
          </div>
        </div>
      )}

      {/* Interactive controls */}
      <div class="space-y-3 rounded-2xl border border-[#E5DFCF] bg-[#FAF7EE] p-4 text-xs">
        {caption && <p class="font-bold text-[#0F3D3E]">{caption}</p>}
        <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label class="flex flex-col gap-1">
            <span class="font-bold text-[#0F3D3E]">Taxable plan + fee base ($/mo)</span>
            <input
              type="number"
              min={10}
              max={1000}
              step="5"
              value={monthlyBase}
              onInput={(e) => {
                const v = Number((e.currentTarget as HTMLInputElement).value);
                if (Number.isFinite(v) && v >= 0) setMonthlyBase(v);
              }}
              class="rounded-xl border border-[#E5DFCF] bg-white px-2.5 py-1.5 text-base sm:text-sm"
            />
          </label>
          <label class="flex flex-col gap-1">
            <span class="font-bold text-[#0F3D3E]">Lines (carried to calculator)</span>
            <select
              value={String(lines)}
              onChange={(e) => setLines(Number((e.currentTarget as HTMLSelectElement).value))}
              class="rounded-xl border border-[#E5DFCF] bg-white px-2.5 py-1.5 text-base sm:text-sm"
            >
              {[1, 2, 3, 4].map((n) => (
                <option key={n} value={String(n)}>
                  {n} {n === 1 ? 'line' : 'lines'}
                </option>
              ))}
            </select>
          </label>
          <label class="flex flex-col gap-1">
            <span class="font-bold text-[#0F3D3E]">Phone MSRP for sales tax ($)</span>
            <input
              type="number"
              min={0}
              max={5000}
              step="50"
              value={phoneMsrp}
              onInput={(e) => {
                const v = Number((e.currentTarget as HTMLInputElement).value);
                if (Number.isFinite(v) && v >= 0) setPhoneMsrp(v);
              }}
              class="rounded-xl border border-[#E5DFCF] bg-white px-2.5 py-1.5 text-base sm:text-sm"
            />
          </label>
          <label class="flex flex-col gap-1">
            <span class="font-bold text-[#0F3D3E]">Search state</span>
            <input
              type="search"
              placeholder="e.g. TX or Illinois"
              value={search}
              onInput={(e) => setSearch((e.currentTarget as HTMLInputElement).value)}
              class="rounded-xl border border-[#E5DFCF] bg-white px-2.5 py-1.5 text-base sm:text-sm"
            />
          </label>
        </div>

        <div class="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div class="flex flex-wrap items-center gap-2">
            <div class="flex flex-wrap gap-1" role="group" aria-label="Filter by US region">
              {REGIONS.map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setRegion(r)}
                  class={`rounded-full border px-3 py-1 font-bold transition-colors ${
                    region === r
                      ? 'border-[#0F3D3E]/30 bg-[#F9CC56] text-[#0F3D3E]'
                      : 'border-[#E5DFCF] bg-white text-[#0F3D3E] hover:bg-[#E8F8EE]'
                  }`}
                >
                  {r}
                </button>
              ))}
            </div>
            <div class="flex flex-wrap gap-1" role="group" aria-label="Wireless tax benchmark column">
              <button
                type="button"
                onClick={() => setTaxMode('state_local')}
                class={`rounded-full border px-3 py-1 font-bold transition-colors ${
                  taxMode === 'state_local'
                    ? 'border-[#0F3D3E] bg-[#0F3D3E] text-[#FAF7EE]'
                    : 'border-[#E5DFCF] bg-white text-[#0F3D3E] hover:bg-[#E8F8EE]'
                }`}
              >
                State &amp; Local (Default)
              </button>
              <button
                type="button"
                onClick={() => setTaxMode('combined')}
                class={`rounded-full border px-3 py-1 font-bold transition-colors ${
                  taxMode === 'combined'
                    ? 'border-[#0F3D3E] bg-[#0F3D3E] text-[#FAF7EE]'
                    : 'border-[#E5DFCF] bg-white text-[#0F3D3E] hover:bg-[#E8F8EE]'
                }`}
              >
                Combined (+Fed USF)
              </button>
            </div>
          </div>

          <label class="inline-flex items-center gap-1.5">
            <span class="text-slate-600">Sort:</span>
            <select
              value={sortBy}
              onChange={(e) => setSortBy((e.currentTarget as HTMLSelectElement).value as SortKey)}
              class="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
            >
              <option value="wireless_desc">Highest wireless tax %</option>
              <option value="wireless_asc">Lowest wireless tax %</option>
              <option value="sales_desc">Highest device sales tax %</option>
              <option value="name_asc">State name (A–Z)</option>
            </select>
          </label>
        </div>

        <div class="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-2">
          <span>
            Showing <strong>{visibleRows.length}</strong> of {allRows.length} US jurisdictions (flat 911/988 fees are already folded into Tax Foundation’s state &amp; local % — never double-counted).
          </span>
          <FreshnessBadge verifiedAt={verifiedAt} now={now} sourceUrl={sourceUrl} />
        </div>
      </div>

      {/* 51-Jurisdiction Table */}
      <div class="max-h-[34rem] overflow-auto rounded-xl border border-slate-200 bg-white">
        <table class="w-full min-w-[680px] border-collapse text-left text-xs sm:text-sm">
          <thead class="sticky top-0 bg-slate-50 text-xs uppercase tracking-wide text-slate-600">
            <tr class="border-b border-slate-200">
              <th class="px-3 py-2.5">State</th>
              <th class="px-3 py-2.5 text-right">State &amp; Local</th>
              <th class="px-3 py-2.5 text-right">Combined (+USF)</th>
              <th class="px-3 py-2.5 text-right">Est. Monthly Tax</th>
              <th class="px-3 py-2.5 text-right">Est. 24-Mo Tax</th>
              <th class="px-3 py-2.5 text-right">Device Sales Tax</th>
              <th class="px-3 py-2.5 text-right">Tax on {usd(phoneMsrp)} Phone</th>
              <th class="px-3 py-2.5 text-right">Compare</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-200 bg-white">
            {visibleRows.map((r) => (
              <tr key={r.code} class="hover:bg-slate-50/70">
                <td class="px-3 py-2">
                  <span class="font-medium text-slate-900">{r.name}</span>{' '}
                  <span class="text-xs text-slate-500">({r.code} · {r.region})</span>
                </td>
                <td class={`px-3 py-2 text-right font-mono ${taxMode === 'state_local' ? 'font-semibold text-slate-900' : 'text-slate-600'}`}>
                  {r.stateLocalWirelessPct.toFixed(2)}%
                </td>
                <td class={`px-3 py-2 text-right font-mono ${taxMode === 'combined' ? 'font-semibold text-slate-900' : 'text-slate-600'}`}>
                  {r.combinedWirelessPct.toFixed(2)}%
                </td>
                <td class="px-3 py-2 text-right font-mono">{usd(r.monthlyTaxUsd)}/mo</td>
                <td class="px-3 py-2 text-right font-mono font-semibold text-slate-900">{usd(r.twoYearTaxUsd)}</td>
                <td class="px-3 py-2 text-right font-mono">{r.salesTaxPct.toFixed(2)}%</td>
                <td class="px-3 py-2 text-right font-mono">{usd(r.phoneSalesTaxUsd)}</td>
                <td class="px-3 py-2 text-right whitespace-nowrap">
                  <a
                    href={`/us/wireless/?st=${r.code}&l=${lines}${taxMode === 'combined' ? '&tm=combined' : ''}`}
                    class="text-xs font-medium text-slate-900 underline hover:text-slate-600"
                  >
                    Run {r.code} →
                  </a>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
