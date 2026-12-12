/** Props shared by every comparison-page island (data is parsed at build time). */
import { perkCatalog, phones, plans, stateTaxes, streamingPerks } from './data';
import { DEFAULT_HOUSEHOLD } from '../state/household';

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
