/**
 * Shared household state for every calculator island on a page, plus:
 *  - a compact, deterministic URL serializer (so a receipt link reproduces the inputs);
 *  - utm_source / utm_medium / referrer capture into cookieless analytics
 *    session properties, followed by a history.replaceState strip.
 *
 * Browser APIs are injected so everything here is unit-testable in Node.
 * MUST NOT import affiliates/**.
 */
import { HouseholdInput, type AutopayChoice } from '../schemas/household';
import { US_STATE_CODES } from '../schemas/common';

export type { HouseholdInput };

export const DEFAULT_HOUSEHOLD: HouseholdInput = Object.freeze({
  lines: 2,
  state: 'TX',
  autopay: 'ach',
  wanted_services: [],
  horizon_months: 24,
  phone: null,
}) as HouseholdInput;

// ---------------------------------------------------------------------------
// URL serialization
// ---------------------------------------------------------------------------

/** Short query keys. Order here is the serialization order (deterministic URLs). */
const KEYS = {
  lines: 'l',
  state: 'st',
  autopay: 'ap',
  wanted_services: 'sv',
  horizon_months: 'mo',
  phone: 'ph',
} as const satisfies Record<keyof HouseholdInput, string>;

export const HOUSEHOLD_PARAM_KEYS: readonly string[] = Object.values(KEYS);

/** Serialize only values that differ from defaults, in a fixed key order. */
export function serializeHousehold(h: HouseholdInput, defaults: HouseholdInput = DEFAULT_HOUSEHOLD): URLSearchParams {
  const p = new URLSearchParams();
  if (h.lines !== defaults.lines) p.set(KEYS.lines, String(h.lines));
  if (h.state !== defaults.state) p.set(KEYS.state, h.state);
  if (h.autopay !== defaults.autopay) p.set(KEYS.autopay, h.autopay);
  const sv = [...new Set(h.wanted_services)].sort();
  if (sv.join(',') !== [...defaults.wanted_services].sort().join(',')) p.set(KEYS.wanted_services, sv.join(','));
  if (h.horizon_months !== defaults.horizon_months) p.set(KEYS.horizon_months, String(h.horizon_months));
  if (h.phone !== defaults.phone) p.set(KEYS.phone, h.phone ?? '');
  return p;
}

/**
 * Parse household inputs from a query string. Invalid or unknown values fall
 * back to defaults field by field; the result always satisfies HouseholdInput.
 */
export function parseHousehold(search: string | URLSearchParams, defaults: HouseholdInput = DEFAULT_HOUSEHOLD): HouseholdInput {
  const p = typeof search === 'string' ? new URLSearchParams(search) : search;
  const draft: HouseholdInput = { ...defaults, wanted_services: [...defaults.wanted_services] };

  const int = (k: string): number | null => {
    const v = p.get(k);
    return v !== null && /^\d{1,3}$/.test(v) ? Number(v) : null;
  };

  const lines = int(KEYS.lines);
  if (lines !== null) draft.lines = lines;
  const state = p.get(KEYS.state)?.toUpperCase();
  if (state && (US_STATE_CODES as readonly string[]).includes(state)) draft.state = state as HouseholdInput['state'];
  const ap = p.get(KEYS.autopay);
  if (ap === 'none' || ap === 'ach' || ap === 'debit' || ap === 'credit') draft.autopay = ap satisfies AutopayChoice;
  const sv = p.get(KEYS.wanted_services);
  if (sv !== null) draft.wanted_services = [...new Set(sv.split(',').filter(Boolean))].sort();
  const mo = int(KEYS.horizon_months);
  if (mo !== null) draft.horizon_months = mo;
  const ph = p.get(KEYS.phone);
  if (ph !== null) draft.phone = ph === '' ? null : ph;

  // Field-by-field fallback so one bad value never discards the rest.
  const result: Record<string, unknown> = { ...draft };
  for (const key of Object.keys(KEYS) as (keyof HouseholdInput)[]) {
    const single = HouseholdInput.shape[key].safeParse(draft[key]);
    if (!single.success) result[key] = defaults[key];
  }
  return HouseholdInput.parse(result);
}

