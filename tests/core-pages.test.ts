import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { computeStateTaxRows } from '../src/components/calculators/StateTaxHubTable';
import { stateTaxes } from '../src/lib/data';
import { ROOT } from './helpers';

const CORE_PAGE_FILES = [
  'src/pages/us/wireless/state-taxes/index.astro',
  'src/pages/us/wireless/compare/t-mobile-t-mix-vs-mvnos/index.astro',
  'src/pages/us/wireless/compare/verizon-vs-visible-us-mobile/index.astro',
  'src/pages/us/wireless/compare/free-iphone-trap/index.astro',
  'src/pages/us/wireless/compare/free-android-phone-trap/index.astro',
] as const;

describe('5 Core Pages anti-staleness & StateTaxHubTable integrity', () => {
  it('contains zero hardcoded dollar prices or tax percentages in Core Page prose', () => {
    for (const rel of CORE_PAGE_FILES) {
      const raw = readFileSync(join(ROOT, rel), 'utf8');
      // Strip Astro frontmatter (--- ... ---) to inspect rendered template prose
      const parts = raw.split('---');
      const body = parts.slice(2).join('---');
      expect(body, `${rel} must not hardcode dollar amounts in prose`).not.toMatch(/\$\d+/);
      expect(body, `${rel} must not hardcode tax percentages in prose`).not.toMatch(/\b\d+(?:\.\d+)?%/);
    }
  });

  it('computes live wireless & sales tax rows for all 51 US jurisdictions without 911 double-counting', () => {
    const slRows = computeStateTaxRows(stateTaxes.states, 2, 100, 1000, 'state_local');
    const combRows = computeStateTaxRows(stateTaxes.states, 2, 100, 1000, 'combined');
    expect(slRows).toHaveLength(51);
    expect(combRows).toHaveLength(51);
    for (const r of slRows) {
      expect(r.flat911PerLine).toBe(0);
      expect(r.stateLocalWirelessPct).toBeGreaterThan(0);
      expect(Math.round((r.stateLocalWirelessPct + (stateTaxes.federal_usf_pct ?? 0)) * 100)).toBe(
        Math.round(r.combinedWirelessPct * 100),
      );
      expect(r.activeWirelessPct).toBe(r.stateLocalWirelessPct);
      expect(r.monthlyTaxUsd).toBeGreaterThan(0);
      expect(r.twoYearTaxUsd).toBeCloseTo(r.monthlyTaxUsd * 24, 2);
      expect(r.phoneSalesTaxUsd).toBeGreaterThanOrEqual(0);
    }
    const txSl = slRows.find((r) => r.code === 'TX')!;
    const txComb = combRows.find((r) => r.code === 'TX')!;
    const or = slRows.find((r) => r.code === 'OR')!;
    expect(txSl.stateLocalWirelessPct).toBe(17.49);
    expect(txComb.activeWirelessPct).toBe(31.88);
    expect(txComb.monthlyTaxUsd).toBeGreaterThan(txSl.monthlyTaxUsd);
    expect(txSl.combinedWirelessPct).toBeGreaterThan(or.combinedWirelessPct);
    expect(or.phoneSalesTaxUsd).toBe(0);
  });
});
