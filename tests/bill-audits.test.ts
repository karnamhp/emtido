/**
 * Bill audits (P1): price each anonymized bill fixture with the engine and compare it line by
 * line. A field listed in `known_gaps` must match its pinned engine value instead, so a gap
 * can only close or move through a deliberate fixture edit.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { computeTco } from '../src/engines/wireless-tco';
import { WirelessPlan, type StateWirelessTaxRow } from '../src/schemas';
import { DEFAULT_HOUSEHOLD } from '../src/state/household';
import { loadDataSet, walk } from '../scripts/lib/load-data';
import { BILL_FIELDS, BillAuditFixture, type BillField } from './bill-audit-fixture';
import { ROOT, fixtureTaxes } from './helpers';

const DIR = join(ROOT, 'tests', 'fixtures', 'bill-audits');
const files = walk(DIR).filter((f) => f.endsWith('.json'));
const data = loadDataSet();
const cents = (usd: number): number => Math.round(usd * 100);

const perkCatalog = Object.fromEntries(data.perks.map((p) => [p.data.id, p.data]));

function planFor(id: string): WirelessPlan {
  const found = data.plans.find((p) => p.data.id === id);
  if (!found) throw new Error(`no plan ${id} under data/us/wireless-plans`);
  return found.data;
}

describe('bill audits', () => {
  it('has at least one fixture', () => {
    expect(files.length).toBeGreaterThan(0);
  });

  for (const file of files) {
    const name = file.slice(DIR.length + 1);
    describe(name, () => {
      const fx = BillAuditFixture.parse(JSON.parse(readFileSync(file, 'utf8')));
      const base = planFor(fx.plan_id);
      const plan = WirelessPlan.parse({ ...base, ...fx.plan_overrides });
      // The synthetic example plan is priced with the synthetic tax table; real plans with the real one.
      const taxes: StateWirelessTaxRow | undefined = base.example
        ? fixtureTaxes().states[fx.state]
        : data.taxes?.data.states[fx.state];

      const result = computeTco(plan, {
        household: {
          ...DEFAULT_HOUSEHOLD,
          lines: fx.lines,
          state: fx.state,
          autopay: fx.autopay,
          is_port_in: fx.is_port_in,
          horizon_months: Math.max(fx.bill_month, DEFAULT_HOUSEHOLD.horizon_months),
        },
        taxes: taxes!,
        perkCatalog,
        asOf: Date.parse(`${fx.signed_up_on}T12:00:00Z`),
        phone: null,
      });
      const month = result.months[fx.bill_month - 1];

      const engineValue: Record<BillField, number> = {
        plan_charges: month?.service ?? NaN,
        autopay_discount: -(month?.autopay_discount ?? NaN),
        switch_discount: -(month?.switch_discount ?? NaN),
        carrier_fees: month?.carrier_fees ?? NaN,
        taxes_and_911: month?.taxes_and_911 ?? NaN,
        total_due: month?.cash_total ?? NaN,
      };
      const billValue: Record<BillField, number> = { ...fx.line_items, total_due: fx.total_due };
      const gaps = new Map(fx.known_gaps.map((g) => [g.field, g]));

      it('anonymized bills are priced against a real plan', () => {
        if (fx.origin === 'anonymized') expect(base.example ?? false).toBe(false);
      });

      it('is eligible and has the bill month', () => {
        expect(taxes, `no tax row for ${fx.state}`).toBeDefined();
        expect(result.eligible, result.ineligible_reason ?? '').toBe(true);
        expect(month).toBeDefined();
      });

      for (const field of [...BILL_FIELDS, 'total_due'] as const) {
        const gap = gaps.get(field);
        it(gap ? `${field}: known gap (${gap.reason})` : `${field} matches the bill`, () => {
          const engine = cents(engineValue[field]);
          if (gap) {
            expect(engine).toBe(cents(gap.engine));
            expect(engine, 'gap has closed: remove it from known_gaps').not.toBe(cents(billValue[field]));
            return;
          }
          const tol = field === 'taxes_and_911' || field === 'total_due' ? cents(fx.taxes_tolerance) : 1;
          expect(Math.abs(engine - cents(billValue[field]))).toBeLessThanOrEqual(tol);
        });
      }
    });
  }
});
