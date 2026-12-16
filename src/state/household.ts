/**
 * Shared household state for every calculator island on a page, plus:
 *  - a compact, deterministic URL serializer (so a receipt link reproduces the inputs);
 *  - utm_source / utm_medium / referrer capture into cookieless analytics
 *    session properties, followed by a history.replaceState strip.
 *
 * Browser APIs are injected so everything here is unit-testable in Node.
 * MUST NOT import affiliates/**.
 */
import { HouseholdInput, type AutopayChoice, type HostNetworkFilter, type TaxMode } from '../schemas/household';
import { US_STATE_CODES } from '../schemas/common';

export type { HouseholdInput };

export const DEFAULT_HOUSEHOLD: HouseholdInput = Object.freeze({
  lines: 2,
  state: 'TX',
  autopay: 'ach',
  wanted_services: [],
  horizon_months: 24,
  phone: null,
  is_port_in: true,
  current_bill: null,
  current_device_installments: 0,
  host_network_filter: 'any',
  min_high_speed_gb: 0,
  min_hotspot_gb: 0,
  financed_phones_count: 1,
  old_phone_resale_value: 0,
  user_perk_prices: Object.freeze({}),
  tax_mode: 'state_local',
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
  is_port_in: 'pi',
  current_bill: 'cb',
  current_device_installments: 'cdi',
  host_network_filter: 'net',
  min_high_speed_gb: 'gb',
  min_hotspot_gb: 'hs',
  financed_phones_count: 'fc',
  old_phone_resale_value: 'rv',
  user_perk_prices: 'up',
  tax_mode: 'tm',
} as const satisfies Record<keyof HouseholdInput, string>;

export const HOUSEHOLD_PARAM_KEYS: readonly string[] = Object.values(KEYS);

function serializePerkPrices(prices: Record<string, number>): string {
  return Object.keys(prices)
    .sort()
    .map((k) => `${k}:${prices[k]}`)
    .join(',');
}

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
  if (h.is_port_in !== defaults.is_port_in) p.set(KEYS.is_port_in, h.is_port_in ? '1' : '0');
  if (h.current_bill !== defaults.current_bill) p.set(KEYS.current_bill, h.current_bill === null ? '' : String(h.current_bill));
  if (h.current_device_installments !== defaults.current_device_installments) {
    p.set(KEYS.current_device_installments, String(h.current_device_installments));
  }
  if (h.host_network_filter !== defaults.host_network_filter) p.set(KEYS.host_network_filter, h.host_network_filter);
  if (h.min_high_speed_gb !== defaults.min_high_speed_gb) p.set(KEYS.min_high_speed_gb, String(h.min_high_speed_gb));
  if (h.min_hotspot_gb !== defaults.min_hotspot_gb) p.set(KEYS.min_hotspot_gb, String(h.min_hotspot_gb));
  if (h.financed_phones_count !== defaults.financed_phones_count) {
    p.set(KEYS.financed_phones_count, String(h.financed_phones_count));
  }
  if (h.old_phone_resale_value !== defaults.old_phone_resale_value) {
    p.set(KEYS.old_phone_resale_value, String(h.old_phone_resale_value));
  }
  const up = serializePerkPrices(h.user_perk_prices);
  if (up !== serializePerkPrices(defaults.user_perk_prices)) p.set(KEYS.user_perk_prices, up);
  if (h.tax_mode !== defaults.tax_mode) p.set(KEYS.tax_mode, h.tax_mode);
  return p;
}

/**
 * Parse household inputs from a query string. Invalid or unknown values fall
 * back to defaults field by field; the result always satisfies HouseholdInput.
 */
export function parseHousehold(search: string | URLSearchParams, defaults: HouseholdInput = DEFAULT_HOUSEHOLD): HouseholdInput {
  const p = typeof search === 'string' ? new URLSearchParams(search) : search;
  const draft: HouseholdInput = {
    ...defaults,
    wanted_services: [...defaults.wanted_services],
    user_perk_prices: { ...defaults.user_perk_prices },
  };

  const int = (k: string): number | null => {
    const v = p.get(k);
    return v !== null && /^\d{1,3}$/.test(v) ? Number(v) : null;
  };
  const money = (k: string): number | null => {
    const v = p.get(k);
    return v !== null && /^\d{1,6}(?:\.\d{1,2})?$/.test(v) ? Number(v) : null;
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

  const pi = p.get(KEYS.is_port_in);
  if (pi === '0' || pi === 'false') draft.is_port_in = false;
  else if (pi === '1' || pi === 'true') draft.is_port_in = true;

  const cbRaw = p.get(KEYS.current_bill);
  if (cbRaw !== null) {
    if (cbRaw === '') draft.current_bill = null;
    else {
      const cb = money(KEYS.current_bill);
      if (cb !== null) draft.current_bill = cb;
    }
  }
  const cdi = money(KEYS.current_device_installments);
  if (cdi !== null) draft.current_device_installments = cdi;

  const net = p.get(KEYS.host_network_filter);
  if (net === 'any' || net === 'att' || net === 'tmobile' || net === 'verizon') {
    draft.host_network_filter = net satisfies HostNetworkFilter;
  }

  const gb = money(KEYS.min_high_speed_gb);
  if (gb !== null) draft.min_high_speed_gb = gb;
  const hs = money(KEYS.min_hotspot_gb);
  if (hs !== null) draft.min_hotspot_gb = hs;
  const fc = int(KEYS.financed_phones_count);
  if (fc !== null) draft.financed_phones_count = fc;
  const rv = money(KEYS.old_phone_resale_value);
  if (rv !== null) draft.old_phone_resale_value = rv;

  const upRaw = p.get(KEYS.user_perk_prices);
  if (upRaw !== null) {
    const parsed: Record<string, number> = {};
    for (const pair of upRaw.split(',').filter(Boolean)) {
      const [k, v] = pair.split(':');
      if (k && v && /^\d{1,4}(?:\.\d{1,2})?$/.test(v)) parsed[k] = Number(v);
    }
    draft.user_perk_prices = parsed;
  }

  const tm = p.get(KEYS.tax_mode);
  if (tm === 'state_local' || tm === 'combined') draft.tax_mode = tm satisfies TaxMode;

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

/**
 * ".ics Reminder" URL: page path + household state + ONLY
 * utm_source=ics&utm_medium=reminder.
 */
export function buildIcsReminderUrl(pageHref: string, h: HouseholdInput): string {
  const url = new URL(pageHref);
  const out = new URL(url.origin + url.pathname);
  for (const [k, v] of serializeHousehold(h)) out.searchParams.set(k, v);
  out.searchParams.set('utm_source', 'ics');
  out.searchParams.set('utm_medium', 'reminder');
  return out.toString();
}

/**
 * Internal cross-calculator navigation URL preserving household state only
 * (zero utm_* parameters).
 */
export function buildSyncedPathUrl(pathname: string, h: HouseholdInput): string {
  const qs = serializeHousehold(h).toString();
  return qs ? `${pathname}?${qs}` : pathname;
}

