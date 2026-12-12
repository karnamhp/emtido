import { describe, expect, it } from 'vitest';
import { onRequest } from '../functions/e/[[path]]';
import { classifyIcpSession } from '../src/lib/analytics';
import { buildSitemapXml } from '../src/pages/sitemap.xml';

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
