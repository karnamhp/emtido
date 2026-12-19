import type { APIRoute } from 'astro';
import { snapshots } from '../lib/data';

const SITE = 'https://emtido.com';

export const STATIC_SITEMAP_PATHS: readonly string[] = [
  '/',
  '/us/wireless/',
  '/us/wireless/free-phone-calculator/',
  '/us/wireless/state-taxes/',
  '/us/wireless/streaming-perks/',
  '/us/wireless/compare/t-mobile-t-mix-vs-mvnos/',
  '/us/wireless/compare/verizon-vs-visible-us-mobile/',
  '/us/wireless/compare/free-iphone-trap/',
  '/us/wireless/compare/free-android-phone-trap/',
  '/us/auto/',
  '/us/auto/out-the-door/',
  '/us/auto/lease-vs-buy/',
  '/us/auto/state-taxes/',
  '/us/auto/0-apr-vs-cash-rebate/',
  '/us/auto/ev-vs-hybrid-vs-gas/',
  '/us/auto/trade-in-tax-credit-states/',
  '/methodology/',
  '/editorial-independence/',
  '/corrections/',
  '/privacy/',
  '/terms/',
];

export function buildSitemapXml(nowIso = new Date().toISOString().slice(0, 10)): string {
  const studyPaths = snapshots
    .filter((s) => !s.example)
    .map((s) => `/us/wireless/studies/${s.id}/`);
  const allPaths = [...STATIC_SITEMAP_PATHS, ...studyPaths];
  const urls = allPaths
    .map(
      (path) =>
        `  <url>\n    <loc>${SITE}${path}</loc>\n    <lastmod>${nowIso}</lastmod>\n  </url>`,
    )
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

export const GET: APIRoute = () =>
  new Response(buildSitemapXml(), {
    headers: { 'Content-Type': 'application/xml; charset=utf-8' },
  });
