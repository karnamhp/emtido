/** Public-repo privacy rule: test fixtures must be synthetic and PII-free. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { walk } from '../scripts/lib/load-data';
import { ROOT } from './helpers';

const FIXTURES = join(ROOT, 'tests', 'fixtures');

const PII: [string, RegExp][] = [
  ['email', /[A-Z0-9._%+-]+@(?!example\.(com|org|net)\b)[A-Z0-9.-]+\.[A-Z]{2,}/i],
  ['US phone number', /(?:\+?1[\s.-]?)?\(?\b[2-9]\d{2}\)?[\s.-]\d{3}[\s.-]\d{4}\b/],
  ['long digit run (account/IMEI/ICCID)', /\b\d{9,}\b/],
  ['street address', /\b\d{1,5}\s+\w+(\s\w+)*\s(St|Street|Ave|Avenue|Rd|Road|Blvd|Lane|Ln|Dr|Drive)\b/i],
];

describe('fixture privacy', () => {
  const files = walk(FIXTURES);

  for (const file of files) {
    const rel = file.slice(ROOT.length + 1);
    it(`${rel} contains no PII patterns`, () => {
      const text = readFileSync(file, 'utf8');
      for (const [label, re] of PII) expect(re.test(text), `${label} in ${rel}`).toBe(false);
    });
    if (file.endsWith('.json') && file.includes('bill-audits')) {
      it(`${rel} is marked synthetic`, () => {
        expect(JSON.parse(readFileSync(file, 'utf8')).synthetic).toBe(true);
      });
    }
  }

  it('no images or PDFs in tests/fixtures (no verification screenshots)', () => {
    expect(files.filter((f) => /\.(png|jpe?g|gif|webp|heic|pdf)$/i.test(f))).toEqual([]);
  });
});

