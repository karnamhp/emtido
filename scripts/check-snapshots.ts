/**
 * Hash-lock for immutable Flagship Study snapshots.
 *  1. Every data/us/snapshots/*.json must be listed in SHA256SUMS with a matching hash.
 *  2. Every SHA256SUMS entry must point at an existing file.
 *  3. With SNAPSHOT_BASE_REF (e.g. origin/main), every lock line on the base ref must
 *     still be present unchanged: snapshots can be added, never edited or deleted.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { DATA_US, ROOT, sha256 } from './lib/load-data';

const DIR = join(DATA_US, 'snapshots');
const LOCK = join(DIR, 'SHA256SUMS');
const LOCK_REL = 'data/us/snapshots/SHA256SUMS';

export function parseLock(text: string): Map<string, string> {
  const m = new Map<string, string>();
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    const match = /^([a-f0-9]{64}) {2}(\S+\.json)$/.exec(line);
    if (!match) throw new Error(`malformed SHA256SUMS line: ${line}`);
    m.set(match[2]!, match[1]!);
  }
  return m;
}

const errors: string[] = [];
const lock = existsSync(LOCK) ? parseLock(readFileSync(LOCK, 'utf8')) : new Map<string, string>();
const files = readdirSync(DIR).filter((f) => f.endsWith('.json')).sort();

for (const f of files) {
  const actual = sha256(readFileSync(join(DIR, f)));
  const locked = lock.get(f);
  if (!locked) errors.push(`${f}: not hash-locked (add it with npm run snapshot:create)`);
  else if (locked !== actual) errors.push(`${f}: hash mismatch. Snapshots are immutable; create a new snapshot instead`);
}
for (const f of lock.keys()) if (!files.includes(f)) errors.push(`${f}: listed in SHA256SUMS but missing (snapshots are never deleted)`);

const base = process.env['SNAPSHOT_BASE_REF'];
if (base) {
  let baseText: string;
  try {
    baseText = execFileSync('git', ['show', `${base}:${LOCK_REL}`], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    baseText = ''; // lock file does not exist on base yet
  }
  for (const [f, h] of parseLock(baseText)) {
    if (lock.get(f) !== h) errors.push(`${f}: lock entry changed or removed relative to ${base}`);
  }
}

if (errors.length) {
  console.error(`✖ snapshot hash-lock failed (${errors.length}):`);
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}
console.log(`✔ ${files.length} snapshot(s) hash-locked${base ? ` (append-only vs ${base})` : ''}`);
