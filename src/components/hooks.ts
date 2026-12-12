import { useEffect, useState } from 'preact/hooks';
import { householdStore, parseHousehold, type HouseholdInput } from '../state/household';

/**
 * Returns `ssrNow` during SSR/first render, then Date.now() once hydrated on
 * the client. Freshness and offer-expiry are therefore re-evaluated at client
 * runtime, never frozen at build time.
 */
export function useClientNow(ssrNow: number): number {
  const [now, setNow] = useState(ssrNow);
  useEffect(() => {
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);
  return now;
}

let hydratedFromUrl = false;

/** Subscribe to the page-wide household store (first island hydrates it from the URL). */
export function useHousehold(initial: HouseholdInput): [HouseholdInput, (patch: Partial<HouseholdInput>) => void] {
  const store = householdStore();
  const [h, setH] = useState<HouseholdInput>(initial);
  useEffect(() => {
    if (!hydratedFromUrl && typeof window !== 'undefined') {
      hydratedFromUrl = true;
      store.set(parseHousehold(window.location.search, initial));
    }
    setH(store.get());
    return store.subscribe(setH);
  }, []);
  return [h, (patch) => store.set(patch)];
}
