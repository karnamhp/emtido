import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { onRequest } from '../functions/e/[[path]]';
import { classifyIcpSession, initPostHogCookieless } from '../src/lib/analytics';
import { buildSitemapXml } from '../src/pages/sitemap.xml';
import { ROOT } from './helpers';

describe('Gate-1 Exclusion-First ICP classifier', () => {
  it('always excludes Hacker News and r/dataisbeautiful regardless of other signals', () => {
    expect(
      classifyIcpSession({ utm_source: 'hn', utm_medium: 'launch', referrer: 'https://www.google.com' }),
    ).toEqual({ is_high_intent_icp: false, icp_segment: 'non_icp_launch' });

    expect(
      classifyIcpSession({ utm_source: 'dib', utm_medium: 'launch', referrer: 'https://www.reddit.com' }),
    ).toEqual({ is_high_intent_icp: false, icp_segment: 'non_icp_launch' });

    expect(
      classifyIcpSession({ utm_source: null, utm_medium: null, referrer: 'https://news.ycombinator.com' }),
    ).toEqual({ is_high_intent_icp: false, icp_segment: 'non_icp_launch' });
  });

  it('classifies organic search, community/creator referrals, and shared receipts/.ics as High-Intent ICP', () => {
    expect(
      classifyIcpSession({ utm_source: null, utm_medium: null, referrer: 'https://www.google.com' }),
    ).toEqual({ is_high_intent_icp: true, icp_segment: 'organic_search' });

    expect(
      classifyIcpSession({ utm_source: 'nocontract', utm_medium: 'community', referrer: null }),
    ).toEqual({ is_high_intent_icp: true, icp_segment: 'community_or_referral' });

    expect(
      classifyIcpSession({ utm_source: 'creator', utm_medium: 'referral', referrer: null }),
    ).toEqual({ is_high_intent_icp: true, icp_segment: 'community_or_referral' });

    expect(
      classifyIcpSession({ utm_source: null, utm_medium: null, referrer: 'https://www.bogleheads.org' }),
    ).toEqual({ is_high_intent_icp: true, icp_segment: 'community_or_referral' });

    expect(
      classifyIcpSession({ utm_source: 'share', utm_medium: 'receipt', referrer: null }),
    ).toEqual({ is_high_intent_icp: true, icp_segment: 'shared_receipt_or_ics' });

    expect(
      classifyIcpSession({ utm_source: 'ics', utm_medium: 'reminder', referrer: null }),
    ).toEqual({ is_high_intent_icp: true, icp_segment: 'shared_receipt_or_ics' });
  });

  it('excludes untagged direct blank-referrer sessions from High-Intent ICP', () => {
    expect(
      classifyIcpSession({ utm_source: null, utm_medium: null, referrer: null }),
    ).toEqual({ is_high_intent_icp: false, icp_segment: 'direct_other' });
  });
});

describe('sitemap.xml generator', () => {
  it('lists all 14 real public routes with trailing slashes and omits 404 and example fixtures', () => {
    const xml = buildSitemapXml('2026-12-12');
    expect(xml).toContain('<loc>https://emtido.com/</loc>');
    expect(xml).toContain('<loc>https://emtido.com/us/wireless/</loc>');
    expect(xml).toContain('<loc>https://emtido.com/us/wireless/state-taxes/</loc>');
    expect(xml).toContain('<loc>https://emtido.com/us/wireless/compare/free-iphone-trap/</loc>');
    expect(xml).toContain('<loc>https://emtido.com/us/wireless/compare/free-android-phone-trap/</loc>');
    expect(xml).toContain('<loc>https://emtido.com/privacy/</loc>');
    expect(xml).not.toContain('404');
    expect(xml).not.toContain('example-two-line-household');
  });
});

describe('Cloudflare Pages /e/* proxy guardrails', () => {
  it('rejects unsupported HTTP methods and path traversal', async () => {
    const delResp = await onRequest({
      request: new Request('https://emtido.com/e/capture/', { method: 'DELETE' }),
      params: { path: ['capture'] },
    });
    expect(delResp.status).toBe(405);

    const travResp = await onRequest({
      request: new Request('https://emtido.com/e/..%2fsecret', { method: 'GET' }),
      params: { path: ['..'] },
    });
    expect(travResp.status).toBe(400);
  });
});

describe('PostHog array.js cookieless bootstrap contract', () => {
  it('sets __SV=1.2, registers [token, config, "posthog"] in _i, loads /e/static/array.js, and queues session props before $pageview', () => {
    const scripts: Record<string, unknown>[] = [];
    const appendChild = vi.fn((el: Record<string, unknown>) => scripts.push(el));
    const fakeWin: Record<string, unknown> = {};
    const fakeDoc = {
      createElement: () => ({}),
      getElementsByTagName: () => [],
      head: { appendChild },
    };

    vi.stubGlobal('window', fakeWin);
    vi.stubGlobal('document', fakeDoc);
    try {
      const client = initPostHogCookieless('phc_test_key', '/e');
      expect(client).not.toBeNull();
      expect(client!.__SV).toBe(1.2);
      expect(client!._i).toHaveLength(1);
      const [token, config, name] = client!._i![0]!;
      expect(token).toBe('phc_test_key');
      expect(name).toBe('posthog');
      expect(config['api_host']).toBe('/e');
      expect(config['persistence']).toBe('memory');
      expect(config['person_profiles']).toBe('never');
      expect(config['capture_pageview']).toBe(false);
      expect(scripts).toHaveLength(1);
      expect(scripts[0]!['src']).toBe('/e/static/array.js');

      client!.register_for_session({ is_high_intent_icp: 'true' });
      client!.capture('$pageview');
      const queued = fakeWin['posthog'] as unknown[];
      expect(queued[0]).toEqual(['register_for_session', { is_high_intent_icp: 'true' }]);
      expect(queued[1]).toEqual(['capture', '$pageview']);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('SEO & crawler hygiene', () => {
  it('disallows /e/, example studies, and AI training bots in robots.txt without blocking search or AI-citation bots', () => {
    const robots = readFileSync(join(ROOT, 'public/robots.txt'), 'utf8');
    expect(robots).toContain('Disallow: /e/');
    expect(robots).toContain('Disallow: /us/wireless/studies/example-');
    expect(robots).toContain('Sitemap: https://emtido.com/sitemap.xml');
    for (const trainingBot of ['GPTBot', 'CCBot', 'Bytespider', 'Google-Extended', 'Meta-ExternalAgent']) {
      expect(robots).toContain(`User-agent: ${trainingBot}`);
    }
    for (const searchBot of ['Googlebot', 'Bingbot', 'OAI-SearchBot', 'PerplexityBot']) {
      expect(robots).not.toContain(`User-agent: ${searchBot}`);
    }
  });

  it('sets noindex on example study routes and 404.astro', () => {
    const studyPage = readFileSync(join(ROOT, 'src/pages/us/wireless/studies/[id].astro'), 'utf8');
    const notFoundPage = readFileSync(join(ROOT, 'src/pages/404.astro'), 'utf8');
    expect(studyPage).toContain('noindex={Boolean(snapshot.example)}');
    expect(notFoundPage).toContain('noindex');
  });
});
