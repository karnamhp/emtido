/** Filesystem loader for data/us/** (Node scripts and tests). */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { Phone, StateWirelessTaxes, StreamingPerk, StudySnapshot, WirelessPlan } from '../../src/schemas';

export const ROOT = join(import.meta.dirname, '..', '..');
export const DATA_US = join(ROOT, 'data', 'us');

export const sha256 = (buf: Buffer | string): string => createHash('sha256').update(buf).digest('hex');

export function walk(dir: string): string[] {
  return readdirSync(dir)
    .sort()
    .flatMap((name) => {
      const p = join(dir, name);
      return statSync(p).isDirectory() ? walk(p) : [p];
    });
}

export const rel = (p: string): string => relative(ROOT, p).split(sep).join('/');

export interface Loaded<T> {
  path: string;
  data: T;
}

export interface DataSet {
  plans: Loaded<WirelessPlan>[];
  phones: Loaded<Phone>[];
  perks: Loaded<StreamingPerk>[];
  taxes: Loaded<StateWirelessTaxes> | null;
  snapshots: Loaded<StudySnapshot>[];
  errors: string[];
  /** Files under data/us that matched no known location. */
  unknown: string[];
}

const PATTERNS: [RegExp, keyof Omit<DataSet, 'errors' | 'unknown' | 'taxes'> | 'taxes'][] = [
  [/^data\/us\/wireless-plans\/[^/]+\/[^/]+\.json$/, 'plans'],
  [/^data\/us\/phones\/[^/]+\/[^/]+\.json$/, 'phones'],
  [/^data\/us\/streaming-perks\/[^/]+\.json$/, 'perks'],
  [/^data\/us\/taxes\/state-wireless-taxes\.json$/, 'taxes'],
  [/^data\/us\/snapshots\/[^/]+\.json$/, 'snapshots'],
];
const ALLOWED_NON_JSON = [/^data\/us\/snapshots\/SHA256SUMS$/, /(^|\/)README\.md$/, /(^|\/)\.gitkeep$/];

const SCHEMAS = {
  plans: WirelessPlan,
  phones: Phone,
  perks: StreamingPerk,
  taxes: StateWirelessTaxes,
  snapshots: StudySnapshot,
} as const;

export function loadDataSet(): DataSet {
  const ds: DataSet = { plans: [], phones: [], perks: [], taxes: null, snapshots: [], errors: [], unknown: [] };
  for (const abs of walk(DATA_US)) {
    const path = rel(abs);
    const match = PATTERNS.find(([re]) => re.test(path));
    if (!match) {
      if (!ALLOWED_NON_JSON.some((re) => re.test(path))) ds.unknown.push(path);
      continue;
    }
    const kind = match[1];
    let json: unknown;
    try {
      json = JSON.parse(readFileSync(abs, 'utf8'));
    } catch (e) {
      ds.errors.push(`${path}: invalid JSON (${(e as Error).message})`);
      continue;
    }
    const res = SCHEMAS[kind].safeParse(json);
    if (!res.success) {
      for (const issue of res.error.issues) ds.errors.push(`${path}: ${issue.path.join('.') || '(root)'}: ${issue.message}`);
      continue;
    }
    if (kind === 'taxes') ds.taxes = { path, data: res.data as StateWirelessTaxes };
    else (ds[kind] as Loaded<unknown>[]).push({ path, data: res.data });
  }
  return ds;
}
