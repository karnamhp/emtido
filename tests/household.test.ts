import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_HOUSEHOLD,
  buildShareUrl,
  captureAttributionOnLanding,
  createHouseholdStore,
  parseHousehold,
  readAttribution,
  serializeHousehold,
  stripAttribution,
  type BrowserLike,
} from '../src/state/household';

describe('URL serializer', () => {
  it('round-trips and omits defaults', () => {
    const h = { ...DEFAULT_HOUSEHOLD, lines: 4, state: 'CA' as const, wanted_services: ['b-svc', 'a-svc'], phone: 'example-phone' };
    const qs = serializeHousehold(h).toString();
    expect(qs).toBe('l=4&st=CA&sv=a-svc%2Cb-svc&ph=example-phone');
    expect(parseHousehold(qs)).toEqual({ ...h, wanted_services: ['a-svc', 'b-svc'] });
    expect(serializeHousehold(DEFAULT_HOUSEHOLD).toString()).toBe('');
  });

  it('falls back per field on invalid input', () => {
    const h = parseHousehold('l=99&st=ZZ&ap=bitcoin&mo=6&ph=Bad Slug 17');
    expect(h).toEqual({ ...DEFAULT_HOUSEHOLD, horizon_months: 6 });
  });
});

describe('store', () => {
  it('notifies subscribers and rejects invalid patches', () => {
    const s = createHouseholdStore();
    const fn = vi.fn();
    s.subscribe(fn);
    s.set({ lines: 3 });
    s.set({ lines: 0 });
    expect(fn).toHaveBeenCalledTimes(1);
    expect(s.get().lines).toBe(3);
  });
});

function fakeWindow(href: string, referrer = ''): BrowserLike & { calls: unknown[][] } {
  const calls: unknown[][] = [];
  const win = {
    location: { href },
    document: { referrer, title: 't' },
    history: {
      state: null,
      replaceState(...args: unknown[]) {
        calls.push(args);
        win.location.href = String(args[2]);
      },
    },
    calls,
  };
  return win;
}

describe('attribution', () => {
  it('captures utm + external referrer origin into session props, then strips via replaceState', () => {
    const win = fakeWindow('https://emtido.com/wireless/?l=3&utm_source=news&utm_medium=email', 'https://ref.example/path?q=secret');
    const sink = { register_for_session: vi.fn() };
    const attr = captureAttributionOnLanding(win, sink);
    expect(attr).toEqual({ utm_source: 'news', utm_medium: 'email', referrer: 'https://ref.example' });
    expect(sink.register_for_session).toHaveBeenCalledWith({
      landing_utm_source: 'news',
      landing_utm_medium: 'email',
      landing_referrer: 'https://ref.example',
    });
    expect(win.calls).toHaveLength(1);
    expect(win.location.href).toBe('https://emtido.com/wireless/?l=3');
  });

  it('does not touch history when there is nothing to strip, and ignores same-origin referrers', () => {
    const win = fakeWindow('https://emtido.com/wireless/', 'https://emtido.com/');
    const sink = { register_for_session: vi.fn() };
    expect(captureAttributionOnLanding(win, sink).referrer).toBeNull();
    expect(win.calls).toHaveLength(0);
    expect(sink.register_for_session).not.toHaveBeenCalled();
  });

  it('pure helpers', () => {
    expect(stripAttribution('https://emtido.com/?utm_source=a&x=1')).toBe('https://emtido.com/?x=1');
    expect(readAttribution('https://emtido.com/?utm_source=' + 'a'.repeat(500), '').utm_source).toHaveLength(100);
  });
});

describe('Copy Link', () => {
  it('appends only utm_source=share&utm_medium=receipt plus household state', () => {
    const url = buildShareUrl('https://emtido.com/wireless/?utm_source=x&gclid=abc&fbclid=def', { ...DEFAULT_HOUSEHOLD, lines: 3 });
    expect(url).toBe('https://emtido.com/wireless/?l=3&utm_source=share&utm_medium=receipt');
  });
});
