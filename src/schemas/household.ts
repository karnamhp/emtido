import { z } from 'zod';
import { EvergreenSlug, Slug, UsStateCode } from './common';

export const AutopayChoice = z.enum(['none', 'ach', 'debit', 'credit']);

/** Household inputs shared by every calculator island and serialized to the URL. */
export const HouseholdInput = z
  .object({
    lines: z.number().int().min(1).max(12),
    state: UsStateCode,
    autopay: AutopayChoice,
    /** Streaming services the household would otherwise pay for. */
    wanted_services: z.array(Slug).max(20),
    horizon_months: z.number().int().min(1).max(60),
    /** Optional phone being considered for the Free Phone Trap comparison. */
    phone: EvergreenSlug.nullable(),
  })
  .strict();

export type HouseholdInput = z.infer<typeof HouseholdInput>;
export type AutopayChoice = z.infer<typeof AutopayChoice>;
