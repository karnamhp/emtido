/**
 * Cookieless analytics wrapper + Gate-1 Exclusion-First ICP classifier.
 *
 * - Runs PostHog strictly in `persistence: 'memory'` + `person_profiles: 'never'`
 *   mode through Emtido's own first-party `/e` reverse proxy.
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
  init?(token: string, config: Record<string, unknown>): void;
}

declare global {
  interface Window {
    posthog?: AnalyticsClient & unknown[];
  }
}

/**
 * Lightweight PostHog stub loader routing both JS assets and event beacons
 * through Emtido's own `/e` reverse proxy with strict cookieless settings.
 */
export function initPostHogCookieless(token: string, apiHost = '/e'): AnalyticsClient | null {
  if (typeof window === 'undefined' || !token.trim()) return null;

  const w = window;
  if (!w.posthog) {
    const queue: unknown[] = [];
    const stub = queue as unknown as AnalyticsClient & unknown[];
    const methods = ['capture', 'register_for_session', 'init'] as const;
    for (const m of methods) {
      (stub as unknown as Record<string, unknown>)[m] = (...args: unknown[]) => {
        queue.push([m, ...args]);
      };
    }
    w.posthog = stub;

    const script = document.createElement('script');
    script.type = 'text/javascript';
    script.async = true;
    script.crossOrigin = 'anonymous';
    script.src = `${apiHost}/static/array.js`;
    const first = document.getElementsByTagName('script')[0];
    if (first?.parentNode) first.parentNode.insertBefore(script, first);
    else document.head.appendChild(script);
  }

  w.posthog.init?.(token.trim(), {
    api_host: apiHost,
    ui_host: 'https://us.posthog.com',
    persistence: 'memory',
    person_profiles: 'never',
    autocapture: false,
    capture_pageview: true,
    capture_pageleave: true,
    disable_session_recording: true,
    disable_surveys: true,
  });

  return w.posthog;
}

export type EmtidoEventName =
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