// ---------------------------------------------------------------------------
// Shared store (one per page; all islands subscribe)
// ---------------------------------------------------------------------------

type Listener = (h: HouseholdInput) => void;

export interface HouseholdStore {
  get(): HouseholdInput;
  set(patch: Partial<HouseholdInput>): void;
  subscribe(fn: Listener): () => void;
}

export function createHouseholdStore(initial: HouseholdInput = DEFAULT_HOUSEHOLD): HouseholdStore {
  let state = HouseholdInput.parse(initial);
  const listeners = new Set<Listener>();
  return {
    get: () => state,
    set(patch) {
      const next = HouseholdInput.safeParse({ ...state, ...patch });
      if (!next.success) return;
      state = next.data;
      for (const fn of listeners) fn(state);
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

let pageStore: HouseholdStore | null = null;
/** Page-wide singleton shared across Preact islands (islands share the module graph). */
export function householdStore(): HouseholdStore {
  pageStore ??= createHouseholdStore();
  return pageStore;
}

// ---------------------------------------------------------------------------
// Attribution capture + strip
// ---------------------------------------------------------------------------

export const ATTRIBUTION_PARAMS = ['utm_source', 'utm_medium'] as const;

export interface Attribution {
  utm_source: string | null;
  utm_medium: string | null;
  referrer: string | null;
}

/** Minimal browser surface used here, injectable for tests. */
export interface BrowserLike {
  location: { href: string };
  document: { referrer: string; title: string };
  history: { state: unknown; replaceState(data: unknown, unused: string, url?: string | URL | null): void };
}

/** Cookieless analytics sink (e.g. PostHog configured with persistence: 'memory'). */
export interface SessionPropsSink {
  register_for_session(props: Record<string, string>): void;
}

const MAX_ATTR_LEN = 100;
const clean = (v: string | null): string | null => {
  if (v === null) return null;
  const t = v.trim().slice(0, MAX_ATTR_LEN);
  return t === '' ? null : t;
};

/** Pure: read attribution from a URL + referrer, ignoring same-origin referrers. */
export function readAttribution(href: string, referrer: string): Attribution {
  const url = new URL(href);
  let ref: string | null = null;
  if (referrer) {
    try {
      const r = new URL(referrer);
      // Keep origin only: never store referrer paths or queries.
      if (r.origin !== url.origin) ref = r.origin;
    } catch {
      ref = null;
    }
  }
  return {
    utm_source: clean(url.searchParams.get('utm_source')),
    utm_medium: clean(url.searchParams.get('utm_medium')),
    referrer: ref,
  };
}

/** Pure: the same URL with utm_source / utm_medium removed (other params preserved). */
export function stripAttribution(href: string): string {
  const url = new URL(href);
  for (const k of ATTRIBUTION_PARAMS) url.searchParams.delete(k);
  return url.toString();
}

/**
 * On landing: capture attribution into session props, then strip the UTM
 * params from the address bar with history.replaceState (no reload, no new
 * history entry). Returns what was captured.
 */
export function captureAttributionOnLanding(win: BrowserLike, sink: SessionPropsSink | null): Attribution {
  const attr = readAttribution(win.location.href, win.document.referrer);
  const props: Record<string, string> = {};
  if (attr.utm_source) props['landing_utm_source'] = attr.utm_source;
  if (attr.utm_medium) props['landing_utm_medium'] = attr.utm_medium;
  if (attr.referrer) props['landing_referrer'] = attr.referrer;
  if (sink && Object.keys(props).length > 0) sink.register_for_session(props);

  const stripped = stripAttribution(win.location.href);
  if (stripped !== win.location.href) win.history.replaceState(win.history.state, win.document.title, stripped);
  return attr;
}

/**
 * "Copy Link" URL: page path + household state + ONLY
 * utm_source=share&utm_medium=receipt. Any other incoming params are dropped.
 */
export function buildShareUrl(pageHref: string, h: HouseholdInput): string {
  const url = new URL(pageHref);
  const out = new URL(url.origin + url.pathname);
  for (const [k, v] of serializeHousehold(h)) out.searchParams.set(k, v);
  out.searchParams.set('utm_source', 'share');
  out.searchParams.set('utm_medium', 'receipt');
  return out.toString();
}
