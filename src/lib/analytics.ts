/**
 * Cookieless analytics wrapper + Gate-1 Exclusion-First ICP classifier.
 *
 * - Runs PostHog strictly in `persistence: 'memory'` + `person_profiles: 'never'`
 *   mode through Emtido's own first-party `/e` reverse proxy.
 * - Matches PostHog's exact `array.js` bootstrap contract (`__SV = 1.2`, `_i`,
 *   `people`, queued method tuples) so `array.js` initializes reliably.
 * - Activates only when `PUBLIC_POSTHOG_KEY` is provided at build time; safely
 *   no-ops in local dev / CI with zero external network calls.
 * - MUST NOT import affiliates/**.
 */
import type { Attribution, SessionPropsSink } from '../state/household';

export type IcpSegment =
  | 'non_icp_launch'
  | 'organic_search'
  | 'community_or_referral'
  | 'shared_receipt_or_ics'
  | 'direct_other';

export interface IcpClassification {
  is_high_intent_icp: boolean;
  icp_segment: IcpSegment;
}

const EXCLUDED_UTM_SOURCES = new Set(['hn', 'dib']);
const SHARE_UTM_SOURCES = new Set(['share', 'ics']);
const COMMUNITY_UTM_SOURCES = new Set(['nocontract', 'bogleheads', 'slickdeals', 'mmm', 'creator']);

const SEARCH_HOST_MARKERS = ['google.', 'bing.com', 'duckduckgo.com', 'kagi.com', 'search.yahoo.com', 'ecosia.org'];
const COMMUNITY_HOST_MARKERS = ['reddit.com', 'bogleheads.org', 'mrmoneymustache.com', 'slickdeals.net'];

function referrerHost(origin: string | null): string {
  if (!origin) return '';
  try {
    return new URL(origin).hostname.toLowerCase();
  } catch {
    return '';
  }
}

/**
 * Pure Gate-1 Exclusion-First ICP classifier (see final-product-plan.md §10.1):
 * 1. Always exclude Hacker News (`news.ycombinator.com`, `utm_source=hn`) and
 *    r/dataisbeautiful (`utm_source=dib`).
 * 2. Include organic search, wireless/PF communities & creator referrals, and
 *    shared Emtido receipts / `.ics` reminders.
 * 3. Untagged blank-referrer direct traffic counts in Total Sessions only.
 */
export function classifyIcpSession(attr: Attribution): IcpClassification {
  const src = attr.utm_source?.toLowerCase() ?? '';
  const host = referrerHost(attr.referrer);

  if (EXCLUDED_UTM_SOURCES.has(src) || host === 'news.ycombinator.com') {
    return { is_high_intent_icp: false, icp_segment: 'non_icp_launch' };
  }
  if (SHARE_UTM_SOURCES.has(src)) {
    return { is_high_intent_icp: true, icp_segment: 'shared_receipt_or_ics' };
  }
  if (COMMUNITY_UTM_SOURCES.has(src) || COMMUNITY_HOST_MARKERS.some((m) => host === m || host.endsWith(`.${m}`))) {
    return { is_high_intent_icp: true, icp_segment: 'community_or_referral' };
  }
  if (host !== '' && SEARCH_HOST_MARKERS.some((m) => host.includes(m))) {
    return { is_high_intent_icp: true, icp_segment: 'organic_search' };
  }
  return { is_high_intent_icp: false, icp_segment: 'direct_other' };
}

export interface AnalyticsClient extends SessionPropsSink {
  capture(event: string, properties?: Record<string, string | number | boolean>): void;
  init?(token: string, config: Record<string, unknown>, name?: string): void;
  __SV?: number;
  _i?: Array<[string, Record<string, unknown>, string]>;
  people?: unknown[];
}

declare global {
  interface Window {
    posthog?: AnalyticsClient & unknown[];
  }
}

/**
 * Official PostHog stub contract (`__SV = 1.2`, `_i` init registry, queued method
 * array) routing both JS assets and event beacons through Emtido's own `/e`
 * Cloudflare Pages reverse proxy in strict cookieless mode.
 */
export function initPostHogCookieless(token: string, apiHost = '/e'): AnalyticsClient | null {
  const cleanToken = token.trim();
  if (typeof window === 'undefined' || !cleanToken) return null;

  const w = window;
  if (!w.posthog || !w.posthog.__SV) {
    const queue: unknown[] = [];
    const stub = queue as unknown as AnalyticsClient & unknown[];
    stub._i = [];
    stub.people = [];
    stub.__SV = 1.2;

    const methods = [
      'capture',
      'register',
      'register_once',
      'register_for_session',
      'unregister',
      'unregister_for_session',
      'opt_out_capturing',
      'reset',
    ] as const;
    for (const m of methods) {
      (stub as unknown as Record<string, unknown>)[m] = (...args: unknown[]) => {
        queue.push([m, ...args]);
      };
    }

    stub.init = (initToken: string, config: Record<string, unknown>, name = 'posthog') => {
      stub._i!.push([initToken, config, name]);
      const script = document.createElement('script');
      script.type = 'text/javascript';
      script.async = true;
      script.crossOrigin = 'anonymous';
      script.src = `${apiHost}/static/array.js`;
      const first = document.getElementsByTagName('script')[0];
      if (first?.parentNode) first.parentNode.insertBefore(script, first);
      else document.head.appendChild(script);
    };

    w.posthog = stub;
  }

  w.posthog.init?.(cleanToken, {
    api_host: apiHost,
    ui_host: 'https://us.posthog.com',
    persistence: 'memory',
    person_profiles: 'never',
    autocapture: false,
    // Manual $pageview fired right after landing UTM + ICP session props are registered.
    capture_pageview: false,
    capture_pageleave: true,
    disable_session_recording: true,
    disable_surveys: true,
  });

  return w.posthog;
}

export type EmtidoEventName =
  | '$pageview'
  | 'calc_completed'
  | 'outbound_cta_click'
  | 'share_link_copied'
  | 'markdown_copied'
  | 'ics_downloaded';

/**
 * Fire a cookieless, non-PII funnel event if PostHog is active on the page.
 * Safe no-op during SSR, local dev, or when PUBLIC_POSTHOG_KEY is unset.
 */
export function trackEvent(
  event: EmtidoEventName,
  properties: Record<string, string | number | boolean> = {},
): void {
  if (typeof window === 'undefined') return;
  try {
    window.posthog?.capture(event, properties);
  } catch {
    // Analytics must never interrupt calculator usage.
  }
}
