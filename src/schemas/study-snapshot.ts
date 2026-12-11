import { z } from 'zod';
import { ExampleFlag, Money, OffsetDateTime, Slug } from './common';
import { HouseholdInput } from './household';

/**
 * Immutable Flagship Study snapshot. Once committed, its bytes are hash-locked
 * in data/us/snapshots/SHA256SUMS and verified in CI. Study prose may cite
 * only figures contained in a snapshot.
 */
export const StudySnapshot = z
  .object({
    schema_version: z.literal(1),
    example: ExampleFlag,
    id: Slug,
    title: z.string().min(1),
    captured_at: OffsetDateTime,
    engine_version: z.string().regex(/^\d+\.\d+\.\d+$/),
    household: HouseholdInput,
    /** Paths of data files used, with their sha256 at capture time. */
    inputs: z.array(z.object({ path: z.string().min(1), sha256: z.string().regex(/^[a-f0-9]{64}$/) }).strict()).min(1),
    results: z
      .array(
        z
          .object({
            rank: z.number().int().min(1),
            plan_id: Slug,
            carrier: Slug,
            total_cash: Money,
            total_net_of_perks: z.number().finite(),
            months: z.number().int().min(1),
          })
          .strict(),
      )
      .min(1),
  })
  .strict();

export type StudySnapshot = z.infer<typeof StudySnapshot>;
