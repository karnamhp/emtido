/** Props shared by every comparison-page island (data is parsed at build time). */
import {
  autoVehicles,
  perkCatalog,
  phones,
  plans,
  stateAutoRules,
  stateEnergyRates,
  stateTaxes,
  streamingPerks,
} from './data';
import { DEFAULT_HOUSEHOLD } from '../state/household';
import { DEFAULT_AUTO_STATE } from '../state/auto';
import { US_STATE_NAMES } from './us-states';
import type { StateAutoRuleRow, StateEnergyRateRow } from '../schemas/auto';
import type { UsStateCode } from '../schemas/common';

function liveOrExamples<T extends { example?: true | undefined }>(items: T[]): T[] {
  const real = items.filter((x) => !x.example);
  return real.length > 0 ? real : items;
}

export function islandProps() {
  const livePlans = liveOrExamples(plans);
  return {
    plans: livePlans,
    plansById: Object.fromEntries(livePlans.map((p) => [p.id, p])),
    phones: liveOrExamples(phones),
    perkCatalog,
    services: liveOrExamples(streamingPerks),
    taxStates: stateTaxes.states,
    taxSourceUrl: stateTaxes.source_url,
    taxVerifiedAt: stateTaxes.verified_at,
    initialHousehold: DEFAULT_HOUSEHOLD,
    /** Build time. Islands replace it with Date.now() once hydrated. */
    ssrNow: Date.now(),
  };
}

export function autoIslandProps() {
  return {
    vehicles: liveOrExamples(autoVehicles),
    stateRules: stateAutoRules.states as Record<UsStateCode, StateAutoRuleRow>,
    stateRulesSourceUrl: stateAutoRules.source_url,
    stateRulesVerifiedAt: stateAutoRules.verified_at,
    energyRates: stateEnergyRates.states as Record<UsStateCode, StateEnergyRateRow>,
    energySourceUrl: stateEnergyRates.source_url,
    gasSourceUrl: stateEnergyRates.gas_source_url,
    energyVerifiedAt: stateEnergyRates.verified_at,
    stateNames: US_STATE_NAMES,
    initialState: DEFAULT_AUTO_STATE,
    ssrNow: Date.now(),
  };
}
