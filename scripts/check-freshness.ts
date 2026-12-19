/**
 * Daily freshness gate (CI schedule). Fails when, for any non-example record:
 *   - offer_ends_at <= today + 3 days, or
 *   - verified_at is older than 30 days.
 * Usage: npm run check:freshness [-- --now=2027-01-01T00:00:00Z]
 */
import { CI_MAX_VERIFIED_AGE_DAYS, CI_OFFER_LEAD_DAYS, ciOfferTooSoon, ciVerifiedTooOld } from '../src/lib/freshness';
import { loadDataSet } from './lib/load-data';

const nowArg = process.argv.find((a) => a.startsWith('--now='))?.slice(6);
const now = nowArg ? Date.parse(nowArg) : Date.now();
if (Number.isNaN(now)) {
  console.error(`invalid --now: ${nowArg}`);
  process.exit(2);
}

const ds = loadDataSet();
if (ds.errors.length) {
  console.error('✖ data does not validate; run npm run validate:data');
  process.exit(1);
}

const problems: string[] = [];
let checked = 0;
let skipped = 0;
const verified = (path: string, label: string, v: string) => {
  checked++;
  if (ciVerifiedTooOld(v, now)) problems.push(`${path}: ${label} verified_at ${v} is older than ${CI_MAX_VERIFIED_AGE_DAYS} days`);
};
const offer = (path: string, label: string, v: string | undefined) => {
  if (ciOfferTooSoon(v, now)) problems.push(`${path}: ${label} offer_ends_at ${v} is within ${CI_OFFER_LEAD_DAYS} days (or past)`);
};

for (const { path, data } of ds.plans) {
  if (data.example) { skipped++; continue; }
  verified(path, 'plan', data.verified_at);
  offer(path, 'plan', data.offer_ends_at);
}
for (const { path, data } of ds.phones) {
  if (data.example) { skipped++; continue; }
  verified(path, 'phone', data.verified_at);
  for (const p of data.device_promos) {
    verified(path, `promo ${p.id}`, p.verified_at);
    verified(path, `promo ${p.id} unlock_policy`, p.unlock_policy.verified_at);
    offer(path, `promo ${p.id}`, p.offer_ends_at);
  }
}
for (const { path, data } of ds.perks) {
  if (data.example) { skipped++; continue; }
  verified(path, 'streaming perk', data.verified_at);
}
if (ds.taxes) {
  if (ds.taxes.data.example) skipped++;
  else verified(ds.taxes.path, 'taxes', ds.taxes.data.verified_at);
}
if (ds.autoRules) {
  if (ds.autoRules.data.example) skipped++;
  else verified(ds.autoRules.path, 'auto rules', ds.autoRules.data.verified_at);
}
if (ds.autoEnergy) {
  if (ds.autoEnergy.data.example) skipped++;
  else verified(ds.autoEnergy.path, 'auto energy rates', ds.autoEnergy.data.verified_at);
}
for (const { path, data } of ds.autoVehicles) {
  if (data.example) { skipped++; continue; }
  verified(path, 'vehicle', data.verified_at);
}
for (const { path, data } of ds.internetPlans) {
  if (data.example) { skipped++; continue; }
  verified(path, 'internet plan', data.verified_at);
}

if (problems.length) {
  console.error(`✖ freshness check failed (${problems.length}):`);
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log(`✔ freshness ok as of ${new Date(now).toISOString()}: ${checked} date(s) checked, ${skipped} example record(s) skipped`);
