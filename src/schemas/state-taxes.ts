import { z } from 'zod';
import { ExampleFlag, HttpsUrl, Money, Percent, UsStateCode, VerifiedAt } from './common';

export const StateWirelessTaxRow = z
  .object({
    /** State + local wireless taxes/fees (excludes Federal USF), % of taxable service. */
    state_local_pct: Percent.optional(),
    /** Combined federal + state + local wireless taxes/fees, % of taxable service. */
    combined_fed_state_local_pct: Percent,
    /** Flat state/local 911 fee per line per month. */
    state_flat_911_fee_per_line: Money,
    /** Sales tax % applied to device retail price. */
    sales_tax_pct: Percent,
  })
  .strict();

export const StateWirelessTaxes = z
  .object({
    schema_version: z.literal(1),
    example: ExampleFlag,
    source_url: HttpsUrl,
    verified_at: VerifiedAt,
    /** Published Federal Universal Service Fund rate folded into combined_fed_state_local_pct. */
    federal_usf_pct: Percent.optional(),
    states: z.partialRecord(UsStateCode, StateWirelessTaxRow),
  })
  .strict();

export type StateWirelessTaxRow = z.infer<typeof StateWirelessTaxRow>;
export type StateWirelessTaxes = z.infer<typeof StateWirelessTaxes>;
