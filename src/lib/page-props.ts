/** Props shared by every comparison-page island (data is parsed at build time). */
import { perkCatalog, phones, plans, stateTaxes, streamingPerks } from './data';
import { DEFAULT_HOUSEHOLD } from '../state/household';

export function islandProps() {
  return {
    plans,
    phones,
    perkCatalog,
    services: streamingPerks,
    taxStates: stateTaxes.states,
    initialHousehold: DEFAULT_HOUSEHOLD,
    /** Build time. Islands replace it with Date.now() once hydrated. */
    ssrNow: Date.now(),
  };
}
