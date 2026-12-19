/**
 * Strict validation of every file under data/us/** plus cross-file rules.
 * Exit code 1 on any error. Run: npm run validate:data
 */
import { existsSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { MAX_CARRIERS, MAX_PLANS } from '../src/schemas';
import { ROOT, loadDataSet, rel, walk } from './lib/load-data';

const ds = loadDataSet();
const errors = [...ds.errors, ...ds.unknown.map((p) => `${p}: unexpected file in data/us (no schema for this location)`)];
const stem = (p: string) => basename(p, '.json');
const parent = (p: string) => basename(dirname(p));

// Plans
const planIds = new Map<string, string>();
for (const { path, data } of ds.plans) {
  if (stem(path) !== data.id) errors.push(`${path}: file name must equal id "${data.id}"`);
  if (parent(path) !== data.carrier) errors.push(`${path}: folder must equal carrier "${data.carrier}"`);
  if (planIds.has(data.id)) errors.push(`${path}: duplicate plan id (also ${planIds.get(data.id)})`);
  planIds.set(data.id, data.carrier);
}
const realPlans = ds.plans.filter((p) => !p.data.example);
const carriers = new Set(realPlans.map((p) => p.data.carrier));
if (realPlans.length > MAX_PLANS) errors.push(`v1 scope: ${realPlans.length} plans > ${MAX_PLANS}`);
if (carriers.size > MAX_CARRIERS) errors.push(`v1 scope: ${carriers.size} carriers > ${MAX_CARRIERS}`);

// Streaming perks
const serviceIds = new Set<string>();
for (const { path, data } of ds.perks) {
  if (stem(path) !== data.id) errors.push(`${path}: file name must equal id "${data.id}"`);
  serviceIds.add(data.id);
}
for (const { path, data } of ds.plans) {
  for (const perk of data.perks) {
    const ids = perk.mode === 'pick_budget' ? perk.options.map((o) => o.service_id) : [perk.service_id];
    for (const id of ids) if (!serviceIds.has(id)) errors.push(`${path}: perk service "${id}" not in data/us/streaming-perks`);
  }
}

// Phones
for (const { path, data } of ds.phones) {
  if (stem(path) !== data.slug) errors.push(`${path}: file name must equal slug "${data.slug}"`);
  if (parent(path) !== data.maker) errors.push(`${path}: folder must equal maker "${data.maker}"`);
  for (const promo of data.device_promos) {
    for (const pid of promo.eligible_plan_ids) {
      const c = planIds.get(pid);
      if (c === undefined) errors.push(`${path}: promo ${promo.id}: unknown eligible plan "${pid}"`);
      else if (c !== promo.carrier) errors.push(`${path}: promo ${promo.id}: plan "${pid}" belongs to ${c}, not ${promo.carrier}`);
    }
  }
}

// Taxes
if (!ds.taxes) errors.push('data/us/taxes/state-wireless-taxes.json: missing');

// Snapshots
for (const { path, data } of ds.snapshots) {
  if (stem(path) !== data.id) errors.push(`${path}: file name must equal id "${data.id}"`);
}

// Auto vertical
if (ds.autoRules) {
  const n = Object.keys(ds.autoRules.data.states).length;
  if (n !== 51) errors.push(`${ds.autoRules.path}: expected 51 jurisdictions, got ${n}`);
}
if (ds.autoEnergy) {
  const n = Object.keys(ds.autoEnergy.data.states).length;
  if (n !== 51) errors.push(`${ds.autoEnergy.path}: expected 51 jurisdictions, got ${n}`);
}
const vehicleIds = new Set<string>();
for (const { path, data } of ds.autoVehicles) {
  if (stem(path) !== data.id) errors.push(`${path}: file name must equal id "${data.id}"`);
  if (vehicleIds.has(data.id)) errors.push(`${path}: duplicate vehicle id "${data.id}"`);
  vehicleIds.add(data.id);
}

// Internet vertical
const internetPlanIds = new Set<string>();
for (const { path, data } of ds.internetPlans) {
  if (stem(path) !== data.id) errors.push(`${path}: file name must equal id "${data.id}"`);
  if (parent(path) !== data.provider) errors.push(`${path}: folder must equal provider "${data.provider}"`);
  if (internetPlanIds.has(data.id)) errors.push(`${path}: duplicate internet plan id "${data.id}"`);
  internetPlanIds.add(data.id);
}

// Commission isolation, layer 1: affiliates/ must exist at repo root and never under public/.
if (!existsSync(join(ROOT, 'affiliates'))) errors.push('affiliates/: missing');
if (existsSync(join(ROOT, 'public'))) {
  for (const f of walk(join(ROOT, 'public'))) {
    if (/affiliat/i.test(rel(f))) errors.push(`${rel(f)}: affiliate material must never live under public/`);
  }
}

if (errors.length) {
  console.error(`✖ data validation failed (${errors.length}):`);
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}
console.log(
  `✔ data valid: ${ds.plans.length} plan(s) / ${carriers.size} carrier(s), ${ds.phones.length} phone(s), ` +
    `${ds.perks.length} streaming perk(s), ${ds.snapshots.length} snapshot(s), ` +
    `${ds.autoVehicles.length} vehicle(s), ${ds.internetPlans.length} internet plan(s)`,
);
