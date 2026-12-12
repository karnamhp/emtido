import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Phone, StateWirelessTaxes, StreamingPerk, WirelessPlan } from '../src/schemas';

export const ROOT = join(import.meta.dirname, '..');
export const readJson = <T>(rel: string): T => JSON.parse(readFileSync(join(ROOT, rel), 'utf8')) as T;

export const fixturePlan = () => readJson<WirelessPlan>('data/us/wireless-plans/examplemobile/example-unlimited.json');
export const fixturePhone = () => readJson<Phone>('data/us/phones/examplemaker/example-phone.json');
export const fixturePerk = () => readJson<StreamingPerk>('data/us/streaming-perks/example-stream.json');
export const fixtureTaxes = (): StateWirelessTaxes => ({
  schema_version: 1,
  example: true,
  source_url: 'https://example.com/state-wireless-taxes',
  verified_at: '2026-12-01',
  states: {
    CA: { combined_fed_state_local_pct: 20, state_flat_911_fee_per_line: 0.5, sales_tax_pct: 8 },
    TX: { combined_fed_state_local_pct: 18, state_flat_911_fee_per_line: 0.5, sales_tax_pct: 8 },
  },
});

/** Synthetic plan variants for ranking tests (all flagged example). */
export function syntheticPlans(): WirelessPlan[] {
  const base = fixturePlan();
  const mk = (id: string, carrier: string, r1: number, r2: number, extra: Partial<WirelessPlan> = {}): WirelessPlan => ({
    ...base,
    id,
    carrier,
    carrier_name: carrier,
    monthly_rate_by_count: { '1': r1, '2': r2, '3': r2 + 20, '4': r2 + 40 },
    standard_monthly_rate_by_count: { '1': r1 + 10, '2': r2 + 20, '3': r2 + 40, '4': r2 + 60 },
    intro_monthly_rate_by_count: { '1': r1, '2': r2, '3': r2 + 20, '4': r2 + 40 },
    ...extra,
  });
  return [
    base,
    mk('alpha-plan', 'alphatel', 40, 70),
    mk('bravo-plan', 'bravotel', 45, 75),
    mk('charlie-plan', 'charlietel', 40, 70), // ties with alpha on price → carrier tiebreak
    mk('delta-plan', 'deltatel', 30, 60, { taxes_included: true, fees_included: true, carrier_monthly_fee_per_line: 0 }),
  ];
}
