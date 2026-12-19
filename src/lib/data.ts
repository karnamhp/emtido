/**
 * Build-time data loading. Every record is parsed with its .strict() Zod
 * schema, so a malformed file fails `astro build` as well as `validate:data`.
 * Only data/us/** is globbed here: affiliates/** is never reachable.
 */
import {
  AutoVehicle,
  Phone,
  StateAutoRules,
  StateEnergyRates,
  StateWirelessTaxes,
  StreamingPerk,
  StudySnapshot,
  WirelessPlan,
} from '../schemas';

type JsonModules = Record<string, { default: unknown }>;

function parseAll<T>(mods: JsonModules, parse: (v: unknown) => T): T[] {
  return Object.keys(mods)
    .sort()
    .map((path) => {
      try {
        return parse(mods[path]!.default);
      } catch (err) {
        throw new Error(`${path}: ${(err as Error).message}`, { cause: err });
      }
    });
}

export const plans: WirelessPlan[] = parseAll(
  import.meta.glob('/data/us/wireless-plans/*/*.json', { eager: true }) as JsonModules,
  (v) => WirelessPlan.parse(v),
);

export const phones: Phone[] = parseAll(
  import.meta.glob('/data/us/phones/*/*.json', { eager: true }) as JsonModules,
  (v) => Phone.parse(v),
);

export const streamingPerks: StreamingPerk[] = parseAll(
  import.meta.glob('/data/us/streaming-perks/*.json', { eager: true }) as JsonModules,
  (v) => StreamingPerk.parse(v),
);

export const snapshots: StudySnapshot[] = parseAll(
  import.meta.glob('/data/us/snapshots/*.json', { eager: true }) as JsonModules,
  (v) => StudySnapshot.parse(v),
);

const taxModules = import.meta.glob('/data/us/taxes/state-wireless-taxes.json', { eager: true }) as JsonModules;
export const stateTaxes: StateWirelessTaxes = StateWirelessTaxes.parse(Object.values(taxModules)[0]?.default);

export const autoVehicles: AutoVehicle[] = parseAll(
  import.meta.glob('/data/us/auto/vehicles/*.json', { eager: true }) as JsonModules,
  (v) => AutoVehicle.parse(v),
);

const autoRuleModules = import.meta.glob('/data/us/auto/state-auto-rules.json', { eager: true }) as JsonModules;
export const stateAutoRules: StateAutoRules = StateAutoRules.parse(Object.values(autoRuleModules)[0]?.default);

const autoEnergyModules = import.meta.glob('/data/us/auto/state-energy-rates.json', { eager: true }) as JsonModules;
export const stateEnergyRates: StateEnergyRates = StateEnergyRates.parse(Object.values(autoEnergyModules)[0]?.default);

export const perkCatalog: Record<string, StreamingPerk> = Object.fromEntries(streamingPerks.map((s) => [s.id, s]));
export const plansById: Record<string, WirelessPlan> = Object.fromEntries(plans.map((p) => [p.id, p]));
export const autoVehiclesById: Record<string, AutoVehicle> = Object.fromEntries(autoVehicles.map((v) => [v.id, v]));
