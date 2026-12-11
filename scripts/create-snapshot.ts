/**
 * Capture an immutable Flagship Study snapshot from current data and append it
 * to the hash-lock. Refuses to overwrite an existing snapshot.
 * Usage: npm run snapshot:create -- --id=my-study --title="My study" [--example]
 */
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ENGINE_VERSION, rankPlans } from '../src/engines/wireless-tco';
import { taxRowFor } from '../src/lib/taxes';
import { StudySnapshot } from '../src/schemas';
import { DEFAULT_HOUSEHOLD } from '../src/state/household';
import { DATA_US, ROOT, loadDataSet, sha256 } from './lib/load-data';

const arg = (k: string) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const id = arg('id');
const title = arg('title');
if (!id || !title) {
  console.error('usage: npm run snapshot:create -- --id=<slug> --title="<title>" [--example]');
  process.exit(2);
}
const out = join(DATA_US, 'snapshots', `${id}.json`);
if (existsSync(out)) {
  console.error(`${out} already exists; snapshots are immutable`);
  process.exit(1);
}

const ds = loadDataSet();
if (ds.errors.length || !ds.taxes) {
  console.error('data does not validate; run npm run validate:data');
  process.exit(1);
}
const now = Date.now();
const household = DEFAULT_HOUSEHOLD;
const perkCatalog = Object.fromEntries(ds.perks.map((p) => [p.data.id, p.data]));
const ranked = rankPlans(
  ds.plans.map((p) => p.data),
  { household, taxes: taxRowFor(ds.taxes.data.states, household.state).row, perkCatalog, asOf: now, phone: null },
);
const inputs = [...ds.plans, ...ds.perks, ds.taxes].map((f) => ({ path: f.path, sha256: sha256(readFileSync(join(ROOT, f.path))) }));

const snapshot = StudySnapshot.parse({
  schema_version: 1,
  ...(process.argv.includes('--example') ? { example: true } : {}),
  id,
  title,
  captured_at: new Date(now).toISOString(),
  engine_version: ENGINE_VERSION,
  household,
  inputs,
  results: ranked.map((r, i) => ({
    rank: i + 1,
    plan_id: r.plan_id,
    carrier: r.carrier,
    total_cash: r.total_cash,
    total_net_of_perks: r.total_net_of_perks,
    months: household.horizon_months,
  })),
});

const body = JSON.stringify(snapshot, null, 2) + '\n';
writeFileSync(out, body, { flag: 'wx' });
appendFileSync(join(DATA_US, 'snapshots', 'SHA256SUMS'), `${sha256(body)}  ${id}.json\n`);
console.log(`✔ wrote data/us/snapshots/${id}.json and appended its hash to SHA256SUMS`);
