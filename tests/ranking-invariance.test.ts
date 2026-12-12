/**
 * Commission isolation, layer 4: rankings, figures and eligibility must be
 * identical no matter what affiliates/** contains.
 */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { h } from 'preact';
import { render } from 'preact-render-to-string';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WirelessPlan } from '../src/schemas';
import { DEFAULT_HOUSEHOLD } from '../src/state/household';
import { ROOT, fixturePerk, fixtureTaxes, syntheticPlans } from './helpers';

/** Real (non-example) plans so OutboundCta renders actual links. */
const plans: WirelessPlan[] = syntheticPlans().map((p) => {
  const { example: _drop, ...rest } = p;
  return rest as WirelessPlan;
});

const props = {
  plans,
  perkCatalog: { 'example-stream': fixturePerk() },
  taxStates: fixtureTaxes().states,
  phones: [],
  initialHousehold: { ...DEFAULT_HOUSEHOLD, wanted_services: ['example-stream'] },
  ssrNow: Date.parse('2026-12-11T12:00:00Z'),
};

async function renderWith(affiliates: unknown): Promise<{ order: string[]; html: string; figures: string }> {
  vi.resetModules();
  vi.doMock('../affiliates/us/wireless.json', () => ({ default: affiliates }));
  const { default: EngineTable } = await import('../src/components/EngineTable');
  const html = render(h(EngineTable, props));
  const order = [...html.matchAll(/data-plan-id="([^"]+)"/g)].map((m) => m[1]!);
  // Everything except outbound CTAs (the only thing affiliates may change).
  const figures = html
    .replace(/<a [^>]*href="[^"]*"[^>]*>[\s\S]*?<\/a>/g, '')
    .replace(/<span class="inline-flex flex-col items-start">[\s\S]*?<\/span>/g, '');
  return { order, html, figures };
}

afterEach(() => {
  vi.doUnmock('../affiliates/us/wireless.json');
  vi.resetModules();
});

describe('ranking invariance under affiliate configuration', () => {
  const configs: Record<string, unknown> = {
    empty: { schema_version: 1, links: {} },
    favorsWorstPlan: {
      schema_version: 1,
      links: { 'bravo-plan': { url: 'https://aff.test/bravo?commission=999' } },
    },
    everyCarrier: {
      schema_version: 1,
      links: Object.fromEntries(plans.map((p, i) => [p.carrier, { url: `https://aff.test/${p.carrier}?c=${i * 100}` }])),
    },
  };

  it('renders identical order and figures for every affiliate config', async () => {
    const baseline = await renderWith(configs['empty']);
    expect(baseline.order.length).toBe(plans.length);
    for (const [name, cfg] of Object.entries(configs)) {
      const r = await renderWith(cfg);
      expect(r.order, name).toEqual(baseline.order);
      expect(r.figures, name).toBe(baseline.figures);
    }
  });

  it('the mock actually took effect (sanity)', async () => {
    const r = await renderWith(configs['favorsWorstPlan']);
    expect(r.html).toContain('https://aff.test/bravo?commission=999');
    expect(r.html).toContain('rel="sponsored noopener noreferrer"');
  });
});

describe('ranking modules never reach affiliates/** (static import graph)', () => {
  const entries = ['src/engines/wireless-tco.ts', 'src/state/household.ts', 'src/lib/data.ts', 'src/lib/freshness.ts', 'src/schemas/index.ts'];
  const SPEC = /(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)|import\s+['"]([^'"]+)['"]/g;

  function resolveLocal(from: string, spec: string): string | null {
    if (!spec.startsWith('.')) return null;
    const base = resolve(dirname(from), spec);
    for (const cand of [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts')]) {
      try {
        readFileSync(cand);
        return cand;
      } catch {
        /* try next */
      }
    }
    return base;
  }

  it('walks every reachable module', () => {
    const seen = new Set<string>();
    const stack = entries.map((e) => join(ROOT, e));
    while (stack.length) {
      const file = stack.pop()!;
      if (seen.has(file)) continue;
      seen.add(file);
      expect(file, `reached from ranking code`).not.toMatch(/[\\/]affiliates[\\/]/);
      expect(file).not.toMatch(/OutboundCta/);
      if (!/\.(ts|tsx)$/.test(file)) continue;
      const src = readFileSync(file, 'utf8');
      for (const m of src.matchAll(SPEC)) {
        const spec = (m[1] ?? m[2] ?? m[3])!;
        expect(spec, `import in ${file}`).not.toMatch(/(^|\/)affiliates(\/|$)/);
        const next = resolveLocal(file, spec);
        if (next) stack.push(next);
      }
    }
    expect(seen.size).toBeGreaterThan(5);
  });
});
