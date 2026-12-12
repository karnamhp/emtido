/**
 * Stateless first-party reverse proxy for cookieless PostHog ingestion on
 * Cloudflare Pages (`/e/*`). Keeps requests on emtido.com so ad blockers don't
 * undercount tech audiences, while stripping Cookie / Set-Cookie headers to
 * guarantee strict cookieless operation. Zero bindings, zero secrets.
 */
const API_HOST = 'us.i.posthog.com';
const ASSET_HOST = 'us-assets.i.posthog.com';

interface PagesContext {
  request: Request;
  params: { path?: string | string[] };
}

export async function onRequest(context: PagesContext): Promise<Response> {
  const { request } = context;
  if (request.method !== 'GET' && request.method !== 'POST' && request.method !== 'OPTIONS') {
    return new Response('Method Not Allowed', { status: 405 });
  }

  const url = new URL(request.url);
  const subPath = url.pathname.replace(/^\/e/, '') || '/';
  if (subPath.includes('..')) {
    return new Response('Bad Request', { status: 400 });
  }

  const isStatic = subPath.startsWith('/static/');
  const targetHost = isStatic ? ASSET_HOST : API_HOST;
  const targetUrl = new URL(`https://${targetHost}${subPath}${url.search}`);

  // Strip hop-by-hop / Cloudflare-specific headers and cookies; let fetch() derive Host from targetUrl.
  const headers = new Headers(request.headers);
  headers.delete('host');
  headers.delete('cookie');
  headers.delete('cf-connecting-ip');
  headers.delete('cf-ipcountry');
  headers.delete('cf-ray');
  headers.delete('cf-visitor');

  const init: RequestInit = {
    method: request.method,
    headers,
    redirect: 'manual',
  };
  if (request.method === 'POST') {
    init.body = await request.arrayBuffer();
  }

  const upstream = await fetch(targetUrl.toString(), init);
  const respHeaders = new Headers(upstream.headers);
  respHeaders.delete('set-cookie');
  if (isStatic && upstream.ok) {
    respHeaders.set('cache-control', 'public, max-age=86400');
  }

  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: respHeaders,
  });
}
