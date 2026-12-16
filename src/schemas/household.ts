import { z } from 'zod';
import { EvergreenSlug, Money, Slug, UsStateCode } from './common';

export const AutopayChoice = z.enum(['none', 'ach', 'debit', 'credit']);
export const HostNetworkFilter = z.enum(['any', 'att', 'tmobile', 'verizon']);
export const TaxMode = z.enum(['state_local', 'combined']);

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
    /** True when switching/porting in; false excludes port-in-only plans and promos. */
    is_port_in: z.boolean().default(true),
    /** Optional current monthly wireless bill (total, before subtracting existing device loans). */
    current_bill: Money.nullable().default(null),
    /** Existing monthly device installment payments included inside current_bill (subtracted for service baseline). */
    current_device_installments: Money.default(0),
    /** Optional "Keep My Network" host network filter ('any' matches all). */
    host_network_filter: HostNetworkFilter.default('any'),
    /** Minimum monthly high-speed data allowance required (GB). */
    min_high_speed_gb: z.number().nonnegative().finite().default(0),
    /** Minimum monthly high-speed hotspot allowance required (GB). */
    min_hotspot_gb: z.number().nonnegative().finite().default(0),
    /** Number of phones purchased/financed for the Free Phone Trap comparison (1..lines). */
    financed_phones_count: z.number().int().min(1).max(12).default(1),
    /** Symmetric third-party resale value per old phone when buying unlocked (or on no-trade-in promos). */
    old_phone_resale_value: Money.default(0),
    /** Optional per-service monthly price overrides (caps perk credit at what the household actually pays). */
    user_perk_prices: z.record(Slug, Money).default({}),
    /** Tax Foundation wireless rate column used for taxes-excluded plans. */
    tax_mode: TaxMode.default('state_local'),
  })
  .strict();

export type HouseholdInput = z.infer<typeof HouseholdInput>;
export type AutopayChoice = z.infer<typeof AutopayChoice>;
export type HostNetworkFilter = z.infer<typeof HostNetworkFilter>;
export type TaxMode = z.infer<typeof TaxMode>;
