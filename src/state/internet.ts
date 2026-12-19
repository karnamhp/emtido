/**
 * Shareable URL state for the Home Internet X-Ray on /us/internet/: a compact,
 * deterministic query-string serializer and a forgiving parser, so a link
 * reproduces the inputs with no backend and no cookies. Mirrors
 * src/state/household.ts and src/state/auto.ts conventions (short keys,
 * defaults omitted, fixed key order, field-by-field fallback).
 *
 * MUST NOT import affiliates/**.
 */
import { INTERNET_BUNDLE_CARRIERS, INTERNET_TECHNOLOGIES, InternetHouseholdState } from '../schemas/internet';
import type { InternetTechnology } from '../schemas/internet';

export type { InternetHouseholdState };

/**
 * Starting values for a blank form. These are UI defaults, not plan data:
 * no provider price lives here. byo_router_cost_usd and monthly_data_gb are
 * placeholders the household is expected to adjust.
 */
export const DEFAULT_INTERNET_STATE: InternetHouseholdState = Object.freeze({
  horizon_months: 24,
  autopay: 'ach',
  current_wireless_carrier: null,
  byo_router: false,
  byo_router_cost_usd: 150,
  monthly_data_gb: 500,
  min_download_mbps: 0,
  technology_filter: [],
}) as InternetHouseholdState;

// ---------------------------------------------------------------------------
// URL serialization
// ---------------------------------------------------------------------------

/** Short query keys. Order here is the serialization order (deterministic URLs). */
const KEYS = {
  horizon_months: 'hz',
  autopay: 'ap',
  current_wireless_carrier: 'wc',
  byo_router: 'byo',
  byo_router_cost_usd: 'rc',
  monthly_data_gb: 'gb',
  min_download_mbps: 'mb',
  technology_filter: 'tech',
} as const satisfies Record<keyof InternetHouseholdState, string>;

/** Every query key this module reads or writes. */
export const INTERNET_PARAM_KEYS: readonly string[] = Object.values(KEYS);

/** Plain decimal, up to 6 integer digits and 2 decimals. No exponents, signs or spaces. */
const DECIMAL = /^\d{1,6}(?:\.\d{1,2})?$/;
const num = (v: string | null): number | null => (v !== null && DECIMAL.test(v) ? Number(v) : null);

/** Technologies in canonical (schema) order, de-duplicated, so equal filters give equal URLs. */
function canonicalTech(xs: readonly InternetTechnology[]): InternetTechnology[] {
  return INTERNET_TECHNOLOGIES.filter((t) => xs.includes(t));
}

/** Serialize only values that differ from defaults, in a fixed key order. */
export function serializeInternetState(
  s: InternetHouseholdState,
  defaults: InternetHouseholdState = DEFAULT_INTERNET_STATE,
): URLSearchParams {
  const p = new URLSearchParams();
  if (s.horizon_months !== defaults.horizon_months) p.set(KEYS.horizon_months, String(s.horizon_months));
  if (s.autopay !== defaults.autopay) p.set(KEYS.autopay, s.autopay);
  if (s.current_wireless_carrier !== defaults.current_wireless_carrier) {
    p.set(KEYS.current_wireless_carrier, s.current_wireless_carrier ?? '');
  }
  if (s.byo_router !== defaults.byo_router) p.set(KEYS.byo_router, s.byo_router ? '1' : '0');
  if (s.byo_router_cost_usd !== defaults.byo_router_cost_usd) p.set(KEYS.byo_router_cost_usd, String(s.byo_router_cost_usd));
  if (s.monthly_data_gb !== defaults.monthly_data_gb) p.set(KEYS.monthly_data_gb, String(s.monthly_data_gb));
  if (s.min_download_mbps !== defaults.min_download_mbps) p.set(KEYS.min_download_mbps, String(s.min_download_mbps));
  const tech = canonicalTech(s.technology_filter).join(',');
  if (tech !== canonicalTech(defaults.technology_filter).join(',')) p.set(KEYS.technology_filter, tech);
  return p;
}

/**
 * Parse Internet X-Ray inputs from a query string. Invalid or unknown values
 * fall back to defaults field by field; the result always satisfies
 * InternetHouseholdState.
 */
export function parseInternetState(
  search: string | URLSearchParams,
  defaults: InternetHouseholdState = DEFAULT_INTERNET_STATE,
): InternetHouseholdState {
  const p = typeof search === 'string' ? new URLSearchParams(search) : search;
  const draft: Record<keyof InternetHouseholdState, unknown> = { ...defaults, technology_filter: [...defaults.technology_filter] };

  const hz = num(p.get(KEYS.horizon_months));
  if (hz !== null) draft.horizon_months = hz;

  const ap = p.get(KEYS.autopay)?.toLowerCase();
  if (ap !== undefined) draft.autopay = ap;

  const wc = p.get(KEYS.current_wireless_carrier);
  if (wc !== null) {
    const v = wc.toLowerCase();
    if (v === '' || v === 'none') draft.current_wireless_carrier = null;
    else if ((INTERNET_BUNDLE_CARRIERS as readonly string[]).includes(v)) draft.current_wireless_carrier = v;
  }

  const byo = p.get(KEYS.byo_router);
  if (byo === '1' || byo === 'true') draft.byo_router = true;
  else if (byo === '0' || byo === 'false') draft.byo_router = false;

  for (const key of ['byo_router_cost_usd', 'monthly_data_gb', 'min_download_mbps'] as const) {
    const v = num(p.get(KEYS[key]));
    if (v !== null) draft[key] = v;
  }

  const tech = p.get(KEYS.technology_filter);
  if (tech !== null) {
    const parts = tech
      .toLowerCase()
      .split(',')
      .map((t) => t.trim())
      .filter((t) => t !== '');
    const known = parts.filter((t): t is InternetTechnology => (INTERNET_TECHNOLOGIES as readonly string[]).includes(t));
    // An unknown token invalidates the whole filter rather than silently widening or narrowing it.
    if (known.length === parts.length) draft.technology_filter = canonicalTech(known);
  }

  // Field-by-field fallback so one bad value never discards the rest.
  const result: Record<string, unknown> = {};
  for (const key of Object.keys(KEYS) as (keyof InternetHouseholdState)[]) {
    result[key] = InternetHouseholdState.shape[key].safeParse(draft[key]).success ? draft[key] : defaults[key];
  }
  return InternetHouseholdState.parse(result);
}

/**
 * "Copy link" URL: page path + Internet X-Ray state + ONLY
 * utm_source=share&utm_medium=receipt. Any other incoming params are dropped.
 */
export function buildInternetShareUrl(pageHref: string, s: InternetHouseholdState): string {
  const url = new URL(pageHref);
  const out = new URL(url.origin + url.pathname);
  for (const [k, v] of serializeInternetState(s)) out.searchParams.set(k, v);
  out.searchParams.set('utm_source', 'share');
  out.searchParams.set('utm_medium', 'receipt');
  return out.toString();
}

/** Internal cross-calculator navigation URL preserving Internet X-Ray state only (zero utm_* parameters). */
export function buildInternetSyncedPathUrl(pathname: string, s: InternetHouseholdState): string {
  const qs = serializeInternetState(s).toString();
  return qs ? `${pathname}?${qs}` : pathname;
}
