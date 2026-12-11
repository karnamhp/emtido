/** Commission isolation, layer 3: ESLint blocks every route to affiliates/** outside OutboundCta.tsx. */
import { join } from 'node:path';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';
import { ROOT } from './helpers';

const eslint = new ESLint({ cwd: ROOT });

async function boundaryErrors(code: string, file: string): Promise<string[]> {
  const [res] = await eslint.lintText(code, { filePath: join(ROOT, file) });
  return (res?.messages ?? [])
    .filter((m) => m.ruleId === 'no-restricted-imports' || m.ruleId === 'no-restricted-syntax')
    .map((m) => m.message);
}

const BLOCKED: Record<string, string> = {
  'static import': `import a from '../../affiliates/us/wireless.json';\nexport default a;`,
  'bare import': `import 'affiliates/us/wireless.json';`,
  're-export': `export { default } from '../../affiliates/us/wireless.json';`,
  'export all': `export * from '../affiliates/x';`,
  'dynamic import': `export const a = () => import('../../affiliates/us/wireless.json');`,
  'dynamic import (template)': 'const d = "us"; export const a = () => import(`../../affiliates/${d}/wireless.json`);',
  'dynamic import (variable)': `const p = '../../aff' + 'iliates/us/wireless.json'; export const a = () => import(p);`,
  'glob of affiliates': `export const a = import.meta.glob('/affiliates/**/*.json', { eager: true });`,
  'glob array with affiliates': `export const a = import.meta.glob(['/data/us/**/*.json', '/affiliates/**'], { eager: true });`,
  'root sweep glob': `export const a = import.meta.glob('/**/*.json', { eager: true });`,
  'parent sweep glob': `export const a = import.meta.glob('../../**/*.json');`,
  require: `export const a = require('../../affiliates/us/wireless.json');`,
  'new URL': `export const a = new URL('../../affiliates/us/wireless.json', import.meta.url);`,
};

describe('ESLint affiliate boundary', () => {
  for (const [name, code] of Object.entries(BLOCKED)) {
    it(`blocks ${name} in src/**`, async () => {
      expect((await boundaryErrors(code, 'src/engines/example.ts')).length).toBeGreaterThan(0);
    });
  }

  it('blocks imports inside .astro frontmatter', async () => {
    const code = `---\nimport a from '../../affiliates/us/wireless.json';\n---\n<p>{String(a)}</p>\n`;
    expect((await boundaryErrors(code, 'src/pages/example.astro')).length).toBeGreaterThan(0);
  });

  it('blocks other components too', async () => {
    expect((await boundaryErrors(BLOCKED['static import']!, 'src/components/EngineTable.tsx')).length).toBeGreaterThan(0);
  });

  it('allows the single leaf src/components/OutboundCta.tsx', async () => {
    expect(await boundaryErrors(BLOCKED['static import']!, 'src/components/OutboundCta.tsx')).toEqual([]);
  });

  it('allows ordinary data/us globs and static dynamic imports', async () => {
    const ok = `export const a = import.meta.glob('/data/us/wireless-plans/*/*.json', { eager: true });\nexport const b = () => import('./x');`;
    expect(await boundaryErrors(ok, 'src/lib/example.ts')).toEqual([]);
  });
});
