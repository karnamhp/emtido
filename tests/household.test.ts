import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_HOUSEHOLD,
  buildIcsReminderUrl,
  buildShareUrl,
  buildSyncedPathUrl,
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
    const h = parseHousehold('l=99&st=ZZ&ap=bitcoin&mo=6&ph=Bad Slug 17&cb=nope&net=mars&fc=99&tm=bogus');
    expect(h).toEqual({ ...DEFAULT_HOUSEHOLD, horizon_months: 6 });
  });

  it('round-trips new P1-04/P1-05 household inputs deterministically', () => {
    const h = {
      ...DEFAULT_HOUSEHOLD,
      lines: 4,
      is_port_in: false,
      current_bill: 210,
      current_device_installments: 55.5,
      host_network_filter: 'verizon' as const,
      min_high_speed_gb: 50,
      min_hotspot_gb: 10,
      financed_phones_count: 2,
      old_phone_resale_value: 400,
      user_perk_prices: { 'netflix-standard': 15.49 },
      tax_mode: 'combined' as const,
    };
    const qs = serializeHousehold(h).toString();
    expect(qs).toContain('tm=combined');
    expect(parseHousehold(qs)).toEqual(h);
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

describe('Copy Link & Synced URLs', () => {
  it('appends only utm_source=share&utm_medium=receipt plus household state', () => {
    const url = buildShareUrl('https://emtido.com/wireless/?utm_source=x&gclid=abc&fbclid=def', { ...DEFAULT_HOUSEHOLD, lines: 3 });
    expect(url).toBe('https://emtido.com/wireless/?l=3&utm_source=share&utm_medium=receipt');
  });

  it('builds .ics reminder URLs with utm_source=ics&utm_medium=reminder only', () => {
    const url = buildIcsReminderUrl('https://emtido.com/us/wireless/?utm_source=hn&fbclid=1', { ...DEFAULT_HOUSEHOLD, lines: 4, state: 'CA' });
    expect(url).toBe('https://emtido.com/us/wireless/?l=4&st=CA&utm_source=ics&utm_medium=reminder');
  });

  it('builds clean cross-view paths preserving household state with zero utm params', () => {
    expect(buildSyncedPathUrl('/us/wireless/free-phone-calculator/', DEFAULT_HOUSEHOLD)).toBe('/us/wireless/free-phone-calculator/');
    expect(buildSyncedPathUrl('/us/wireless/free-phone-calculator/', { ...DEFAULT_HOUSEHOLD, lines: 3, is_port_in: false })).toBe(
      '/us/wireless/free-phone-calculator/?l=3&pi=0',
    );
  });
});
