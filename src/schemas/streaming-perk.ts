import { z } from 'zod';
import { ExampleFlag, HttpsUrl, Money, Slug, VerifiedAt } from './common';

export const StreamingPerk = z
  .object({
    schema_version: z.literal(1),
    example: ExampleFlag,
    id: Slug,
    name: z.string().min(1),
    /** Tier the carrier perk actually provides (e.g. "With ads"). */
    tier: z.string().min(1),
    ad_supported: z.boolean(),
    /** Retail price the household would otherwise pay for this tier. */
    standalone_monthly_price: Money,
    source_url: HttpsUrl,
    verified_at: VerifiedAt,
  })
  .strict();

export type StreamingPerk = z.infer<typeof StreamingPerk>;
