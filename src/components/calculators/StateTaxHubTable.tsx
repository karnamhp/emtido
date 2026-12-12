/**
 * Interactive 50-State + DC Wireless Tax & Device Sales Tax Explorer.
 * Reads 100% dynamically from data/us/taxes/state-wireless-taxes.json — zero
 * hardcoded tax rates or percentages. MUST NOT import affiliates/**.
 */
import { useMemo, useState } from 'preact/hooks';
import { usd } from '../../lib/format';
import type { UsStateCode } from '../../schemas/common';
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
  combinedWirelessPct: number;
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
): StateTaxDisplayRow[] {
  const baseCents = Math.round(monthlyBaseUsd * 100);
  const msrpCents = Math.round(phoneMsrpUsd * 100);
  const rows: StateTaxDisplayRow[] = [];

  for (const [code, data] of Object.entries(taxStates)) {
    if (!data) continue;
    const meta = STATE_META[code as UsStateCode];
    if (!meta) continue;
    const pctTaxCents = Math.round((baseCents * data.combined_fed_state_local_pct) / 100);
    const flatCents = Math.round(data.state_flat_911_fee_per_line * 100) * lines;
    const monthlyCents = pctTaxCents + flatCents;
    const phoneTaxCents = Math.round((msrpCents * data.sales_tax_pct) / 100);

    rows.push({
      code: code as UsStateCode,
      name: meta.name,
      region: meta.region,
      combinedWirelessPct: data.combined_fed_state_local_pct,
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
  const [region, setRegion] = useState<'All' | UsRegion>('All');
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState<SortKey>('wireless_desc');

  const allRows = useMemo(
    () => computeStateTaxRows(taxStates, lines, monthlyBase, phoneMsrp),
    [taxStates, lines, monthlyBase, phoneMsrp],
  );

  const summary = useMemo(() => {
    if (allRows.length === 0) return null;
    const byRate = [...allRows].sort((a, b) => b.combinedWirelessPct - a.combinedWirelessPct);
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
          return b.combinedWirelessPct - a.combinedWirelessPct || a.name.localeCompare(b.name);
        case 'wireless_asc':
          return a.combinedWirelessPct - b.combinedWirelessPct || a.name.localeCompare(b.name);
        case 'sales_desc':
          return b.salesTaxPct - a.salesTaxPct || a.name.localeCompare(b.name);
        case 'name_asc':
          return a.name.localeCompare(b.name);
      }
    });
  }, [allRows, region, search, sortBy]);

  return (
    <div class="space-y-4" data-state-tax-hub>
      {/* Dynamic spread summary cards */}
      {summary && (
        <div class="grid gap-3 sm:grid-cols-3">
          <div class="rounded-lg border border-slate-200 bg-slate-50 p-3">
            <div class="text-xs text-slate-500">Highest wireless tax rate</div>
            <div class="mt-0.5 text-lg font-semibold text-slate-900">
              {summary.highest.name} ({summary.highest.combinedWirelessPct.toFixed(2)}%)
            </div>
            <div class="text-xs text-slate-600">{usd(summary.highest.twoYearTaxUsd)} over 24 mo on {usd(monthlyBase)}/mo</div>
          </div>
          <div class="rounded-lg border border-slate-200 bg-slate-50 p-3">
            <div class="text-xs text-slate-500">Lowest wireless tax rate</div>
            <div class="mt-0.5 text-lg font-semibold text-slate-900">
              {summary.lowest.name} ({summary.lowest.combinedWirelessPct.toFixed(2)}%)
            </div>
            <div class="text-xs text-slate-600">{usd(summary.lowest.twoYearTaxUsd)} over 24 mo on {usd(monthlyBase)}/mo</div>
          </div>
          <div class="rounded-lg border border-slate-200 bg-slate-50 p-3">
            <div class="text-xs text-slate-500">24-month interstate tax gap</div>
            <div class="mt-0.5 text-lg font-semibold text-slate-900">{usd(summary.spread24Mo)}</div>
            <div class="text-xs text-slate-600">Same plan &amp; base — purely state tax difference</div>
          </div>
        </div>
      )}

      {/* Interactive controls */}
      <div class="space-y-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-xs">
        {caption && <p class="font-medium text-slate-800">{caption}</p>}
        <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label class="flex flex-col gap-1">
            <span class="font-medium text-slate-700">Taxable plan + fee base ($/mo)</span>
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
              class="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
            />
          </label>
          <label class="flex flex-col gap-1">
            <span class="font-medium text-slate-700">Lines (carried to calculator)</span>
            <select
              value={String(lines)}
              onChange={(e) => setLines(Number((e.currentTarget as HTMLSelectElement).value))}
              class="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
            >
              {[1, 2, 3, 4].map((n) => (
                <option key={n} value={String(n)}>
                  {n} {n === 1 ? 'line' : 'lines'}
                </option>
              ))}
            </select>
          </label>
          <label class="flex flex-col gap-1">
            <span class="font-medium text-slate-700">Phone MSRP for sales tax ($)</span>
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
              class="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
            />
          </label>
          <label class="flex flex-col gap-1">
            <span class="font-medium text-slate-700">Search state</span>
            <input
              type="search"
              placeholder="e.g. TX or Illinois"
              value={search}
              onInput={(e) => setSearch((e.currentTarget as HTMLInputElement).value)}
              class="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
            />
          </label>
        </div>

        <div class="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div class="flex flex-wrap gap-1" role="group" aria-label="Filter by US region">
            {REGIONS.map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setRegion(r)}
                class={`rounded border px-2.5 py-1 font-medium ${
                  region === r
                    ? 'border-slate-900 bg-slate-900 text-white'
                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                }`}
              >
                {r}
              </button>
            ))}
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
            Showing <strong>{visibleRows.length}</strong> of {allRows.length} US jurisdictions (flat 911/988 fees are already converted into the combined wireless % — never double-counted).
          </span>
          <FreshnessBadge verifiedAt={verifiedAt} now={now} sourceUrl={sourceUrl} />
        </div>
      </div>

      {/* 51-Jurisdiction Table */}
      <div class="max-h-[34rem] overflow-auto rounded-lg border border-slate-200">
        <table class="w-full border-collapse text-left text-sm">
          <thead class="sticky top-0 bg-slate-50 text-xs uppercase tracking-wide text-slate-600">
            <tr class="border-b border-slate-200">
              <th class="px-3 py-2.5">State</th>
              <th class="px-3 py-2.5 text-right">Combined Wireless Tax</th>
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
                <td class="px-3 py-2 text-right font-mono font-medium">{r.combinedWirelessPct.toFixed(2)}%</td>
                <td class="px-3 py-2 text-right font-mono">{usd(r.monthlyTaxUsd)}/mo</td>
                <td class="px-3 py-2 text-right font-mono font-semibold text-slate-900">{usd(r.twoYearTaxUsd)}</td>
                <td class="px-3 py-2 text-right font-mono">{r.salesTaxPct.toFixed(2)}%</td>
                <td class="px-3 py-2 text-right font-mono">{usd(r.phoneSalesTaxUsd)}</td>
                <td class="px-3 py-2 text-right whitespace-nowrap">
                  <a
                    href={`/us/wireless/?st=${r.code}&l=${lines}`}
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
