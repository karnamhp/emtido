import { useMemo, useState } from 'preact/hooks';
import type { StateAutoRuleRow, StateEnergyRateRow } from '../../schemas/auto';
import { US_STATE_CODES, type UsStateCode } from '../../schemas/common';

export interface StateAutoTaxHubTableProps {
  rules: Readonly<Record<UsStateCode, StateAutoRuleRow>>;
  energy: Readonly<Record<UsStateCode, StateEnergyRateRow>>;
  stateNames?: Readonly<Partial<Record<UsStateCode, string>>>;
  verifiedAt: string;
  sourceUrl?: string;
  defaultPrice?: number;
  defaultTradeIn?: number;
  caption?: string;
}

type FilterId = 'all' | 'no_credit' | 'doc_capped' | 'high_ev' | 'no_sales_tax';
type SortKey = 'state' | 'tax_pct' | 'est_tax' | 'trade_savings' | 'doc_fee' | 'ev_fee' | 'energy';

const usd = (n: number) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(n);

interface RowComputed {
  code: UsStateCode;
  name: string;
  rule: StateAutoRuleRow;
  energy: StateEnergyRateRow;
  effTaxPct: number;
  estTax: number;
  tradeSavings: number;
  tradePenalty: number;
}

export default function StateAutoTaxHubTable({
  rules,
  energy,
  stateNames,
  verifiedAt,
  sourceUrl,
  defaultPrice = 40_000,
  defaultTradeIn = 15_000,
  caption,
}: StateAutoTaxHubTableProps) {
  const [price, setPrice] = useState(defaultPrice);
  const [tradeIn, setTradeIn] = useState(defaultTradeIn);
  const [filter, setFilter] = useState<FilterId>('all');
  const [search, setSearch] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('tax_pct');
  const [sortDesc, setSortDesc] = useState(true);
  const [expanded, setExpanded] = useState<UsStateCode | null>(null);

  const rows = useMemo<RowComputed[]>(() => {
    return US_STATE_CODES.map((code) => {
      const r = rules[code];
      const e = energy[code];
      const effTaxPct = r.state_vehicle_tax_pct + r.avg_local_vehicle_tax_pct;
      const capTax = (base: number) => {
        const raw = (Math.max(0, base) * effTaxPct) / 100;
        return r.vehicle_tax_cap_usd !== null ? Math.min(raw, r.vehicle_tax_cap_usd) : raw;
      };
      const deduction =
        r.trade_in_credit === 'full'
          ? tradeIn
          : r.trade_in_credit === 'capped'
            ? Math.min(tradeIn, r.trade_in_credit_cap_usd ?? 0)
            : 0;
      const estTax = capTax(price);
      const tradeSavings = Math.max(0, estTax - capTax(price - deduction));
      const fullSavings = Math.max(0, estTax - capTax(price - tradeIn));
      const tradePenalty = Math.max(0, fullSavings - tradeSavings);
      return {
        code,
        name: stateNames?.[code] ?? code,
        rule: r,
        energy: e,
        effTaxPct,
        estTax,
        tradeSavings,
        tradePenalty,
      };
    });
  }, [rules, energy, stateNames, price, tradeIn]);

  const lowestTax = useMemo(() => [...rows].sort((a, b) => a.estTax - b.estTax)[0]!, [rows]);
  const highestPenalty = useMemo(() => [...rows].sort((a, b) => b.tradePenalty - a.tradePenalty)[0]!, [rows]);
  const highestEvFee = useMemo(() => [...rows].sort((a, b) => b.rule.ev_annual_fee_usd - a.rule.ev_annual_fee_usd)[0]!, [rows]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = rows.filter((r) => {
      if (q && !r.code.toLowerCase().includes(q) && !r.name.toLowerCase().includes(q)) return false;
      if (filter === 'no_credit') return r.rule.trade_in_credit !== 'full';
      if (filter === 'doc_capped') return r.rule.doc_fee_cap_usd !== null;
      if (filter === 'high_ev') return r.rule.ev_annual_fee_usd >= 200;
      if (filter === 'no_sales_tax') return r.effTaxPct === 0;
      return true;
    });
    const dir = sortDesc ? -1 : 1;
    return [...list].sort((a, b) => {
      switch (sortKey) {
        case 'state':
          return dir * a.name.localeCompare(b.name);
        case 'tax_pct':
          return dir * (a.effTaxPct - b.effTaxPct);
        case 'est_tax':
          return dir * (a.estTax - b.estTax);
        case 'trade_savings':
          return dir * (a.tradeSavings - b.tradeSavings);
        case 'doc_fee':
          return dir * (a.rule.typical_doc_fee_usd - b.rule.typical_doc_fee_usd);
        case 'ev_fee':
          return dir * (a.rule.ev_annual_fee_usd - b.rule.ev_annual_fee_usd);
        case 'energy':
          return dir * (a.energy.home_electricity_cents_per_kwh - b.energy.home_electricity_cents_per_kwh);
      }
    });
  }, [rows, filter, search, sortKey, sortDesc]);

  const toggleSort = (k: SortKey) => {
    if (sortKey === k) setSortDesc(!sortDesc);
    else {
      setSortKey(k);
      setSortDesc(k !== 'state');
    }
  };

  return (
    <section class="rounded-3xl border border-[#E5DFCF] bg-white p-4 shadow-xs sm:p-6">
      {/* Top 3 summary cards */}
      <div class="grid gap-3 md:grid-cols-3">
        <div class="rounded-2xl border border-[#C7E9D3] bg-[#E8F8EE] p-4">
          <div class="text-[11px] font-bold uppercase tracking-wider text-[#0F6A73]">Lowest Vehicle Tax</div>
          <div class="mt-1 font-display text-xl font-bold text-[#0F3D3E]">{lowestTax.name}</div>
          <div class="font-mono text-xs text-[#4B6B65]">
            {lowestTax.effTaxPct.toFixed(2)}% · {usd(lowestTax.estTax)} on {usd(price)}
          </div>
        </div>
        <div class="rounded-2xl border border-[#F4C2B8] bg-[#FFF1EE] p-4">
          <div class="text-[11px] font-bold uppercase tracking-wider text-[#C23E2D]">Highest Trade-In Tax Penalty</div>
          <div class="mt-1 font-display text-xl font-bold text-[#0F3D3E]">{highestPenalty.name}</div>
          <div class="font-mono text-xs text-[#4B6B65]">
            +{usd(highestPenalty.tradePenalty)} extra tax on {usd(tradeIn)} trade-in
          </div>
        </div>
        <div class="rounded-2xl border border-[#F6DC8D] bg-[#FEF9E7] p-4">
          <div class="text-[11px] font-bold uppercase tracking-wider text-[#78350F]">Highest Annual EV Fee</div>
          <div class="mt-1 font-display text-xl font-bold text-[#0F3D3E]">{highestEvFee.name}</div>
          <div class="font-mono text-xs text-[#4B6B65]">
            {usd(highestEvFee.rule.ev_annual_fee_usd)}/yr ({usd(highestEvFee.rule.ev_annual_fee_usd * 5)} over 5 yrs)
          </div>
        </div>
      </div>

      {/* Interactive Deal Tester */}
      <div class="mt-4 grid gap-3 rounded-2xl border border-[#E5DFCF] bg-[#FAF7EE] p-4 sm:grid-cols-3">
        <label class="flex flex-col gap-1">
          <span class="text-xs font-bold uppercase tracking-wide text-[#4B6B65]">Test Vehicle Price ($)</span>
          <input
            type="number"
            min={5000}
            max={200000}
            step="1000"
            value={price}
            onInput={(e) => setPrice(Math.max(0, Number((e.currentTarget as HTMLInputElement).value) || 0))}
            class="min-h-[40px] rounded-xl border border-[#DDD6C5] bg-white px-3 py-1.5 font-mono text-base tabular-nums text-[#0F3D3E] sm:text-sm"
          />
        </label>
        <label class="flex flex-col gap-1">
          <span class="text-xs font-bold uppercase tracking-wide text-[#4B6B65]">Test Trade-In ($)</span>
          <input
            type="number"
            min={0}
            max={150000}
            step="1000"
            value={tradeIn}
            onInput={(e) => setTradeIn(Math.max(0, Number((e.currentTarget as HTMLInputElement).value) || 0))}
            class="min-h-[40px] rounded-xl border border-[#DDD6C5] bg-white px-3 py-1.5 font-mono text-base tabular-nums text-[#0F3D3E] sm:text-sm"
          />
        </label>
        <label class="flex flex-col gap-1">
          <span class="text-xs font-bold uppercase tracking-wide text-[#4B6B65]">Search State</span>
          <input
            type="search"
            placeholder="e.g. Texas, CA, Florida..."
            value={search}
            onInput={(e) => setSearch((e.currentTarget as HTMLInputElement).value)}
            class="min-h-[40px] rounded-xl border border-[#DDD6C5] bg-white px-3 py-1.5 text-base text-[#0F3D3E] sm:text-sm"
          />
        </label>
      </div>

      {/* Filter pills */}
      <div class="mt-3 flex flex-wrap gap-1.5">
        {(
          [
            ['all', `All (${rows.length})`],
            ['no_credit', 'No/Capped Trade-In Credit'],
            ['doc_capped', 'Doc Fee Capped'],
            ['high_ev', 'EV Fee ≥ $200/yr'],
            ['no_sales_tax', '0% Sales Tax'],
          ] as [FilterId, string][]
        ).map(([fid, label]) => (
          <button
            key={fid}
            type="button"
            onClick={() => setFilter(fid)}
            class={`min-h-[36px] rounded-full border px-3 py-1 text-xs font-bold transition-colors ${
              filter === fid
                ? 'border-[#0F3D3E] bg-[#F9CC56] text-[#0F3D3E]'
                : 'border-[#DDD6C5] bg-white text-[#4B6B65] hover:border-[#0F3D3E]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Table */}
      <div class="mt-4 overflow-x-auto rounded-2xl border border-[#E5DFCF]">
        <table class="w-full min-w-[780px] border-collapse text-left text-xs">
          <thead class="border-b border-[#E5DFCF] bg-[#FAF7EE] text-[11px] font-bold uppercase tracking-wide text-[#4B6B65]">
            <tr>
              <th class="sticky left-0 z-10 bg-[#FAF7EE] px-3 py-3">
                <button type="button" onClick={() => toggleSort('state')} class="hover:text-[#0F3D3E]">
                  State {sortKey === 'state' ? (sortDesc ? '↓' : '↑') : ''}
                </button>
              </th>
              <th class="px-3 py-3 text-right">
                <button type="button" onClick={() => toggleSort('tax_pct')} class="hover:text-[#0F3D3E]">
                  Tax % {sortKey === 'tax_pct' ? (sortDesc ? '↓' : '↑') : ''}
                </button>
              </th>
              <th class="px-3 py-3 text-right">
                <button type="button" onClick={() => toggleSort('est_tax')} class="hover:text-[#0F3D3E]">
                  Est. Tax {sortKey === 'est_tax' ? (sortDesc ? '↓' : '↑') : ''}
                </button>
              </th>
              <th class="px-3 py-3">
                <button type="button" onClick={() => toggleSort('trade_savings')} class="hover:text-[#0F3D3E]">
                  Trade-In Credit {sortKey === 'trade_savings' ? (sortDesc ? '↓' : '↑') : ''}
                </button>
              </th>
              <th class="px-3 py-3 text-right">
                <button type="button" onClick={() => toggleSort('doc_fee')} class="hover:text-[#0F3D3E]">
                  Doc Cap / Typ {sortKey === 'doc_fee' ? (sortDesc ? '↓' : '↑') : ''}
                </button>
              </th>
              <th class="px-3 py-3 text-right">
                <button type="button" onClick={() => toggleSort('ev_fee')} class="hover:text-[#0F3D3E]">
                  EV / PHEV / HEV {sortKey === 'ev_fee' ? (sortDesc ? '↓' : '↑') : ''}
                </button>
              </th>
              <th class="px-3 py-3 text-right">
                <button type="button" onClick={() => toggleSort('energy')} class="hover:text-[#0F3D3E]">
                  Gas · Home ¢/kWh {sortKey === 'energy' ? (sortDesc ? '↓' : '↑') : ''}
                </button>
              </th>
            </tr>
          </thead>
          <tbody class="divide-y divide-[#EFECE2]">
            {filtered.map((r) => {
              const isOpen = expanded === r.code;
              return (
                <>
                  <tr
                    key={r.code}
                    onClick={() => setExpanded(isOpen ? null : r.code)}
                    class="cursor-pointer transition-colors hover:bg-[#FAF7EE]/80"
                  >
                    <td class="sticky left-0 z-10 bg-white px-3 py-2.5 font-semibold text-[#0F3D3E]">
                      {r.name} <span class="text-[#4B6B65]">({r.code})</span>
                    </td>
                    <td class="px-3 py-2.5 text-right font-mono tabular-nums text-[#0F3D3E]">
                      {r.effTaxPct.toFixed(2)}%
                      {r.rule.vehicle_tax_cap_usd !== null && (
                        <span class="block text-[10px] font-sans text-[#0F6A73]">cap {usd(r.rule.vehicle_tax_cap_usd)}</span>
                      )}
                    </td>
                    <td class="px-3 py-2.5 text-right font-mono font-semibold tabular-nums text-[#0F3D3E]">
                      {usd(r.estTax)}
                    </td>
                    <td class="px-3 py-2.5">
                      {r.rule.trade_in_credit === 'full' ? (
                        <span class="rounded-full bg-[#E8F8EE] px-2 py-0.5 font-semibold text-[#0F6A73]">
                          Full (−{usd(r.tradeSavings)})
                        </span>
                      ) : r.rule.trade_in_credit === 'capped' ? (
                        <span class="rounded-full bg-[#FEF3C7] px-2 py-0.5 font-semibold text-[#78350F]">
                          Cap {usd(r.rule.trade_in_credit_cap_usd ?? 0)}
                        </span>
                      ) : (
                        <span class="rounded-full bg-[#FFF1EE] px-2 py-0.5 font-semibold text-[#C23E2D]">
                          None (+{usd(r.tradePenalty)})
                        </span>
                      )}
                    </td>
                    <td class="px-3 py-2.5 text-right font-mono tabular-nums text-[#0F3D3E]">
                      {r.rule.doc_fee_cap_usd !== null ? (
                        <span>{usd(r.rule.doc_fee_cap_usd)} cap</span>
                      ) : (
                        <span class="text-[#C23E2D]">~{usd(r.rule.typical_doc_fee_usd)} uncap</span>
                      )}
                    </td>
                    <td class="px-3 py-2.5 text-right font-mono tabular-nums text-[#0F3D3E]">
                      ${r.rule.ev_annual_fee_usd} / ${r.rule.phev_annual_fee_usd} / ${r.rule.hybrid_annual_fee_usd}
                    </td>
                    <td class="px-3 py-2.5 text-right font-mono tabular-nums text-[#4B6B65]">
                      ${r.energy.gas_regular_usd_per_gallon.toFixed(2)} · {r.energy.home_electricity_cents_per_kwh.toFixed(1)}¢
                    </td>
                  </tr>
                  {isOpen && (
                    <tr key={`${r.code}-detail`} class="bg-[#E8F8EE]/50">
                      <td colSpan={7} class="px-4 py-3 text-xs leading-relaxed text-[#0F3D3E]">
                        <p>
                          <strong>{r.name} details:</strong>{' '}
                          {r.rule.special_tax_note ?? `State rate ${r.rule.state_vehicle_tax_pct}% + avg local ${r.rule.avg_local_vehicle_tax_pct}%.`}
                        </p>
                        {(() => {
                          const rowHref = r.rule.source_url ?? sourceUrl;
                          return rowHref ? (
                            <a
                              href={rowHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              class="mt-1 inline-block font-semibold text-[#0F6A73] underline"
                            >
                              Official state / source reference ↗
                            </a>
                          ) : null;
                        })()}
                      </td>
                    </tr>
                  )}
                </>
              );
            })}
          </tbody>
        </table>
      </div>

      <div class="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#4B6B65]">
        <span>{caption ?? 'Click any state row to inspect special tax notes and official citations. Avg title/reg excludes value-based ad valorem taxes.'}</span>
        <span>Verified {verifiedAt}</span>
      </div>
    </section>
  );
}
