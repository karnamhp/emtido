import type { TaxMode } from '../schemas/household';
import type { StateWirelessTaxRow, StateWirelessTaxes } from '../schemas/state-taxes';

export const ZERO_TAX_ROW: StateWirelessTaxRow = Object.freeze({
  state_local_pct: 0,
  combined_fed_state_local_pct: 0,
  state_flat_911_fee_per_line: 0,
  sales_tax_pct: 0,
});

/** Tax row for a state; `missing` is true when we have no verified row (UI must say so). */
export function taxRowFor(
  states: StateWirelessTaxes['states'],
  code: string,
): { row: StateWirelessTaxRow; missing: boolean } {
  const row = (states as Record<string, StateWirelessTaxRow | undefined>)[code];
  return row ? { row, missing: false } : { row: ZERO_TAX_ROW, missing: true };
}

/** Effective wireless tax percentage for the selected Tax Foundation column. */
export function wirelessTaxPct(row: StateWirelessTaxRow, mode: TaxMode = 'state_local'): number {
  if (mode === 'combined') return row.combined_fed_state_local_pct;
  return row.state_local_pct ?? row.combined_fed_state_local_pct;
}

export function taxModeShortLabel(mode: TaxMode): string {
  return mode === 'combined' ? 'Combined incl. Fed USF' : 'State & Local';
}
